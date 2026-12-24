// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.SEVERED_LIMBS
// RAW: .references/srd-5.2.1/monsters-A-Z.md, "Troll", Loathsome Limbs (4/Day):
// "If the troll ends any turn Bloodied and took 15+ Slashing damage during that
// turn, one of the troll's limbs is severed, falls into the troll's space, and
// becomes a Troll Limb. The limb acts immediately after the troll's turn. The
// troll has 1 Exhaustion level for each missing limb, and it grows replacement
// limbs the next time it regains Hit Points."
// ASSUMPTIONS.md A186 says how this is read.
import {
  currentActing,
  initiativeOrder,
} from "@dnd/shared-algebras/initiative-algebra";
import { statBlockId } from "@dnd/shared/game-facts";
import type { DamageType, StatBlockRecord } from "@dnd/surface/surface/types";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import { Array as Arr, Result } from "effect";
import { describe, expect, test } from "vitest";
import { d20RollModifierTerms } from "./battle-reducer/d20-roll-modifier-terms.ts";
import {
  applyBattleHitPointDamage,
  applyHpHealing,
} from "./battle-reducer/damage-apply.ts";
import { damageTakenByTarget } from "./battle-reducer/damage-helpers.ts";
import type { BattleExhaustionConditionLevel } from "./battle-reducer/exhaustion.ts";
import { effectiveWalkSpeed } from "./battle-reducer/movement-speed.ts";
import { addBattleCombatant } from "./battle-reducer/api-lifecycle.ts";
import { battleAfterTurnSeversLimbs } from "./battle-reducer/severed-limb-combatants.ts";
import { creatureExhaustionLevel } from "./battle-reducer/severed-limbs.ts";
import { battleRuntimeSessionWithState } from "./battle-runtime-context.ts";
import {
  addBattleCombatantRight,
  battleId,
  characterSeed,
  discoverBattleActCandidates,
  endTurn,
  fighterId,
  removeBattleCombatantsRight,
  requireResolved,
  startBattleRight,
  startBattleSessionRight,
  statBlockCatalog,
  statBlockCreatureInit,
} from "./battle-runtime.test-support.ts";
import type { BattleCreatureInit } from "./battle-init.ts";
import { startBattle } from "./battle-start.ts";
import type { BattleState } from "./battle-state-execution.ts";
import {
  castDeathWard,
  deathWardClericSeed,
} from "./death-ward.test-support.ts";
import { spawnedCompanionIdentityIssueFacts } from "./companion-lifecycle-execution.ts";
import { combatantId } from "./identity.ts";
import {
  battleInitializationIssueLeaves,
  endBattleRuntimeTurn,
  restoreBattleRuntimeContinuation,
  retainBattleRuntimeContinuation,
} from "./index.ts";
import {
  battleStateWithHitPointsForTest,
  battleStateWithStatBlockMechanicsForTest,
} from "./magic-resistance.test-support.ts";
import { battleCreaturePresentationDisplayName } from "./stat-block-presentation.ts";
import { requireCombatant } from "./unit-profile-admission-creature-fixture.test-support.ts";
import { zeroHpLifecycleIsTerminal } from "./zero-hp-lifecycle.ts";

const trollId = combatantId("combatant:troll");
const lastId = combatantId("combatant:last");
const limbId = (ordinal: number) =>
  combatantId(`${trollId}-severed-limb-${ordinal}`);
const statBlock = (name: string) =>
  assertStatBlockForTest(statBlockCatalog, statBlockId(`stat_block_${name}`));

const trollInit = (
  input: {
    readonly currentHp?: number;
    readonly tempHp?: number;
    readonly exhaustionLevel?: BattleExhaustionConditionLevel;
  } = {},
) => {
  const { exhaustionLevel, ...hitPoints } = input;
  return {
    ...statBlockCreatureInit({
      combatantId: trollId,
      statBlock: statBlock("troll"),
      initiative: 10,
      currentHp: 40,
      ...hitPoints,
    }),
    ...(exhaustionLevel === undefined ? {} : { exhaustionLevel }),
  };
};

/** The Fighter's turn, then the troll's (at 40 of its 94 Hit Points), then a Goblin's. */
const battleInput = (
  input: Parameters<typeof trollInit>[0] = {},
): Parameters<typeof startBattleRight>[0] => ({
  battleId: battleId("battle:severed-limbs"),
  combatants: [
    characterSeed({ initiative: 20 }),
    trollInit(input),
    statBlockCreatureInit({ combatantId: lastId, initiative: 10 }),
  ],
});
const battle = (input: Parameters<typeof trollInit>[0] = {}) =>
  startBattleRight(battleInput(input));

