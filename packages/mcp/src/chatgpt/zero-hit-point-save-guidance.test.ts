// SRD 5.2.1 Undead Fortitude: "If damage reduces the zombie to 0 Hit Points, it
// makes a Constitution saving throw (DC 5 plus the damage taken) unless the damage
// is Radiant or from a Critical Hit. On a successful save, the zombie drops to 1
// Hit Point instead."
import {
  combatantId,
  type BattleZeroHitPointSavingThrowHole,
} from "@dnd/battle-runtime";
import { difficultyClass } from "@dnd/shared/types";
import {
  holeId,
  holeInstanceKey,
} from "@dnd/shared-algebras/runtime-hole-algebra";
import { describe, expect, it } from "vitest";
import { battleProcedureExecutionRefForTest } from "../../../battle-runtime/src/battle-runtime.test-support.ts";
import {
  createDraft2020JsonSchemaValidator,
  requireJsonSchema,
} from "../../test-support/json-schema.ts";
import { battleInputGuidance } from "./battle-input-guidance.ts";

const zombieId = combatantId("synthetic-zombie");
const hole: BattleZeroHitPointSavingThrowHole = {
  kind: "attackDamageDisposition",
  holeId: holeId("synthetic-zero-hit-point-save"),
  holeInstanceKey: holeInstanceKey("synthetic-zero-hit-point-save-instance"),
  label: "Synthetic save",
  damageOccurrence: { kind: "untrackedDamage" },
  targetId: zombieId,
  choices: [],
  zeroHitPointSavingThrow: {
    ability: "con",
    dc: difficultyClass(13),
    targetBonuses: [],
  },
};

function guidanceFor(asked: BattleZeroHitPointSavingThrowHole) {
  const [guidance] = battleInputGuidance(asked);
  if (guidance === undefined) throw new Error("Expected save guidance.");
  return guidance;
}

describe("the save against dropping to 0 Hit Points", () => {
  it("names the DC, the roll mode and what a success does", () => {
    expect(guidanceFor(hole).instructions).toContain(
      "The damage would reduce the creature in targetId to 0 Hit Points, so it makes a DC 13 Constitution saving throw. Give kind zeroHitPointSavingThrow with its outcome. When the creature succeeds, it drops to 1 Hit Point instead.",
    );
    expect(
      guidanceFor({
        ...hole,
        zeroHitPointSavingThrow: {
          ...hole.zeroHitPointSavingThrow,
          rollMode: "disadvantage",
        },
      }).instructions.join(" "),
    ).toContain(
      "DC 13 Constitution saving throw with the disadvantage roll mode.",
    );
  });

  it("asks for Bless and the like only when they reach the save", () => {
    const bonuses = "Each rollModifier entry in targetBonuses";
    expect(guidanceFor(hole).instructions.join(" ")).not.toContain(bonuses);
    expect(
      guidanceFor({
        ...hole,
        zeroHitPointSavingThrow: {
          ...hole.zeroHitPointSavingThrow,
          targetBonuses: [
            {
              targetId: zombieId,
              kind: "rollModifier",
              source: "rollModifierEffect",
              sourceCombatantId: zombieId,
              sourceProcedureRef: battleProcedureExecutionRefForTest("bless"),
              delta: { dice: 1, dieSize: 4, sign: "+" },
            },
          ],
        },
      }).instructions.join(" "),
    ).toContain(bonuses);
  });

  it("fits the fill the guidance describes", () => {
    const validate = createDraft2020JsonSchemaValidator().getValidator(
      requireJsonSchema(guidanceFor(hole).fillSchema, "Saving throw fill"),
    );
    const accepts = (value: unknown) =>
      validate({ kind: hole.kind, holeId: hole.holeId, value }).valid;
    expect(
      accepts({
        kind: "zeroHitPointSavingThrow",
        outcome: {
          succeeded: true,
          d20TestRoll: { tag: "single", naturalD20: 12 },
        },
      }),
    ).toBe(true);
    expect(accepts({ kind: "zeroHitPointSavingThrow" })).toBe(false);
  });
});
