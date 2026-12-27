import {
  BATTLE_WITHOUT_AURAS,
  combatantConditions,
} from "./battle-reducer/combatant-conditions.ts";
import { battleResolutionHolesForTest } from "./battle-runtime.test-support.ts";
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test unit-feature.reaction-roll-or-damage-reduction
import { describe, expect, test } from "vitest";
import { classLevel } from "@dnd/shared/types";
import { Result, Schema } from "effect";

import {
  battleFrontierInterruptDecisionForState,
  BattleCheckpointFrontierEnvelopeSchema,
  battleCheckpointFrontierEnvelope,
  type BattleState,
  type CombatantId,
  openCreatureFallsInterruptWindow,
  resolveBattleSubject,
} from "./index.ts";
import { rawFallDamageFill } from "./fall-damage.test-support.ts";
import {
  characterBattleFeatureInitForTest,
  battleId,
  characterSeed,
  combatantId,
  damageAmount,
  findHole,
  hasCondition,
  interruptDecisionFill,
  reactionModifierChoice,
  reactionModifierUnitRefWithProfile,
  resolveBattleInterrupt,
  startBattleRight,
  unitLibrary,
} from "./battle-runtime.test-support.ts";
import { REACTION_ROLL_OR_DAMAGE_REDUCTION_SUPPORT_PROFILE } from "./unit-feature-support.ts";

const monkId = combatantId("slow-fall-monk");
const slowFallUnitId = "monk_slow_fall";

describe("Slow Fall Reaction", () => {
  test("offers selected Monk a fall-damage reduction Reaction when that creature falls", () => {
    const state = battleWithSlowFallMonk({ level: 4 });
    const awaitingReaction = openSlowFallWindow(state);

    expect(awaitingReaction).toMatchObject({
      tag: "needsHoles",
    });
    if (awaitingReaction.tag !== "needsHoles") {
      throw new Error("Expected Slow Fall falling-trigger Reaction window.");
    }

    const choice = reactionModifierChoice(
      battleFrontierInterruptDecisionForState(awaitingReaction.state)!.choices,
      slowFallUnitId,
      "fallDamageReduction",
    );

    expect(choice).toMatchObject({
      kind: "reactionModifier",
      responderId: monkId,
      modifier: {
        kind: "fallDamageReduction",
        reduction: { kind: "flat", amount: damageAmount(20) },
      },
      initialHoles: [],
    });
    const encoded = Schema.encodeSync(BattleCheckpointFrontierEnvelopeSchema)(
      battleCheckpointFrontierEnvelope(awaitingReaction.state),
    );
    expect(
      Result.isSuccess(
        Schema.decodeUnknownResult(BattleCheckpointFrontierEnvelopeSchema)(
          encoded,
        ),
      ),
    ).toBe(true);
    if (encoded.frontier.kind !== "interruptDecision") {
      throw new Error("Expected the encoded Slow Fall Reaction frontier.");
    }
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(BattleCheckpointFrontierEnvelopeSchema)({
          ...encoded,
          frontier: {
            ...encoded.frontier,
            trigger: "attackHit",
            decisionHole: {
              ...encoded.frontier.decisionHole,
              trigger: "attackHit",
            },
          },
        }),
      ),
    ).toBe(true);
  });

  test("declining Slow Fall takes the whole damage of the fall", () => {
    const state = battleWithSlowFallMonk({ level: 4 });
    const awaitingReaction = openSlowFallWindow(state);
    if (awaitingReaction.tag !== "needsHoles") {
      throw new Error("Expected Slow Fall falling-trigger Reaction window.");
    }

    const declined = resolveBattleInterrupt({
      state: awaitingReaction.state,
      fill: interruptDecisionFill(
        findHole(
          battleResolutionHolesForTest(awaitingReaction),
          "interruptDecision",
        ),
        { kind: "decline", responderId: monkId },
      ),
    });

    if (declined.tag !== "resolved") {
      throw new Error("Expected the declined Slow Fall to resolve.");
    }
    const landing = landMonk(declined.state, 7);
    expect(landing.fallLanding?.effectiveFallDamage).toBe(7);
    expect(requireCombatant(landing.state, monkId)).toMatchObject({
      hp: Number(requireCombatant(state, monkId).hp) - 7,
      reactionAvailable: true,
    });
  });

  test("spends the Monk's Reaction and reduces caller-supplied fall damage by five times Monk level", () => {
    const state = battleWithSlowFallMonk({ level: 5 });
    const resolved = resolveSlowFallReaction(state);

    const reactor = requireCombatant(resolved, monkId);
    expect(reactor.reactionAvailable).toBe(false);

    const landing = landMonk(resolved, 28);

    expect(landing.fallLanding).toEqual({
      targetId: monkId,
      effectiveFallDamage: damageAmount(3),
      fallingPronePrevented: false,
    });
    expect(requireCombatant(landing.state, monkId).hp).toBe(
      Number(reactor.hp) - 3,
    );
    expect(
      hasCondition(
        combatantConditions(
          BATTLE_WITHOUT_AURAS,
          requireCombatant(landing.state, monkId),
        ),
        "prone",
      ),
    ).toBe(true);
  });

  test("caps fall damage at zero and prevents Falling Prone only when no fall damage remains", () => {
    const state = battleWithSlowFallMonk({ level: 4 });
    const resolved = resolveSlowFallReaction(state);

    const landing = landMonk(resolved, 18);

    expect(landing.fallLanding).toEqual({
      targetId: monkId,
      effectiveFallDamage: damageAmount(0),
      fallingPronePrevented: true,
    });
    expect(requireCombatant(landing.state, monkId).hp).toBe(
      requireCombatant(state, monkId).hp,
    );
    expect(
      hasCondition(
        combatantConditions(
          BATTLE_WITHOUT_AURAS,
          requireCombatant(landing.state, monkId),
        ),
        "prone",
      ),
    ).toBe(false);
  });

  test("does not offer Slow Fall after the Monk's Reaction has already been spent", () => {
    const base = battleWithSlowFallMonk({ level: 4 });
    const state = {
      ...base,
      combatants: new Map(
        [...base.combatants].map(([combatantIdValue, combatant]) =>
          combatantIdValue === monkId
            ? [combatantIdValue, { ...combatant, reactionAvailable: false }]
            : [combatantIdValue, combatant],
        ),
      ),
    };

    const result = openSlowFallWindow(state);

    expect(result).toMatchObject({
      tag: "resolved",
    });
  });
});

