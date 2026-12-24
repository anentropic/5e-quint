// .references/srd-5.2.1/spells.md, "Phantasmal Force", played from the casting
// to the end of the battle.
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { says } from "./cancelled-battle-action.test-support.ts";
import {
  attacksFrom,
  castsAt,
  failsSave,
  hits,
  keepsConcentration,
  reportsAsAsked,
  rollsSpellDamage,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  CASTER,
  type Json,
  OGRE,
  SURFACES,
  Table,
  WARLOCK,
  casts,
  hitPointsOf,
} from "./damage-reaction-table.test-support.ts";
import {
  casterAgainst,
  castsSpell,
  refuses,
} from "./impossible-spell-battle.test-support.ts";

const STUDY = "See Through Phantasm";
const DAMAGE = "Phantasm Deals Damage";

const named =
  (name: string) =>
  ({ label }: { readonly label: string }) =>
    label === name;

const labels = async (table: Table) =>
  (await table.acts()).map(({ label }) => label);

const castsPhantasmAt = (
  table: Table,
  targetId: string,
  reports?: (hole: Json) => readonly Json[],
) =>
  table.act(castsSpell("Phantasmal Force"), [
    castsAt(targetId, reports, { distanceFeet: 60 }),
    failsSave(targetId),
  ]);

const ReachHoleSchema = Schema.Struct({
  phantasmReachRequest: Schema.Struct({
    kind: Schema.Literal("phantasmReach"),
    casterId: Schema.Literal(CASTER),
    targetId: Schema.String,
  }),
});

/** Says what the question asks: what the phantasm is, and how far it is. */
const phantasmIs =
  (
    place: {
      readonly dangerous: boolean;
      readonly distanceFeet: number;
      readonly targetId?: string;
    },
    reports: (hole: Json) => readonly Json[] = () => [],
  ): Answer =>
  (hole) =>
    hole.kind === "targetSpatialFacts" && Schema.is(ReachHoleSchema)(hole)
      ? {
          spatialFacts: [
            { ...hole.phantasmReachRequest, ...place },
            ...reports(hole),
          ],
        }
      : undefined;

const HOUND_BESIDE_IT = { dangerous: true, distanceFeet: 5 };

/** The phantasm of a hound beside the creature bites it for 2d8. */
const deals = (table: Table, first: number, second: number) =>
  table.act(named(DAMAGE), [
    phantasmIs(HOUND_BESIDE_IT),
    rollsSpellDamage(first, second),
  ]);

/** The target's Study action comes to this total on its Investigation check. */
const studies = (table: Table, total: number) =>
  table.act(named(STUDY), [investigates(total)]);

const investigates = (total: number) =>
  says("abilityCheck", {
    total,
    d20TestRoll: { tag: "single", naturalD20: 10 },
  });

const NOT_IN_REACH =
  "A phantasm deals damage only as a dangerous creature or a hazard, to a target in its area or within 5 feet of it.";
const ASKED_ONCE = "State once whether the phantasm is dangerous";

const saysNothing: Answer = (hole) =>
  hole.kind === "targetSpatialFacts" ? { spatialFacts: [] } : undefined;

const CancellationSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      actionCancellation: Schema.Struct({
        tool: Schema.Literal("cancel_battle_action"),
        arguments: JsonSchema,
      }),
    }),
  }),
});

/** The table calls off the act whose question is open. */
async function callsOff(table: Table): Promise<void> {
  const { json } = await table.call("read_battle_state", {});
  const { tool, arguments: args } =
    Schema.decodeUnknownSync(CancellationSchema)(json).operation.result
      .actionCancellation;
  const { refused, text } = await table.call(tool, args);
  expect(refused, text).toBe(false);
}

