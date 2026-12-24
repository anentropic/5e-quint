// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.TURN_DAMAGE
//
// Stat Block traits that deal damage as one of the creature's own turns starts
// or ends. The battle opens a frame for each one due, which its own command
// resolves (ASSUMPTIONS.md A163).
// RAW: .references/srd-5.2.1/monsters-A-Z.md, "Azer Sentinel", "Balor" and
// "Salamander", Fire Aura; "Remorhaz", Heat Aura; "Barbed Devil", Barbed Hide;
// "Vampire" and "Vampire Spawn", Running Water and Sunlight.
import {
  holeId,
  holeInstanceKey,
} from "@dnd/shared-algebras/runtime-hole-algebra";
import { hasCondition } from "@dnd/shared-algebras/conditions-algebra";
import { rolledDiceTotal } from "@dnd/shared-algebras/runtime-dice-algebra";
import {
  damageAmount as toDamageAmount,
  type DamageType,
  type ReadonlyNonEmptyArray,
} from "@dnd/shared/types";
import { Match } from "effect";
import { isReadonlyArrayNonEmpty } from "effect/Array";

import type { StatBlockTraitTurnDamage } from "../battle-action-options.ts";
import {
  type BattleAfterDamageEvent,
  type BattleCreatureState,
  type BattleFill,
  type BattleHoleId,
  type BattleOrdinaryHole,
  type BattleResolutionResult,
  type BattleState,
  type BattleTargetSpatialFact,
  type BattleTraitTurnDamageFactsHole,
  type BattleTraitTurnDamageFrame,
  type BattleTraitTurnDamageRollHole,
  validateRolledDiceFillForDiceExpr,
} from "../battle-state-execution.ts";
import type {
  BattleRuntimeCommand,
  BattleSubject,
} from "../battle-subjects.ts";
import type { CombatantId } from "../identity.ts";
import { combatantOnBattlefield } from "./away-from-battlefield.ts";
import {
  damageAfterSourcePenalty,
  resolveCreatureDamage,
  withoutCurrentFrame,
} from "./creature-damage-application.ts";
import { combatantConditions } from "./combatant-conditions.ts";
import { currentActorId, procedureIsOpen } from "./creature-state-leaves.ts";
import { damageAmountByTypeEntriesToMap } from "./damage-helpers.ts";
import { damageTakenReactionRequestsField } from "./damage-taken-reaction-requests.ts";
import { reactionSpatialFactsFillIssue } from "./reaction-spatial-facts-validation.ts";
import {
  fillsAnswerDistinctHoles,
  fillsOfKind,
} from "./damage-lifecycle-answers.ts";
import { openAfterDamageSequenceInterruptWindow } from "./interrupt-execution.ts";
import { combatantWithLightExposure } from "./light-exposure-report.ts";
import { combatantIsInLight } from "./light-exposure.ts";
import { needsHolesResult } from "./needs-holes-result.ts";
import { reactionSpellTargetFactsForAfterDamage } from "./reaction-triggered-spells.ts";
import { invalidResult, resolvedResult } from "./result-helpers.ts";
import { saveGatedConditionDamageOccurrenceKeyForHoleTarget } from "./staged-condition-repeat-save.ts";
import { participantIsDead } from "./turn-order-advance.ts";

type TraitDamageMoment = NonNullable<
  BattleState["currentTurnResources"]["traitDamageDealtAt"]
>;

const TRAIT_DAMAGE_MOMENT = {
  emanationAtTurnEnd: "turnEnd",
  grapplesAtTurnStart: "turnStart",
  runningWaterAtTurnEnd: "turnEnd",
  sunlightAtTurnStart: "turnStart",
} as const satisfies Record<
  StatBlockTraitTurnDamage["kind"],
  TraitDamageMoment
>;

