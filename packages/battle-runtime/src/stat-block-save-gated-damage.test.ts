// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.SAVE_PROCEDURE
// RAW-COVERAGE: verification-owner:runtime-test RAW-STAT-BLOCK-SAVE-PROCEDURE-001
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test stat-block.save-procedure
// A monster's breath: an action that damages every creature in a Cone or a
// Line, halved by a saving throw. A Winter Wolf's needs a Constitution save, a
// Hell Hound's a Dexterity save.
// RAW: .references/srd-5.2.1/monsters-A-Z.md, "Winter Wolf", "Cold Breath
// (Recharge 5-6)": "Constitution Saving Throw: DC 12, each creature in a
// 15-foot Cone. Failure: 18 (4d8) Cold damage. Success: Half damage."
import { ATTACK_ONCE_OR_DASH_DISENGAGE_HIDE_UTILIZE_ACTION_RESTRICTION } from "@dnd/shared-algebras/action-economy-algebra";
import { elapsedTimeTicks } from "@dnd/shared-algebras/elapsed-time-algebra";
import { statBlockId } from "@dnd/shared/game-facts";
import { D6RollResult } from "@dnd/shared/types";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import { Schema } from "effect";
import { describe, expect, test } from "vitest";
import { mediumAssassin } from "./assassin.test-support.ts";
import { BattleSnapshotSchema } from "./battle-reducer/battle-codecs.ts";
import {
  applyCondition,
  battleEffectExecutionRefForTest,
  battleProcedureExecutionRefForTest,
  battleStateWithAllocatedEffectForTest,
  characterSeed,
  concentrationSavingThrowFill,
  damageRollFillWithGroups,
  endTurn,
  fighterId,
  goblinId,
  requireHole,
  requireResolved,
  resolveBattleSubject,
  startBattleSessionRight,
  battleId,
  statBlockCatalog,
  statBlockCreatureInit,
  testBattleCreatureStateWithConditions,
} from "./battle-runtime.test-support.ts";
import {
  combatantId,
  discoverBattleActCandidates,
  snapshotBattle,
  type BattleFill,
  type BattleState,
  type CombatantId,
} from "./index.ts";
import {
  battleSessionWith,
  battleWith,
  concentrates,
  hpLost,
  monster,
  readBack,
} from "./stat-block-attack-rider.test-support.ts";
import {
  afterBreath,
  askedAfterDamage,
  breathActs,
  breathed,
  breathOf,
  breathSaves,
  type SavingThrowOutcomeFill,
} from "./stat-block-save-gated-damage.test-support.ts";
import { zeroHpLifecycleIsTerminal } from "./zero-hp-lifecycle.ts";
import { requireCombatant } from "./unit-profile-admission-creature-fixture.test-support.ts";

const otherId = combatantId("other-monster");
const EIGHTEEN = [6, 5, 4, 3] as const;

const wolf = (): BattleState => battleWith("winter_wolf");

const lost = (before: BattleState, after: BattleState, id: CombatantId) =>
  Number(requireCombatant(before, id).hp) -
  Number(requireCombatant(after, id).hp);

const breathRows = statBlockCatalog
  .listStatBlocks()
  .flatMap((statBlock) =>
    (statBlock.statBlock.actions ?? []).flatMap((entry) =>
      entry.kind === "executable" && entry.procedure.kind === "save"
        ? [{ statBlock, procedure: entry.procedure }]
        : [],
    ),
  );

