// RAW-COVERAGE: verification-owner:runtime-test RAW-STAT-BLOCK-MULTIATTACK-001
// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.MULTIATTACK
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test stat-block.multiattack
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Barbed Devil: "The devil makes one
// Claws attack and one Tail attack, or it makes two Hurl Flame attacks."
// Medusa: "The medusa makes two Claw attacks and one Snake Hair attack, or it
// makes three Poison Ray attacks."
import { PositiveInteger } from "@dnd/shared/types";
import { StatBlockProcedureResourceOrdinalSchema } from "@dnd/surface/surface/schema";
import { Result, Schema } from "effect";
import { describe, expect, test } from "vitest";

import { attackActionOptionsForActor } from "./battle-reducer/attack-damage-apply.ts";
import {
  BattleSnapshotSchema,
  StatBlockExecutionSnapshotSchema,
} from "./battle-reducer/battle-codecs.ts";
import {
  battleId,
  characterSeed,
  endTurn,
  fighterId,
  goblinId,
  isNonSpellExecutableProcedureEntryOfKind,
  requireResolved,
  resolveBattleSubject,
  startBattleRight,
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
  monster,
  snapshotRoundTrip,
} from "./stat-block-attack-rider.test-support.ts";
import { statBlockExecutionSnapshot } from "./stat-block-execution.ts";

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

/** The monster, with an attack it can make once a day. */
const withLimitedAttack = (slug: string, attackName: string) => {
  const authored = monster(slug, goblinId, 20);
  const { statBlock } = authored.statBlock;
  const ordinal = Schema.decodeSync(StatBlockProcedureResourceOrdinalSchema)(1);
  const [first, ...others] = (statBlock.actions ?? []).map((entry) =>
    isNonSpellExecutableProcedureEntryOfKind(entry, "attack_roll") &&
    entry.procedure.name === attackName
      ? {
          ...entry,
          resourceRefs: { kind: "some" as const, ordinals: [ordinal] as const },
        }
      : entry,
  );
  if (first === undefined) throw new Error("Expected the monster's actions.");
  return {
    ...authored,
    statBlock: {
      ...authored.statBlock,
      statBlock: {
        ...statBlock,
        actions: [first, ...others] as const,
        resources: [
          {
            ordinal,
            ownership: "each" as const,
            limit: { kind: "daily" as const, uses: PositiveInteger(1) },
          },
        ] as const,
      },
    },
  };
};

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

  test("a saved battle can't have attacks of both options after the first", () => {
    const state = afterMultiattack(battleWith("barbed_devil"));
    const saved = Schema.encodeSync(BattleSnapshotSchema)(
      snapshotBattle(state),
    );
    const { actionResources } = saved.turn;
    const decode = (pending: typeof actionResources) =>
      Schema.decodeUnknownResult(BattleSnapshotSchema)({
        ...saved,
        turn: { ...saved.turn, actionResources: pending },
      });

    expect(actionResources).toHaveLength(4);
    expect(Result.isSuccess(decode(actionResources))).toBe(true);
    expect(Result.isSuccess(decode(actionResources.slice(1)))).toBe(false);
  });

  test("a saved Multiattack can't have the same attack in both options", () => {
    const origin = battleWith("barbed_devil").combatants.get(goblinId)?.origin;
    if (origin?.kind !== "statBlock") throw new Error("Expected the devil.");
    const saved = statBlockExecutionSnapshot(origin.execution);
    const decode = (
      edit: (options: {
        readonly dispatchOccurrences: readonly (readonly unknown[])[];
        readonly alternativeOccurrences?: readonly (readonly unknown[])[];
      }) => object,
    ) =>
      Schema.decodeUnknownResult(StatBlockExecutionSnapshotSchema)({
        ...saved,
        procedureBindings: saved.procedureBindings.map((binding) =>
          binding.procedure.kind === "multiattack"
            ? {
                ...binding,
                procedure: {
                  ...binding.procedure,
                  ...edit(binding.procedure),
                },
              }
            : binding,
        ),
      });

    expect(Result.isSuccess(decode(() => ({})))).toBe(true);
    expect(
      Result.isSuccess(
        decode(({ dispatchOccurrences }) => ({
          alternativeOccurrences: dispatchOccurrences.slice(1),
        })),
      ),
    ).toBe(false);
  });

  test("only the option it can still pay for is offered", () => {
    const limited = withLimitedAttack("barbed_devil", "Tail");
    const start = startBattleRight({
      battleId: battleId("multiattack-with-one-option-spent"),
      combatants: [
        limited,
        characterSeed({ initiative: 10, currentHp: 200, maxHp: 200 }),
      ],
    });
    expect(new Set(attackNames(afterMultiattack(start)))).toEqual(
      new Set(["Claws", "Tail", "Hurl Flame"]),
    );

    const nextTurn = [goblinId, fighterId].reduce(
      (state, actorId) => requireResolved(endTurn({ state, actorId })).state,
      afterAttacks(start, "Tail"),
    );
    const state = afterMultiattack(nextTurn);

    expect(attackNames(state)).toEqual(["Hurl Flame"]);
    expect(state.currentTurnResources.actionResources).toHaveLength(2);
    expect(snapshotRoundTrip(state)).toEqual(snapshotBattle(state));
    expect(
      afterAttacks(state, "Hurl Flame", "Hurl Flame").currentTurnResources
        .actionResources,
    ).toEqual([]);
  });
});