/** The actor's traits that deal damage at this moment of its turn. */
function traitsDueAt(
  state: BattleState,
  moment: TraitDamageMoment,
): readonly StatBlockTraitTurnDamage[] {
  const actorId = currentActorId(state);
  const actor = combatantOnBattlefield(state, actorId);
  return actor?.origin.kind !== "statBlock" || participantIsDead(state, actorId)
    ? []
    : actor.origin.mechanics.turnDamage.filter(
        (trait) =>
          TRAIT_DAMAGE_MOMENT[trait.kind] === moment &&
          traitCanDealDamage(state, actor, trait),
      );
}

function traitCanDealDamage(
  state: BattleState,
  actor: BattleCreatureState,
  trait: StatBlockTraitTurnDamage,
): boolean {
  if (trait.kind === "grapplesAtTurnStart")
    return creaturesInGrappleWith(state, actor.combatantId).length > 0;
  return (
    trait.kind !== "emanationAtTurnEnd" ||
    trait.inactiveWhileOriginHas === undefined ||
    !hasCondition(
      combatantConditions(state, actor),
      trait.inactiveWhileOriginHas,
    )
  );
}

/** The creatures it grapples and those grappling it, each once. */
function creaturesInGrappleWith(
  state: BattleState,
  creatureId: CombatantId,
): readonly CombatantId[] {
  return [
    ...new Set(
      state.grapples.flatMap(({ grapplerId, targetId }) => {
        if (grapplerId === creatureId) return [targetId];
        return targetId === creatureId ? [grapplerId] : [];
      }),
    ),
  ].filter((id) => !participantIsDead(state, id));
}

function stateWithTraitDamageFrames(
  state: BattleState,
  moment: TraitDamageMoment,
  traits: readonly StatBlockTraitTurnDamage[],
): BattleState {
  const creatureId = currentActorId(state);
  return {
    ...state,
    currentTurnResources: {
      ...state.currentTurnResources,
      traitDamageDealtAt: moment,
    },
    // The Stat Block's first trait is on top, so it is resolved first.
    interruptStack: [
      ...state.interruptStack,
      ...traits
        .map(
          (trait): BattleTraitTurnDamageFrame => ({
            kind: "traitTurnDamage",
            creatureId,
            trait,
          }),
        )
        .reverse(),
    ],
  };
}

/**
 * The state after a procedure completed, with the damage the actor's traits
 * deal as its turn starts due once the turn's other start-of-turn effects are
 * over.
 */
export function stateWithDueTurnStartTraitDamage(
  state: BattleState,
): BattleState {
  if (
    state.currentTurnStart !== "started" ||
    procedureIsOpen(state) ||
    state.currentTurnResources.traitDamageDealtAt !== undefined
  ) {
    return state;
  }
  const actor = state.combatants.get(currentActorId(state));
  // A grapple that begins later in the turn, or sunlight entered then, is too
  // late, so the moment passes even when no trait has anyone to damage.
  return actor?.origin.kind === "statBlock" &&
    actor.origin.mechanics.turnDamage.some(
      (trait) => TRAIT_DAMAGE_MOMENT[trait.kind] === "turnStart",
    )
    ? stateWithTraitDamageFrames(
        state,
        "turnStart",
        traitsDueAt(state, "turnStart"),
      )
    : state;
}

/**
 * The state with the damage the actor's traits deal as its turn ends due, or
 * null when there is none left to deal, so the turn can end.
 */
export function stateWithDueTurnEndTraitDamage(
  state: BattleState,
): BattleState | null {
  if (turnHasOnlyItsEndLeft(state)) return null;
  const due = traitsDueAt(state, "turnEnd");
  return due.length === 0
    ? null
    : stateWithTraitDamageFrames(state, "turnEnd", due);
}

/** Whether the actor's traits already dealt the damage of its turn's end. */
export function turnHasOnlyItsEndLeft(state: BattleState): boolean {
  return state.currentTurnResources.traitDamageDealtAt === "turnEnd";
}

