// Monster attacks that do more to a creature they drop to 0 Hit Points, played
// from the attack to the end of the battle.
import { combatantId } from "@dnd/battle-runtime";
import { statBlockId } from "@dnd/shared/game-facts";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  characterSheet,
  monsterBattleInput,
  srdStatBlock,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import {
  type ClassLevelPathScenario,
  createClassLevelPathBuild,
} from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { clericLevelPathScenario } from "../../character-creation-runtime/src/cleric-level-path-scenario.test-support.ts";
import { rangerLevelPathScenario } from "../../character-creation-runtime/src/ranger-level-path-scenario.test-support.ts";
import { wizardLevelPathScenario } from "../../character-creation-runtime/src/wizard-level-path-scenario.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import {
  attacksFrom,
  castsAt,
  hits,
  rolls,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { battleOf } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  casts,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";

const BITER = "biter";
const CLERIC = "cleric";
const WIZARD = "wizard";
const RANGER = "ranger";
const BYSTANDER = "bystander";

const monster = (id: string, statBlock: string, initiative: number) =>
  monsterBattleInput(
    combatantId(id),
    initiative,
    srdStatBlock(statBlockId(`stat_block_${statBlock}`)),
  );

const character = (
  id: string,
  scenario: ClassLevelPathScenario,
  initiative: number,
  currentHp: number,
) =>
  characterSheet({
    characterIdText: `character:${id}`,
    combatantId: combatantId(id),
    build: createClassLevelPathBuild(scenario, unitLibrary, 9),
    initiative,
    currentHp,
    unitLibrary,
  });

/** The monster, then its target with few Hit Points, then a Ranger. */
const againstParty = (
  statBlock: string,
  targetId: string,
  target: ClassLevelPathScenario,
  targetHp: number,
) =>
  battleOf({
    battleIdText: "battle:zero-hit-points-on-hit",
    characters: [
      character(targetId, target, 10, targetHp),
      character(RANGER, rangerLevelPathScenario, 5, 40),
    ],
    monsters: [monster(BITER, statBlock, 20)],
  });

const againstCleric = (statBlock: string, clericHp: number) =>
  againstParty(statBlock, CLERIC, clericLevelPathScenario, clericHp);

const againstWizard = () =>
  againstParty("phase_spider", WIZARD, wizardLevelPathScenario, 5);

const againstMonster = (statBlock: string, bystander: string) =>
  battleOf({
    battleIdText: "battle:zero-hit-points-on-hit",
    characters: [],
    monsters: [
      monster(BITER, statBlock, 20),
      monster(BYSTANDER, bystander, 10),
    ],
  });

/** Spends nothing to stay up, and doesn't knock the target out. */
const dealsOrdinaryDamage: Answer = (hole) =>
  hole.kind === "attackDamageDisposition"
    ? { value: { kind: "ordinaryDamage" } }
    : undefined;

const succeedsDeathSave: Answer = (hole) =>
  hole.kind === "deathSavingThrow" ? { value: 12 } : undefined;

const endsPoisoned: Answer = (hole) =>
  hole.kind === "conditionChoice" ? { value: "poisoned" } : undefined;

const bites = (table: Table, targetId: string, attackRoll: Answer = hits) =>
  table.act(casts("Bite"), [
    attacksFrom(targetId, 5),
    attackRoll,
    rollsTwos,
    dealsOrdinaryDamage,
  ]);

/** The Wizard answers the bite's hit with Shield, and the hit goes on. */
const castsShield = (
  table: Table,
  offered: Awaited<ReturnType<Table["act"]>>,
) =>
  table.react(offered, "castTriggeredReactionSpell", [
    rollsTwos,
    dealsOrdinaryDamage,
  ]);

/** The Ranger ends the target's Poisoned with Lesser Restoration. */
const cures = (table: Table, targetId: string) =>
  table.act(casts("Lesser Restoration"), [castsAt(targetId), endsPoisoned]);

const StateSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      envelope: Schema.Struct({
        checkpoint: Schema.Struct({
          combatants: Schema.Array(
            Schema.Struct({
              combatantId: Schema.String,
              hp: Schema.Number,
              conditions: Schema.Array(Schema.String),
              zeroHpLifecycle: Schema.Unknown,
              bodyAbsorbed: Schema.optionalKey(Schema.Unknown),
            }),
          ),
        }),
      }),
    }),
  }),
});

/** What the table reads about the creature. */
async function creature(table: Table, id: string) {
  const { json } = await table.call("read_battle_state", {});
  const { combatants } =
    Schema.decodeUnknownSync(StateSchema)(json).operation.result.envelope
      .checkpoint;
  return combatants.find((candidate) => candidate.combatantId === id);
}

const EndedSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      characters: Schema.Array(
        Schema.Struct({
          characterId: Schema.String,
          session: Schema.Struct({
            hitPoints: Schema.Unknown,
            conditions: Schema.Array(Schema.String),
          }),
        }),
      ),
    }),
  }),
});

/** Ends the battle, and gives the sheet the character leaves it with. */
async function sheetAfter(table: Table, id: string) {
  const { refused, text, json } = await table.call("end_battle", {});
  if (refused) throw new Error(text);
  return Schema.decodeUnknownSync(EndedSchema)(
    json,
  ).operation.result.characters.find(
    ({ characterId }) => characterId === `character:${id}`,
  )?.session;
}

const STABLE = {
  policy: "usesDeathSavingThrows",
  deathSaves: { tag: "stable" },
};

/** The sheet a cured creature leaves the battle with. */
const STABLE_SHEET = {
  hitPoints: { tag: "zero", lifecycle: { tag: "stable" } },
  conditions: ["incapacitated", "prone"],
};

