// RAW-COVERAGE: verification-owner:runtime-test RAW-STAT-BLOCK-MULTIATTACK-001
// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.MULTIATTACK
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test stat-block.multiattack
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Barbed Devil: "The devil makes one
// Claws attack and one Tail attack, or it makes two Hurl Flame attacks."
// Medusa: "The medusa makes two Claw attacks and one Snake Hair attack, or it
// makes three Poison Ray attacks."
import { Schema } from "effect";
import { describe, expect, test } from "vitest";

import { attackActionOptionsForActor } from "./battle-reducer/attack-damage-apply.ts";
import { BattleSnapshotSchema } from "./battle-reducer/battle-codecs.ts";
import {
  goblinId,
  resolveBattleSubject,
  statBlockProcedurePresentationsForStateForTest,
} from "./battle-runtime.test-support.ts";
import { snapshotBattle, type BattleState } from "./index.ts";
import {
  afterMultiattack,
  attackSubject,
  battleAfterAttack,
  battleWith,
  hpLost,
  MISS,
  snapshotRoundTrip,
} from "./stat-block-attack-rider.test-support.ts";

/** The names of the attacks the monster can make now. */
const attackNames = (state: BattleState) => {
  const offered = new Set(
    attackActionOptionsForActor(state, goblinId).map((option) =>
      option.kind === "statBlockAttack" ? option.procedureRef : undefined,
    ),
  );
  return statBlockProcedurePresentationsForStateForTest(
    state,
    goblinId,
  ).flatMap((presentation) =>
    "name" in presentation && offered.has(presentation.procedureRef)
      ? [presentation.name]
      : [],
  );
};

const afterAttacks = (state: BattleState, ...names: readonly string[]) =>
  names.reduce(
    (before, attackName) => battleAfterAttack({ state: before, attackName }),
    state,
  );

describe("battle runtime: a Multiattack of some attacks or of others", () => {
  test.each([
    ["barbed_devil", ["Claws", "Tail"], ["Hurl Flame", "Hurl Flame"]],
    [
      "medusa",
      ["Claw", "Claw", "Snake Hair"],
      ["Poison Ray", "Poison Ray", "Poison Ray"],
    ],
  ])("the %s makes all of one option", (slug, first, second) => {
    const state = afterMultiattack(battleWith(slug, { onlyItsActions: true }));

    expect(new Set(attackNames(state))).toEqual(new Set([...first, ...second]));
    for (const option of [first, second, [...first].reverse()]) {
      const after = afterAttacks(state, ...option);
      expect(hpLost(state, after)).toBeGreaterThan(0);
      expect(after.currentTurnResources.actionResources).toEqual([]);
      for (const name of [...first, ...second]) {
        expect(
          resolveBattleSubject({
            state: after,
            subject: attackSubject(state, name),
            fills: [],
          }).tag,
        ).toBe("invalid");
      }
    }
  });

  test("an attack of one option gives up the other, even when it misses", () => {
    const state = afterMultiattack(battleWith("medusa"));
    const clawed = battleAfterAttack({
      state,
      attackName: "Claw",
      roll: MISS,
    });
    const rayed = afterAttacks(state, "Poison Ray");

    expect(new Set(attackNames(clawed))).toEqual(
      new Set(["Claw", "Snake Hair"]),
    );
    expect(attackNames(rayed)).toEqual(["Poison Ray"]);
    expect(rayed.currentTurnResources.actionResources).toHaveLength(2);
  });

  test("the snapshot keeps both options, or the one it is making", () => {
    const state = afterMultiattack(battleWith("barbed_devil"));
    for (const saved of [
      state,
      afterAttacks(state, "Tail"),
      afterAttacks(state, "Hurl Flame"),
    ]) {
      expect(snapshotRoundTrip(saved)).toEqual(snapshotBattle(saved));
    }
  });

  test("a snapshot can't keep attacks of both options after the first", () => {
    const state = afterMultiattack(battleWith("barbed_devil"));
    const { actionResources } = state.currentTurnResources;
    const decodes = (pending: typeof actionResources) => {
      const encoded = Schema.encodeUnknownSync(BattleSnapshotSchema)(
        snapshotBattle({
          ...state,
          currentTurnResources: {
            ...state.currentTurnResources,
            actionResources: pending,
          },
        }),
      );
      return Schema.is(Schema.toEncoded(BattleSnapshotSchema))(encoded);
    };

    expect(actionResources).toHaveLength(4);
    expect(decodes(actionResources)).toBe(true);
    expect(() => decodes(actionResources.slice(1))).toThrow();
  });
});
