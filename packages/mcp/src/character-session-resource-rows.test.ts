import { characterId } from "@dnd/battle-runtime";
import { Hp } from "@dnd/shared/types";
import { Result } from "effect";
import { expect, test } from "vitest";

import { buildFor } from "../test-support/character-builds.ts";
import { characterSessionDetailForAvailableSheet } from "./character-session-rows.ts";
import { createMcpPlaySessionRoot } from "./composition-root.ts";
import { availableCharacterSession } from "./session-store.ts";

test("a level 1 Wizard sheet shows Arcane Recovery", () => {
  const root = createMcpPlaySessionRoot();
  const sheet = Result.getOrThrow(
    availableCharacterSession({
      characterId: characterId("character:wizard-resources"),
      build: buildFor("wizard", 1),
      currentHp: Hp(6),
      tempHp: Hp(0),
      hitPointMaximumReduction: Hp(0),
      conditions: [],
      companion: { tag: "none" },
      unitLibrary: root.unitLibrary,
    }),
  );

  const detail = Result.getOrThrow(
    characterSessionDetailForAvailableSheet(root, sheet),
  );
  expect(detail.sheetProjection.resources).toContainEqual({
    tag: "resourceRecovery",
    unitId: "wizard_arcane_recovery",
    count: 1,
    expended: 0,
  });
});
