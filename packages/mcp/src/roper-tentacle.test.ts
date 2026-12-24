import { combatantId } from "@dnd/battle-runtime";
import { statBlockId } from "@dnd/shared/game-facts";
import { describe, expect, it } from "vitest";
import {
  battleSessionFromSheets,
  monsterBattleInput,
  srdStatBlock,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import {
  attacksFrom,
  hits,
  misses,
  noting,
} from "./damage-reaction-answers.test-support.ts";
import {
  type Battle,
  type Json,
  OGRE,
  SECOND_OGRE,
  SURFACES,
  Table,
  hitPointsOf,
} from "./damage-reaction-table.test-support.ts";

const ROPER = "roper";
const HOLDING_PART = "Grappling Body Part Destroyed";
const FREE_PART = "Free Grappling Body Part Destroyed";

/** A Roper, whose turn it is, before two Ogres. */
function roperAndTwoOgres(): Battle {
  const monster = (id: string, statBlock: string, initiative: number) =>
    monsterBattleInput(
      combatantId(id),
      initiative,
      srdStatBlock(statBlockId(statBlock)),
    );
  return {
    sheets: [],
    session: battleSessionFromSheets({
      battleIdText: "battle:roper",
      characters: [],
      monsters: [
        monster(ROPER, "stat_block_roper", 20),
        monster(OGRE, "stat_block_ogre", 10),
        monster(SECOND_OGRE, "stat_block_ogre", 5),
      ],
    }),
  };
}

const grapples = (table: Table, targetId: string, questions: Json[] = []) =>
  table.act(
    ({ summary }) => summary.includes("with Tentacle"),
    [noting(questions), attacksFrom(targetId, 60), hits],
  );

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
});
