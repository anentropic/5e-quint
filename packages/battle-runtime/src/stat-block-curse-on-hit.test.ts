// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.CURSE_ON_HIT
// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.REDUCED_TO_ZERO_HIT_POINTS_ON_HIT
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Mummy, "Rotting Fist": "If the
// target is a creature, it is cursed. While cursed, the target can't regain Hit
// Points, its Hit Point maximum doesn't return to normal when finishing a Long
// Rest, and its Hit Point maximum decreases by 10 (3d6) every 24 hours that
// elapse. A creature dies and turns to dust if reduced to 0 Hit Points by this
// attack." Mummy Lord, "Rotting Fist": "While cursed, the target can't regain
// Hit Points, it gains no benefit from finishing a Long Rest, and its Hit Point
// maximum decreases by 10 (3d6) every 24 hours that elapse."
import {
  resetDeathSaveRuntimeState,
  unmodifiedDeathSavingThrowRoll,
} from "@dnd/shared-algebras/death-saves-algebra";
import { d20Roll, Hp, PositiveInteger } from "@dnd/shared/types";
import { describe, expect, test } from "vitest";

import {
  applyHpHealing,
  applyStartTurnDeathSavingThrow,
  resolveHpDamage,
  revivedCreature,
} from "./battle-reducer/damage-apply.ts";
import {
  attackDamageDispositionFill,
  battleFrontierInterruptDecisionForState,
  battleId,
  battleResolutionHolesForTest,
  characterSeed,
  cuttingWordsDamageOnlyUnit,
  cuttingWordsResource,
  damageRollFillWithGroups,
  endTurn,
  fighterId,
  goblinId,
  interruptDecisionFill,
  requireHole,
  requireResolved,
  resolveBattleInterrupt,
  resolveBattleSubject,
  startBattleRight,
  unitLibrary,
  ZERO_HIT_POINT_REPLACEMENT_SUPPORT_PROFILE,
} from "./battle-runtime.test-support.ts";
import {
  castDeathWard,
  deathWardClericSeed,
} from "./death-ward.test-support.ts";
import { combatantId, type BattleState } from "./index.ts";
import {
  battleAfterAttack,
  battleAfterOpportunityAttack,
  battleAfterReadiedAttack,
  battleWith,
  MISS,
  monster,
  rolledAttack,
  snapshotRoundTrip,
} from "./stat-block-attack-rider.test-support.ts";
import { requireCombatant } from "./unit-profile-admission-creature-fixture.test-support.ts";

const FIST = "Rotting Fist";
const DECREASE = {
  expr: { dice: 3, dieSize: 6 },
  every: { amount: 24, unit: "hour" },
};
const MUMMY_CURSE = {
  longRest: "keepsHitPointMaximumReduced",
  hitPointMaximumDecrease: DECREASE,
};
const LORD_CURSE = {
  longRest: "givesNoBenefit",
  hitPointMaximumDecrease: DECREASE,
};
const MUMMIES = [
  ["mummy", 18, MUMMY_CURSE],
  ["mummy_lord", 25, LORD_CURSE],
] as const;
const lordId = combatantId("mummy-lord");

const fighter = (state: BattleState) => requireCombatant(state, fighterId);

const withFighter = (
  state: BattleState,
  change: Partial<ReturnType<typeof fighter>>,
): BattleState => ({
  ...state,
  combatants: new Map(state.combatants).set(fighterId, {
    ...fighter(state),
    ...change,
  } as ReturnType<typeof fighter>),
});

/** The mummy beside a fighter (or a cleric) with these Hit Points. */
const battleAgainst = (
  attacker: string,
  hp: number,
  seed: Partial<Parameters<typeof characterSeed>[0]> = {},
  seeded: (
    input: Parameters<typeof characterSeed>[0],
  ) => ReturnType<typeof characterSeed> = characterSeed,
): BattleState =>
  startBattleRight({
    battleId: battleId(`battle-curse-${attacker}`),
    combatants: [
      monster(attacker, goblinId, 20),
      seeded({ initiative: 10, currentHp: hp, maxHp: 60, ...seed }),
    ],
  });

type Disposition = "ordinaryDamage" | "knockOut" | "zeroHitPointReplacement";

/** How a hit's damage can land, when the hit asks. */
const dispositionsOffered = (
  state: BattleState,
  attackName = FIST,
): readonly Disposition[] => {
  const { result } = rolledAttack({
    state,
    attackName,
    notation: "static",
  });
  return result.tag === "needsHoles"
    ? battleResolutionHolesForTest(result).flatMap((hole) =>
        hole.kind === "attackDamageDisposition"
          ? hole.choices.map(({ kind }) => kind as Disposition)
          : [],
      )
    : [];
};

