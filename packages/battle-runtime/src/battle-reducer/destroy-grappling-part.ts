// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.DESTRUCTIBLE_GRAPPLING_PART
// The table's reports that a body part a monster grapples with has been
// destroyed: one that holds a creature, or one that holds nobody.
// The part is an object to the attacks made on it, so the table tracks its Hit
// Points (ASSUMPTIONS A162).
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Roper, "Tentacle": "The tentacle
// can be damaged, freeing a creature it has Grappled when destroyed (AC 20, HP
// 10, Immunity to Poison and Psychic damage). Damaging the tentacle deals no
// damage to the roper, and a destroyed tentacle regrows at the start of the
// roper's next turn."
import type {
  BattleRuntimeCommand,
  BattleSubject,
} from "../battle-subjects.ts";
import type {
  BattleResolutionInput,
  BattleResolutionResult,
  BattleState,
} from "../battle-state-execution.ts";
import { invalidResult, resolvedResult } from "./result-helpers.ts";
import {
  battleWithGrapplingPartDestroyed,
  battleWithHoldingPartDestroyed,
  freeDestructibleGrapplingParts,
  grapplesWithDestructiblePart,
} from "./stat-block-grapple.ts";

type DestroyedPartInput<Kind extends BattleRuntimeCommand> = Omit<
  BattleResolutionInput,
  "subject"
> & {
  readonly subject: Extract<
    BattleSubject,
    { readonly tag: "runtimeCommand"; readonly command: Kind }
  >;
};

export function resolveDestroyGrapplingPart({
  state,
  subject,
  fills,
}: DestroyedPartInput<"destroyGrapplingPart">): BattleResolutionResult {
  if (fills.length > 0) return fillsRefused(state);
  const grapple = grapplesWithDestructiblePart(state).find(
    ({ targetId }) => targetId === subject.targetId,
  );
  return grapple === undefined
    ? invalidResult(
        state,
        "staleSubject",
        "No body part that can be destroyed is grappling the creature.",
      )
    : resolvedResult(battleWithHoldingPartDestroyed(state, grapple));
}

export function resolveDestroyFreeGrapplingPart({
  state,
  subject,
  fills,
}: DestroyedPartInput<"destroyFreeGrapplingPart">): BattleResolutionResult {
  if (fills.length > 0) return fillsRefused(state);
  const part = freeDestructibleGrapplingParts(state).find(
    ({ grapplerId }) => grapplerId === subject.grapplerId,
  );
  return part === undefined
    ? invalidResult(
        state,
        "staleSubject",
        "The creature has no free body part that can be destroyed.",
      )
    : resolvedResult(battleWithGrapplingPartDestroyed(state, part));
}

function fillsRefused(state: BattleState): BattleResolutionResult {
  return invalidResult(
    state,
    "invalidFill",
    "Reporting a grappling body part destroyed accepts no fills.",
  );
}
