// SRD 5.2.1 monsters-A-Z.md, "Oni", "Shield Guardian" and "Troll",
// Regeneration, as a table plays it: it starts the battle, attacks the monster,
// ends the turns and ends the battle, and is asked nothing about the trait.
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  declines,
  hits,
  knocksNobodyOut,
  rollsHighest,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { berserkerAnd } from "./damage-reaction-battle.test-support.ts";
import type { Played } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  BARBARIAN,
  creatureOf,
  hitPointsOf,
  type Json,
  offeredCommands,
  SURFACES,
  type Surface,
  Table,
} from "./damage-reaction-table.test-support.ts";

const GIANT = "giant";
const MONSTER = "monster";

/** The giants' weapons, with the most that a hit of each deals. */
const GIANTS = {
  fire: { statBlockId: "stat_block_fire_giant", weapon: "Flame Sword" },
  frost: { statBlockId: "stat_block_frost_giant", weapon: "Frost Axe" },
  storm: { statBlockId: "stat_block_storm_giant", weapon: "Storm Sword" },
} as const;
const HIGHEST_FIRE_HIT = 4 * 6 + 7 + 3 * 6;
const HIGHEST_FROST_HIT = 2 * 12 + 6 + 2 * 8;

/** The giant's turn, and then the monster's. */
const startsBattle = (
  surface: Surface,
  giant: keyof typeof GIANTS,
  monster: string,
  game: (table: Table) => Promise<void>,
) =>
  Table.start(
    surface,
    [
      { combatantId: GIANT, statBlockId: GIANTS[giant].statBlockId },
      { combatantId: MONSTER, statBlockId: `stat_block_${monster}` },
    ],
    game,
  );

const strikes = (table: Table, giant: keyof typeof GIANTS) =>
  table.act(
    ({ summary }) => summary.includes(GIANTS[giant].weapon),
    [attacksFrom(MONSTER, 5), hits, rollsHighest, knocksNobodyOut],
  );

const takesMultiattack = (table: Table) =>
  table.act(({ label }) => label === "Multiattack", []);

const OccurrencesSchema = Schema.Struct({
  occurrences: Schema.Array(
    Schema.Struct({ occurrenceId: Schema.String, kind: Schema.String }),
  ),
});
/** Puts what happens as the turn starts in the order these kinds are listed. */
const inOrder =
  (...kinds: readonly string[]): Answer =>
  (hole: Json) => {
    if (hole.kind !== "startTurnOccurrenceOrder") return undefined;
    const { occurrences } = Schema.decodeUnknownSync(OccurrencesSchema)(hole);
    return {
      value: {
        occurrenceIds: kinds.map(
          (kind) =>
            occurrences.find((candidate) => candidate.kind === kind)
              ?.occurrenceId ?? kind,
        ),
      },
    };
  };

/** Burning deals 2 of its 1d4 Fire damage. */
const burnsForTwo: Answer = (hole) =>
  hole.kind === "rolledDice" && hole.spellTurnStartDamage !== undefined
    ? { value: [{ results: [2] }] }
    : undefined;

const endsTurn = (table: Table, ...answers: readonly Answer[]) =>
  table.act(({ label }) => label === "End Turn", answers);

/** A Fire Elemental's hit starts the Oni burning, and its turn ends. */
const burningOni = (
  surface: Surface,
  game: (table: Table, burned: Played) => Promise<void>,
) =>
  Table.start(
    surface,
    [
      { combatantId: "elemental", statBlockId: "stat_block_fire_elemental" },
      { combatantId: MONSTER, statBlockId: "stat_block_oni" },
    ],
    async (table) =>
      game(
        table,
        await table.act(
          ({ summary }) => summary.endsWith("with Burn."),
          [attacksFrom(MONSTER, 5), hits, rollsTwos, knocksNobodyOut],
        ),
      ),
  );

const ONI_HIT_POINTS = 119;

