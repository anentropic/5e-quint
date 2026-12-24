// SRD 5.2.1 character-creation.md "Multiclassing": characters with levels in
// two classes, played through the MCP tools from their creation to the end of
// a battle or the changed sheet.
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { SURFACES, type Json } from "./battle-surface-client.test-support.ts";
import {
  connectPlayer,
  shownCombatant,
} from "./character-play.test-support.ts";

const levels = (className: string, count: number) =>
  Array.from({ length: count }, () => `class_${className}`);

const RefusedStartSchema = Schema.Struct({
  details: Schema.Struct({
    issues: Schema.Tuple([Schema.Struct({ message: Schema.String })]),
  }),
});
/** The Armor Class formulas that a refused start_battle names. */
function formulasToChoose(refusal: Json) {
  const [{ message }] =
    Schema.decodeUnknownSync(RefusedStartSchema)(refusal).details.issues;
  const [, shieldUse, formulas] =
    /(with|without) a Shield; choose one of: (.*)\.$/u.exec(message) ?? [];
  return { shieldUse, formulas: formulas?.split(", ") };
}

const DetailSchema = Schema.Struct({
  detail: Schema.Struct({
    build: Schema.Struct({ features: Schema.Array(Schema.Unknown) }),
    sheetProjection: Schema.Struct({
      resources: Schema.Array(Schema.Unknown),
    }),
  }),
});
const inspected = async (
  player: Awaited<ReturnType<typeof connectPlayer>>,
  characterId: string,
) =>
  Schema.decodeUnknownSync(DetailSchema)(
    await player.call("inspect_character_session", { characterId }),
  ).detail;

