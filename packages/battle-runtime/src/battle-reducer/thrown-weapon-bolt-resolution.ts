// KERNEL-COVERAGE: runtime-owner BATTLE.ITEM.THROWN_WEAPON_BOLT
// UNIT-PROFILE-COVERAGE: runtime-owner magic-item.thrown-weapon-bolt
// What a magic weapon thrown as a bolt does: its Line saves and takes the
// damage, the throw takes the place of an attack, and the weapon is back in
// hand without its bolt. thrown-weapon-bolt.ts says when it can be thrown.
import { Result } from "effect";

import type { BoundCharacterWeaponAttackActionOption } from "../battle-action-options.ts";
import type {
  BattleFill,
  BattleInterruptConsumerOptions,
  BattleResolutionInputForSubject,
  BattleResolutionResult,
  BattleState,
} from "../battle-state-execution.ts";
import type { BattleObjectId, CombatantId } from "../identity.ts";
import { spendAttackAction } from "./attack-resolution.ts";
import { stateWithWeaponChangeAfterReplacedAttack } from "./attack-weapon-change.ts";
import {
  characterBoundWeaponAttacks,
  isCharacterBattleCreatureState,
} from "./creature-state-queries.ts";
import {
  itemAreaSaves,
  resolveItemAreaDamage,
  type ItemAreaSaves,
} from "./item-area-save-damage.ts";
import { needsHolesResult } from "./needs-holes-result.ts";
import { stateWithOwnedWeaponChange } from "./owned-weapon-custody.ts";
import { invalidResult } from "./result-helpers.ts";
import {
  boltHoleKey,
  boltSaveHole,
  boltThrower,
  throwableWeapon,
  type BoltSaveHole,
  type ThrowableWeapon,
  type WeaponBoltThrowSubject,
} from "./thrown-weapon-bolt.ts";

export function resolveWeaponBoltThrow(
  input: BattleResolutionInputForSubject<WeaponBoltThrowSubject> &
    BattleInterruptConsumerOptions,
): BattleResolutionResult {
  const { state, subject, fills } = input;
  const { actorId, weaponObjectId } = subject;
  const thrower = boltThrower(state, actorId);
  const attack =
    thrower === undefined
      ? undefined
      : characterBoundWeaponAttacks(thrower).find(
          (candidate) => candidate.weaponObjectId === weaponObjectId,
        );
  const throwable =
    thrower === undefined || attack === undefined
      ? undefined
      : throwableWeapon(state, thrower, attack);
  if (throwable === undefined)
    return invalidResult(
      state,
      "staleSubject",
      "The weapon can't be thrown as a bolt now.",
    );
  const hole = boltSaveHole(state, actorId, throwable);
  const [saveFill, ...damageFills] = fills;
  if (saveFill === undefined) return needsHolesResult(state, subject, [hole]);
  const saves = boltSaves(state, actorId, hole, saveFill);
  if (Result.isFailure(saves))
    return invalidResult(state, "invalidFill", saves.failure);
  const paid = stateAfterBolt(state, actorId, throwable);
  if (Result.isFailure(paid))
    return invalidResult(state, "staleSubject", paid.failure);
  const { damageType, dice, dieSize } = throwable.bolt.damage;
  return resolveItemAreaDamage({
    resolution: input,
    paid: paid.success,
    saves: saves.success,
    roll: {
      ...boltHoleKey(state, actorId, weaponObjectId, "damage"),
      label: `Thrown weapon bolt damage (${dice}d${dieSize} ${damageType})`,
      expr: { dice, dieSize },
      damageType,
    },
    fills: damageFills,
    objectIgnitions: [],
  });
}

/** The saves of the target and of every other creature in the Line. */
function boltSaves(
  state: BattleState,
  actorId: CombatantId,
  hole: BoltSaveHole,
  fill: BattleFill,
): Result.Result<ItemAreaSaves, string> {
  if (fill.kind !== "savingThrowOutcome" || fill.holeId !== hole.holeId)
    return Result.fail("The saving throws do not answer this weapon's bolt.");
  const { value } = fill;
  if (
    !("area" in value) ||
    value.area.kind !== undefined ||
    value.area.originAnchorId !== actorId
  )
    return Result.fail(
      "A bolt needs the creatures in the Line from its thrower to the target.",
    );
  const { affectedTargetIds } = value.area;
  return affectedTargetIds.length === 0
    ? Result.fail("A bolt is thrown at a creature, which is in its Line.")
    : itemAreaSaves({ state, actorId, hole, fill, affectedTargetIds });
}

/**
 * The state once the bolt has taken the place of an attack. The weapon ends in
 * the thrower's hand, and has no bolt until the next dawn.
 */
function stateAfterBolt(
  state: BattleState,
  actorId: CombatantId,
  { attack, draw }: ThrowableWeapon,
): Result.Result<BattleState, string> {
  const inHand =
    draw === null
      ? { tag: "applied" as const, state }
      : stateWithOwnedWeaponChange(state, actorId, draw);
  if (inHand.tag === "invalid") return Result.fail(inHand.message);
  const paid = spendAttackAction(inHand.state, actorId, attack, {
    kind: "acceptedAttack",
  });
  return paid.tag === "invalid"
    ? Result.fail(paid.message)
    : Result.succeed(
        stateWithBoltSpent(
          stateWithWeaponChangeAfterReplacedAttack(paid.state, actorId),
          actorId,
          attack.weaponObjectId,
        ),
      );
}

/** The use is spent on the weapon itself, wherever its owner keeps it. */
function stateWithBoltSpent(
  state: BattleState,
  actorId: CombatantId,
  weaponObjectId: BattleObjectId,
): BattleState {
  const owner = state.combatants.get(actorId);
  if (!isCharacterBattleCreatureState(owner)) return state;
  const { attack, offHandAttack, otherOwnedWeaponAttacks } = owner.origin;
  const spent = (weapon: BoundCharacterWeaponAttackActionOption) =>
    weapon.weaponObjectId === weaponObjectId
      ? weaponWithBoltSpent(weapon)
      : weapon;
  return {
    ...state,
    combatants: new Map(state.combatants).set(actorId, {
      ...owner,
      origin: {
        ...owner.origin,
        attack: attack === null ? null : spent(attack),
        ...(offHandAttack === undefined
          ? {}
          : { offHandAttack: spent(offHandAttack) }),
        otherOwnedWeaponAttacks: otherOwnedWeaponAttacks.map(spent),
      },
    }),
  };
}

function weaponWithBoltSpent(
  attack: BoundCharacterWeaponAttackActionOption,
): BoundCharacterWeaponAttackActionOption {
  const { magic } = attack.weapon;
  return magic?.kind === "thrownBoltTemplate"
    ? {
        ...attack,
        weapon: {
          ...attack.weapon,
          magic: { ...magic, boltState: "spentUntilDawn" },
        },
      }
    : attack;
}
