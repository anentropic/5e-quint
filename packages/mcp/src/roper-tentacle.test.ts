import { combatantId } from "@dnd/battle-runtime";
import { statBlockId } from "@dnd/shared/game-facts";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  characterSheet,
  monsterBattleInput,
  srdStatBlock,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import { createClassLevelPathBuild } from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import { wizardLevelPathScenario } from "../../character-creation-runtime/src/wizard-level-path-scenario.test-support.ts";
import {
  attacksFrom,
  hits,
  misses,
  noting,
  rolls,
} from "./damage-reaction-answers.test-support.ts";
import { battleOf } from "./damage-reaction-battle.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  CASTER,
  type Json,
  OGRE,
  SECOND_OGRE,
  SURFACES,
  Table,
  casts,
  hitPointsOf,
} from "./damage-reaction-table.test-support.ts";

const ROPER = "roper";
const SECOND_ROPER = "second-roper";
const HOLDING_PART = "Grappling Body Part Destroyed";
const FREE_PART = "Free Grappling Body Part Destroyed";

const CancellableSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      actionCancellation: Schema.Struct({
        tool: Schema.String,
        arguments: JsonSchema,
      }),
    }),
  }),
});

const monster = (id: string, statBlock: string, initiative: number) =>
  monsterBattleInput(
    combatantId(id),
    initiative,
    srdStatBlock(statBlockId(statBlock)),
  );

/** A Roper, whose turn it is, before two Ogres. */
const roperAndTwoOgres = () =>
  battleOf({
    battleIdText: "battle:roper",
    characters: [],
    monsters: [
      monster(ROPER, "stat_block_roper", 20),
      monster(OGRE, "stat_block_ogre", 10),
      monster(SECOND_OGRE, "stat_block_ogre", 5),
    ],
  });

/** Two Ropers, before two Ogres. */
const twoRopersAndTwoOgres = () =>
  battleOf({
    battleIdText: "battle:roper",
    characters: [],
    monsters: [
      monster(ROPER, "stat_block_roper", 20),
      monster(SECOND_ROPER, "stat_block_roper", 15),
      monster(OGRE, "stat_block_ogre", 10),
      monster(SECOND_OGRE, "stat_block_ogre", 5),
    ],
  });

/** A Roper, whose turn it is, before a Wizard who has Shield prepared. */
const roperAndWizard = () =>
  battleOf({
    battleIdText: "battle:roper",
    characters: [
      characterSheet({
        characterIdText: "character:wizard",
        combatantId: combatantId(CASTER),
        build: createClassLevelPathBuild(
          wizardLevelPathScenario,
          unitLibrary,
          9,
        ),
        initiative: 10,
        unitLibrary,
      }),
    ],
    monsters: [monster(ROPER, "stat_block_roper", 20)],
  });

const grapples = (
  table: Table,
  targetId: string,
  questions: Json[] = [],
  attackRoll: Answer = hits,
) =>
  table.act(casts("with Tentacle"), [
    noting(questions),
    attacksFrom(targetId, 60),
    attackRoll,
  ]);

/** The table reports the destroyed part that this act's text names. */
const reports = (table: Table, part: string, creatureId: string) =>
  table.act(
    ({ label, summary }) => label === part && summary.includes(creatureId),
    [],
  );

const conditionsOf = (played: Awaited<ReturnType<Table["act"]>>, id: string) =>
  played.operation.result.envelope.checkpoint.combatants.find(
    ({ combatantId: candidate }) => candidate === id,
  )?.conditions;

/** Gives up the act whose question is open. */
async function cancels(table: Table) {
  const { json } = await table.call("read_battle_state", {});
  const { tool, arguments: args } =
    Schema.decodeUnknownSync(CancellableSchema)(json).operation.result
      .actionCancellation;
  const { refused, text } = await table.call(tool, args);
  expect(refused, text).toBe(false);
}

const offeredSummaries = async (table: Table) =>
  (await table.acts()).map(({ summary }) => summary);

const offersTentacle = async (table: Table) =>
  (await offeredSummaries(table)).some((summary) =>
    summary.includes("with Tentacle"),
  );

const endTurns = async (table: Table, count: number) => {
  for (let turn = 0; turn < count; turn += 1) await table.endTurn();
};