/** The subjects that can still come between that damage and the turn's end. */
export function subjectAllowedAfterTurnEndTraitDamage(
  subject: BattleSubject,
): boolean {
  return (
    subject.tag === "runtimeCommand" &&
    SUBJECTS_AFTER_TURN_END_TRAIT_DAMAGE.has(subject.command)
  );
}

const SUBJECTS_AFTER_TURN_END_TRAIT_DAMAGE: ReadonlySet<BattleRuntimeCommand> =
  new Set([
    "endTurn",
    "endConcentration",
    "persistentAreaSaveDamageSave",
    "releaseReadiedSpell",
    "reportReadyTrigger",
    "reportEmanationAuraMembers",
    "reportLightExposure",
  ]);

export type ResolveTraitTurnDamageSubject = Extract<
  BattleSubject,
  { readonly command: "resolveTraitTurnDamage" }
>;

/** What the damage first asks: who it reaches, or its roll. Fixed damage to a known creature may ask nothing. */
export function traitTurnDamageInitialHoles(
  state: BattleState,
  frame: BattleTraitTurnDamageFrame,
): readonly BattleOrdinaryHole[] {
  const result = resolveTraitTurnDamage({
    state,
    subject: traitTurnDamageSubject(frame),
    frame,
    fills: [],
  });
  return result.tag === "needsHoles" && result.frontier.kind === "holes"
    ? result.frontier.holes
    : [];
}

export function traitTurnDamageSubject(
  frame: BattleTraitTurnDamageFrame,
): ResolveTraitTurnDamageSubject {
  return {
    tag: "runtimeCommand",
    actorId: frame.creatureId,
    command: "resolveTraitTurnDamage",
  };
}

type TraitTurnDamageInput = {
  readonly state: BattleState;
  readonly subject: ResolveTraitTurnDamageSubject;
  readonly frame: BattleTraitTurnDamageFrame;
  readonly fills: readonly BattleFill[];
};

/** Deals the damage of the trait to every creature it reaches. */
export function resolveTraitTurnDamage(
  input: TraitTurnDamageInput,
): BattleResolutionResult {
  const { state, subject, frame, fills } = input;
  if (subject.actorId !== frame.creatureId) {
    return invalidResult(
      state,
      "staleSubject",
      "Resolve the damage of the current creature's trait.",
    );
  }
  const reached = damagedCreatures(state, frame, fills);
  if (reached.tag === "needsHoles")
    return needsHolesResult(state, subject, [reached.hole]);
  if (reached.tag === "invalid")
    return invalidResult(state, "invalidFill", reached.message);
  if (isReadonlyArrayNonEmpty(reached.targetIds)) {
    return resolveDamageToCreatures(input, {
      ...reached,
      targetIds: reached.targetIds,
    });
  }
  return fillsAnswerDistinctHoles(fills, reached.holeIds)
    ? resolvedResult(withoutCurrentFrame(state))
    : unexpectedFill(state);
}

type DamagedCreatures = {
  /** The state as the table's answer leaves it. */
  readonly state: BattleState;
  readonly targetIds: readonly CombatantId[];
  readonly spatialFacts: readonly BattleTargetSpatialFact[];
  readonly holeIds: readonly BattleHoleId[];
};

type DamagedCreaturesAnswer =
  | ({ readonly tag: "ok" } & DamagedCreatures)
  | {
      readonly tag: "needsHoles";
      readonly hole: BattleTraitTurnDamageFactsHole;
    }
  | { readonly tag: "invalid"; readonly message: string };

