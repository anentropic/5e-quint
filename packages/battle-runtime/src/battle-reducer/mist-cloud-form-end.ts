// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.MIST_CLOUD_FORM
// UNIT-PROFILE-COVERAGE: runtime-owner spell.invocation-mist-cloud-form
//
// The ways a misty form ends on one creature while the spell may go on for its
// other targets: its own Magic action, a drop to 0 Hit Points, and an effect
// that returns a shape-shifter to its true form (ASSUMPTIONS A174).
// RAW: .references/srd-5.2.1/spells.md, "Gaseous Form" ("The spell ends on the
// target if it drops to 0 Hit Points or if it takes a Magic action to end the
// spell on itself.").
import { battleCreatureWithSpellActiveEffects } from "../active-effect/lifecycle.ts";
import { mistCloudFormEffect } from "../active-effect/mist-cloud-form.ts";
import type { MistCloudFormEffect } from "../active-effect/types.ts";
import type {
  BattleActiveEffect,
  BattleState,
} from "../battle-state-execution.ts";
import type { CombatantId } from "../identity.ts";
import {
  type battleStateWithFlySpeedGrantEndFallCleanupFrames,
  battleStateWithGrantedFlightEndFallCleanupBelowOpenFrames,
  grantedFlightEndFallCleanupFramesForExpiredEffects,
} from "./granted-flight-end-fall-cleanup.ts";
import { combatantsAfterConcentrationSpellEffectsEndedIfNoEffects } from "./spell-condition-effects-helpers.ts";

/**
 * The battle with every misty form the creature has ended. A fall it leads to
 * waits for whatever is still being resolved.
 */
export function battleWithoutMistCloudForms(
  state: BattleState,
  creatureId: CombatantId,
): BattleState {
  const creature = state.combatants.get(creatureId);
  const form =
    creature === undefined ? undefined : mistCloudFormEffect(creature);
  return form === undefined
    ? state
    : battleWithoutMistCloudForms(
        battleWithoutMistCloudForm(
          state,
          creatureId,
          form,
          battleStateWithGrantedFlightEndFallCleanupBelowOpenFrames,
        ),
        creatureId,
      );
}

/** Ends one casting on the creature, and the casting if it was its last target. */
export function battleWithoutMistCloudForm(
  state: BattleState,
  creatureId: CombatantId,
  form: MistCloudFormEffect,
  withFallCleanupFrames: typeof battleStateWithFlySpeedGrantEndFallCleanupFrames,
): BattleState {
  const creature = state.combatants.get(creatureId);
  if (creature === undefined) return state;
  const ending = creature.activeEffects.filter((effect) =>
    effectIsOfCasting(effect, form),
  );
  const remaining = creature.activeEffects.filter(
    (effect) => !ending.includes(effect),
  );
  return withFallCleanupFrames(
    {
      ...state,
      combatants: combatantsAfterConcentrationSpellEffectsEndedIfNoEffects(
        new Map(state.combatants).set(
          creatureId,
          battleCreatureWithSpellActiveEffects(creature, remaining),
        ),
        form,
      ),
    },
    grantedFlightEndFallCleanupFramesForExpiredEffects(
      creatureId,
      ending,
      remaining,
    ),
  );
}

function effectIsOfCasting(
  effect: BattleActiveEffect,
  form: MistCloudFormEffect,
): boolean {
  return (
    "sourceProcedureRef" in effect &&
    effect.sourceProcedureRef === form.sourceProcedureRef &&
    effect.sourceCombatantId === form.sourceCombatantId
  );
}
