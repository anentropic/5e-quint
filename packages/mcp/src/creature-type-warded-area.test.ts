import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  failsSave,
  misses,
  noting,
  succeedsOnSave,
} from "./damage-reaction-answers.test-support.ts";
import { paladinAndSatyr } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  type Json,
  PALADIN,
  SATYR,
  SURFACES,
  Table,
  casts,
} from "./damage-reaction-table.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";

const CIRCLE = "circle-on-the-floor";
const START = "Start casting Magic Circle";
const CONTINUE = "Continue casting Magic Circle";
const REPORT = `Report every creature inside Magic Circle (${CIRCLE}), whatever its type.`;
const CROSSING = `Resolve the saving throw ${SATYR} makes before it teleports or travels between planes across the edge of Magic Circle (${CIRCLE}).`;

const WardedAreaHoleSchema = Schema.Struct({
  kind: Schema.Literal("spellAreaChoice"),
  area: Schema.Struct({
    creatureTypeChoices: Schema.Array(Schema.String),
  }),
});

/** Draws the circle against Fey, with these creatures inside it. */
const drawsTheCircle =
  (direction: "keepsOut" | "keepsIn", insideIds: readonly string[]): Answer =>
  (hole) =>
    Schema.is(WardedAreaHoleSchema)(hole) &&
    hole.area.creatureTypeChoices.includes("fey")
      ? {
          value: {
            kind: "creatureTypeWardedArea",
            areaId: CIRCLE,
            casterSightFacts: {
              distanceFeet: 5,
              cover: "none",
              hasSightLine: true,
              illumination: "brightLight",
            },
            creatureTypes: ["fey"],
            direction,
            insideIds,
          },
        }
      : undefined;

/** Ten turns of casting, the last of which finishes the spell. */
async function castsTheCircle(table: Table, places: Answer): Promise<void> {
  await table.act(casts(START), []);
  for (let turn = 2; turn <= 10; turn += 1) {
    expect(await summaries(table)).not.toContain("Use Magic Circle.");
    await roundPasses(table);
    await table.act(casts(CONTINUE), []);
  }
  await table.act(casts("Use Magic Circle."), [places]);
}

const OngoingSpellHoleSchema = Schema.Struct({
  kind: Schema.Literal("ongoingSpellTargetChoice"),
  casterId: Schema.String,
  procedureRef: Schema.String,
  rangeFeet: Schema.Number,
  choices: Schema.Array(JsonSchema),
});

/** Names the one spell effect the question lists. */
const choosesTheCircle: Answer = (hole) => {
  if (!Schema.is(OngoingSpellHoleSchema)(hole)) return undefined;
  const target = hole.choices.find(({ kind }) => kind === "magicalEffect");
  return {
    value: target,
    spatialFacts: [
      {
        kind: "ongoingSpellTargetWithinRange",
        casterId: hole.casterId,
        sourceProcedureRef: hole.procedureRef,
        target,
        rangeFeet: hole.rangeFeet,
      },
    ],
  };
};

/** The circle lasts an hour, and no battle ends while a spell's effect lasts. */
async function dispelsTheCircle(table: Table): Promise<void> {
  await table.act(casts("Use Dispel Magic."), [choosesTheCircle]);
  expect((await summaries(table)).join()).not.toContain(CIRCLE);
}

async function roundPasses(table: Table): Promise<void> {
  await table.endTurn();
  await table.endTurn();
}

const summaries = async (table: Table) =>
  (await table.acts()).map(({ summary }) => summary);

/** How the Satyr's attack on the Paladin is rolled. */
async function satyrsRollMode(table: Table): Promise<unknown> {
  const questions: Json[] = [];
  await table.act(casts("Hooves"), [
    noting(questions),
    attacksFrom(PALADIN, 5),
    misses,
  ]);
  const roll = questions.find(({ kind }) => kind === "attackRoll");
  if (roll === undefined) throw new Error("No attack roll was asked for.");
  // The question names the mode only when it asks for two dice.
  return roll.rollMode ?? "normal";
}

// .references/srd-5.2.1/spells.md, "Magic Circle".
describe.each(SURFACES)("Magic Circle on the %s surface", (surface) => {
  it("is cast over ten turns and hampers a creature outside it until that creature crosses", async () => {
    await Table.play(surface, paladinAndSatyr(), async (table) => {
      await castsTheCircle(table, drawsTheCircle("keepsOut", []));
      expect(await summaries(table)).toContain(`${REPORT} Last report: none.`);
      await table.reportCreatures(casts(REPORT), "insideIds", [PALADIN]);
      expect(await summaries(table)).toContain(
        `${REPORT} Last report: ${PALADIN}.`,
      );

      await table.endTurn();
      expect(await satyrsRollMode(table)).toBe("disadvantage");
      await table.act(casts(CROSSING), [failsSave(SATYR)]);
      expect(await summaries(table)).toContain(CROSSING);
      await table.act(casts(CROSSING), [succeedsOnSave(SATYR)]);
      expect(await summaries(table)).not.toContain(CROSSING);
      expect(await summaries(table)).toContain(
        `${REPORT} Last report: ${PALADIN}, ${SATYR}.`,
      );

      await table.endTurn();
      await dispelsTheCircle(table);
      await table.endTurn();
      expect(await satyrsRollMode(table)).toBe("normal");
      await table.goesOn();
    });
  });

  it("cast in reverse, holds a creature that can try to leave on another's turn", async () => {
    await Table.play(surface, paladinAndSatyr(), async (table) => {
      await castsTheCircle(table, drawsTheCircle("keepsIn", [SATYR]));
      await table.endTurn();
      expect(await satyrsRollMode(table)).toBe("disadvantage");
      await table.endTurn();
      await table.act(casts(CROSSING), [succeedsOnSave(SATYR)]);
      expect(await summaries(table)).toContain(`${REPORT} Last report: none.`);

      await table.endTurn();
      expect(await satyrsRollMode(table)).toBe("normal");
      await table.endTurn();
      await dispelsTheCircle(table);
      await table.goesOn();
    });
  });
});
