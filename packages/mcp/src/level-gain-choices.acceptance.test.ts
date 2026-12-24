// SRD 5.2.1 classes.md, Paladin and Ranger "Level 2: Fighting Style", and
// character-creation.md "Multiclassing": each level is gained through the MCP
// tools, answering only the choices that they list.
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  SURFACES,
  type Json,
  type Surface,
} from "./battle-surface-client.test-support.ts";
import {
  connectPlayer,
  shownCombatant,
  type Answers,
} from "./character-play.test-support.ts";

type StyledClass = "paladin" | "ranger";

const SheetSchema = Schema.Struct({
  detail: Schema.Struct({
    build: Schema.Record(Schema.String, Schema.Unknown),
  }),
});

/** A character created at level 1 on the surface, ready for its next level. */
async function levelOne(surface: Surface, className: StyledClass) {
  const player = await connectPlayer(surface);
  const characterId = await player.create({
    draftId: `draft:level-gain-${className}`,
    classPath: [`class_${className}`],
    abilityScores: { str: 13, dex: 14, con: 10, int: 8, wis: 12, cha: 15 },
    answers: {
      "draft.background": ["background_soldier"],
      background_ability_score_increase: ["one_each"],
      class_equipment_choice: ["option_b"],
      class_prepared_spell_choices: ["cure_wounds", "detect_magic"],
      "class_paladin:c:equipment_purchase": ["armor_chain_mail"],
    },
  });
  return {
    ...player,
    characterId,
    gain: (levelGain: Json, answers: Answers = {}) =>
      player.gainLevel({ characterId, levelGain, answers }),
    async build() {
      const inspected = await player.call("inspect_character_session", {
        characterId,
      });
      return Schema.decodeUnknownSync(SheetSchema)(inspected).detail.build;
    },
  };
}
const FIXED_HIT_POINTS = { tag: "fixedHigherLevelGain" };

/** The level's gain with the spell that the refusal of a plain gain asks for. */
const levelTwo = (className: StyledClass) => ({
  tag: "classLevelGainWithListPreparedSpellcasting",
  classUnitId: `class_${className}`,
  hitPointRule: FIXED_HIT_POINTS,
  preparedSpellcasting: {
    gainedPreparedSpells: [className === "paladin" ? "bless" : "goodberry"],
  },
});

describe.each(SURFACES)("a level gained on the %s surface", (surface) => {
  it.each([
    ["paladin", "defense"],
    ["ranger", "feat_archery"],
  ] as const)(
    "gives a %s 2 the Fighting Style feat %s, picked from those listed",
    async (className, feat) => {
      const character = await levelOne(surface, className);
      try {
        await expect(
          character.gain({
            tag: "classLevelGain",
            classUnitId: `class_${className}`,
            hitPointRule: FIXED_HIT_POINTS,
          }),
        ).rejects.toThrow(
          /^Prepared spells gained at \w+ level 2: 1\. preparedSpellcasting\.gainedPreparedSpells names 0\.$/u,
        );
        const choices = await character.gain(levelTwo(className), {
          [`${className}_fighting_style:feat`]: [feat],
        });
        expect(choices.slice(-2)).toEqual([
          {
            kind: "unitChoice",
            featureUnitId: `${className}_fighting_style`,
            choiceKey: `${className}_fighting_style`,
            optionIds: ["fighting_style_feat"],
          },
          {
            kind: "feat",
            featureUnitId: `${className}_fighting_style`,
            grantLevel: 2,
            selectedFeatUnitId: feat,
          },
        ]);
        expect((await character.build()).features).toContainEqual({
          kind: "selectedClassChoice",
          unitId: feat,
          selectedFromUnitId: `${className}_fighting_style`,
        });
      } finally {
        await character.close();
      }
    },
  );

  it("takes a Paladin 2's Defense into a battle, up to its end", async () => {
    const paladin = await levelOne(surface, "paladin");
    try {
      await paladin.gain(levelTwo("paladin"), {
        "paladin_fighting_style:feat": ["defense"],
      });
      const started = await paladin.startBattle(paladin.characterId);
      // Chain Mail's 16, and SRD 5.2.1 feats.md, Defense: "While you're
      // wearing Light, Medium, or Heavy armor, you gain a +1 bonus to Armor
      // Class."
      expect(shownCombatant(started.result, "character").armorClass).toBe(17);
      await paladin.call("end_battle");
      expect((await paladin.build()).features).toContainEqual({
        kind: "selectedClassChoice",
        unitId: "defense",
        selectedFromUnitId: "paladin_fighting_style",
      });
    } finally {
      await paladin.close();
    }
  });

  it.each([
    ["paladin", "blessed_warrior", ["guidance", "sacred_flame"]],
    ["ranger", "druidic_warrior", ["guidance", "starry_wisp"]],
  ] as const)(
    "gives a %s 2 the cantrips of the %s it picks",
    async (className, option, cantrips) => {
      const character = await levelOne(surface, className);
      try {
        await character.gain(levelTwo(className), {
          [`${className}_fighting_style:${className}_fighting_style`]: [option],
          class_cantrip_choices: cantrips,
        });
        expect((await character.build()).spellcasting).toMatchObject({
          sources: [{ sourceUnitId: `class_${className}`, cantrips }],
        });
      } finally {
        await character.close();
      }
    },
  );

  it("gives a Paladin's first Bard level the choices of a new class", async () => {
    const character = await levelOne(surface, "paladin");
    try {
      const choices = await character.gain({
        tag: "classLevelGain",
        classUnitId: "class_bard",
        hitPointRule: FIXED_HIT_POINTS,
      });
      expect(choices.length).toBeGreaterThan(0);
      expect(await character.build()).toMatchObject({
        progression: {
          startingClass: "class_paladin",
          advancements: [{ classUnitId: "class_bard" }],
        },
        spellcasting: {
          sources: [
            { sourceUnitId: "class_paladin" },
            { sourceUnitId: "class_bard" },
          ],
        },
      });
    } finally {
      await character.close();
    }
  });
});
