import { combatantId } from "@dnd/battle-runtime";
import { unitId } from "@dnd/shared/game-facts";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { characterSheet } from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import {
  classChoice,
  createClassLevelPathBuild,
} from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { clericLevelPathScenario } from "../../character-creation-runtime/src/cleric-level-path-scenario.test-support.ts";
import {
  CLASS_PREPARED_SPELL_CHOICE_KEY,
  WIZARD_PREPARED_SPELL_CHOICE_KEY,
  WIZARD_SPELLBOOK_CHOICE_KEY,
} from "../../character-creation-runtime/src/phase1-manifest.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import { wizardLevelPathScenario } from "../../character-creation-runtime/src/wizard-level-path-scenario.test-support.ts";
import { spellSlotInvocationRef } from "../../battle-runtime/src/battle-subjects.ts";
import { requireCharacterSpellProcedureRefForTest } from "../../battle-runtime/src/battle-runtime.test-support.ts";
import { battleOf } from "./damage-reaction-battle.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  type Battle,
  type Json,
  SURFACES,
  Table,
  casts,
} from "./damage-reaction-table.test-support.ts";

const CLERIC = "cleric";
const WIZARD = "wizard";
const SECOND_WIZARD = "second-wizard";
const LAMP = "lamp";
const CLEARING = "clearing";
const HOLLOW = "hollow";
const CELLAR = "cellar";

const wizardClassId = unitId("class_wizard");

const clericWithDaylight = {
  ...clericLevelPathScenario,
  levels: {
    ...clericLevelPathScenario.levels,
    9: {
      choices: [
        classChoice(
          unitId("class_cleric"),
          CLASS_PREPARED_SPELL_CHOICE_KEY,
        )(["daylight", "freedom_of_movement"]),
      ],
    },
  },
};

const wizardWithDarkness = {
  ...wizardLevelPathScenario,
  levels: {
    ...wizardLevelPathScenario.levels,
    9: {
      choices: [
        classChoice(
          wizardClassId,
          WIZARD_SPELLBOOK_CHOICE_KEY,
        )(["darkness", "wall_of_force"]),
        classChoice(
          wizardClassId,
          WIZARD_PREPARED_SPELL_CHOICE_KEY,
        )(["darkness", "wall_of_force"]),
      ],
    },
  },
};

/** A Cleric 9 with Daylight, and Wizards 9 with Darkness and Counterspell. */
const tableOf = (initiatives: readonly (readonly [string, number])[]): Battle =>
  battleOf({
    battleIdText: "battle:daylight",
    characters: initiatives.map(([id, initiative]) =>
      characterSheet({
        characterIdText: `character:${id}`,
        combatantId: combatantId(id),
        build: createClassLevelPathBuild(
          id === CLERIC ? clericWithDaylight : wizardWithDarkness,
          unitLibrary,
          9,
        ),
        initiative,
        unitLibrary,
      }),
    ),
    monsters: [],
  });

const clericFirst = () =>
  tableOf([
    [CLERIC, 20],
    [WIZARD, 1],
  ]);
const wizardFirst = () =>
  tableOf([
    [WIZARD, 20],
    [CLERIC, 1],
  ]);

const AreaHoleSchema = Schema.Struct({
  spellCreatedDarknessOverlapChoices: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ effectRef: Schema.String, areaId: Schema.String }),
    ),
  ),
  spellCreatedLightOverlapChoices: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ effectRef: Schema.String, attachment: Schema.Unknown }),
    ),
  ),
});

/** Sheds the sunlight and names each listed area of Darkness it reaches. */
const shedsSunlight =
  (origin: Json, reaches: (areaId: string) => boolean): Answer =>
  (hole) => {
    if (hole.kind !== "spellAreaChoice") return undefined;
    const { spellCreatedDarknessOverlapChoices: standing = [] } =
      Schema.decodeUnknownSync(AreaHoleSchema)(hole);
    return {
      value: {
        kind: "sunlightArea",
        origin,
        spellCreatedDarknessOverlaps: standing
          .filter(({ areaId }) => reaches(areaId))
          .map(({ effectRef }) => ({
            kind: "spellCreatedDarknessOverlapsArea",
            effectRef,
          })),
      },
    };
  };

