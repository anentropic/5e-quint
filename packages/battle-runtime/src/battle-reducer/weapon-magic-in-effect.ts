// KERNEL-COVERAGE: runtime-owner BATTLE.ITEM.WEAPON_BONUS_TEMPLATE
//
// Whether a weapon is a magic weapon now, and the bonus that its own magic or a
// spell (Magic Weapon) gives it. A leaf of reads, so what happens to a weapon
// that deals damage can ask it as well as the attack does.
import type {
  BattleActiveEffect,
  BattleState,
  WeaponAttackDamageEnhancementBonus,
} from "../battle-state-execution.ts";
import type {
  BoundCharacterWeaponAttackActionOption,
  CharacterWeaponAttackExecutionWeapon,
} from "../battle-action-options.ts";
import type {
  BattleObjectId,
  BattleProcedureExecutionRef,
  CombatantId,
} from "../identity.ts";
import { weaponAttackDamageEnhancementBonus } from "./spell-modifier-binding.ts";

/** Whether this owned weapon is a magic weapon now, by itself or by a spell. */
export function ownedWeaponIsMagic(
  state: BattleState,
  ownerId: CombatantId,
  { weapon, weaponObjectId }: BoundCharacterWeaponAttackActionOption,
): boolean {
  return (
    weapon.magic !== undefined ||
    battleWeaponItemHasWeaponAttackDamageEnhancement(
      state,
      ownerId,
      weaponObjectId,
    )
  );
}

/**
 * The bonus a magic weapon's template adds to its attack and damage rolls
 * now. SRD 5.2.1 magic-items.md "Weapon, +1, +2, or +3": "You have a bonus to
 * attack rolls and damage rolls made with this magic weapon." A weapon whose
 * wielder lacks the Attunement it requires adds nothing. Nothing suppresses
 * the bonus yet; Antimagic Field's suppression of magic items would.
 */
export function weaponMagicBonusInEffect(
  weapon: CharacterWeaponAttackExecutionWeapon,
): WeaponAttackDamageEnhancementBonus | null {
  return weapon.magic?.kind === "bonusTemplate" ? weapon.magic.bonus : null;
}

type WeaponAttackDamageEnhancementEffect = Extract<
  BattleActiveEffect,
  { readonly kind: "weaponAttackDamageEnhancement" }
>;

type WeaponAttackDamageEnhancementExclusion = {
  readonly exceptSourceCombatantId?: CombatantId;
  readonly exceptSourceProcedureRef?: BattleProcedureExecutionRef;
};

export function battleWeaponItemHasWeaponAttackDamageEnhancement(
  state: BattleState,
  holderCombatantId: CombatantId,
  weaponItemId: BattleObjectId,
  exclusion: WeaponAttackDamageEnhancementExclusion = {},
): boolean {
  return (
    battleWeaponItemWeaponAttackDamageEnhancementBonus(
      state,
      holderCombatantId,
      weaponItemId,
      exclusion,
    ) !== null
  );
}

export function battleWeaponItemWeaponAttackDamageEnhancementBonus(
  state: BattleState,
  holderCombatantId: CombatantId,
  weaponItemId: BattleObjectId,
  exclusion: WeaponAttackDamageEnhancementExclusion = {},
): WeaponAttackDamageEnhancementBonus | null {
  const bonuses = [...state.combatants.values()].flatMap((combatant) =>
    combatant.activeEffects.flatMap((effect) => {
      if (
        !isWeaponAttackDamageEnhancementEffect(effect) ||
        effect.holderCombatantId !== holderCombatantId ||
        effect.weaponItemId !== weaponItemId ||
        weaponAttackDamageEnhancementEffectExcluded(effect, exclusion)
      ) {
        return [];
      }
      const bonus = weaponAttackDamageEnhancementBonus(state, effect);
      return bonus === undefined ? [] : [bonus];
    }),
  );
  return bonuses.reduce<WeaponAttackDamageEnhancementBonus | null>(
    (highest, bonus) => (highest === null || bonus > highest ? bonus : highest),
    null,
  );
}

function isWeaponAttackDamageEnhancementEffect(
  effect: BattleActiveEffect,
): effect is WeaponAttackDamageEnhancementEffect {
  return effect.kind === "weaponAttackDamageEnhancement";
}

function weaponAttackDamageEnhancementEffectExcluded(
  effect: WeaponAttackDamageEnhancementEffect,
  exclusion: WeaponAttackDamageEnhancementExclusion,
): boolean {
  return (
    exclusion.exceptSourceCombatantId !== undefined &&
    effect.sourceCombatantId === exclusion.exceptSourceCombatantId &&
    (exclusion.exceptSourceProcedureRef === undefined ||
      effect.sourceProcedureRef === exclusion.exceptSourceProcedureRef)
  );
}
