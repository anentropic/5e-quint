import {
  battleActSpellPresentation,
  combatantId,
  discoverBattleActs,
} from "@dnd/battle-runtime";
import {
  creationChoiceOptionId,
  finalizeCharacterDraft,
} from "@dnd/character-creation-runtime";
import {
  completeSupportedProgressionDraft,
  testProgression,
} from "@dnd/character-creation-runtime/test-support";
import { statBlockId, unitId } from "@dnd/shared/game-facts";
import { expect, test } from "vitest";
import {
  battleSessionFromSheets,
  characterSheet,
  monsterBattleInput,
  srdStatBlock,
  unitLibrary,
} from "./sdk-integration.test-support.ts";

const clericId = combatantId("cleric:spells-without-procedure");

const preparedSpellIds = [
  "silence",
  "remove_curse",
  "bane",
  "bless",
  "command",
  "cure_wounds",
  "guiding_bolt",
  "healing_word",
  "sanctuary",
] as const;

test("a Cleric 5 enters battle with Silence and Remove Curse prepared, and isn't offered them", () => {
  const draft = completeSupportedProgressionDraft({
    draftId: "draft:cleric-spells-without-procedure",
    unitLibrary,
    progression: testProgression(unitLibrary, unitId("class_cleric"), 5),
    fixtureOptionIds: (source) =>
      source.choiceKey === "class_prepared_spell_choices"
        ? preparedSpellIds.map(creationChoiceOptionId)
        : undefined,
  });
  const finalized = finalizeCharacterDraft({ draft, unitLibrary });
  if (finalized.tag !== "ready") throw new Error(JSON.stringify(finalized));
  const session = battleSessionFromSheets({
    battleIdText: "battle:cleric-spells-without-procedure",
    characters: [
      characterSheet({
        characterIdText: "character:cleric-spells-without-procedure",
        combatantId: clericId,
        build: finalized.build,
        initiative: 20,
      }),
    ],
    monsters: [
      monsterBattleInput(
        combatantId("ogre:cleric-spells-without-procedure"),
        10,
        srdStatBlock(statBlockId("stat_block_ogre")),
      ),
    ],
  });
  const prepared = session.context.characters
    .get(clericId)
    ?.spellcastingPresentationSource?.preparedSpells.map(
      ({ spell }) => spell.id,
    );
  const offered = discoverBattleActs(session).map(
    (act) => battleActSpellPresentation(act)?.invocation.spellId,
  );

  expect(prepared).toEqual(expect.arrayContaining([...preparedSpellIds]));
  expect(offered).toContain("guiding_bolt");
  expect(offered).not.toContain("silence");
  expect(offered).not.toContain("remove_curse");
});
