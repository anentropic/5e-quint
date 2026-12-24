import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  failsSave,
  misses,
  noting,
  rolls,
  succeedsOnSave,
} from "./damage-reaction-answers.test-support.ts";
import { magicCircleWizardAndSatyr } from "./damage-reaction-battle.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  CASTER,
  type Json,
  SATYR,
  SURFACES,
  Table,
  casts,
  hitPointsOf,
  offeredCommands,
} from "./damage-reaction-table.test-support.ts";

const CIRCLE = "circle-on-the-floor";
const startsAt = (level: number) =>
  `Start casting Magic Circle at level ${level} with this turn's Magic action.`;
const CONTINUE =
  "Continue casting Magic Circle at level 3 with this turn's Magic action.";
const FINISH = "Use Magic Circle.";
const reports = (walks: "in" | "out", last: string) =>
  `Report every creature inside Magic Circle (${CIRCLE}), whatever its type. Creatures of type fey can't willingly walk ${walks}, but can be pushed. Last report: ${last}.`;
const REPORT = "Report Creatures in Magic Circle";
const CROSSING = `Resolve the saving throw ${SATYR} makes before it teleports or travels between planes across the edge of Magic Circle (${CIRCLE}).`;

const WardedAreaHoleSchema = Schema.Struct({
  kind: Schema.Literal("spellAreaChoice"),
  area: Schema.Struct({
    rangeFeet: Schema.Literal(10),
    creatureTypeChoices: Schema.Array(Schema.String),
  }),
});

/** As far away as the question says the spell reaches. */
const POINT = {
  distanceFeet: 10,
  cover: "none",
  hasSightLine: true,
  illumination: "brightLight",
};
const KEEPS_FEY_OUT = {
  kind: "creatureTypeWardedArea",
  areaId: CIRCLE,
  casterSightFacts: POINT,
  creatureTypes: ["fey"],
  direction: "keepsOut",
  insideIds: [CASTER],
};

/** Draws the circle against Fey, around the Wizard unless told otherwise. */
const drawsTheCircle =
  (choice: Json = {}): Answer =>
  (hole) =>
    Schema.is(WardedAreaHoleSchema)(hole) &&
    hole.area.creatureTypeChoices.includes("fey")
      ? { value: { ...KEEPS_FEY_OUT, ...choice } }
      : undefined;

/** The Magic actions of ten turns, after which the spell can be finished. */
async function castsForTenTurns(table: Table): Promise<void> {
  await table.act(casts(startsAt(3)), []);
  for (let turn = 2; turn <= 10; turn += 1) {
    expect(await summaries(table)).not.toContain(FINISH);
    await roundPasses(table);
    await table.act(casts(CONTINUE), []);
  }
}

async function castsTheCircle(table: Table, choice?: Json): Promise<void> {
  await castsForTenTurns(table);
  await table.act(casts(FINISH), [drawsTheCircle(choice)]);
}

async function roundPasses(table: Table): Promise<void> {
  await table.endTurn();
  await table.endTurn();
}

const summaries = async (table: Table) =>
  (await table.acts()).map(({ summary }) => summary);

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

/** The Satyr attacks the Wizard, and what its attack roll is made with. */
async function satyrAttacks(table: Table, outcome: Answer) {
  const questions: Json[] = [];
  const played = await table.act(casts("Hooves"), [
    noting(questions),
    attacksFrom(CASTER, 5),
    outcome,
  ]);
  const roll = questions.find(({ kind }) => kind === "attackRoll");
  if (roll === undefined) throw new Error("No attack roll was asked for.");
  // The question names the mode only when it asks for two dice.
  return { played, rollMode: roll.rollMode ?? "normal" };
}

/** Wrong answers, and what the tools say to each. */
type WrongAnswers = readonly [
  readonly [Answer, string],
  ...(readonly (readonly [Answer, string])[]),
];

/** Each answer is refused, and the act's question stays open for the next one. */
async function refusesEach(table: Table, act: string, wrongs: WrongAnswers) {
  // The regular tools open the question only with a first answer.
  const [[first, message]] = wrongs;
  await expect(table.act(casts(act), [first])).rejects.toThrow(message);
  const open = await table.played("read_battle_state", {});
  for (const [wrong, refusal] of wrongs) {
    await expect(table.settle(open, [wrong])).rejects.toThrow(refusal);
  }
  return open;
}

const cancels = (table: Table) =>
  table.call("cancel_battle_action", {
    expectedSelectionId: "battle-action-selection:1",
  });

const WRONG_CIRCLES: WrongAnswers = [
  [
    drawsTheCircle({ casterSightFacts: { ...POINT, distanceFeet: 15 } }),
    "must be within 10 feet of the caster",
  ],
  [
    drawsTheCircle({ casterSightFacts: { ...POINT, cover: "total" } }),
    "can't be behind Total Cover",
  ],
  [
    drawsTheCircle({ casterSightFacts: { ...POINT, hasSightLine: false } }),
    "The caster must see the point",
  ],
  [drawsTheCircle({ areaId: "" }), "INVALID_ARGUMENTS"],
  [drawsTheCircle({ creatureTypes: [] }), "INVALID_ARGUMENTS"],
  [
    drawsTheCircle({ creatureTypes: ["beast"] }),
    "creature types the spell offers",
  ],
  [
    drawsTheCircle({ creatureTypes: ["fey", "fey"] }),
    "each creature type once",
  ],
  [drawsTheCircle({ direction: "sideways" }), "INVALID_ARGUMENTS"],
  [drawsTheCircle({ insideIds: ["nobody"] }), "must be in the battle"],
  [
    drawsTheCircle({ insideIds: [CASTER, CASTER] }),
    "inside a warded area once",
  ],
  [drawsTheCircle({ kind: "selfEmanationArea" }), "INVALID_ARGUMENTS"],
];

