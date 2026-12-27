// Damage from a fall: the table reports the fall and what it deals, and the
// creature takes it when it lands.
import { describe, expect, test } from "vitest";
import { Hp } from "@dnd/shared/types";
import { statBlockId } from "@dnd/shared/game-facts";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import {
  BATTLE_WITHOUT_AURAS,
  combatantConditions,
} from "./battle-reducer/combatant-conditions.ts";
import {
  battleId,
  battleProcedureExecutionRefForTest,
  battleResolutionHolesForTest,
  characterSeed,
  concentrationSavingThrowFill,
  fighterId,
  findHole,
  goblinId,
  hasCondition,
  startBattleRight,
  statBlockCreatureInit,
  statBlockCatalog,
} from "./battle-runtime.test-support.ts";
import { rawFallDamageFill } from "./fall-damage.test-support.ts";
import {
  battleCheckpointFrontierEnvelope,
  openCreatureFallsInterruptWindow,
  resolveBattleSubject,
  type BattleCreatureState,
  type BattleFill,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";
import { damageRollFillWithGroups } from "./unit-profile-admission-creature-fixture.test-support.ts";
import { withResistanceEffect } from "./unit-profile-admission-spell-fill.test-support.ts";

type Seed = Omit<Parameters<typeof characterSeed>[0], "initiative">;

function battle(fighter: Seed = {}, stat?: string): BattleState {
  return startBattleRight({
    battleId: battleId("fall-damage"),
    combatants: [
      characterSeed({ initiative: 20, maxHp: 20, currentHp: 20, ...fighter }),
      statBlockCreatureInit({
        initiative: 10,
        ...(stat === undefined
          ? {}
          : {
              statBlock: assertStatBlockForTest(
                statBlockCatalog,
                statBlockId(stat),
              ),
            }),
      }),
    ],
  });
}

/** The battle with the monster as the fighter's familiar. */
function againstFamiliar(): BattleState {
  return {
    ...battle({}, "stat_block_bat"),
    companions: new Map([
      [
        fighterId,
        {
          status: "present",
          formAccess: "spawnedCompanion",
          ownerId: fighterId,
          identity: { tag: "battleOnly" },
          protocol: { tag: "ordinaryFamiliarLikeOneAtATime" },
          creatureTypeOverride: "fey",
          combatantId: goblinId,
          placement: { kind: "unoccupiedSpaceWithinSpellRange" },
        },
      ],
    ]),
  };
}

function creature(state: BattleState, id: CombatantId): BattleCreatureState {
  const found = state.combatants.get(id);
  if (found === undefined) throw new Error(`Expected ${id}.`);
  return found;
}

function isProne(state: BattleState, id: CombatantId): boolean {
  return hasCondition(
    combatantConditions(BATTLE_WITHOUT_AURAS, creature(state, id)),
    "prone",
  );
}

/** The battle after a reported fall that no creature has a Reaction to. */
function fallen(state: BattleState, fallingCreatureId: CombatantId) {
  const reported = openCreatureFallsInterruptWindow({
    state,
    fallingCreatureId,
    reactionSpellTargetFacts: [],
  });
  if (reported.tag !== "resolved") throw new Error("Expected no Reactions.");
  return reported.state;
}

function landingOf(targetId: CombatantId): BattleSubject {
  return {
    tag: "runtimeCommand",
    command: "resolveFallDamageLanding",
    actorId: fighterId,
    targetId,
  };
}

function lands(
  state: BattleState,
  targetId: CombatantId,
  amount: number,
  answers: readonly BattleFill[] = [],
) {
  return resolveBattleSubject({
    state: fallen(state, targetId),
    subject: landingOf(targetId),
    fills: [rawFallDamageFill(targetId, amount), ...answers],
  });
}

function landed(...input: Parameters<typeof lands>) {
  const result = lands(...input);
  if (result.tag !== "resolved") throw new Error("Expected the landing.");
  return result;
}

describe("Damage from a fall", () => {
  test("is the one thing a reported fall asks for, and leaves the creature Prone", () => {
    const state = fallen(battle(), fighterId);
    const { frontier } = battleCheckpointFrontierEnvelope(state);
    expect(frontier).toMatchObject({
      kind: "acts",
      acts: [
        {
          subject: landingOf(fighterId),
          initialHoles: [{ kind: "fallDamageLanding", targetId: fighterId }],
        },
      ],
    });
    expect(
      resolveBattleSubject({
        state,
        subject: {
          tag: "runtimeCommand",
          command: "endTurn",
          actorId: fighterId,
        },
        fills: [],
      }),
    ).toMatchObject({ tag: "invalid", reason: "staleSubject" });

    const landing = landed(battle(), fighterId, 7);
    expect(landing.fallLanding).toEqual({
      targetId: fighterId,
      effectiveFallDamage: 7,
      fallingPronePrevented: false,
    });
    expect(creature(landing.state, fighterId).hp).toBe(13);
    expect(isProne(landing.state, fighterId)).toBe(true);
    expect(landing.state.interruptStack).toEqual([]);
  });

  test("doesn't make a creature Prone that a short fall leaves unhurt", () => {
    const landing = landed(battle(), fighterId, 0);
    expect(landing.fallLanding).toMatchObject({
      effectiveFallDamage: 0,
      fallingPronePrevented: true,
    });
    expect(creature(landing.state, fighterId).hp).toBe(20);
    expect(isProne(landing.state, fighterId)).toBe(false);
  });

  test("comes off Temporary Hit Points first, which still counts as damage", () => {
    const landing = landed(battle({ tempHp: 5 }), fighterId, 4);
    expect(creature(landing.state, fighterId)).toMatchObject({
      hp: 20,
      tempHp: 1,
    });
    expect(isProne(landing.state, fighterId)).toBe(true);
  });

  test("asks for the die of a spell that lowers it, and takes no other answer", () => {
    const state = withResistanceEffect(
      battle(),
      fighterId,
      "bludgeoning",
      false,
    );
    const asked = lands(state, fighterId, 9);
    if (asked.tag !== "needsHoles") throw new Error("Expected the die.");
    const die = findHole(battleResolutionHolesForTest(asked), "rolledDice");
    expect(die).toMatchObject({
      spellDamageReduction: { targetId: fighterId, damageType: "bludgeoning" },
    });

    const lowered = landed(state, fighterId, 9, [
      damageRollFillWithGroups(die, [[4]]),
    ]);
    expect(lowered.fallLanding?.effectiveFallDamage).toBe(5);
    expect(creature(lowered.state, fighterId).hp).toBe(15);

    expect(
      lands(state, fighterId, 9, [damageRollFillWithGroups(die, [[5]])]),
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
  });

  test("takes a familiar it drops to 0 Hit Points out of the battle", () => {
    const { state } = landed(againstFamiliar(), goblinId, 60);
    expect(state.combatants.has(goblinId)).toBe(false);
    expect(state.interruptStack).toEqual([]);
  });

  test("is halved by Resistance to Bludgeoning, down to no damage and no Prone", () => {
    const state = battle({}, "stat_block_awakened_tree");
    const before = Number(creature(state, goblinId).hp);
    const hurt = landed(state, goblinId, 9);
    expect(hurt.fallLanding?.effectiveFallDamage).toBe(4);
    expect(creature(hurt.state, goblinId).hp).toBe(before - 4);
    expect(isProne(hurt.state, goblinId)).toBe(true);

    const unhurt = landed(state, goblinId, 1);
    expect(unhurt.fallLanding).toMatchObject({
      effectiveFallDamage: 0,
      fallingPronePrevented: true,
    });
    expect(isProne(unhurt.state, goblinId)).toBe(false);
  });

  test("hurts a creature immune to the Prone condition without giving it", () => {
    const state = battle({}, "stat_block_air_elemental");
    const before = Number(creature(state, goblinId).hp);
    const landing = landed(state, goblinId, 10);
    expect(landing.fallLanding).toMatchObject({
      effectiveFallDamage: 5,
      fallingPronePrevented: true,
    });
    expect(creature(landing.state, goblinId).hp).toBe(before - 5);
    expect(isProne(landing.state, goblinId)).toBe(false);
  });

  test.each([
    { succeeded: true, title: "keeps" },
    { succeeded: false, title: "loses" },
  ])(
    "asks for a Concentration save, and the creature $title it",
    ({ succeeded }) => {
      const calm = battle();
      const state = {
        ...calm,
        combatants: new Map(calm.combatants).set(fighterId, {
          ...creature(calm, fighterId),
          concentration: {
            sourceProcedureRef: battleProcedureExecutionRefForTest(
              "synthetic-fall-concentration",
            ),
            effectKind: "spellEffect" as const,
          },
        }),
      };
      const asked = lands(state, fighterId, 7);
      if (asked.tag !== "needsHoles") throw new Error("Expected the save.");
      const hole = findHole(
        battleResolutionHolesForTest(asked),
        "concentrationSavingThrow",
      );
      expect(hole).toMatchObject({ combatantId: fighterId });
      const landing = landed(state, fighterId, 7, [
        concentrationSavingThrowFill(hole, succeeded),
      ]);
      const fighter = creature(landing.state, fighterId);
      expect(fighter.hp).toBe(13);
      expect(fighter.concentration !== null).toBe(succeeded);
      // An unhurt creature isn't asked.
      expect(lands(state, fighterId, 0).tag).toBe("resolved");
    },
  );

  test("knocks a character out at 0 Hit Points, and kills a monster", () => {
    const fighter = creature(
      landed(battle({ currentHp: 6 }), fighterId, 12).state,
      fighterId,
    );
    expect(fighter).toMatchObject({
      hp: Hp(0),
      zeroHpLifecycle: {
        policy: "usesDeathSavingThrows",
        deathSaves: { tag: "dying", deathSaves: { failures: 0 } },
      },
    });
    const { state } = landed(battle(), goblinId, 60);
    expect(creature(state, goblinId)).toMatchObject({
      hp: Hp(0),
      zeroHpLifecycle: { policy: "diesAtZeroHp" },
    });
  });

  test("costs a character at 0 Hit Points a failed Death Saving Throw", () => {
    const down = landed(battle({ currentHp: 6 }), fighterId, 6).state;
    const again = landed(down, fighterId, 3).state;
    expect(creature(again, fighterId).zeroHpLifecycle).toMatchObject({
      deathSaves: { tag: "dying", deathSaves: { failures: 1 } },
    });
  });

  test("refuses a landing nobody fell to, and answers it didn't ask for", () => {
    const fill = rawFallDamageFill(fighterId, 7);
    expect(
      resolveBattleSubject({
        state: battle(),
        subject: landingOf(fighterId),
        fills: [],
      }),
    ).toMatchObject({ tag: "invalid", reason: "staleSubject" });
    const state = fallen(battle(), fighterId);
    const subject = landingOf(fighterId);
    expect(
      resolveBattleSubject({
        state,
        subject: landingOf(goblinId),
        fills: [fill],
      }),
    ).toMatchObject({ tag: "invalid", reason: "staleSubject" });
    for (const fills of [
      [rawFallDamageFill(goblinId, 7)],
      [fill, fill],
      [fill, rawFallDamageFill(goblinId, 7)],
    ])
      expect(resolveBattleSubject({ state, subject, fills })).toMatchObject({
        tag: "invalid",
        reason: "invalidFill",
      });
  });
});
