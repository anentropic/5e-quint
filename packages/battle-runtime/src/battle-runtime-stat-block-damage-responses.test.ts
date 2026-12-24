// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.DAMAGE_ABSORPTION
// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.PENALTY_AFTER_DAMAGE
// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.NO_HIT_POINT_REGAIN
// RAW: .references/srd-5.2.1/monsters-A-Z.md:
// - "Iron Golem", Fire Absorption: "Whenever the golem is subjected to Fire
//   damage, it regains a number of Hit Points equal to the Fire damage dealt."
//   The Clay Golem's Acid Absorption, and the Lightning Absorption of the Flesh
//   Golem and the Shambling Mound, are the same.
// - "Water Elemental", Freeze: "If the elemental takes Cold damage, its Speed
//   decreases by 20 feet until the end of its next turn."
// - "Flesh Golem", Aversion to Fire: "If the golem takes Fire damage, it has
//   Disadvantage on attack rolls and ability checks until the end of its next
//   turn."
// - .references/srd-5.2.1/animals.md, "Swarm of Rats", Swarm: "The swarm can't
//   regain Hit Points or gain Temporary Hit Points."
// ASSUMPTIONS.md A164 says how these are read.
import { statBlockId } from "@dnd/shared/game-facts";
import type { DamageType, StatBlockRecord } from "@dnd/surface/surface/types";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import { Schema } from "effect";
import { describe, expect, test } from "vitest";
import { firstMeleeAttack } from "./attack-roll-spatial.test-support.ts";
import { abilityCheckRollModeContributions } from "./battle-reducer/ability-check-roll-mode-collector.ts";
import { zeroHitPointReplacementDispositionHole } from "./battle-reducer/attack-damage-apply.ts";
import { attackRollModeContributions } from "./battle-reducer/attack-roll-mode-collector.ts";
import {
  applyBattleHitPointDamage,
  applyHpHealing,
  applyTemporaryHitPoints,
} from "./battle-reducer/damage-apply.ts";
import {
  BattleFillSchema,
  BattleHoleSchema,
} from "./battle-reducer/battle-codecs.ts";
import { damageTakenByTarget } from "./battle-reducer/damage-helpers.ts";
import { speedContributions } from "./battle-reducer/speed-collector.ts";
import type {
  BattleAttackDamageDisposition,
  BattleFill,
  BattleState,
} from "./battle-state-execution.ts";
import {
  assertBattleSnapshotCodecRoundTripForTest,
  attackDamageDispositionFill,
  battleId,
  characterSeed,
  damageRollFill,
  endTurn,
  fighterId,
  goblinId,
  requireResolved,
  resolveBattleSubject,
  snapshotBattle,
  startBattleRight,
  statBlockAttackSubjectForTest,
  statBlockCatalog,
  statBlockCreatureInit,
} from "./battle-runtime.test-support.ts";
import { combatantId } from "./identity.ts";
import {
  battleStateWithDamageAbsorptionForTest,
  battleStateWithHitPointsForTest,
  battleStateWithStatBlockMechanicsForTest,
} from "./magic-resistance.test-support.ts";
import { rollAttack, spellAttack } from "./spell-attack-routes.test-support.ts";
import {
  burningHandsUnitId,
  fireBoltUnitId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  damageRollFillWithGroups,
  requireCombatant,
  requireHole as requireInitialHole,
  requireResultHole,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  savingThrowOutcomeFill,
  spellAct,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import { zeroHpLifecycleIsTerminal } from "./zero-hp-lifecycle.ts";

const monsterId = combatantId("combatant:responds-to-damage");
const authoredStatBlock = (name: string) =>
  assertStatBlockForTest(statBlockCatalog, statBlockId(`stat_block_${name}`));

/** The Iron Golem without its Poison Breath, which doesn't run in a battle yet. */
function ironGolem(): StatBlockRecord {
  const golem = authoredStatBlock("iron_golem");
  const [multiattack, bladedArm, fieryBolt] = golem.statBlock.actions ?? [];
  if (
    multiattack === undefined ||
    bladedArm === undefined ||
    fieryBolt === undefined
  ) {
    throw new Error("Expected the Iron Golem's actions.");
  }
  return {
    ...golem,
    statBlock: {
      ...golem.statBlock,
      actions: [multiattack, bladedArm, fieryBolt],
    },
  };
}

/** The Swarm of Insects without the climb or fly Speed the GM chooses. */
function walkingSwarmOfInsects(): StatBlockRecord {
  const swarm = authoredStatBlock("swarm_of_insects");
  const [walk] = swarm.statBlock.speeds;
  if (walk.kind === "gm_choice") throw new Error("Expected its walk Speed.");
  return {
    ...swarm,
    statBlock: { ...swarm.statBlock, speeds: [walk] },
  };
}

function statBlock(name: string): StatBlockRecord {
  if (name === "iron_golem") return ironGolem();
  return name === "swarm_of_insects"
    ? walkingSwarmOfInsects()
    : authoredStatBlock(name);
}

/** The Fighter's turn first, then the monster's. */
const battle = (
  name: string,
  hitPoints: { readonly currentHp?: number; readonly tempHp?: number } = {},
) =>
  startBattleRight({
    battleId: battleId("battle:damage-responses"),
    combatants: [
      characterSeed({ initiative: 20 }),
      statBlockCreatureInit({
        combatantId: monsterId,
        statBlock: statBlock(name),
        initiative: 10,
        ...hitPoints,
      }),
    ],
  });

const monster = (state: BattleState) => requireCombatant(state, monsterId);
const hitPoints = (state: BattleState) => Number(monster(state).hp);
const isDead = (state: BattleState) =>
  zeroHpLifecycleIsTerminal(monster(state));

type Damage = Partial<Record<DamageType, number>>;

function takeDamage(
  state: BattleState,
  damage: Damage,
  damageDisposition: BattleAttackDamageDisposition = { kind: "ordinaryDamage" },
): BattleState {
  const target = monster(state);
  return applyBattleHitPointDamage({
    state,
    target,
    ...damageTakenByTarget(
      state,
      target,
      // Object.entries widens the keys it was given to string.
      new Map(Object.entries(damage) as [DamageType, number][]),
    ),
    deathFailuresAtZeroHp: 1,
    damageDisposition,
    saveGatedConditionDamageRepeatSave: { kind: "noRepeatSave" },
  });
}

const endTurnOf = (
  state: BattleState,
  actorId: typeof fighterId | typeof monsterId,
) => requireResolved(endTurn({ state, actorId })).state;
const startMonsterTurn = (state: BattleState) => endTurnOf(state, fighterId);
const endMonsterTurn = (state: BattleState) => endTurnOf(state, monsterId);

describe("damage a creature absorbs", () => {
  test.each([
    { name: "clay_golem", damageType: "acid" },
    { name: "flesh_golem", damageType: "lightning" },
    { name: "iron_golem", damageType: "fire" },
    { name: "shambling_mound", damageType: "lightning" },
  ] as const)(
    "$name regains the $damageType damage it would take",
    ({ name, damageType }) => {
      const wounded = battle(name, { currentHp: 50 });
      expect(hitPoints(takeDamage(wounded, { [damageType]: 12 }))).toBe(62);
      expect(hitPoints(takeDamage(wounded, { force: 12 }))).toBe(38);
    },
  );

  test("it never has more than its maximum", () => {
    const whole = battle("iron_golem");
    const maximum = hitPoints(whole);
    const scratched = takeDamage(whole, { force: 5 });
    expect(hitPoints(takeDamage(scratched, { fire: 40 }))).toBe(maximum);
  });

  test("another Immunity gives nothing back", () => {
    const wounded = battle("iron_golem", { currentHp: 50 });
    expect(hitPoints(takeDamage(wounded, { poison: 12 }))).toBe(50);
  });

  test("Resistance halves what it regains", () => {
    const resistant = battleStateWithStatBlockMechanicsForTest(
      battle("iron_golem", { currentHp: 50 }),
      monsterId,
      { resistances: ["fire"] },
    );
    expect(hitPoints(takeDamage(resistant, { fire: 13 }))).toBe(56);
  });

  test("the rest of the hit's damage comes first unless chosen otherwise", () => {
    const wounded = battle("iron_golem", { currentHp: 10 });
    expect(hitPoints(takeDamage(wounded, { force: 4, fire: 9 }))).toBe(15);

    const killed = takeDamage(wounded, { force: 10, fire: 9 });
    expect([hitPoints(killed), isDead(killed)]).toEqual([0, true]);
  });

  test("one knocked out by the rest wakes", () => {
    const knockedOut = takeDamage(
      battle("iron_golem", { currentHp: 10 }),
      { force: 10 },
      { kind: "knockOut" },
    );
    const isUnconscious = (state: BattleState) =>
      snapshotBattle(state)
        .combatants.find((creature) => creature.combatantId === monsterId)
        ?.conditions.includes("unconscious");
    expect(isUnconscious(knockedOut)).toBe(true);
    const warmed = takeDamage(knockedOut, { fire: 5 });
    expect([hitPoints(warmed), isUnconscious(warmed)]).toEqual([6, false]);
  });

  test("a dead golem regains nothing", () => {
    const dead = takeDamage(battle("iron_golem", { currentHp: 5 }), {
      force: 5,
    });
    const burned = takeDamage(dead, { fire: 30 });
    expect([hitPoints(burned), isDead(burned)]).toEqual([0, true]);
  });

  test("Temporary Hit Points stay as they are", () => {
    const burned = takeDamage(
      battle("iron_golem", { currentHp: 50, tempHp: 7 }),
      { fire: 9 },
    );
    expect([hitPoints(burned), Number(monster(burned).tempHp)]).toEqual([
      59, 7,
    ]);
  });
});

describe("what deals the damage a creature absorbs", () => {
  test("a spell attack's hit", () => {
    const { state: whole, subject } = spellAttack(fireBoltUnitId, {
      targetStatBlock: statBlock("iron_golem"),
    });
    const state = battleStateWithHitPointsForTest(whole, spellTargetId, 50);
    const hit = rollAttack({
      state,
      subject,
      targetId: spellTargetId,
      distanceFeet: 5,
      attackRoll: { total: 25, naturalD20: 15 },
    });
    const damage = requireResultHole(hit.result, "rolledDice");
    const burned = requireResolved(
      resolveBattleSubject({
        state,
        subject,
        fills: [...hit.fills, damageRollFill(damage, 6)],
      }),
    ).state;
    expect(Number(requireCombatant(burned, spellTargetId).hp)).toBe(56);
  });

  test.each([
    { outcome: "succeeds", succeeded: true, regained: 6 },
    { outcome: "fails", succeeded: false, regained: 12 },
  ])(
    "a spell's area, when the golem $outcome on its save",
    ({ succeeded, regained }) => {
      const session = spellBattle({
        preparedSpells: [spellRecord(burningHandsUnitId)],
        spellSlots: [{ spellLevel: 1, count: 1 }],
        targetStatBlock: statBlock("iron_golem"),
      });
      const { subject, initialHoles } = spellAct({
        session,
        spellId: burningHandsUnitId,
        slotLevel: 1,
      });
      const state = battleStateWithHitPointsForTest(
        session.state,
        spellTargetId,
        50,
      );
      const save = savingThrowOutcomeFill(
        requireInitialHole(initialHoles, "savingThrowOutcome"),
        [{ targetId: spellTargetId, succeeded, withoutRoll: true }],
      );
      const damageRoll = requireResultHole(
        resolveBattleSubject({ state, subject, fills: [save] }),
        "rolledDice",
      );
      const burned = requireResolved(
        resolveBattleSubject({
          state,
          subject,
          fills: [save, damageRollFillWithGroups(damageRoll, [[4, 4, 4]])],
        }),
      ).state;
      expect(Number(requireCombatant(burned, spellTargetId).hp)).toBe(
        50 + regained,
      );
    },
  );

  test("the Fire part of a weapon's hit", () => {
    const { answer } = burningHammerHit(50);
    expect(hitPoints(requireResolved(answer()).state)).toBe(50 - 8 + 3);
  });
});

/** An Azer Sentinel's Burning Hammer: 8 Bludgeoning and 3 Fire damage to the golem. */
function burningHammerHit(golemHitPoints: number) {
  const state = startBattleRight({
    battleId: battleId("battle:golem-and-azer"),
    combatants: [
      statBlockCreatureInit({
        statBlock: statBlock("azer_sentinel"),
        initiative: 20,
      }),
      statBlockCreatureInit({
        combatantId: monsterId,
        statBlock: statBlock("iron_golem"),
        initiative: 1,
        currentHp: golemHitPoints,
      }),
    ],
  });
  const subject = statBlockAttackSubjectForTest(
    state,
    goblinId,
    "Burning Hammer",
    "actions",
  );
  const hit = rollAttack({
    state,
    subject,
    targetId: monsterId,
    distanceFeet: 5,
    attackRoll: { total: 25, naturalD20: 15 },
  });
  const damageRoll = requireResultHole(hit.result, "rolledDice");
  // 1d10 + 3 Bludgeoning damage, and 1d6 Fire damage.
  const fills = [
    ...hit.fills,
    damageRollFillWithGroups(damageRoll, [[5], [3]]),
  ];
  const answer = (...answers: readonly BattleFill[]) =>
    resolveBattleSubject({ state, subject, fills: [...fills, ...answers] });
  const dispositionHole = () =>
    requireResultHole(answer(), "attackDamageDisposition");
  const golemAfter = (choice: BattleAttackDamageDisposition) => {
    const { state: after } = requireResolved(
      answer(attackDamageDispositionFill(dispositionHole(), choice)),
    );
    return { hitPoints: hitPoints(after), dead: isDead(after) };
  };
  return { answer, dispositionHole, golemAfter };
}

// SRD 5.2.1 rules-glossary.md, "Simultaneous Effects": "If two or more things
// happen at the same time on a turn, the person at the game table—player or
// GM—whose turn it is decides the order in which those things happen."
describe("the order of a hit's absorbed damage and the rest", () => {
  const absorbedDamageFirst = true;

  test("whoever's turn it is can kill the golem before it regains anything", () => {
    const { dispositionHole, golemAfter } = burningHammerHit(8);
    expect(dispositionHole()).toMatchObject({
      attackerId: goblinId,
      targetId: monsterId,
      absorbedDamageOrderChooserId: goblinId,
      choices: [
        { kind: "ordinaryDamage" },
        { kind: "knockOut" },
        { kind: "ordinaryDamage", absorbedDamageFirst },
      ],
    });
    expect(golemAfter({ kind: "ordinaryDamage" })).toEqual({
      hitPoints: 0,
      dead: true,
    });
    expect(golemAfter({ kind: "ordinaryDamage", absorbedDamageFirst })).toEqual(
      { hitPoints: 3, dead: false },
    );
  });

  test("a golem with all its Hit Points regains none before it is hurt", () => {
    const maximum = hitPoints(battle("iron_golem"));
    const { dispositionHole, golemAfter } = burningHammerHit(maximum);
    expect(dispositionHole().choices).toEqual([
      { kind: "ordinaryDamage" },
      { kind: "ordinaryDamage", absorbedDamageFirst },
    ]);
    expect(golemAfter({ kind: "ordinaryDamage" }).hitPoints).toBe(maximum - 5);
    expect(
      golemAfter({ kind: "ordinaryDamage", absorbedDamageFirst }).hitPoints,
    ).toBe(maximum - 8);
  });

  test("a golem that drops either way can only be kept Unconscious one way", () => {
    const { dispositionHole, golemAfter } = burningHammerHit(4);
    expect(dispositionHole().choices).toEqual([
      { kind: "ordinaryDamage" },
      { kind: "knockOut" },
      { kind: "knockOut", absorbedDamageFirst },
    ]);
    expect(golemAfter({ kind: "knockOut" }).hitPoints).toBe(4);
    expect(golemAfter({ kind: "knockOut", absorbedDamageFirst })).toEqual({
      hitPoints: 1,
      dead: false,
    });
  });

  test("a saved battle keeps the question and its answer", () => {
    const hole = burningHammerHit(8).dispositionHole();
    const fill = attackDamageDispositionFill(hole, {
      kind: "ordinaryDamage",
      absorbedDamageFirst,
    });
    expect(Schema.decodeUnknownSync(BattleHoleSchema)(hole)).toEqual(hole);
    expect(Schema.decodeUnknownSync(BattleFillSchema)(fill)).toEqual(fill);
  });

  test("a choice that wasn't offered is refused", () => {
    const { answer, dispositionHole } = burningHammerHit(4);
    expect(
      answer(
        attackDamageDispositionFill(dispositionHole(), {
          kind: "ordinaryDamage",
          absorbedDamageFirst,
        }),
      ),
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
  });

  test("on the golem's own turn its side decides", () => {
    const state = startMonsterTurn(battle("iron_golem", { currentHp: 8 }));
    const damage = {
      state,
      damageSourceId: fighterId,
      target: monster(state),
      damageAmount: 8,
    };
    expect(
      zeroHitPointReplacementDispositionHole({ ...damage, absorbedDamage: 3 }),
    ).toMatchObject({
      attackerId: fighterId,
      absorbedDamageOrderChooserId: monsterId,
      choices: [
        { kind: "ordinaryDamage" },
        { kind: "ordinaryDamage", absorbedDamageFirst },
      ],
    });
    expect(
      zeroHitPointReplacementDispositionHole({ ...damage, absorbedDamage: 0 }),
    ).toBeNull();
  });

  test("a spell's two types of damage ask too", () => {
    const session = spellBattle({
      preparedSpells: [spellRecord("ice_storm")],
      spellSlots: [{ spellLevel: 4, count: 1 }],
      targetStatBlock: statBlock("iron_golem"),
    });
    const { subject, initialHoles } = spellAct({
      session,
      spellId: "ice_storm",
      slotLevel: 4,
    });
    const state = battleStateWithDamageAbsorptionForTest(
      session.state,
      spellTargetId,
      "cold",
    );
    const save = savingThrowOutcomeFill(
      requireInitialHole(initialHoles, "savingThrowOutcome"),
      [{ targetId: spellTargetId, succeeded: false, withoutRoll: true }],
    );
    const damageRoll = requireResultHole(
      resolveBattleSubject({ state, subject, fills: [save] }),
      "rolledDice",
    );
    const fills = [
      save,
      // 10 Bludgeoning and 12 Cold damage.
      damageRollFillWithGroups(damageRoll, [
        [5, 5],
        [3, 3, 3, 3],
      ]),
    ];
    const hole = requireResultHole(
      resolveBattleSubject({ state, subject, fills }),
      "attackDamageDisposition",
    );
    const after = (choice: BattleAttackDamageDisposition) =>
      Number(
        requireCombatant(
          requireResolved(
            resolveBattleSubject({
              state,
              subject,
              fills: [...fills, attackDamageDispositionFill(hole, choice)],
            }),
          ).state,
          spellTargetId,
        ).hp,
      );
    expect(after({ kind: "ordinaryDamage" })).toBe(0);
    expect(after({ kind: "ordinaryDamage", absorbedDamageFirst })).toBe(3);
  });
});

const speedReduction = (state: BattleState) =>
  speedContributions(state, monster(state)).filter(
    (contribution) => contribution.source === "statBlockTrait",
  );
const slowed = [{ role: "delta", source: "statBlockTrait", deltaFeet: -20 }];

describe("Freeze", () => {
  const { cold, fire } = {
    cold: { cold: 5 } satisfies Damage,
    fire: { fire: 5 } satisfies Damage,
  };

  test("Cold damage takes 20 feet off its Speed until its next turn ends", () => {
    const start = battle("water_elemental");
    expect(speedReduction(start)).toEqual([]);
    const chilled = takeDamage(start, cold);
    expect(speedReduction(chilled)).toEqual(slowed);
    const ownTurn = startMonsterTurn(chilled);
    expect(speedReduction(ownTurn)).toEqual(slowed);
    expect(speedReduction(endMonsterTurn(ownTurn))).toEqual([]);
  });

  test("Cold damage on its own turn lasts through the turn after", () => {
    const chilled = takeDamage(
      startMonsterTurn(battle("water_elemental")),
      cold,
    );
    const fightersTurn = endMonsterTurn(chilled);
    expect(speedReduction(fightersTurn)).toEqual(slowed);
    const nextTurn = startMonsterTurn(fightersTurn);
    expect(speedReduction(nextTurn)).toEqual(slowed);
    expect(speedReduction(endMonsterTurn(nextTurn))).toEqual([]);
  });

  test("more Cold damage takes no more off", () => {
    const chilled = takeDamage(battle("water_elemental"), cold);
    expect(speedReduction(takeDamage(chilled, cold))).toEqual(slowed);
  });

  test("damage of another type doesn't", () => {
    expect(speedReduction(takeDamage(battle("water_elemental"), fire))).toEqual(
      [],
    );
  });

  test("Cold damage its Temporary Hit Points take does", () => {
    const chilled = takeDamage(
      battle("water_elemental", { currentHp: 50, tempHp: 10 }),
      cold,
    );
    expect(hitPoints(chilled)).toBe(50);
    expect(speedReduction(chilled)).toEqual(slowed);
  });

  test("Cold damage it is immune to doesn't", () => {
    const immune = battleStateWithStatBlockMechanicsForTest(
      battle("water_elemental"),
      monsterId,
      { immunities: { damageTypes: ["cold"], conditions: [] } },
    );
    expect(speedReduction(takeDamage(immune, cold))).toEqual([]);
  });

  test("a saved battle keeps it", () => {
    const chilled = takeDamage(battle("water_elemental"), cold);
    assertBattleSnapshotCodecRoundTripForTest(snapshotBattle(chilled));
  });
});

describe("Aversion to Fire", () => {
  const disadvantage = [{ source: "statBlockTrait", mode: "disadvantage" }];
  const attackRolls = (state: BattleState) =>
    attackRollModeContributions(state, {
      attackerId: monsterId,
      target: {
        kind: "creature",
        creature: requireCombatant(state, fighterId),
      },
      means: {
        kind: "attack",
        attack: firstMeleeAttack(state, monsterId),
        opportunityAttack: false,
      },
      targetSpatialFacts: [],
      ranged: { longRange: false, closeCombat: false },
    });
  const abilityChecks = (state: BattleState) =>
    abilityCheckRollModeContributions(state, monsterId, { ability: "str" });

  test("Fire damage gives it Disadvantage until its next turn ends", () => {
    const start = battle("flesh_golem");
    expect([attackRolls(start), abilityChecks(start)]).toEqual([[], []]);
    const burned = takeDamage(start, { fire: 1 });
    const ownTurn = startMonsterTurn(burned);
    for (const state of [burned, ownTurn]) {
      expect(attackRolls(state)).toEqual(disadvantage);
      expect(abilityChecks(state)).toEqual(disadvantage);
      expect(speedReduction(state)).toEqual([]);
    }
    const after = endMonsterTurn(ownTurn);
    expect([attackRolls(after), abilityChecks(after)]).toEqual([[], []]);
  });

  test("the Lightning damage it absorbs doesn't", () => {
    const struck = takeDamage(battle("flesh_golem"), { lightning: 20 });
    expect(attackRolls(struck)).toEqual([]);
  });
});

describe("a swarm", () => {
  test.each([
    "swarm_of_bats",
    "swarm_of_crawling_claws",
    "swarm_of_insects",
    "swarm_of_piranhas",
    "swarm_of_rats",
    "swarm_of_ravens",
    "swarm_of_venomous_snakes",
  ])("%s regains no Hit Points and gains no Temporary ones", (name) => {
    const state = battle(name, { currentHp: 3 });
    const swarm = monster(state);
    expect(applyHpHealing(state, swarm, 5)).toEqual(swarm);
    expect(applyTemporaryHitPoints(swarm, 5)).toEqual(swarm);
  });

  test("a creature without the trait does", () => {
    const state = battle("iron_golem", { currentHp: 3 });
    const golem = monster(state);
    const healed = applyTemporaryHitPoints(applyHpHealing(state, golem, 5), 4);
    expect([Number(healed.hp), Number(healed.tempHp)]).toEqual([8, 4]);
  });
});