const troll = (state: BattleState) => requireCombatant(state, trollId);
const order = (state: BattleState) => initiativeOrder(state.initiative);
const limbs = (state: BattleState) =>
  order(state).filter((id) => id.includes("severed-limb"));
const currentActor = (state: BattleState) => currentActing(state.initiative);
const exhaustion = (state: BattleState) =>
  Number(creatureExhaustionLevel(troll(state)));

function damaged(
  state: BattleState,
  damage: Partial<Record<DamageType, number>>,
): BattleState {
  const target = troll(state);
  return applyBattleHitPointDamage({
    state,
    target,
    ...damageTakenByTarget(
      state,
      target,
      new Map(Object.entries(damage) as [DamageType, number][]),
    ),
    deathFailuresAtZeroHp: 1,
    saveGatedConditionDamageRepeatSave: { kind: "noRepeatSave" },
  });
}

function healed(state: BattleState, amount: number): BattleState {
  return {
    ...state,
    combatants: new Map(state.combatants).set(
      trollId,
      applyHpHealing(state, troll(state), amount),
    ),
  };
}

const endCurrentTurn = (state: BattleState): BattleState =>
  requireResolved(endTurn({ state, actorId: currentActor(state) })).state;
const endTurnsUntil = (
  state: BattleState,
  actorId: typeof trollId,
): BattleState => {
  const next = endCurrentTurn(state);
  return currentActor(next) === actorId ? next : endTurnsUntil(next, actorId);
};
/** A limb off on each of so many turns, the troll at 40 Hit Points on each. */
const severedOn = (state: BattleState, turns: number): BattleState =>
  Array.from({ length: turns }).reduce<BattleState>(
    (battleSoFar) =>
      endCurrentTurn(
        damaged(battleStateWithHitPointsForTest(battleSoFar, trollId, 40), {
          slashing: 15,
        }),
      ),
    state,
  );

describe("a troll that ends a turn Bloodied", () => {
  test("loses a limb on another's turn, and the limb acts after the troll", () => {
    const after = endCurrentTurn(damaged(battle(), { slashing: 15 }));
    expect(order(after)).toEqual([fighterId, trollId, limbId(1), lastId]);
    expect(currentActor(after)).toBe(trollId);
    const limb = requireCombatant(after, limbId(1));
    expect(limb.origin).toMatchObject({ statBlockId: "stat_block_troll_limb" });
    expect([limb.hp, limb.maxHp, limb.reactionAvailable]).toEqual([
      14,
      14,
      true,
    ]);
    const limbsTurn = endCurrentTurn(after);
    expect(currentActor(limbsTurn)).toBe(limbId(1));
    expect(
      discoverBattleActCandidates(limbsTurn).some(
        ({ subject }) =>
          subject.tag === "action" && subject.actorId === limbId(1),
      ),
    ).toBe(true);
    expect(currentActor(endCurrentTurn(limbsTurn))).toBe(lastId);
  });

  test("loses one on its own turn, and the limb takes the next", () => {
    const trollsTurn = endCurrentTurn(battle({ currentHp: 20 }));
    const after = endCurrentTurn(damaged(trollsTurn, { slashing: 15 }));
    expect(limbs(after)).toEqual([limbId(1)]);
    expect(currentActor(after)).toBe(limbId(1));
  });

  test.each([
    { why: "two hits that add up", damage: [{ slashing: 7 }, { slashing: 8 }] },
    { why: "one hit with other damage", damage: [{ slashing: 15, cold: 3 }] },
    { why: "a hit that also takes it to 0", damage: [{ slashing: 60 }] },
  ])("loses one after $why", ({ damage }) => {
    const hit = damage.reduce(damaged, battle());
    expect(limbs(endCurrentTurn(hit))).toEqual([limbId(1)]);
  });

  test.each([
    { why: "14 Slashing damage", damage: [{ slashing: 14 }] },
    { why: "too little of it", damage: [{ slashing: 14, cold: 10 }] },
    { why: "other damage", damage: [{ piercing: 30 }] },
    { why: "no damage", damage: [] },
  ])("loses none after $why", ({ damage }) => {
    const hit = damage.reduce(damaged, battle());
    expect(limbs(endCurrentTurn(hit))).toEqual([]);
  });

  test("counts what Temporary Hit Points take, and not what Resistance does", () => {
    const covered = damaged(battle({ tempHp: 15 }), { slashing: 15 });
    expect(troll(covered).hp).toBe(40);
    expect(limbs(endCurrentTurn(covered))).toEqual([limbId(1)]);

    const resistant = battleStateWithStatBlockMechanicsForTest(
      battle(),
      trollId,
      { resistances: ["slashing"] },
    );
    expect(limbs(endCurrentTurn(damaged(resistant, { slashing: 29 })))).toEqual(
      [],
    );
    expect(limbs(endCurrentTurn(damaged(resistant, { slashing: 30 })))).toEqual(
      [limbId(1)],
    );
  });

  test("counts each turn's damage by itself", () => {
    const first = endCurrentTurn(damaged(battle(), { slashing: 14 }));
    const second = endCurrentTurn(damaged(first, { slashing: 14 }));
    expect(limbs(second)).toEqual([]);
  });

  test("loses one a turn, however much damage it took", () => {
    const after = endCurrentTurn(damaged(battle(), { slashing: 35 }));
    expect(limbs(after)).toEqual([limbId(1)]);
  });
});

