// UNIT-IDENTITY-EVIDENCE: deterministic-admission-projection SPELLS-L3-GASEOUS-FORM gaseous_form
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test spell.invocation-mist-cloud-form
// KERNEL-COVERAGE: parity-witness BATTLE.SPELL.MIST_CLOUD_FORM
//
// RAW: .references/srd-5.2.1/spells.md, "Gaseous Form".
import { hasCondition } from "@dnd/shared-algebras/conditions-algebra";
import type { Ability, DamageType } from "@dnd/shared/types";
import { Result } from "effect";
import { describe, expect, test } from "vitest";

import type { BattleSpellSpeedModifierEffect } from "./active-effect/types.ts";
import { battleActSpellPresentation } from "./battle-act-composition.ts";
import { combatantConditions } from "./battle-reducer/combatant-conditions.ts";
import {
  applyBattleHitPointDamage,
  breakBattleConcentration,
  concentrationSavingThrowHole,
} from "./battle-reducer/damage-apply.ts";
import { damageTakenByTarget } from "./battle-reducer/damage-helpers.ts";
import {
  battleMovementBudgetForActor,
  effectiveMovementSpeed,
} from "./battle-reducer/movement-speed.ts";
import { MIST_CLOUD_MOVEMENT_PATH_MESSAGE } from "./battle-reducer/movement-path.ts";
import { representedMovementSpeedKinds } from "./battle-reducer/movement-speed-facts.ts";
import {
  AGAINST_NONMAGICAL_EFFECT,
  savingThrowContributions,
  savingThrowRollModeFromContributions,
} from "./battle-reducer/saving-throw-modifier-collector.ts";
import {
  combatantIsShapeShifted,
  revertShapeShiftedCombatantToTrueForm,
} from "./battle-reducer/shape-shifting.ts";
import { spellCastInterruptionReactionCapableReactors } from "./battle-reducer/spell-cast-interruption-reaction-discovery.ts";
import { addMovablePersistentAreaShapeShiftSuppression } from "./battle-reducer/spells-active-effects.ts";
import { ATTACK_TARGET_HOLE_ID } from "./battle-reducer/battle-runtime-protocol.ts";
import { withGrapple } from "./freedom-of-movement.test-support.ts";
import { SpellCombiningKeySchema } from "./procedure-execution/spell-combining-key.ts";
import { conditionApplicationPreventedByConditionImmunity } from "./battle-reducer/spell-condition-effects-helpers.ts";
import { tickBattleStateDurationEffects } from "./battle-reducer/turn-boundary-lifecycle.ts";
import type { BattleRuntimeSession } from "./battle-runtime-context.ts";
import {
  attackExecutionSelectionForSubjectForTest,
  battleId,
  battleProcedureExecutionRefForTest,
  battleStateWithAllocatedEffectForTest,
  characterAttackSubjectForTest,
  elapsedTimeTicks,
  movementFeet,
  movementFill,
  readyDeclarationFillForTest,
  requireResolved,
  startBattleSessionRight,
  testMovementPath,
  wizardSpellcasting,
} from "./battle-runtime.test-support.ts";
import {
  castGaseousForm,
  GASEOUS_FORM_EFFECTS,
  gaseousAllyId as allyId,
  gaseousBattle,
  gaseousFormCast,
  gaseousFormUnitId,
  sessionWithState,
  withFreshTurn,
  withMistCloudForm,
} from "./gaseous-form.test-support.ts";
import { battleTablePositionId } from "./identity.ts";
import {
  discoverBattleActCandidates,
  discoverBattleActs,
  endTurn,
  resolveBattleInterrupt,
  resolveBattleSubject,
  restoreBattleRuntimeContinuation,
  retainBattleRuntimeContinuation,
  type BattleFill,
  type BattleMovementPathActivity,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";
import { monster } from "./stat-block-attack-rider.test-support.ts";
import {
  heatMetalUnitId,
  moonbeamUnitId,
  spellCasterId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  damageRollFillWithGroups,
  interruptDecisionFill,
  requireCombatant,
  requireHole,
  requireResultHole,
  zeroAbilityWeaponAttack,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import {
  knownWillingSpellTargetFill,
  moonbeamAreaFill,
  savingThrowOutcomeFill,
  spellAct,
  spellManufacturedMetalObjectTargetFill,
  spellObjectContactTargetsFill,
  spellTargetFill,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import { combatantId } from "./unit-profile-admission.test-support.ts";

const endForm = (actorId: CombatantId) =>
  ({
    tag: "action",
    actorId,
    action: "endMistCloudForm",
  }) as const satisfies BattleSubject;

function effectKinds(state: BattleState, id: CombatantId) {
  return requireCombatant(state, id).activeEffects.map(({ kind }) => kind);
}

function speeds(state: BattleState, id: CombatantId) {
  const creature = requireCombatant(state, id);
  return representedMovementSpeedKinds(state, creature).map((kind) => [
    kind,
    Number(effectiveMovementSpeed(state, creature, kind)),
  ]);
}

function saveRollMode(state: BattleState, id: CombatantId, ability: Ability) {
  return savingThrowRollModeFromContributions(
    savingThrowContributions(state, requireCombatant(state, id), {
      ability,
      against: AGAINST_NONMAGICAL_EFFECT,
    }),
  );
}

function damageTaken(state: BattleState, id: CombatantId, type: DamageType) {
  return damageTakenByTarget(
    state,
    requireCombatant(state, id),
    new Map([[type, 11]]),
  ).damageAmount;
}

function damaged(state: BattleState, id: CombatantId, damageAmount: number) {
  return applyBattleHitPointDamage({
    state,
    target: requireCombatant(state, id),
    damageAmount,
    damageTypes: ["fire"],
    deathFailuresAtZeroHp: 1,
    saveGatedConditionDamageRepeatSave: { kind: "noRepeatSave" },
  });
}

function endsForm(state: BattleState, actorId: CombatantId): BattleState {
  return requireResolved(
    resolveBattleSubject({ state, subject: endForm(actorId), fills: [] }),
  ).state;
}

function fallsPending(state: BattleState) {
  return state.interruptStack.flatMap((frame) =>
    frame.kind === "grantedFlightEndFallCleanup" ? [frame.targetId] : [],
  );
}

/** The creature's Speed changed by another spell. */
function withSpeedRatio(
  state: BattleState,
  ownerId: CombatantId,
  numerator: 1 | 2,
  denominator: 1 | 2,
) {
  const effect: Omit<BattleSpellSpeedModifierEffect<"ratio">, "effectRef"> = {
    kind: "speedModifier",
    sourceProcedureRef: battleProcedureExecutionRefForTest("speed-change"),
    sourceCombatantId: spellCasterId,
    overlap: {
      kind: "sameSpell",
      spellCombiningKey: SpellCombiningKeySchema.make("speed-change"),
    },
    change: { kind: "ratio", numerator, denominator },
    expiresAt: { kind: "duration", durationTicks: elapsedTimeTicks(10) },
  };
  return battleStateWithAllocatedEffectForTest({ state, ownerId, effect });
}

type Flight = Partial<
  Omit<Parameters<typeof movementFill>[1], "distanceFeet" | "path">
> & {
  readonly distanceFeet?: number;
  readonly path?: ReturnType<typeof testMovementPath>;
};

function fly(
  state: BattleState,
  actorId: CombatantId,
  { distanceFeet = 10, path, speedKind = "fly", ...movement }: Flight = {},
) {
  const subject = {
    tag: "runtimeCommand",
    actorId,
    command: "move",
  } as const satisfies BattleSubject;
  const hole = requireResultHole(
    resolveBattleSubject({ state, subject, fills: [] }),
    "movement",
  );
  return resolveBattleSubject({
    state,
    subject,
    fills: [
      movementFill(hole, {
        ...(path === undefined ? { distanceFeet } : { path }),
        speedKind,
        provokedOpportunityAttacks: [],
        ...movement,
      }),
    ],
  });
}

function standardAction(state: BattleState, action: "dash" | "dodge") {
  return requireResolved(
    resolveBattleSubject({
      state,
      subject: requireAct(state, action),
      fills: [],
    }),
  ).state;
}

function subjectName(subject: BattleSubject): string {
  return subject.tag === "action"
    ? subject.action
    : subject.tag === "runtimeCommand"
      ? subject.command
      : subject.tag;
}

function subjectNames(state: BattleState): readonly string[] {
  return discoverBattleActCandidates(state).map(({ subject }) =>
    subjectName(subject),
  );
}

/** The responses that the Ready action offers. */
function readyResponseNames(state: BattleState): readonly string[] {
  const ready = discoverBattleActCandidates(state).find(
    ({ subject }) => subjectName(subject) === "ready",
  );
  return requireHole(
    ready?.initialHoles ?? [],
    "readyDeclaration",
  ).responseChoices.map((response) =>
    response.kind === "action" ? subjectName(response.subject) : response.kind,
  );
}

function requireAct(state: BattleState, name: string): BattleSubject {
  const act = discoverBattleActCandidates(state).find(
    ({ subject }) => "action" in subject && subject.action === name,
  );
  if (act === undefined) throw new Error(`Expected the ${name} act.`);
  return act.subject;
}

/** The caster in the form of mist, on its next turn. */
function mistyCaster(): BattleRuntimeSession {
  return withFreshTurn(castGaseousForm(gaseousBattle(), [spellCasterId]));
}

describe("casting Gaseous Form", () => {
  test("turns one willing creature to mist with a Magic action and Concentration", () => {
    const session = gaseousBattle();
    const act = spellAct({ session, spellId: gaseousFormUnitId, slotLevel: 3 });
    expect(battleActSpellPresentation(act)?.invocation).toMatchObject({
      procedure: "mistCloudForm",
    });
    expect(requireHole(act.initialHoles, "targetChoice")).toMatchObject({
      choices: [spellCasterId, spellTargetId, allyId],
      spellTargetSpatialFactRequest: {
        rangeFeet: 5,
        requiresKnownWillingTarget: true,
      },
    });

    const { state } = castGaseousForm(session);
    expect(effectKinds(state, spellTargetId)).toEqual(GASEOUS_FORM_EFFECTS);
    expect(effectKinds(state, spellCasterId)).toEqual([]);
    expect(requireCombatant(state, spellTargetId).activeEffects[0]).toEqual(
      expect.objectContaining({
        sourceCombatantId: spellCasterId,
        expiresAt: {
          kind: "concentration",
          combatantId: spellCasterId,
          durationTicks: 600,
        },
      }),
    );
    expect(requireCombatant(state, spellCasterId).concentration).not.toBeNull();
    expect(state.currentTurnResources.actionResources).toEqual([]);
  });

  test("needs the table to know that the target is willing", () => {
    const session = gaseousBattle();
    const act = spellAct({ session, spellId: gaseousFormUnitId, slotLevel: 3 });
    expect(
      resolveBattleSubject({
        state: session.state,
        subject: act.subject,
        fills: [
          spellTargetFill(
            requireHole(act.initialHoles, "targetChoice"),
            gaseousFormUnitId,
            spellCasterId,
            spellTargetId,
          ),
        ],
      }),
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
  });

  test("takes one more creature for each Spell Slot level above 3", () => {
    const everyone = [spellCasterId, spellTargetId, allyId] as const;
    const four = gaseousFormCast(gaseousBattle(), everyone, 4);
    expect(requireHole(four.initialHoles, "spellTargetList")).toMatchObject({
      minTargets: 1,
      maxTargets: 2,
    });
    expect(four.result.tag).toBe("invalid");
    const { state } = castGaseousForm(gaseousBattle(), everyone, 5);
    for (const id of everyone)
      expect(effectKinds(state, id)).toEqual(GASEOUS_FORM_EFFECTS);
  });

  test("a stat block casts it with its own spellcasting", () => {
    const djinniId = combatantId("djinni");
    const session = startBattleSessionRight({
      battleId: battleId("gaseous-form-djinni"),
      combatants: [
        monster("djinni", djinniId, 20),
        monster("goblin_warrior", spellTargetId, 1),
      ],
    });
    const act = discoverBattleActs(session).find(
      (candidate) =>
        battleActSpellPresentation(candidate)?.invocation.spellId ===
        gaseousFormUnitId,
    );
    if (act === undefined) throw new Error("Expected the Djinni's spell.");
    const target = requireHole(act.initialHoles, "targetChoice");
    const { state } = requireResolved(
      resolveBattleSubject({
        state: session.state,
        subject: act.subject,
        fills: [
          knownWillingSpellTargetFill(
            target,
            gaseousFormUnitId,
            djinniId,
            djinniId,
          ),
        ],
      }),
    );
    expect(effectKinds(state, djinniId)).toEqual(GASEOUS_FORM_EFFECTS);
    expect(speeds(state, djinniId)).toEqual([["fly", 10]]);
  });

  test("the form survives saving and restoring the battle", () => {
    const session = castGaseousForm(gaseousBattle());
    const saved = Result.getOrThrow(
      retainBattleRuntimeContinuation(session, null),
    );
    const restored = Result.getOrThrow(restoreBattleRuntimeContinuation(saved));
    expect(
      requireCombatant(restored.session.state, spellTargetId).activeEffects,
    ).toEqual(requireCombatant(session.state, spellTargetId).activeEffects);
  });
});

describe("what the misty form gives", () => {
  const { state } = castGaseousForm(gaseousBattle());

  test("Resistance to Bludgeoning, Piercing, and Slashing damage", () => {
    for (const type of ["bludgeoning", "piercing", "slashing"] as const) {
      expect(damageTaken(state, spellTargetId, type)).toBe(5);
      expect(damageTaken(state, allyId, type)).toBe(11);
    }
    expect(damageTaken(state, spellTargetId, "fire")).toBe(11);
  });

  test("Advantage on Strength, Dexterity, and Constitution saving throws", () => {
    for (const ability of ["str", "dex", "con"] as const)
      expect(saveRollMode(state, spellTargetId, ability)).toBe("advantage");
    for (const ability of ["int", "wis", "cha"] as const)
      expect(saveRollMode(state, spellTargetId, ability)).toBeUndefined();
  });

  test("Immunity to the Prone condition", () => {
    const prevented = (id: CombatantId) =>
      conditionApplicationPreventedByConditionImmunity(
        state,
        requireCombatant(state, id),
        "prone",
      );
    expect(prevented(spellTargetId)).toBe(true);
    expect(prevented(allyId)).toBe(false);
  });

  test("ends an earlier Prone condition while it lasts", () => {
    const prone = gaseousBattle({ targetConditions: ["prone"] });
    const isProne = (battle: BattleState) =>
      hasCondition(
        combatantConditions(battle, requireCombatant(battle, spellTargetId)),
        "prone",
      );
    expect(isProne(prone.state)).toBe(true);
    expect(isProne(castGaseousForm(prone).state)).toBe(false);
  });
});

describe("a misty caster's Concentration", () => {
  test("is saved with Advantage, since the save is a Constitution one", () => {
    const saveRollModeAfterHit = ({ state }: BattleRuntimeSession) =>
      concentrationSavingThrowHole(
        state,
        requireCombatant(state, spellCasterId),
        5,
      )?.rollMode;
    expect(saveRollModeAfterHit(mistyCaster())).toBe("advantage");
    expect(
      saveRollModeAfterHit(castGaseousForm(gaseousBattle())),
    ).toBeUndefined();
  });
});

describe("how a misty creature moves", () => {
  test("only by its Fly Speed of 10 feet", () => {
    const { state } = mistyCaster();
    expect(speeds(state, spellCasterId)).toEqual([["fly", 10]]);
    expect(fly(state, spellCasterId).tag).toBe("resolved");
    expect(fly(state, spellCasterId, { distanceFeet: 15 }).tag).toBe("invalid");
    expect(fly(state, spellCasterId, { speedKind: "walk" }).tag).toBe(
      "invalid",
    );
  });

  test("not by climbing, swimming or crawling with it", () => {
    const { state } = mistyCaster();
    const moves = (activity: BattleMovementPathActivity) =>
      fly(state, spellCasterId, {
        path: testMovementPath({ distanceFeet: 5, activity }),
      });
    expect(moves("ordinary").tag).toBe("resolved");
    for (const activity of ["climbing", "swimming", "crawling"] as const)
      expect(moves(activity)).toMatchObject({
        tag: "invalid",
        message: MIST_CLOUD_MOVEMENT_PATH_MESSAGE,
      });
  });

  test("what changes its Speed changes its Fly Speed", () => {
    const { state } = mistyCaster();
    const changed = (numerator: 1 | 2, denominator: 1 | 2) =>
      speeds(
        withSpeedRatio(state, spellCasterId, numerator, denominator),
        spellCasterId,
      );
    expect(changed(2, 1)).toEqual([["fly", 20]]);
    expect(changed(1, 2)).toEqual([["fly", 5]]);
    expect(
      speeds(withGrapple(state, allyId, spellCasterId), spellCasterId),
    ).toEqual([["fly", 0]]);
  });

  test("Dash gives as many more feet", () => {
    const state = standardAction(mistyCaster().state, "dash");
    expect(
      Number(
        battleMovementBudgetForActor(state, spellCasterId, "fly").remainingFeet,
      ),
    ).toBe(20);
  });

  test("Dodge works, since its Speed isn't 0", () => {
    const state = standardAction(mistyCaster().state, "dodge");
    expect(saveRollMode(state, spellCasterId, "dex")).toBe("advantage");
  });

  test("into and through other creatures' spaces", () => {
    const positionId = battleTablePositionId("target-space");
    const creatureSpaceTraversal = {
      kind: "occupiedCreatureSpaceTraversal",
      occupiedSpaces: [{ occupantId: spellTargetId, positionId }],
      destination: {
        kind: "occupiedCreatureSpace",
        occupantId: spellTargetId,
        positionId,
      },
    } as const;
    expect(
      fly(mistyCaster().state, spellCasterId, { creatureSpaceTraversal }).tag,
    ).toBe("resolved");
    expect(
      fly(gaseousBattle().state, spellCasterId, {
        creatureSpaceTraversal,
        speedKind: "walk",
      }).tag,
    ).toBe("invalid");
  });
});

describe("what a misty creature can't do", () => {
  const battle = () =>
    gaseousBattle({
      cantrips: [spellRecord("light")],
      preparedSpells: [spellRecord("shield")],
      attack: zeroAbilityWeaponAttack("weapon_longsword"),
    });
  const misty = () =>
    withFreshTurn(castGaseousForm(battle(), [spellCasterId])).state;

  test("is offered no attacks, spells or uses of objects", () => {
    const forbidden = [
      "attack",
      "grapple",
      "shove",
      "actionSpell",
      "interactWithObject",
    ];
    const before = subjectNames(battle().state);
    const names = subjectNames(misty());
    for (const name of forbidden) {
      expect(before).toContain(name);
      expect(names).not.toContain(name);
    }
  });

  test("is offered none of them to Ready either", () => {
    const before = readyResponseNames(battle().state);
    for (const name of ["attack", "grapple", "shove", "interactWithObject"])
      expect(before).toContain(name);

    expect(readyResponseNames(misty())).toEqual([
      "movement",
      "dash",
      "disengage",
      "dodge",
      "helpAttack",
      "endMistCloudForm",
    ]);
  });

  test("doesn't drop what Heat Metal heats, and pays for it", () => {
    const session = gaseousBattle({
      spellSlots: [{ spellLevel: 2, count: 1 }],
      preparedSpells: [spellRecord(heatMetalUnitId)],
    });
    const heats = (state: BattleState) =>
      heatMetalOnHeldObject(sessionWithState(session, state));
    expect(
      requireResultHole(heats(session.state), "objectDropResolution"),
    ).toBeDefined();
    const { state } = requireResolved(
      heats(withMistCloudForm(session.state, spellTargetId)),
    );
    expect(effectKinds(state, spellTargetId)).toContain(
      "selfAttackRollAndAbilityCheckRollMode",
    );
  });

  test("still has its other actions", () => {
    const names = subjectNames(misty());
    for (const name of ["dash", "disengage", "dodge", "helpAttack", "move"])
      expect(names).toContain(name);
    // It can't fall Prone.
    expect(names).not.toContain("standFromProne");
  });

  test("an attack or a spell chosen before the change is refused", () => {
    const state = misty();
    for (const name of ["attack", "grapple"]) {
      expect(
        resolveBattleSubject({
          state,
          subject: requireAct(battle().state, name),
          fills: [],
        }),
      ).toMatchObject({
        tag: "invalid",
        reason: "staleSubject",
        message: "A creature in the form of a misty cloud can't attack.",
      });
    }
    expect(
      resolveBattleSubject({
        state,
        subject: spellAct({
          session: battle(),
          spellId: gaseousFormUnitId,
          slotLevel: 3,
        }).subject,
        fills: [],
      }),
    ).toMatchObject({
      tag: "invalid",
      reason: "staleSubject",
      message: "A creature in the form of a misty cloud can't cast spells.",
    });
  });

  test("doesn't limit the creatures around it", () => {
    const { state } = castGaseousForm(battle());
    const names = subjectNames({
      ...state,
      currentTurnResources: battle().state.currentTurnResources,
    });
    for (const name of ["attack", "actionSpell"]) expect(names).toContain(name);
    expect(names).not.toContain("endMistCloudForm");
  });

  test("takes no Opportunity Attack", () => {
    const { state } = gaseousBattle({
      targetAttack: zeroAbilityWeaponAttack("weapon_longsword"),
    });
    const threat = {
      reactorId: spellTargetId,
      distanceFeet: movementFeet(5),
      ...attackExecutionSelectionForSubjectForTest(
        characterAttackSubjectForTest(state, spellTargetId, "Longsword"),
      ),
    };
    const walkAway = (battle: BattleState) =>
      fly(battle, spellCasterId, {
        speedKind: "walk",
        provokedOpportunityAttacks: [threat],
      });
    expect(walkAway(state).tag).toBe("needsHoles");
    expect(walkAway(withMistCloudForm(state, spellTargetId)).tag).toBe(
      "resolved",
    );
  });

  test("casts no Counterspell", () => {
    const { state } = gaseousBattle({
      targetSpellcasting: wizardSpellcasting({
        preparedSpells: [spellRecord("counterspell")],
        spellSlots: [{ spellLevel: 3, count: 1 }],
      }),
    });
    const reactors = (battle: BattleState) =>
      spellCastInterruptionReactionCapableReactors(battle);
    expect(reactors(state)).toHaveLength(1);
    expect(reactors(withMistCloudForm(state, spellTargetId))).toEqual([]);
  });
});

describe("how the misty form ends", () => {
  test("by the target's own Magic action", () => {
    const { state } = castGaseousForm(gaseousBattle());
    const turn = requireResolved(
      endTurn({ state, actorId: spellCasterId }),
    ).state;
    expect(subjectNames(turn)).toContain("endMistCloudForm");
    const ended = endsForm(turn, spellTargetId);
    expect(effectKinds(ended, spellTargetId)).toEqual([]);
    expect(ended.currentTurnResources.actionResources).toEqual([]);
    expect(requireCombatant(ended, spellCasterId).concentration).toBeNull();
    expect(fallsPending(ended)).toEqual([spellTargetId]);
    expect(speeds(ended, spellTargetId)).toEqual([["walk", 30]]);
  });

  test("needs an action, a form and no fills", () => {
    const { state } = mistyCaster();
    const subject = endForm(spellCasterId);
    const spent = standardAction(state, "dash");
    expect(subjectNames(spent)).not.toContain("endMistCloudForm");
    expect(resolveBattleSubject({ state: spent, subject, fills: [] }).tag).toBe(
      "invalid",
    );
    expect(
      resolveBattleSubject({
        state: gaseousBattle().state,
        subject,
        fills: [],
      }).tag,
    ).toBe("invalid");
    expect(
      resolveBattleSubject({
        state,
        subject,
        fills: [
          {
            kind: "targetChoice",
            holeId: ATTACK_TARGET_HOLE_ID,
            value: allyId,
          },
        ],
      }).tag,
    ).toBe("invalid");
  });

  test("by the Magic action it readied", () => {
    const { state } = mistyCaster();
    const ready = discoverBattleActCandidates(state).find(
      ({ subject }) => subjectName(subject) === "ready",
    );
    if (ready === undefined) throw new Error("Expected the Ready act.");
    const declaration = requireHole(ready.initialHoles, "readyDeclaration");
    const response = declaration.responseChoices.find(
      (choice) =>
        choice.kind === "action" &&
        subjectName(choice.subject) === "endMistCloudForm",
    );
    if (response === undefined) throw new Error("Expected End Misty Form.");
    const readied = requireResolved(
      resolveBattleSubject({
        state,
        subject: ready.subject,
        fills: [
          readyDeclarationFillForTest(
            declaration,
            "a foe comes near",
            response,
          ),
        ],
      }),
    ).state;
    expect(effectKinds(readied, spellCasterId)).toEqual(GASEOUS_FORM_EFFECTS);
    const nextTurn = requireResolved(
      endTurn({ state: readied, actorId: spellCasterId }),
    ).state;
    const reported = resolveBattleSubject({
      state: nextTurn,
      subject: {
        tag: "runtimeCommand",
        actorId: spellTargetId,
        command: "reportReadyTrigger",
        readiedActorId: spellCasterId,
      },
      fills: [],
    });
    const decision = requireResultHole(reported, "interruptDecision");
    if (reported.tag !== "needsHoles") throw new Error("Expected a decision.");
    const released = requireResolved(
      resolveBattleInterrupt({
        state: reported.state,
        fill: interruptDecisionFill(decision, {
          kind: "resolve",
          responderId: spellCasterId,
          choice: { kind: "releaseReadiedAction", fills: [] },
        }),
      }),
    ).state;
    expect(effectKinds(released, spellCasterId)).toEqual([]);
    expect(fallsPending(released)).toEqual([spellCasterId]);
  });

  test("on one target alone while the spell goes on for the others", () => {
    const both = withFreshTurn(
      castGaseousForm(gaseousBattle(), [spellCasterId, allyId], 4),
    );
    const ended = endsForm(both.state, spellCasterId);
    expect(effectKinds(ended, spellCasterId)).toEqual([]);
    expect(effectKinds(ended, allyId)).toEqual(GASEOUS_FORM_EFFECTS);
    expect(requireCombatant(ended, spellCasterId).concentration).not.toBeNull();
  });

  test("when the target drops to 0 Hit Points", () => {
    const { state } = castGaseousForm(gaseousBattle({ targetHp: 10 }));
    const hurt = damaged(state, spellTargetId, 9);
    expect(effectKinds(hurt, spellTargetId)).toEqual(GASEOUS_FORM_EFFECTS);
    const down = damaged(hurt, spellTargetId, 1);
    expect(effectKinds(down, spellTargetId)).not.toContain("mistCloudForm");
    expect(effectKinds(down, spellTargetId)).not.toContain("specialSpeedGrant");
    expect(fallsPending(down)).toEqual([spellTargetId]);
    expect(requireCombatant(down, spellCasterId).concentration).toBeNull();
  });

  test("with the caster's Concentration", () => {
    const { state } = castGaseousForm(gaseousBattle());
    const ended = breakBattleConcentration(state, spellCasterId);
    expect(effectKinds(ended, spellTargetId)).toEqual([]);
    expect(fallsPending(ended)).toEqual([spellTargetId]);
  });

  test("after an hour", () => {
    let { state } = castGaseousForm(gaseousBattle());
    for (let tick = 1; tick < 600; tick += 1)
      state = tickBattleStateDurationEffects(state).value;
    expect(effectKinds(state, spellTargetId)).toEqual(GASEOUS_FORM_EFFECTS);
    state = tickBattleStateDurationEffects(state).value;
    expect(effectKinds(state, spellTargetId)).toEqual([]);
    expect(requireCombatant(state, spellCasterId).concentration).toBeNull();
  });

  test("on the first target when the caster casts it again", () => {
    const first = withFreshTurn(castGaseousForm(gaseousBattle()));
    const { state } = castGaseousForm(first, [allyId]);
    expect(effectKinds(state, spellTargetId)).toEqual([]);
    expect(effectKinds(state, allyId)).toEqual(GASEOUS_FORM_EFFECTS);
  });

  test("a second caster's form outlasts the first one's end", () => {
    const twice = withMistCloudForm(mistyCaster().state, spellCasterId);
    const once = endsForm(twice, spellCasterId);
    expect(effectKinds(once, spellCasterId)).toEqual(GASEOUS_FORM_EFFECTS);
    expect(fallsPending(once)).toEqual([]);
  });
});

describe("the misty form is a shape-shift", () => {
  test("that an effect returning a creature to its true form ends", () => {
    const { state } = castGaseousForm(gaseousBattle());
    expect(
      combatantIsShapeShifted(state, requireCombatant(state, spellTargetId)),
    ).toBe(true);
    const reverted = revertShapeShiftedCombatantToTrueForm({
      state,
      combatantId: spellTargetId,
    });
    expect(reverted.tag).toBe("reverted");
    if (reverted.tag !== "reverted") return;
    expect(effectKinds(reverted.state, spellTargetId)).toEqual([]);
    expect(fallsPending(reverted.state)).toEqual([spellTargetId]);
  });

  test("that Moonbeam keeps a creature from taking", () => {
    const moonlit = moonbeamOnAlly();
    expect(gaseousFormCast(moonlit, [allyId]).result).toMatchObject({
      tag: "invalid",
      reason: "invalidFill",
      message: "A creature that can't shape-shift can't take a misty form.",
    });
    expect(gaseousFormCast(moonlit, [spellTargetId]).result.tag).toBe(
      "resolved",
    );
  });
});

/** The caster's turn, with the ally unable to shape-shift in a Moonbeam. */
function moonbeamOnAlly(): BattleRuntimeSession {
  const start = gaseousBattle({
    targetSpellcasting: wizardSpellcasting({
      preparedSpells: [spellRecord(moonbeamUnitId)],
      spellSlots: [{ spellLevel: 2, count: 1 }],
    }),
  });
  const beamTurn = requireResolved(
    endTurn({ state: start.state, actorId: spellCasterId }),
  ).state;
  const act = spellAct({
    session: sessionWithState(start, beamTurn),
    spellId: moonbeamUnitId,
    slotLevel: 2,
  });
  const { state: lit } = requireResolved(
    resolveBattleSubject({
      state: beamTurn,
      subject: act.subject,
      fills: [
        moonbeamAreaFill(requireHole(act.initialHoles, "spellAreaChoice")),
      ],
    }),
  );
  const beam = requireCombatant(lit, spellTargetId).activeEffects.find(
    (effect) =>
      effect.kind === "persistentAreaSaveDamage" &&
      effect.lifecycle === "directedReposition",
  );
  if (
    beam?.kind !== "persistentAreaSaveDamage" ||
    beam.lifecycle !== "directedReposition"
  )
    throw new Error("Expected Moonbeam's area.");
  const allyTurn = requireResolved(
    endTurn({
      state: addMovablePersistentAreaShapeShiftSuppression(lit, allyId, beam),
      actorId: spellTargetId,
    }),
  ).state;
  return sessionWithState(
    start,
    requireResolved(endTurn({ state: allyTurn, actorId: allyId })).state,
  );
}

/** Heat Metal on what the target holds, until its failed save is recorded. */
function heatMetalOnHeldObject(session: BattleRuntimeSession) {
  const { subject, initialHoles } = spellAct({
    session,
    spellId: heatMetalUnitId,
    slotLevel: 2,
  });
  const resolve = (fills: readonly BattleFill[]) =>
    resolveBattleSubject({ state: session.state, subject, fills });
  const object = spellManufacturedMetalObjectTargetFill({
    hole: requireHole(initialHoles, "objectTargetChoice"),
    spellId: heatMetalUnitId,
    casterId: spellCasterId,
  });
  const contact = spellObjectContactTargetsFill({
    hole: requireResultHole(resolve([object]), "objectContactTargets"),
    targetIds: [spellTargetId],
    holdingOrWearing: new Map([[spellTargetId, "holding"]]),
  });
  const damage = damageRollFillWithGroups(
    requireResultHole(resolve([object, contact]), "rolledDice"),
    [[1, 1]],
  );
  const failedSave = savingThrowOutcomeFill(
    requireResultHole(resolve([object, contact, damage]), "savingThrowOutcome"),
    [{ targetId: spellTargetId, succeeded: false, withoutRoll: true }],
  );
  return resolve([object, contact, damage, failedSave]);
}