describe("the breaths the Stat Blocks give", () => {
  test.each(breathRows.map((row) => [row.statBlock.name, row] as const))(
    "%s",
    (_name, { statBlock, procedure }) => {
      const state = battleWith(String(statBlock.id).replace("stat_block_", ""));
      const { subject, saveHole } = breathOf(state);
      if (
        !("area" in procedure) ||
        procedure.onFail.kind !== "damage" ||
        !("expr" in procedure.onFail.amount)
      ) {
        throw new Error("Expected rolled damage in an area.");
      }
      const { amount, damageType } = procedure.onFail;

      expect(saveHole).toMatchObject({
        ability: procedure.ability,
        dc: procedure.dc,
        statBlockSaveGatedDamage: { area: procedure.area },
        areaInput: { kind: "areaMembership", originAnchorId: goblinId },
      });
      expect(
        requireHole(
          resolveBattleSubject({
            state,
            subject,
            fills: [breathSaves(saveHole, [[fighterId, false]])],
          }),
          "rolledDice",
        ),
      ).toMatchObject({
        statBlockSaveGatedDamage: { damageType, expr: amount.expr },
      });
    },
  );

  test("are 48", () => expect(breathRows).toHaveLength(48));
});

describe("what a breath does", () => {
  test("one roll, whole on a failed save and half, rounded down, on a success", () => {
    const state = battleWith("winter_wolf", {
      others: [monster("ogre", otherId, 5)],
    });
    const after = afterBreath(
      state,
      [
        [fighterId, false],
        [otherId, true],
      ],
      [6, 5, 4, 4],
    );

    expect(lost(state, after, fighterId)).toBe(19);
    expect(lost(state, after, otherId)).toBe(9);
    expect(lost(state, after, goblinId)).toBe(0);
  });

  test("leaves the creatures outside its area alone, and can catch nobody", () => {
    const state = battleWith("winter_wolf", {
      others: [monster("ogre", otherId, 5)],
    });
    const { subject, saveHole } = breathOf(state);
    const missed = requireResolved(
      resolveBattleSubject({
        state,
        subject,
        fills: [breathSaves(saveHole, [])],
      }),
    ).state;

    expect(
      lost(state, afterBreath(state, [[otherId, false]], EIGHTEEN), fighterId),
    ).toBe(0);
    expect(lost(state, missed, fighterId)).toBe(0);
    expect(breathActs(missed)).toEqual([]);
    expect(missed.currentTurnResources.actionResources).toEqual([]);
  });

  test("Evasion takes nothing on a success and half on a failure, unless Incapacitated", () => {
    const state = startBattleSessionRight({
      battleId: battleId("breath-on-an-assassin"),
      combatants: [
        monster("hell_hound", goblinId, 20),
        statBlockCreatureInit({
          combatantId: fighterId,
          statBlock: mediumAssassin,
          initiative: 10,
        }),
      ],
    }).state;
    const stunned: BattleState = {
      ...state,
      combatants: new Map(state.combatants).set(
        fighterId,
        testBattleCreatureStateWithConditions(
          requireCombatant(state, fighterId),
          applyCondition(
            requireCombatant(state, fighterId).standaloneConditions,
            "stunned",
          ),
        ),
      ),
    };
    const taken = (before: BattleState, succeeded: boolean) =>
      hpLost(
        before,
        afterBreath(before, [[fighterId, succeeded]], [4, 4, 4, 4, 5]),
      );

    expect([taken(state, true), taken(state, false)]).toEqual([0, 10]);
    expect(taken(stunned, false)).toBe(21);
  });

  test("Resistance halves what the save left, and Immunity takes it all", () => {
    const against = (target: string) => {
      const state = battleWith("winter_wolf", { target });
      return [true, false].map((succeeded) =>
        hpLost(
          state,
          afterBreath(state, [[fighterId, succeeded]], [5, 5, 5, 4]),
        ),
      );
    };

    expect(against("polar_bear")).toEqual([4, 9]);
    expect(against("winter_wolf")).toEqual([0, 0]);
  });

  test("Magic Resistance doesn't help against it, for no breath is a magical effect", () => {
    const { saveHole } = breathOf(
      battleWith("winter_wolf", { target: "balor" }),
    );

    expect(saveHole.targetRollModes).toEqual([]);
  });

  test("Legendary Resistance turns a failed save into a success", () => {
    const state = battleWith("winter_wolf", { target: "balor" });
    const { subject, saveHole } = breathOf(state);
    const failed = breathSaves(saveHole, [[fighterId, false]]);
    const chosen: SavingThrowOutcomeFill = {
      ...failed,
      value: {
        ...failed.value,
        outcomes: failed.value.outcomes.map((outcome) => ({
          ...outcome,
          failedSavingThrowSuccess: { kind: "succeed" },
        })),
      },
    };
    const damage = requireHole(
      resolveBattleSubject({ state, subject, fills: [chosen] }),
      "rolledDice",
    );
    const after = requireResolved(
      resolveBattleSubject({
        state,
        subject,
        fills: [chosen, damageRollFillWithGroups(damage, [[5, 5, 5, 4]])],
      }),
    ).state;

    // Half of 19, halved again by its Resistance to Cold.
    expect(hpLost(state, after)).toBe(4);
  });

  test("Ray of Enfeeblement lowers the roll before the saves halve it", () => {
    const state = battleStateWithAllocatedEffectForTest({
      state: wolf(),
      ownerId: goblinId,
      effect: {
        kind: "sourceDamageRollPenalty",
        sourceProcedureRef: battleProcedureExecutionRefForTest("enfeebled"),
        sourceCombatantId: fighterId,
        amount: { dice: 1, dieSize: 8 },
        expiresAt: { kind: "duration", durationTicks: elapsedTimeTicks(100) },
      },
    });
    const { subject, fills } = breathed(state, [[fighterId, true]], EIGHTEEN);
    const [penalty] = askedAfterDamage(state, [[fighterId, true]], EIGHTEEN);
    if (penalty === undefined) throw new Error("Expected the penalty's roll.");
    const after = resolveBattleSubject({
      state,
      subject,
      fills: [...fills, damageRollFillWithGroups(penalty, [[5]])],
    });
    const wrongDie = resolveBattleSubject({
      state,
      subject,
      fills: [...fills, damageRollFillWithGroups(penalty, [[5, 5]])],
    });

    // Half of 18 - 5.
    expect(hpLost(state, requireResolved(after).state)).toBe(6);
    expect(wrongDie.tag).toBe("invalid");
  });

  test("a creature that takes damage keeps Concentration only on a save", () => {
    const base = wolf();
    const state: BattleState = {
      ...base,
      combatants: new Map(base.combatants).set(fighterId, {
        ...requireCombatant(base, fighterId),
        concentration: {
          sourceProcedureRef: battleProcedureExecutionRefForTest("a-spell"),
          effectKind: "spellEffect",
        },
      }),
    };
    const saves = [[fighterId, false]] as const;
    const { subject, fills } = breathed(state, saves, EIGHTEEN);
    const [hole] = askedAfterDamage(state, saves, EIGHTEEN);
    if (hole?.kind !== "concentrationSavingThrow")
      throw new Error("Expected the Concentration save.");
    const after = (succeeded: boolean) =>
      requireResolved(
        resolveBattleSubject({
          state,
          subject,
          fills: [...fills, concentrationSavingThrowFill(hole, succeeded)],
        }),
      ).state;

    expect(hole).toMatchObject({ damageAmount: 18, combatantId: fighterId });
    expect([concentrates(after(true)), concentrates(after(false))]).toEqual([
      true,
      false,
    ]);
  });
});

