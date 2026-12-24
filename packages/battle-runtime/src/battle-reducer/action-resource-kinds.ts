// RAW-COVERAGE: runtime-owner RAW-STAT-BLOCK-MULTIATTACK-001
// UNIT-PROFILE-COVERAGE: runtime-owner spell.invocation-slow-active-penalties stat-block.multiattack
// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.SLOW_ACTIVE_PENALTIES_LIFECYCLE BATTLE.SPELL.SLOW_MULTIATTACK_ATTACK_CAP BATTLE.STAT_BLOCK.MULTIATTACK
import {
  spendMatchingActionResource,
  type ActionEconomySpendError,
  type ActionEconomyState,
  type RuntimeActionResource,
} from "@dnd/shared-algebras/action-economy-algebra";
import * as Result from "effect/Result";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type {
  BattleEffectExecutionRef,
  BattleProcedureExecutionRef,
  CombatantId,
} from "../identity.ts";
import {
  statBlockMultiattackListedProcedureRefs,
  statBlockMultiattackOptions,
  statBlockMultiattackOptionsForHeads,
  statBlockProcedureBinding,
  type StatBlockExecutionSnapshot,
  type StatBlockMultiattackProcedure,
  type StatBlockProcedureBindingFor,
} from "../stat-block-execution-state.ts";
import type {
  ClassFeatureExtraAttackActionResource,
  StatBlockMultiattackActionResource,
} from "./battle-runtime-protocol.ts";

type BoundStatBlockMultiattackActionResource = {
  readonly resource: StatBlockMultiattackActionResource;
  readonly sourceBinding: StatBlockProcedureBindingFor<StatBlockMultiattackProcedure>;
};

export function isStatBlockMultiattackActionResource(
  resource: RuntimeActionResource,
  actorId: CombatantId,
): resource is StatBlockMultiattackActionResource {
  return (
    resource.source === "statBlockMultiattack" &&
    resource.sourceOwnerId === actorId
  );
}

export function statBlockMultiattackActionResourceMatchesProcedure(
  resource: RuntimeActionResource,
  actorId: CombatantId,
  execution: StatBlockExecutionSnapshot,
  procedureRef: BattleProcedureExecutionRef,
): resource is StatBlockMultiattackActionResource {
  const bound = bindStatBlockMultiattackActionResource(
    resource,
    actorId,
    execution,
  );
  if (Option.isNone(bound)) return false;
  return Match.value(bound.value.resource.dispatch).pipe(
    Match.when(
      { kind: "listedOccurrence" },
      ({ attackProcedureRef }) => attackProcedureRef === procedureRef,
    ),
    Match.whenOr(
      { kind: "listedChoice" },
      { kind: "oneListedChoice" },
      ({ attackProcedureRefs }) =>
        attackProcedureRefs.some((candidate) => candidate === procedureRef),
    ),
    Match.exhaustive,
  );
}

function bindStatBlockMultiattackActionResource(
  resource: RuntimeActionResource,
  actorId: CombatantId,
  execution: StatBlockExecutionSnapshot,
): Option.Option<BoundStatBlockMultiattackActionResource> {
  if (!isStatBlockMultiattackActionResource(resource, actorId)) {
    return Option.none();
  }
  const sourceBinding = statBlockProcedureBinding(
    execution,
    resource.sourceProcedureRef,
  );
  const sourceProcedure = sourceBinding?.procedure;
  if (sourceBinding === undefined || sourceProcedure?.kind !== "multiattack") {
    return Option.none();
  }
  const multiattackBinding: StatBlockProcedureBindingFor<StatBlockMultiattackProcedure> =
    { ...sourceBinding, procedure: sourceProcedure };
  const occurrences = statBlockMultiattackOptions(
    multiattackBinding.procedure,
  ).flat();
  const dispatchMatchesBinding = Match.value(resource.dispatch).pipe(
    Match.when({ kind: "listedOccurrence" }, ({ attackProcedureRef }) =>
      occurrences.some((occurrence) =>
        procedureRefListsAreEqual(occurrence, [attackProcedureRef]),
      ),
    ),
    Match.when({ kind: "listedChoice" }, ({ attackProcedureRefs }) =>
      occurrences.some((occurrence) =>
        procedureRefListsAreEqual(occurrence, attackProcedureRefs),
      ),
    ),
    Match.when({ kind: "oneListedChoice" }, ({ attackProcedureRefs }) =>
      procedureRefListsAreEqual(
        attackProcedureRefs,
        statBlockMultiattackListedProcedureRefs(multiattackBinding.procedure),
      ),
    ),
    Match.exhaustive,
  );
  return dispatchMatchesBinding
    ? Option.some({ resource, sourceBinding: multiattackBinding })
    : Option.none();
}

