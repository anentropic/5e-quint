// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.WEAPON_CORROSION
//
// The penalty a corroded weapon has to attack rolls. It belongs to the weapon,
// so it stays with it in hand, sheathed, on the ground and after a throw.
import { isReadonlyArrayNonEmpty } from "effect/Array";
import {
  attackBonus,
  PositiveInteger,
  type ReadonlyNonEmptyArray,
} from "@dnd/shared/types";
import type {
  BoundCharacterWeaponAttackActionOption,
  CharacterWeaponAttackAbilityChoice,
  CharacterWeaponAttackActionOption,
} from "../battle-action-options.ts";
import type {
  BattleCreatureState,
  CharacterBattleCreatureState,
} from "../battle-state-execution.ts";
import type { BattleObjectId } from "../identity.ts";
import { mapReadonlyNonEmptyArray } from "../readonly-non-empty-array.ts";

/** The penalty one of the creature's weapons has to attack rolls now, or 0. */
export function weaponAttackPenalty(
  owner: BattleCreatureState | undefined,
  weaponObjectId: BattleObjectId,
): number {
  if (owner?.origin.kind !== "character") return 0;
  return (
    owner.origin.weaponAttackPenalties?.find(
      (entry) => entry.weaponObjectId === weaponObjectId,
    )?.penalty ?? 0
  );
}

/** The character with this penalty on one of its weapons; 0 takes it off. */
export function characterWithWeaponAttackPenalty(
  owner: CharacterBattleCreatureState,
  weaponObjectId: BattleObjectId,
  penalty: number,
): CharacterBattleCreatureState {
  const { weaponAttackPenalties, ...origin } = owner.origin;
  const penalties = [
    ...(weaponAttackPenalties ?? []).filter(
      (entry) => entry.weaponObjectId !== weaponObjectId,
    ),
    ...(penalty === 0
      ? []
      : [{ weaponObjectId, penalty: PositiveInteger(penalty) }]),
  ];
  return {
    ...owner,
    origin: isReadonlyArrayNonEmpty(penalties)
      ? { ...origin, weaponAttackPenalties: penalties }
      : origin,
  };
}

/**
 * The attack with its weapon's penalty as it is now. An attack that follows
 * another in the same hit (Cleave) was worked out before the weapon corroded,
 * so what the option already has taken off is put back first.
 */
export function weaponAttackWithCurrentPenalty(
  owner: BattleCreatureState | undefined,
  attack: BoundCharacterWeaponAttackActionOption,
): BoundCharacterWeaponAttackActionOption;
export function weaponAttackWithCurrentPenalty(
  owner: BattleCreatureState | undefined,
  attack: CharacterWeaponAttackActionOption,
): CharacterWeaponAttackActionOption;
export function weaponAttackWithCurrentPenalty(
  owner: BattleCreatureState | undefined,
  attack: CharacterWeaponAttackActionOption,
): CharacterWeaponAttackActionOption {
  const penalty = weaponAttackPenalty(owner, attack.weaponObjectId);
  const { attackPenalty: applied = 0, ...withoutPenalty } = attack;
  if (penalty === applied) return attack;
  return {
    ...weaponAttackWithAttackBonusChange(withoutPenalty, applied - penalty),
    ...(penalty === 0 ? {} : { attackPenalty: PositiveInteger(penalty) }),
  };
}

/** The attack with this much more, or less, on every attack roll it can make. */
export function weaponAttackWithAttackBonusChange(
  attack: CharacterWeaponAttackActionOption,
  change: number,
): CharacterWeaponAttackActionOption {
  return {
    ...attack,
    attackBonus: attackBonus(
      Number(attack.attackBonus ?? attack.abilityModifier) + change,
    ),
    ...(attack.alternateAbilityChoices === undefined
      ? {}
      : {
          alternateAbilityChoices: abilityChoicesWithAttackBonusChange(
            attack.alternateAbilityChoices,
            change,
          ),
        }),
  };
}

function abilityChoicesWithAttackBonusChange(
  choices: ReadonlyNonEmptyArray<CharacterWeaponAttackAbilityChoice>,
  change: number,
): ReadonlyNonEmptyArray<CharacterWeaponAttackAbilityChoice> {
  return mapReadonlyNonEmptyArray(choices, (choice) => ({
    ...choice,
    attackBonus: attackBonus(Number(choice.attackBonus) + change),
  }));
}