describe.each(SURFACES)(
  "Phantasmal Force played on the %s surface",
  (surface) => {
    it("hurts the target on each of the caster's turns until it sees through it", async () => {
      await Table.play(
        surface,
        casterAgainst("sorcerer", [OGRE]),
        async (table) => {
          expect(await labels(table)).not.toContain(DAMAGE);
          await castsPhantasmAt(table, OGRE);
          const bitten = await deals(table, 8, 7);
          expect(hitPointsOf(bitten, OGRE)).toBe(68 - 15);
          // Once on each of the caster's turns.
          expect(await labels(table)).not.toContain(DAMAGE);
          await table.endTurn();

          // On the Ogre's turn the phantasm deals nothing, and it can study it.
          expect(await labels(table)).not.toContain(DAMAGE);
          await studies(table, 5);
          // It took its action, and it still perceives the phantasm.
          expect(await labels(table)).not.toContain(STUDY);
          await table.endTurn();

          const again = await deals(table, 1, 1);
          expect(hitPointsOf(again, OGRE)).toBe(68 - 15 - 2);
          await table.endTurn();

          await studies(table, 25);
          await table.endTurn();
          const back = await labels(table);
          expect(back).not.toContain(DAMAGE);
          expect(back).not.toContain("End Concentration");
          await table.goesOn();
        },
      );
    });

    it("leaves nothing on a target that succeeds on the save", async () => {
      await Table.play(
        surface,
        casterAgainst("sorcerer", [OGRE]),
        async (table) => {
          await table.act(castsSpell("Phantasmal Force"), [
            castsAt(OGRE, undefined, { distanceFeet: 60 }),
            says("savingThrowOutcome", {
              outcomes: [
                {
                  targetId: OGRE,
                  succeeded: true,
                  d20TestRoll: { tag: "single", naturalD20: 19 },
                },
              ],
            }),
          ]);
          const after = await labels(table);
          expect(after).not.toContain(DAMAGE);
          expect(after).not.toContain("End Concentration");
          await table.endTurn();
          expect(await labels(table)).not.toContain(STUDY);
          await table.goesOn();
        },
      );
    });

    it("ends when the target's attack breaks the caster's Concentration", async () => {
      await Table.play(
        surface,
        casterAgainst("sorcerer", [OGRE]),
        async (table) => {
          await castsPhantasmAt(table, OGRE);
          await table.endTurn();
          await table.act(casts("Greatclub"), [
            attacksFrom(CASTER, 5),
            hits,
            rollsTwos,
            says("concentrationSavingThrow", {
              succeeded: false,
              d20TestRoll: { tag: "single", naturalD20: 2 },
            }),
          ]);
          expect(await labels(table)).not.toContain(STUDY);
          await table.endTurn();
          expect(await labels(table)).not.toContain(DAMAGE);
          await table.goesOn();
        },
      );
    });

    it("lets the target answer the damage with Hellish Rebuke", async () => {
      await Table.play(
        surface,
        casterAgainst("sorcerer", [WARLOCK]),
        async (table) => {
          await castsPhantasmAt(table, WARLOCK);
          const bitten = await table.act(named(DAMAGE), [
            phantasmIs({ dangerous: true, distanceFeet: 0 }, reportsAsAsked),
            rollsSpellDamage(3, 4),
          ]);
          const rebuked = await table.react(
            bitten,
            "castTriggeredReactionSpell",
            [
              failsSave(CASTER),
              rollsSpellDamage(2, 2, 2, 2),
              keepsConcentration,
            ],
          );
          expect(hitPointsOf(rebuked, CASTER)).toBe(
            (hitPointsOf(bitten, CASTER) ?? 0) - 8,
          );
          expect(await labels(table)).not.toContain(DAMAGE);
          await table.act(named("End Concentration"), []);
          await table.goesOn();
        },
      );
    });

    it("refuses each wrong answer, and what they were about can be called off", async () => {
      await Table.play(
        surface,
        casterAgainst("sorcerer", [OGRE]),
        async (table) => {
          await refuses(
            table,
            table.act(castsSpell("Phantasmal Force"), [
              castsAt(OGRE, undefined, { distanceFeet: 61 }),
            ]),
            "within range that the caster can see",
          );
          await callsOff(table);
          await castsPhantasmAt(table, OGRE);

          const before = await labels(table);
          let open = await refuses(
            table,
            table.act(named(DAMAGE), [
              phantasmIs({ dangerous: false, distanceFeet: 0 }),
            ]),
            NOT_IN_REACH,
            "targetSpatialFacts",
          );
          for (const [wrong, message] of [
            [phantasmIs({ dangerous: true, distanceFeet: 6 }), NOT_IN_REACH],
            [saysNothing, ASKED_ONCE],
            [phantasmIs({ ...HOUND_BESIDE_IT, targetId: CASTER }), ASKED_ONCE],
          ] as const) {
            open = await refuses(
              table,
              table.settle(open, [wrong]),
              message,
              "targetSpatialFacts",
            );
          }
          await refuses(
            table,
            table.settle(open, [
              phantasmIs(HOUND_BESIDE_IT),
              rollsSpellDamage(9, 1),
            ]),
            "filled die roll 9 is outside d8",
            "rolledDice",
          );
          await callsOff(table);
          expect(await labels(table)).toEqual(before);
          await table.endTurn();

          await expect(
            table.act(named(STUDY), [
              says("abilityCheck", {
                total: 25,
                d20TestRoll: { tag: "single", naturalD20: 21 },
              }),
            ]),
          ).rejects.toThrow("less than or equal to 20");
          // The check comes with the act, so a regular host has taken nothing.
          if (surface === "chatgpt") await callsOff(table);
          expect(await labels(table)).toContain(STUDY);
          await table.endTurn();
          await table.act(named("End Concentration"), []);
          await table.goesOn();
        },
      );
    });
  },
);