describe("a troll that isn't Bloodied as the turn ends", () => {
  test("keeps its limbs, though Bloodied during it", () => {
    const whole = damaged(battle({ currentHp: 94 }), { slashing: 46 });
    expect(limbs(endCurrentTurn(whole))).toEqual([]);
    const recovered = healed(damaged(battle(), { slashing: 15 }), 60);
    expect(limbs(endCurrentTurn(recovered))).toEqual([]);
  });

  test("loses one when it has just become so", () => {
    const half = damaged(battle({ currentHp: 94 }), { slashing: 47 });
    expect(limbs(endCurrentTurn(half))).toEqual([limbId(1)]);
  });
});

describe("several limbs", () => {
  test("come off at most four times, the newest acting first", () => {
    // The Fighter's turn, the troll's, and those of the limbs.
    const four = severedOn(battle(), 4);
    expect(new Set(limbs(four))).toEqual(
      new Set([1, 2, 3, 4].map((ordinal) => limbId(ordinal))),
    );
    expect(order(four).slice(0, 3)).toEqual([fighterId, trollId, limbId(4)]);
    expect(limbs(severedOn(four, 2))).toHaveLength(4);
  });

  test.each([
    { name: "before the troll", trollFirst: false },
    { name: "after it", trollFirst: true },
  ])("keep their ids from a creature that joins $name", ({ trollFirst }) => {
    const namesake = statBlockCreatureInit({
      combatantId: limbId(4),
      initiative: 1,
    });
    const started = startBattle({
      battleId: battleId("battle:severed-limb-id"),
      combatants: trollFirst
        ? [trollInit(), namesake]
        : [namesake, trollInit()],
    });
    if (Result.isSuccess(started)) throw new Error("Expected a refusal.");
    expect(battleInitializationIssueLeaves(started.failure)).toMatchObject([
      { kind: "duplicateCombatantId", combatantId: limbId(4) },
    ]);
  });
});

describe("the ids of a troll's limbs, during a battle", () => {
  const refusedId = (state: BattleState, combatant: BattleCreatureInit) => {
    const added = addBattleCombatant({ state, combatant });
    if (Result.isSuccess(added)) throw new Error("Expected a refusal.");
    return battleInitializationIssueLeaves(added.failure);
  };
  const duplicate = (id: typeof trollId) => [
    { kind: "duplicateCombatantId", combatantId: id },
  ];
  const namesake = statBlockCreatureInit({
    combatantId: limbId(2),
    initiative: 1,
  });
  const withoutTroll = startBattleRight({
    battleId: battleId("battle:troll-joins"),
    combatants: [characterSeed({ initiative: 20 }), namesake],
  });

  test("are kept from a creature that joins, and from a familiar", () => {
    const state = battle();
    expect(refusedId(state, namesake)).toMatchObject(duplicate(limbId(2)));
    expect(
      spawnedCompanionIdentityIssueFacts(state, fighterId, limbId(2)),
    ).toEqual({ tag: "ordinaryCombatantCollision", familiarId: limbId(2) });
  });

  test("keep out a troll that joins when a combatant has one", () => {
    expect(refusedId(withoutTroll, trollInit())).toMatchObject(
      duplicate(limbId(2)),
    );
  });

  test("keep out a troll that joins when a combatant that left had one", () => {
    const left = removeBattleCombatantsRight({
      state: endCurrentTurn(damaged(battle(), { slashing: 15 })),
      combatantIds: [trollId, limbId(1)],
    });
    expect(refusedId(left, trollInit())).toMatchObject(duplicate(limbId(1)));
  });

  test("let a troll back in that left with all its limbs", () => {
    const left = removeBattleCombatantsRight({
      state: battle(),
      combatantIds: [trollId],
    });
    const back = addBattleCombatantRight({
      state: left,
      combatant: trollInit(),
    });
    expect(limbs(endCurrentTurn(damaged(back, { slashing: 15 })))).toEqual([
      limbId(1),
    ]);
  });
});

