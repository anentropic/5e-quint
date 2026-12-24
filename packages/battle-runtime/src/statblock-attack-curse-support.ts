// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.CURSE_ON_HIT
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Mummy, "Rotting Fist": "If the
// target is a creature, it is cursed. While cursed, the target can't regain Hit
// Points, its Hit Point maximum doesn't return to normal when finishing a Long
// Rest, and its Hit Point maximum decreases by 10 (3d6) every 24 hours that
// elapse." Mummy Lord, "Rotting Fist": "it gains no benefit from finishing a
// Long Rest".
import { PositiveInteger } from "@dnd/shared/types";
import type { CreatureAttackRollMechanics } from "@dnd/surface/surface/types";
import type {
  StatBlockAttackCurse,
  StatBlockAttackCurseEffect,
  SupportedAttackActionOption,
  SupportedCreatureAttackRollMechanics,
} from "./battle-action-options.ts";

type CreatureAttackHitEffect = CreatureAttackRollMechanics["onHit"][number];
type CreatureAttackHitEffects = Pick<CreatureAttackRollMechanics, "onHit">;

export function statBlockAttackHitEffectIsCurse(
  effect: CreatureAttackHitEffect,
): effect is StatBlockAttackCurseEffect {
  return effect.kind === "curse_target";
}

/**
 * The curse a hit puts on its target: after base damage alone, and before what
 * the hit does at 0 Hit Points. An empty list is a hit without one; `null` is
 * one the battle can't place.
 */
export function supportedStatBlockAttackCurses(
  attack: SupportedCreatureAttackRollMechanics,
): readonly StatBlockAttackCurse[];
export function supportedStatBlockAttackCurses(
  attack: CreatureAttackHitEffects,
): readonly StatBlockAttackCurse[] | null;
export function supportedStatBlockAttackCurses(
  attack: CreatureAttackHitEffects,
): readonly StatBlockAttackCurse[] | null {
  const effects: readonly CreatureAttackHitEffect[] = attack.onHit;
  if (!effects.some(statBlockAttackHitEffectIsCurse)) return [];
  const curse = effects.at(-2);
  return curse !== undefined &&
    statBlockAttackHitEffectIsCurse(curse) &&
    effects.at(-1)?.kind === "target_reduced_to_0_hit_points" &&
    effects.slice(0, -2).every((effect) => effect.kind === "damage")
    ? [curseOnTarget(curse)]
    : null;
}

function curseOnTarget({
  whileCursed: { longRest, hitPointMaximumDecrease },
}: StatBlockAttackCurseEffect): StatBlockAttackCurse {
  const { amount, every } = hitPointMaximumDecrease;
  return {
    longRest:
      longRest === "gives_no_benefit"
        ? "givesNoBenefit"
        : "keepsHitPointMaximumReduced",
    hitPointMaximumDecrease: {
      expr: amount.expr,
      every: { amount: PositiveInteger(every.amount), unit: every.unit },
    },
  };
}

/** The curse the attack's hit puts on its target, if it has one. */
export function attackCurse(
  attack: SupportedAttackActionOption,
): StatBlockAttackCurse | undefined {
  return attack.kind === "statBlockAttack"
    ? attack.attack.onHit.curse
    : undefined;
}
