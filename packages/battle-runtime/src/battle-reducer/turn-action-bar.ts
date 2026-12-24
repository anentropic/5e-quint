// UNIT-PROFILE-COVERAGE: runtime-owner spell.invocation-turn-start-poison-area
// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.TURN_START_POISON_AREA
//
// What an effect keeps the creature whose turn it is from doing.
// RAW: .references/srd-5.2.1/spells.md, "Stinking Cloud": "While Poisoned in
// this way, the creature can't take an action or a Bonus Action."; classes.md,
// Paladin, "Abjure Foes": "While Frightened in this way, a target can do only
// one of the following on its turns: move, take an action, or take a Bonus
// Action."
// The limit follows the condition: it lifts as soon as the condition ends or
// the creature becomes immune to it, and is back if the immunity ends first
// (ASSUMPTIONS A166).
// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.SHORT_LIVED_EFFECT_ON_HIT
// monsters-A-Z.md, Ice Devil, "Ice Spear": "the target can't take a Bonus Action
// or Reaction, its Speed decreases by 10 feet, and it can move or take one
// action on its turn, not both." No condition carries that limit.
import { hasCondition } from "@dnd/shared-algebras/conditions-algebra";
import {
  canSpendMovement,
  disableMovementActionBonusActionExclusion,
  enableMovementActionBonusActionExclusion,
  withActionAndBonusActionBarred,
  withBonusActionsBarred,
} from "@dnd/shared-algebras/action-economy-algebra";
import type {
  BattleCreatureState,
  BattleState,
  BattleTurnResources,
} from "../battle-state-execution.ts";
import { currentActorId } from "./creature-state-leaves.ts";
import { combatantConditions } from "./combatant-conditions.ts";
import { hasRolledTurnBehaviorEffect } from "./rolled-turn-behavior.ts";

function turnRestrictionInEffect(
  state: BattleState,
  creature: BattleCreatureState,
  restriction: "noActionOrBonusAction" | "moveActionOrBonusAction",
): boolean {
  const conditions = combatantConditions(state, creature);
  return creature.activeEffects.some(
    (effect) =>
      effect.kind === "condition" &&
      effect.turnRestriction?.kind === restriction &&
      effect.conditions.some((condition) =>
        hasCondition(conditions, condition),
      ),
  );
}

function isLimitedToMoveOrAction(
  creature: BattleCreatureState | undefined,
): boolean {
  return (
    creature?.activeEffects.some(
      ({ kind }) => kind === "limitedToMoveOrAction",
    ) ?? false
  );
}

/**
 * What the actor has already done this turn counts as its one of the three, or
 * of a move and an action.
 */
export function moveActionOrBonusActionTurnResources(
  state: BattleState,
  resources: BattleTurnResources,
  actor: BattleCreatureState | undefined,
): BattleTurnResources {
  if (actor === undefined) {
    return disableMovementActionBonusActionExclusion(resources);
  }
  const oneOfThree = turnRestrictionInEffect(
    state,
    actor,
    "moveActionOrBonusAction",
  );
  return oneOfThree || isLimitedToMoveOrAction(actor)
    ? enableMovementActionBonusActionExclusion(resources, {
        movementSpent: Number(actor.movementSpentFeet) > 0,
        bonusActionCounts: oneOfThree,
      })
    : disableMovementActionBonusActionExclusion(resources);
}

/**
 * A creature that rolls for its behavior can't take Bonus Actions, and neither
 * can one limited to its move or one action.
 */
export function bonusActionBarTurnResources(
  resources: BattleTurnResources,
  actor: BattleCreatureState | undefined,
): BattleTurnResources {
  return withBonusActionsBarred(
    resources,
    hasRolledTurnBehaviorEffect(actor) || isLimitedToMoveOrAction(actor),
  );
}

/** Whether what limits the creature whose turn it is leaves it its move. */
export function currentActorCanSpendMovement(state: BattleState): boolean {
  return canSpendMovement(
    battleStateWithReconciledActionBar(state).currentTurnResources,
  );
}

export function battleStateWithReconciledActionBar(
  state: BattleState,
): BattleState {
  const actor = state.combatants.get(currentActorId(state));
  const currentTurnResources = moveActionOrBonusActionTurnResources(
    state,
    withActionAndBonusActionBarred(
      bonusActionBarTurnResources(state.currentTurnResources, actor),
      actor !== undefined &&
        turnRestrictionInEffect(state, actor, "noActionOrBonusAction"),
    ),
    actor,
  );
  return currentTurnResources === state.currentTurnResources
    ? state
    : { ...state, currentTurnResources };
}