function damagedCreatures(
  state: BattleState,
  { creatureId, trait }: BattleTraitTurnDamageFrame,
  fills: readonly BattleFill[],
): DamagedCreaturesAnswer {
  const known = (
    targetIds: readonly CombatantId[],
  ): DamagedCreaturesAnswer => ({
    tag: "ok",
    state,
    targetIds,
    spatialFacts: [],
    holeIds: [],
  });
  return Match.value(trait).pipe(
    Match.discriminatorsExhaustive("kind")({
      emanationAtTurnEnd: ({ radiusFeet, affects }) =>
        tableAnswer(
          state,
          {
            ...factsHole("Creatures the trait's damage reaches", {
              kind: "traitEmanationDamageTargets",
              sourceCombatantId: creatureId,
              radiusFeet,
              affects,
            }),
            ...reactionsToTraitDamage(
              state,
              creatureId,
              damageableTargets(state, creatureId),
            ),
          },
          fills,
        ),
      grapplesAtTurnStart: () => {
        const targetIds = creaturesInGrappleWith(state, creatureId);
        const reactions = reactionsToTraitDamage(state, creatureId, targetIds);
        return reactions.damageTakenReactionRequests === undefined ||
          !isReadonlyArrayNonEmpty(targetIds)
          ? known(targetIds)
          : tableAnswer(
              state,
              {
                ...factsHole("Who can react to the trait's damage", {
                  kind: "grappleDamageTargets",
                  sourceCombatantId: creatureId,
                  targetIds,
                }),
                ...reactions,
              },
              fills,
            );
      },
      runningWaterAtTurnEnd: () =>
        tableAnswer(
          state,
          factsHole("Whether the creature ends its turn in running water", {
            kind: "creatureInHarmfulPlace",
            creatureId,
            place: "runningWater",
          }),
          fills,
        ),
      sunlightAtTurnStart: () => {
        const creature = state.combatants.get(creatureId);
        return creature !== undefined &&
          combatantIsInLight(creature, "sunlight")
          ? known([creatureId])
          : tableAnswer(
              state,
              factsHole("Whether the creature starts its turn in sunlight", {
                kind: "creatureInHarmfulPlace",
                creatureId,
                place: "sunlight",
              }),
              fills,
            );
      },
    }),
  );
}

/** Every creature an aura could reach, wherever it stands. */
function damageableTargets(
  state: BattleState,
  sourceCombatantId: CombatantId,
): readonly CombatantId[] {
  return [...state.combatants.keys()].filter((id) =>
    targetsAreDamageable(state, [id], sourceCombatantId),
  );
}

/** What the table reports for the creatures that could react to the damage. */
const reactionsToTraitDamage = (
  state: BattleState,
  damageSourceId: CombatantId,
  damagedIds: readonly CombatantId[],
) =>
  damageTakenReactionRequestsField(state, {
    damageSourceId,
    damagedIds,
    distanceIsAsked: false,
  });

type FactsRequest = BattleTraitTurnDamageFactsHole["traitTurnDamageRequest"];

function factsHole(
  label: string,
  traitTurnDamageRequest: FactsRequest,
): BattleTraitTurnDamageFactsHole {
  const key = `trait-turn-damage:reach:${JSON.stringify([
    traitTurnDamageRequest.kind,
    traitTurnDamageRequest.kind === "creatureInHarmfulPlace"
      ? [traitTurnDamageRequest.creatureId, traitTurnDamageRequest.place]
      : traitTurnDamageRequest.sourceCombatantId,
  ])}`;
  return {
    kind: "targetSpatialFacts",
    holeId: holeId(key),
    holeInstanceKey: holeInstanceKey(key),
    label,
    requiresTableSpatialFact: true,
    traitTurnDamageRequest,
  };
}

function tableAnswer(
  state: BattleState,
  hole: BattleTraitTurnDamageFactsHole,
  fills: readonly BattleFill[],
): DamagedCreaturesAnswer {
  const fill = fillsOfKind(fills, "targetSpatialFacts").find(
    (candidate) => candidate.holeId === hole.holeId,
  );
  if (fill === undefined) return { tag: "needsHoles", hole };
  const issue = reactionFactsIssue(hole, fill);
  if (issue !== null) return { tag: "invalid", message: issue };
  const { traitTurnDamageRequest: request } = hole;
  const answered = damagedByAnswer(
    state,
    request,
    fill.spatialFacts.filter((fact) => !reportsDamageSource(fact)),
  );
  return answered === null
    ? { tag: "invalid", message: FACTS_INSTRUCTIONS[request.kind] }
    : {
        tag: "ok",
        ...answered,
        spatialFacts: fill.spatialFacts,
        holeIds: [hole.holeId],
      };
}

