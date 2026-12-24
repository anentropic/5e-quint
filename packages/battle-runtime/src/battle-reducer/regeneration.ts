// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.REGENERATION

import type { DamageType } from "@dnd/surface/surface/types";

import type { StatBlockTraitRegeneration } from "../battle-action-options.ts";
import type {
  BattleCreatureState,
  StatBlockBattleCreatureState,
} from "../battle-state-execution.ts";
import {
  statBlockExecutionWithRegeneration,
  type StatBlockRegenerationState,
} from "../stat-block-execution-state.ts";
import {
  zeroHpLifecycleIsTerminal,
  type ZeroHpLifecycle,
} from "../zero-hp-lifecycle.ts";

/**
 * SRD 5.2.1 monsters-A-Z.md, "Oni", "Shield Guardian" and "Troll",
 * Regeneration (ASSUMPTIONS.md A161 records the readings).
 */
type CreatureDamageStopsRegenerating = {
  readonly creature: StatBlockBattleCreatureState;
  readonly trait: Extract<
    StatBlockTraitRegeneration,
    { readonly kind: "diesOnlyWithoutIt" }
  >;
  readonly regeneration: StatBlockRegenerationState;
};

function creatureDamageStopsRegenerating(
  creature: BattleCreatureState,
): CreatureDamageStopsRegenerating | null {
  const { origin } = creature;
  if (origin.kind !== "statBlock") return null;
  const trait = origin.mechanics.regeneration;
  const regeneration = origin.execution.regeneration;
  return trait?.kind !== "diesOnlyWithoutIt" || regeneration === undefined
    ? null
    : { creature: { ...creature, origin }, trait, regeneration };
}

function withRegeneration(
  creature: StatBlockBattleCreatureState,
  regeneration: StatBlockRegenerationState,
): StatBlockBattleCreatureState {
  return {
    ...creature,
    origin: {
      ...creature.origin,
      execution: statBlockExecutionWithRegeneration(
        creature.origin.execution,
        regeneration,
      ),
    },
  };
}

/** What 0 Hit Points do to a Stat Block's creature. */
export function statBlockZeroHpLifecycle(
  regeneration: StatBlockTraitRegeneration | undefined,
): Exclude<ZeroHpLifecycle, { readonly policy: "usesDeathSavingThrows" }> {
  return regeneration?.kind === "diesOnlyWithoutIt"
    ? { policy: "diesAtTurnStartAtZeroHp", dead: false }
    : { policy: "diesAtZeroHp" };
}

/** The creature after it takes damage, which can stop it on its next turn. */
export function creatureRegenerationAfterDamage(
  creature: BattleCreatureState,
  damage: {
    readonly damageAmount: number;
    readonly damageByType: ReadonlyMap<DamageType, number>;
  },
): BattleCreatureState {
  const regenerating = creatureDamageStopsRegenerating(creature);
  return regenerating !== null &&
    damage.damageAmount >= 1 &&
    regenerating.trait.preventedByDamageTypes.some((damageType) =>
      damage.damageByType.has(damageType),
    )
    ? withRegeneration(regenerating.creature, {
        ...regenerating.regeneration,
        preventedNextTurn: true,
      })
    : creature;
}

/**
 * The creature as its own turn starts, before anything happens there: what it
 * took since its last turn started counts for this one, and what it takes from
 * now on for the next.
 */
export function creatureRegenerationAtOwnTurnStart(
  creature: BattleCreatureState,
): BattleCreatureState {
  const regenerating = creatureDamageStopsRegenerating(creature);
  return regenerating === null
    ? creature
    : withRegeneration(regenerating.creature, {
        preventedThisTurn: regenerating.regeneration.preventedNextTurn,
        preventedNextTurn: false,
      });
}

/**
 * The Hit Points the creature's trait has it regain as this turn of its starts,
 * 0 when damage stopped it while it lies at 0 Hit Points and so dies, or null
 * when the trait does nothing.
 */
export function turnStartRegenerationHitPoints(
  creature: BattleCreatureState,
): number | null {
  if (
    creature.origin.kind !== "statBlock" ||
    zeroHpLifecycleIsTerminal(creature)
  ) {
    return null;
  }
  const { mechanics, execution } = creature.origin;
  const trait = mechanics.regeneration;
  if (trait === undefined) return null;
  // At 0 Hit Points, one that dies there is dead already.
  if (execution.regeneration?.preventedThisTurn !== true) {
    return trait.hitPoints;
  }
  return Number(creature.hp) === 0 ? 0 : null;
}
