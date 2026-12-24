// Every wrong answer to the questions of a trait's damage is refused with what it
// has to be, and the battle goes on after the right one.
import { describe, expect, it } from "vitest";
import { berserkerAnd } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  BARBARIAN,
  hitPointsOf,
  type Json,
  offeredCommands,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";
import {
  dealsDamage,
  factsAsked,
  grapplesFrom,
  isGrappled,
  pricksAsAsked,
  reaches,
  reactionFacts,
  rollsTraitDamage,
  standsIn,
} from "./trait-damage-answers.test-support.ts";

const MONSTER = "monster";

/** Answers the open question, or takes the act that asks it. */
async function answers(table: Table, ...given: readonly Answer[]) {
  const open = await table.played("read_battle_state", {});
  return open.operation.result.envelope.frontier.kind === "holes"
    ? table.settle(open, given)
    : dealsDamage(table, ...given);
}

type Facts = (asked: Json, reaction: Json) => readonly Json[];
/** Reports these facts, made from what the question asks. */
const reports =
  (facts: Facts): Answer =>
  (hole) => {
    const asked = factsAsked(hole);
    const [reaction = {}] = reactionFacts(hole);
    return asked === undefined
      ? undefined
      : { spatialFacts: facts(asked, reaction) };
  };

async function refuses(
  table: Table,
  message: string,
  wrong: readonly Facts[],
): Promise<void> {
  for (const facts of wrong) {
    await expect(
      answers(table, reports(facts)),
      facts.toString(),
    ).rejects.toThrow(message);
  }
}

/** Refuses wrong dice, and neither the damage nor the battle can be left. */
async function refusesWrongDice(
  table: Table,
  reached: Answer,
  wrong: readonly (readonly Json[])[],
): Promise<void> {
  for (const value of wrong) {
    await expect(
      answers(table, reached, (hole) =>
        hole.kind === "rolledDice" ? { value } : undefined,
      ),
      JSON.stringify(value),
    ).rejects.toThrow(/dice|die/iu);
  }
  const cancelled = await table.call("cancel_battle_action", {
    expectedSelectionId: "battle-action-selection:1",
  });
  expect(cancelled.refused).toBe(true);
  await expect(table.endTurn()).rejects.toThrow("Not among");
  expect((await table.call("end_battle", {})).refused).toBe(true);
}

describe.each(SURFACES)(
  "a wrong answer about trait damage on the %s surface",
  (surface) => {
    it("the Salamander's Fire Aura names whom it can reach, and the battle goes on", async () => {
      await Table.play(
        surface,
        berserkerAnd("salamander", MONSTER),
        async (table) => {
          const ending = await table.endTurn();
          const reached = { targetIds: [BARBARIAN] };
          await refuses(table, "naming each other living creature", [
            () => [],
            (_asked, reaction) => [reaction],
            (asked) => [{ ...asked, targetIds: [MONSTER] }],
            (asked) => [{ ...asked, targetIds: ["nobody"] }],
            (asked) => [{ ...asked, targetIds: [BARBARIAN, BARBARIAN] }],
            (asked) => [{ ...asked, ...reached, radiusFeet: 10 }],
            (asked) => [{ ...asked, ...reached, affects: "eachCreature" }],
            (asked) => [{ ...asked, ...reached, sourceCombatantId: BARBARIAN }],
            (asked) => [
              { ...asked, ...reached },
              { ...asked, ...reached },
            ],
            () => [
              {
                kind: "creatureInHarmfulPlace",
                creatureId: MONSTER,
                place: "sunlight",
                inPlace: true,
              },
            ],
          ]);
          await refuses(table, "has to match", [
            (asked, reaction) => [
              { ...asked, ...reached },
              { ...reaction, rangeFeet: 10 },
            ],
            (asked, reaction) => [
              { ...asked, ...reached },
              { ...reaction, reactorId: MONSTER },
            ],
          ]);
          await refuses(table, "at most one witness", [
            (asked, reaction) => [{ ...asked, ...reached }, reaction, reaction],
          ]);
          await refusesWrongDice(table, reaches(BARBARIAN), [
            [],
            [{ results: [3] }],
            [{ results: [3, 7] }],
            [{ results: [3, 0] }],
            [{ results: [3, 3, 3] }],
            [{ results: [3, 3] }, { results: [3] }],
          ]);

          const burned = await answers(table, rollsTraitDamage);

          expect(offeredCommands(burned)).toContain("retaliationAttack");
          expect(hitPointsOf(burned, BARBARIAN)).toBeLessThan(
            Number(hitPointsOf(ending, BARBARIAN)),
          );
          await table.passes(burned, []);
          await table.endTurn();
          await table.goesOn();
        },
      );
    });

    it("Barbed Hide takes only the reports it asks for, and the battle goes on", async () => {
      await Table.play(
        surface,
        berserkerAnd("barbed_devil", MONSTER),
        async (table) => {
          await table.endTurn();
          await table.act(
            ({ label, summary }) => `${label} ${summary}`.includes("Grapple"),
            [grapplesFrom(BARBARIAN, MONSTER), isGrappled],
          );
          await table.endTurn();
          await refuses(table, "The battle knows whom the trait damages", [
            () => [
              {
                kind: "traitEmanationDamageTargets",
                sourceCombatantId: MONSTER,
                radiusFeet: 5,
                affects: "eachCreature",
                targetIds: [BARBARIAN],
              },
            ],
          ]);
          await refuses(table, "has to match", [
            (_asked, reaction) => [{ ...reaction, damageSourceId: BARBARIAN }],
          ]);
          await refuses(table, "at most one witness", [
            (_asked, reaction) => [reaction, reaction],
          ]);
          await refusesWrongDice(table, pricksAsAsked, [
            [],
            [{ results: [11] }],
          ]);

          await table.passes(await answers(table, rollsTraitDamage), []);
          await table.endTurn();
          await table.goesOn();
        },
      );
    });

    it("the Vampire Spawn is in sunlight or not, and the battle goes on", async () => {
      await Table.start(
        surface,
        [
          {
            combatantId: MONSTER,
            statBlockId: "stat_block_vampire_spawn",
            size: "medium",
          },
          { combatantId: "giant", statBlockId: "stat_block_hill_giant" },
        ],
        async (table) => {
          await refuses(table, "whether the creature is in the place", [
            () => [],
            (asked) => [
              { ...asked, inPlace: true },
              { ...asked, inPlace: false },
            ],
            (asked) => [{ ...asked, creatureId: "giant", inPlace: true }],
            (asked) => [{ ...asked, place: "runningWater", inPlace: true }],
          ]);
          await answers(table, standsIn());
          await table.endTurn();
          await refuses(table, "whether the creature is in the place", [
            () => [],
            (asked) => [{ ...asked, place: "sunlight", inPlace: true }],
          ]);
          await answers(table, standsIn("runningWater"));
          await table.goesOn();
        },
      );
    });
  },
);
