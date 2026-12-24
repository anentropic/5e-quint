// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.CURSE_ON_HIT
// The curses a stat block attack's hit puts on its target. They aren't active
// effects: nothing in the battle ends one, so it would keep a character from
// ever leaving the battle (ASSUMPTIONS A178).
import { Equal } from "effect";
import type { StatBlockAttackCurse } from "../battle-action-options.ts";
import type {
  BattleCreatureState,
  BattleState,
} from "../battle-state-execution.ts";
import type { CombatantId } from "../identity.ts";
import { battleWithCreature } from "./battle-with-creature.ts";

/** The battle once the target is cursed. The same curse again adds nothing. */
export function battleWithStatBlockAttackCurse(
  state: BattleState,
  targetId: CombatantId,
  curse: StatBlockAttackCurse,
): BattleState {
  const target = state.combatants.get(targetId);
  return target === undefined ||
    target.curses?.some((earlier) => Equal.equals(earlier, curse)) === true
    ? state
    : battleWithCreature(state, {
        ...target,
        curses: [curse, ...(target.curses ?? [])],
      });
}

/** Every curse says "the target can't regain Hit Points". */
export function curseKeepsCreatureFromRegainingHitPoints(
  creature: BattleCreatureState,
): boolean {
  return creature.curses !== undefined;
}