/** Fills a place with Darkness and names each listed light it reaches. */
const fillsWithDarkness =
  (
    reaches: (attachment: unknown) => boolean,
    asked: unknown[] = [],
    areaId = HOLLOW,
  ): Answer =>
  (hole) => {
    if (hole.kind !== "spellAreaChoice") return undefined;
    const { spellCreatedLightOverlapChoices: lights = [] } =
      Schema.decodeUnknownSync(AreaHoleSchema)(hole);
    asked.push(...lights.map(({ attachment }) => attachment));
    return {
      value: {
        kind: "magicalDarknessArea",
        areaId,
        originAnchor: { kind: "tableSelectedPoint" },
        spellCreatedLightOverlaps: lights
          .filter(({ attachment }) => reaches(attachment))
          .map(({ effectRef }) => ({
            kind: "spellCreatedLightOverlapsArea",
            effectRef,
          })),
      },
    };
  };

const onTheLamp = { kind: "object", objectId: LAMP, wornOrCarried: false };

const LitStateSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      envelope: Schema.Struct({
        checkpoint: Schema.Struct({
          lightEmitters: Schema.Array(
            Schema.Struct({
              attachment: Schema.Unknown,
              emission: Schema.Unknown,
            }),
          ),
          obscurementZones: Schema.Array(
            Schema.Struct({ area: Schema.Struct({ areaId: Schema.String }) }),
          ),
        }),
      }),
    }),
  }),
});

/** What the tools show of the light and the Darkness on the battlefield. */
async function lightAndDarkness(table: Table) {
  const { json } = await table.call("read_battle_state", {});
  const { lightEmitters, obscurementZones } =
    Schema.decodeUnknownSync(LitStateSchema)(json).operation.result.envelope
      .checkpoint;
  return {
    sunlight: lightEmitters.map(({ attachment }) => attachment),
    darkness: obscurementZones.map(({ area }) => area.areaId),
  };
}

/** A battle can't end while the Wizard concentrates on its Darkness. */
async function wizardEndsTheDarkness(table: Table) {
  await table.endTurn();
  await table.act(({ label }) => label === "End Concentration", []);
  expect((await lightAndDarkness(table)).darkness).toEqual([]);
  await table.goesOn();
}

const FillSchema = Schema.Struct({ value: JsonSchema });

/** The same answer with a changed value. */
const changed =
  (answer: Answer, change: (value: Json) => Json): Answer =>
  (hole) => {
    const fill = answer(hole);
    return fill === undefined
      ? undefined
      : {
          value: change(Schema.decodeUnknownSync(FillSchema)(fill).value),
        };
  };

const overlapsOf = (value: Json, what: "Darkness" | "Light") =>
  Schema.decodeUnknownSync(Schema.NonEmptyArray(JsonSchema))(
    value[`spellCreated${what}Overlaps`],
  );

const namesTwice = (value: Json, what: "Darkness" | "Light"): Json => {
  const overlaps = overlapsOf(value, what);
  return {
    ...value,
    [`spellCreated${what}Overlaps`]: [...overlaps, ...overlaps],
  };
};

/** Names an effect of the same creature that isn't on the battlefield. */
const namesUnknown = (value: Json, what: "Darkness" | "Light"): Json => ({
  ...value,
  [`spellCreated${what}Overlaps`]: overlapsOf(value, what).map((overlap) => ({
    ...overlap,
    effectRef: String(overlap.effectRef).replace(
      /"ordinal":\d+\}$/u,
      '"ordinal":999}',
    ),
  })),
});

const CancellationSchema = Schema.Struct({
  tool: Schema.Literal("cancel_battle_action"),
  arguments: JsonSchema,
});
const CancellableSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      actionCancellation: Schema.optionalKey(CancellationSchema),
    }),
  }),
  chatGptBattleOperations: Schema.optionalKey(
    Schema.Struct({ cancellation: Schema.optionalKey(CancellationSchema) }),
  ),
});

/** Each answer is refused with the question still open; then nothing was cast. */
async function refusesThenCancels(
  table: Table,
  spell: string,
  wrong: readonly Answer[],
) {
  const before = await lightAndDarkness(table);
  // Nobody sees the cast, which leaves the question about the area.
  const nobodySees: Answer = ({ kind }) =>
    kind === "targetSpatialFacts" ? { spatialFacts: [] } : undefined;
  await expect(table.act(casts(spell), [nobodySees])).rejects.toThrow(
    "Nobody answers",
  );
  for (const answer of wrong) {
    const open = await table.played("read_battle_state", {});
    expect(
      open.operation.result.envelope.frontier.holes?.map(({ kind }) => kind),
    ).toContain("spellAreaChoice");
    await expect(table.settle(open, [answer])).rejects.toThrow(
      /invalid|provide_battle_input|fill_battle_hole/u,
    );
  }
  const { operation, chatGptBattleOperations } = Schema.decodeUnknownSync(
    CancellableSchema,
  )((await table.call("read_battle_state", {})).json);
  const cancellation =
    chatGptBattleOperations?.cancellation ??
    operation.result.actionCancellation;
  if (cancellation === undefined) throw new Error("It can't be cancelled.");
  const { refused, text } = await table.call(
    cancellation.tool,
    cancellation.arguments,
  );
  expect(refused, text).toBe(false);
  expect(await lightAndDarkness(table)).toEqual(before);
  expect((await table.acts()).some(casts(spell))).toBe(true);
}

