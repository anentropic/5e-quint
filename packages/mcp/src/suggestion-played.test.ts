// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test spell.invocation-suggested-activity
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { createClassLevelPathBuild } from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import { wizardLevelPathScenario } from "../../character-creation-runtime/src/wizard-level-path-scenario.test-support.ts";
import { BattleActionCancellationGuidanceSchema } from "./battle-action-cancellation-guidance.ts";
import {
  attacksFrom,
  castsAt,
  failsSave,
  hits,
  noting,
  rolls,
  rollsSpellDamage,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { twoOgresAnd } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  CASTER,
  type Json,
  OGRE,
  SECOND_OGRE,
  SURFACES,
  Table,
  casts,
  hitPointsOf,
  reactionIsAvailable,
} from "./damage-reaction-table.test-support.ts";

/** Suggestion for Misty Step, and Dispel Magic prepared for Wall of Fire. */
const persuasiveSpells = (optionIds: readonly string[]): readonly string[] =>
  optionIds.map((id) => {
    if (id === "misty_step") return "suggestion";
    return id === "wall_of_fire" && !optionIds.includes("dispel_magic")
      ? "dispel_magic"
      : id;
  });

/** The created Evoker 8 of the Wizard path, with those spells. */
const persuasiveWizard = {
  ...wizardLevelPathScenario,
  levels: {
    ...wizardLevelPathScenario.levels,
    8: {
      choices: wizardLevelPathScenario.levels[8].choices.map((choice) => ({
        ...choice,
        optionIds: persuasiveSpells(choice.optionIds),
      })),
    },
  },
};

const suggestionBattle = () =>
  twoOgresAnd(createClassLevelPathBuild(persuasiveWizard, unitLibrary, 8));

const TargetsHoleSchema = Schema.Struct({
  requiresTargetsHearAndUnderstandCaster: Schema.Literal(true),
  spellTargetSpatialFactRequest: Schema.Struct({
    casterId: Schema.String,
    sourceProcedureRef: Schema.String,
    visibility: Schema.Literal("requiresSight"),
  }),
});

/** The caster speaks to the Ogre, which hears and understands it or doesn't. */
const suggestsToOgre =
  (understands = true): Answer =>
  (hole) => {
    if (hole.kind !== "spellTargetList") return undefined;
    const { casterId, sourceProcedureRef } =
      Schema.decodeUnknownSync(TargetsHoleSchema)(
        hole,
      ).spellTargetSpatialFactRequest;
    const aboutOgre = { casterId, targetId: OGRE, sourceProcedureRef };
    return {
      value: { targetIds: [OGRE] },
      spatialFacts: [
        { kind: "spellTarget", ...aboutOgre },
        ...(understands
          ? [{ kind: "spellTargetHearsAndUnderstandsCaster", ...aboutOgre }]
          : []),
      ],
    };
  };

const RelationshipHoleSchema = Schema.Struct({
  questions: Schema.Array(Schema.Struct({ questionId: Schema.String })),
});

/** Whether whoever damaged the Ogre is an ally of the caster. */
const isCastersAlly =
  (answer: boolean): Answer =>
  (hole) =>
    hole.kind === "damageRelationshipDecisions"
      ? {
          answers: Schema.decodeUnknownSync(RelationshipHoleSchema)(
            hole,
          ).questions.map(({ questionId }) => ({ questionId, answer })),
        }
      : undefined;

const StateSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      envelope: Schema.Struct({
        checkpoint: Schema.Struct({
          combatants: Schema.Array(
            Schema.Struct({
              combatantId: Schema.String,
              conditions: Schema.Array(Schema.String),
            }),
          ),
        }),
      }),
    }),
  }),
});

async function ogreIsCharmed(table: Table): Promise<boolean> {
  const { json } = await table.call("read_battle_state", {});
  const { combatants } =
    Schema.decodeUnknownSync(StateSchema)(json).operation.result.envelope
      .checkpoint;
  return (
    combatants
      .find(({ combatantId }) => combatantId === OGRE)
      ?.conditions.includes("charmed") === true
  );
}

const actSummaries = async (table: Table): Promise<readonly string[]> =>
  (await table.acts()).map(({ label, summary }) => `${label} ${summary}`);

/** The question of this kind that the table was asked. */
const asked = (questions: readonly Json[], kind: string): Json => {
  const question = questions.find((hole) => hole.kind === kind);
  if (question === undefined) throw new Error(`Nobody asked ${kind}.`);
  return question;
};

const CancellationSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      actionCancellation: BattleActionCancellationGuidanceSchema,
    }),
  }),
});

