import { Hp } from "@dnd/shared/types";
import { Result } from "effect";
import { expect, test } from "vitest";
import { characterId } from "@dnd/battle-runtime";
import { created } from "../../character-creation-runtime/src/new-class-level-gain.test-support.ts";
import { createMcpPlaySessionRoot, handleToolCall } from "./server.ts";
import { availableCharacterSession } from "./session-store.ts";

const heroId = "character:barbarian-sorcerer";
const classFeature = (unitId: string) => ({ kind: "class_feature", unitId });
const barbarian = classFeature("barbarian_unarmored_defense");
const sorcerer = classFeature("sorcerer_draconic_resilience");

/** A Barbarian / Draconic Sorcerer and what the tools answer about it. */
function heroSession() {
  const root = createMcpPlaySessionRoot();
  const build = created(["barbarian", "sorcerer", "sorcerer", "sorcerer"]);
  root.sessionStore.characters.set(
    Result.getOrThrow(
      availableCharacterSession({
        characterId: characterId(heroId),
        build,
        currentHp: Hp(10),
        tempHp: Hp(0),
        hitPointMaximumReduction: Hp(0),
        conditions: [],
        companion: { tag: "none" },
        unitLibrary: root.unitLibrary,
      }),
    ),
  );
  const bonus = (score: number) => Math.floor((score - 10) / 2);
  const { dex, con, cha } = build.abilityScores;
  const call = (name: string, args: unknown): unknown => {
    const text = handleToolCall(root, name, args).content[0]?.text;
    if (text === undefined) throw new Error("Expected a tool response.");
    return JSON.parse(text);
  };
  const hero = (armorClassBaseChoices?: object) => ({
    kind: "characterSession",
    ammunitionStocks: [],
    characterId: heroId,
    combatantId: "hero",
    initiative: 18,
    ...(armorClassBaseChoices === undefined ? {} : { armorClassBaseChoices }),
  });
  const rat = {
    kind: "statBlock",
    ammunitionStocks: [],
    statBlockId: "stat_block_rat",
    combatantId: "rat",
    initiative: 7,
    admissionSource: { kind: "encounterParticipant" },
  };
  return {
    hero,
    rat,
    call,
    start: (...initialCombatants: readonly object[]) =>
      call("start_battle", {
        battleId: "battle:armor-class-choice",
        initiativeMode: "direct",
        companionAdmissions: [],
        initialCombatants,
      }),
    barbarianArmorClass: 10 + bonus(dex) + bonus(con),
    sorcererArmorClass: 10 + bonus(dex) + bonus(cha),
  };
}

const heroWithArmorClass = (armorClass: number) => ({
  envelope: {
    checkpoint: {
      combatants: expect.arrayContaining([
        expect.objectContaining({ combatantId: "hero", armorClass }),
      ]),
    },
  },
});

// SRD 5.2.1 character-creation.md "Multiclassing", "Armor Class".
test("start_battle asks which class's Armor Class formula a character uses, and takes the answer", () => {
  const { hero, rat, start, sorcererArmorClass } = heroSession();

  expect(JSON.stringify(start(hero(), rat))).toContain(
    "Multiple class-feature Armor Class base formulas are available without a Shield; choose one of: barbarian_unarmored_defense, sorcerer_draconic_resilience.",
  );
  expect(
    start(
      hero({
        kind: "byShieldUse",
        shielded: barbarian,
        unshielded: sorcerer,
      }),
      rat,
    ),
  ).toMatchObject(heroWithArmorClass(sorcererArmorClass));
});

test("a character with several Armor Class formulas joins a battle with its choice", () => {
  const { hero, rat, call, start, barbarianArmorClass } = heroSession();
  start(rat);

  expect(
    call("battle_lifecycle", {
      operation: {
        kind: "addCombatant",
        combatant: hero({
          kind: "byShieldUse",
          shielded: barbarian,
          unshielded: barbarian,
        }),
      },
    }),
  ).toMatchObject(heroWithArmorClass(barbarianArmorClass));
});