/**
 * What is left of the Multiattack once one of its attacks is made: an attack of
 * one option gives up the other ("or it makes two Hurl Flame attacks").
 */
export function withStatBlockMultiattackOptionOf<T extends ActionEconomyState>(
  resources: T,
  actorId: CombatantId,
  execution: StatBlockExecutionSnapshot,
  attackProcedureRef: BattleProcedureExecutionRef,
): T {
  return {
    ...resources,
    actionResources: resources.actionResources.filter((resource) => {
      const bound = bindStatBlockMultiattackActionResource(
        resource,
        actorId,
        execution,
      );
      return (
        Option.isNone(bound) ||
        statBlockMultiattackOptions(bound.value.sourceBinding.procedure)
          .filter((occurrences) =>
            occurrences.flat().some((ref) => ref === attackProcedureRef),
          )
          .some((occurrences) =>
            pendingOccurrenceKeys(occurrences).includes(
              pendingDispatchKey(bound.value.resource.dispatch),
            ),
          )
      );
    }),
  };
}

export function hasStatBlockMultiattackContinuationResource(
  actionResources: readonly RuntimeActionResource[],
  actorId: CombatantId,
  execution: StatBlockExecutionSnapshot,
): boolean {
  return actionResources.some((resource) =>
    Option.isSome(
      bindStatBlockMultiattackActionResource(resource, actorId, execution),
    ),
  );
}

export function statBlockMultiattackContinuationActionResourcesAreValid(
  actionResources: readonly RuntimeActionResource[],
  actorId: CombatantId,
  execution: StatBlockExecutionSnapshot,
): boolean {
  const continuationResources = actionResources.filter(
    (resource): resource is StatBlockMultiattackActionResource =>
      resource.source === "statBlockMultiattack",
  );
  if (continuationResources.length === 0) return true;
  if (
    !statBlockMultiattackContinuationDispatchesAreValid(
      continuationResources,
      actorId,
      execution,
    )
  ) {
    return false;
  }
  return actionResources.every((resource) =>
    Match.value(resource).pipe(
      Match.discriminatorsExhaustive("source")({
        turn: () => false,
        unit: () => false,
        spellEffect: () => true,
        statBlockMultiattack: () => true,
        classFeatureExtraAttack: () => false,
        monkFocusFlurryOfBlows: () => false,
        statBlockHitGrantedAttack: () => true,
      }),
    ),
  );
}

export function actionResourceCollectionOwnershipActivityAndUniquenessAreValid(
  actionResources: readonly RuntimeActionResource[],
  actorId: CombatantId,
  activeEffectRefs: readonly BattleEffectExecutionRef[],
): boolean {
  const spellEffectRefs = actionResources.flatMap((resource) =>
    resource.source === "spellEffect" ? [resource.sourceEffectRef] : [],
  );
  if (
    actionResources.filter((resource) => resource.source === "turn").length >
      1 ||
    actionResources.filter(
      (resource) => resource.source === "classFeatureExtraAttack",
    ).length > 1 ||
    new Set(spellEffectRefs).size !== spellEffectRefs.length
  ) {
    return false;
  }
  return actionResources.every((resource) =>
    Match.value(resource).pipe(
      Match.discriminatorsExhaustive("source")({
        turn: () => true,
        unit: ({ sourceOwnerId }) => sourceOwnerId === actorId,
        spellEffect: ({ sourceEffectRef }) =>
          activeEffectRefs.includes(sourceEffectRef),
        statBlockMultiattack: ({ sourceOwnerId }) => sourceOwnerId === actorId,
        classFeatureExtraAttack: ({ sourceOwnerId }) =>
          sourceOwnerId === actorId,
        monkFocusFlurryOfBlows: ({ sourceOwnerId }) =>
          sourceOwnerId === actorId,
        statBlockHitGrantedAttack: ({ sourceOwnerId }) =>
          sourceOwnerId === actorId,
      }),
    ),
  );
}