/** What a refused answer has to be. */
const FACTS_INSTRUCTIONS = {
  traitEmanationDamageTargets:
    "Answer once who the trait's damage reaches, naming each other living creature on the battlefield at most once.",
  creatureInHarmfulPlace:
    "Answer once whether the creature is in the place that the question names.",
  grappleDamageTargets:
    "The battle knows whom the trait damages: report only facts that damageTakenReactionRequests asks for.",
} as const satisfies Record<FactsRequest["kind"], string>;

type DamageSourceFact = Extract<
  BattleTargetSpatialFact,
  { readonly kind: "damageSourceWithinReactionRange" }
>;

const reportsDamageSource = (
  fact: BattleTargetSpatialFact,
): fact is DamageSourceFact => fact.kind === "damageSourceWithinReactionRange";

/** Why the reports for Reactions can't be taken: unasked, or given twice. */
function reactionFactsIssue(
  { damageTakenReactionRequests: asked }: BattleTraitTurnDamageFactsHole,
  fill: Extract<BattleFill, { readonly kind: "targetSpatialFacts" }>,
): string | null {
  const isAsked = (fact: DamageSourceFact) =>
    asked?.some(
      ({ reactorId, damageSourceId, sourceProcedureRef, rangeFeet }) =>
        fact.reactorId === reactorId &&
        fact.damageSourceId === damageSourceId &&
        fact.sourceProcedureRef === sourceProcedureRef &&
        fact.rangeFeet === rangeFeet,
    ) === true;
  return fill.spatialFacts.filter(reportsDamageSource).every(isAsked)
    ? reactionSpatialFactsFillIssue(fill)
    : "A damageSourceWithinReactionRange fact has to match one of the question's damageTakenReactionRequests.";
}

/** Who the table says the damage reaches, or null when it answers another question. */
function damagedByAnswer(
  state: BattleState,
  request: FactsRequest,
  answers: readonly BattleTargetSpatialFact[],
): Pick<DamagedCreatures, "state" | "targetIds"> | null {
  if (request.kind === "grappleDamageTargets")
    return answers.length === 0
      ? { state, targetIds: request.targetIds }
      : null;
  const [answer] = answers;
  if (answer === undefined || answers.length !== 1) return null;
  return request.kind === "traitEmanationDamageTargets"
    ? damagedInEmanation(state, request, answer)
    : damagedInPlace(state, request, answer);
}

type FactsRequestOf<Kind extends FactsRequest["kind"]> = Extract<
  FactsRequest,
  { readonly kind: Kind }
>;

function damagedInEmanation(
  state: BattleState,
  request: FactsRequestOf<"traitEmanationDamageTargets">,
  answer: BattleTargetSpatialFact,
): Pick<DamagedCreatures, "state" | "targetIds"> | null {
  return answer.kind === request.kind &&
    answer.sourceCombatantId === request.sourceCombatantId &&
    answer.radiusFeet === request.radiusFeet &&
    answer.affects === request.affects &&
    targetsAreDamageable(state, answer.targetIds, request.sourceCombatantId)
    ? { state, targetIds: answer.targetIds }
    : null;
}

function damagedInPlace(
  state: BattleState,
  request: FactsRequestOf<"creatureInHarmfulPlace">,
  answer: BattleTargetSpatialFact,
): Pick<DamagedCreatures, "state" | "targetIds"> | null {
  if (
    answer.kind !== request.kind ||
    answer.creatureId !== request.creatureId ||
    answer.place !== request.place
  ) {
    return null;
  }
  return answer.inPlace
    ? {
        state: stateWithReportedPlace(state, request),
        targetIds: [request.creatureId],
      }
    : { state, targetIds: [] };
}

