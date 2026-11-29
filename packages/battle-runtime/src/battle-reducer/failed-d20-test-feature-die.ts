// UNIT-PROFILE-COVERAGE: runtime-owner unit-feature.failed-d20-test-feature-die
// KERNEL-COVERAGE: runtime-owner BATTLE.D20_TEST.FAILED_D20_TEST_ADDED_DIE
// A die the roller's own feature adds to an ability check or a saving throw
// that stands failed, paid with a use of a resource. SRD 5.2.1 classes.md:
// - Fighter, Tactical Mind: "When you fail an ability check, you can expend a
//   use of your Second Wind to push yourself toward success. Rather than
//   regaining Hit Points, you roll 1d10 and add the number rolled to the
//   ability check, potentially turning it into a success. If the check still
//   fails, this use of Second Wind isn't expended."
// - Warlock, Dark One's Own Luck: "When you make an ability check or a saving
//   throw, you can use this feature to add 1d10 to your roll. You can do so
//   after seeing the roll but before any of the roll's effects occur. ... you
//   can use it no more than once per roll."
// The test's added-die fold (d20-test-added-dice.ts) offers it while the test
// stands failed (ASSUMPTIONS.md A78) and the roller has a feature for that
// test with a use left. The use is spent when the die is added, but a feature
// that refunds a test that still fails spends it only when the test succeeds
// once every added die is in (ASSUMPTIONS.md A68). A Death Saving Throw is a
// saving throw.

import type { DamageDieSize } from "@dnd/shared/types";
import { Brand } from "effect";

import {
  resourceHasUsesRemaining,
  spendCharacterResourceUse,
} from "../character-battle-resource-execution.ts";
import type { UnitFeatureProcedureExecution } from "../character-execution-vocabulary.ts";
import { characterUnitProcedureBindings } from "../character-execution-queries.ts";
import {
  FAILED_D20_TEST_FEATURE_DIE_EFFECT_KIND,
  type BattleCreatureState,
  type BattleD20TestRollKey,
  type BattleFailedD20TestFeatureDieOption,
  type BattleState,
  type BattleTakenFailedD20TestFeatureDie,
} from "../battle-state-execution.ts";
import type { BattleResourcePoolExecutionRef } from "../identity.ts";
import type { FailedD20TestFeatureDieTest } from "../unit-feature-execution-constants.ts";
import {
  d20TestAddedDieDecisionIssue,
  type D20TestAddedDieMessages,
  type D20TestAddedDieSourceForRoll,
} from "./d20-test-added-die.ts";
import {
  battleStateWithD20TestSourceTaken,
  d20TestSourceTakenOnRoll,
  d20TestSourceTakeOnRoll,
  d20TestSpendUnavailability,
  type D20TestSpendRecord,
  type D20TestSpendScope,
} from "./d20-test-source-spend.ts";

const FAILED_D20_TEST_FEATURE_DIE_SPEND_RECORD =
  "acceptedFailedD20TestFeatureDice" as const satisfies D20TestSpendRecord;

export const FAILED_D20_TEST_FEATURE_DIE_MESSAGES = {
  unavailable:
    "Failed D20 Test feature die needs a roller with a feature for this test and a use of its resource left.",
  notFailed:
    "Failed D20 Test feature die decides only on a test that stands failed.",
  dieRoll:
    "Failed D20 Test feature die roll must be a face of the feature's die.",
} as const satisfies D20TestAddedDieMessages;

type FailedD20TestFeatureDieExecution = Extract<
  UnitFeatureProcedureExecution,
  { readonly kind: "failedD20TestFeatureDie" }
>;

/** The roller's failed D20 Test feature dice for this test, in binding order. */
function rollerFailedD20TestFeatureDice(
  actor: BattleCreatureState | undefined,
  test: FailedD20TestFeatureDieTest,
): readonly FailedD20TestFeatureDieExecution[] {
  if (actor?.origin.kind !== "character") return [];
  return characterUnitProcedureBindings(actor.origin.execution).flatMap(
    ({ procedure }) =>
      procedure.kind === "unitFeature" &&
      procedure.execution.kind === "failedD20TestFeatureDie" &&
      procedure.execution.d20Test.tests.includes(test)
        ? [procedure.execution]
        : [],
  );
}