function statBlockMultiattackContinuationDispatchesAreValid(
  continuationResources: readonly StatBlockMultiattackActionResource[],
  actorId: CombatantId,
  execution: StatBlockExecutionSnapshot,
): boolean {
  const boundResources = continuationResources.map((resource) =>
    bindStatBlockMultiattackActionResource(resource, actorId, execution),
  );
  const firstBoundResource = boundResources[0];
  if (
    firstBoundResource === undefined ||
    Option.isNone(firstBoundResource) ||
    boundResources.some(
      (bound) =>
        Option.isNone(bound) ||
        bound.value.resource.sourceProcedureRef !==
          firstBoundResource.value.resource.sourceProcedureRef,
    )
  ) {
    return false;
  }

  return Match.value(firstBoundResource.value.resource.dispatch).pipe(
    Match.when(
      { kind: "oneListedChoice" },
      () =>
        continuationResources.length === 1 &&
        continuationResources.every(
          (resource) => resource.dispatch.kind === "oneListedChoice",
        ),
    ),
    Match.whenOr({ kind: "listedOccurrence" }, { kind: "listedChoice" }, () =>
      pendingDispatchesAreValid(
        continuationResources,
        statBlockMultiattackOptionsForHeads(
          firstBoundResource.value.sourceBinding.procedure,
          Number(execution.multipleHeads?.headsAtMultiattack ?? 0),
        ),
      ),
    ),
    Match.exhaustive,
  );
}

type PendingDispatch = StatBlockMultiattackActionResource["dispatch"];

/** The attacks one pending dispatch can be made with, as an occurrence's key. */
function pendingDispatchKey(dispatch: PendingDispatch): string {
  return JSON.stringify(
    dispatch.kind === "listedOccurrence"
      ? [dispatch.attackProcedureRef]
      : dispatch.attackProcedureRefs,
  );
}

function pendingOccurrenceKeys(
  occurrences: readonly (readonly BattleProcedureExecutionRef[])[],
): readonly string[] {
  return occurrences.map((occurrence) => JSON.stringify(occurrence));
}

/**
 * Pending dispatches are at most the occurrences of one option, in its order: an
 * attack uses up the first dispatch that offers it. Before the first attack they
 * are all the occurrences of every option.
 */
function pendingDispatchesAreValid(
  resources: readonly StatBlockMultiattackActionResource[],
  options: readonly (readonly (readonly BattleProcedureExecutionRef[])[])[],
): boolean {
  if (resources.some(({ dispatch }) => dispatch.kind === "oneListedChoice")) {
    return false;
  }
  const pending = resources.map(({ dispatch }) => pendingDispatchKey(dispatch));
  const optionKeys = options.map(pendingOccurrenceKeys);
  const allKeys = optionKeys.flat();
  return (
    optionKeys.some((keys) => keysAreInOrderWithin(pending, keys)) ||
    (pending.length === allKeys.length &&
      keysAreInOrderWithin(pending, allKeys))
  );
}

/** Whether removing some of `all` leaves exactly `keys`, in the same order. */
function keysAreInOrderWithin(
  keys: readonly string[],
  all: readonly string[],
): boolean {
  const matched = all.reduce(
    (count, key) => (key === keys[count] ? count + 1 : count),
    0,
  );
  return matched === keys.length;
}

function procedureRefListsAreEqual(
  left: readonly BattleProcedureExecutionRef[],
  right: readonly BattleProcedureExecutionRef[],
): boolean {
  return (
    left.length === right.length &&
    left.every((procedureRef, index) => procedureRef === right[index])
  );
}

export function isClassFeatureExtraAttackActionResource(
  resource: RuntimeActionResource,
  actorId: CombatantId,
): resource is ClassFeatureExtraAttackActionResource {
  return (
    resource.source === "classFeatureExtraAttack" &&
    resource.sourceOwnerId === actorId
  );
}

export function canSpendEscapeGrappleActionResource(
  resources: ActionEconomyState,
  actorId: CombatantId,
): boolean {
  return Result.isSuccess(spendEscapeGrappleActionResource(resources, actorId));
}

export function spendEscapeGrappleActionResource<T extends ActionEconomyState>(
  resources: T,
  actorId: CombatantId,
): Result.Result<T, ActionEconomySpendError> {
  return spendMatchingActionResource(
    resources,
    "attack",
    (resource) =>
      !isClassFeatureExtraAttackActionResource(resource, actorId) &&
      !isStatBlockMultiattackActionResource(resource, actorId),
  );
}
