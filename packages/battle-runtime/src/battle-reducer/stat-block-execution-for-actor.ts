import type { BattleCreatureState } from "../battle-state-execution.ts";
import {
  isBattleStatBlockProcedureExecutionRef,
  type BattleProcedureExecutionRef,
} from "../identity.ts";
import {
  statBlockProcedureBinding,
  type StatBlockExecutionState,
} from "../stat-block-execution-state.ts";
import type { CombatantConditionsBattle } from "./combatant-conditions.ts";
import { combatantActiveDruidWildShape } from "./druid-wild-shape-form-state.ts";

/** The stat block the actor acts with: its own, or its Wild Shape form's. */
export function statBlockExecutionForActor(
  state: CombatantConditionsBattle,
  actor: BattleCreatureState | undefined,
): StatBlockExecutionState | undefined {
  return actor?.origin.kind === "statBlock"
    ? actor.origin.execution
    : combatantActiveDruidWildShape(state, actor)?.admission.execution;
}

/** Whether the stat block the actor acts with now has the procedure. */
export function actorHasStatBlockProcedure(
  state: CombatantConditionsBattle,
  actor: BattleCreatureState | undefined,
  procedureRef: BattleProcedureExecutionRef,
): boolean {
  const execution = statBlockExecutionForActor(state, actor);
  return (
    execution !== undefined &&
    isBattleStatBlockProcedureExecutionRef(procedureRef) &&
    statBlockProcedureBinding(execution, procedureRef) !== undefined
  );
}
