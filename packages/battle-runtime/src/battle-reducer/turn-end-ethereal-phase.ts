// UNIT-PROFILE-COVERAGE: runtime-owner spell.invocation-turn-end-ethereal-phase
// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.TURN_END_ETHEREAL_PHASE
//
// The roll a spell makes at the end of each of its caster's turns, and the
// caster's time on the Ethereal Plane until its next turn (ASSUMPTIONS.md
// A173). What being off the battlefield means is ./away-from-battlefield.ts.
// RAW: .references/srd-5.2.1/spells.md, "Blink" ("Roll 1d6 at the end of each
// of your turns for the duration. On a roll of 4–6, you vanish from your
// current plane of existence and appear in the Ethereal Plane ... You return
// to the other plane at the start of your next turn").
import { rolledDiceTotal } from "@dnd/shared-algebras/runtime-dice-algebra";
import {
  holeId,
  holeInstanceKey,
} from "@dnd/shared-algebras/runtime-hole-algebra";
import type { BattleActiveEffect } from "../active-effect/types.ts";
import {
  validateRolledDiceFillForDiceExpr,
  type BattleCreatureState,
  type BattleFill,
  type BattleRolledDiceFill,
  type BattleState,
  type BattleTurnEndEtherealPhaseRollHole,
} from "../battle-state-execution.ts";
import { zeroHpLifecycleIsTerminal } from "../zero-hp-lifecycle.ts";
import { replaceTargetSpellActiveEffect } from "./active-effect-replacement.ts";
import type { ParticipantTurn } from "./turn-order-advance.ts";

type TurnEndEtherealPhaseEffect = Extract<
  BattleActiveEffect,
  { readonly kind: "turnEndEtherealPhase" }
>;

/** What the roll at the end of a turn comes to. */
export type TurnEndEtherealPhaseResolution =
  | { readonly tag: "notDue" }
  | {
      readonly tag: "needsRoll";
      readonly hole: BattleTurnEndEtherealPhaseRollHole;
    }
  | { readonly tag: "invalid"; readonly message: string }
  | {
      readonly tag: "rolled";
      readonly hole: BattleTurnEndEtherealPhaseRollHole;
      readonly state: BattleState;
    };

function dueTurnEndEtherealPhase(
  creature: BattleCreatureState | undefined,
): TurnEndEtherealPhaseEffect | undefined {
  return creature === undefined || zeroHpLifecycleIsTerminal(creature)
    ? undefined
    : creature.activeEffects.find(
        (effect) => effect.kind === "turnEndEtherealPhase",
      );
}

function turnEndEtherealPhaseRollHole(
  { actorId, round }: ParticipantTurn,
  effect: TurnEndEtherealPhaseEffect,
): BattleTurnEndEtherealPhaseRollHole {
  const { phaseRoll, effectRef, sourceProcedureRef, sourceCombatantId } =
    effect;
  const key = `battle:turn-end-ethereal-phase:${actorId}:${Number(round)}:${effectRef}`;
  return {
    kind: "rolledDice",
    holeId: holeId(key),
    holeInstanceKey: holeInstanceKey(key),
    label: `Vanish to the Ethereal Plane on ${phaseRoll.phasesOnAtLeast} or higher (${phaseRoll.expr.dice}d${phaseRoll.expr.dieSize})`,
    turnEndEtherealPhase: {
      targetId: actorId,
      effectRef,
      sourceProcedureRef,
      sourceCombatantId,
      roll: phaseRoll,
    },
  };
}

/**
 * The roll at the end of this turn, once everything else that ends with the
 * turn has settled. A creature that died by then has no roll to make.
 */
export function resolveTurnEndEtherealPhase(
  state: BattleState,
  turn: ParticipantTurn,
  fills: readonly BattleFill[],
): TurnEndEtherealPhaseResolution {
  const effect = dueTurnEndEtherealPhase(state.combatants.get(turn.actorId));
  if (effect === undefined) return { tag: "notDue" };
  const hole = turnEndEtherealPhaseRollHole(turn, effect);
  const [roll, ...extraRolls] = fills.filter(
    (fill): fill is BattleRolledDiceFill =>
      fill.kind === "rolledDice" && fill.holeId === hole.holeId,
  );
  if (roll === undefined) return { tag: "needsRoll", hole };
  const issue =
    extraRolls.length > 0
      ? "The roll at the end of the turn is made once."
      : validateRolledDiceFillForDiceExpr(roll, effect.phaseRoll.expr);
  if (issue !== null) return { tag: "invalid", message: issue };
  return {
    tag: "rolled",
    hole,
    state:
      rolledDiceTotal(roll.value) >= effect.phaseRoll.phasesOnAtLeast
        ? stateWithCreatureOnEtherealPlane(state, turn, effect)
        : state,
  };
}

function stateWithCreatureOnEtherealPlane(
  state: BattleState,
  { actorId }: ParticipantTurn,
  { sourceProcedureRef, sourceCombatantId }: TurnEndEtherealPhaseEffect,
): BattleState {
  return replaceTargetSpellActiveEffect(state, actorId, () => false, {
    kind: "etherealPhase",
    sourceProcedureRef,
    sourceCombatantId,
    expiresAt: { kind: "startOfTurn", combatantId: actorId },
  });
}
