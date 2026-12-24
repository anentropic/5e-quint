// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.ACCOMPANIED_TELEPORTATION
// UNIT-PROFILE-COVERAGE: runtime-owner spell.invocation-accompanied-teleportation
// UNIT-PROFILE-COVERAGE: runtime-owner unit-feature.spell-damage-roll-ability-modifier
//
// SRD 5.2.1, spells.md, "Dimension Door": "If you, the other creature, or both
// would arrive in a space occupied by a creature or completely filled by one or
// more objects, you and any creature traveling with you each take 4d6 Force
// damage, and the teleportation fails." The spell damages them at the same
// time, so it rolls once for both (ASSUMPTIONS.md A172).
import {
  holeId,
  holeInstanceKey,
} from "@dnd/shared-algebras/runtime-hole-algebra";
import { damageAmount as toDamageAmount } from "@dnd/shared/types";

import type { BattleInterruptTrigger } from "../battle-interrupt-triggers.ts";
import type {
  BattleCreatureState,
  BattleFill,
  BattleHoleId,
  BattleResolutionResult,
  BattleSpellDamageRollHole,
  BattleState,
  BattleTargetSpatialFact,
} from "../battle-state-execution.ts";
import type { BattleSubject } from "../battle-subjects.ts";
import type { BattleProcedureExecutionRef, CombatantId } from "../identity.ts";
import type { SpellAccompaniedTeleportation } from "../procedure-execution/spell-execution-vocabulary.ts";
import {
  damageDispositionFillsValidation,
  zeroHitPointReplacementDispositionHole,
} from "./attack-damage-apply.ts";
import { SPELL_CAST_REACTION_FACTS_HOLE_ID } from "./battle-runtime-protocol.ts";
import { resolveSaveGatedConditionDamageRepeatSave } from "./damage-apply.ts";
import {
  applyAvailableSourceDamageRollPenalty,
  applyAvailableSpellDamageReduction,
  damageAmountByTypeEntriesToMap,
  damageByTypeWithCurseDamage,
  damageTakenByTarget,
  sourceDamageRollPenaltyRollForDamageRoll,
  spellDamageReductionRollForTarget,
  type DamageTaken,
} from "./damage-helpers.ts";
import {
  damageLifecycleConcentrationAnswers,
  fillsAnswerDistinctHoles,
  fillsOfKind,
} from "./damage-lifecycle-answers.ts";
import { resolveDamageRelationshipApplication } from "./damage-relationship-decisions.ts";
import { rolledDiceFillForHole } from "./fill-hole-protocol.ts";
import { openAfterDamageSequenceInterruptWindow } from "./interrupt-execution.ts";
import {
  laterSpellDamageRollHole,
  laterSpellDamageRollIssue,
  laterSpellRolledDamage,
  type LaterSpellDamageRoll,
} from "./later-spell-damage.ts";
import { needsHolesResult } from "./needs-holes-result.ts";
import { reactionSpellTargetFactsForAfterDamage } from "./reaction-triggered-spells.ts";
import { invalidResult } from "./result-helpers.ts";
import { currentTurnAnchor } from "./spell-casting-turn.ts";
import { spellCurseDamageTo } from "./spell-curse-damage.ts";
import { resolvedSpellDamageApplication } from "./spells-damage-fills.ts";
import { saveGatedConditionDamageOccurrenceKeyForHoleTarget } from "./staged-condition-repeat-save.ts";

type RolledDiceFill = Extract<BattleFill, { readonly kind: "rolledDice" }>;
type RolledDamage = ReturnType<typeof laterSpellRolledDamage>;
type DamageByType = Parameters<typeof damageTakenByTarget>[2];