/** The battle after a hit that drops its target, its damage landing this way. */
const afterDrop = (
  state: BattleState,
  kind: Disposition = "ordinaryDamage",
): BattleState => {
  const { subject, fills, result } = rolledAttack({
    state,
    attackName: FIST,
    notation: "static",
  });
  if (result.tag === "resolved") return result.state;
  const hole = requireHole(result, "attackDamageDisposition");
  const choice = hole.choices.find((candidate) => candidate.kind === kind);
  if (choice === undefined) throw new Error(`Expected ${kind}.`);
  return requireResolved(
    resolveBattleSubject({
      state,
      subject,
      fills: [...fills, attackDamageDispositionFill(hole, choice)],
    }),
  ).state;
};

const afterFist = (state: BattleState): BattleState =>
  battleAfterAttack({ state, attackName: FIST });

/** The battle once it is the first combatant's turn again. */
const nextRound = (state: BattleState): BattleState =>
  requireResolved(
    endTurn({
      state: requireResolved(endTurn({ state, actorId: goblinId })).state,
      actorId: fighterId,
    }),
  ).state;

const savedFighter = (state: BattleState) =>
  snapshotRoundTrip(state).combatants.find(
    (combatant) => combatant.combatantId === fighterId,
  );

describe("battle runtime: a hit that curses its target", () => {
  test.each(MUMMIES)(
    "the %s's Rotting Fist deals %i damage and leaves its curse",
    (attacker, damage, curse) => {
      const hit = afterFist(battleAgainst(attacker, 60));

      expect(Number(fighter(hit).hp)).toBe(60 - damage);
      expect(Number(fighter(hit).maxHp)).toBe(60);
      expect(fighter(hit).curses).toEqual([curse]);
      expect(savedFighter(hit)?.curses).toEqual([curse]);
    },
  );

  test("a miss curses nobody", () => {
    const missed = battleAfterAttack({
      state: battleAgainst("mummy", 60),
      attackName: FIST,
      roll: MISS,
    });

    expect(fighter(missed).curses).toBeUndefined();
    expect(savedFighter(missed)).not.toHaveProperty("curses");
  });

  test.each(MUMMIES)(
    "healing does nothing for a target the %s cursed",
    (attacker) => {
      const hit = afterFist(battleAgainst(attacker, 60));

      expect(applyHpHealing(hit, fighter(hit), 9).hp).toBe(fighter(hit).hp);
      const unhurt = withFighter(battleAgainst(attacker, 60), { hp: Hp(30) });
      expect(Number(applyHpHealing(unhurt, fighter(unhurt), 9).hp)).toBe(39);
    },
  );

  test("a 20 on a Death Saving Throw doesn't bring a cursed target back up", () => {
    const hit = afterFist(battleAgainst("mummy", 60));
    const dying = withFighter(hit, {
      hp: Hp(0),
      zeroHpLifecycle: {
        policy: "usesDeathSavingThrows",
        deathSaves: resetDeathSaveRuntimeState(),
      },
    });
    const rolled = applyStartTurnDeathSavingThrow(
      dying,
      fighterId,
      unmodifiedDeathSavingThrowRoll(d20Roll(20)),
    ).get(fighterId);

    expect(Number(rolled?.hp)).toBe(0);
  });

  test("the same curse again adds nothing", () => {
    const again = afterFist(nextRound(afterFist(battleAgainst("mummy", 60))));

    expect(Number(fighter(again).hp)).toBe(60 - 2 * 18);
    expect(fighter(again).curses).toEqual([MUMMY_CURSE]);
  });

  test("a Mummy's and a Mummy Lord's curse are both kept", () => {
    const cursed = afterFist(
      battleWith("mummy", { others: [monster("mummy_lord", lordId, 15)] }),
    );
    const lordsTurn = requireResolved(
      endTurn({ state: cursed, actorId: goblinId }),
    ).state;
    const both = battleAfterAttack({
      state: lordsTurn,
      attackName: FIST,
      attackerId: lordId,
    });

    expect(fighter(both).curses).toHaveLength(2);
    expect(fighter(both).curses).toEqual(
      expect.arrayContaining([MUMMY_CURSE, LORD_CURSE]),
    );
  });

  test("a monster is cursed too", () => {
    const hit = afterFist(battleWith("mummy", { target: "ogre" }));

    expect(fighter(hit).curses).toEqual([MUMMY_CURSE]);
  });

  test("Opportunity Attacks and readied attacks curse too", () => {
    const turnOver = requireResolved(
      endTurn({ state: battleAgainst("mummy", 60), actorId: goblinId }),
    ).state;

    for (const hit of [
      battleAfterOpportunityAttack(turnOver, FIST),
      battleAfterReadiedAttack(turnOver, FIST),
    ])
      expect(fighter(hit).curses).toEqual([MUMMY_CURSE]);
  });

  test("a Reaction to the damage roll comes before the curse, which still lands", () => {
    const cuttingWords = cuttingWordsDamageOnlyUnit();
    const state = battleAgainst("mummy", 60, {
      classLevels: [{ className: "bard", level: 3 }],
      attack: null,
      resources: [cuttingWordsResource({ unit: cuttingWords })],
      characterUnitRefs: [
        {
          unit: cuttingWords,
          supportProfiles: ["reactionRollOrDamageReduction"],
        },
      ],
    });
    const { subject, fills, result } = rolledAttack({
      state,
      attackName: FIST,
    });
    const awaiting = resolveBattleSubject({
      state,
      subject,
      fills: [
        ...fills,
        damageRollFillWithGroups(requireHole(result, "rolledDice"), [
          [5],
          [1, 2, 3],
        ]),
      ],
    });
    if (awaiting.tag !== "needsHoles") throw new Error("Expected a Reaction.");
    const decision = battleFrontierInterruptDecisionForState(awaiting.state);
    if (decision === null) throw new Error("Expected the decision.");
    const after = requireResolved(
      resolveBattleInterrupt({
        state: awaiting.state,
        fill: interruptDecisionFill(decision.decisionHole, {
          kind: "decline",
          responderId: fighterId,
        }),
      }),
    ).state;

    expect(fighter(awaiting.state).curses).toBeUndefined();
    expect(Number(fighter(after).hp)).toBe(60 - (5 + 3 + 6));
    expect(fighter(after).curses).toEqual([MUMMY_CURSE]);
  });

  test("the curse lasts through death and revival", () => {
    const hit = afterFist(battleAgainst("mummy", 60));
    const { damaged: dead } = resolveHpDamage({
      state: hit,
      target: fighter(hit),
      damageAmount: 200,
      damageTypes: ["slashing"],
      deathFailuresAtZeroHp: 1,
    });
    const revived = revivedCreature(dead, {
      hitPoints: PositiveInteger(1),
      exhaustionReduction: PositiveInteger(1),
    });

    expect(dead.zeroHpLifecycle).toMatchObject({
      deathSaves: { tag: "dead" },
    });
    expect(Number(revived.hp)).toBe(1);
    expect(revived.curses).toEqual([MUMMY_CURSE]);
  });
});

