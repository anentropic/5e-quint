// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.REDUCED_TO_ZERO_HIT_POINTS_ON_HIT
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Phase Spider, "Bite": "If this
// damage reduces the target to 0 Hit Points, the target becomes Stable, and it
// has the Poisoned condition for 1 hour. While Poisoned, the target also has
// the Paralyzed condition." Vampire Familiar, "Umbral Dagger", says the same of
// the attack. Gibbering Mouther, "Bite": "The target dies if it is reduced to 0
// Hit Points by this attack. Its body is then absorbed into the mouther,
// leaving only equipment behind." Mummy, "Rotting Fist": "A creature dies and
// turns to dust if reduced to 0 Hit Points by this attack."
import { elapsedTimeTicksFromTimeSpanDuration } from "@dnd/shared-algebras/elapsed-time-algebra";
import type { CreatureAttackRollMechanics } from "@dnd/surface/surface/types";
import { Match, Result } from "effect";
import type {
  StatBlockAttackReducedToZeroHitPointsEffect,
  StatBlockAttackZeroHitPointOutcome,
  StatBlockAttackZeroHitPointRider,
  SupportedAttackActionOption,
  SupportedCreatureAttackRollMechanics,
} from "./battle-action-options.ts";
import { statBlockAttackHitEffectIsCurse } from "./statblock-attack-curse-support.ts";
import { supportedStatBlockAttackHitConditionRiderEffect } from "./statblock-attack-hit-condition-support.ts";

type CreatureAttackHitEffect = CreatureAttackRollMechanics["onHit"][number];

export function statBlockAttackHitEffectIsReducedToZeroHitPoints(
  effect: CreatureAttackHitEffect,
): effect is StatBlockAttackReducedToZeroHitPointsEffect {
  return (
    effect.kind === "target_reduced_to_0_hit_points" &&
    (effect.outcome.kind === "dies" ||
      (effect.outcome.condition === "poisoned" &&
        effect.outcome.whileAffected.condition === "paralyzed"))
  );
}

/**
 * What a hit does to a target it reduces to 0 Hit Points: its last effect,
 * after base damage and at most a size-gated condition (the Gibbering
 * Mouther's Prone) or a curse (the Mummy's). An empty list is a hit without
 * one; `null` is one the battle can't place.
 */
export function supportedStatBlockAttackZeroHitPointRiders(
  attack: SupportedCreatureAttackRollMechanics,
): readonly StatBlockAttackZeroHitPointRider[];
export function supportedStatBlockAttackZeroHitPointRiders(
  attack: Pick<CreatureAttackRollMechanics, "onHit">,
): readonly StatBlockAttackZeroHitPointRider[] | null;
export function supportedStatBlockAttackZeroHitPointRiders({
  onHit,
}: Pick<CreatureAttackRollMechanics, "onHit">):
  | readonly StatBlockAttackZeroHitPointRider[]
  | null {
  if (
    !onHit.some((effect) => effect.kind === "target_reduced_to_0_hit_points")
  ) {
    return [];
  }
  const last = onHit.at(-1);
  return last !== undefined &&
    statBlockAttackHitEffectIsReducedToZeroHitPoints(last) &&
    onHit
      .slice(0, -1)
      .every(
        (effect) =>
          effect.kind === "damage" ||
          statBlockAttackHitEffectIsCurse(effect) ||
          supportedStatBlockAttackHitConditionRiderEffect(effect) !== null,
      )
    ? [zeroHitPointRider(last)]
    : null;
}

function zeroHitPointRider({
  outcome,
}: StatBlockAttackReducedToZeroHitPointsEffect): StatBlockAttackZeroHitPointRider {
  return Match.value(outcome).pipe(
    Match.discriminatorsExhaustive("kind")({
      becomes_stable: ({ condition, duration, whileAffected }) => ({
        kind: "becomesStable" as const,
        condition,
        // The Surface schema admits only positive whole amounts of a time unit.
        durationTicks: Result.getOrThrow(
          elapsedTimeTicksFromTimeSpanDuration(duration),
        ),
        dependentCondition: whileAffected.condition,
      }),
      dies: ({ body }) => ({
        kind: "diesWithoutBody" as const,
        bodyLost:
          body === "turns_to_dust"
            ? ("turnedToDust" as const)
            : ("absorbed" as const),
      }),
    }),
  );
}

/** What the attack's hit does at 0 Hit Points, if it says. */
export function attackZeroHitPointOutcome(
  attack: SupportedAttackActionOption,
): StatBlockAttackZeroHitPointOutcome | undefined {
  if (attack.kind !== "statBlockAttack") return undefined;
  const rider = attack.attack.onHit.zeroHitPointRider;
  return rider === undefined
    ? undefined
    : { procedureRef: attack.procedureRef, rider };
}
