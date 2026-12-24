// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.DAMAGE_ABSORPTION BATTLE.STAT_BLOCK.PENALTY_AFTER_DAMAGE BATTLE.STAT_BLOCK.NO_HIT_POINT_REGAIN

import type { DamageType } from "@dnd/surface/surface/types";

import type { StatBlockTraitPenaltyAfterDamage } from "../battle-action-options.ts";
import type {
  BattleCreatureState,
  StatBlockBattleCreatureState,
} from "../battle-state-execution.ts";
import {
  statBlockExecutionWithPenaltyAfterDamage,
  type StatBlockPenaltyAfterDamageState,
} from "../stat-block-execution-state.ts";

/**
 * SRD 5.2.1 monsters-A-Z.md, "Clay Golem", "Flesh Golem", "Iron Golem",
 * "Shambling Mound" and "Water Elemental", and the swarms there and in
 * animals.md (ASSUMPTIONS.md A172 records the readings).
 */
type CreatureWithPenaltyAfterDamage = {
  readonly creature: StatBlockBattleCreatureState;
  readonly trait: StatBlockTraitPenaltyAfterDamage;
  readonly penalty: StatBlockPenaltyAfterDamageState;
};

function creatureWithPenaltyAfterDamage(
  creature: BattleCreatureState,
): CreatureWithPenaltyAfterDamage | null {
  const { origin } = creature;
  if (origin.kind !== "statBlock") return null;
  const trait = origin.mechanics.penaltyAfterDamage;
  const penalty = origin.execution.penaltyAfterDamage;
  return trait === undefined || penalty === undefined
    ? null
    : { creature: { ...creature, origin }, trait, penalty };
}

function withPenaltyAfterDamage(
  creature: StatBlockBattleCreatureState,
  penalty: StatBlockPenaltyAfterDamageState,
): StatBlockBattleCreatureState {
  return {
    ...creature,
    origin: {
      ...creature.origin,
      execution: statBlockExecutionWithPenaltyAfterDamage(
        creature.origin.execution,
        penalty,
      ),
    },
  };
}

/** Whether a trait of the creature turns damage of this type into Hit Points. */
export function creatureAbsorbsDamageType(
  creature: BattleCreatureState,
  damageType: DamageType,
): boolean {
  return (
    creature.origin.kind === "statBlock" &&
    creature.origin.mechanics.absorbedDamageTypes.includes(damageType)
  );
}

/** Whether a trait keeps the creature from regaining Hit Points or gaining Temporary ones. */
export function creatureCannotGainHitPoints(
  creature: BattleCreatureState,
): boolean {
  return (
    creature.origin.kind === "statBlock" &&
    creature.origin.mechanics.cannotGainHitPoints
  );
}

/** The creature after it takes damage, which can bring its trait's penalty on. */
export function creaturePenaltyAfterDamage(
  creature: BattleCreatureState,
  damage: {
    readonly damageAmount: number;
    readonly damageByType: ReadonlyMap<DamageType, number>;
  },
): BattleCreatureState {
  const penalized = creatureWithPenaltyAfterDamage(creature);
  return penalized !== null &&
    damage.damageAmount >= 1 &&
    damage.damageByType.has(penalized.trait.damageType)
    ? withPenaltyAfterDamage(penalized.creature, {
        ...penalized.penalty,
        lastsThroughNextTurn: true,
      })
    : creature;
}

/** The creature as its own turn starts: its next turn is now this one. */
export function creaturePenaltyAtOwnTurnStart(
  creature: BattleCreatureState,
): BattleCreatureState {
  const penalized = creatureWithPenaltyAfterDamage(creature);
  return penalized === null
    ? creature
    : withPenaltyAfterDamage(penalized.creature, {
        lastsThroughThisTurn: penalized.penalty.lastsThroughNextTurn,
        lastsThroughNextTurn: false,
      });
}

/**
 * The creature as its own turn ends. A penalty that damage on this turn brought
 * on lasts through its next one.
 */
export function creaturePenaltyAfterOwnTurn(
  creature: BattleCreatureState,
): BattleCreatureState {
  const penalized = creatureWithPenaltyAfterDamage(creature);
  return penalized === null
    ? creature
    : withPenaltyAfterDamage(penalized.creature, {
        ...penalized.penalty,
        lastsThroughThisTurn: false,
      });
}

function penaltyInEffect(
  creature: BattleCreatureState,
): StatBlockTraitPenaltyAfterDamage | null {
  const penalized = creatureWithPenaltyAfterDamage(creature);
  return penalized !== null &&
    (penalized.penalty.lastsThroughThisTurn ||
      penalized.penalty.lastsThroughNextTurn)
    ? penalized.trait
    : null;
}

/** Whether damage has given the creature Disadvantage on attack rolls and ability checks. */
export function creatureHasRollDisadvantageAfterDamage(
  creature: BattleCreatureState,
): boolean {
  return (
    penaltyInEffect(creature)?.kind === "attackRollAndAbilityCheckDisadvantage"
  );
}

/** The feet that damage has taken off the creature's Speed. */
export function speedReductionFeetAfterDamage(
  creature: BattleCreatureState,
): number {
  const penalty = penaltyInEffect(creature);
  return penalty?.kind === "speedReduction" ? penalty.reductionFeet : 0;
}