describe("battle runtime: a hit whose target turns to dust at 0 Hit Points", () => {
  test.each(MUMMIES)("the %s's Rotting Fist kills", (attacker) => {
    const hit = afterDrop(battleAgainst(attacker, 5));

    expect(fighter(hit).zeroHpLifecycle).toMatchObject({
      policy: "usesDeathSavingThrows",
      deathSaves: { tag: "dead" },
    });
    expect(fighter(hit).deathTime).not.toBeNull();
    expect(savedFighter(hit)?.bodyLost).toBe("turnedToDust");
  });

  test("a monster turns to dust as well, and a survivor doesn't", () => {
    const ogre = battleWith("mummy", { target: "ogre" });

    expect(fighter(afterDrop(withFighter(ogre, { hp: Hp(3) }))).bodyLost).toBe(
      "turnedToDust",
    );
    expect(fighter(afterFist(ogre)).bodyLost).toBeUndefined();
  });

  test("Relentless Endurance doesn't answer it", () => {
    const unit = unitLibrary.requireUnit("orc_relentless_endurance");
    const endurance: Partial<Parameters<typeof characterSeed>[0]> = {
      resources: [{ unit }],
      characterUnitRefs: [
        { unit, supportProfiles: [ZERO_HIT_POINT_REPLACEMENT_SUPPORT_PROFILE] },
      ],
    };
    const orc = battleAgainst("mummy", 5, endurance);

    const spider = battleAgainst("phase_spider", 5, endurance);

    expect(dispositionsOffered(spider, "Bite")).toContain(
      "zeroHitPointReplacement",
    );
    expect(dispositionsOffered(orc)).toEqual(["ordinaryDamage", "knockOut"]);
  });

  test("a target knocked out instead keeps 1 Hit Point and the curse", () => {
    const hit = afterDrop(battleAgainst("mummy", 5), "knockOut");

    expect(Number(fighter(hit).hp)).toBe(1);
    expect(fighter(hit).bodyLost).toBeUndefined();
    expect(fighter(hit).curses).toEqual([MUMMY_CURSE]);
  });

  test("Death Ward leaves 1 Hit Point and the curse", () => {
    const clericsTurn = requireResolved(
      endTurn({
        state: battleAgainst("mummy", 60, {}, deathWardClericSeed),
        actorId: goblinId,
      }),
    ).state;
    const warded = withFighter(
      requireResolved(
        endTurn({
          state: castDeathWard(clericsTurn, fighterId, fighterId).state,
          actorId: fighterId,
        }),
      ).state,
      { hp: Hp(5) },
    );
    const hit = afterDrop(warded);

    expect(Number(fighter(hit).hp)).toBe(1);
    expect(fighter(hit).bodyLost).toBeUndefined();
    expect(fighter(hit).curses).toEqual([MUMMY_CURSE]);
  });
});