/** The Wizard sees the Cleric cast, near enough for Counterspell. */
const wizardSeesTheCasting =
  ({ session }: Battle): Answer =>
  (hole) =>
    hole.kind === "targetSpatialFacts"
      ? {
          spatialFacts: [
            {
              kind: "spellCasterWithinReactionRange",
              reactorId: WIZARD,
              casterId: CLERIC,
              sourceProcedureRef: requireCharacterSpellProcedureRefForTest(
                session,
                combatantId(WIZARD),
                spellSlotInvocationRef(
                  "counterspell",
                  3,
                  "spellCastInterruptionReaction",
                ),
              ),
              rangeFeet: 60,
              reactorCanSeeCaster: true,
            },
          ],
        }
      : undefined;

// .references/srd-5.2.1/spells.md (Daylight): "If any of this spell's area
// overlaps with an area of Darkness created by a spell of level 3 or lower,
// that other spell is dispelled."
describe.each(SURFACES)("Daylight on the %s surface", (surface) => {
  it("sheds sunlight from a point until the battle ends", async () => {
    await Table.play(surface, clericFirst(), async (table) => {
      const cast = await table.act(casts("Daylight"), [
        shedsSunlight({ kind: "point", areaId: CLEARING }, () => false),
      ]);
      expect(cast.operation.result.result?.tag).toBe("resolved");
      expect(await lightAndDarkness(table)).toEqual({
        sunlight: [{ kind: "area", areaId: CLEARING }],
        darkness: [],
      });
      await table.goesOn();
    });
  });

  it("asks which standing Darkness it reaches, and dispels it", async () => {
    await Table.play(surface, wizardFirst(), async (table) => {
      await table.act(casts("Darkness"), [fillsWithDarkness(() => false)]);
      expect((await lightAndDarkness(table)).darkness).toEqual([HOLLOW]);
      await table.endTurn();
      await table.act(casts("Daylight"), [
        shedsSunlight(onTheLamp, (areaId) => areaId === HOLLOW),
      ]);
      expect(await lightAndDarkness(table)).toEqual({
        sunlight: [{ kind: "object", objectId: LAMP }],
        darkness: [],
      });
      await table.goesOn();
    });
  });

  it("is listed when Darkness is cast, and dispels one that appears in it", async () => {
    await Table.play(surface, clericFirst(), async (table) => {
      await table.act(casts("Daylight"), [
        shedsSunlight(onTheLamp, () => false),
      ]);
      await table.endTurn();
      const asked: unknown[] = [];
      await table.act(casts("Darkness"), [
        fillsWithDarkness(() => true, asked),
      ]);
      expect(asked).toEqual([{ kind: "object", objectId: LAMP }]);
      expect(await lightAndDarkness(table)).toEqual({
        sunlight: [{ kind: "object", objectId: LAMP }],
        darkness: [],
      });
      await table.goesOn();
    });
  });

  it("dispels Darkness that the lit object is carried into later", async () => {
    await Table.play(surface, clericFirst(), async (table) => {
      await table.act(casts("Daylight"), [
        shedsSunlight(onTheLamp, () => false),
      ]);
      await table.endTurn();
      await table.act(casts("Darkness"), [fillsWithDarkness(() => false)]);
      expect((await lightAndDarkness(table)).darkness).toEqual([HOLLOW]);
      await table.act(({ label }) => label === "Disperse Darkness", []);
      expect((await lightAndDarkness(table)).darkness).toEqual([]);
      await table.goesOn();
    });
  });

  it("tells the Darkness of two casters apart when the sunlight reaches one", async () => {
    const battle = tableOf([
      [WIZARD, 20],
      [SECOND_WIZARD, 15],
      [CLERIC, 1],
    ]);
    await Table.play(surface, battle, async (table) => {
      await table.act(casts("Darkness"), [fillsWithDarkness(() => false)]);
      await table.endTurn();
      await table.act(casts("Darkness"), [
        fillsWithDarkness(() => false, [], CELLAR),
      ]);
      await table.endTurn();
      await table.act(casts("Daylight"), [
        shedsSunlight(onTheLamp, () => false),
      ]);
      const acts = (await table.acts()).map(
        ({ label, summary }) => `${label}: ${summary}`,
      );
      expect(acts).toHaveLength(new Set(acts).size);
      await table.act(
        ({ label, summary }) =>
          label === "Disperse Darkness" &&
          summary ===
            `Report that a spell's sunlight now reaches the area of Darkness (${CELLAR}), which dispels it.`,
        [],
      );
      expect((await lightAndDarkness(table)).darkness).toEqual([HOLLOW]);
      await wizardEndsTheDarkness(table);
    });
  });

  it("refuses each wrong answer, and the cast can then be cancelled", async () => {
    await Table.play(surface, wizardFirst(), async (table) => {
      await table.act(casts("Darkness"), [fillsWithDarkness(() => false)]);
      await table.endTurn();
      const reached = shedsSunlight(onTheLamp, () => true);
      await refusesThenCancels(table, "Daylight", [
        shedsSunlight({ ...onTheLamp, wornOrCarried: true }, () => false),
        changed(reached, (value) => ({
          ...value,
          kind: "magicalDarknessArea",
        })),
        changed(
          reached,
          ({ spellCreatedDarknessOverlaps: _, ...value }) => value,
        ),
        changed(reached, (value) => namesTwice(value, "Darkness")),
        changed(reached, (value) => namesUnknown(value, "Darkness")),
      ]);
      expect((await lightAndDarkness(table)).darkness).toEqual([HOLLOW]);
      await wizardEndsTheDarkness(table);
    });
  });

  it("refuses each wrong answer about the light Darkness reaches", async () => {
    const battle = tableOf([
      [CLERIC, 20],
      [WIZARD, 10],
      [SECOND_WIZARD, 1],
    ]);
    await Table.play(surface, battle, async (table) => {
      await table.act(casts("Daylight"), [
        shedsSunlight(onTheLamp, () => false),
      ]);
      await table.endTurn();
      const reached = fillsWithDarkness(() => true);
      await refusesThenCancels(table, "Darkness", [
        changed(reached, (value) => ({ ...value, kind: "sunlightArea" })),
        changed(reached, (value) => namesUnknown(value, "Light")),
      ]);
      await table.goesOn();
    });
  });
});

