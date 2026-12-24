// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.WEAPON_CORROSION
//
// Corrosive Form: what happens to a weapon that damages the creature.
// RAW: .references/srd-5.2.1/monsters-A-Z.md, "Black Pudding" and "Gray Ooze":
// "Any nonmagical weapon takes a cumulative −1 penalty to attack rolls
// immediately after dealing damage to the pudding and coming into contact with
// it. The weapon is destroyed if the penalty reaches −5." Nonmagical ammunition
// is destroyed too, but the attack has already spent it (ASSUMPTIONS.md A180).
import type { SupportedAttackActionOption } from "../battle-action-options.ts";
import { ammunitionRequirementForAttack } from "../battle-ammunition.ts";
import type {
  BattleCreatureState,
  BattleState,
} from "../battle-state-execution.ts";
import type { BattleObjectId, CombatantId } from "../identity.ts";
import { battleStateWithObjectCustody } from "./battle-object-lifecycle.ts";
import { battleWithCreature } from "./battle-with-creature.ts";
import {
  characterBoundWeaponAttacks,
  isCharacterBattleCreatureState,
} from "./creature-state-queries.ts";
import {
  characterWithWeaponAttackPenalty,
  weaponAttackPenalty,
} from "./weapon-attack-penalty.ts";
import { ownedWeaponIsMagic } from "./weapon-magic-in-effect.ts";

/**
 * The owned weapon that touches the target of an attack that deals damage: a
 * weapon that strikes or is thrown. One that fires ammunition stays away from
 * it. A Stat Block's attack isn't bound to a weapon item (ASSUMPTIONS.md A180).
 */
export function attackContactWeapon(
  attack: SupportedAttackActionOption,
): BattleObjectId | null {
  return attack.kind === "weapon" &&
    ammunitionRequirementForAttack(attack) === null
    ? attack.weaponObjectId
    : null;
}

type WeaponDamageDealt = {
  readonly wielderId: CombatantId;
  /** The damaged creature as it was before the damage. */
  readonly target: BattleCreatureState | undefined;
  readonly damageAmount: number;
  readonly contactWeaponObjectId: BattleObjectId | null;
};

/** The state after a weapon dealt this damage to the creature. */
export function stateAfterWeaponCorrosion(
  state: BattleState,
  damage: WeaponDamageDealt,
): BattleState {
  const trait = weaponCorrosionTrait(damage.target);
  const weapon = nonmagicalContactWeapon(state, damage);
  if (trait === undefined || weapon === undefined || damage.damageAmount <= 0)
    return state;
  const { wielder, weaponObjectId } = weapon;
  const penalty = weaponAttackPenalty(wielder, weaponObjectId) + 1;
  const destroyed = penalty >= trait.weaponDestroyedAtPenalty;
  const corroded = battleWithCreature(
    state,
    characterWithWeaponAttackPenalty(
      wielder,
      weaponObjectId,
      destroyed ? 0 : penalty,
    ),
  );
  return destroyed
    ? battleStateWithObjectCustody(
        corroded,
        wielder.combatantId,
        weaponObjectId,
        { kind: "destroyed" },
      )
    : corroded;
}

/** The creature's Corrosive Form, if it has it. */
export function weaponCorrosionTrait(
  creature: BattleCreatureState | undefined,
) {
  return creature?.origin.kind === "statBlock"
    ? creature.origin.mechanics.weaponCorrosion
    : undefined;
}

/** The character's weapon that dealt the damage, unless it is a magic one. */
function nonmagicalContactWeapon(
  state: BattleState,
  { wielderId, contactWeaponObjectId }: WeaponDamageDealt,
) {
  const wielder = state.combatants.get(wielderId);
  if (
    contactWeaponObjectId === null ||
    wielder === undefined ||
    !isCharacterBattleCreatureState(wielder)
  ) {
    return undefined;
  }
  const weapon = characterBoundWeaponAttacks(wielder).find(
    ({ weaponObjectId }) => weaponObjectId === contactWeaponObjectId,
  );
  return weapon === undefined || ownedWeaponIsMagic(state, wielderId, weapon)
    ? undefined
    : { wielder, weaponObjectId: contactWeaponObjectId };
}
