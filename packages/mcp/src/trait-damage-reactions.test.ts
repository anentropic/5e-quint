// Two Berserkers that one aura burns: each is damaged once and takes its own
// Retaliation or not, on a server that is stopped at every question.
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  declines,
  hits,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { berserkerAnd } from "./damage-reaction-battle.test-support.ts";
import type { Played } from "./damage-reaction-played.test-support.ts";
import {
  BARBARIAN,
  hitPointsOf,
  offeredCommands,
  reactionIsAvailable,
  SURFACES,
  type Surface,
  Table,
} from "./damage-reaction-table.test-support.ts";
import {
  dealsDamage,
  reaches,
  rollsTraitDamage,
} from "./trait-damage-answers.test-support.ts";

const MONSTER = "monster";
const SECOND = "second-barbarian";

/** Only the Reaction offered now is declined. */
async function declinesOne(table: Table, surface: Surface, offered: Played) {
  const { decisionHole, replaySubject } =
    offered.operation.result.envelope.frontier;
  const fill = {
    kind: "interruptDecision",
    holeId: decisionHole?.holeId,
    value: {
      kind: "decline",
      responderId: decisionHole?.eligibleResponders[0],
    },
  };
  return surface === "chatgpt"
    ? table.played("decline_reaction", { fill })
    : table.answer(replaySubject, fill);
}

describe.each(SURFACES)("an aura on two Berserkers, %s surface", (surface) => {
  it.each([
    { reacts: [true, true] },
    { reacts: [true, false] },
    { reacts: [false, true] },
    { reacts: [false, false] },
  ])(
    "burns each once in a saved game, whoever retaliates: $reacts",
    async ({ reacts }) => {
      await Table.playSaved(
        surface,
        berserkerAnd("salamander", MONSTER, SECOND),
        async (table) => {
          const ending = await table.endTurn();
          await table.reopen();
          let played = await dealsDamage(
            table,
            reaches(BARBARIAN, SECOND),
            rollsTraitDamage,
          );
          for (const retaliates of reacts) {
            expect(offeredCommands(played)).toContain("retaliationAttack");
            await table.reopen();
            played = retaliates
              ? await table.react(played, "retaliationAttack", [
                  attacksFrom(MONSTER, 5),
                  hits,
                  rollsTwos,
                  declines,
                ])
              : await declinesOne(table, surface, played);
          }
          await table.reopen();

          expect(offeredCommands(played)).toEqual([]);
          [BARBARIAN, SECOND].forEach((id, index) => {
            expect(hitPointsOf(played, id)).toBe(
              Number(hitPointsOf(ending, id)) - 4,
            );
            expect(reactionIsAvailable(played, id)).toBe(!reacts[index]);
          });
          await table.endTurn();
          await table.goesOn();
        },
      );
    },
  );
});
