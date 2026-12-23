// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.DESTRUCTIBLE_GRAPPLING_PART
// The table's report that the body part holding a creature has been destroyed.
// The part is an object to the attacks made on it, so the table tracks its Hit
// Points (ASSUMPTIONS A162).
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Roper, "Tentacle": "The tentacle
// can be damaged, freeing a creature it has Grappled when destroyed (AC 20, HP
// 10, Immunity to Poison and Psychic damage). Damaging the tentacle deals no
// damage to the roper, and a destroyed tentacle regrows at the start of the
// roper's next turn."
import type { BattleSubject } from "../battle-subjects.ts";
import type {
  BattleResolutionInput,
  BattleResolutionResult,
} from "../battle-state-execution.ts";
import { invalidResult, resolvedResult } from "./result-helpers.ts";
import {
  battleWithGrapplingPartDestroyed,
  grapplesWithDestructiblePart,
} from "./stat-block-grapple.ts";

export function resolveDestroyGrapplingPart(
  input: Omit<BattleResolutionInput, "subject"> & {
    readonly subject: Extract<
      BattleSubject,
      {
        readonly tag: "runtimeCommand";
        readonly command: "destroyGrapplingPart";
      }
    >;
  },
): BattleResolutionResult {
  const { state, subject, fills } = input;
  if (fills.length > 0) {
    return invalidResult(
      state,
      "invalidFill",
      "Reporting a grappling body part destroyed accepts no fills.",
    );
  }
  const grapple = grapplesWithDestructiblePart(state).find(
    ({ targetId }) => targetId === subject.targetId,
  );
  return grapple === undefined
    ? invalidResult(
        state,
        "staleSubject",
        "No body part that can be destroyed is grappling the creature.",
      )
    : resolvedResult(battleWithGrapplingPartDestroyed(state, grapple));
}