describe.each(SURFACES)("Regeneration on the %s surface", (surface) => {
  it.each(["oni", "shield_guardian"])(
    "%s regains 10 Hit Points as its turn starts, whatever hurt it",
    async (monster) => {
      await startsBattle(surface, "fire", monster, async (table) => {
        const hurt = hitPointsOf(await strikes(table, "fire"), MONSTER);

        const itsTurn = await table.endTurn();

        expect(hitPointsOf(itsTurn, MONSTER)).toBe(Number(hurt) + 10);
        await table.goesOn();
      });
    },
  );

  it("a Troll regains 15 Hit Points as its turn starts", async () => {
    await startsBattle(surface, "frost", "troll", async (table) => {
      const hurt = await strikes(table, "frost");
      expect(hitPointsOf(hurt, MONSTER)).toBe(94 - HIGHEST_FROST_HIT);

      const itsTurn = await table.endTurn();

      expect(hitPointsOf(itsTurn, MONSTER)).toBe(94 - HIGHEST_FROST_HIT + 15);
      await table.goesOn();
    });
  });

  it("a Troll that took Fire damage regains nothing on its next turn, and again on the one after", async () => {
    await startsBattle(surface, "fire", "troll", async (table) => {
      await strikes(table, "fire");

      const nextTurn = await table.endTurn();
      expect(hitPointsOf(nextTurn, MONSTER)).toBe(94 - HIGHEST_FIRE_HIT);

      await table.endTurn();
      const turnAfter = await table.endTurn();
      expect(hitPointsOf(turnAfter, MONSTER)).toBe(94 - HIGHEST_FIRE_HIT + 15);
      await table.goesOn();
    });
  });

  it.each([
    { monster: "troll", hitsTaken: 2, regained: 15 },
    { monster: "troll_limb", hitsTaken: 1, regained: 5 },
  ])(
    "$monster lies Unconscious at 0 Hit Points, and gets up as its turn starts",
    async ({ monster, hitsTaken, regained }) => {
      await startsBattle(surface, "storm", monster, async (table) => {
        await takesMultiattack(table);
        let struck = await strikes(table, "storm");
        for (let hit = 1; hit < hitsTaken; hit += 1) {
          struck = await strikes(table, "storm");
        }
        expect(creatureOf(struck, MONSTER)).toMatchObject({
          hp: 0,
          conditions: expect.arrayContaining(["unconscious"]),
          zeroHpLifecycle: { dead: false },
        });

        const itsTurn = await table.endTurn();

        expect(creatureOf(itsTurn, MONSTER)).toMatchObject({
          hp: regained,
          conditions: expect.not.arrayContaining(["unconscious"]),
          zeroHpLifecycle: { dead: false },
        });
        await table.goesOn();
      });
    },
  );

  it.each([
    { monster: "troll", hitsTaken: 2 },
    { monster: "troll_limb", hitsTaken: 1 },
  ])(
    "$monster that Fire damage took to 0 Hit Points dies as its turn starts",
    async ({ monster, hitsTaken }) => {
      await startsBattle(surface, "fire", monster, async (table) => {
        await takesMultiattack(table);
        let struck = await strikes(table, "fire");
        for (let hit = 1; hit < hitsTaken; hit += 1) {
          struck = await strikes(table, "fire");
        }
        expect(creatureOf(struck, MONSTER)).toMatchObject({
          hp: 0,
          zeroHpLifecycle: { dead: false },
        });

        const itsTurn = await table.endTurn();

        expect(creatureOf(itsTurn, MONSTER)).toMatchObject({
          hp: 0,
          zeroHpLifecycle: { dead: true },
        });
        await table.startTurn();
        await table.goesOn();
      });
    },
  );

  it.each([
    {
      first: "regeneration",
      second: "burningDamage",
      // The Oni is whole again before it burns.
      left: ONI_HIT_POINTS - 2,
    },
    {
      first: "burningDamage",
      second: "regeneration",
      left: ONI_HIT_POINTS,
    },
  ])(
    "an Oni that burns too is asked for the order, and takes $first first",
    async ({ first, second, left }) => {
      await burningOni(surface, async (table, burned) => {
        expect(hitPointsOf(burned, MONSTER)).toBe(ONI_HIT_POINTS - 7);

        const itsTurn = await endsTurn(
          table,
          inOrder(first, second),
          burnsForTwo,
        );

        expect(hitPointsOf(itsTurn, MONSTER)).toBe(left);
        await table.goesOn();
      });
    },
  );

  it("refuses an order that leaves Regeneration out, repeats it or names something else, and goes on", async () => {
    await burningOni(surface, async (table) => {
      await expect(
        endsTurn(table, inOrder("regeneration", "regeneration")),
      ).rejects.toThrow("occurrence");
      const open = await table.played("read_battle_state", {});
      for (const wrong of [["regeneration"], ["regeneration", "deathSave"]]) {
        await expect(table.settle(open, [inOrder(...wrong)])).rejects.toThrow(
          "ccurrence",
        );
      }
      expect((await table.call("end_battle", {})).refused).toBe(true);

      const itsTurn = await table.settle(open, [
        inOrder("regeneration", "burningDamage"),
        burnsForTwo,
      ]);

      expect(hitPointsOf(itsTurn, MONSTER)).toBe(ONI_HIT_POINTS - 2);
      await table.goesOn();
    });
  });

  it("a Troll hurt by Retaliation in its own turn regenerates as the next one starts", async () => {
    await Table.play(surface, berserkerAnd("troll", MONSTER), async (table) => {
      const offered = await table.act(
        ({ summary }) => summary.includes("Rend"),
        [attacksFrom(BARBARIAN, 5), hits, rollsTwos, declines],
      );
      expect(offeredCommands(offered)).toContain("retaliationAttack");
      const struck = await table.react(offered, "retaliationAttack", [
        attacksFrom(MONSTER, 5),
        hits,
        rollsTwos,
        declines,
      ]);
      const hurt = Number(hitPointsOf(struck, MONSTER));
      expect(hurt).toBeLessThan(94);

      await table.endTurn();
      const nextTurn = await table.endTurn();

      expect(hitPointsOf(nextTurn, MONSTER)).toBe(Math.min(94, hurt + 15));
      await table.goesOn();
    });
  });
});