function targetsAreDamageable(
  state: BattleState,
  targetIds: readonly CombatantId[],
  sourceCombatantId: CombatantId,
): boolean {
  return (
    new Set(targetIds).size === targetIds.length &&
    targetIds.every(
      (id) =>
        id !== sourceCombatantId &&
        combatantOnBattlefield(state, id) !== undefined &&
        !participantIsDead(state, id),
    )
  );
}

/** A creature the table places in sunlight is in it for its rolls too (A148). */
function stateWithReportedPlace(
  state: BattleState,
  { creatureId, place }: FactsRequestOf<"creatureInHarmfulPlace">,
): BattleState {
  const creature = state.combatants.get(creatureId);
  return place !== "sunlight" || creature === undefined
    ? state
    : {
        ...state,
        combatants: new Map(state.combatants).set(
          creatureId,
          combatantWithLightExposure(creature, "sunlight", true),
        ),
      };
}

type ReachedCreatures = DamagedCreatures & {
  readonly targetIds: ReadonlyNonEmptyArray<CombatantId>;
};

function resolveDamageToCreatures(
  input: TraitTurnDamageInput,
  reached: ReachedCreatures,
): BattleResolutionResult {
  const { state, subject, frame, fills } = input;
  const damage = traitDamage(state, frame, reached.targetIds, fills);
  if (damage.tag === "needsHoles")
    return needsHolesResult(state, subject, damage.holes);
  if (damage.tag === "invalid")
    return invalidResult(state, "invalidFill", damage.message);
  const dealt = damageDealtToEach(input, reached, damage);
  if (dealt.tag === "needsHoles")
    return needsHolesResult(state, subject, dealt.holes);
  if (dealt.tag === "invalid")
    return invalidResult(state, "invalidFill", dealt.message);
  if (
    !fillsAnswerDistinctHoles(fills, [
      ...reached.holeIds,
      ...damage.holeIds,
      ...dealt.holeIds,
    ])
  ) {
    return unexpectedFill(state);
  }
  // No creature deals the damage of a place, so nothing reacts to its source.
  return damage.damageSourceId === undefined
    ? resolvedResult(dealt.state)
    : openAfterDamageSequenceInterruptWindow({
        subject,
        state: dealt.state,
        events: dealt.events,
        objectDamages: [],
        objectIgnitions: [],
        droppedObjects: [],
        handledInterruptTrigger: undefined,
      });
}

type TraitDamage = {
  readonly damageByType: ReadonlyMap<DamageType, number>;
  readonly damageEventHoleId: BattleHoleId;
  /** The creature with the trait, when it is the one dealing the damage. */
  readonly damageSourceId: CombatantId | undefined;
  readonly holeIds: readonly BattleHoleId[];
};

type TraitDamagePending = Exclude<
  ReturnType<typeof resolveCreatureDamage>,
  { readonly tag: "ok" }
>;

/** The damage each creature is dealt: what the Stat Block prints, or one roll for them all. */
function traitDamage(
  state: BattleState,
  frame: BattleTraitTurnDamageFrame,
  targetIds: ReadonlyNonEmptyArray<CombatantId>,
  fills: readonly BattleFill[],
): ({ readonly tag: "ok" } & TraitDamage) | TraitDamagePending {
  const { creatureId, trait } = frame;
  if (
    trait.kind === "runningWaterAtTurnEnd" ||
    trait.kind === "sunlightAtTurnStart"
  ) {
    const { damageType, amount } = trait.damage;
    return {
      tag: "ok",
      damageByType: damageAmountByTypeEntriesToMap([{ damageType, amount }]),
      damageEventHoleId: holeId(damageHoleKey(frame)),
      damageSourceId: undefined,
      holeIds: [],
    };
  }
  const hole = damageRollHole(frame, trait.damage, targetIds);
  const rolls = fillsOfKind(fills, "rolledDice");
  const roll = rolls.find((candidate) => candidate.holeId === hole.holeId);
  if (roll === undefined) return { tag: "needsHoles", holes: [hole] };
  const issue = validateRolledDiceFillForDiceExpr(roll, trait.damage.expr);
  if (issue !== null) return { tag: "invalid", message: issue };
  const penalized = damageAfterSourcePenalty({
    source: state.combatants.get(creatureId),
    damageByType: damageAmountByTypeEntriesToMap([
      {
        damageType: trait.damage.damageType,
        amount: rolledDiceTotal(roll.value),
      },
    ]),
    rolls,
    damageRollHoleId: roll.holeId,
  });
  if (penalized.tag === "needsHoles") return penalized;
  return penalized.tag === "invalid"
    ? { tag: "invalid", message: UNEXPECTED_FILL }
    : {
        ...penalized,
        damageEventHoleId: roll.holeId,
        damageSourceId: creatureId,
        holeIds: [roll.holeId, ...penalized.holeIds],
      };
}

