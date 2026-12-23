import {
  buildUnitCatalog,
  srdUnitCollection,
} from "@dnd/surface/surface/unit-catalog";
import { unitId } from "@dnd/shared/game-facts";
import { Result } from "effect";
import { describe, expect, test } from "vitest";
import { finalizeCharacterDecisions } from "./finalization.ts";
import {
  characterBuildHitPoints,
  creationChoiceOptionId,
  finalizeCharacterDraft,
  restoreCharacterBuild,
  retainCharacterBuild,
  type CharacterDraft,
  type UnitChoiceKey,
} from "./index.ts";
import {
  CLASS_NAMES,
  classId,
  created,
} from "./new-class-level-gain.test-support.ts";
import {
  CLASS_FEATURE_PROFICIENCY_CHOICE_KEY,
  CLASS_SUBCLASS_CHOICE_KEY,
  WIZARD_PREPARED_SPELL_CHOICE_KEY,
  WIZARD_SPELLBOOK_CHOICE_KEY,
} from "./phase1-manifest.ts";
import { fixedProgressionForClassPath } from "./support-gates.ts";
import {
  completeSupportedProgressionDraft,
  manifestFixtureOptionIds,
  testUnitChoiceSourceKey,
  type PreferredSupportedFillOptionIdsBySource,
} from "./supported-progression-fill.test-support.ts";
import { mixedClassBuild } from "./two-caster-build.test-support.ts";

const catalogResult = buildUnitCatalog({ collections: [srdUnitCollection] });
if (catalogResult.tag !== "ok") {
  throw new Error("SRD Unit catalog test fixture must build successfully.");
}
const unitLibrary = catalogResult.catalog;

const hitDice = (...levels: Parameters<typeof mixedClassBuild>[0]) =>
  Result.getOrThrow(
    characterBuildHitPoints(mixedClassBuild(levels), unitLibrary),
  ).hitDice;

// SRD 5.2.1 character-creation.md "Multiclassing".
describe("a created character with several levels in each class", () => {
  test("a Ranger 4 / Sorcerer 3 prepares each class's spells and shares the slots", () => {
    const { spellcasting } = mixedClassBuild([
      ["ranger", 4],
      ["sorcerer", 3],
    ]);
    const [ranger, sorcerer] = spellcasting?.sources ?? [];

    expect(ranger?.preparedSpells).toHaveLength(5);
    expect(sorcerer?.preparedSpells).toHaveLength(6);
    expect(sorcerer?.cantrips).toHaveLength(4);
    // Level 5 of the Multiclass Spellcaster table.
    expect(spellcasting?.slotPools).toEqual({
      spellcasting: {
        kind: "spellcasting",
        slots: [
          { spellLevel: 1, count: 4 },
          { spellLevel: 2, count: 3 },
          { spellLevel: 3, count: 2 },
        ],
      },
    });
  });

  test("Hit Dice add up class by class", () => {
    expect(hitDice(["fighter", 5], ["paladin", 5])).toEqual([
      { classUnitId: "class_fighter", dieSize: 10, total: 5 },
      { classUnitId: "class_paladin", dieSize: 10, total: 5 },
    ]);
    expect(hitDice(["cleric", 5], ["paladin", 5])).toEqual([
      { classUnitId: "class_cleric", dieSize: 8, total: 5 },
      { classUnitId: "class_paladin", dieSize: 10, total: 5 },
    ]);
  });

  test("the order of the levels only changes the starting class's benefits", () => {
    const inBlocks = mixedClassBuild([
      ["fighter", 3],
      ["wizard", 2],
    ]);
    const mixed = mixedClassBuild([
      ["fighter", 1],
      ["wizard", 1],
      ["fighter", 1],
      ["wizard", 1],
      ["fighter", 1],
    ]);

    expect(mixed.features).toEqual(inBlocks.features);
    expect(mixed.spellcasting).toEqual(inBlocks.spellcasting);
    expect(characterBuildHitPoints(mixed, unitLibrary)).toEqual(
      characterBuildHitPoints(inBlocks, unitLibrary),
    );
  });

  test("a three-class character of level 20 is saved and restored", () => {
    const build = mixedClassBuild([
      ["bard", 8],
      ["cleric", 8],
      ["fighter", 4],
    ]);

    expect(
      restoreCharacterBuild({
        retained: Result.getOrThrow(
          retainCharacterBuild({ build, unitLibrary }),
        ),
        unitLibrary,
      }),
    ).toEqual(Result.succeed(build));
  });
});

type Name = (typeof CLASS_NAMES)[number];

const SUBCLASSES = {
  barbarian: "subclass_barbarian_path_of_the_berserker",
  bard: "subclass_bard_college_of_lore",
  cleric: "subclass_cleric_life_domain",
  druid: "subclass_druid_circle_of_the_land",
  fighter: "subclass_fighter_champion",
  monk: "subclass_monk_warrior_of_the_open_hand",
  paladin: "subclass_paladin_oath_of_devotion",
  ranger: "subclass_ranger_hunter",
  rogue: "subclass_rogue_thief",
  sorcerer: "subclass_sorcerer_draconic_sorcery",
  warlock: "subclass_warlock_fiend_patron",
  wizard: "subclass_wizard_evoker",
} as const satisfies Record<Name, string>;

