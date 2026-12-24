// KERNEL-COVERAGE: runtime-owner BATTLE.ITEM.THROWN_WEAPON_BOLT
// UNIT-PROFILE-COVERAGE: runtime-owner magic-item.thrown-weapon-bolt
// A magic weapon thrown as a bolt in the place of an attack of the Attack
// action. RAW (SRD 5.2.1, magic-items.md, "Javelin of Lightning"): "When you
// throw this weapon at a target no farther than 120 feet from you, you can
// forgo making a ranged attack roll and instead turn the weapon into a bolt of
// lightning. This bolt forms a 5-foot-wide Line between you and the target. The
// target and each other creature in the Line (excluding you) makes a DC 13
// Dexterity saving throw". "Immediately after dealing this damage, the weapon
// reappears in your hand. This property can't be used again until the next
// dawn." Which throws can become a bolt is ASSUMPTIONS.md A166.
import { canSpendAction } from "@dnd/shared-algebras/action-economy-algebra";
import {
  holeId,
  holeInstanceKey,
} from "@dnd/shared-algebras/runtime-hole-algebra";
import { Result } from "effect";

import type { BoundCharacterWeaponAttackActionOption } from "../battle-action-options.ts";
import type {
  BattleActDiscoveryCandidate,
  BattleFill,
  BattleInterruptConsumerOptions,
  BattleResolutionInputForSubject,
  BattleResolutionResult,
  BattleState,
  BattleUnitFeatureSavingThrowOutcomeHole,
  CharacterBattleCreatureState,
} from "../battle-state-execution.ts";
import {
  LOADOUT_WEAPON_SLOTS,
  type AttackWeaponChange,
  type BattleSubject,
} from "../battle-subjects.ts";
import type { WeaponThrownBoltTemplateMagic } from "../character-weapon-execution-schema.ts";
import type { BattleObjectId, CombatantId } from "../identity.ts";
import { spendAttackAction } from "./attack-resolution.ts";
import { stateWithWeaponChangeAfterReplacedAttack } from "./attack-weapon-change.ts";
import { combatantIdsOnBattlefield } from "./away-from-battlefield.ts";
import {
  combatantCanTakeActions,
  currentActorId,
} from "./creature-state-leaves.ts";
import {
  characterBoundWeaponAttacks,
  isCharacterBattleCreatureState,
} from "./creature-state-queries.ts";
import { combatantActiveDruidWildShape } from "./druid-wild-shape-form-state.ts";
import {
  itemAreaSaves,
  itemMagicReaches,
  resolveItemAreaDamage,
  type ItemAreaSaves,
} from "./item-area-save-damage.ts";
import { combatantInsideActiveMagicSuppressionEmanation } from "./magic-suppression-action-interdiction.ts";
import { MAGIC_ITEM_MAGICAL_EFFECT_SOURCE } from "./magic-suppression-magical-effect-interdiction.ts";
import { needsHolesResult } from "./needs-holes-result.ts";
import { battleObjectIsOnGround } from "./object-custody-queries.ts";
import {
  offeredOtherOwnedWeaponAttacks,
  ownedWeaponChangeIssue,
  ownedWeaponIsHeld,
  stateWithOwnedWeaponChange,
} from "./owned-weapon-custody.ts";
import { invalidResult } from "./result-helpers.ts";
import { unitFeatureSavingThrowProjection } from "./unit-feature-saving-throw.ts";

export type WeaponBoltThrowSubject = Extract<
  BattleSubject,
  { readonly tag: "runtimeCommand"; readonly command: "throwWeaponAsBolt" }
>;

type BoltSaveHole = Extract<
  BattleUnitFeatureSavingThrowOutcomeHole,
  { readonly areaInput: { readonly lineToTarget: object } }
>;

/** A weapon that its owner can throw as a bolt now. */
type ThrowableWeapon = {
  readonly attack: BoundCharacterWeaponAttackActionOption;
  readonly bolt: WeaponThrownBoltTemplateMagic["bolt"];
  /** How a carried weapon comes to hand, or undefined for one already held. */
  readonly draw: Extract<AttackWeaponChange, { readonly kind: "equip" }> | null;
};

