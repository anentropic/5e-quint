// UNIT-IDENTITY-EVIDENCE: deterministic-admission-projection SPELLS-L4-RESILIENT-SPHERE resilient_sphere
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test spell.invocation-enclosing-barrier
// KERNEL-COVERAGE: parity-witness BATTLE.SPELL.ENCLOSING_BARRIER
//
// RAW: .references/srd-5.2.1/spells.md, "Resilient Sphere".
import { hasCondition } from "@dnd/shared-algebras/conditions-algebra";
import { Result } from "effect";
import { describe, expect, test } from "vitest";

import { battleActSpellPresentation } from "./battle-act-composition.ts";
import { combatantConditions } from "./battle-reducer/combatant-conditions.ts";
import {
  applyBattleHitPointDamage,
  breakBattleConcentration,
} from "./battle-reducer/damage-apply.ts";
import { damageTakenReactionRequestsField } from "./battle-reducer/damage-taken-reaction-requests.ts";
import { battleMovementBudgetForActor } from "./battle-reducer/movement-speed.ts";
import { tickBattleStateDurationEffects } from "./battle-reducer/turn-boundary-lifecycle.ts";
import type { BattleRuntimeSession } from "./battle-runtime-context.ts";
import {
  attackExecutionSelectionForSubjectForTest,
  characterAttackSubjectForTest,
  movementFeet,
  movementFill,
  requireResolved,
  supportedBattleUnitRef,
  unitLibrary,
  wizardSpellcasting,
} from "./battle-runtime.test-support.ts";
import { withGrapple } from "./freedom-of-movement.test-support.ts";
import {
  discoverBattleActCandidates,
  endTurn,
  resolveBattleSubject,
  restoreBattleRuntimeContinuation,
  retainBattleRuntimeContinuation,
  snapshotBattle,
  type BattleFill,
  type BattleResolutionResult,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";
import {
  castResilientSphere,
  resilientSphereCast,
  resilientSphereUnitId,
  sessionWithState,
  sphereAllyId as allyId,
  sphereBattle,
  withEnclosingBarrier,
  withFreshTurn,
} from "./resilient-sphere.test-support.ts";
import { monster } from "./stat-block-attack-rider.test-support.ts";
import {
  dispelMagicUnitId,
  hellishRebukeUnitId,
  linkedDefenseResistanceDamageShareUnitId,
  magicMissileUnitId,
  mistyStepUnitId,
  moonbeamUnitId,
  spellCasterId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  requireCombatant,
  requireHole,
  requireResultHole,
  zeroAbilityWeaponAttack,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import {
  bonusSpellAct,
  linkedDefenseResistanceDamageShareSpellTargetFill,
  moonbeamAreaFill,
  spellAct,
  teleportDestinationFill,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import { combatantId } from "./unit-profile-admission.test-support.ts";

const NOTHING_PASSES = "Nothing passes the barrier around a creature.";
const NOTHING_REACHES =
  "Nothing passes the barrier around a creature to target or affect another.";

const roll = (actorId: CombatantId) =>
  ({
    tag: "action",
    actorId,
    action: "rollEnclosingBarrier",
  }) as const satisfies BattleSubject;

function isEnclosed(state: BattleState, id: CombatantId) {
  return requireCombatant(state, id).activeEffects.some(
    ({ kind }) => kind === "enclosingBarrier",
  );
}

function subjectNames(state: BattleState): readonly string[] {
  return discoverBattleActCandidates(state).map(({ subject }) =>
    subject.tag === "action"
      ? subject.action
      : subject.tag === "runtimeCommand"
        ? subject.command
        : subject.tag,
  );
}

function turnOfTarget(session: BattleRuntimeSession): BattleState {
  return requireResolved(
    endTurn({ state: session.state, actorId: spellCasterId }),
  ).state;
}

/** Longsword attacks for the caster and the target. */
const armed = {
  attack: zeroAbilityWeaponAttack("weapon_longsword"),
  targetAttack: zeroAbilityWeaponAttack("weapon_longsword"),
};

describe("casting Resilient Sphere", () => {
  test("encloses a creature that fails a Dexterity save, for 1 minute", () => {
    const session = sphereBattle();
    const act = spellAct({
      session,
      spellId: resilientSphereUnitId,
      slotLevel: 4,
    });
    expect(battleActSpellPresentation(act)?.invocation).toMatchObject({
      procedure: "enclosingBarrier",
    });
    expect(requireHole(act.initialHoles, "targetChoice")).toMatchObject({
      choices: [spellCasterId, spellTargetId, allyId],
      spellTargetSpatialFactRequest: { rangeFeet: 30 },
    });

    const { state } = castResilientSphere(session);
    expect(requireCombatant(state, spellTargetId).activeEffects).toEqual([
      expect.objectContaining({
        kind: "enclosingBarrier",
        sourceCombatantId: spellCasterId,
        sourceSpellLevel: 4,
        expiresAt: {
          kind: "concentration",
          combatantId: spellCasterId,
          durationTicks: 10,
        },
      }),
    ]);
    expect(requireCombatant(state, spellCasterId).concentration).not.toBeNull();
    expect(state.currentTurnResources.actionResources).toEqual([]);
  });

  test("doesn't enclose a creature that succeeds, but takes the action", () => {
    const { state } = requireResolved(
      resilientSphereCast(sphereBattle(), spellTargetId, "succeeded"),
    );
    expect(isEnclosed(state, spellTargetId)).toBe(false);
    expect(requireCombatant(state, spellCasterId).concentration).toBeNull();
    expect(state.currentTurnResources.actionResources).toEqual([]);
  });

  test("asks a willing creature, the caster included, for no save", () => {
    for (const id of [spellTargetId, spellCasterId]) {
      const result = resilientSphereCast(sphereBattle(), id, "willing");
      expect(isEnclosed(requireResolved(result).state, id)).toBe(true);
    }
  });

  test("encloses a Large creature but not a Huge one", () => {
    const ogreId = combatantId("resilient-sphere-ogre");
    const giantId = combatantId("resilient-sphere-stone-giant");
    const act = spellAct({
      session: sphereBattle({
        statBlockTargets: [
          { ...monster("ogre", ogreId, 5), initiative: 5 },
          { ...monster("stone_giant", giantId, 4), initiative: 4 },
        ],
      }),
      spellId: resilientSphereUnitId,
      slotLevel: 4,
    });
    const { choices } = requireHole(act.initialHoles, "targetChoice");
    expect(choices).toContain(ogreId);
    expect(choices).not.toContain(giantId);
  });

  test("an enclosed creature's own sphere takes the place of the first", () => {
    const session = sphereBattle({
      targetSpellcasting: wizardSpellcasting({
        preparedSpells: [spellRecord(resilientSphereUnitId)],
        spellSlots: [{ spellLevel: 4, count: 1 }],
      }),
    });
    const first = turnOfTarget(castResilientSphere(session));
    const { state } = requireResolved(
      resilientSphereCast(
        sessionWithState(session, first),
        spellTargetId,
        "willing",
        spellTargetId,
      ),
    );
    expect(requireCombatant(state, spellTargetId).activeEffects).toEqual([
      expect.objectContaining({ sourceCombatantId: spellTargetId }),
    ]);
    expect(requireCombatant(state, spellCasterId).concentration).toBeNull();
    expect(requireCombatant(state, spellTargetId).concentration).not.toBeNull();
  });

  test("the barrier survives saving and restoring the battle", () => {
    const session = castResilientSphere(sphereBattle());
    const saved = Result.getOrThrow(
      retainBattleRuntimeContinuation(session, null),
    );
    const restored = Result.getOrThrow(restoreBattleRuntimeContinuation(saved));
    expect(
      requireCombatant(restored.session.state, spellTargetId).activeEffects,
    ).toEqual(requireCombatant(session.state, spellTargetId).activeEffects);
  });
});

describe("nothing passes the barrier", () => {
  const { state: open } = sphereBattle(armed);
  const targetEnclosed = withEnclosingBarrier(open, spellTargetId);
  const casterEnclosed = withEnclosingBarrier(open, spellCasterId);

  function attack(state: BattleState, fills: readonly BattleFill[] = []) {
    return resolveBattleSubject({
      state,
      subject: characterAttackSubjectForTest(open, spellCasterId, "Longsword"),
      fills,
    });
  }

  test("an attack can't be made at the enclosed creature", () => {
    const targets = requireResultHole(attack(open), "targetChoice");
    expect(targets.choices).toEqual([spellTargetId, allyId]);
    expect(
      requireResultHole(attack(targetEnclosed), "targetChoice").choices,
    ).toEqual([allyId]);
    const atTarget: BattleFill = {
      kind: "targetChoice",
      holeId: targets.holeId,
      value: spellTargetId,
    };
    expect(attack(targetEnclosed, [atTarget])).toMatchObject({
      tag: "invalid",
      reason: "invalidFill",
      message: NOTHING_REACHES,
    });
  });

  test("the enclosed creature can't attack, Grapple, Shove or Help anyone", () => {
    // An attack on an object in the sphere with it is still possible.
    expect(
      requireResultHole(attack(casterEnclosed), "targetChoice").choices,
    ).toEqual([]);
    for (const act of ["grapple", "shove", "helpAttack"]) {
      expect(subjectNames(open)).toContain(act);
      expect(subjectNames(casterEnclosed)).not.toContain(act);
    }
  });

  test("a spell reaches only the creatures on the caster's side", () => {
    const targets = (enclosedId: CombatantId) =>
      requireHole(
        spellAct({
          session: sessionWithState(
            sphereBattle(),
            withEnclosingBarrier(sphereBattle().state, enclosedId),
          ),
          spellId: resilientSphereUnitId,
          slotLevel: 4,
        }).initialHoles,
        "targetChoice",
      ).choices;
    expect(targets(spellTargetId)).toEqual([spellCasterId, allyId]);
    expect(targets(spellCasterId)).toEqual([spellCasterId]);
  });

  test("an Opportunity Attack can't be made through it", () => {
    const walkAway = (state: BattleState) => {
      const subject: BattleSubject = {
        tag: "runtimeCommand",
        actorId: spellCasterId,
        command: "move",
      };
      const hole = requireResultHole(
        resolveBattleSubject({ state, subject, fills: [] }),
        "movement",
      );
      return resolveBattleSubject({
        state,
        subject,
        fills: [
          movementFill(hole, {
            distanceFeet: 10,
            provokedOpportunityAttacks: [
              {
                reactorId: spellTargetId,
                distanceFeet: movementFeet(5),
                ...attackExecutionSelectionForSubjectForTest(
                  characterAttackSubjectForTest(
                    open,
                    spellTargetId,
                    "Longsword",
                  ),
                ),
              },
            ],
          }),
        ],
      });
    };
    expect(walkAway(open).tag).toBe("needsHoles");
    expect(walkAway(targetEnclosed).tag).toBe("resolved");
  });

  test("a Reaction to damage asks nothing about an attacker outside", () => {
    const { state } = sphereBattle({
      targetSpellcasting: wizardSpellcasting({
        preparedSpells: [spellRecord(hellishRebukeUnitId)],
        spellSlots: [{ spellLevel: 1, count: 1 }],
      }),
    });
    const requests = (battle: BattleState) =>
      damageTakenReactionRequestsField(battle, {
        damageSourceId: spellCasterId,
        damagedIds: [spellTargetId],
        distanceIsAsked: false,
      }).damageTakenReactionRequests ?? [];
    expect(requests(state)).toHaveLength(1);
    expect(requests(withEnclosingBarrier(state, spellTargetId))).toEqual([]);
  });

  test("the damage that Warding Bond shares stays with the target", () => {
    const session = sphereBattle({
      preparedSpells: [spellRecord(linkedDefenseResistanceDamageShareUnitId)],
    });
    const bond = spellAct({
      session,
      spellId: linkedDefenseResistanceDamageShareUnitId,
      slotLevel: 2,
    });
    const { state } = requireResolved(
      resolveBattleSubject({
        state: session.state,
        subject: bond.subject,
        fills: [
          linkedDefenseResistanceDamageShareSpellTargetFill(
            requireHole(bond.initialHoles, "targetChoice"),
            linkedDefenseResistanceDamageShareUnitId,
            spellCasterId,
            spellTargetId,
          ),
        ],
      }),
    );
    const damageToCaster = (battle: BattleState) => {
      const hp = (at: BattleState) =>
        Number(requireCombatant(at, spellCasterId).hp);
      const damaged = applyBattleHitPointDamage({
        state: battle,
        target: requireCombatant(battle, spellTargetId),
        damageAmount: 4,
        damageTypes: ["fire"],
        deathFailuresAtZeroHp: 1,
        saveGatedConditionDamageRepeatSave: { kind: "noRepeatSave" },
      });
      return hp(battle) - hp(damaged);
    };
    expect(damageToCaster(state)).toBe(4);
    expect(damageToCaster(withEnclosingBarrier(state, spellTargetId))).toBe(0);
  });

  test("a grapple across it ends when it appears", () => {
    const session = sphereBattle();
    const held = withGrapple(
      withGrapple(session.state, allyId, spellTargetId),
      allyId,
      spellCasterId,
    );
    const { state } = castResilientSphere(sessionWithState(session, held));
    expect(state.grapples.map(({ targetId }) => targetId)).toEqual([
      spellCasterId,
    ]);
  });

  test("a creature's aura doesn't reach through it", () => {
    const session = sphereBattle({
      targetClassLevels: [{ className: "paladin", level: 6 }],
      targetUnitRefs: [
        supportedBattleUnitRef(
          unitLibrary.requireUnit("paladin_aura_of_protection"),
        ),
      ],
    });
    const report = (
      state: BattleState,
      memberIds: readonly CombatantId[],
    ): BattleResolutionResult => {
      const [aura] = snapshotBattle(state).emanationAuras;
      if (aura === undefined) throw new Error("Expected the Paladin's aura.");
      return resolveBattleSubject({
        state,
        subject: {
          tag: "runtimeCommand",
          actorId: spellCasterId,
          command: "reportEmanationAuraMembers",
          originId: spellTargetId,
          auraRef: aura.auraRef,
          memberIds,
        },
        fills: [],
      });
    };
    const inAura = requireResolved(
      report(session.state, [spellCasterId, allyId]),
    ).state;
    const { state } = castResilientSphere(
      sessionWithState(session, inAura),
      allyId,
    );
    expect(state.emanationAuraMembers).toEqual([
      expect.objectContaining({ memberIds: [spellCasterId] }),
    ]);
    expect(report(state, [allyId])).toMatchObject({
      tag: "invalid",
      reason: "unsupportedActOption",
    });
  });
});

describe("an area that its caster left outside the barrier", () => {
  const session = sphereBattle({
    preparedSpells: [spellRecord(moonbeamUnitId)],
  });
  const beam = spellAct({ session, spellId: moonbeamUnitId, slotLevel: 2 });
  const { state: lit } = requireResolved(
    resolveBattleSubject({
      state: session.state,
      subject: beam.subject,
      fills: [
        moonbeamAreaFill(requireHole(beam.initialHoles, "spellAreaChoice")),
      ],
    }),
  );

  test("doesn't affect an enclosed creature", () => {
    const itsTurn = turnOfTarget(sessionWithState(session, lit));
    const save = discoverBattleActCandidates(itsTurn).find(
      ({ subject }) =>
        "command" in subject && subject.command === "movableZoneSave",
    );
    if (save === undefined) throw new Error("Expected Moonbeam's save.");
    const enclosed = withEnclosingBarrier(itsTurn, spellTargetId);
    expect(subjectNames(enclosed)).not.toContain("movableZoneSave");
    expect(
      resolveBattleSubject({
        state: enclosed,
        subject: save.subject,
        fills: [],
      }),
    ).toMatchObject({ tag: "invalid", message: NOTHING_PASSES });
    // It goes on for the others while its caster is enclosed.
    expect(
      subjectNames(withEnclosingBarrier(itsTurn, spellCasterId)),
    ).toContain("movableZoneSave");
  });

  test("can't be moved by its enclosed caster", () => {
    const { state } = withFreshTurn(sessionWithState(session, lit));
    expect(subjectNames(state)).toContain("movableZoneReposition");
    expect(
      subjectNames(withEnclosingBarrier(state, spellCasterId)),
    ).not.toContain("movableZoneReposition");
  });
});

describe("how an enclosed creature moves", () => {
  const { state: open } = sphereBattle();
  const enclosed = withEnclosingBarrier(open, spellCasterId);
  type RollFill = {
    readonly distanceFeet?: number;
    readonly speedKind?: "walk" | "fly";
    readonly provokedOpportunityAttacks?: Parameters<
      typeof movementFill
    >[1]["provokedOpportunityAttacks"];
  };
  const rolls = (state: BattleState, fill: RollFill) =>
    resolveBattleSubject({
      state,
      subject: roll(spellCasterId),
      fills: [
        movementFill(
          requireResultHole(
            resolveBattleSubject({
              state,
              subject: roll(spellCasterId),
              fills: [],
            }),
            "movement",
          ),
          {
            distanceFeet: 15,
            speedKind: "walk",
            provokedOpportunityAttacks: [],
            ...fill,
          },
        ),
      ],
    });

  test("not on its own, not even with a Dash", () => {
    expect(subjectNames(open)).toContain("move");
    expect(subjectNames(enclosed)).not.toContain("move");
    const dashed = requireResolved(
      resolveBattleSubject({
        state: enclosed,
        subject: {
          tag: "action",
          actorId: spellCasterId,
          action: "dash",
          speedKind: "walk",
        },
        fills: [],
      }),
    ).state;
    expect(
      Number(battleMovementBudgetForActor(dashed, spellCasterId).remainingFeet),
    ).toBe(0);
  });

  test("by rolling the sphere up to half its Speed with an action", () => {
    expect(subjectNames(open)).not.toContain("rollEnclosingBarrier");
    expect(subjectNames(enclosed)).toContain("rollEnclosingBarrier");
    const { state } = requireResolved(rolls(enclosed, {}));
    expect(state.currentTurnResources.actionResources).toEqual([]);
    expect(subjectNames(state)).not.toContain("rollEnclosingBarrier");
    // The roll isn't the creature's own movement.
    expect(
      Number(requireCombatant(state, spellCasterId).movementSpentFeet),
    ).toBe(0);
  });

  test("no farther, no other way, and past no Opportunity Attack", () => {
    expect(rolls(enclosed, { distanceFeet: 20 }).tag).toBe("invalid");
    expect(rolls(enclosed, { speedKind: "fly" }).tag).toBe("invalid");
    const { state } = sphereBattle(armed);
    const threat = {
      reactorId: spellTargetId,
      distanceFeet: movementFeet(5),
      ...attackExecutionSelectionForSubjectForTest(
        characterAttackSubjectForTest(state, spellTargetId, "Longsword"),
      ),
    };
    expect(
      rolls(withEnclosingBarrier(state, spellCasterId), {
        provokedOpportunityAttacks: [threat],
      }).tag,
    ).toBe("invalid");
  });

  test("only a creature in a barrier can roll one", () => {
    expect(
      resolveBattleSubject({
        state: open,
        subject: roll(spellCasterId),
        fills: [],
      }),
    ).toMatchObject({ tag: "invalid", reason: "staleSubject" });
  });

  test("it can Ready the roll, but no movement", () => {
    const ready = discoverBattleActCandidates(enclosed).find(
      ({ subject }) => "action" in subject && subject.action === "ready",
    );
    const { responseChoices } = requireHole(
      ready?.initialHoles ?? [],
      "readyDeclaration",
    );
    expect(responseChoices).toContainEqual({
      kind: "action",
      subject: roll(spellCasterId),
    });
    expect(responseChoices).not.toContainEqual({ kind: "movement" });
  });

  test("it can still stand up", () => {
    const { state } = sphereBattle({ casterConditions: ["prone"] });
    const up = requireResolved(
      resolveBattleSubject({
        state: withEnclosingBarrier(state, spellCasterId),
        subject: {
          tag: "runtimeCommand",
          actorId: spellCasterId,
          command: "standFromProne",
        },
        fills: [],
      }),
    ).state;
    const caster = requireCombatant(up, spellCasterId);
    expect(hasCondition(combatantConditions(up, caster), "prone")).toBe(false);
    expect(Number(caster.movementSpentFeet)).toBe(15);
  });
});

describe("how the enclosure ends", () => {
  test("with the caster's Concentration", () => {
    const { state } = castResilientSphere(sphereBattle());
    const ended = breakBattleConcentration(state, spellCasterId);
    expect(isEnclosed(ended, spellTargetId)).toBe(false);
  });

  test("after 1 minute", () => {
    let { state } = castResilientSphere(sphereBattle());
    for (let round = 1; round < 10; round += 1)
      state = tickBattleStateDurationEffects(state).value;
    expect(isEnclosed(state, spellTargetId)).toBe(true);
    state = tickBattleStateDurationEffects(state).value;
    expect(isEnclosed(state, spellTargetId)).toBe(false);
    expect(requireCombatant(state, spellCasterId).concentration).toBeNull();
  });

  test("when the creature teleports out", () => {
    const session = sphereBattle({
      targetSpellcasting: wizardSpellcasting({
        preparedSpells: [spellRecord(mistyStepUnitId)],
        spellSlots: [{ spellLevel: 2, count: 1 }],
      }),
    });
    const enclosed = turnOfTarget(castResilientSphere(session));
    const step = bonusSpellAct({
      session: sessionWithState(session, enclosed),
      spellId: mistyStepUnitId,
    });
    const { state } = requireResolved(
      resolveBattleSubject({
        state: enclosed,
        subject: step.subject,
        fills: [
          teleportDestinationFill({
            hole: requireHole(step.initialHoles, "teleportDestination"),
          }),
        ],
      }),
    );
    expect(isEnclosed(state, spellTargetId)).toBe(false);
    expect(requireCombatant(state, spellCasterId).concentration).toBeNull();
  });

  test("when Dispel Magic targets the sphere, not the creature in it", () => {
    const session = sphereBattle({
      preparedSpells: [spellRecord(dispelMagicUnitId)],
    });
    const cast = withFreshTurn(castResilientSphere(session));
    const dispel = (slotLevel: 3 | 4) => {
      const act = spellAct({
        session: cast,
        spellId: dispelMagicUnitId,
        slotLevel,
      });
      const hole = requireHole(act.initialHoles, "ongoingSpellTargetChoice");
      const sphere = hole.choices.find(({ kind }) => kind === "magicalEffect");
      if (sphere === undefined) throw new Error("Expected the sphere.");
      expect(hole.choices).not.toContainEqual({
        kind: "combatant",
        combatantId: spellTargetId,
      });
      return resolveBattleSubject({
        state: cast.state,
        subject: act.subject,
        fills: [
          {
            kind: "ongoingSpellTargetChoice",
            holeId: hole.holeId,
            value: sphere,
            spatialFacts: [
              {
                kind: "ongoingSpellTargetWithinRange",
                casterId: spellCasterId,
                sourceProcedureRef: hole.procedureRef,
                target: sphere,
                rangeFeet: movementFeet(120),
              },
            ],
          },
        ],
      });
    };
    const { state } = requireResolved(dispel(4));
    expect(isEnclosed(state, spellTargetId)).toBe(false);
    expect(requireCombatant(state, spellCasterId).concentration).toBeNull();
    // The sphere is a level 4 spell, so a lower slot asks for a check.
    requireResultHole(dispel(3), "spellcastingAbilityCheck");
  });
});

test("Magic Missile gives an enclosed creature none of its darts", () => {
  const session = sphereBattle({
    preparedSpells: [spellRecord(magicMissileUnitId)],
    spellSlots: [{ spellLevel: 1, count: 1 }],
  });
  const darts = (state: BattleState) =>
    requireHole(
      spellAct({
        session: sessionWithState(session, state),
        spellId: magicMissileUnitId,
        slotLevel: 1,
      }).initialHoles,
      "spellTargetAllocation",
    ).choices;
  expect(darts(session.state)).toContain(spellTargetId);
  expect(
    darts(withEnclosingBarrier(session.state, spellTargetId)),
  ).not.toContain(spellTargetId);
});