function damageHoleKey({
  creatureId,
  trait,
}: BattleTraitTurnDamageFrame): string {
  return `trait-turn-damage:damage:${JSON.stringify([creatureId, trait.kind])}`;
}

function damageRollHole(
  frame: BattleTraitTurnDamageFrame,
  damage: BattleTraitTurnDamageRollHole["traitTurnDamage"]["damage"],
  targetIds: ReadonlyNonEmptyArray<CombatantId>,
): BattleTraitTurnDamageRollHole {
  const key = damageHoleKey(frame);
  return {
    kind: "rolledDice",
    holeId: holeId(key),
    holeInstanceKey: holeInstanceKey(key),
    label: `Trait damage (${damage.expr.dice}d${damage.expr.dieSize})`,
    traitTurnDamage: {
      sourceCombatantId: frame.creatureId,
      targetIds,
      damage,
    },
  };
}

/** Deals the damage to the creatures in turn, each in the state the last one left. */
function damageDealtToEach(
  { fills }: TraitTurnDamageInput,
  { state: reachedState, targetIds, spatialFacts }: ReachedCreatures,
  { damageByType, damageEventHoleId, damageSourceId }: TraitDamage,
):
  | {
      readonly tag: "ok";
      readonly state: BattleState;
      readonly events: readonly BattleAfterDamageEvent[];
      readonly holeIds: readonly BattleHoleId[];
    }
  | TraitDamagePending {
  let state = withoutCurrentFrame(reachedState);
  const events: BattleAfterDamageEvent[] = [];
  const holeIds: BattleHoleId[] = [];
  for (const targetId of targetIds) {
    const target = state.combatants.get(targetId);
    /* v8 ignore start -- @preserve -- Malformed internal state: dealing damage never removes a creature from the battle, so each one the damage reaches is still in it. */
    if (target === undefined) continue;
    /* v8 ignore stop -- @preserve */
    const dealt = resolveCreatureDamage({
      state,
      target,
      damageByType,
      fills,
      damageEventHoleId,
      repeatSaveOccurrenceKey:
        saveGatedConditionDamageOccurrenceKeyForHoleTarget({
          holeId: damageEventHoleId,
          targetId,
        }),
      damageSourceId,
      damagedTogether: targetIds,
    });
    if (dealt.tag !== "ok") return dealt;
    state = dealt.state;
    holeIds.push(...dealt.holeIds);
    if (damageSourceId !== undefined) {
      events.push({
        damageSourceId,
        damagedId: targetId,
        damageAmount: toDamageAmount(dealt.damageAmount),
        reactionSpellTargetFacts: reactionSpellTargetFactsForAfterDamage({
          facts: spatialFacts,
          damagedId: targetId,
          damageSourceId,
        }),
      });
    }
  }
  return { tag: "ok", state, events, holeIds };
}

const UNEXPECTED_FILL =
  "Fills must answer the questions of the trait's damage.";

function unexpectedFill(state: BattleState): BattleResolutionResult {
  return invalidResult(state, "invalidFill", UNEXPECTED_FILL);
}
