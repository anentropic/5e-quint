// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.SAVE_PROCEDURE
// RAW-COVERAGE: runtime-owner RAW-STAT-BLOCK-SAVE-PROCEDURE-001
// UNIT-PROFILE-COVERAGE: runtime-owner stat-block.save-procedure
// Deals the damage of a Stat Block's saving-throw action to every creature in
// its area: one damage roll, whole on a failed save and half on a success.
// RAW: .references/srd-5.2.1/playing-the-game.md, "Damage against Multiple
// Targets": "When you create a damaging effect that forces two or more targets
// to make saving throws against it at the same time, roll the damage once for
// all the targets." "Half Damage": "The halved damage is equal to half the
// damage that would be dealt on a failed save", rounded down.
import { spendUnlistedAction } from "@dnd/shared-algebras/action-economy-algebra";
import {
  holeId,
  holeInstanceKey,
} from "@dnd/shared-algebras/runtime-hole-algebra";
import { rolledDiceTotal } from "@dnd/shared-algebras/runtime-dice-algebra";
import { damageAmount as toDamageAmount } from "@dnd/shared/types";
import type { ReadonlyNonEmptyArray } from "@dnd/shared/types";
import { Result } from "effect";
import {
  validateRolledDiceFillForDiceExpr,
  type BattleConcentrationSavingThrowHole,
  type BattleCreatureState,
  type BattleFill,
  type BattleHoleId,
  type BattleOrdinaryHole,
  type BattleResolutionInputForSubject,
  type BattleResolutionResult,
  type BattleSavingThrowOutcome,
  type BattleState,
  type BattleTargetSpatialFact,
} from "../battle-state-execution.ts";
import type { CombatantId } from "../identity.ts";
import {
  damageDispositionFillFor,
  damageDispositionFillsValidation,
  zeroHitPointReplacementDispositionHole,
} from "./attack-damage-apply.ts";
import {
  resolveSaveGatedConditionDamageRepeatSave,
  type BattleHitPointDamageApplication,
} from "./damage-apply.ts";
import {
  applyAvailableSourceDamageRollPenalty,
  applyAvailableSpellDamageReduction,
  applySpellDamageReductionConsumption,
  damageAmountByTypeEntriesToMap,
  damageTakenByTarget,
  sourceDamageRollPenaltyRollForDamageRoll,
  spellDamageReductionRollForTarget,
  type DamageTaken,
  type SpellDamageReductionConsumption,
} from "./damage-helpers.ts";
import {
  damageLifecycleConcentrationAnswers,
  fillsAnswerDistinctHoles,
  fillsOfKind,
} from "./damage-lifecycle-answers.ts";
import { resolveDamageRelationshipApplication } from "./damage-relationship-decisions.ts";
import { savingThrowOutcomesThatStand } from "./d20-test-rolls-that-stand.ts";
import { openAfterDamageSequenceInterruptWindow } from "./interrupt-execution.ts";
import { needsHolesResult } from "./needs-holes-result.ts";
import { reactionSpatialFactsFillIssue } from "./reaction-spatial-facts-validation.ts";
import { reactionSpellTargetFactsForAfterDamage } from "./reaction-triggered-spells.ts";
import { invalidResult, resolvedResult } from "./result-helpers.ts";
import { damageAfterHalfDamageSave } from "./save-damage-result.ts";
import { combatantAnchoredAreaOriginIs } from "./spell-area-origin.ts";
import { saveGatedConditionDamageOccurrenceKeyForHoleTarget } from "./staged-condition-repeat-save.ts";
import {
  statBlockSaveGatedDamageRollHole,
  statBlockSaveGatedDamageSavingThrowHole,
  statBlockSaveGatedDamageUses,
  type StatBlockSaveGatedDamageSubject,
  type StatBlockSaveGatedDamageUse,
} from "./stat-block-save-gated-damage-discovery.ts";
import { updateStatBlockActorResources } from "./statblock.ts";

type SaveGatedDamageInput =
  BattleResolutionInputForSubject<StatBlockSaveGatedDamageSubject>;
type RolledDiceFill = Extract<BattleFill, { readonly kind: "rolledDice" }>;
type SavingThrowOutcomeFill = Extract<
  BattleFill,
  { readonly kind: "savingThrowOutcome" }