async function withdrawsCast(table: Table): Promise<void> {
  const { json } = await table.call("read_battle_state", {});
  const { actionCancellation: guidance } =
    Schema.decodeUnknownSync(CancellationSchema)(json).operation.result;
  if (guidance.kind === "unavailable") {
    expect(guidance.reason).toBe("noPendingTransaction");
    return;
  }
  const { refused, text } = await table.call(guidance.tool, guidance.arguments);
  expect(refused, text).toBe(false);
}

const ACTIVITY_COMPLETED = "Completes the Activity of Suggestion";
const CONCENTRATING = "End Concentration";

const offers = async (table: Table, act: string): Promise<boolean> =>
  (await actSummaries(table)).some((summary) => summary.includes(act));

const strikesOgre = (asAlly: boolean): readonly Answer[] => [
  attacksFrom(OGRE, 5),
  hits,
  rollsTwos,
  isCastersAlly(asAlly),
];

const savesAgainstIt: Answer = (hole) =>
  hole.kind === "savingThrowOutcome"
    ? {
        value: {
          outcomes: [
            {
              targetId: OGRE,
              succeeded: true,
              d20TestRoll: { tag: "single", naturalD20: 19 },
            },
          ],
        },
      }
    : undefined;

const DispelHoleSchema = Schema.Struct({
  casterId: Schema.String,
  procedureRef: Schema.String,
  rangeFeet: Schema.Number,
});

/** Dispel Magic aimed at the Ogre, within its range. */
const endsSpellsOnOgre: Answer = (hole) => {
  if (hole.kind !== "ongoingSpellTargetChoice") return undefined;
  const { casterId, procedureRef, rangeFeet } =
    Schema.decodeUnknownSync(DispelHoleSchema)(hole);
  const target = { kind: "combatant", combatantId: OGRE };
  return {
    value: target,
    spatialFacts: [
      {
        kind: "ongoingSpellTargetWithinRange",
        casterId,
        sourceProcedureRef: procedureRef,
        target,
        rangeFeet,
      },
    ],
  };
};

async function endTurns(table: Table, count: number): Promise<void> {
  for (let ended = 0; ended < count; ended += 1) await table.endTurn();
}

const persuadesOgre = (table: Table) =>
  table.act(casts("Suggestion"), [suggestsToOgre(), failsSave(OGRE)]);

