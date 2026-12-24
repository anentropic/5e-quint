// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.REDUCED_TO_ZERO_HIT_POINTS_ON_HIT
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Phase Spider, "Bite": "If this
// damage reduces the target to 0 Hit Points, the target becomes Stable, and it
// has the Poisoned condition for 1 hour. While Poisoned, the target also has
// the Paralyzed condition." Vampire Familiar, "Umbral Dagger", says the same.
// Gibbering Mouther, "Bite": "The target dies if it is reduced to 0 Hit Points
// by this attack. Its body is then absorbed into the mouther, leaving only
// equipment behind."
import { unmodifiedDeathSavingThrowRoll } from "@dnd/shared-algebras/death-saves-algebra";
import { d20Roll, Hp } from "@dnd/shared/types";
import { describe, expect, test } from "vitest";

import {
  applyHpHealing,
  applyStartTurnDeathSavingThrow,
  resolveHpDamage,
} from "./battle-reducer/damage-apply.ts";
import {
  battleAfterConditionRemoval,
  battleAfterEndingConditionContributions,
} from "./battle-reducer/spell-condition-effects-helpers.ts";
import {
  attackDamageDispositionFill,
  battleId,
  battleResolutionHolesForTest,
  characterSeed,
  concentrationSavingThrowFill,
  endTurn,
  fighterId,
  goblinId,
  requireHole,
  requireResolved,
  resolveBattleSubject,
  startBattleRight,
  unitLibrary,
  ZERO_HIT_POINT_REPLACEMENT_SUPPORT_PROFILE,
} from "./battle-runtime.test-support.ts";
import {
  castDeathWard,
  damageProtections,
  deathWardClericSeed,
} from "./death-ward.test-support.ts";
import type { BattleResolutionResult, BattleState } from "./index.ts";
import {
  revivableCreatures,
  revivifyBattle,
  withCreature,
  withKilledCreature,
} from "./revivify.test-support.ts";
import {
  battleAfterAttack,
  battleWith,
  combatantHasCondition,
  concentrates,
  concentrating,
  CRITICAL_HIT,
  HIT_WITH_ADVANTAGE,
  MISS,
  monster,
  rolledAttack,
  rolledOpportunityAttack,
  rolledReadiedAttack,
  snapshotRoundTrip,
  withImmunityTo,
} from "./stat-block-attack-rider.test-support.ts";
import { spellTargetId } from "./unit-profile-admission-catalog.test-support.ts";
import { requireCombatant } from "./unit-profile-admission-creature-fixture.test-support.ts";

const BITE = "Bite";
const DAGGER = "Umbral Dagger";
const SPIDER_DAMAGE = 17;
const DAGGER_DAMAGE = 12;
const MOUTHER_DAMAGE = 7;

const STABLE = {
  policy: "usesDeathSavingThrows",
  deathSaves: { tag: "stable" },
} as const;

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

/**
 * The attacker. A battle can't start yet with the Vampire Familiar's Immunity
 * to "Charmed (except from its vampire master)", so it goes without.
 */
const attackerSeed = (attacker: string): ReturnType<typeof monster> => {
  const seed = monster(attacker, goblinId, 20);
  if (attacker !== "vampire_familiar") return seed;
  const { immunities: _immunities, ...statBlock } = seed.statBlock.statBlock;
  return { ...seed, statBlock: { ...seed.statBlock, statBlock } };
};

/** The monster beside a fighter (or a cleric) with these Hit Points. */
const battleAgainst = (
  attacker: string,
  hp: number,
  seed: Partial<Parameters<typeof characterSeed>[0]> = {},
  seeded: (
    input: Parameters<typeof characterSeed>[0],
  ) => ReturnType<typeof characterSeed> = characterSeed,
): BattleState =>
  startBattleRight({
    battleId: battleId(`battle-zero-hit-points-${attacker}`),
    combatants: [
      attackerSeed(attacker),
      seeded({ initiative: 10, currentHp: hp, maxHp: 60, ...seed }),
    ],
  });

