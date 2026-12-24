// A monster's breath, played through an MCP client from the act the battle
// offers to the end of the battle. The table answers what it is asked.
// RAW: .references/srd-5.2.1/monsters-A-Z.md, "Winter Wolf", "Cold Breath
// (Recharge 5-6)": "Constitution Saving Throw: DC 12, each creature in a
// 15-foot Cone. Failure: 18 (4d8) Cold damage. Success: Half damage."
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  declines,
  failsSave,
  hits,
  noting,
  reportsAsAsked,
  rollsSpellDamage,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { wolfAndTwoAnswerers } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  BARBARIAN,
  hitPointsOf,
  type Json,
  JsonSchema,
  offeredCommands,
  SURFACES,
  Table,
  WARLOCK,
  WOLF,
} from "./damage-reaction-table.test-support.ts";

const coldBreath = ({ summary }: { readonly summary: string }) =>
  summary.includes("Cold Breath");

/** The creatures the table rules are in the Cone, and whether each one saves. */
const breathesOn =
  (
    saves: Readonly<Record<string, boolean>>,
    reports: (hole: Json) => readonly Json[] = () => [],
    area: Json = {},
  ): Answer =>
  (hole) =>
    hole.kind === "savingThrowOutcome"
      ? {
          value: {
            area: {
              originAnchorId: WOLF,
              affectedTargetIds: Object.keys(saves),
              ...area,
            },
            outcomes: Object.entries(saves).map(([targetId, succeeded]) => ({
              targetId,
              succeeded,
              d20TestRoll: { tag: "single", naturalD20: succeeded ? 18 : 2 },
            })),
          },
          spatialFacts: reports(hole),
        }
      : undefined;

const rollsRecharge =
  (roll: number): Answer =>
  (hole) =>
    hole.kind === "statBlockRechargeRoll"
      ? {
          value: Schema.decodeUnknownSync(
            Schema.Struct({ rechargeTargets: Schema.Array(Schema.String) }),
          )(hole).rechargeTargets.map((target) => ({ target, roll })),
        }
      : undefined;

const bothInTheCone = { [BARBARIAN]: false, [WARLOCK]: true };
const endsTurn = ({ label }: { readonly label: string }) =>
  label === "End Turn";

/** How the reply says the chosen act is cancelled. */
const cancellationIn = (reply: unknown): Json =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      operation: Schema.Struct({
        result: Schema.Struct({
          actionCancellation: Schema.Struct({ arguments: JsonSchema }),
        }),
      }),
    }),
  )(reply).operation.result.actionCancellation.arguments;

const breathIsOffered = async (table: Table) =>
  (await table.acts()).some(coldBreath);

describe.each(SURFACES)("a monster's breath on the %s surface", (surface) => {
  it("damages the creatures in its Cone, lets them react, recharges, and the battle ends", async () => {
    await Table.play(surface, wolfAndTwoAnswerers(), async (table) => {
      const before = await table.played("read_battle_state", {});
      const questions: Json[] = [];
      const breathed = await table.act(coldBreath, [
        noting(questions),
        breathesOn(bothInTheCone, reportsAsAsked),
        rollsSpellDamage(5, 5, 5, 4),
      ]);
      const taken = (id: string) =>
        Number(hitPointsOf(before, id)) - Number(hitPointsOf(breathed, id));

      expect(questions.map(({ kind }) => kind)).toEqual([
        "savingThrowOutcome",
        "rolledDice",
      ]);
      expect([taken(BARBARIAN), taken(WARLOCK), taken(WOLF)]).toEqual([
        19, 9, 0,
      ]);
      expect(offeredCommands(breathed)).toContain("retaliationAttack");

      const struck = await table.react(breathed, "retaliationAttack", [
        attacksFrom(WOLF, 5),
        hits,
        rollsTwos,
        declines,
      ]);
      expect(offeredCommands(struck)).toContain("castTriggeredReactionSpell");
      table.returnsToTheAct();
      const rebuked = await table.react(struck, "castTriggeredReactionSpell", [
        failsSave(WOLF),
        rollsSpellDamage(5, 5, 5, 5),
      ]);
      expect(rebuked.operation.result.result?.tag).toBe("resolved");
      expect(
        Number(hitPointsOf(struck, WOLF)) - Number(hitPointsOf(rebuked, WOLF)),
      ).toBe(20);

      // The breath took the wolf's action, and waits for its Recharge roll.
      expect(await breathIsOffered(table)).toBe(false);
      for (const roll of [4, 5]) {
        await table.act(endsTurn, []);
        await table.act(endsTurn, []);
        await table.act(endsTurn, [rollsRecharge(roll)]);
        expect(await breathIsOffered(table)).toBe(roll === 5);
      }
      await table.goesOn();
    });
  });

  it("asks again after each wrong answer, and offers no Reaction the table doesn't report", async () => {
    await Table.play(surface, wolfAndTwoAnswerers(), async (table) => {
      const wrong: readonly (readonly [Answer, string])[] = [
        [
          breathesOn(bothInTheCone, undefined, { originAnchorId: BARBARIAN }),
          "The area starts from the creature that takes the action.",
        ],
        [
          breathesOn({ ogre: false }),
          "Each creature in the area is on the battlefield, and listed once.",
        ],
        [
          breathesOn(bothInTheCone, undefined, {
            affectedTargetIds: [BARBARIAN],
          }),
          "Each creature in the area makes one saving throw, and no other creature makes one.",
        ],
      ];
      await expect(
        table.act(coldBreath, [wrong[0]?.[0] ?? breathesOn({})]),
      ).rejects.toThrow(wrong[0]?.[1]);
      for (const [answer, message] of wrong.slice(1)) {
        await expect(
          table.settle(await table.played("read_battle_state", {}), [answer]),
        ).rejects.toThrow(message);
      }
      const settled = await table.settle(
        await table.played("read_battle_state", {}),
        [breathesOn(bothInTheCone), rollsSpellDamage(5, 5, 5, 4)],
      );
      expect(offeredCommands(settled)).toEqual([]);
      expect(settled.operation.result.result?.tag).toBe("resolved");
      await table.goesOn();
    });
  });

  it("can catch nobody, and still takes the action", async () => {
    await Table.play(surface, wolfAndTwoAnswerers(), async (table) => {
      const missed = await table.act(coldBreath, [breathesOn({})]);

      expect(missed.operation.result.result?.tag).toBe("resolved");
      expect(await breathIsOffered(table)).toBe(false);
      await table.goesOn();
    });
  });
});

// A regular host opens an act with its first answer, so it has none to cancel.
it("a monster's breath on the chatgpt surface can be cancelled before its first answer, and is offered again", async () => {
  await Table.play("chatgpt", wolfAndTwoAnswerers(), async (table) => {
    const [ready] = (await table.acts()).find(coldBreath)?.readyCalls ?? [];
    if (ready === undefined) throw new Error("Expected the breath's call.");
    await table.played(ready.tool, ready.arguments);
    const { json } = await table.call("read_battle_state", {});
    const cancelled = await table.call(
      "cancel_battle_action",
      cancellationIn(json),
    );

    expect(cancelled.refused).toBe(false);
    expect(await breathIsOffered(table)).toBe(true);
    await table.goesOn();
  });
});
