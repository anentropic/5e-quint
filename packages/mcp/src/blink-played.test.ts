// SRD 5.2.1 spells.md, "Blink": "Roll 1d6 at the end of each of your turns for
// the duration. On a roll of 4–6, you vanish from your current plane of
// existence and appear in the Ethereal Plane [...]. You return to the other
// plane at the start of your next turn".
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { SHARED_HOST_TEST_TIMEOUT_MILLISECONDS } from "../../../scripts/shared-host-test-policy.mjs";
import { ETHEREAL_PHASE_INSTRUCTION } from "./battle-table-fact-instructions.ts";
import { fillBattleHoleInputSchema } from "./battle-tool-input.ts";
import { createCharacter } from "./created-character.test-support.ts";
import { attacksFrom, misses } from "./damage-reaction-answers.test-support.ts";
import {
  JsonSchema,
  type Played,
} from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  casts,
  hitPointsOf,
  type Json,
  offeredCommands,
  reactionIsAvailable,
  awayPlaceOf,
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

/** The ogre's Greatclub finds the Sorcerer within its reach. */
const ogreAttacks = (table: Table, roll: Answer) =>
  table.act(casts("Greatclub"), [attacksFrom(SORCERER, 5), roll]);

/** A roll that hits the Sorcerer's Armor Class of 14, and not 19. */
const hitsWithoutShield: Answer = ({ kind }) =>
  kind === "attackRoll"
    ? { value: { total: 16, d20TestRoll: { tag: "single", naturalD20: 10 } } }
    : undefined;

/** The Sorcerer is there to be hit, and turns the hit away with Shield. */
async function ogreMeetsShield(table: Table) {
  const hit = await ogreAttacks(table, hitsWithoutShield);
  expect(offeredCommands(hit)).toContain("castTriggeredReactionSpell");
  const shielded = await table.react(hit, "castTriggeredReactionSpell", []);
  expect(hitPointsOf(shielded, SORCERER)).toBe(32);
  expect(reactionIsAvailable(shielded, SORCERER)).toBe(false);
}

/** A Sorcerer created with the tools is on its turn, before that of an Ogre. */
async function startBattle(table: Table): Promise<void> {
  const characterId = await createCharacter(table, {
    draftId: "draft:blinking-sorcerer",
    classPath: Array<string>(5).fill("class_sorcerer"),
    abilityScores: { str: 8, dex: 14, con: 13, int: 12, wis: 10, cha: 15 },
    takes: ["blink", "shield"],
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
}

async function castBlink(table: Table): Promise<void> {
  await startBattle(table);
  await table.act(({ label }) => label === "Blink", []);
}

const DICE_COUNT = "filled dice count does not match current phase";
const WRONG_ROLLS: readonly (readonly [unknown, string])[] = [
  [[{ results: [0] }], "Expected a value greater than or equal to 1"],
  [[{ results: [7] }], "filled die roll 7 is outside d6"],
  [[{ results: [3.5] }], "Expected an integer"],
  [[{ results: [3, 4] }], DICE_COUNT],
  [[{ results: [3] }, { results: [4] }], DICE_COUNT],
  [[{ results: [] }], DICE_COUNT],
  [[], "Missing key"],
];

/** Ends the turn up to the roll, which takes no wrong answer and no way out. */
async function insistsOnTheRoll(table: Table): Promise<Played> {
  let roll: Json = {};
  const asks: Answer = (hole) => {
    roll = { kind: hole.kind, holeId: hole.holeId };
    return undefined;
  };
  const ends = (await table.acts()).find(({ label }) => label === "End Turn");
  await expect(table.endTurn([asks])).rejects.toThrow("Nobody answers");
  const open = await table.played("read_battle_state", {});
  const { replaySubject } = open.operation.result.envelope.frontier;
  const answers = async (fill: Json) =>
    table.settle(await table.answer(replaySubject, fill), []);

  for (const [value, message] of WRONG_ROLLS) {
    await expect(answers({ ...roll, value })).rejects.toThrow(message);
  }
  await expect(
    answers({ ...roll, holeId: "another", value: [{ results: [4] }] }),
  ).rejects.toThrow("Battle fill does not match the current Hole frontier.");
  await expect(
    table.accepted("cancel_battle_action", {
      expectedSelectionId: "battle-action-selection:2",
    }),
  ).rejects.toThrow("This Battle continuation cannot be cancelled");
  await expect(
    table.accepted(
      "end_turn",
      ends?.readyCalls?.[0]?.arguments ?? { actorId: SORCERER },
    ),
  ).rejects.toThrow(/BATTLE_FILLS_PENDING|BATTLE_ACT_KEY_NOT_AVAILABLE/);
  await expect(table.accepted("end_battle", {})).rejects.toThrow(
    "Cannot end battle with pending battle fills.",
  );
  expect(await table.played("read_battle_state", {})).toEqual(open);
  return open;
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
  const played = (name: string, game: (table: Table) => Promise<void>) =>
    it(
      name,
      () => Table.open(surface, game),
      SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
    );

  played(
    "takes the caster away and back until it ends, and the battle ends",
    async (table) => {
      await castBlink(table);
      for (const [turn, face] of ROLLS.entries()) {
        const vanishes = face >= 4;
        const ogresTurn =
          turn === 0
            ? await table.settle(await insistsOnTheRoll(table), [rolls(face)])
            : await table.endTurn([rolls(face)]);
        expect(awayPlaceOf(ogresTurn, SORCERER)).toBe(
          vanishes ? "etherealPlane" : undefined,
        );
        if (!vanishes) await ogreMeetsShield(table);
        const castersTurn = await table.endTurn();
        expect(awayPlaceOf(castersTurn, SORCERER)).toBeUndefined();
      }

      // The minute is over: the turn asks no roll, and the battle can end.
      await table.goesOn();
      const listed = await table.accepted("list_characters", {});
      const [slots] = Schema.decodeUnknownSync(CharactersSchema)(
        listed,
      ).operation.result.characters.map(({ spellSlots }) => spellSlots);
      expect(slots).toEqual([
        { spellLevel: 1, count: 4, expended: 4 },
        { spellLevel: 2, count: 3, expended: 0 },
        { spellLevel: 3, count: 2, expended: 1 },
      ]);
    },
  );

  played("tells the table where the caster comes back", async (table) => {
    await castBlink(table);
    await expect(table.endTurn()).rejects.toThrow("Nobody answers");
    // The regular surface says it beside the fill, and ChatGPT beside the roll.
    const told =
      surface === "regular"
        ? fillBattleHoleInputSchema
        : await table.accepted("read_battle_state", {});
    expect(JSON.stringify(told)).toContain(ETHEREAL_PHASE_INSTRUCTION);
  });

  played(
    "keeps the caster on the Ethereal Plane out of an attack's reach",
    async (table) => {
      await castBlink(table);
      await table.endTurn([rolls(4)]);
      await expect(ogreAttacks(table, misses)).rejects.toThrow(
        "A creature that isn't on the battlefield can't be targeted or affected.",
      );
    },
  );
});