// .references/srd-5.2.1/monsters-A-Z.md (Roper, Tentacle): "The target has the
// Grappled condition (escape DC 14) from one of six tentacles, and the target
// has the Poisoned condition until the grapple ends. The tentacle can be
// damaged, freeing a creature it has Grappled when destroyed [...] a destroyed
// tentacle regrows at the start of the roper's next turn."
describe.each(SURFACES)("the Roper's Tentacle on the %s surface", (surface) => {
  it("holds its target Poisoned, without damage, until the table reports the tentacle destroyed", async () => {
    await Table.play(surface, roperAndTwoOgres(), async (table) => {
      const before = await table.played("read_battle_state", {});
      const tentacleAsks: Json[] = [];
      const held = await grapples(table, OGRE, tentacleAsks);
      expect(tentacleAsks.map(({ kind }) => kind)).toEqual([
        "targetChoice",
        "attackRoll",
      ]);
      expect(hitPointsOf(held, OGRE)).toBe(hitPointsOf(before, OGRE));
      expect(conditionsOf(held, OGRE)).toEqual(["grappled", "poisoned"]);

      await table.endTurn();
      const ogreAsks: Json[] = [];
      await table.act(
        ({ summary }) => summary.includes("with Greatclub"),
        [noting(ogreAsks), attacksFrom(SECOND_OGRE, 5), misses],
      );
      expect(ogreAsks).toContainEqual(
        expect.objectContaining({
          kind: "attackRoll",
          rollMode: "disadvantage",
        }),
      );

      const freed = await reports(table, HOLDING_PART, OGRE);
      expect(conditionsOf(freed, OGRE)).toEqual([]);
      expect(hitPointsOf(freed, ROPER)).toBe(hitPointsOf(before, ROPER));
      await table.goesOn();
    });
  });

  it("tells the tentacles of two held creatures apart", async () => {
    await Table.play(surface, roperAndTwoOgres(), async (table) => {
      await grapples(table, OGRE);
      await endTurns(table, 3);
      await grapples(table, SECOND_OGRE);

      const freed = await reports(table, HOLDING_PART, SECOND_OGRE);
      expect(conditionsOf(freed, SECOND_OGRE)).toEqual([]);
      expect(conditionsOf(freed, OGRE)).toEqual(["grappled", "poisoned"]);
      await table.goesOn();
    });
  });

  it("has no attack left once its six free tentacles are destroyed, until its next turn", async () => {
    await Table.play(surface, roperAndTwoOgres(), async (table) => {
      for (let tentacle = 0; tentacle < 6; tentacle += 1) {
        expect(await offersTentacle(table)).toBe(true);
        await reports(table, FREE_PART, ROPER);
      }
      expect(await offersTentacle(table)).toBe(false);
      expect((await table.acts()).map(({ label }) => label)).not.toContain(
        FREE_PART,
      );

      await endTurns(table, 3);
      const held = await grapples(table, OGRE);
      expect(conditionsOf(held, OGRE)).toEqual(["grappled", "poisoned"]);
      await table.goesOn();
    });
  });

  // spells.md (Shield): "a +5 bonus to AC, including against the triggering
  // attack". A total of 25 hits the Wizard all the same, and 15 doesn't.
  it.each([
    ["holds a Wizard", hits, ["grappled", "poisoned"]],
    ["does nothing to a Wizard", rolls(15), []],
  ] as const)("%s who answers with Shield", async (_does, roll, held) => {
    await Table.play(surface, roperAndWizard(), async (table) => {
      const offered = await grapples(table, CASTER, [], roll);
      expect(conditionsOf(offered, CASTER)).toEqual([]);
      const after = await table.react(
        offered,
        "castTriggeredReactionSpell",
        [],
      );
      expect(after.operation.result.result?.tag).toBe("resolved");
      expect(conditionsOf(after, CASTER)).toEqual(held);
      expect(hitPointsOf(after, CASTER)).toBe(hitPointsOf(offered, CASTER));

      await table.endTurn();
      if (held.length > 0) {
        const freed = await reports(table, HOLDING_PART, CASTER);
        expect(conditionsOf(freed, CASTER)).toEqual([]);
      }
      await table.goesOn();
    });
  });

  // "Melee Attack Roll: +7, reach 60 ft."
  it("refuses each wrong answer, and is cancelled before its roll", async () => {
    const outOfReach = attacksFrom(OGRE, 65);
    const behindTotalCover = attacksFrom(OGRE, {
      distanceFeet: 60,
      cover: "total",
    });
    const withoutDistance: Answer = ({ kind }) =>
      kind === "targetChoice" ? { value: OGRE, spatialFacts: [] } : undefined;
    const impossibleDie: Answer = ({ kind }) =>
      kind === "attackRoll"
        ? {
            value: {
              total: 25,
              d20TestRoll: { tag: "single", naturalD20: 21 },
            },
          }
        : undefined;
    await Table.play(surface, roperAndTwoOgres(), async (table) => {
      for (const wrong of [
        [outOfReach],
        [behindTotalCover],
        [withoutDistance],
        [attacksFrom(ROPER, 5)],
        [attacksFrom("nobody", 5)],
        [attacksFrom(OGRE, 60), impossibleDie],
      ]) {
        await expect(table.act(casts("with Tentacle"), wrong)).rejects.toThrow(
          /"tag":"invalid"|INVALID_ARGUMENTS/u,
        );
        await cancels(table);
        expect(await offersTentacle(table)).toBe(true);
      }
      await table.goesOn();
    });
  });

  it("names the creature in each act, so that no two of them read the same", async () => {
    await Table.play(surface, twoRopersAndTwoOgres(), async (table) => {
      await grapples(table, OGRE);
      await table.endTurn();
      await grapples(table, SECOND_OGRE);
      expect(
        (await offeredSummaries(table)).filter((summary) =>
          summary.startsWith("Report"),
        ),
      ).toEqual([
        `Report that the body part grappling ${OGRE} is destroyed, which frees ${OGRE}.`,
        `Report that the body part grappling ${SECOND_OGRE} is destroyed, which frees ${SECOND_OGRE}.`,
        `Report that a body part of ${ROPER} that can grapple, and holds nobody, is destroyed.`,
        `Report that a body part of ${SECOND_ROPER} that can grapple, and holds nobody, is destroyed.`,
      ]);
      await table.goesOn();
    });
  });
});