>;

/** What one step of the damage gives, what it asks, or why an answer is refused. */
type Step<Value> =
  | ({ readonly tag: "ok"; readonly holeIds: readonly BattleHoleId[] } & Value)
  | {
      readonly tag: "needsHoles";
      readonly holes: ReadonlyNonEmptyArray<BattleOrdinaryHole>;
    }
  | { readonly tag: "invalid"; readonly message: string };

/** The damage one creature in the area takes, against the state before any of it. */
type AreaDamageEntry = DamageTaken & {
  readonly targetId: CombatantId;
  /** The effect that lowered the damage, spent once the damage lands. */
  readonly reduction: SpellDamageReductionConsumption;
};

export function resolveStatBlockSaveGatedDamage(
  input: SaveGatedDamageInput,
): BattleResolutionResult {
  const { state, subject } = input;
  const use = statBlockSaveGatedDamageUses(state, subject.actorId).find(
    ({ binding }) => binding.procedureRef === subject.procedureRef,
  );
  const afterAction = use === undefined ? null : stateAfterAction(state, use);
  return use === undefined || afterAction === null
    ? invalidResult(
        state,
        "staleSubject",
        "The creature can't take that action now.",
      )
    : resolveSavingThrowStep(input, use, afterAction);
}

function resolveSavingThrowStep(
  input: SaveGatedDamageInput,
  use: StatBlockSaveGatedDamageUse,
  afterAction: BattleState,
): BattleResolutionResult {
  const { state, subject, fills } = input;
  const saveHole = statBlockSaveGatedDamageSavingThrowHole(state, use);
  const saveFill = fillsOfKind(fills, "savingThrowOutcome").find(
    (fill) => fill.holeId === saveHole.holeId,
  );
  if (saveFill === undefined)
    return needsHolesResult(state, subject, [saveHole]);
  const saveIssue = areaSavingThrowIssue(saveFill, {
    actorId: subject.actorId,
    targetIds: saveHole.targetIds,
  });
  if (saveIssue !== null) return invalidResult(state, "invalidFill", saveIssue);
  const { outcomes } = savingThrowOutcomesThatStand(saveFill.value);
  if (outcomes.length === 0) {
    return fillsAnswerDistinctHoles(fills, [saveHole.holeId])
      ? resolvedResult(afterAction)
      : unexpectedFill(state);
  }
  return resolveDamageStep({ input, use, afterAction, saveFill, outcomes });
}

function resolveDamageStep({
  input,
  use,
  afterAction,
  saveFill,
  outcomes,
}: {
  readonly input: SaveGatedDamageInput;
  readonly use: StatBlockSaveGatedDamageUse;
  readonly afterAction: BattleState;
  readonly saveFill: SavingThrowOutcomeFill;
  readonly outcomes: readonly BattleSavingThrowOutcome[];
}): BattleResolutionResult {
  const { state, subject, fills } = input;
  const entries = areaDamageEntries(input, use, outcomes);
  if (entries.tag !== "ok") return unfinishedStep(input, entries);
  const applied = applyAreaDamage({
    input,
    afterAction,
    entries: entries.entries,
    damageRollHoleId: entries.damageRollHoleId,
    spatialFacts: saveFill.spatialFacts ?? [],
  });
  if (applied.tag !== "ok") return unfinishedStep(input, applied);
  if (
    !fillsAnswerDistinctHoles(fills, [
      saveFill.holeId,
      ...entries.holeIds,
      ...applied.holeIds,
    ])
  ) {
    return unexpectedFill(state);
  }
  return openAfterDamageSequenceInterruptWindow({
    subject,
    state: applied.state,
    events: entries.entries
      .filter(({ damageAmount }) => damageAmount > 0)
      .map(({ targetId, damageAmount }) => ({
        damageSourceId: subject.actorId,
        damagedId: targetId,
        damageAmount: toDamageAmount(damageAmount),
        reactionSpellTargetFacts: reactionSpellTargetFactsForAfterDamage({
          facts: saveFill.spatialFacts ?? [],
          damagedId: targetId,
          damageSourceId: subject.actorId,
        }),
      })),
    objectDamages: [],
    objectIgnitions: [],
    droppedObjects: [],
    handledInterruptTrigger: undefined,
  });
}