describe("when a breath can be taken", () => {
  const spentWolf = () => {
    const state = wolf();
    return afterBreath(state, [[fighterId, false]], EIGHTEEN);
  };
  const nextWolfTurn = (state: BattleState, roll: number) => {
    const fightersTurn = requireResolved(
      endTurn({ state, actorId: goblinId }),
    ).state;
    const recharge = requireHole(
      endTurn({ state: fightersTurn, actorId: fighterId }),
      "statBlockRechargeRoll",
    );
    return requireResolved(
      resolveBattleSubject({
        state: fightersTurn,
        subject: {
          tag: "runtimeCommand",
          actorId: fighterId,
          command: "endTurn",
        },
        fills: [
          {
            kind: "statBlockRechargeRoll",
            holeId: recharge.holeId,
            value: recharge.rechargeTargets.map((target) => ({
              target,
              roll: D6RollResult(roll),
            })),
          },
        ],
      }),
    ).state;
  };

  test("it takes the action, so no attack follows it", () => {
    const actions = discoverBattleActCandidates(spentWolf()).filter(
      ({ subject }) => subject.tag === "action",
    );

    expect(actions).toEqual([]);
  });

  test("it is spent until a Recharge roll of 5 or 6 brings it back", () => {
    const spent = spentWolf();

    expect(breathActs(nextWolfTurn(spent, 4))).toEqual([]);
    expect(breathActs(nextWolfTurn(spent, 5))).toHaveLength(1);
  });

  test("a spent breath stays spent in a battle read back from its save", () => {
    const session = battleSessionWith("winter_wolf");
    const ready = readBack(session, session.state);
    const spent = readBack(
      session,
      afterBreath(session.state, [[fighterId, false]], EIGHTEEN),
    );
    if (ready._tag === "Failure" || spent._tag === "Failure")
      throw new Error("Expected the battles.");

    expect(breathActs(ready.success)).toEqual(breathActs(session.state));
    expect(breathActs(nextWolfTurn(spent.success, 4))).toEqual([]);
    expect(breathActs(nextWolfTurn(spent.success, 6))).toHaveLength(1);
  });

  test("the battle's snapshot can be read back", () => {
    const snapshot = snapshotBattle(wolf());

    expect(
      Schema.decodeUnknownSync(BattleSnapshotSchema)(
        Schema.encodeSync(BattleSnapshotSchema)(snapshot),
      ),
    ).toEqual(snapshot);
  });

  test("Haste's additional action can't pay for it", () => {
    const state = wolf();
    const hasted: BattleState = {
      ...state,
      currentTurnResources: {
        ...state.currentTurnResources,
        actionResources: [
          {
            kind: "action",
            source: "spellEffect",
            sourceEffectRef: battleEffectExecutionRefForTest("haste"),
            restriction:
              ATTACK_ONCE_OR_DASH_DISENGAGE_HIDE_UTILIZE_ACTION_RESTRICTION,
          },
        ],
      },
    };
    const { subject } = breathOf(state);

    expect(breathActs(hasted)).toEqual([]);
    expect(
      resolveBattleSubject({ state: hasted, subject, fills: [] }),
    ).toMatchObject({ tag: "invalid", reason: "staleSubject" });
  });

  test("an Incapacitated wolf has none", () => {
    const state = wolf();
    const actor = requireCombatant(state, goblinId);

    expect(
      breathActs({
        ...state,
        combatants: new Map(state.combatants).set(
          goblinId,
          testBattleCreatureStateWithConditions(
            actor,
            applyCondition(actor.standaloneConditions, "stunned"),
          ),
        ),
      }),
    ).toEqual([]);
  });

  test("a renamed Stat Block runs the same", () => {
    const wolfStatBlock = assertStatBlockForTest(
      statBlockCatalog,
      statBlockId("stat_block_winter_wolf"),
    );
    const state = startBattleSessionRight({
      battleId: battleId("renamed-wolf"),
      combatants: [
        statBlockCreatureInit({
          statBlock: {
            ...wolfStatBlock,
            id: statBlockId("stat_block_frost_hound"),
          },
          statBlockName: "Frost Hound",
          initiative: 20,
        }),
        characterSeed({ initiative: 10, currentHp: 30, maxHp: 30 }),
      ],
    }).state;

    expect(
      hpLost(state, afterBreath(state, [[fighterId, false]], EIGHTEEN)),
    ).toBe(18);
  });
});

