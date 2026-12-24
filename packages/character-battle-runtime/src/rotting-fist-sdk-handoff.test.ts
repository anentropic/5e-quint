// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.CURSE_ON_HIT
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Mummy, "Rotting Fist": "If the
// target is a creature, it is cursed." Nothing in a battle ends the curse, so
// it can't keep the character from leaving one (ASSUMPTIONS A178).
import { combatantId, resolveBattleSubject } from "@dnd/battle-runtime";
import { resolveBattleRuntimeSubject } from "@dnd/battle-runtime/consumer-protocol";
import { finalizeCharacterDraft } from "@dnd/character-creation-runtime";
import {
  completeSupportedProgressionDraft,
  testProgression,
} from "@dnd/character-creation-runtime/test-support";
import { statBlockId, unitId } from "@dnd/shared/game-facts";
import { expect, test } from "vitest";
import { settleCharacterSheetFromBattle } from "./index.ts";
import { requireResultSuccess } from "./result.test-support.ts";
import {
  attackRollFill,
  attackSubject,
  attackTargetFill,
  battleSessionFromSheets,
  characterSheet,
  damageRollFillWithGroups,
  monsterBattleInput,
  requireHole,
  srdStatBlock,
  unitLibrary,
} from "./sdk-integration.test-support.ts";

const mummyId = combatantId("combatant:rotting-fist-mummy");
const clericId = combatantId("combatant:rotting-fist-cleric");

function earnedClericSheet() {
  const draft = completeSupportedProgressionDraft({
    draftId: "draft:rotting-fist-cleric",
    unitLibrary,
    progression: testProgression(unitLibrary, unitId("class_cleric"), 5),
  });
  const result = finalizeCharacterDraft({ draft, unitLibrary });
  if (result.tag !== "ready") throw new Error(`Cleric creation: ${result.tag}`);
  return characterSheet({
    characterIdText: "character:rotting-fist-cleric",
    combatantId: clericId,
    build: result.build,
    initiative: 10,
  });
}

test("a character the Mummy cursed can leave the battle", () => {
  const cleric = earnedClericSheet();
  const session = battleSessionFromSheets({
    battleIdText: "battle:rotting-fist",
    characters: [cleric],
    monsters: [
      {
        ...monsterBattleInput(
          mummyId,
          20,
          srdStatBlock(statBlockId("stat_block_mummy")),
        ),
        size: "medium",
      },
    ],
  });
  const subject = attackSubject(session, mummyId, "Rotting Fist");
  const holesAfter = (
    fills: Parameters<typeof resolveBattleSubject>[0]["fills"],
  ) => resolveBattleSubject({ state: session.state, subject, fills });
  const target = attackTargetFill(
    requireHole(holesAfter([]), "targetChoice"),
    mummyId,
    clericId,
    "Rotting Fist",
  );
  const roll = attackRollFill(requireHole(holesAfter([target]), "attackRoll"), {
    total: 25,
    naturalD20: 15,
  });
  const damage = damageRollFillWithGroups(
    requireHole(holesAfter([target, roll]), "rolledDice"),
    [[1], [1, 1, 1]],
  );
  const struck = resolveBattleRuntimeSubject({
    session,
    subject,
    fills: [target, roll, damage],
  });
  if (struck.tag !== "resolved") throw new Error(`Rotting Fist: ${struck.tag}`);

  const settled = requireResultSuccess(
    settleCharacterSheetFromBattle({
      sheet: cleric.sheet,
      battleSession: struck.session,
      combatantId: clericId,
      unitLibrary,
    }),
  );
  const cursed = struck.session.state.combatants.get(clericId);
  expect(cursed?.curses).toHaveLength(1);
  expect(settled.hitPoints).toMatchObject({
    tag: "positive",
    currentHp: cursed?.hp,
  });
});
