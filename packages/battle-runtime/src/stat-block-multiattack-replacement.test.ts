// RAW-COVERAGE: verification-owner:runtime-test RAW-STAT-BLOCK-MULTIATTACK-001
// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.MULTIATTACK
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test stat-block.multiattack
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Roc: "The roc makes two Beak
// attacks. It can replace one attack with a Talons attack." Ice Devil: "The devil
// makes three Ice Spear attacks. It can replace one attack with a Tail attack."
// Dragon Turtle: "The dragon makes three Bite attacks. It can replace one attack
// with a Tail attack."
import { Result, Schema } from "effect";
import { describe, expect, test } from "vitest";

import {
  BattleSnapshotSchema,
  StatBlockExecutionSnapshotSchema,
} from "./battle-reducer/battle-codecs.ts";
import {
  goblinId,
  resolveBattleSubject,
} from "./battle-runtime.test-support.ts";
import { snapshotBattle } from "./index.ts";
import {
  afterAttacks,
  afterMultiattack,
  attackNames,
  attackSubject,
  battleAfterAttack,
  battleWith,
  MISS,
  snapshotRoundTrip,
} from "./stat-block-attack-rider.test-support.ts";
import { statBlockExecutionSnapshot } from "./stat-block-execution.ts";

const MULTIATTACKS = [
  { slug: "roc", attack: "Beak", replacement: "Talons", count: 2 },
  { slug: "ice_devil", attack: "Ice Spear", replacement: "Tail", count: 3 },
  { slug: "dragon_turtle", attack: "Bite", replacement: "Tail", count: 3 },
] as const;

describe("battle runtime: a Multiattack that can replace one attack with another", () => {
  test.each(MULTIATTACKS)(
    "the $slug replaces any one of its attacks, or none",
    ({ slug, attack, replacement, count }) => {
      const state = afterMultiattack(battleWith(slug));
      const unreplaced = Array.from({ length: count }, () => attack);
      const routines = [
        unreplaced,
        ...unreplaced.map((_, replaced) =>
          unreplaced.map((name, index) =>
            index === replaced ? replacement : name,
          ),
        ),
      ];

      expect(state.currentTurnResources.actionResources).toHaveLength(count);
      for (const routine of routines) {
        // Misses, so that no hit's condition changes the next attack roll.
        const after = routine.reduce(
          (before, attackName) =>
            battleAfterAttack({ state: before, attackName, roll: MISS }),
          state,
        );
        expect(after.currentTurnResources.actionResources).toEqual([]);
        for (const name of [attack, replacement]) {
          expect(
            resolveBattleSubject({
              state: after,
              subject: attackSubject(state, name),
              fills: [],
            }).tag,
          ).toBe("invalid");
        }
      }
    },
  );

  test.each(MULTIATTACKS)(
    "the $slug can't replace a second attack, even when the first missed",
    ({ slug, attack, replacement, count }) => {
      const state = afterMultiattack(battleWith(slug));
      const replaced = battleAfterAttack({
        state,
        attackName: replacement,
        roll: MISS,
      });

      expect(attackNames(replaced)).toEqual([attack]);
      expect(replaced.currentTurnResources.actionResources).toHaveLength(
        count - 1,
      );
    },
  );

  test("the replacement stays open until the last attack", () => {
    const state = afterMultiattack(battleWith("ice_devil"));
    const speared = afterAttacks(state, "Ice Spear", "Ice Spear");

    expect(attackNames(speared)).toEqual(["Ice Spear", "Tail"]);
    expect(speared.currentTurnResources.actionResources).toHaveLength(1);
  });

  test("the snapshot keeps the attacks left, and not a second replacement", () => {
    const state = afterMultiattack(battleWith("ice_devil"));
    for (const saved of [
      state,
      afterAttacks(state, "Ice Spear"),
      afterAttacks(state, "Tail"),
    ]) {
      expect(snapshotRoundTrip(saved)).toEqual(snapshotBattle(saved));
    }

    const saved = Schema.encodeSync(BattleSnapshotSchema)(
      snapshotBattle(state),
    );
    const replaceable = saved.turn.actionResources.slice(-1);
    const decode = (actionResources: typeof replaceable) =>
      Schema.decodeUnknownResult(BattleSnapshotSchema)({
        ...saved,
        turn: { ...saved.turn, actionResources },
      });
    expect(Result.isSuccess(decode(replaceable))).toBe(true);
    expect(Result.isSuccess(decode([...replaceable, ...replaceable]))).toBe(
      false,
    );
    // First in line, the replaceable attack would pay for an Ice Spear.
    expect(
      Result.isSuccess(
        decode([...replaceable, ...saved.turn.actionResources.slice(0, -1)]),
      ),
    ).toBe(false);
  });

  test("a saved Multiattack lists the attack it can't replace first", () => {
    const origin = battleWith("ice_devil").combatants.get(goblinId)?.origin;
    if (origin?.kind !== "statBlock") throw new Error("Expected the devil.");
    const saved = statBlockExecutionSnapshot(origin.execution);
    const decode = (
      edit: (occurrences: readonly (readonly unknown[])[]) => unknown,
    ) =>
      Schema.decodeUnknownResult(StatBlockExecutionSnapshotSchema)({
        ...saved,
        procedureBindings: saved.procedureBindings.map((binding) =>
          binding.procedure.kind === "multiattack"
            ? {
                ...binding,
                procedure: {
                  ...binding.procedure,
                  dispatchOccurrences: edit(
                    binding.procedure.dispatchOccurrences,
                  ),
                },
              }
            : binding,
        ),
      });

    expect(Result.isSuccess(decode((occurrences) => occurrences))).toBe(true);
    expect(
      Result.isSuccess(decode((occurrences) => [...occurrences].reverse())),
    ).toBe(false);
  });
});