/** The state once the action and its Recharge are spent, or null without an action. */
function stateAfterAction(
  state: BattleState,
  { actor, binding }: StatBlockSaveGatedDamageUse,
): BattleState | null {
  const spent = spendUnlistedAction(state.currentTurnResources);
  return Result.isFailure(spent)
    ? null
    : updateStatBlockActorResources(
        { ...state, currentTurnResources: spent.success },
        actor,
        binding.procedureRef,
      );
}

function unfinishedStep(
  { state, subject }: SaveGatedDamageInput,
  step: Exclude<Step<unknown>, { readonly tag: "ok" }>,
): BattleResolutionResult {
  return step.tag === "needsHoles"
    ? needsHolesResult(state, subject, step.holes)
    : invalidResult(state, "invalidFill", step.message);
}

const UNEXPECTED_FILL_MESSAGE =
  "Fills must answer the questions this area's damage asks, each once.";

function unexpectedFill(state: BattleState): BattleResolutionResult {
  return invalidResult(state, "invalidFill", UNEXPECTED_FILL_MESSAGE);
}

/** Why the table's area and its saving throws don't answer the question, or null. */
function areaSavingThrowIssue(
  fill: SavingThrowOutcomeFill,
  asked: {
    readonly actorId: CombatantId;
    readonly targetIds: readonly CombatantId[];
  },
): string | null {
  if (!("area" in fill.value)) {
    return "This saving throw needs the creatures the table rules are in the area.";
  }
  const { area } = fill.value;
  if (!combatantAnchoredAreaOriginIs(area, asked.actorId)) {
    return "The area starts from the creature that takes the action.";
  }
  if ("kind" in area || "stagedConditionAutomaticSuccessFacts" in area) {
    return "This area needs only its origin and the creatures in it.";
  }
  if (fill.relationshipFacts !== undefined) {
    return "This saving throw asks for no relationship facts.";
  }
  return (
    areaMembershipIssue(
      area.affectedTargetIds,
      fill.value.outcomes,
      asked.targetIds,
    ) ?? reactionSpatialFactsFillIssue(fill)
  );
}

/** Why the creatures in the area and their saving throws don't agree, or null. */
function areaMembershipIssue(
  inArea: readonly CombatantId[],
  outcomes: readonly BattleSavingThrowOutcome[],
  onBattlefield: readonly CombatantId[],
): string | null {
  const affectedIds = new Set(inArea);
  if (
    affectedIds.size !== inArea.length ||
    !inArea.every((id) => onBattlefield.includes(id))
  ) {
    return "Each creature in the area is on the battlefield, and listed once.";
  }
  const savingIds = new Set(outcomes.map(({ targetId }) => targetId));
  if (
    savingIds.size !== outcomes.length ||
    savingIds.size !== affectedIds.size ||
    !outcomes.every(({ targetId }) => affectedIds.has(targetId))
  ) {
    return "Each creature in the area makes one saving throw, and no other creature makes one.";
  }
  return null;
}

/**
 * What each creature in the area takes. The damage lands at the same time, so
 * it is all worked out against the state before any of it.
 */
function areaDamageEntries(
  { state, fills }: SaveGatedDamageInput,
  use: StatBlockSaveGatedDamageUse,
  outcomes: readonly BattleSavingThrowOutcome[],
): Step<{
  readonly entries: readonly AreaDamageEntry[];
  readonly damageRollHoleId: BattleHoleId;
}> {
  const rolls = fillsOfKind(fills, "rolledDice");
  const damageRoll = areaDamageRoll(use, rolls);
  if (damageRoll.tag !== "ok") return damageRoll;
  const { ability, damage } = use.binding.procedure;
  const entries: AreaDamageEntry[] = [];
  const holeIds = [...damageRoll.holeIds];
  const asked: BattleOrdinaryHole[] = [];
  for (const { targetId, succeeded } of outcomes) {
    const target = state.combatants.get(targetId);
    /* v8 ignore start -- @preserve -- Malformed internal state: the saving throw's outcomes were checked against the creatures on the battlefield. */
    if (target === undefined) continue;
    /* v8 ignore stop -- @preserve */
    const taken = damageAmountByTypeEntriesToMap([
      {
        damageType: damage.damageType,
        amount: damageAfterHalfDamageSave({
          state,
          target,
          ability,
          savingThrowSucceeded: succeeded,
          rolledDamage: damageRoll.rolledDamage,
        }),
      },
    ]);
    const roll = spellDamageReductionRollForTarget(rolls, target, taken);
    const reduced = applyAvailableSpellDamageReduction(target, taken, roll);
    if (reduced.tag === "needsHoles") {
      asked.push(...reduced.holes);
      continue;
    }
    if (reduced.tag === "invalid") return unexpectedRoll();
    if (roll !== undefined) holeIds.push(roll.holeId);
    entries.push({
      targetId,
      reduction: reduced.consumption,
      ...damageTakenByTarget(state, target, reduced.damageByType),
    });
  }
  const [first, ...rest] = asked;
  return first === undefined
    ? { tag: "ok", entries, damageRollHoleId: damageRoll.holeId, holeIds }
    : { tag: "needsHoles", holes: [first, ...rest] };
}

