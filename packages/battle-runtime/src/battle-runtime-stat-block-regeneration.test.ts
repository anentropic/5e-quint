// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.REGENERATION
// RAW: .references/srd-5.2.1/monsters-A-Z.md:
// - "Oni", Regeneration: "The oni regains 10 Hit Points at the start of each of
//   its turns if it has at least 1 Hit Point." The Shield Guardian's is the same.
// - "Troll", Regeneration: "The troll regains 15 Hit Points at the start of each
//   of its turns. If the troll takes Acid or Fire damage, this trait doesn't
//   function on the troll's next turn. The troll dies only if it starts its turn
//   with 0 Hit Points and doesn't regenerate." The Troll Limb regains 5.
// ASSUMPTIONS.md A161 says how these are read.
import { elapsedTimeTicks } from "@dnd/shared-algebras/elapsed-time-algebra";
import { statBlockId } from "@dnd/shared/game-facts";
import { difficultyClass, Round } from "@dnd/shared/types";
import type { DamageType } from "@dnd/surface/surface/types";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import { describe, expect, test } from "vitest";
import { battleStateWithRecordedDeaths } from "./battle-reducer/creature-death.ts";
import { applyBattleHitPointDamage } from "./battle-reducer/damage-apply.ts";
import { damageTakenByTarget } from "./battle-reducer/damage-helpers.ts";
import { effectiveHitPointMaximum } from "./battle-reducer/hit-point-maximum.ts";
import type { BattleFill, BattleState } from "./battle-state-execution.ts";
import {
  assertBattleSnapshotCodecRoundTripForTest,
  battleEffectExecutionRefForTest,
  battleId,
  battleProcedureExecutionRefForTest,
  characterSeed,
  discoverBattleActCandidates,
  endTurn,
  fighterId,
  requireHole,
  requireResolved,
  resolveBattleSubject,
  snapshotBattle,
  startBattleRight,
  statBlockCatalog,
  statBlockCreatureInit,
} from "./battle-runtime.test-support.ts";
import { combatantId } from "./identity.ts";
import { battleStateWithLowLevelSourceOwnedEffectOccurrenceForTest } from "./low-level-effect-occurrence.test-support.ts";
import { battleStateWithStatBlockMechanicsForTest } from "./magic-resistance.test-support.ts";
import {
  castRevivify,
  revivableCreatures,
  revivifyBattle,
  withCreature,
  withState,
} from "./revivify.test-support.ts";
import { spellTargetId } from "./unit-profile-admission-catalog.test-support.ts";
import {
  damageRollFillWithGroups,
  requireCombatant,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import { savingThrowOutcomeFill } from "./unit-profile-admission-spell-fill.test-support.ts";
import { zeroHpLifecycleIsTerminal } from "./zero-hp-lifecycle.ts";

const monsterId = combatantId("combatant:regenerating");
const statBlock = (id: string) =>
  assertStatBlockForTest(statBlockCatalog, statBlockId(id));

/** The Fighter's turn first, then the monster's. */
const battle = (
  statBlockName: "oni" | "shield_guardian" | "troll" | "troll_limb",
  hitPoints: { readonly currentHp?: number; readonly tempHp?: number } = {},
) =>
  startBattleRight({
    battleId: battleId("battle:regeneration"),
    combatants: [
      characterSeed({ initiative: 20 }),
      statBlockCreatureInit({
        combatantId: monsterId,
        statBlock: statBlock(`stat_block_${statBlockName}`),
        initiative: 10,
        ...hitPoints,
      }),
    ],
  });

const monster = (state: BattleState) => requireCombatant(state, monsterId);
const hitPoints = (state: BattleState) => Number(monster(state).hp);
const isDead = (state: BattleState) =>
  zeroHpLifecycleIsTerminal(monster(state));
const isUnconscious = (state: BattleState) =>
  snapshotBattle(state)
    .combatants.find((creature) => creature.combatantId === monsterId)
    ?.conditions.includes("unconscious");

function takeDamage(
  state: BattleState,
  damageAmount: number,
  // Not Slashing, which severs a troll's limbs.
  damageType: DamageType = "bludgeoning",
  extra: Pick<
    Parameters<typeof applyBattleHitPointDamage>[0],
    "hitPointMaximumDecrease"
  > = {},
): BattleState {
  const target = monster(state);
  return applyBattleHitPointDamage({
    state,
    target,
    ...damageTakenByTarget(
      state,
      target,
      new Map([[damageType, damageAmount]]),
    ),
    deathFailuresAtZeroHp: 1,
    saveGatedConditionDamageRepeatSave: { kind: "noRepeatSave" },
    ...extra,
  });
}

const endTurnOf = (
  state: BattleState,
  actorId: typeof fighterId | typeof monsterId,
) => requireResolved(endTurn({ state, actorId })).state;
const startMonsterTurn = (state: BattleState) => endTurnOf(state, fighterId);
/** The monster's turn ends, and the Fighter's after it. */
const startItsNextTurn = (state: BattleState) =>
  startMonsterTurn(endTurnOf(state, monsterId));

function withoutHealing(state: BattleState): BattleState {
  const creature = monster(state);
  return {
    ...state,
    combatants: new Map(state.combatants).set(monsterId, {
      ...creature,
      activeEffects: [
        ...creature.activeEffects,
        {
          kind: "hitPointRegainPrevented",
          effectRef: battleEffectExecutionRefForTest("regain-prevented"),
          sourceProcedureRef: battleProcedureExecutionRefForTest(
            "regain-prevented-source",
          ),
          sourceCombatantId: fighterId,
          expiresAt: { kind: "concentration", combatantId: fighterId },
        },
      ],
    }),
  };
}

describe("Regeneration with at least 1 Hit Point", () => {
  test.each([
    { name: "oni", currentHp: 50, after: 60 },
    { name: "oni", currentHp: 1, after: 11 },
    { name: "oni", currentHp: 115, after: 119 },
    { name: "shield_guardian", currentHp: 50, after: 60 },
    { name: "troll", currentHp: 50, after: 65 },
    { name: "troll_limb", currentHp: 5, after: 10 },
  ] as const)(
    "$name with $currentHp Hit Points has $after as its turn starts",
    ({ name, currentHp, after }) => {
      expect(hitPoints(startMonsterTurn(battle(name, { currentHp })))).toBe(
        after,
      );
    },
  );

  test("each of its turns, and no other creature's", () => {
    const first = startMonsterTurn(battle("oni", { currentHp: 50 }));
    const fightersTurn = endTurnOf(first, monsterId);
    expect(hitPoints(fightersTurn)).toBe(60);
    expect(hitPoints(startMonsterTurn(fightersTurn))).toBe(70);
  });

  test("none while it can't regain any", () => {
    const state = withoutHealing(battle("troll", { currentHp: 50 }));
    expect(hitPoints(startMonsterTurn(state))).toBe(50);
  });

  test("an oni that drops to 0 Hit Points dies at once", () => {
    expect(isDead(takeDamage(battle("oni", { currentHp: 5 }), 5))).toBe(true);
  });
});

describe("Acid or Fire damage", () => {
  test.each(["acid", "fire"] as const)(
    "%s stops a troll's Regeneration on its next turn only",
    (damageType) => {
      const burned = takeDamage(
        battle("troll", { currentHp: 50 }),
        1,
        damageType,
      );
      const stopped = startMonsterTurn(burned);
      expect(hitPoints(stopped)).toBe(49);
      expect(hitPoints(startItsNextTurn(stopped))).toBe(64);
    },
  );

  test("what it takes on its own turn counts for the one after", () => {
    const ownTurn = startMonsterTurn(battle("troll", { currentHp: 30 }));
    const burned = takeDamage(ownTurn, 5, "fire");
    expect(hitPoints(startItsNextTurn(burned))).toBe(40);
  });

  test("other damage doesn't stop it", () => {
    const hit = takeDamage(battle("troll", { currentHp: 50 }), 20, "cold");
    expect(hitPoints(startMonsterTurn(hit))).toBe(45);
  });

  test("damage its Temporary Hit Points take stops it", () => {
    const burned = takeDamage(
      battle("troll", { currentHp: 50, tempHp: 10 }),
      5,
      "acid",
    );
    expect(hitPoints(startMonsterTurn(burned))).toBe(50);
  });

  test("damage it is immune to doesn't", () => {
    const immune = battleStateWithStatBlockMechanicsForTest(
      battle("troll", { currentHp: 50 }),
      monsterId,
      { immunities: { damageTypes: ["fire"], conditions: [] } },
    );
    expect(hitPoints(startMonsterTurn(takeDamage(immune, 30, "fire")))).toBe(
      65,
    );
  });

  test("an oni regenerates after it", () => {
    const burned = takeDamage(battle("oni", { currentHp: 50 }), 10, "fire");
    expect(hitPoints(startMonsterTurn(burned))).toBe(50);
  });
});

describe("a troll at 0 Hit Points", () => {
  const down = (damageAmount = 50, damageType: DamageType = "bludgeoning") =>
    takeDamage(battle("troll", { currentHp: 50 }), damageAmount, damageType);

  test.each([50, 1000])(
    "is Unconscious and alive after %i damage",
    (damageAmount) => {
      const state = down(damageAmount);
      expect([hitPoints(state), isDead(state), isUnconscious(state)]).toEqual([
        0,
        false,
        true,
      ]);
      assertBattleSnapshotCodecRoundTripForTest(snapshotBattle(state));
    },
  );

  test("stays alive whatever more it takes", () => {
    const state = takeDamage(takeDamage(down(), 200), 200);
    expect(isDead(state)).toBe(false);
    expect(hitPoints(startMonsterTurn(state))).toBe(15);
  });

  test("regenerates as its turn starts, conscious again", () => {
    const state = startMonsterTurn(down());
    expect([hitPoints(state), isDead(state), isUnconscious(state)]).toEqual([
      15,
      false,
      false,
    ]);
    expect(
      discoverBattleActCandidates(state).some(
        ({ subject }) => subject.tag === "action",
      ),
    ).toBe(true);
  });

  test.each([
    { why: "Fire damage", state: () => down(50, "fire") },
    {
      why: "Acid damage while it lies there",
      state: () => takeDamage(down(), 1, "acid"),
    },
    {
      why: "an effect that keeps it from regaining Hit Points",
      state: () => withoutHealing(down()),
    },
  ])("dies as its turn starts after $why", ({ state }) => {
    const before = state();
    expect(isDead(before)).toBe(false);
    const died = startMonsterTurn(before);
    expect([hitPoints(died), isDead(died)]).toEqual([0, true]);
    expect(monster(died).deathTime).toMatchObject({ actorId: monsterId });
    // Its turn passes to the next creature.
    expect(snapshotBattle(died)).toMatchObject({
      currentActorId: fighterId,
      round: 2,
    });

    // It takes no more turns, and nothing brings it back.
    const { state: fightersTurn } = requireResolved(
      resolveBattleSubject({
        state: died,
        subject: {
          tag: "runtimeCommand",
          actorId: fighterId,
          command: "startTurn",
        },
        fills: [],
      }),
    );
    const later = endTurnOf(fightersTurn, fighterId);
    expect(snapshotBattle(later)).toMatchObject({
      currentActorId: fighterId,
      round: 3,
    });
    expect([hitPoints(later), isDead(later)]).toEqual([0, true]);
  });

  test("a drain that takes its maximum to 0 kills it as its turn starts", () => {
    const whole = battle("troll");
    const drained = takeDamage(whole, hitPoints(whole), "necrotic", {
      hitPointMaximumDecrease: { damageTaken: hitPoints(whole), floor: 0 },
    });
    expect([
      Number(effectiveHitPointMaximum(monster(drained))),
      isDead(drained),
      isUnconscious(drained),
    ]).toEqual([0, false, true]);
    const died = startMonsterTurn(drained);
    expect([hitPoints(died), isDead(died)]).toEqual([0, true]);
  });

  test.each([
    { damageType: "slashing", after: 5, dead: false },
    { damageType: "acid", after: 0, dead: true },
    { damageType: "fire", after: 0, dead: true },
  ] as const)(
    "a Troll Limb downed by $damageType damage has $after as its turn starts",
    ({ damageType, after, dead }) => {
      const limb = takeDamage(
        battle("troll_limb", { currentHp: 5 }),
        5,
        damageType,
      );
      expect([isDead(limb), isUnconscious(limb)]).toEqual([false, true]);
      const started = startMonsterTurn(limb);
      expect([hitPoints(started), isDead(started)]).toEqual([after, dead]);
    },
  );

  test("one that died there is saved as dead", () => {
    const died = snapshotBattle(startMonsterTurn(down(50, "fire")));
    assertBattleSnapshotCodecRoundTripForTest(died);
    expect(
      died.combatants.find((creature) => creature.combatantId === monsterId),
    ).toMatchObject({
      zeroHpLifecycle: { policy: "diesAtTurnStartAtZeroHp", dead: true },
    });
  });

  test("starts a battle Unconscious, and regenerates", () => {
    const state = battle("troll", { currentHp: 0 });
    expect([isDead(state), isUnconscious(state)]).toEqual([false, true]);
    expect(hitPoints(startMonsterTurn(state))).toBe(15);
  });
});

describe("in the order its controller chooses", () => {
  /** A creature at 5 Hit Points that takes 10 Fire or Cold damage as its turn starts. */
  const withStartDamage = (
    damageType: "fire" | "cold",
    name: "troll" | "oni" = "troll",
  ) =>
    battleStateWithLowLevelSourceOwnedEffectOccurrenceForTest({
      state: battle(name, { currentHp: 5 }),
      sourceCombatantId: fighterId,
      ownerId: monsterId,
      effect: {
        kind: "spellTurnStartDamageAndSave",
        source: "turnBoundaryEffectLifecycle",
        damage: { expr: { dice: 1, dieSize: 10 }, damageType },
        save: {
          ability: "con",
          dc: { kind: "fixed", dc: difficultyClass(12) },
          successEnds: "spell",
        },
        castOn: { actorId: fighterId, round: Round(1) },
        expiresAt: { kind: "duration", durationTicks: elapsedTimeTicks(600) },
      },
    }).state;

  function startTurnInOrder(
    state: BattleState,
    first: "regeneration" | "spellTurnStartDamageAndSave",
    saveSucceeds = false,
  ): BattleState {
    const pending = endTurn({ state, actorId: fighterId });
    const orderHole = requireHole(pending, "startTurnOccurrenceOrder");
    const [one, two] = orderHole.occurrences;
    expect(orderHole.occurrences.map(({ kind }) => kind)).toEqual([
      "regeneration",
      "spellTurnStartDamageAndSave",
    ]);
    const order = {
      kind: "startTurnOccurrenceOrder" as const,
      holeId: orderHole.holeId,
      value: {
        occurrenceIds:
          first === "regeneration"
            ? ([one.occurrenceId, two.occurrenceId] as const)
            : ([two.occurrenceId, one.occurrenceId] as const),
      },
    };
    const startWith = (fills: readonly BattleFill[]) =>
      endTurn({ state, actorId: fighterId, fills });
    const rolled = startWith([order]);
    const damage = damageRollFillWithGroups(requireHole(rolled, "rolledDice"), [
      [10],
    ]);
    const save = savingThrowOutcomeFill(
      requireHole(startWith([order, damage]), "savingThrowOutcome"),
      [
        saveSucceeds
          ? { targetId: monsterId, succeeded: true }
          : { targetId: monsterId, succeeded: false, withoutRoll: true },
      ],
    );
    return requireResolved(startWith([order, damage, save])).state;
  }

  test("Regeneration first, and then the damage", () => {
    const state = startTurnInOrder(withStartDamage("cold"), "regeneration");
    expect([hitPoints(state), isDead(state)]).toEqual([10, false]);
  });

  test("the damage first, and then it regenerates from 0", () => {
    const state = startTurnInOrder(
      withStartDamage("cold"),
      "spellTurnStartDamageAndSave",
    );
    expect([hitPoints(state), isDead(state)]).toEqual([15, false]);
  });

  test("Fire damage as its turn starts stops the next turn's, not this one's", () => {
    const state = startTurnInOrder(
      withStartDamage("fire"),
      "spellTurnStartDamageAndSave",
      true,
    );
    expect(hitPoints(state)).toBe(15);
    const nextTurn = startItsNextTurn(state);
    expect(hitPoints(nextTurn)).toBe(15);
    expect(hitPoints(startItsNextTurn(nextTurn))).toBe(30);
  });

  test("an oni the damage kills first regains nothing", () => {
    const state = startTurnInOrder(
      withStartDamage("cold", "oni"),
      "spellTurnStartDamageAndSave",
    );
    expect([hitPoints(state), isDead(state)]).toEqual([0, true]);
  });
});

describe("returned to life", () => {
  test("a dead troll can be revived, one that only lies there can't", () => {
    const session = revivifyBattle({
      targetStatBlock: statBlock("stat_block_troll"),
    });
    const target = requireCombatant(session.state, spellTargetId);
    const fallen = withState(
      session,
      applyBattleHitPointDamage({
        state: session.state,
        target,
        damageAmount: Number(target.hp),
        absorbedDamage: 0,
        damageByType: new Map([["fire", Number(target.hp)]]),
        deathFailuresAtZeroHp: 1,
        saveGatedConditionDamageRepeatSave: { kind: "noRepeatSave" },
      }),
    );
    expect(revivableCreatures(fallen)).not.toContain(spellTargetId);

    const dead = withState(
      fallen,
      battleStateWithRecordedDeaths(
        withCreature(fallen, spellTargetId, (creature) => ({
          ...creature,
          zeroHpLifecycle: { policy: "diesAtTurnStartAtZeroHp", dead: true },
        })).state,
      ),
    );
    expect(revivableCreatures(dead)).toContain(spellTargetId);
    const revived = requireCombatant(
      castRevivify(dead, spellTargetId).state,
      spellTargetId,
    );
    expect(Number(revived.hp)).toBe(1);
    expect(revived.zeroHpLifecycle).toEqual({
      policy: "diesAtTurnStartAtZeroHp",
      dead: false,
    });
  });
});