// ChatGPT asks who sees a cast only for Reaction spells, so only the regular
// surface offers Counterspell against another spell.
describe("Daylight that a Wizard answers with Counterspell", () => {
  /** Daylight over standing Darkness, up to the Cleric's save. */
  const countered = async (
    succeeded: boolean,
    after: (table: Table) => Promise<void>,
  ) => {
    const battle = wizardFirst();
    await Table.play("regular", battle, async (table) => {
      await table.act(casts("Darkness"), [fillsWithDarkness(() => false)]);
      await table.endTurn();
      await expect(
        table.act(casts("Daylight"), [wizardSeesTheCasting(battle)]),
      ).rejects.toThrow("Nobody answers");
      const offered = await table.settle(
        await table.played("read_battle_state", {}),
        [shedsSunlight(onTheLamp, () => true)],
      );
      await table.react(offered, "castTriggeredReactionSpell", [
        ({ kind }) =>
          kind === "targetSpatialFacts" ? { spatialFacts: [] } : undefined,
        ({ kind }) =>
          kind === "savingThrowOutcome"
            ? {
                value: {
                  outcomes: [
                    {
                      targetId: CLERIC,
                      succeeded,
                      d20TestRoll: {
                        tag: "single",
                        naturalD20: succeeded ? 18 : 2,
                      },
                    },
                  ],
                },
              }
            : undefined,
      ]);
      await after(table);
    });
  };

  it("sheds its light and dispels the Darkness if the save succeeds", async () => {
    await countered(true, async (table) => {
      expect(await lightAndDarkness(table)).toEqual({
        sunlight: [{ kind: "object", objectId: LAMP }],
        darkness: [],
      });
      await table.goesOn();
    });
  });

  it("does neither if the save fails", async () => {
    await countered(false, async (table) => {
      expect(await lightAndDarkness(table)).toEqual({
        sunlight: [],
        darkness: [HOLLOW],
      });
      await wizardEndsTheDarkness(table);
    });
  });
});