function unexpectedRoll() {
  return { tag: "invalid", message: UNEXPECTED_FILL_MESSAGE } as const;
}

/** The damage roll, after what lowers the damage its roller deals. */
function areaDamageRoll(
  use: StatBlockSaveGatedDamageUse,
  rolls: readonly RolledDiceFill[],
): Step<{
  readonly rolledDamage: number;
  readonly holeId: BattleHoleId;
}> {
  const hole = statBlockSaveGatedDamageRollHole(use);
  const roll = rolls.find((fill) => fill.holeId === hole.holeId);
  if (roll === undefined) return { tag: "needsHoles", holes: [hole] };
  const { damageType, expr } = hole.statBlockSaveGatedDamage;
  const issue = validateRolledDiceFillForDiceExpr(roll, expr);
  if (issue !== null) return { tag: "invalid", message: issue };
  const rolled = damageAmountByTypeEntriesToMap([
    { damageType, amount: rolledDiceTotal(roll.value) },
  ]);
  const penaltyRoll = sourceDamageRollPenaltyRollForDamageRoll(
    rolls,
    use.actor,
    rolled,
    roll.holeId,
  );
  const lowered = applyAvailableSourceDamageRollPenalty(
    use.actor,
    rolled,
    roll.holeId,
    penaltyRoll,
  );
  if (lowered.tag === "needsHoles") return lowered;
  if (lowered.tag === "invalid") return unexpectedRoll();
  return {
    tag: "ok",
    rolledDamage: lowered.damageByType.get(damageType) ?? 0,
    holeId: roll.holeId,
    holeIds: [
      roll.holeId,
      ...(penaltyRoll === undefined ? [] : [penaltyRoll.holeId]),
    ],
  };
}

type AreaDamageApplication = {
  readonly input: SaveGatedDamageInput;
  readonly afterAction: BattleState;
  readonly entries: readonly AreaDamageEntry[];
  readonly damageRollHoleId: BattleHoleId;
  readonly spatialFacts: readonly BattleTargetSpatialFact[];
};

/** The state after each creature's damage, one creature after the other. */
function applyAreaDamage(
  application: AreaDamageApplication,
): Step<{ readonly state: BattleState }> {
  const holeIds: BattleHoleId[] = [];
  let state = application.afterAction;
  for (const entry of application.entries) {
    const target = state.combatants.get(entry.targetId);
    // Damage shared with a summoned creature can already have ended it.
    if (target === undefined) continue;
    const applied = applyEntry(
      application,
      entry,
      state,
      applySpellDamageReductionConsumption(target, entry.reduction),
    );
    if (applied.tag !== "ok") return applied;
    holeIds.push(...applied.holeIds);
    state = applied.state;
  }
  return { tag: "ok", state, holeIds };
}