/**
 * The roller's feature for this test that can pay now, if any. The roller
 * adds one feature die to a roll: the first in binding order that can pay.
 */
function payableFailedD20TestFeatureDie(
  actor: BattleCreatureState | undefined,
  test: FailedD20TestFeatureDieTest,
): FailedD20TestFeatureDieExecution | undefined {
  return rollerFailedD20TestFeatureDice(actor, test).find(
    (execution) =>
      actor?.origin.kind === "character" &&
      actor.origin.resources.some(
        (resource) =>
          resource.resourcePoolRef ===
            execution.d20Test.spends.resourcePoolRef &&
          resourceHasUsesRemaining(resource),
      ),
  );
}

/**
 * Where the roller's failed D20 Test feature die stands for one roll: the die
 * of the feature it can pay with, and what that feature spends; or on a
 * replay of the roll that took it, the die it added then, already settled.
 */
export type FailedD20TestFeatureDieForRoll =
  | {
      readonly availability: "available";
      readonly dieSize: DamageDieSize;
      readonly payment:
        | { readonly tag: "settledOnReplay" }
        | {
            readonly tag: "payable";
            readonly resourcePoolRef: BattleResourcePoolExecutionRef;
            readonly refundSpendOnStillFailed: boolean;
          };
    }
  | Exclude<
      D20TestAddedDieSourceForRoll,
      { readonly availability: "available" }
    >;

/** The roller's failed D20 Test feature die for this roll of this test. */
export function failedD20TestFeatureDieForRoll(
  state: BattleState,
  scope: D20TestSpendScope,
  roll: BattleD20TestRollKey,
  test: FailedD20TestFeatureDieTest,
): FailedD20TestFeatureDieForRoll {
  const spend = {
    state,
    scope,
    record: FAILED_D20_TEST_FEATURE_DIE_SPEND_RECORD,
    roll,
  };
  const taken = d20TestSourceTakeOnRoll(spend);
  if (taken !== undefined)
    return {
      availability: "available",
      dieSize: taken.dieSize,
      payment: { tag: "settledOnReplay" },
    };
  const execution = payableFailedD20TestFeatureDie(
    state.combatants.get(roll.rollerId),
    test,
  );
  return execution === undefined
    ? { availability: d20TestSpendUnavailability(spend) }
    : {
        availability: "available",
        dieSize: execution.d20Test.bonus.dieSize,
        payment: {
          tag: "payable",
          resourcePoolRef: execution.d20Test.spends.resourcePoolRef,
          refundSpendOnStillFailed: execution.d20Test.refundSpendOnStillFailed,
        },
      };
}

/** The option a test's hole is asked again with for this roller's feature die. */
export function failedD20TestFeatureDieOption(
  featureDie: Extract<
    FailedD20TestFeatureDieForRoll,
    { readonly availability: "available" }
  >,
  roll: BattleD20TestRollKey,
): BattleFailedD20TestFeatureDieOption {
  return {
    effectKind: FAILED_D20_TEST_FEATURE_DIE_EFFECT_KIND,
    label: "Failed D20 Test feature die",
    rollerId: roll.rollerId,
    dieSize: featureDie.dieSize,
  };
}

/** The issue with a feature die decision on a test as it stands, if any. */
export function failedD20TestFeatureDieDecisionIssue(input: {
  readonly featureDie: FailedD20TestFeatureDieForRoll;
  readonly standsFailed: boolean;
  readonly decision:
    | { readonly kind: "decline" }
    | { readonly kind: "addDie"; readonly dieRoll: number };
}): string | null {
  return d20TestAddedDieDecisionIssue({
    source: input.featureDie,
    standsFailed: input.standsFailed,
    decision: input.decision,
    messages: FAILED_D20_TEST_FEATURE_DIE_MESSAGES,
  });
}