type BlockedArrivalInput = {
  /** The battle the cast started from, which its questions are asked in. */
  readonly opening: BattleState;
  /** The battle with the cast's action and slot spent. */
  readonly cast: BattleState;
  readonly subject: BattleSubject;
  readonly fills: readonly BattleFill[];
  readonly handledInterruptTrigger: BattleInterruptTrigger | undefined;
  readonly casterId: CombatantId;
  readonly sourceProcedureRef: BattleProcedureExecutionRef;
  readonly travellerIds: readonly CombatantId[];
  readonly damage: SpellAccompaniedTeleportation["blockedArrivalDamage"];
  readonly teleportationHoleId: BattleHoleId;
  readonly spatialFacts: readonly BattleTargetSpatialFact[];
};

/** What still has to be answered, or an answer that can't be right. */
type Unanswered =
  | {
      readonly tag: "needsHoles";
      readonly holes: Parameters<typeof needsHolesResult>[2];
    }
  | { readonly tag: "invalid"; readonly message: string };
type Step<T> = ({ readonly tag: "ok" } & T) | Unanswered;

const UNEXPECTED_FILL = {
  tag: "invalid",
  message:
    "Fills must answer the questions of the teleportation and its blocked arrival's damage.",
} as const satisfies Unanswered;

/** The battle after some travellers' damage, and what that asked. */
type Damaged = {
  readonly state: BattleState;
  readonly answeredHoleIds: readonly BattleHoleId[];
  readonly events: readonly {
    readonly damagedId: CombatantId;
    readonly damageAmount: number;
  }[];
};

function damageRoll(input: BlockedArrivalInput): LaterSpellDamageRoll {
  return {
    source: {
      sourceCombatantId: input.casterId,
      sourceProcedureRef: input.sourceProcedureRef,
      castOn: currentTurnAnchor(input.opening),
    },
    damage: input.damage,
    targetIds: input.travellerIds,
  };
}

function damageRollHole(input: BlockedArrivalInput): BattleSpellDamageRollHole {
  const { expr, damageType } = input.damage;
  const key = `battle:spell:blocked-teleportation-arrival-damage:${JSON.stringify(
    [input.casterId, input.sourceProcedureRef],
  )}`;
  return laterSpellDamageRollHole<BattleSpellDamageRollHole>(
    input.opening,
    damageRoll(input),
    {
      kind: "rolledDice",
      holeId: holeId(key),
      holeInstanceKey: holeInstanceKey(key),
      label: `Blocked arrival ${damageType} damage (${expr.dice}d${expr.dieSize})`,
      sourceProcedureRef: input.sourceProcedureRef,
      critical: false,
    },
  );
}

/** Nobody teleports, and each traveller takes the spell's one damage roll. */
export function resolveBlockedTeleportationArrival(
  input: BlockedArrivalInput,
): BattleResolutionResult {
  const { opening, subject, casterId, spatialFacts } = input;
  const damaged = damageTravellers(input);
  if (damaged.tag === "needsHoles")
    return needsHolesResult(opening, subject, damaged.holes);
  if (damaged.tag === "invalid")
    return invalidResult(opening, "invalidFill", damaged.message);
  return openAfterDamageSequenceInterruptWindow({
    subject,
    state: damaged.state,
    events: damaged.events.map(({ damagedId, damageAmount }) => ({
      damageSourceId: casterId,
      damagedId,
      damageAmount: toDamageAmount(damageAmount),
      reactionSpellTargetFacts: reactionSpellTargetFactsForAfterDamage({
        facts: spatialFacts,
        damagedId,
        damageSourceId: casterId,
      }),
    })),
    objectDamages: [],
    objectIgnitions: [],
    droppedObjects: [],
    handledInterruptTrigger: input.handledInterruptTrigger,
  });
}

/**
 * Damages the caster and then its companion, each on the battle the damage
 * before left: with a Warding Bond between them, one takes both.
 */