/** The battle after a hit that asks how its damage lands. */
const afterHitWithDisposition = (
  state: BattleState,
  attackName: string,
  kind: "ordinaryDamage" | "knockOut" | "zeroHitPointReplacement",
): BattleState => {
  const { subject, fills, result } = rolledAttack({
    state,
    attackName,
    notation: "static",
  });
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

/** How a hit's damage can land, when the hit asks. */
const dispositionsOffered = (
  state: BattleState,
  attackName: string,
): readonly string[] => {
  const { result } = rolledAttack({ state, attackName, notation: "static" });
  return result.tag === "needsHoles"
    ? battleResolutionHolesForTest(result).flatMap((hole) =>
        hole.kind === "attackDamageDisposition"
          ? hole.choices.map(({ kind }) => kind)
          : [],
      )
    : [];
};

/** The answer that lets a hit's damage land as the rules have it. */
const ordinaryDamage = (asked: BattleResolutionResult) =>
  attackDamageDispositionFill(requireHole(asked, "attackDamageDisposition"), {
    kind: "ordinaryDamage",
  });

/** The battle after a hit whose damage lands as the rules have it. */
const afterHit = (state: BattleState, attackName: string): BattleState =>
  dispositionsOffered(state, attackName).length === 0
    ? battleAfterAttack({ state, attackName })
    : afterHitWithDisposition(state, attackName, "ordinaryDamage");

const conditionsOf = (state: BattleState) =>
  snapshotRoundTrip(state).combatants.find(
    ({ combatantId }) => combatantId === fighterId,
  )?.conditions;

const enduranceSeed = (): Partial<Parameters<typeof characterSeed>[0]> => {
  const unit = unitLibrary.requireUnit("orc_relentless_endurance");
  return {
    resources: [{ unit }],
    characterUnitRefs: [
      { unit, supportProfiles: [ZERO_HIT_POINT_REPLACEMENT_SUPPORT_PROFILE] },
    ],
  };
};

const STABLE_ATTACKS = [
  ["phase_spider", BITE, SPIDER_DAMAGE],
  ["vampire_familiar", DAGGER, DAGGER_DAMAGE],
] as const;

describe("battle runtime: a hit whose target becomes Stable at 0 Hit Points", () => {
  test.each(STABLE_ATTACKS)(
    "the %s's %s leaves it Stable, Poisoned and Paralyzed",
    (attacker, attackName, damage) => {
      const hit = afterHit(battleAgainst(attacker, damage), attackName);

      expect(Number(fighter(hit).hp)).toBe(0);
      expect(fighter(hit).zeroHpLifecycle).toEqual(STABLE);
      expect(conditionsOf(hit)).toEqual(
        expect.arrayContaining(["poisoned", "paralyzed", "unconscious"]),
      );
    },
  );

  test.each(STABLE_ATTACKS)(
    "the %s's %s does nothing more while Hit Points are left, or on a miss",
    (attacker, attackName, damage) => {
      const hit = afterHit(battleAgainst(attacker, damage + 1), attackName);
      const missed = battleAfterAttack({
        state: battleAgainst(attacker, damage),
        attackName,
        roll: MISS,
      });

      expect(Number(fighter(hit).hp)).toBe(1);
      expect(conditionsOf(hit)).toEqual([]);
      expect(Number(fighter(missed).hp)).toBe(damage);
      expect(conditionsOf(missed)).toEqual([]);
    },
  );

  test("it makes no Death Saving Throw", () => {
    const hit = afterHit(battleAgainst("phase_spider", 5), BITE);
    const turn = requireResolved(endTurn({ state: hit, actorId: goblinId }));

    expect(fighter(turn.state).zeroHpLifecycle).toEqual(STABLE);
  });

  test("leftover damage below its Hit Point maximum leaves it Stable", () => {
    const state = battleAgainst("phase_spider", 5, { maxHp: 13 });

    expect(fighter(afterHit(state, BITE)).zeroHpLifecycle).toEqual(STABLE);
  });

  test("leftover damage that equals its maximum kills it, with neither condition", () => {
    const hit = afterHit(battleAgainst("phase_spider", 5, { maxHp: 12 }), BITE);

    expect(fighter(hit).zeroHpLifecycle).toMatchObject({
      policy: "usesDeathSavingThrows",
      deathSaves: { tag: "dead" },
    });
    expect(fighter(hit).deathTime).not.toBeNull();
    expect(combatantHasCondition(hit, "poisoned")).toBe(false);
    expect(combatantHasCondition(hit, "paralyzed")).toBe(false);
  });

  test("leftover damage that equals a monster's maximum kills it too", () => {
    const state = withFighter(
      battleWith("phase_spider", { target: "goblin_minion" }),
      { hp: Hp(5) },
    );
    const hit = afterHit(state, BITE);

    expect(Number(fighter(state).maxHp)).toBeLessThanOrEqual(12);
    expect(fighter(hit).zeroHpLifecycle).toEqual({ policy: "diesAtZeroHp" });
    expect(fighter(hit).deathTime).not.toBeNull();
    expect(combatantHasCondition(hit, "poisoned")).toBe(false);
  });

  test("a monster becomes Stable too, and dies at 0 again once healed", () => {
    const state = withFighter(battleWith("phase_spider", { target: "ogre" }), {
      hp: Hp(10),
    });
    const stable = fighter(afterHit(state, BITE));
    const healed = applyHpHealing(state, stable, 5);
    const { damaged } = resolveHpDamage({
      state,
      target: healed,
      damageAmount: 5,
      damageTypes: ["slashing"],
      deathFailuresAtZeroHp: 1,
    });

    expect(stable.zeroHpLifecycle).toEqual(STABLE);
    expect(stable.deathTime).toBeNull();
    expect(Number(healed.hp)).toBe(5);
    expect(healed.zeroHpLifecycle).toEqual({ policy: "diesAtZeroHp" });
    expect(damaged.zeroHpLifecycle).toEqual({ policy: "diesAtZeroHp" });
    expect(Number(damaged.hp)).toBe(0);
  });

  test("a monster that rolls a 20 on a Death Saving Throw dies at 0 again too", () => {
    const state = withFighter(battleWith("phase_spider", { target: "ogre" }), {
      hp: Hp(10),
    });
    const stable = afterHit(state, BITE);
    const { damaged: dying } = resolveHpDamage({
      state: stable,
      target: fighter(stable),
      damageAmount: 3,
      damageTypes: ["slashing"],
      deathFailuresAtZeroHp: 1,
    });
    const recovered = applyStartTurnDeathSavingThrow(
      {
        ...stable,
        combatants: new Map(stable.combatants).set(fighterId, dying),
      },
      fighterId,
      unmodifiedDeathSavingThrowRoll(d20Roll(20)),
    ).get(fighterId);

    expect(dying.zeroHpLifecycle).toMatchObject({
      deathSaves: { tag: "dying" },
    });
    expect(Number(recovered?.hp)).toBe(1);
    expect(recovered?.zeroHpLifecycle).toEqual({ policy: "diesAtZeroHp" });
  });

  test("a target that already had 0 Hit Points isn't reduced to them", () => {
    const down = withFighter(battleAgainst("phase_spider", 5), {
      hp: Hp(0),
      zeroHpLifecycle: {
        policy: "usesDeathSavingThrows",
        deathSaves: { tag: "stable" },
      },
    });
    const hit = battleAfterAttack({
      state: down,
      attackName: BITE,
      roll: CRITICAL_HIT,
    });

    expect(fighter(hit).zeroHpLifecycle).toEqual({
      policy: "usesDeathSavingThrows",
      deathSaves: { tag: "dying", deathSaves: { successes: 0, failures: 2 } },
    });
    expect(combatantHasCondition(hit, "poisoned")).toBe(false);
  });

  test("healing wakes it, and leaves it Poisoned and Paralyzed", () => {
    const hit = afterHit(battleAgainst("phase_spider", 5), BITE);
    const healed = withFighter(hit, applyHpHealing(hit, fighter(hit), 9));

    expect(Number(fighter(healed).hp)).toBe(9);
    expect(conditionsOf(healed)).toEqual(
      expect.arrayContaining(["poisoned", "paralyzed"]),
    );
    expect(combatantHasCondition(healed, "unconscious")).toBe(false);
  });

  test("damage starts its Death Saving Throws again, and leaves it Paralyzed", () => {
    const hit = afterHit(battleAgainst("phase_spider", 5), BITE);
    const again = battleAfterAttack({
      state: requireResolved(
        endTurn({
          state: requireResolved(endTurn({ state: hit, actorId: goblinId }))
            .state,
          actorId: fighterId,
        }),
      ).state,
      attackName: BITE,
      roll: HIT_WITH_ADVANTAGE,
    });

    expect(fighter(again).zeroHpLifecycle).toMatchObject({
      policy: "usesDeathSavingThrows",
      deathSaves: { tag: "dying" },
    });
    expect(combatantHasCondition(again, "paralyzed")).toBe(true);
  });

  test("ending Poisoned ends Paralyzed, and not the other way round", () => {
    const hit = afterHit(battleAgainst("phase_spider", 5), BITE);

    for (const remove of [
      (condition: "poisoned" | "paralyzed") =>
        battleAfterConditionRemoval(hit, fighterId, condition),
      (condition: "poisoned" | "paralyzed") =>
        battleAfterEndingConditionContributions(hit, fighterId, [condition]),
    ]) {
      expect(conditionsOf(remove("poisoned"))).not.toEqual(
        expect.arrayContaining(["poisoned"]),
      );
      expect(combatantHasCondition(remove("poisoned"), "paralyzed")).toBe(
        false,
      );
      expect(combatantHasCondition(remove("paralyzed"), "poisoned")).toBe(true);
      expect(combatantHasCondition(remove("paralyzed"), "paralyzed")).toBe(
        false,
      );
    }
  });

  test("Immunity keeps the condition away, and Paralyzed needs Poisoned", () => {
    const immuneTo = (condition: "poisoned" | "paralyzed") =>
      afterHit(
        withImmunityTo(battleAgainst("phase_spider", 5), BITE, condition),
        BITE,
      );
    const noPoison = immuneTo("poisoned");
    const noParalysis = immuneTo("paralyzed");

    expect(fighter(noPoison).zeroHpLifecycle).toEqual(STABLE);
    expect(combatantHasCondition(noPoison, "poisoned")).toBe(false);
    expect(combatantHasCondition(noPoison, "paralyzed")).toBe(false);
    expect(fighter(noParalysis).zeroHpLifecycle).toEqual(STABLE);
    expect(combatantHasCondition(noParalysis, "poisoned")).toBe(true);
    expect(combatantHasCondition(noParalysis, "paralyzed")).toBe(false);
  });

  test("it ends Concentration", () => {
    const state = concentrating(battleAgainst("phase_spider", 5), BITE);

    const { subject, fills, result } = rolledAttack({
      state,
      attackName: BITE,
      notation: "static",
    });
    const landed = [...fills, ordinaryDamage(result)];
    const asked = resolveBattleSubject({ state, subject, fills: landed });
    const hit = requireResolved(
      resolveBattleSubject({
        state,
        subject,
        fills: [
          ...landed,
          concentrationSavingThrowFill(
            requireHole(asked, "concentrationSavingThrow"),
            true,
          ),
        ],
      }),
    ).state;

    expect(concentrates(hit)).toBe(false);
  });

  test("Opportunity Attacks and readied attacks do it too", () => {
    const turnOver = requireResolved(
      endTurn({ state: battleAgainst("phase_spider", 5), actorId: goblinId }),
    ).state;

    for (const hit of [
      requireResolved(
        rolledOpportunityAttack({
          state: turnOver,
          attackName: BITE,
          savingThrow: ordinaryDamage,
        }),
      ).state,
      requireResolved(rolledReadiedAttack(turnOver, BITE, [], ordinaryDamage))
        .state,
    ]) {
      expect(fighter(hit).zeroHpLifecycle).toEqual(STABLE);
      expect(combatantHasCondition(hit, "paralyzed")).toBe(true);
    }
  });

  test("Poisoned and Paralyzed end after an hour, and the target stays Stable", () => {
    const roundAfter = (state: BattleState) =>
      [goblinId, fighterId].reduce(
        (battle, actorId) =>
          requireResolved(endTurn({ state: battle, actorId })).state,
        state,
      );
    const afterRounds = (state: BattleState, rounds: number): BattleState =>
      rounds === 0 ? state : afterRounds(roundAfter(state), rounds - 1);
    const almost = afterRounds(
      afterHit(battleAgainst("phase_spider", 5), BITE),
      599,
    );
    expect(conditionsOf(almost)).toEqual(
      expect.arrayContaining(["paralyzed", "poisoned"]),
    );
    const hourLater = afterRounds(almost, 1);
    expect(conditionsOf(hourLater)).toEqual([
      "incapacitated",
      "prone",
      "unconscious",
    ]);
    expect(fighter(hourLater).zeroHpLifecycle).toEqual(STABLE);
  });
});

describe("battle runtime: a hit whose target dies at 0 Hit Points", () => {
  test("the Gibbering Mouther's Bite kills and absorbs the body", () => {
    const hit = afterHit(battleAgainst("gibbering_mouther", 5), BITE);
    const snapshot = snapshotRoundTrip(hit).combatants.find(
      ({ combatantId }) => combatantId === fighterId,
    );

    expect(fighter(hit).zeroHpLifecycle).toMatchObject({
      policy: "usesDeathSavingThrows",
      deathSaves: { tag: "dead" },
    });
    expect(fighter(hit).deathTime).not.toBeNull();
    expect(snapshot?.bodyAbsorbed).toBe(true);
  });

  test("a survivor is only knocked Prone", () => {
    const hit = afterHit(
      battleAgainst("gibbering_mouther", MOUTHER_DAMAGE + 1),
      BITE,
    );

    expect(conditionsOf(hit)).toEqual(["prone"]);
    expect(fighter(hit).bodyAbsorbed).toBeUndefined();
  });

  test("a monster it kills is absorbed as well", () => {
    const state = withFighter(
      battleWith("gibbering_mouther", { target: "ogre" }),
      { hp: Hp(3) },
    );

    expect(fighter(afterHit(state, BITE)).bodyAbsorbed).toBe(true);
  });

  test("a target that was already dying isn't absorbed", () => {
    const down = withFighter(battleAgainst("gibbering_mouther", 5), {
      hp: Hp(0),
      zeroHpLifecycle: {
        policy: "usesDeathSavingThrows",
        deathSaves: { tag: "stable" },
      },
    });

    expect(
      fighter(battleAfterAttack({ state: down, attackName: BITE }))
        .bodyAbsorbed,
    ).toBeUndefined();
  });

  test("Revivify can't reach a creature without a body", () => {
    const session = withKilledCreature(revivifyBattle(), spellTargetId);
    const absorbed = withCreature(session, spellTargetId, (creature) => ({
      ...creature,
      bodyAbsorbed: true,
    }));

    expect(revivableCreatures(session)).toContain(spellTargetId);
    expect(revivableCreatures(absorbed)).not.toContain(spellTargetId);
  });
});

describe("battle runtime: what replaces a drop to 0 Hit Points", () => {
  test.each([
    ["phase_spider", BITE],
    ["vampire_familiar", DAGGER],
    ["gibbering_mouther", BITE],
  ] as const)("a Knock Out answers the %s's %s", (attacker, attackName) => {
    const hit = afterHitWithDisposition(
      battleAgainst(attacker, 5),
      attackName,
      "knockOut",
    );

    expect(Number(fighter(hit).hp)).toBe(1);
    expect(fighter(hit).bodyAbsorbed).toBeUndefined();
    expect(combatantHasCondition(hit, "poisoned")).toBe(false);
  });

  test("Relentless Endurance answers the spider's Bite", () => {
    const hit = afterHitWithDisposition(
      battleAgainst("phase_spider", 5, enduranceSeed()),
      BITE,
      "zeroHitPointReplacement",
    );

    expect(Number(fighter(hit).hp)).toBe(1);
    expect(conditionsOf(hit)).toEqual([]);
  });

  test("it doesn't answer a Bite whose leftover damage kills outright", () => {
    expect(
      dispositionsOffered(
        battleAgainst("phase_spider", 5, { ...enduranceSeed(), maxHp: 12 }),
        BITE,
      ),
    ).not.toContain("zeroHitPointReplacement");
  });

  test("it doesn't answer the mouther's, which kills outright", () => {
    expect(
      dispositionsOffered(
        battleAgainst("gibbering_mouther", 5, enduranceSeed()),
        BITE,
      ),
    ).not.toContain("zeroHitPointReplacement");
  });

  test.each(["phase_spider", "gibbering_mouther"])(
    "Death Ward leaves 1 Hit Point against the %s",
    (attacker) => {
      const clericsTurn = requireResolved(
        endTurn({
          state: battleAgainst(attacker, 60, {}, deathWardClericSeed),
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
      const hit = afterHit(warded, BITE);

      expect(Number(fighter(hit).hp)).toBe(1);
      expect(damageProtections(hit, fighterId)).toEqual([]);
      expect(fighter(hit).bodyAbsorbed).toBeUndefined();
      expect(combatantHasCondition(hit, "poisoned")).toBe(false);
    },
  );
});
