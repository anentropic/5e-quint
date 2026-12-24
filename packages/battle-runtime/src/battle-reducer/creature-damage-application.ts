// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.MELEE_HIT_RETALIATORY_DAMAGE BATTLE.STAT_BLOCK.TURN_DAMAGE
//
// Damage that a frame of its own deals to a creature: what lowers it, what
// taking it asks, and the damage itself.
import type { DamageType } from "@dnd/shared/types";

import { optionalProperty } from "../optional-property.ts";
import type {
  BattleCreatureState,
  BattleFill,
  BattleHoleId,
  BattleState,
} from "../battle-state-execution.ts";
import type { CombatantId } from "../identity.ts";
import {
  applyAvailableSourceDamageRollPenalty,
  applyAvailableSpellDamageReduction,
  damageTakenByTarget,
  type DamageTaken,
  sourceDamageRollPenaltyRollForDamageRoll,
  spellDamageReductionRollForTarget,
} from "./damage-helpers.ts";
import {
  damageLifecycleAnswers,
  fillsOfKind,
  type PendingDamage,
} from "./damage-lifecycle-answers.ts";
import { resolveDamageRelationshipApplication } from "./damage-relationship-decisions.ts";
import type { SaveGatedConditionDamageOccurrenceKey } from "./staged-condition-repeat-save.ts";

export type SourcePenalizedDamage =
  | {
      readonly tag: "ok";
      readonly damageByType: ReadonlyMap<DamageType, number>;
      /** The holes that were answered. */
      readonly holeIds: readonly BattleHoleId[];
    }
  | Exclude<
      ReturnType<typeof applyAvailableSourceDamageRollPenalty>,
      { readonly tag: "ok" }
    >;

/** The damage of a roll, after a spell that lowers its source's damage rolls. */
export function damageAfterSourcePenalty(input: {
  readonly source: BattleCreatureState | undefined;
  readonly damageByType: ReadonlyMap<DamageType, number>;
  readonly rolls: readonly Extract<
    BattleFill,
    { readonly kind: "rolledDice" }
  >[];
  readonly damageRollHoleId: BattleHoleId;
}): SourcePenalizedDamage {
  const { source, damageByType, rolls, damageRollHoleId } = input;
  const roll = sourceDamageRollPenaltyRollForDamageRoll(
    rolls,
    source,
    damageByType,
    damageRollHoleId,
  );
  const penalized = applyAvailableSourceDamageRollPenalty(
    source,
    damageByType,
    damageRollHoleId,
    roll,
  );
  return penalized.tag === "ok"
    ? { ...penalized, holeIds: roll === undefined ? [] : [roll.holeId] }
    : penalized;
}

/** One creature's share of the damage, and everything that was answered. */
export type CreatureDamageOccurrence = {
  /** The state it is dealt in, after the damage before it. */
  readonly state: BattleState;
  readonly target: BattleCreatureState;
  readonly damageByType: ReadonlyMap<DamageType, number>;
  readonly fills: readonly BattleFill[];
  readonly damageEventHoleId: BattleHoleId;
  readonly repeatSaveOccurrenceKey: SaveGatedConditionDamageOccurrenceKey;
  /** The creature that deals it, unless no creature does. */
  readonly damageSourceId: CombatantId | undefined;
  /** Every creature the same damage is dealt to, when there can be several. */
  readonly damagedTogether?: readonly CombatantId[];
};

export type CreatureDamageResolution =
  | {
      readonly tag: "ok";
      readonly state: BattleState;
      readonly damageAmount: number;
      /** The holes that were answered. */
      readonly holeIds: readonly BattleHoleId[];
    }
  | PendingDamage;

/** Deals the damage to the creature, once everything it asks is answered. */
export function resolveCreatureDamage(
  occurrence: CreatureDamageOccurrence,
): CreatureDamageResolution {
  const reduced = reducedDamage(occurrence);
  if (reduced.tag !== "ok") return reduced;
  const lifecycle = damageLifecycleAnswers({
    state: occurrence.state,
    fills: occurrence.fills,
    target: reduced.target,
    damageAmount: reduced.damageAmount,
    absorbedDamage: reduced.absorbedDamage,
    repeatSaveOccurrenceKey: occurrence.repeatSaveOccurrenceKey,
    ...optionalProperty("damageSourceId", occurrence.damageSourceId),
  });
  if (lifecycle.tag !== "ok") return lifecycle;
  const applied = resolveDamageRelationshipApplication({
    application: {
      state: occurrence.state,
      target: reduced.target,
      damageAmount: reduced.damageAmount,
      damageByType: reduced.damageByType,
      absorbedDamage: reduced.absorbedDamage,
      deathFailuresAtZeroHp: 1,
      ...optionalProperty("damageSourceId", occurrence.damageSourceId),
      ...lifecycle.answers,
    },
    damageEventHoleId: occurrence.damageEventHoleId,
    fills: occurrence.fills,
    ...(occurrence.damagedTogether === undefined
      ? {}
      : {
          scope: {
            kind: "targets" as const,
            targetIds: occurrence.damagedTogether,
          },
        }),
  });
  return applied.tag === "ok"
    ? {
        tag: "ok",
        state: applied.state,
        damageAmount: reduced.damageAmount,
        holeIds: [
          ...reduced.holeIds,
          ...lifecycle.holeIds,
          ...applied.consumedFills.map((fill) => fill.holeId),
        ],
      }
    : applied;
}

type ReducedDamage = DamageTaken & {
  readonly target: BattleCreatureState;
  readonly holeIds: readonly BattleHoleId[];
};

/** The damage the creature takes, after a spell that lowers it and what it resists. */
function reducedDamage({
  state,
  target,
  damageByType,
  fills,
}: CreatureDamageOccurrence):
  | ({ readonly tag: "ok" } & ReducedDamage)
  | PendingDamage {
  const roll = spellDamageReductionRollForTarget(
    fillsOfKind(fills, "rolledDice"),
    target,
    damageByType,
  );
  const reduced = applyAvailableSpellDamageReduction(
    target,
    damageByType,
    roll,
  );
  if (reduced.tag === "needsHoles") return reduced;
  if (reduced.tag === "invalid") {
    return {
      tag: "invalid",
      message: "Roll the dice of the spell that lowers the damage.",
    };
  }
  return {
    tag: "ok",
    target: reduced.target,
    ...damageTakenByTarget(state, reduced.target, reduced.damageByType),
    holeIds: roll === undefined ? [] : [roll.holeId],
  };
}

export function withoutCurrentFrame(state: BattleState): BattleState {
  return { ...state, interruptStack: state.interruptStack.slice(0, -1) };
}