function damageTravellers(input: BlockedArrivalInput): Step<Damaged> {
  const { opening, fills } = input;
  const rolls = fillsOfKind(fills, "rolledDice");
  const hole = damageRollHole(input);
  const roll = rolledDiceFillForHole(rolls, hole);
  if (roll === undefined) return { tag: "needsHoles", holes: [hole] };
  const rollIssue = laterSpellDamageRollIssue(opening, damageRoll(input), roll);
  if (rollIssue !== null) return { tag: "invalid", message: rollIssue };
  const penalized = penalizedDamage(input, rolls, roll);
  if (penalized.tag !== "ok") return penalized;
  let damaged: Damaged = {
    state: input.cast,
    answeredHoleIds: [
      SPELL_CAST_REACTION_FACTS_HOLE_ID,
      input.teleportationHoleId,
      roll.holeId,
      ...penalized.holeIds,
    ],
    events: [],
  };
  for (const travellerId of input.travellerIds) {
    const next = damageTraveller(input, roll, penalized, damaged, travellerId);
    if (next.tag !== "ok") return next;
    damaged = next;
  }
  return fillsAnswerDistinctHoles(fills, damaged.answeredHoleIds)
    ? { tag: "ok", ...damaged }
    : UNEXPECTED_FILL;
}

type PenalizedDamage = {
  readonly damageByType: DamageByType;
  readonly curseDamage: RolledDamage["curseDamage"];
  readonly holeIds: readonly BattleHoleId[];
};

/** The one roll's damage, after what lowers the caster's damage rolls. */
function penalizedDamage(
  input: BlockedArrivalInput,
  rolls: readonly RolledDiceFill[],
  roll: RolledDiceFill,
): Step<PenalizedDamage> {
  const { opening } = input;
  const caster = opening.combatants.get(input.casterId);
  const { rolledDamage, curseDamage } = laterSpellRolledDamage(
    opening,
    damageRoll(input),
    roll,
  );
  const rolled = damageAmountByTypeEntriesToMap([
    { damageType: input.damage.damageType, amount: rolledDamage },
  ]);
  const penaltyRoll = sourceDamageRollPenaltyRollForDamageRoll(
    rolls,
    caster,
    rolled,
    roll.holeId,
  );
  const penalized = applyAvailableSourceDamageRollPenalty(
    caster,
    rolled,
    roll.holeId,
    penaltyRoll,
  );
  if (penalized.tag !== "ok") return unansweredDamageChange(penalized);
  return {
    tag: "ok",
    damageByType: penalized.damageByType,
    curseDamage,
    holeIds: rollHoleIds(penaltyRoll),
  };
}

/** The roll that changes the damage, asked, or one its die can't make, refused. */
function unansweredDamageChange(
  change: Exclude<
    ReturnType<
      | typeof applyAvailableSourceDamageRollPenalty
      | typeof applyAvailableSpellDamageReduction
    >,
    { readonly tag: "ok" }
  >,
): Unanswered {
  return change.tag === "needsHoles" ? change : UNEXPECTED_FILL;
}

function rollHoleIds(
  roll: RolledDiceFill | undefined,
): readonly BattleHoleId[] {
  return roll === undefined ? [] : [roll.holeId];
}