function battleWithSlowFallMonk(input: {
  readonly level: number;
}): BattleState {
  const unit = unitLibrary.requireUnit(slowFallUnitId);
  return startBattleRight({
    battleId: battleId(`battle-slow-fall-level-${input.level}`),
    combatants: [
      characterSeed({
        combatantId: monkId,
        displayName: "Monk",
        initiative: 10,
        classLevels: [{ className: "monk", level: input.level }],
        attack: null,
        unitFeatures: [
          characterBattleFeatureInitForTest(unit, [
            { className: "monk", level: classLevel(input.level) },
          ]),
        ],
        characterUnitRefs: [
          reactionModifierUnitRefWithProfile(
            unit.id,
            REACTION_ROLL_OR_DAMAGE_REDUCTION_SUPPORT_PROFILE,
          ),
        ],
      }),
    ],
  });
}

/** The Monk lands, and the table says what the fall deals. */
function landMonk(state: BattleState, amount: number) {
  const landing = resolveBattleSubject({
    state,
    subject: {
      tag: "runtimeCommand",
      command: "resolveFallDamageLanding",
      actorId: monkId,
      targetId: monkId,
    },
    fills: [rawFallDamageFill(monkId, amount)],
  });
  if (landing.tag !== "resolved") throw new Error("Expected the landing.");
  return landing;
}

function openSlowFallWindow(state: BattleState) {
  return openCreatureFallsInterruptWindow({
    state,
    fallingCreatureId: monkId,
    reactionSpellTargetFacts: [],
  });
}

function resolveSlowFallReaction(state: BattleState): BattleState {
  const awaitingReaction = openSlowFallWindow(state);
  if (awaitingReaction.tag !== "needsHoles") {
    throw new Error("Expected Slow Fall falling-trigger Reaction window.");
  }
  const choice = reactionModifierChoice(
    battleFrontierInterruptDecisionForState(awaitingReaction.state)!.choices,
    slowFallUnitId,
    "fallDamageReduction",
  );
  const resolved = resolveBattleInterrupt({
    state: awaitingReaction.state,
    fill: interruptDecisionFill(
      findHole(
        battleResolutionHolesForTest(awaitingReaction),
        "interruptDecision",
      ),
      {
        kind: "resolve",
        responderId: monkId,
        choice: {
          kind: "reactionRollOrDamageReduction",
          procedureRef: choice.modifier.procedureRef,
          modifierKind: "fallDamageReduction",
          fills: [],
        },
      },
    ),
  });
  if (resolved.tag !== "resolved") {
    throw new Error("Expected Slow Fall Reaction to resolve.");
  }
  return resolved.state;
}

function requireCombatant(state: BattleState, id: CombatantId) {
  const combatant = state.combatants.get(id);
  if (combatant === undefined) {
    throw new Error(`Expected combatant ${id}.`);
  }
  return combatant;
}