/** The thrower, when an attack of its Attack action can become a bolt now. */
function boltThrower(
  state: BattleState,
  actorId: CombatantId,
): CharacterBattleCreatureState | undefined {
  const thrower = state.combatants.get(actorId);
  return isCharacterBattleCreatureState(thrower) &&
    actorId === currentActorId(state) &&
    state.currentTurnStart === "started" &&
    combatantCanTakeActions(state, thrower) &&
    canSpendAction(state.currentTurnResources, "attack") &&
    combatantActiveDruidWildShape(state, thrower) === null &&
    !combatantInsideActiveMagicSuppressionEmanation(state, actorId)
    ? thrower
    : undefined;
}

/**
 * The weapon with a bolt left, held or drawn for the throw. SRD 5.2.1
 * equipment.md "Thrown": "you can draw that weapon as part of the attack".
 */
function throwableWeapon(
  state: BattleState,
  thrower: CharacterBattleCreatureState,
  attack: BoundCharacterWeaponAttackActionOption,
): ThrowableWeapon | undefined {
  const { magic } = attack.weapon;
  if (magic?.kind !== "thrownBoltTemplate" || magic.boltState !== "ready")
    return undefined;
  const { combatantId: actorId } = thrower;
  const { weaponObjectId: objectId } = attack;
  if (ownedWeaponIsHeld(state, thrower, objectId))
    return { attack, bolt: magic.bolt, draw: null };
  if (battleObjectIsOnGround(state, actorId, objectId)) return undefined;
  const draw = LOADOUT_WEAPON_SLOTS.map(
    (slot) => ({ kind: "equip", objectId, slot }) as const,
  ).find((equip) => ownedWeaponChangeIssue(state, actorId, equip) === null);
  return draw === undefined ? undefined : { attack, bolt: magic.bolt, draw };
}

/** One act for each weapon that can become a bolt; like copies are offered once. */
export function weaponBoltThrowActs(
  state: BattleState,
  actorId: CombatantId,
): readonly BattleActDiscoveryCandidate[] {
  const thrower = boltThrower(state, actorId);
  if (thrower === undefined) return [];
  const { attack, offHandAttack } = thrower.origin;
  return [
    attack,
    offHandAttack ?? null,
    ...offeredOtherOwnedWeaponAttacks(state, thrower),
  ].flatMap((candidate) => {
    const throwable =
      candidate === null
        ? undefined
        : throwableWeapon(state, thrower, candidate);
    if (throwable === undefined) return [];
    const save = boltSaveHole(state, actorId, throwable);
    return save.targetIds.length === 0
      ? []
      : [
          {
            subject: {
              tag: "runtimeCommand" as const,
              actorId,
              command: "throwWeaponAsBolt" as const,
              weaponObjectId: throwable.attack.weaponObjectId,
            },
            initialHoles: [save],
          },
        ];
  });
}

/** A weapon becomes a bolt once a battle at most: no dawn comes during one. */
function boltHoleKey(
  state: BattleState,
  actorId: CombatantId,
  weaponObjectId: BattleObjectId,
  step: "save" | "damage",
) {
  const occurrence = JSON.stringify([state.battleId, actorId, weaponObjectId]);
  const key = `battle:thrown-weapon-bolt:${occurrence}:${step}`;
  return { holeId: holeId(key), holeInstanceKey: holeInstanceKey(key) };
}

/** The save of every creature but the thrower that the bolt's magic can reach. */
function boltSaveHole(
  state: BattleState,
  actorId: CombatantId,
  { attack, bolt }: ThrowableWeapon,
): BoltSaveHole {
  const { save, targetRangeFeet, lineWidthFeet } = bolt;
  return {
    kind: "savingThrowOutcome",
    ...boltHoleKey(state, actorId, attack.weaponObjectId, "save"),
    label: `Thrown weapon bolt ${save.ability.toUpperCase()} Saving Throws`,
    areaInput: {
      kind: "areaMembership",
      originAnchorId: actorId,
      lineToTarget: { targetRangeFeet, widthFeet: lineWidthFeet },
    },
    ...unitFeatureSavingThrowProjection({
      state,
      actorId,
      targetIds: combatantIdsOnBattlefield(state).filter(
        (targetId) => targetId !== actorId && itemMagicReaches(state, targetId),
      ),
      ability: save.ability,
      dc: { kind: "fixed", dc: save.dc },
      against: MAGIC_ITEM_MAGICAL_EFFECT_SOURCE,
    }),
  };
}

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