function damageTraveller(
  input: BlockedArrivalInput,
  roll: RolledDiceFill,
  { damageByType, curseDamage }: PenalizedDamage,
  { state, answeredHoleIds, events }: Damaged,
  travellerId: CombatantId,
): Step<Damaged> {
  const { fills, casterId } = input;
  const traveller = state.combatants.get(travellerId);
  /* v8 ignore start -- @preserve -- Malformed internal state: the caster acts in this battle, the companion was checked to be on its battlefield, and the caster's own damage removes no other combatant. */
  if (traveller === undefined) return UNEXPECTED_FILL;
  /* v8 ignore stop -- @preserve */
  const withCurses = damageByTypeWithCurseDamage(
    state,
    damageByType,
    spellCurseDamageTo(curseDamage, travellerId),
  );
  const reductionRoll = spellDamageReductionRollForTarget(
    fillsOfKind(fills, "rolledDice"),
    traveller,
    withCurses,
  );
  const reduced = applyAvailableSpellDamageReduction(
    traveller,
    withCurses,
    reductionRoll,
  );
  if (reduced.tag !== "ok") return unansweredDamageChange(reduced);
  const taken = damageTakenByTarget(
    state,
    reduced.target,
    reduced.damageByType,
  );
  const lifecycle = travellerAnswers(input, roll, state, reduced.target, taken);
  if (lifecycle.tag !== "ok") return lifecycle;
  const applied = resolveDamageRelationshipApplication({
    application: resolvedSpellDamageApplication(
      state,
      {
        ...taken,
        targetId: travellerId,
        spellDamageReductionConsumption: reduced.consumption,
      },
      false,
      {
        ...lifecycle.answers,
        damageSourceId: casterId,
        spatialFacts: input.spatialFacts,
      },
    ),
    damageEventHoleId: roll.holeId,
    fills,
    scope: { kind: "targets", targetIds: input.travellerIds },
  });
  if (applied.tag !== "ok") return applied;
  return {
    tag: "ok",
    state: applied.state,
    answeredHoleIds: [
      ...answeredHoleIds,
      ...rollHoleIds(reductionRoll),
      ...lifecycle.holeIds,
      ...applied.consumedFills.map((fill) => fill.holeId),
    ],
    events: [
      ...events,
      { damagedId: travellerId, damageAmount: taken.damageAmount },
    ],
  };
}

type TravellerAnswers = {
  readonly answers: Pick<
    Parameters<typeof resolvedSpellDamageApplication>[3],
    | "concentrationSavingThrow"
    | "linkedDefenseResistanceDamageShareConcentrationSavingThrows"
    | "saveGatedConditionDamageRepeatSave"
    | "damageDisposition"
  >;
  readonly holeIds: readonly BattleHoleId[];
};

/** What one traveller's damage asks: repeated saves, Concentration, and a drop to 0 Hit Points. */
function travellerAnswers(
  { fills, casterId }: BlockedArrivalInput,
  roll: RolledDiceFill,
  state: BattleState,
  target: BattleCreatureState,
  { damageAmount }: DamageTaken,
): Step<TravellerAnswers> {
  const repeatSave = resolveSaveGatedConditionDamageRepeatSave({
    state,
    target,
    damageAmount,
    fills: fillsOfKind(fills, "savingThrowOutcome"),
    damageOccurrenceKey: saveGatedConditionDamageOccurrenceKeyForHoleTarget({
      holeId: roll.holeId,
      targetId: target.combatantId,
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
  });
  if (concentration.tag === "duplicateFill") return UNEXPECTED_FILL;
  if (concentration.tag === "needsHoles") return concentration;
  const dispositionHole = zeroHitPointReplacementDispositionHole({
    state,
    target,
    damageAmount,
    damageSourceId: casterId,
  });
  const disposition = dispositionAnswer(fills, dispositionHole);
  if (disposition.tag !== "ok") return disposition;
  return {
    tag: "ok",
    answers: {
      ...concentration.answers,
      ...disposition.answers,
      saveGatedConditionDamageRepeatSave: repeatSave.context,
    },
    holeIds: [
      ...repeatSave.holes.map((hole) => hole.holeId),
      ...concentration.holeIds,
      ...disposition.holeIds,
    ],
  };
}

function dispositionAnswer(
  fills: readonly BattleFill[],
  hole: ReturnType<typeof zeroHitPointReplacementDispositionHole>,
): Step<{
  readonly answers: Pick<TravellerAnswers["answers"], "damageDisposition">;
  readonly holeIds: readonly BattleHoleId[];
}> {
  if (hole === null) return { tag: "ok", answers: {}, holeIds: [] };
  const own = fillsOfKind(fills, "attackDamageDisposition").filter(
    (fill) => fill.holeId === hole.holeId,
  );
  const issue = damageDispositionFillsValidation({ holes: [hole], fills: own });
  if (issue !== null) return { tag: "invalid", message: issue };
  const [fill] = own;
  return fill === undefined
    ? { tag: "needsHoles", holes: [hole] }
    : {
        tag: "ok",
        answers: { damageDisposition: fill.value },
        holeIds: [hole.holeId],
      };
}
