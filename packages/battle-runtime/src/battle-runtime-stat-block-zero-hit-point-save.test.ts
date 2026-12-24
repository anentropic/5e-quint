// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.ZERO_HIT_POINT_SAVING_THROW
// RAW: .references/srd-5.2.1/monsters-A-Z.md, "Zombie", Undead Fortitude: "If
// damage reduces the zombie to 0 Hit Points, it makes a Constitution saving throw
// (DC 5 plus the damage taken) unless the damage is Radiant or from a Critical
// Hit. On a successful save, the zombie drops to 1 Hit Point instead." The Ogre
// Zombie's is the same. ASSUMPTIONS.md A176 says how it is read.
import { elapsedTimeTicks } from "@dnd/shared-algebras/elapsed-time-algebra";
import { holeId } from "@dnd/shared-algebras/runtime-hole-algebra";
import { statBlockId } from "@dnd/shared/game-facts";
import { classLevel, PositiveInteger } from "@dnd/shared/types";
import type { DamageType } from "@dnd/surface/surface/types";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import { Result, Schema } from "effect";
import { describe, expect, test } from "vitest";
import { battleStateWithAllocatedEffectForTest } from "./battle-effect-occurrence-allocation.test-support.ts";
import {
  BattleFillSchema,
  BattleHoleSchema,
} from "./battle-reducer/battle-codecs.ts";
import { battleRuntimeSessionForTest } from "./battle-runtime-session.test-support.ts";
import { damageTakenByTarget } from "./battle-reducer/damage-helpers.ts";
import { resolveDamageRelationshipApplication } from "./battle-reducer/damage-relationship-decisions.ts";
import { parseBattleSpellEffectLevel } from "./battle-reducer/spells-effective-level.ts";
import {
  restoreBattleRuntimeContinuation,
  retainBattleRuntimeContinuation,
  settleBattleRuntimeTransaction,
} from "./battle-runtime-transaction.ts";
import {
  battleId,
  battleResolutionHolesForTest,
  characterBattleFeatureInitForTest,
  requireResolved,
  resolveBattleSubject,
  testCharacterD20Statistics,
  unitLibrary,
  attackDamageDispositionFill,
  battleProcedureExecutionRefForTest,
  characterSeed,
  cuttingWordsDamageOnlyUnit,
  cuttingWordsResource,
  damageRollFill,
  damageRollFillWithGroups,
  DieRollResult,
  fighterAttackSubject,
  fighterId,
  goblinAttackSubject,
  goblinId,
  interruptDecisionFill,
  attackRollFill,
  rolledDiceGroup,
  startBattleSessionRight,
  statBlockCatalog,
  statBlockCreatureInit,
  targetFill,
  transactionNextAnswerForTest,
  withBardicInspirationDie,
  requireAttackDamageDice,
} from "./battle-runtime.test-support.ts";
import {
  DAMAGE_SOURCES,
  played,
  rays,
  type DamagedCreatures,
  type Disposition,
} from "./damage-sources.test-support.ts";
import {
  BARDIC_INSPIRATION_DIE_EFFECT_KIND,
  combatantId,
  type BattleFill,
  type BattleHole,
  type BattleInterruptDecisionHole,
  type BattleInterruptProcedureChoice,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";
import {
  battleStateWithHitPointsForTest,
  battleStateWithMagicResistanceForTest,
  battleStateWithStatBlockMechanicsForTest,
} from "./magic-resistance.test-support.ts";
import { SpellCombiningKeySchema } from "./procedure-execution/spell-combining-key.ts";
import { beginReaction, HIT } from "./reaction-attack.test-support.ts";
import { battleEnemyZeroHitPointTemporaryHitPointsSupportForUnit } from "./unit-feature-support.ts";
import {
  eldritchBlastUnitId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  characterCreature,
  requireCombatant,
  zeroAbilityWeaponAttack,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import { zeroHpLifecycleIsTerminal } from "./zero-hp-lifecycle.ts";

type DispositionHole = Extract<
  BattleHole,
  { readonly kind: "attackDamageDisposition" }
>;
type Damage = Partial<Record<DamageType, number>>;

const zombieId = combatantId("combatant:zombie");
const statBlock = (name: string) =>
  assertStatBlockForTest(statBlockCatalog, statBlockId(`stat_block_${name}`));

/** The Fighter's turn first, then the monster's. */
const fight = (
  hitPoints: { readonly currentHp: number; readonly tempHp?: number },
  name = "zombie",
) =>
  startBattleSessionRight({
    battleId: battleId("battle:undead-fortitude"),
    combatants: [
      characterSeed({ initiative: 20 }),
      statBlockCreatureInit({
        combatantId: zombieId,
        statBlock: statBlock(name),
        initiative: 10,
        ...hitPoints,
      }),
    ],
  });

/** Its Hit Points, and whether it is dead. */
const condition = (state: BattleState, id: CombatantId = zombieId) => {
  const creature = requireCombatant(state, id);
  return {
    hitPoints: Number(creature.hp),
    dead: zeroHpLifecycleIsTerminal(creature),
  };
};
const STANDS = { hitPoints: 1, dead: false };
const DEAD = { hitPoints: 0, dead: true };

const save = (succeeded: boolean): Disposition => ({
  kind: "zeroHitPointSavingThrow",
  outcome: {
    succeeded,
    d20TestRoll: { tag: "single", naturalD20: DieRollResult(12) },
  },
});

const requireSave = (hole: DispositionHole) => {
  if (hole.zeroHitPointSavingThrow === undefined)
    throw new Error("Expected the saving throw.");
  return hole.zeroHitPointSavingThrow;
};

/** Damage dealt to a creature, up to what it asks. */
function deal(
  state: BattleState,
  damage: Damage,
  hit: {
    readonly critical?: boolean;
    readonly disposition?: Disposition;
    readonly targetId?: CombatantId;
  } = {},
) {
  const target = requireCombatant(state, hit.targetId ?? zombieId);
  const settle = (fills: readonly BattleFill[]) =>
    resolveDamageRelationshipApplication({
      application: {
        state,
        target,
        ...damageTakenByTarget(
          state,
          target,
          // Object.entries widens the keys it was given to string.
          new Map(Object.entries(damage) as [DamageType, number][]),
        ),
        deathFailuresAtZeroHp: hit.critical === true ? 2 : 1,
        damageDisposition: hit.disposition ?? { kind: "ordinaryDamage" },
        saveGatedConditionDamageRepeatSave: { kind: "noRepeatSave" },
      },
      damageEventHoleId: holeId("test:blow"),
      fills,
    });
  const settled = (fills: readonly BattleFill[]) => {
    const result = settle(fills);
    if (result.tag !== "ok") throw new Error(`Unsettled: ${result.tag}.`);
    return result.state;
  };
  return {
    settle,
    /** The state, when the damage asks nothing. */
    after: () => settled([]),
    asked: (): DispositionHole => {
      const result = settle([]);
      const [hole, ...others] = result.tag === "needsHoles" ? result.holes : [];
      if (hole?.kind !== "attackDamageDisposition" || others.length > 0)
        throw new Error("Expected one question.");
      return hole;
    },
    answered(answer: Disposition) {
      return settled([attackDamageDispositionFill(this.asked(), answer)]);
    },
  };
}

describe("Undead Fortitude", () => {
  test.each(["zombie", "ogre_zombie"])(
    "the %s that damage would drop saves to stay at 1 Hit Point",
    (name) => {
      const { state } = fight({ currentHp: 8 }, name);
      const blow = deal(state, { slashing: 8 });
      expect(requireSave(blow.asked())).toEqual({
        ability: "con",
        dc: 13,
        targetBonuses: [],
      });
      expect(blow.asked()).toMatchObject({ targetId: zombieId, choices: [] });
      expect(condition(blow.answered(save(true)))).toEqual(STANDS);
      expect(condition(blow.answered(save(false)))).toEqual(DEAD);
    },
  );

  test("damage that leaves it a Hit Point asks for no save", () => {
    const { state } = fight({ currentHp: 8 });
    expect(condition(deal(state, { slashing: 7 }).after())).toEqual(STANDS);
  });

  test("a creature without the trait makes none", () => {
    const { state } = fight({ currentHp: 8 }, "skeleton");
    expect(condition(deal(state, { slashing: 8 }).after())).toEqual(DEAD);
  });

  test("the DC counts damage beyond its last Hit Point, and kills no zombie outright", () => {
    // More than its 15 Hit Points left over would kill a character.
    const blow = deal(fight({ currentHp: 8 }).state, { slashing: 60 });
    expect(requireSave(blow.asked()).dc).toBe(65);
    expect(condition(blow.answered(save(true)))).toEqual(STANDS);
  });

  test("the DC counts the damage that Resistance leaves", () => {
    const resistant = battleStateWithStatBlockMechanicsForTest(
      fight({ currentHp: 8 }).state,
      zombieId,
      { resistances: ["slashing"] },
    );
    expect(requireSave(deal(resistant, { slashing: 21 }).asked()).dc).toBe(15);
    expect(condition(deal(resistant, { slashing: 15 }).after())).toEqual(
      STANDS,
    );
  });

  test("Temporary Hit Points take their part, which the DC counts too", () => {
    const { state } = fight({ currentHp: 8, tempHp: 5 });
    expect(condition(deal(state, { slashing: 12 }).after())).toEqual(STANDS);
    const blow = deal(state, { slashing: 13 });
    expect(requireSave(blow.asked()).dc).toBe(18);
    const after = blow.answered(save(true));
    expect(condition(after)).toEqual(STANDS);
    expect(Number(requireCombatant(after, zombieId).tempHp)).toBe(0);
  });

  test("it saves again each time", () => {
    const once = deal(fight({ currentHp: 8 }).state, { slashing: 9 }).answered(
      save(true),
    );
    const again = deal(once, { slashing: 3 });
    expect(requireSave(again.asked()).dc).toBe(8);
    expect(condition(again.answered(save(false)))).toEqual(DEAD);
  });
});

describe("what allows no Undead Fortitude", () => {
  test.each([
    { name: "Radiant damage", damage: { radiant: 8 } },
    { name: "partly Radiant damage", damage: { slashing: 7, radiant: 1 } },
  ])("$name", ({ damage }) => {
    const { state } = fight({ currentHp: 8 });
    expect(condition(deal(state, damage).after())).toEqual(DEAD);
  });

  test("a hit whose Radiant part it is Immune to still allows it", () => {
    const immune = battleStateWithStatBlockMechanicsForTest(
      fight({ currentHp: 8 }).state,
      zombieId,
      { immunities: { damageTypes: ["radiant"], conditions: [] } },
    );
    const blow = deal(immune, { slashing: 8, radiant: 6 });
    expect(requireSave(blow.asked()).dc).toBe(13);
  });

  test("a Critical Hit", () => {
    const { state } = fight({ currentHp: 8 });
    const blow = deal(state, { slashing: 8 }, { critical: true });
    expect(condition(blow.after())).toEqual(DEAD);
  });

  test("a Knock Out, which leaves it Unconscious at 1 Hit Point", () => {
    const { state } = fight({ currentHp: 8 });
    const after = deal(
      state,
      { slashing: 8 },
      { disposition: { kind: "knockOut" } },
    ).after();
    expect(condition(after)).toEqual(STANDS);
    expect(
      requireCombatant(after, zombieId).positiveHpUnconscious,
    ).not.toBeNull();
  });

  test("Death Ward, which holds it at 1 Hit Point first", () => {
    const sourceSpellLevel = parseBattleSpellEffectLevel(4);
    if (sourceSpellLevel === null) throw new Error("Expected level 4.");
    const warded = battleStateWithAllocatedEffectForTest({
      state: fight({ currentHp: 8 }).state,
      ownerId: zombieId,
      effect: {
        kind: "spellDamageZeroHitPointProtection",
        spellCombiningKey: SpellCombiningKeySchema.make("death-ward"),
        sourceSpellLevel,
        sourceProcedureRef: battleProcedureExecutionRefForTest("death-ward"),
        sourceCombatantId: fighterId,
        expiresAt: { kind: "duration", durationTicks: elapsedTimeTicks(100) },
      },
    });
    const once = deal(warded, { slashing: 8 }).after();
    expect(condition(once)).toEqual(STANDS);
    expect(requireSave(deal(once, { slashing: 8 }).asked()).dc).toBe(13);
  });
});

describe("the roll against dropping to 0 Hit Points", () => {
  test("Bless adds its die, as to any saving throw", () => {
    const blessed = battleStateWithAllocatedEffectForTest({
      state: fight({ currentHp: 8 }).state,
      ownerId: zombieId,
      effect: {
        kind: "d20RollModifier",
        sourceProcedureRef: battleProcedureExecutionRefForTest("bless"),
        sourceCombatantId: fighterId,
        spellCombiningKey: SpellCombiningKeySchema.make("bless"),
        on: ["attack_roll", "saving_throw"],
        delta: { dice: 1, dieSize: 4, sign: "+" },
        skillFilter: { kind: "none" },
        expiresAt: { kind: "duration", durationTicks: elapsedTimeTicks(100) },
      },
    });
    const { targetBonuses } = requireSave(
      deal(blessed, { slashing: 8 }).asked(),
    );
    expect(targetBonuses).toMatchObject([{ targetId: zombieId }]);
  });

  test("Magic Resistance doesn't help, as the trait isn't magical", () => {
    const resistant = battleStateWithMagicResistanceForTest(
      fight({ currentHp: 8 }).state,
      zombieId,
    );
    expect(
      requireSave(deal(resistant, { slashing: 8 }).asked()),
    ).not.toHaveProperty("rollMode");
  });

  test("the attacker's choices don't answer it", () => {
    const blow = deal(fight({ currentHp: 8 }).state, { slashing: 8 });
    const answer = attackDamageDispositionFill(blow.asked(), {
      kind: "ordinaryDamage",
    });
    expect(blow.settle([answer])).toMatchObject({ tag: "invalid" });
  });

  test("a saved battle keeps the question and its answer", () => {
    const hole = deal(fight({ currentHp: 8 }).state, {
      slashing: 8,
    }).asked();
    const fill = attackDamageDispositionFill(hole, save(true));
    expect(
      Schema.decodeUnknownSync(BattleHoleSchema)(
        Schema.encodeSync(BattleHoleSchema)(hole),
      ),
    ).toEqual(hole);
    expect(
      Schema.decodeUnknownSync(BattleFillSchema)(
        Schema.encodeSync(BattleFillSchema)(fill),
      ),
    ).toEqual(fill);
  });
});

describe("damage shared through Warding Bond", () => {
  const shared = (currentHp: number) =>
    battleStateWithAllocatedEffectForTest({
      state: fight({ currentHp }).state,
      ownerId: fighterId,
      effect: {
        kind: "linkedDefenseResistanceDamageShare",
        sourceProcedureRef: battleProcedureExecutionRefForTest("warding-bond"),
        sourceCombatantId: zombieId,
        expiresAt: { kind: "duration", durationTicks: elapsedTimeTicks(100) },
      },
    });

  test("a zombie that warded another saves against what it takes", () => {
    const blow = deal(shared(2), { slashing: 4 }, { targetId: fighterId });
    expect(blow.asked().targetId).toBe(zombieId);
    // The ward halves what the Fighter takes.
    expect(requireSave(blow.asked()).dc).toBe(7);
    expect(condition(blow.answered(save(true)))).toEqual(STANDS);
    expect(condition(blow.answered(save(false)))).toEqual(DEAD);
  });

  test("a Critical Hit on the other isn't one on the zombie, but Radiant is Radiant", () => {
    const critical = deal(
      shared(2),
      { slashing: 4 },
      { targetId: fighterId, critical: true },
    );
    expect(requireSave(critical.asked()).dc).toBe(7);
    const radiant = deal(shared(2), { radiant: 4 }, { targetId: fighterId });
    expect(condition(radiant.after())).toEqual(DEAD);
  });
});

describe("what deals the damage", () => {
  /** A zombie as each damage source's target, hurt and immune to nothing. */
  const hurtZombie: DamagedCreatures = {
    casterHp: 100,
    targetStatBlock: statBlock("zombie"),
    prepared: (state) =>
      battleStateWithHitPointsForTest(
        battleStateWithStatBlockMechanicsForTest(state, spellTargetId, {
          immunities: { damageTypes: [], conditions: [] },
        }),
        spellTargetId,
        4,
      ),
  };

  test.each(
    Object.entries(DAMAGE_SOURCES).filter(([name]) => name !== "Moonbeam"),
  )("%s", (_name, source) => {
    const damage = source(hurtZombie);
    const asked: number[] = [];
    const answers = (succeeded: boolean) => ({
      concentration: true,
      disposition: (hole: DispositionHole) => {
        expect(hole.targetId).toBe(spellTargetId);
        asked.push(Number(requireSave(hole).dc));
        return save(succeeded);
      },
    });
    const stood = played(damage, answers(true));
    expect(condition(stood.after, spellTargetId)).toEqual(STANDS);
    // The dice are all the damage, and each damage asks once.
    const dc = 5 + damage.dice.reduce((total, die) => total + die, 0);
    const rolls = stood.asked.filter(({ kind }) => kind === "rolledDice");
    expect(asked).toEqual(rolls.map(() => dc));
    asked.length = 0;
    const fell = played(damage, answers(false));
    expect(asked).toEqual([dc]);
    expect(condition(fell.after, spellTargetId)).toEqual(DEAD);
  });

  test("a spell attack's Critical Hit allows no save", () => {
    const blast = rays({ spellId: eldritchBlastUnitId }, [10, 10], hurtZombie);
    const { after, asked } = played(
      { ...blast, attackRoll: { total: 29, naturalD20: 20 } },
      { concentration: true },
    );
    expect(asked.map(({ kind }) => kind)).not.toContain(
      "attackDamageDisposition",
    );
    expect(condition(after, spellTargetId)).toEqual(DEAD);
  });

  test("Moonbeam's Radiant damage allows no save", () => {
    const moonbeam = DAMAGE_SOURCES["Moonbeam"];
    if (moonbeam === undefined) throw new Error("Expected Moonbeam.");
    const { after, asked } = played(moonbeam(hurtZombie), {
      concentration: true,
    });
    expect(asked.map(({ kind }) => kind)).not.toContain(
      "attackDamageDisposition",
    );
    expect(condition(after, spellTargetId)).toEqual(DEAD);
  });
});

/**
 * Plays an attack through the host transactions, the battle saved and loaded at
 * each question.
 */
function playedAttack(
  session: ReturnType<typeof startBattleSessionRight>,
  subject: BattleSubject,
  answer: (hole: BattleHole) => BattleFill,
  react: (
    hole: BattleInterruptDecisionHole,
    choice: BattleInterruptProcedureChoice,
  ) => BattleFill = () => {
    throw new Error("Expected no Reaction.");
  },
) {
  type Settle = Parameters<typeof settleBattleRuntimeTransaction>[0];
  let at: Pick<Settle, "session" | "transaction"> = {
    session,
    transaction: null,
  };
  const asked: BattleHole[] = [];
  const settle = (operation: Settle["operation"]) => {
    const result = settleBattleRuntimeTransaction({ ...at, operation });
    if (result.tag === "settled") {
      at = { session: result.session, transaction: null };
    } else if (result.tag === "needsHoles") {
      const waiting = transactionNextAnswerForTest(result);
      at = Result.getOrThrow(
        restoreBattleRuntimeContinuation(
          structuredClone(
            Result.getOrThrow(
              retainBattleRuntimeContinuation(
                waiting.session,
                waiting.transaction,
              ),
            ),
          ),
        ),
      );
    } else {
      throw new Error(`The attack was refused: ${result.tag}.`);
    }
    return result;
  };
  let result = settle({ kind: "ordinarySubject", subject, fills: [] });
  while (result.tag === "needsHoles") {
    const { frontier } = result.resolution.envelope;
    if (frontier.kind === "holes") {
      const [hole] = frontier.holes;
      asked.push(hole);
      result = settle({
        kind: "ordinarySubject",
        subject: frontier.replaySubject,
        fills: [answer(hole)],
      });
      continue;
    }
    if (frontier.kind !== "interruptDecision")
      throw new Error("Expected a question.");
    asked.push(frontier.decisionHole);
    const fill = react(frontier.decisionHole, frontier.choices[0]);
    if (fill.kind !== "interruptDecision")
      throw new Error("Expected the Reaction's answer.");
    result = settle({ kind: "interruptDecision", fill });
  }
  return { after: at.session.state, asked };
}

describe("an attack in a battle that is saved at each question", () => {
  /** A Longsword hit for 8 Slashing damage, and more if it is critical. */
  const longsword = (input: {
    readonly naturalD20: number;
    readonly disposition: (hole: DispositionHole) => Disposition;
    readonly prepared?: (state: BattleState) => BattleState;
  }) => {
    const session = fight({ currentHp: 8 });
    const prepared = battleRuntimeSessionForTest({
      ...session,
      state: input.prepared?.(session.state) ?? session.state,
    });
    return playedAttack(
      prepared,
      fighterAttackSubject(prepared.state),
      (hole) => {
        if (hole.kind === "targetChoice") return targetFill(hole, zombieId);
        if (hole.kind === "attackRoll")
          return attackRollFill(hole, {
            total: 25,
            naturalD20: input.naturalD20,
          });
        if (hole.kind === "rolledDice")
          return damageRollFillWithGroups(hole, [
            input.naturalD20 === 20 ? [5, 5] : [5],
          ]);
        if (hole.kind === "attackDamageDisposition")
          return attackDamageDispositionFill(hole, input.disposition(hole));
        throw new Error(`Unexpected question: ${hole.kind}.`);
      },
    );
  };
  const attackerChoosesDamage = (saved: boolean) => (hole: DispositionHole) =>
    hole.zeroHitPointSavingThrow === undefined
      ? ({ kind: "ordinaryDamage" } as const)
      : save(saved);

  test("the attacker first chooses not to knock it out, then the zombie saves", () => {
    const { after, asked } = longsword({
      naturalD20: 15,
      disposition: attackerChoosesDamage(true),
    });
    expect(
      asked.flatMap((hole) =>
        hole.kind === "attackDamageDisposition"
          ? [hole.zeroHitPointSavingThrow === undefined ? "choice" : "save"]
          : [],
      ),
    ).toEqual(["choice", "save"]);
    expect(condition(after)).toEqual(STANDS);

    const failed = longsword({
      naturalD20: 15,
      disposition: attackerChoosesDamage(false),
    });
    expect(condition(failed.after)).toEqual(DEAD);
  });

  test("the zombie's save doesn't answer the attacker's choice", () => {
    expect(() =>
      longsword({ naturalD20: 15, disposition: () => save(true) }),
    ).toThrow("The attack was refused: invalid.");
  });

  test("a natural 20 kills it", () => {
    const { after, asked } = longsword({
      naturalD20: 20,
      disposition: () => ({ kind: "ordinaryDamage" }),
    });
    expect(
      asked.filter(({ kind }) => kind === "attackDamageDisposition"),
    ).toHaveLength(1);
    expect(condition(after)).toEqual(DEAD);
  });

  test("a failed save can add a Bardic Inspiration die", () => {
    const offered: DispositionHole[] = [];
    const { after } = longsword({
      naturalD20: 15,
      prepared: (state) => withBardicInspirationDie(state, zombieId),
      disposition: (hole) => {
        if (hole.zeroHitPointSavingThrow === undefined)
          return { kind: "ordinaryDamage" };
        if (hole.bardicInspirationDice === undefined) return save(false);
        offered.push(hole);
        return {
          kind: "zeroHitPointSavingThrow",
          outcome: {
            succeeded: false,
            d20TestRoll: { tag: "single", naturalD20: DieRollResult(12) },
            d20TestAddedDice: [
              {
                kind: "addDie",
                effectKind: BARDIC_INSPIRATION_DIE_EFFECT_KIND,
                dieRoll: DieRollResult(6),
                succeeded: true,
              },
            ],
          },
        };
      },
    });
    expect(offered).toHaveLength(1);
    expect(condition(after)).toEqual(STANDS);
  });

  test("a Reaction that lowers the damage lowers the DC", () => {
    const unit = cuttingWordsDamageOnlyUnit();
    const session = startBattleSessionRight({
      battleId: battleId("battle:zombie-and-bard"),
      combatants: [
        statBlockCreatureInit({ initiative: 20 }),
        statBlockCreatureInit({
          combatantId: zombieId,
          statBlock: statBlock("zombie"),
          initiative: 10,
          currentHp: 4,
        }),
        characterSeed({
          initiative: 5,
          classLevels: [{ className: "bard", level: 3 }],
          attack: null,
          resources: [cuttingWordsResource({ unit })],
          characterUnitRefs: [
            { unit, supportProfiles: ["reactionRollOrDamageReduction"] },
          ],
        }),
      ],
    });
    const saves: number[] = [];
    const { after } = playedAttack(
      session,
      goblinAttackSubject(session.state, "Scimitar"),
      (hole) => {
        if (hole.kind === "targetChoice") return targetFill(hole, zombieId);
        if (hole.kind === "attackRoll")
          return attackRollFill(hole, { total: 25, naturalD20: 15 });
        if (hole.kind === "rolledDice") return damageRollFill(hole, 6);
        if (hole.kind === "attackDamageDisposition") {
          if (hole.zeroHitPointSavingThrow === undefined)
            return attackDamageDispositionFill(hole, {
              kind: "ordinaryDamage",
            });
          saves.push(Number(hole.zeroHitPointSavingThrow.dc));
          return attackDamageDispositionFill(hole, save(true));
        }
        throw new Error(`Unexpected question: ${hole.kind}.`);
      },
      (hole, choice) => {
        if (choice.kind !== "reactionModifier")
          throw new Error("Expected Cutting Words.");
        return interruptDecisionFill(hole, {
          kind: "resolve",
          responderId: fighterId,
          choice: {
            kind: "reactionRollOrDamageReduction",
            procedureRef: choice.modifier.procedureRef,
            modifierKind: "damageRollReduction",
            fills: [
              {
                kind: "rolledDice",
                holeId: choice.initialHoles[0]!.holeId,
                value: [rolledDiceGroup([3])],
              },
            ],
          },
        });
      },
    );
    // 1d6 + 2 Slashing damage less the 3 on the Bard's die.
    expect(saves).toEqual([5 + 6 + 2 - 3]);
    expect(condition(after)).toEqual(STANDS);
    expect(condition(after, goblinId).dead).toBe(false);
  });

  test("a success isn't a drop to 0 for Dark One's Blessing", () => {
    const blessing = unitLibrary.requireUnit("warlock_dark_ones_blessing");
    const support =
      battleEnemyZeroHitPointTemporaryHitPointsSupportForUnit(blessing);
    if (support === null || support === "unsupported")
      throw new Error("Expected Dark One's Blessing.");
    const warlock = [{ className: "warlock", level: classLevel(3) }] as const;
    const session = startBattleSessionRight({
      battleId: battleId("battle:warlock-and-zombie"),
      combatants: [
        characterCreature({
          combatantId: fighterId,
          displayName: "Warlock",
          initiative: 20,
          attack: zeroAbilityWeaponAttack("weapon_longsword"),
          classLevels: warlock,
          d20Statistics: testCharacterD20Statistics({ cha: 16 }),
          characterUnitRefs: [{ unit: blessing, supportProfiles: [support] }],
          unitFeatures: [characterBattleFeatureInitForTest(blessing, warlock)],
        }),
        statBlockCreatureInit({
          combatantId: zombieId,
          statBlock: statBlock("zombie"),
          initiative: 10,
          currentHp: 4,
        }),
      ],
    });
    const attacked = (succeeded: boolean) =>
      playedAttack(session, fighterAttackSubject(session.state), (hole) => {
        if (hole.kind === "targetChoice") return targetFill(hole, zombieId);
        if (hole.kind === "attackRoll")
          return attackRollFill(hole, { total: 25, naturalD20: 15 });
        if (hole.kind === "rolledDice") return damageRollFill(hole, 5);
        if (hole.kind === "attackDamageDisposition")
          return attackDamageDispositionFill(
            hole,
            attackerChoosesDamage(succeeded)(hole),
          );
        if (hole.kind !== "damageRelationshipDecisions")
          throw new Error(`Unexpected question: ${hole.kind}.`);
        return {
          kind: "damageRelationshipDecisions",
          holeId: hole.holeId,
          answers: [{ questionId: hole.questions[0].questionId, answer: true }],
        };
      });
    const blessed = ({ after }: ReturnType<typeof attacked>) =>
      Number(requireCombatant(after, fighterId).tempHp);
    expect(blessed(attacked(true))).toBe(0);
    // Its Charisma modifier plus its Warlock level.
    expect(blessed(attacked(false))).toBe(3 + 3);
  });
});

describe("an attack made with a Reaction", () => {
  test.each([
    "opportunityAttack",
    "releaseReadiedAttack",
    "retaliationAttack",
  ] as const)("%s", (kind) => {
    const { started, subject, facts } = beginReaction(kind, (state) =>
      battleStateWithHitPointsForTest(
        battleStateWithStatBlockMechanicsForTest(state, goblinId, {
          zeroHitPointSavingThrow: {
            dcBase: PositiveInteger(5),
            preventedByDamageType: "radiant",
          },
        }),
        goblinId,
        1,
      ),
    );
    const struck = (succeeded: boolean) => {
      const fills: BattleFill[] = [facts];
      const saves: DispositionHole[] = [];
      for (;;) {
        const result = resolveBattleSubject({
          state: started.state,
          subject,
          fills,
        });
        if (result.tag !== "needsHoles")
          return { after: requireResolved(result).state, saves };
        const [hole] = battleResolutionHolesForTest(result);
        if (hole?.kind === "attackRoll") fills.push(attackRollFill(hole, HIT));
        else if (hole?.kind === "rolledDice")
          fills.push(
            damageRollFillWithGroups(
              hole,
              requireAttackDamageDice(hole).map(({ dice }) =>
                Array.from({ length: Number(dice) }, () => 1),
              ),
            ),
          );
        else if (hole?.kind === "attackDamageDisposition") {
          if (hole.zeroHitPointSavingThrow !== undefined) saves.push(hole);
          fills.push(
            attackDamageDispositionFill(
              hole,
              hole.zeroHitPointSavingThrow === undefined
                ? { kind: "ordinaryDamage" }
                : save(succeeded),
            ),
          );
        } else throw new Error(`Unexpected question: ${hole?.kind}.`);
      }
    };
    const stood = struck(true);
    expect(stood.saves).toHaveLength(1);
    expect(condition(stood.after, goblinId)).toEqual(STANDS);
    expect(condition(struck(false).after, goblinId)).toEqual(DEAD);
  });
});
