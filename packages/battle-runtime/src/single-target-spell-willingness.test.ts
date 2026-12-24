import { describe, expect, it } from "vitest";
import { resolveBattleSubject } from "./index.ts";
import {
  spellCasterId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import { requireHole } from "./unit-profile-admission-creature-fixture.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  knownWillingSpellTargetFill,
  spellAct,
  spellTargetFill,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";

const castAtOther = (spellId: string, slotLevel: 1 | 3) => {
  const session = spellBattle({
    preparedSpells: [spellRecord(spellId)],
    spellSlots: [{ spellLevel: slotLevel, count: 1 }],
  });
  const { subject, initialHoles } = spellAct({ session, spellId, slotLevel });
  const hole = requireHole(initialHoles, "targetChoice");
  return {
    hole,
    resolvedWith: (fill: typeof spellTargetFill) =>
      resolveBattleSubject({
        state: session.state,
        subject,
        fills: [fill(hole, spellId, spellCasterId, spellTargetId)],
      }).tag,
  };
};

// .references/srd-5.2.1/spells.md: each of these spells names "a willing
// creature" as its target.
describe("the target question of a spell for one willing creature", () => {
  it.each([
    ["mage_armor", 1],
    ["protection_from_evil_and_good", 1],
    ["fly", 3],
    ["gaseous_form", 3],
  ] as const)("%s asks whether the target is willing", (spellId, slotLevel) => {
    const { hole, resolvedWith } = castAtOther(spellId, slotLevel);
    expect(hole.spellTargetSpatialFactRequest).toMatchObject({
      requiresKnownWillingTarget: true,
    });
    expect(resolvedWith(spellTargetFill)).toBe("invalid");
    expect(resolvedWith(knownWillingSpellTargetFill)).not.toBe("invalid");
  });

  it("isn't asked for a spell that any creature can be the target of", () => {
    const { hole, resolvedWith } = castAtOther("cure_wounds", 1);
    expect(hole.spellTargetSpatialFactRequest).not.toHaveProperty(
      "requiresKnownWillingTarget",
    );
    expect(resolvedWith(spellTargetFill)).not.toBe("invalid");
  });
});