const savesOf =
  (outcomes: readonly Json[]): Answer =>
  (hole) =>
    hole.kind === "savingThrowOutcome" ? { value: { outcomes } } : undefined;
const succeeds = (targetId: string) => ({
  targetId,
  succeeded: true,
  withoutRoll: true,
});
const ONLY_ITS_OUTCOME =
  "A crossing save takes one saving throw outcome, of the crossing creature.";
const WRONG_SAVES: WrongAnswers = [
  [savesOf([succeeds(CASTER)]), ONLY_ITS_OUTCOME],
  [savesOf([succeeds(SATYR), succeeds(CASTER)]), ONLY_ITS_OUTCOME],
  [savesOf([]), ONLY_ITS_OUTCOME],
];

// .references/srd-5.2.1/spells.md, "Magic Circle". Each play casts for ten turns.
describe.each(SURFACES)(
  "Magic Circle on the %s surface",
  { timeout: 30_000 },
  (surface) => {
    it("is begun at the level of each slot, and the acts tell them apart", async () => {
      await Table.play(surface, magicCircleWizardAndSatyr(), async (table) => {
        const starts = (await table.acts()).filter(casts("Magic Circle"));
        expect(starts.map(({ summary }) => summary)).toEqual(
          [3, 4, 5].map(startsAt),
        );
      });
    });

    it("hampers a creature outside it, through Shield, and after that creature crosses", async () => {
      await Table.play(surface, magicCircleWizardAndSatyr(), async (table) => {
        await castsTheCircle(table, { insideIds: [] });
        expect(await summaries(table)).toContain(reports("in", "none"));
        await table.reportCreatures(casts(REPORT), "insideIds", [CASTER]);
        expect(await summaries(table)).toContain(reports("in", CASTER));

        await table.endTurn();
        // The 14 hits the Wizard; with Shield it misses.
        const { played: hit, rollMode } = await satyrAttacks(table, rolls(14));
        expect(rollMode).toBe("disadvantage");
        expect(offeredCommands(hit)).toContain("castTriggeredReactionSpell");
        const shielded = await table.react(
          hit,
          "castTriggeredReactionSpell",
          [],
        );
        expect(hitPointsOf(shielded, CASTER)).toBe(hitPointsOf(hit, CASTER));

        await table.act(casts(CROSSING), [failsSave(SATYR)]);
        expect(await summaries(table)).toContain(CROSSING);
        await table.act(casts(CROSSING), [succeedsOnSave(SATYR)]);
        expect(await summaries(table)).not.toContain(CROSSING);
        expect(await summaries(table)).toContain(
          reports("in", `${CASTER}, ${SATYR}`),
        );

        await roundPasses(table);
        expect((await satyrAttacks(table, misses)).rollMode).toBe(
          "disadvantage",
        );
        await table.endTurn();
        await dispelsTheCircle(table);
        await table.endTurn();
        expect((await satyrAttacks(table, misses)).rollMode).toBe("normal");
        await table.goesOn();
      });
    });

    it("cast in reverse, holds a creature that can try to leave on another's turn", async () => {
      await Table.play(surface, magicCircleWizardAndSatyr(), async (table) => {
        await castsTheCircle(table, {
          direction: "keepsIn",
          insideIds: [SATYR],
        });
        await table.endTurn();
        expect((await satyrAttacks(table, misses)).rollMode).toBe(
          "disadvantage",
        );
        await table.endTurn();
        await table.act(casts(CROSSING), [succeedsOnSave(SATYR)]);
        expect(await summaries(table)).toContain(reports("out", "none"));

        await table.endTurn();
        expect((await satyrAttacks(table, misses)).rollMode).toBe("normal");
        await table.endTurn();
        await dispelsTheCircle(table);
        await table.goesOn();
      });
    });

    it("refuses each wrong circle, and the cast can be cancelled", async () => {
      await Table.play(surface, magicCircleWizardAndSatyr(), async (table) => {
        await castsForTenTurns(table);
        await refusesEach(table, FINISH, WRONG_CIRCLES);
        const { refused, text } = await cancels(table);
        expect(refused, text).toBe(false);
        expect(await summaries(table)).toContain(FINISH);
        // The turn ends without the circle, and with it the casting.
        await table.goesOn();
      });
    });

    it("refuses each wrong report and crossing save, and the battle goes on", async () => {
      await Table.play(surface, magicCircleWizardAndSatyr(), async (table) => {
        await castsTheCircle(table);
        for (const [ids, message] of [
          [["nobody"], "must be in the battle"],
          [[SATYR, SATYR], "inside a warded area once"],
        ] as const) {
          const reported = await table.reportCreatures(
            casts(REPORT),
            "insideIds",
            ids,
          );
          expect(reported.operation.result.result).toMatchObject({
            tag: "invalid",
            message: expect.stringContaining(message),
          });
        }
        expect(await summaries(table)).toContain(reports("in", CASTER));

        const open = await refusesEach(table, CROSSING, WRONG_SAVES);
        // The creature has chosen to cross, so its save can't be taken back.
        const { text } = await table.call("read_battle_state", {});
        expect(text).not.toContain("cancel_battle_action");
        expect((await cancels(table)).refused).toBe(true);
        await table.settle(open, [failsSave(SATYR)]);
        await roundPasses(table);
        await dispelsTheCircle(table);
        await table.goesOn();
      });
    });
  },
);