describe("missing limbs", () => {
  test("bring 1 Exhaustion level each, on top of what the troll has", () => {
    const hit = { slashing: 15, fire: 1 };
    const one = endCurrentTurn(damaged(battle(), hit));
    expect(exhaustion(one)).toBe(1);
    expect(
      d20RollModifierTerms(troll(one), { kind: "attack_roll" }),
    ).toContainEqual({
      source: "exhaustion",
      delta: { kind: "fixedNumber", sign: "-", amount: 2 },
    });
    expect(effectiveWalkSpeed(one, troll(one))).toBe(25);
    const weary = damaged(battle({ exhaustionLevel: 2 }), hit);
    expect(exhaustion(endCurrentTurn(weary))).toBe(3);
  });

  test("grow back when it regains Hit Points, and their limbs live on", () => {
    const one = endCurrentTurn(damaged(battle(), { slashing: 15 }));
    // The troll regenerated as its turn started.
    expect([troll(one).hp, exhaustion(one)]).toEqual([40, 0]);
    expect(limbs(one)).toEqual([limbId(1)]);

    const burned = endCurrentTurn(damaged(battle(), { slashing: 15, fire: 1 }));
    expect([troll(burned).hp, exhaustion(burned)]).toEqual([24, 1]);
    const cured = healed(burned, 1);
    expect(exhaustion(cured)).toBe(0);
    expect(effectiveWalkSpeed(cured, troll(cured))).toBe(30);
    const nextRound = endTurnsUntil(burned, trollId);
    expect([troll(nextRound).hp, exhaustion(nextRound)]).toEqual([39, 0]);
  });

  test("that grew back still count toward its four", () => {
    const four = [1, 2, 3, 4].reduce(
      (state) => healed(severedOn(state, 1), 1),
      battle(),
    );
    expect(exhaustion(four)).toBe(0);
    expect(limbs(severedOn(four, 1))).toHaveLength(4);
  });

  test("don't grow back when it has all its Hit Points", () => {
    const one = battleStateWithHitPointsForTest(
      endCurrentTurn(damaged(battle(), { slashing: 15, fire: 1 })),
      trollId,
      94,
    );
    expect(exhaustion(healed(one, 5))).toBe(1);
  });

  // ASSUMPTIONS.md A161: what kills a troll leaves it at 0 Hit Points until its
  // turn starts, and it lives on if it regenerates then.
  test.each([
    { damage: { slashing: 15 }, hp: 15, level: 5, dead: false },
    { damage: { slashing: 15, fire: 1 }, hp: 0, level: 5, dead: true },
  ])(
    "take it to 0 Hit Points at 6 levels: after $damage it has $hp as its turn starts",
    ({ damage, hp, level, dead }) => {
      const state = battle({ exhaustionLevel: 5 });
      const after = endCurrentTurn(damaged(state, damage));
      expect([
        troll(after).hp,
        exhaustion(after),
        zeroHpLifecycleIsTerminal(troll(after)),
      ]).toEqual([hp, level, dead]);
      expect(limbs(after)).toEqual([limbId(1)]);
    },
  );

  test("leave it at 5 when Death Ward keeps it alive", () => {
    const clericId = combatantId("combatant:cleric");
    const [, monster] = battleInput({ exhaustionLevel: 5 }).combatants;
    if (monster === undefined) throw new Error("Expected the troll.");
    const cleric = deathWardClericSeed({
      combatantId: clericId,
      initiative: 20,
    });
    const warded = castDeathWard(
      startBattleRight({
        battleId: battleId("battle:severed-limb-death-ward"),
        combatants: [cleric, monster],
      }),
      clericId,
      trollId,
    ).state;
    const after = endCurrentTurn(damaged(warded, { slashing: 15, fire: 1 }));
    expect([troll(after).hp, exhaustion(after)]).toEqual([24, 5]);
    expect(zeroHpLifecycleIsTerminal(troll(after))).toBe(false);
    expect(troll(after).activeEffects).toEqual([]);
  });
});