/** A finished draft with one level in another class, then three in this one. */
const secondClassDraft = (
  secondClass: Name,
  preferredOptionIdsBySource: PreferredSupportedFillOptionIdsBySource = {},
) =>
  completeSupportedProgressionDraft({
    draftId: "draft:second-class-subclass",
    unitLibrary,
    fixtureOptionIds: manifestFixtureOptionIds,
    progression: fixedProgressionForClassPath([
      classId(secondClass === "cleric" ? "wizard" : "cleric"),
      classId(secondClass),
      classId(secondClass),
      classId(secondClass),
    ]),
    preferredOptionIdsBySource,
  });

const withoutChoice = (
  draft: CharacterDraft,
  choiceUnitId: string,
  choiceKey: UnitChoiceKey,
): CharacterDraft => ({
  ...draft,
  selections: {
    ...draft.selections,
    choices: draft.selections.choices.filter(
      ({ source }) =>
        source.tag !== "unitChoice" ||
        source.unitId !== choiceUnitId ||
        source.choiceKey !== choiceKey,
    ),
  },
});

/** The choices that keep a draft from being finalized. */
function openChoices(draft: CharacterDraft) {
  const result = finalizeCharacterDraft({ draft, unitLibrary });
  if (result.tag !== "incomplete") {
    throw new Error(`Expected an incomplete draft: ${JSON.stringify(result)}`);
  }
  return result.holes.map(({ source }) => source);
}

// SRD 5.2.1 character-creation.md "Multiclassing", "Class Features", and the
// level 3 subclass feature of each class in classes.md.
describe("a second class at level 3", () => {
  test.each(CLASS_NAMES)("%s asks for its subclass", (secondClass) => {
    const draft = secondClassDraft(secondClass);
    const result = finalizeCharacterDraft({ draft, unitLibrary });
    if (result.tag !== "ready") {
      throw new Error(`Expected a build: ${JSON.stringify(result)}`);
    }

    expect(
      result.build.features.flatMap((feature) =>
        feature.kind === "selectedClassChoice" &&
        feature.unitId.startsWith("subclass_")
          ? [feature.unitId]
          : [],
      ),
    ).toEqual([SUBCLASSES[secondClass]]);
    expect(
      openChoices(
        withoutChoice(draft, classId(secondClass), CLASS_SUBCLASS_CHOICE_KEY),
      ),
    ).toEqual([
      {
        tag: "unitChoice",
        unitId: classId(secondClass),
        choiceKey: CLASS_SUBCLASS_CHOICE_KEY,
      },
    ]);
  });

  test("both classes have their subclass", () => {
    const { creation } = created([
      "wizard",
      "wizard",
      "wizard",
      "druid",
      "druid",
      "druid",
    ]).development;

    expect(
      creation.choices.filter(
        ({ source }) =>
          source.tag === "unitChoice" &&
          source.choiceKey === CLASS_SUBCLASS_CHOICE_KEY,
      ),
    ).toEqual(
      (["wizard", "druid"] as const).map((name) => ({
        source: {
          tag: "unitChoice",
          unitId: classId(name),
          choiceKey: CLASS_SUBCLASS_CHOICE_KEY,
        },
        optionIds: [creationChoiceOptionId(SUBCLASSES[name])],
      })),
    );
  });

  test("no subclass is asked for at level 2", () => {
    const { creation } = created(["wizard", "druid", "druid"]).development;

    expect(
      creation.choices.filter(
        ({ source }) =>
          source.tag === "unitChoice" &&
          source.choiceKey === CLASS_SUBCLASS_CHOICE_KEY,
      ),
    ).toEqual([]);
  });

  test("a saved character whose second class has no subclass is refused", () => {
    const { creation } = created([
      "wizard",
      "druid",
      "druid",
      "druid",
    ]).development;

    expect(
      finalizeCharacterDecisions({
        decisions: {
          ...creation,
          choices: creation.choices.filter(
            ({ source }) =>
              source.tag !== "unitChoice" ||
              source.choiceKey !== CLASS_SUBCLASS_CHOICE_KEY,
          ),
        },
        unitLibrary,
      }),
    ).toEqual(
      Result.fail({
        tag: "missingCreationChoices",
        sources: [
          {
            tag: "unitChoice",
            unitId: classId("druid"),
            choiceKey: CLASS_SUBCLASS_CHOICE_KEY,
          },
        ],
      }),
    );
  });

  test("College of Lore asks for its three skills", () => {
    expect(
      openChoices(
        withoutChoice(
          secondClassDraft("bard"),
          "bard_bonus_proficiencies",
          CLASS_FEATURE_PROFICIENCY_CHOICE_KEY,
        ),
      ),
    ).toEqual([
      {
        tag: "unitChoice",
        unitId: "bard_bonus_proficiencies",
        choiceKey: CLASS_FEATURE_PROFICIENCY_CHOICE_KEY,
      },
    ]);
  });

  test("an Evoker's prepared Evocation Savant spell stays chosen while the feature's own spells are open", () => {
    const draft = secondClassDraft("wizard", {
      [testUnitChoiceSourceKey(
        classId("wizard"),
        WIZARD_PREPARED_SPELL_CHOICE_KEY,
      )]: [
        "alarm",
        "burning_hands",
        "charm_person",
        "chromatic_orb",
        "color_spray",
        "shatter",
      ].map(creationChoiceOptionId),
    });
    const savantSpells = {
      tag: "unitChoice",
      unitId: unitId("wizard_evocation_savant"),
      choiceKey: WIZARD_SPELLBOOK_CHOICE_KEY,
    };

    expect(
      openChoices(
        withoutChoice(draft, savantSpells.unitId, WIZARD_SPELLBOOK_CHOICE_KEY),
      ),
    ).toEqual([savantSpells]);
  });
});