/**
 * What an admitted test's failed D20 Test feature die leaves to record:
 * nothing, or the roll that took the die, its die, and whether it spends a
 * use, from which resource. Only {@link failedD20TestFeatureDieUseForRoll}
 * makes one, so the record follows a checked decision.
 */
export type FailedD20TestFeatureDieUse = Brand.Branded<
  | { readonly taken: false }
  | {
      readonly taken: true;
      readonly scope: D20TestSpendScope;
      readonly roll: BattleTakenFailedD20TestFeatureDie;
      readonly resourcePoolRef: BattleResourcePoolExecutionRef;
    },
  "FailedD20TestFeatureDieUse"
>;
const FailedD20TestFeatureDieUse = Brand.nominal<FailedD20TestFeatureDieUse>();

/** A test that doesn't take a failed D20 Test feature die. */
export const NO_FAILED_D20_TEST_FEATURE_DIE_USE: FailedD20TestFeatureDieUse =
  FailedD20TestFeatureDieUse({ taken: false });

/**
 * The feature die's use of a test whose added-die decisions were checked:
 * when the feature added its die, the roll is recorded with that die, and it
 * spends a use, unless the feature refunds a test that still fails with every
 * added die. An earlier pass of the subject that recorded the roll already
 * settled it.
 */
export function failedD20TestFeatureDieUseForRoll(input: {
  readonly scope: D20TestSpendScope;
  readonly roll: BattleD20TestRollKey;
  readonly featureDie: FailedD20TestFeatureDieForRoll;
  readonly added: boolean;
  readonly succeeded: boolean;
}): FailedD20TestFeatureDieUse {
  const featureDie = input.featureDie;
  if (
    !input.added ||
    featureDie.availability !== "available" ||
    featureDie.payment.tag !== "payable"
  )
    return NO_FAILED_D20_TEST_FEATURE_DIE_USE;
  return FailedD20TestFeatureDieUse({
    taken: true,
    scope: input.scope,
    roll: {
      ...input.roll,
      dieSize: featureDie.dieSize,
      useSpent: input.succeeded || !featureDie.payment.refundSpendOnStillFailed,
    },
    resourcePoolRef: featureDie.payment.resourcePoolRef,
  });
}

/**
 * Records the roll that took the roller's failed D20 Test feature die for the
 * rest of the subject, and spends one use when the roll says so. On a replay
 * of the subject the same test finds it recorded and changes nothing.
 */
export function battleStateAfterFailedD20TestFeatureDie(
  state: BattleState,
  use: FailedD20TestFeatureDieUse,
): BattleState {
  if (
    !use.taken ||
    d20TestSourceTakenOnRoll({
      state,
      scope: use.scope,
      record: FAILED_D20_TEST_FEATURE_DIE_SPEND_RECORD,
      roll: use.roll,
    })
  )
    return state;
  return battleStateWithD20TestSourceTaken({
    state: use.roll.useSpent
      ? battleStateWithFeatureDieUseSpent(
          state,
          use.roll.rollerId,
          use.resourcePoolRef,
        )
      : state,
    scope: use.scope,
    record: FAILED_D20_TEST_FEATURE_DIE_SPEND_RECORD,
    taken: use.roll,
  });
}

/** The state with one use of the roller's resource spent. */
function battleStateWithFeatureDieUseSpent(
  state: BattleState,
  rollerId: BattleD20TestRollKey["rollerId"],
  resourcePoolRef: BattleResourcePoolExecutionRef,
): BattleState {
  const actor = state.combatants.get(rollerId);
  /* v8 ignore next -- @preserve -- A feature die the roller could pay for belongs to a character. */
  if (actor?.origin.kind !== "character") return state;
  return {
    ...state,
    combatants: new Map(state.combatants).set(rollerId, {
      ...actor,
      origin: {
        ...actor.origin,
        resources: actor.origin.resources.map((resource) =>
          resource.resourcePoolRef === resourcePoolRef &&
          resourceHasUsesRemaining(resource)
            ? spendCharacterResourceUse(resource)
            : resource,
        ),
      },
    }),
  };
}