// spells.md "Suggestion": "The target must succeed on a Wisdom saving throw or
// have the Charmed condition for the duration or until you or your allies deal
// damage to the target."
describe.each(SURFACES)("Suggestion on the %s surface", (surface) => {
  it("charms the Ogre until the table reports its activity done", async () => {
    await Table.play(surface, suggestionBattle(), async (table) => {
      // The table is asked whether the Ogre hears and understands.
      const questions: Json[] = [];
      await expect(
        table.act(casts("Suggestion"), [
          noting(questions),
          suggestsToOgre(false),
        ]),
      ).rejects.toThrow(
        "The spell's target must hear and understand the caster.",
      );
      const targets = asked(questions, "spellTargetList");
      await table.settle(
        await table.answer(undefined, {
          kind: targets.kind,
          holeId: targets.holeId,
          ...suggestsToOgre()(targets),
        }),
        [failsSave(OGRE)],
      );
      expect(await ogreIsCharmed(table)).toBe(true);
      expect(await offers(table, CONCENTRATING)).toBe(true);
      await table.endTurn();

      await table.act(casts(ACTIVITY_COMPLETED), []);
      expect(await ogreIsCharmed(table)).toBe(false);
      expect(await offers(table, ACTIVITY_COMPLETED)).toBe(false);
      await endTurns(table, 2);
      expect(await offers(table, CONCENTRATING)).toBe(false);
      await table.goesOn();
    });
  });

  it("refuses each wrong answer and lets the cast be withdrawn", async () => {
    await Table.play(surface, suggestionBattle(), async (table) => {
      const questions: Json[] = [];
      const answers = async (hole: Json, fill: Json) =>
        table.settle(
          await table.answer(undefined, {
            kind: hole.kind,
            holeId: hole.holeId,
            ...fill,
          }),
          [noting(questions)],
        );
      const namesTargets =
        (...targetIds: readonly string[]): Answer =>
        (hole) =>
          hole.kind === "spellTargetList"
            ? { ...suggestsToOgre()(hole), value: { targetIds } }
            : undefined;
      await expect(
        table.act(casts("Suggestion"), [noting(questions), namesTargets()]),
      ).rejects.toThrow("Spell must target at least 1 creature.");
      const targets = asked(questions, "spellTargetList");
      const right = { ...suggestsToOgre()(targets) };
      const outOfRange =
        "Spell targets must be combatants within the selected spell's supported range.";
      for (const [fill, message] of [
        [
          { value: { targetIds: [OGRE, SECOND_OGRE] } },
          "Spell can target at most 1 creatures.",
        ],
        [{ value: { targetIds: [SECOND_OGRE] } }, outOfRange],
        [{ value: { targetIds: ["nobody"] } }, outOfRange],
        [{ spatialFacts: [] }, outOfRange],
      ] as const)
        await expect(answers(targets, { ...right, ...fill })).rejects.toThrow(
          message,
        );
      await withdrawsCast(table);
      expect(await ogreIsCharmed(table)).toBe(false);

      const otherSave =
        "Target-list save-gate spell Saving Throw outcomes must match the selected targets.";
      // The slot is still there. Now the Ogre is named, and its save asked.
      await expect(
        table.act(casts("Suggestion"), [
          suggestsToOgre(),
          noting(questions),
          failsSave(SECOND_OGRE),
        ]),
      ).rejects.toThrow(otherSave);
      const save = asked(questions, "savingThrowOutcome");
      await expect(answers(save, { value: { outcomes: [] } })).rejects.toThrow(
        "Target-list save-gate spell must include at least one target Saving Throw outcome.",
      );
      await answers(save, { ...failsSave(OGRE)(save) });
      expect(await ogreIsCharmed(table)).toBe(true);
      await table.act(casts(ACTIVITY_COMPLETED), []);
      await table.goesOn();
    });
  });

  it("keeps the Ogre charmed while the caster turns a blow with Shield", async () => {
    await Table.play(surface, suggestionBattle(), async (table) => {
      await persuadesOgre(table);
      await table.endTurn();
      await table.endTurn();
      const hit = await table.act(casts("Greatclub"), [
        attacksFrom(CASTER, 5),
        rolls(15),
        rollsTwos,
      ]);
      const shielded = await table.react(hit, "castTriggeredReactionSpell", []);
      expect(hitPointsOf(shielded, CASTER)).toBe(hitPointsOf(hit, CASTER));
      expect(reactionIsAvailable(shielded, CASTER)).toBe(false);
      expect(await ogreIsCharmed(table)).toBe(true);
      await table.act(casts(ACTIVITY_COMPLETED), []);
      expect(await ogreIsCharmed(table)).toBe(false);
      await table.goesOn();
    });
  });

  it("does nothing to an Ogre that saves", async () => {
    await Table.play(surface, suggestionBattle(), async (table) => {
      await table.act(casts("Suggestion"), [suggestsToOgre(), savesAgainstIt]);
      expect(await ogreIsCharmed(table)).toBe(false);
      expect(await offers(table, CONCENTRATING)).toBe(false);
      await table.goesOn();
    });
  });

  it("ends when an ally of the caster damages the Ogre, not when anyone else does", async () => {
    await Table.play(surface, suggestionBattle(), async (table) => {
      await persuadesOgre(table);
      expect(await ogreIsCharmed(table)).toBe(true);
      expect(await offers(table, CONCENTRATING)).toBe(true);
      await table.endTurn();

      await table.endTurn();
      await table.act(casts("Greatclub"), strikesOgre(false));
      expect(await ogreIsCharmed(table)).toBe(true);

      // A round later the table says the other Ogre has changed sides.
      await endTurns(table, 3);
      await table.act(casts("Greatclub"), strikesOgre(true));
      expect(await ogreIsCharmed(table)).toBe(false);
      expect(await offers(table, ACTIVITY_COMPLETED)).toBe(false);
      await table.endTurn();
      expect(await offers(table, CONCENTRATING)).toBe(false);
      await table.goesOn();
    });
  });

  it("ends when the caster damages the Ogre", async () => {
    await Table.play(surface, suggestionBattle(), async (table) => {
      await persuadesOgre(table);
      await endTurns(table, 3);
      await table.act(casts("Fire Bolt"), [
        castsAt(OGRE, () => [], { distanceFeet: 20, cover: "none" }),
        hits,
        rollsSpellDamage(3, 4),
        rollsTwos,
      ]);
      expect(await ogreIsCharmed(table)).toBe(false);
      expect(await offers(table, CONCENTRATING)).toBe(false);
      await table.goesOn();
    });
  });

  it("ends when the caster aims Dispel Magic at the Ogre", async () => {
    await Table.play(surface, suggestionBattle(), async (table) => {
      await persuadesOgre(table);
      await endTurns(table, 3);
      await table.act(casts("Dispel Magic"), [endsSpellsOnOgre]);
      expect(await ogreIsCharmed(table)).toBe(false);
      expect(await offers(table, ACTIVITY_COMPLETED)).toBe(false);
      expect(await offers(table, CONCENTRATING)).toBe(false);
      await table.goesOn();
    });
  });
});