describe.each(SURFACES)("a mixed class on the %s surface", (surface) => {
  it("fights as a Barbarian / Monk with the Armor Class it is asked for, and spends both classes' uses", async () => {
    const player = await connectPlayer(surface);
    try {
      const characterId = await player.create({
        draftId: "draft:barbarian-monk",
        classPath: [...levels("barbarian", 2), ...levels("monk", 2)],
        abilityScores: { str: 13, dex: 15, con: 10, int: 8, wis: 14, cha: 12 },
        answers: {
          "draft.background": ["background_soldier"],
          background_ability_score_increase: ["two_and_one:dex:con"],
        },
      });

      const refused = await player.startBattle(characterId);
      expect(refused.isError).toBe(true);
      expect(formulasToChoose(refused.result)).toEqual({
        shieldUse: "without",
        formulas: [
          "default_unarmored",
          "barbarian_unarmored_defense",
          "monk_unarmored_defense",
        ],
      });
      const started = await player.startBattle(characterId, {
        armorClassBaseChoices: {
          kind: "byShieldUse",
          shielded: {
            kind: "class_feature",
            unitId: "barbarian_unarmored_defense",
          },
          unshielded: {
            kind: "class_feature",
            unitId: "monk_unarmored_defense",
          },
        },
      });
      // Monk Unarmored Defense: 10 + Dexterity 17's 3 + Wisdom 14's 2.
      expect(shownCombatant(started.result, "character").armorClass).toBe(15);

      await player.takeAct("Rage");
      await player.takeAct("End Turn");
      await player.takeAct("End Turn");
      await player.takeAct("Monk's Focus: Disengage and Dodge");
      // Not extended, the Rage ends with this turn, and the battle can end.
      await player.takeAct("End Turn");
      await player.call("end_battle");

      const { resources } = (await inspected(player, characterId))
        .sheetProjection;
      expect(resources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ unitId: "barbarian_rage", expended: 1 }),
          expect.objectContaining({ unitId: "monk_monks_focus", expended: 1 }),
        ]),
      );
    } finally {
      await player.close();
    }
  });

  it("doesn't offer a Paladin 2 the Fighting Style that its Fighter level took, at creation or at a level gain", async () => {
    const player = await connectPlayer(surface);
    try {
      const plan = {
        abilityScores: { str: 15, dex: 10, con: 13, int: 8, wis: 12, cha: 14 },
        answers: {
          "draft.background": ["background_soldier"],
          background_ability_score_increase: ["two_and_one:str:con"],
          "fighter_fighting_style:c:class_feature_feat_choice": ["defense"],
        },
      };
      const otherStyles = [
        "feat_archery",
        "feat_great_weapon_fighting",
        "feat_two_weapon_fighting",
      ];
      await player.create({
        ...plan,
        draftId: "draft:fighter-paladin-created",
        classPath: [...levels("fighter", 1), ...levels("paladin", 2)],
      });
      expect(
        player.offered("paladin_fighting_style:c:class_feature_feat_choice"),
      ).toEqual(otherStyles);

      const characterId = await player.create({
        ...plan,
        draftId: "draft:fighter-paladin-advanced",
        classPath: [...levels("fighter", 1), ...levels("paladin", 1)],
      });
      await player.gainLevel({
        characterId,
        levelGain: {
          tag: "classLevelGainWithListPreparedSpellcasting",
          classUnitId: "class_paladin",
          hitPointRule: { tag: "fixedHigherLevelGain" },
          preparedSpellcasting: { gainedPreparedSpells: ["cure_wounds"] },
        },
        answers: {},
      });
      expect(player.offered("paladin_fighting_style:feat")).toEqual(
        otherStyles,
      );
      expect((await inspected(player, characterId)).build.features).toEqual(
        expect.arrayContaining([
          {
            kind: "selectedClassChoice",
            unitId: "defense",
            selectedFromUnitId: "fighter_fighting_style",
          },
          {
            kind: "selectedClassChoice",
            unitId: "feat_archery",
            selectedFromUnitId: "paladin_fighting_style",
          },
        ]),
      );
    } finally {
      await player.close();
    }
  });

  it("offers a Ranger 13 an Epic Boon with Fighter level 6, created or gained, and none with Fighter level 4", async () => {
    const player = await connectPlayer(surface);
    try {
      const boon = "feat_boon_of_combat_prowess";
      const plan = {
        abilityScores: { str: 13, dex: 14, con: 12, int: 8, wis: 15, cha: 10 },
        answers: {
          "draft.background": ["background_soldier"],
          "fighter_ability_score_improvement_l4:c:class_feature_ability_score_increase_choice":
            ["ability_score:dex:+2:max20"],
          "ranger_ability_score_improvement_l4:c:class_feature_ability_score_increase_choice":
            ["ability_score:dex:+2:max20"],
        },
      };
      const asi = "fighter_ability_score_improvement_l4";
      const created = await player.create({
        ...plan,
        draftId: "draft:ranger-fighter-created",
        classPath: [...levels("ranger", 13), ...levels("fighter", 6)],
        answers: {
          ...plan.answers,
          [`${asi}:c:class_feature_feat_choice:g:6`]: [boon],
        },
      });
      const characterId = await player.create({
        ...plan,
        draftId: "draft:ranger-fighter-advanced",
        classPath: [...levels("ranger", 13), ...levels("fighter", 5)],
      });
      expect(
        player.offered(`${asi}:c:class_feature_feat_choice`),
      ).not.toContain(boon);
      await player.gainLevel({
        characterId,
        levelGain: {
          tag: "classLevelGain",
          classUnitId: "class_fighter",
          hitPointRule: { tag: "fixedHigherLevelGain" },
        },
        answers: { [`${asi}:feat`]: [boon] },
      });
      for (const ranger of [created, characterId]) {
        expect((await inspected(player, ranger)).build.features).toContainEqual(
          {
            kind: "selectedClassChoice",
            unitId: boon,
            selectedFromUnitId: asi,
            selectedFromGrantLevel: 6,
          },
        );
      }
    } finally {
      await player.close();
    }
  });
});