function applyEntry(
  application: AreaDamageApplication,
  entry: AreaDamageEntry,
  state: BattleState,
  target: BattleCreatureState,
): Step<{ readonly state: BattleState }> {
  const { input, damageRollHoleId, entries, spatialFacts } = application;
  const { fills, subject } = input;
  const { damageAmount, damageTypes } = entry;
  const answers = damageAnswers(application, entry, state, target);
  if (answers.tag !== "ok") return answers;
  const applied = resolveDamageRelationshipApplication({
    application: {
      state,
      target,
      damageAmount,
      damageTypes,
      deathFailuresAtZeroHp: 1,
      damageSourceId: subject.actorId,
      spatialFacts,
      ...answers.answers,
    },
    damageEventHoleId: damageRollHoleId,
    fills,
    scope: {
      kind: "targets",
      targetIds: entries.map(({ targetId }) => targetId),
    },
  });
  if (applied.tag !== "ok") return applied;
  return {
    tag: "ok",
    state: applied.state,
    holeIds: [
      ...answers.holeIds,
      ...applied.consumedFills.map((fill) => fill.holeId),
    ],
  };
}

type DamageAnswers = Pick<
  BattleHitPointDamageApplication,
  | "concentrationSavingThrow"
  | "damageDisposition"
  | "linkedDefenseResistanceDamageShareConcentrationSavingThrows"
  | "saveGatedConditionDamageRepeatSave"
>;

/** What taking the damage asks: repeated saves, Concentration, dropping to 0 Hit Points. */
function damageAnswers(
  { input, damageRollHoleId }: AreaDamageApplication,
  { targetId, damageAmount }: AreaDamageEntry,
  state: BattleState,
  target: BattleCreatureState,
): Step<{ readonly answers: DamageAnswers }> {
  const { fills, subject } = input;
  const repeatSave = resolveSaveGatedConditionDamageRepeatSave({
    state,
    target,
    damageAmount,
    fills: fillsOfKind(fills, "savingThrowOutcome"),
    damageOccurrenceKey: saveGatedConditionDamageOccurrenceKeyForHoleTarget({
      holeId: damageRollHoleId,
      targetId,
    }),
  });
  if (repeatSave.tag === "invalid") return repeatSave;
  if (repeatSave.tag === "needsHoles")
    return { tag: "needsHoles", holes: repeatSave.missingHoles };
  const concentration = damageLifecycleConcentrationAnswers({
    state,
    target,
    damageAmount,
    fills,
    holeOf: (hole) => concentrationHoleForDamageTo(targetId, hole),
  });
  if (concentration.tag === "duplicateFill") return unexpectedRoll();
  if (concentration.tag === "needsHoles") return concentration;
  const disposition = dispositionAnswer({
    fills,
    hole: zeroHitPointReplacementDispositionHole({
      state,
      target,
      damageAmount,
      damageSourceId: subject.actorId,
    }),
  });
  if (disposition.tag !== "ok") return disposition;
  return {
    tag: "ok",
    answers: {
      ...concentration.answers,
      damageDisposition: disposition.value,
      saveGatedConditionDamageRepeatSave: repeatSave.context,
    },
    holeIds: [
      ...repeatSave.holes.map((hole) => hole.holeId),
      ...concentration.holeIds,
      ...disposition.holeIds,
    ],
  };
}

/**
 * A creature that shares another's damage (Warding Bond) can be in the area
 * too, and then makes one Concentration save for each damage it takes.
 */
function concentrationHoleForDamageTo(
  targetId: CombatantId,
  hole: BattleConcentrationSavingThrowHole,
): BattleConcentrationSavingThrowHole {
  if (hole.combatantId === targetId) return hole;
  const key = `${hole.holeId}:shared-damage:${targetId}`;
  return {
    ...hole,
    holeId: holeId(key),
    holeInstanceKey: holeInstanceKey(key),
  };
}

function dispositionAnswer(input: {
  readonly fills: readonly BattleFill[];
  readonly hole: ReturnType<typeof zeroHitPointReplacementDispositionHole>;
}): Step<{ readonly value: DamageAnswers["damageDisposition"] }> {
  const { hole } = input;
  if (hole === null) return { tag: "ok", value: undefined, holeIds: [] };
  const fill = damageDispositionFillFor(
    fillsOfKind(input.fills, "attackDamageDisposition"),
    hole,
  );
  if (fill === undefined) return { tag: "needsHoles", holes: [hole] };
  const issue = damageDispositionFillsValidation({
    holes: [hole],
    fills: [fill],
  });
  return issue === null
    ? { tag: "ok", value: fill.value, holeIds: [hole.holeId] }
    : { tag: "invalid", message: issue };
}