const AFFLICTED = ["paralyzed", "poisoned", "unconscious"];

describe.each(SURFACES)("attacks at 0 Hit Points on the %s surface", (on) => {
  // monsters-A-Z.md, Phase Spider: "If this damage reduces the target to 0 Hit
  // Points, the target becomes Stable, and it has the Poisoned condition for 1
  // hour. While Poisoned, the target also has the Paralyzed condition."
  describe("Phase Spider's Bite", () => {
    it("leaves a character Stable, Poisoned and Paralyzed until cured", async () => {
      await Table.play(on, againstCleric("phase_spider", 5), async (table) => {
        await bites(table, CLERIC);
        const bitten = await creature(table, CLERIC);
        expect(bitten).toMatchObject({ hp: 0, zeroHpLifecycle: STABLE });
        expect(bitten?.conditions).toEqual(expect.arrayContaining(AFFLICTED));

        await table.endTurn();
        // A Stable creature makes no Death Saving Throw.
        expect((await table.acts()).map(({ label }) => label)).toEqual([
          "End Turn",
        ]);
        await table.endTurn();

        await cures(table, CLERIC);
        const cured = await creature(table, CLERIC);
        expect(cured).toMatchObject({ hp: 0, zeroHpLifecycle: STABLE });
        expect(cured?.conditions).not.toContain("poisoned");
        expect(cured?.conditions).not.toContain("paralyzed");

        await table.endTurn();
        expect(await sheetAfter(table, CLERIC)).toMatchObject(STABLE_SHEET);
      });
    });

    // Its total of 25 beats the Wizard's Armor Class with Shield's 5 too.
    it("does the same after a Shield that doesn't stop it", async () => {
      await Table.play(on, againstWizard(), async (table) => {
        const offered = await bites(table, WIZARD);
        expect(await creature(table, WIZARD)).toMatchObject({ hp: 5 });
        await castsShield(table, offered);
        const bitten = await creature(table, WIZARD);
        expect(bitten).toMatchObject({ hp: 0, zeroHpLifecycle: STABLE });
        expect(bitten?.conditions).toEqual(expect.arrayContaining(AFFLICTED));

        await table.endTurn();
        await table.endTurn();
        await cures(table, WIZARD);
        await table.endTurn();
        expect(await sheetAfter(table, WIZARD)).toMatchObject(STABLE_SHEET);
      });
    });

    it("does nothing to a target whose Shield stops it", async () => {
      await Table.play(on, againstWizard(), async (table) => {
        await castsShield(table, await bites(table, WIZARD, rolls(15)));
        expect(await creature(table, WIZARD)).toMatchObject({
          hp: 5,
          conditions: [],
        });
        await table.endTurn();
        await table.goesOn();
      });
    });

    // Within 5 feet of an Unconscious target the second hit is critical.
    it("starts Death Saving Throws with a Multiattack's second Bite", async () => {
      await Table.play(on, againstCleric("phase_spider", 5), async (table) => {
        await table.act(({ label }) => label === "Multiattack", []);
        await bites(table, CLERIC);
        expect(await creature(table, CLERIC)).toMatchObject({
          zeroHpLifecycle: STABLE,
        });
        await bites(table, CLERIC);
        expect(await creature(table, CLERIC)).toMatchObject({
          hp: 0,
          zeroHpLifecycle: {
            deathSaves: {
              tag: "dying",
              deathSaves: { successes: 0, failures: 2 },
            },
          },
        });

        await table.act(casts("End Turn"), [succeedsDeathSave]);
        await table.endTurn();
        await cures(table, CLERIC);
        await table.endTurn();
        expect(await sheetAfter(table, CLERIC)).toMatchObject({
          hitPoints: {
            tag: "zero",
            lifecycle: {
              tag: "unstable",
              deathSaves: { successes: 1, failures: 2 },
            },
          },
        });
      });
    });

    it("leaves a monster Stable too", async () => {
      await Table.play(
        on,
        againstMonster("phase_spider", "goblin_minion"),
        async (table) => {
          await bites(table, BYSTANDER);
          const bitten = await creature(table, BYSTANDER);
          expect(bitten).toMatchObject({ hp: 0, zeroHpLifecycle: STABLE });
          expect(bitten?.conditions).toEqual(expect.arrayContaining(AFFLICTED));
          await table.endTurn();
          expect((await table.acts()).map(({ label }) => label)).toEqual([
            "End Turn",
          ]);
          await table.goesOn();
        },
      );
    });

    it("kills a creature whose maximum the leftover damage reaches", async () => {
      await Table.play(
        on,
        againstMonster("phase_spider", "rat"),
        async (table) => {
          await bites(table, BYSTANDER);
          expect(await creature(table, BYSTANDER)).toMatchObject({
            hp: 0,
            zeroHpLifecycle: { policy: "diesAtZeroHp", dead: true },
          });
          await table.goesOn();
        },
      );
    });
  });

  // monsters-A-Z.md, Gibbering Mouther: "The target dies if it is reduced to 0
  // Hit Points by this attack. Its body is then absorbed into the mouther,
  // leaving only equipment behind."
  describe("Gibbering Mouther's Bite", () => {
    it("kills a character and absorbs the body", async () => {
      await Table.play(
        on,
        againstCleric("gibbering_mouther", 3),
        async (table) => {
          await bites(table, CLERIC);
          expect(await creature(table, CLERIC)).toMatchObject({
            hp: 0,
            zeroHpLifecycle: { deathSaves: { tag: "dead" } },
            bodyAbsorbed: true,
          });
          await table.endTurn();
          expect(await sheetAfter(table, CLERIC)).toMatchObject({
            hitPoints: { tag: "zero", lifecycle: { tag: "dead" } },
          });
        },
      );
    });
  });
});
