// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.MELEE_HIT_RETALIATORY_DAMAGE BATTLE.STAT_BLOCK.TURN_DAMAGE
//
// Damage that a frame of its own deals to a creature: what lowers it, what
// taking it asks, and the damage itself.
import type { DamageType, ReadonlyNonEmptyArray } from "@dnd/shared/types";

import { optionalProperty } from "../optional-property.ts";
import type {
  BattleAttackDamageDispositionHole,
  BattleCreatureState,
  BattleFill,
  BattleHoleId,
  BattleOrdinaryHole,
  BattleState,
} from "../battle-state-execution.ts";
import type { CombatantId } from "../identity.ts";
import {
  damageDispositionFillsValidation,
  zeroHitPointReplacementDispositionHole,
} from "./attack-damage-apply.ts";
import {
  concentrationSavingThrowHole,
  damageLifecycleConcentrationSavingThrowFillCheck,
  damageLifecycleConcentrationSavingThrowHoles,
  fillsMatchingHoleIds,
  resolveSaveGatedConditionDamageRepeatSave,
} from "./damage-apply.ts";
import {
  applyAvailableSourceDamageRollPenalty,
  applyAvailableSpellDamageReduction,
  damageTakenByTarget,
  type DamageTaken,
  sourceDamageRollPenaltyRollForDamageRoll,
  spellDamageReductionRollForTarget,
} from "./damage-helpers.ts";
import { resolveDamageRelationshipApplication } from "./damage-relationship-decisions.ts";
import { fillsBelongToDeclaredHoles } from "./fill-hole-protocol.ts";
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

type CreatureDamagePending =
  | {
      readonly tag: "needsHoles";
      readonly holes: ReadonlyNonEmptyArray<BattleOrdinaryHole>;
    }
  | { readonly tag: "invalid"; readonly message: string };

export type CreatureDamageResolution =
  | {
      readonly tag: "ok";
      readonly state: BattleState;
      readonly damageAmount: number;
      /** The holes that were answered. */
      readonly holeIds: readonly BattleHoleId[];
    }
  | CreatureDamagePending;

/** Deals the damage to the creature, once everything it asks is answered. */
export function resolveCreatureDamage(
  occurrence: CreatureDamageOccurrence,
): CreatureDamageResolution {
  const reduced = reducedDamage(occurrence);
  if (reduced.tag !== "ok") return reduced;
  const lifecycle = damageLifecycleAnswers(occurrence, reduced);
  if (lifecycle.tag !== "ok") return lifecycle;
  const applied = resolveDamageRelationshipApplication({
    application: {
      state: occurrence.state,
      target: reduced.target,
      damageAmount: reduced.damageAmount,
      damageTypes: reduced.damageTypes,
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
  | CreatureDamagePending {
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

type DamageApplicationAnswers = Pick<
  Parameters<typeof resolveDamageRelationshipApplication>[0]["application"],
  | "concentrationSavingThrow"
  | "damageDisposition"
  | "linkedDefenseResistanceDamageShareConcentrationSavingThrows"
  | "saveGatedConditionDamageRepeatSave"
>;

/** What taking the damage asks: repeated saves, Concentration, and dropping to 0 Hit Points. */
function damageLifecycleAnswers(
  {
    state,
    fills,
    repeatSaveOccurrenceKey,
    ...occurrence
  }: CreatureDamageOccurrence,
  { target, damageAmount }: ReducedDamage,
):
  | {
      readonly tag: "ok";
      readonly answers: DamageApplicationAnswers;
      readonly holeIds: readonly BattleHoleId[];
    }
  | CreatureDamagePending {
  const repeatSave = resolveSaveGatedConditionDamageRepeatSave({
    state,
    target,
    damageAmount,
    fills: fillsOfKind(fills, "savingThrowOutcome"),
    damageOccurrenceKey: repeatSaveOccurrenceKey,
  });
  if (repeatSave.tag === "invalid") return repeatSave;
  if (repeatSave.tag === "needsHoles")
    return { tag: "needsHoles", holes: repeatSave.missingHoles };
  const concentrationFills = fillsMatchingHoleIds(
    fillsOfKind(fills, "concentrationSavingThrow"),
    damageLifecycleConcentrationSavingThrowHoles({
      state,
      target,
      damageAmount,
    }),
  );
  const concentration = damageLifecycleConcentrationSavingThrowFillCheck({
    state,
    target,
    damageAmount,
    fills: concentrationFills,
  });
  if (concentration.tag !== "ok") return concentration;
  const disposition = damageDispositionAnswer(
    { state, fills, damageSourceId: occurrence.damageSourceId },
    { target, damageAmount },
  );
  if (disposition.tag !== "ok") return disposition;
  const targetConcentrationHole = concentrationSavingThrowHole(
    state,
    target,
    damageAmount,
  );
  return {
    tag: "ok",
    answers: {
      concentrationSavingThrow: concentrationFills.find(
        (fill) => fill.holeId === targetConcentrationHole?.holeId,
      ),
      linkedDefenseResistanceDamageShareConcentrationSavingThrows:
        concentrationFills,
      damageDisposition: disposition.fill?.value,
      saveGatedConditionDamageRepeatSave: repeatSave.context,
    },
    holeIds: [
      ...repeatSave.holes,
      ...concentration.holes,
      ...disposition.holes,
    ].map((hole) => hole.holeId),
  };
}

/** Whether the damage that would drop the creature to 0 Hit Points does. */
function damageDispositionAnswer(
  {
    state,
    fills,
    damageSourceId,
  }: Pick<CreatureDamageOccurrence, "state" | "fills" | "damageSourceId">,
  { target, damageAmount }: Pick<ReducedDamage, "target" | "damageAmount">,
):
  | {
      readonly tag: "ok";
      readonly holes: readonly BattleAttackDamageDispositionHole[];
      readonly fill:
        | Extract<BattleFill, { readonly kind: "attackDamageDisposition" }>
        | undefined;
    }
  | CreatureDamagePending {
  const hole = zeroHitPointReplacementDispositionHole({
    state,
    damageSourceId: damageSourceId ?? target.combatantId,
    target,
    damageAmount,
  });
  const holes = hole === null ? [] : [hole];
  const matching = fillsMatchingHoleIds(
    fillsOfKind(fills, "attackDamageDisposition"),
    holes,
  );
  const issue = damageDispositionFillsValidation({ holes, fills: matching });
  if (issue !== null) return { tag: "invalid", message: issue };
  const [fill] = matching;
  return hole !== null && fill === undefined
    ? { tag: "needsHoles", holes: [hole] }
    : { tag: "ok", holes, fill };
}

export function fillsOfKind<Kind extends BattleFill["kind"]>(
  fills: readonly BattleFill[],
  kind: Kind,
): readonly Extract<BattleFill, { readonly kind: Kind }>[] {
  return fills.filter(
    (fill): fill is Extract<BattleFill, { readonly kind: Kind }> =>
      fill.kind === kind,
  );
}

/** Whether each fill answers a different one of the expected holes. */
export function fillsAreExpected(
  fills: readonly BattleFill[],
  expected: readonly BattleHoleId[],
): boolean {
  const answered = new Set(fills.map((fill) => fill.holeId));
  return (
    answered.size === fills.length &&
    fillsBelongToDeclaredHoles(fills, expected)
  );
}

export function withoutCurrentFrame(state: BattleState): BattleState {
  return { ...state, interruptStack: state.interruptStack.slice(0, -1) };
}