describe("a troll at 0 Hit Points", () => {
  test("loses a limb while it lives", () => {
    const down = damaged(battle({ currentHp: 0 }), { slashing: 15 });
    expect(limbs(endCurrentTurn(down))).toEqual([limbId(1)]);
  });

  test("loses none once dead", () => {
    const burned = damaged(battle({ currentHp: 0 }), { fire: 1 });
    // It dies as its turn starts, which passes to the Goblin.
    const died = damaged(endCurrentTurn(burned), { slashing: 15 });
    expect(zeroHpLifecycleIsTerminal(troll(died))).toBe(true);
    expect(limbs(battleAfterTurnSeversLimbs(died))).toEqual([]);
  });
});

describe("a battle with a severed limb", () => {
  test("is saved and loaded, with what the limb shows", () => {
    const started = startBattleSessionRight(battleInput());
    const load = (session: typeof started) =>
      Result.getOrThrow(
        restoreBattleRuntimeContinuation(
          structuredClone(
            Result.getOrThrow(retainBattleRuntimeContinuation(session, null)),
          ),
        ),
      ).session;
    const hit = load(
      battleRuntimeSessionWithState(
        started,
        damaged(started.state, { slashing: 15 }),
      ),
    );
    const ended = endBattleRuntimeTurn({ session: hit, actorId: fighterId });
    if (ended.tag !== "resolved") throw new Error("Expected the turn to end.");
    const loaded = load(ended.session);
    expect(loaded.state).toEqual(ended.session.state);
    expect(limbs(loaded.state)).toEqual([limbId(1)]);
    expect(
      battleCreaturePresentationDisplayName(
        loaded.state,
        loaded.context,
        limbId(1),
      ),
    ).toBe("Troll Limb");
    expect(limbs(severedOn(loaded.state, 1))).toHaveLength(2);
  });
});

describe("the Stat Block the limbs become", () => {
  /** What starting a battle with a troll whose limbs become this says of it. */
  const constraints = (
    given: string | undefined,
    trollRecord = statBlock("troll"),
  ) => {
    const { severedLimbStatBlock: _, ...without } = statBlockCreatureInit({
      combatantId: trollId,
      statBlock: trollRecord,
      initiative: 10,
    });
    const started = startBattle({
      battleId: battleId("battle:severed-limb-stat-block"),
      combatants: [
        given === undefined
          ? without
          : { ...without, severedLimbStatBlock: statBlock(given) },
      ],
    });
    return Result.isSuccess(started)
      ? []
      : battleInitializationIssueLeaves(started.failure).map((leaf) =>
          "constraint" in leaf ? leaf.constraint : leaf,
        );
  };
  const trollWithLimb = (name: string): StatBlockRecord => {
    const record = statBlock("troll");
    const { traits } = record.statBlock;
    if (traits === undefined) throw new Error("Expected the troll's traits.");
    return {
      ...record,
      statBlock: {
        ...record.statBlock,
        traits: Arr.map(traits, (trait) =>
          trait.effect?.kind ===
          "bloodied_creature_loses_limb_at_turn_end_after_damage"
            ? {
                ...trait,
                effect: {
                  ...trait.effect,
                  limbStatBlockId: statBlock(name).id,
                },
              }
            : trait,
        ),
      },
    };
  };

  test("starts the battle when it is the one the troll names", () => {
    expect(constraints("troll_limb")).toEqual([]);
  });

  test.each([undefined, "oni"])("is refused when it is %s", (given) => {
    expect(constraints(given)).toEqual(["severedLimbStatBlockRequired"]);
  });

  test.each(["oni", "goblin_warrior"])(
    "is refused when it casts spells or shoots, as %s does",
    (name) => {
      expect(constraints(name, trollWithLimb(name))).toEqual([
        "severedLimbStatBlockSupported",
      ]);
    },
  );

  test("is the one that is reported when it can't be read", () => {
    const started = startBattle({
      battleId: battleId("battle:unreadable-severed-limb"),
      combatants: [
        { ...trollInit(), severedLimbStatBlock: statBlock("knight") },
      ],
    });
    expect(started).toMatchObject({
      failure: {
        tag: "statBlockProjectionFailure",
        failure: { reason: "nonLiteralSize" },
        ownerPath: ["initialCombatants", 0, "severedLimbStatBlock"],
      },
    });
  });

  test("is of no use to a creature that keeps its limbs", () => {
    expect(constraints("oni", statBlock("troll_limb"))).toEqual([]);
  });
});