describe("answers a breath refuses", () => {
  const { subject, saveHole } = breathOf(wolf());
  const good = breathSaves(saveHole, [[fighterId, false]]);
  const withArea = (area: Parameters<typeof breathSaves>[2]) =>
    breathSaves(saveHole, [[fighterId, false]], area);

  test.each<readonly [string, SavingThrowOutcomeFill, RegExp]>([
    [
      "no area",
      { ...good, value: { outcomes: good.value.outcomes } },
      /table rules are in the area/,
    ],
    [
      "an area that starts elsewhere",
      withArea({ originAnchorId: fighterId }),
      /starts from the creature/,
    ],
    [
      "a creature that isn't in the battle",
      breathSaves(saveHole, [[combatantId("nobody"), false]]),
      /on the battlefield/,
    ],
    [
      "a creature in the area twice",
      withArea({ affectedTargetIds: [fighterId, fighterId] }),
      /listed once/,
    ],
    [
      "a creature in the area without its save",
      withArea({ affectedTargetIds: [fighterId, goblinId] }),
      /makes one saving throw/,
    ],
    [
      "a save from a creature outside the area",
      withArea({ affectedTargetIds: [] }),
      /no other creature/,
    ],
    [
      "two saves from one creature",
      breathSaves(
        saveHole,
        [
          [fighterId, false],
          [fighterId, true],
        ],
        { affectedTargetIds: [fighterId] },
      ),
      /makes one saving throw/,
    ],
  ])("%s", (_name, fill, message) => {
    const result = resolveBattleSubject({
      state: wolf(),
      subject,
      fills: [fill],
    });

    expect(result).toMatchObject({ tag: "invalid", reason: "invalidFill" });
    expect(result.tag === "invalid" && result.message).toMatch(message);
  });

  test.each<readonly [string, readonly number[]]>([
    ["too few dice", [4, 4, 4]],
    ["too many dice", [4, 4, 4, 4, 4]],
    ["a face the die doesn't have", [4, 4, 4, 9]],
  ])("%s", (_name, dice) => {
    expect(breathed(wolf(), [[fighterId, false]], dice).result.tag).toBe(
      "invalid",
    );
  });

  test("an answer to a question it didn't ask, and one given twice", () => {
    const { fills, damageHole } = breathed(
      wolf(),
      [[fighterId, false]],
      EIGHTEEN,
    );
    const roll = damageRollFillWithGroups(damageHole, [EIGHTEEN]);
    const missed = breathSaves(saveHole, []);
    const answers: readonly (readonly BattleFill[])[] = [
      [...fills, roll],
      [missed, roll],
    ];

    for (const answered of answers) {
      expect(
        resolveBattleSubject({ state: wolf(), subject, fills: answered }),
      ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
    }
  });
});

describe("dropping to 0 Hit Points", () => {
  test("a monster a breath drops is dead, and a character is dying", () => {
    const state = startBattleSessionRight({
      battleId: battleId("breath-drops-two"),
      combatants: [
        monster("winter_wolf", goblinId, 20),
        characterSeed({ initiative: 10, currentHp: 10, maxHp: 30 }),
        monster("goblin_warrior", otherId, 5),
      ],
    }).state;
    const after = afterBreath(
      state,
      [
        [fighterId, false],
        [otherId, false],
      ],
      EIGHTEEN,
    );

    expect(
      [fighterId, otherId].map((id) => [
        Number(requireCombatant(after, id).hp),
        zeroHpLifecycleIsTerminal(requireCombatant(after, id)),
      ]),
    ).toEqual([
      [0, false],
      [0, true],
    ]);
  });

  test("damage of twice a character's Hit Point maximum kills it outright", () => {
    const state = startBattleSessionRight({
      battleId: battleId("breath-kills"),
      combatants: [
        monster("winter_wolf", goblinId, 20),
        characterSeed({ initiative: 10, currentHp: 9, maxHp: 9 }),
      ],
    }).state;

    expect(
      zeroHpLifecycleIsTerminal(
        requireCombatant(
          afterBreath(state, [[fighterId, false]], EIGHTEEN),
          fighterId,
        ),
      ),
    ).toBe(true);
  });
});
