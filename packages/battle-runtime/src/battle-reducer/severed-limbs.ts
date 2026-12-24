// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.SEVERED_LIMBS

import { NonNegativeInteger } from "@dnd/shared/types";
import type { DamageType } from "@dnd/surface/surface/types";

import type {
  BattleCreatureState,
  BattleState,
  StatBlockBattleCreatureState,
} from "../battle-state-execution.ts";
import type { CombatantId } from "../identity.ts";
import type {
  AdmittedBattleStatBlockCombatant,
  BattleSeverableLimbs,
} from "../stat-block-combatant-execution-state.ts";
import {
  statBlockExecutionWithSeveredLimbs,
  type StatBlockSeveredLimbsState,
} from "../stat-block-execution-state.ts";
import {
  BATTLE_EXHAUSTION_LEVELS,
  LETHAL_EXHAUSTION_LEVEL,
  type BattleExhaustionLevel,
} from "./exhaustion.ts";
import { combatantIsBloodied } from "./hit-point-maximum.ts";

/**
 * SRD 5.2.1 monsters-A-Z.md, "Troll", Loathsome Limbs (ASSUMPTIONS.md A186
 * records the readings).
 */
export type CreatureWithSeverableLimbs = {
  readonly creature: StatBlockBattleCreatureState;
  readonly trait: BattleSeverableLimbs;
  readonly limbs: StatBlockSeveredLimbsState;
};

export function creatureWithSeverableLimbs(
  creature: BattleCreatureState,
): CreatureWithSeverableLimbs | null {
  const { origin } = creature;
  if (origin.kind !== "statBlock") return null;
  const trait = origin.mechanics.severableLimbs;
  const limbs = origin.execution.severedLimbs;
  return trait === undefined || limbs === undefined
    ? null
    : { creature: { ...creature, origin }, trait, limbs };
}

function withLimbs(
  creature: StatBlockBattleCreatureState,
  limbs: StatBlockSeveredLimbsState,
): StatBlockBattleCreatureState {
  return {
    ...creature,
    origin: {
      ...creature.origin,
      execution: statBlockExecutionWithSeveredLimbs(
        creature.origin.execution,
        limbs,
      ),
    },
  };
}

/** The creature after it takes damage, which counts toward severing a limb. */
export function creatureLimbsAfterDamage(
  creature: BattleCreatureState,
  damage: { readonly damageByType: ReadonlyMap<DamageType, number> },
): BattleCreatureState {
  const limbed = creatureWithSeverableLimbs(creature);
  if (limbed === null) return creature;
  const { trait, limbs } = limbed;
  return withLimbs(limbed.creature, {
    ...limbs,
    damageTakenThisTurn: NonNegativeInteger(
      limbs.damageTakenThisTurn +
        Math.floor(damage.damageByType.get(trait.damageType) ?? 0),
    ),
  });
}

/** The limb that the turn that ends severs, if it severs one of the creature's. */
export function limbSeveredByTurn({
  creature,
  trait,
  limbs,
}: CreatureWithSeverableLimbs): AdmittedBattleStatBlockCombatant | undefined {
  return limbs.damageTakenThisTurn >= trait.damageInTurn &&
    combatantIsBloodied(creature)
    ? trait.limbs[limbs.severedLimbIds.length]
    : undefined;
}

/** The ids that the creature's limbs have, or get once they are severed. */
export function severableLimbIds(
  creature: BattleCreatureState,
): readonly CombatantId[] {
  return (
    creatureWithSeverableLimbs(creature)?.trait.limbs.map(
      (limb) => limb.combatantId,
    ) ?? []
  );
}

/** Whether a combatant has the id, or a limb gets it once it is severed. */
export function combatantIdIsInUse(
  { combatants }: Pick<BattleState, "combatants">,
  id: CombatantId,
): boolean {
  return (
    combatants.has(id) ||
    [...combatants.values()].some((creature) =>
      severableLimbIds(creature).includes(id),
    )
  );
}

/**
 * An id that keeps the creature out of the battle: its own, or one of its
 * limbs'. A limb is admitted for a combatant that is new to the battle, so its
 * id can't be that of one that left either.
 */
export function idThatKeepsCreatureOut(
  state: Pick<BattleState, "combatants" | "executionScopeCursors">,
  creature: BattleCreatureState,
): CombatantId | undefined {
  return combatantIdIsInUse(state, creature.combatantId)
    ? creature.combatantId
    : severableLimbIds(creature).find((id) =>
        state.executionScopeCursors.has(id),
      );
}

/** The creature as a turn ends that severed a limb, which became this one. */
export function creatureAfterLimbSevered(
  { creature, limbs }: CreatureWithSeverableLimbs,
  limbId: CombatantId,
): StatBlockBattleCreatureState {
  return withLimbs(creature, {
    ...limbs,
    missingLimbs: NonNegativeInteger(limbs.missingLimbs + 1),
    severedLimbIds: [...limbs.severedLimbIds, limbId],
  });
}

/** The creature as a turn ends: the damage of "that turn" is counted anew. */
export function creatureLimbsAfterTurn(
  creature: BattleCreatureState,
): BattleCreatureState {
  const limbed = creatureWithSeverableLimbs(creature);
  return limbed === null || limbed.limbs.damageTakenThisTurn === 0
    ? creature
    : withLimbs(limbed.creature, {
        ...limbed.limbs,
        damageTakenThisTurn: NonNegativeInteger(0),
      });
}

/** The creature once it regains Hit Points, which grows its missing limbs back. */
export function creatureWithLimbsRegrown(
  creature: BattleCreatureState,
): BattleCreatureState {
  const limbed = creatureWithSeverableLimbs(creature);
  return limbed === null || limbed.limbs.missingLimbs === 0
    ? creature
    : withLimbs(limbed.creature, {
        ...limbed.limbs,
        missingLimbs: NonNegativeInteger(0),
      });
}

/** The creature's Exhaustion level and the one each missing limb adds. */
function exhaustionLevelWithMissingLimbs(
  creature: BattleCreatureState,
): number {
  return (
    creature.exhaustionLevel +
    (creatureWithSeverableLimbs(creature)?.limbs.missingLimbs ?? 0)
  );
}

/** Whether the limbs the creature misses leave it with a level that kills it. */
export function missingLimbsKill(creature: BattleCreatureState): boolean {
  return exhaustionLevelWithMissingLimbs(creature) >= LETHAL_EXHAUSTION_LEVEL;
}

/**
 * The creature's Exhaustion level, missing limbs included. One that something
 * keeps alive at the lethal level stays at the one before it.
 */
export function creatureExhaustionLevel(
  creature: BattleCreatureState,
): BattleExhaustionLevel {
  return BATTLE_EXHAUSTION_LEVELS.reduce((highest, level) =>
    level <= exhaustionLevelWithMissingLimbs(creature) ? level : highest,
  );
}
