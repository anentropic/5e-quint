// SRD 5.2.1 spells.md, "Blink": "Roll 1d6 at the end of each of your turns for
// the duration. On a roll of 4–6, you vanish from your current plane of
// existence and appear in the Ethereal Plane [...]. You return to the other
// plane at the start of your next turn".
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { SHARED_HOST_TEST_TIMEOUT_MILLISECONDS } from "../../../scripts/shared-host-test-policy.mjs";
import { createCharacter } from "./created-character.test-support.ts";
import { attacksFrom, misses } from "./damage-reaction-answers.test-support.ts";
import {
  type Answer,
  awayPlaceOf,
  JsonSchema,
  OGRE,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";

const SORCERER = "sorcerer";
/** One roll at the end of each of the caster's turns, for 1 minute. */
const ROLLS = [4, 3, 6, 1, 5, 2, 4, 6, 3, 5];

const rolls =
  (face: number): Answer =>
  ({ kind, label }) =>
    kind === "rolledDice" &&
    label === "Vanish to the Ethereal Plane on 4 or higher (1d6)"
      ? { value: [{ results: [face] }] }
      : undefined;

/** The ogre's Greatclub finds the Sorcerer within its reach, and misses. */
const ogreAttacks = (table: Table) =>
  table.act(
    ({ summary }) => summary.includes("Greatclub"),
    [attacksFrom(SORCERER, 5), misses],
  );

/** A Sorcerer 5, created with the tools, casts Blink before an Ogre's turn. */
async function castBlink(table: Table): Promise<void> {
  const characterId = await createCharacter(table, {
    draftId: "draft:blinking-sorcerer",
    classPath: Array<string>(5).fill("class_sorcerer"),
    abilityScores: { str: 8, dex: 14, con: 13, int: 12, wis: 10, cha: 15 },
    takes: ["blink"],
  });
  await table.played("start_battle", {
    battleId: "battle:blink",
    initiativeMode: "direct",
    companionAdmissions: [],
    initialCombatants: [
      {
        kind: "characterSession",
        ammunitionStocks: [],
        characterId,
        combatantId: SORCERER,
        initiative: 18,
      },
      {
        kind: "statBlock",
        ammunitionStocks: [],
        statBlockId: "stat_block_ogre",
        combatantId: OGRE,
        initiative: 7,
        admissionSource: { kind: "encounterParticipant" },
      },
    ],
  });
  await table.act(({ label }) => label === "Blink", []);
}

const CharactersSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      characters: Schema.Tuple([
        Schema.Struct({ spellSlots: Schema.Array(JsonSchema) }),
      ]),
    }),
  }),
});

describe.each(SURFACES)("Blink played on the %s surface", (surface) => {
  it(
    "takes the caster away and back until it ends, and the battle ends",
    () =>
      Table.open(surface, async (table) => {
        await castBlink(table);
        for (const face of ROLLS) {
          const vanishes = face >= 4;
          const ogresTurn = await table.endTurn([rolls(face)]);
          expect(awayPlaceOf(ogresTurn, SORCERER)).toBe(
            vanishes ? "etherealPlane" : undefined,
          );
          if (!vanishes) await ogreAttacks(table);
          const castersTurn = await table.endTurn();
          expect(awayPlaceOf(castersTurn, SORCERER)).toBeUndefined();
        }

        // The minute is over: the turn asks no roll, and the battle can end.
        await table.goesOn();
        const listed = await table.accepted("list_characters", {});
        const [slots] = Schema.decodeUnknownSync(CharactersSchema)(
          listed,
        ).operation.result.characters.map(({ spellSlots }) => spellSlots);
        expect(slots).toContainEqual({ spellLevel: 3, count: 2, expended: 1 });
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );

  it(
    "keeps the caster on the Ethereal Plane out of an attack's reach",
    () =>
      Table.open(surface, async (table) => {
        await castBlink(table);
        await table.endTurn([rolls(4)]);
        await expect(ogreAttacks(table)).rejects.toThrow(
          "A creature that isn't on the battlefield can't be targeted or affected.",
        );
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );
});
