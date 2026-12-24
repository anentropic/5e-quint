import { combatantId } from "@dnd/battle-runtime";
import { unitId } from "@dnd/shared/game-facts";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  characterSheet,
  type battleSessionFromSheets,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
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
import { battleOf } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  type Json,
  SURFACES,
  Table,
  casts,
} from "./damage-reaction-table.test-support.ts";

const CLERIC = "cleric";
const WIZARD = "wizard";
const LAMP = "lamp";
const CLEARING = "clearing";
const HOLLOW = "hollow";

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

/** A Cleric 9 with Daylight and a Wizard 9 with Darkness. */
const clericAndWizard = (first: typeof CLERIC | typeof WIZARD) => {
  const sheet = (
    id: typeof CLERIC | typeof WIZARD,
    scenario: Parameters<typeof createClassLevelPathBuild>[0],
  ): Parameters<typeof battleSessionFromSheets>[0]["characters"][number] =>
    characterSheet({
      characterIdText: `character:${id}`,
      combatantId: combatantId(id),
      build: createClassLevelPathBuild(scenario, unitLibrary, 9),
      initiative: id === first ? 20 : 1,
      unitLibrary,
    });
  return battleOf({
    battleIdText: "battle:daylight",
    characters: [
      sheet(CLERIC, clericWithDaylight),
      sheet(WIZARD, wizardWithDarkness),
    ],
    monsters: [],
  });
};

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
  (reaches: (attachment: unknown) => boolean, asked: unknown[] = []): Answer =>
  (hole) => {
    if (hole.kind !== "spellAreaChoice") return undefined;
    const { spellCreatedLightOverlapChoices: lights = [] } =
      Schema.decodeUnknownSync(AreaHoleSchema)(hole);
    asked.push(...lights.map(({ attachment }) => attachment));
    return {
      value: {
        kind: "magicalDarknessArea",
        areaId: HOLLOW,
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

// .references/srd-5.2.1/spells.md (Daylight): "If any of this spell's area
// overlaps with an area of Darkness created by a spell of level 3 or lower,
// that other spell is dispelled."
describe.each(SURFACES)("Daylight on the %s surface", (surface) => {
  it("sheds sunlight from a point until the battle ends", async () => {
    await Table.play(surface, clericAndWizard(CLERIC), async (table) => {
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
    await Table.play(surface, clericAndWizard(WIZARD), async (table) => {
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
    await Table.play(surface, clericAndWizard(CLERIC), async (table) => {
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
    await Table.play(surface, clericAndWizard(CLERIC), async (table) => {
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
});
