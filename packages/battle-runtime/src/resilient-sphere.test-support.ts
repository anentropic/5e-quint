import type { EnclosingBarrierActiveEffect } from "./active-effect/types.ts";
import type { BattleRuntimeSession } from "./battle-runtime-context.ts";
import { battleRuntimeSessionForTest } from "./battle-runtime-session.test-support.ts";
import {
  battleProcedureExecutionRefForTest,
  battleStateWithAllocatedEffectForTest,
  elapsedTimeTicks,
  requireResolved,
} from "./battle-runtime.test-support.ts";
import {
  resolveBattleSubject,
  type BattleState,
  type CombatantId,
} from "./index.ts";
import { BattleSpellEffectLevel } from "./procedure-execution/spell-effect-level.ts";
import {
  spellCasterId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  requireHole,
  requireResultHole,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  knownWillingSpellTargetFill,
  savingThrowOutcomeFill,
  spellAct,
  spellTargetFill,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import { combatantId } from "./unit-profile-admission.test-support.ts";

export const resilientSphereUnitId = "resilient_sphere";
export const sphereAllyId = combatantId("unit-profile-resilient-sphere-ally");

export function sphereBattle(
  input: Partial<Parameters<typeof spellBattle>[0]> = {},
): BattleRuntimeSession {
  return spellBattle({
    spellSlots: [
      { spellLevel: 2, count: 2 },
      { spellLevel: 3, count: 2 },
      { spellLevel: 4, count: 2 },
    ],
    extraTargetIds: [sphereAllyId],
    ...input,
    preparedSpells: [
      spellRecord(resilientSphereUnitId),
      ...(input.preparedSpells ?? []),
    ],
  });
}

export function sessionWithState(
  session: BattleRuntimeSession,
  state: BattleState,
): BattleRuntimeSession {
  return battleRuntimeSessionForTest({ ...session, state });
}

/** The same battle on the actor's next turn, with the Slots spent so far. */
export function withFreshTurn(
  session: BattleRuntimeSession,
): BattleRuntimeSession {
  return sessionWithState(session, {
    ...session.state,
    currentTurnResources: sphereBattle().state.currentTurnResources,
  });
}

/** The cast at a creature that is willing, or that makes this save. */
export function resilientSphereCast(
  session: BattleRuntimeSession,
  targetId: CombatantId,
  save: "willing" | "succeeded" | "failed",
  casterId: CombatantId = spellCasterId,
) {
  const { subject, initialHoles } = spellAct({
    session,
    spellId: resilientSphereUnitId,
    slotLevel: 4,
  });
  const hole = requireHole(initialHoles, "targetChoice");
  const resolve = (
    fills: Parameters<typeof resolveBattleSubject>[0]["fills"],
  ) => resolveBattleSubject({ state: session.state, subject, fills });
  if (save === "willing")
    return resolve([
      knownWillingSpellTargetFill(
        hole,
        resilientSphereUnitId,
        casterId,
        targetId,
      ),
    ]);
  const target = spellTargetFill(
    hole,
    resilientSphereUnitId,
    casterId,
    targetId,
  );
  return resolve([
    target,
    savingThrowOutcomeFill(
      requireResultHole(resolve([target]), "savingThrowOutcome"),
      [{ targetId, succeeded: save === "succeeded", withoutRoll: true }],
    ),
  ]);
}

/** The battle once the caster has enclosed the creature. */
export function castResilientSphere(
  session: BattleRuntimeSession,
  targetId: CombatantId = spellTargetId,
): BattleRuntimeSession {
  return sessionWithState(
    session,
    requireResolved(resilientSphereCast(session, targetId, "failed")).state,
  );
}

/** Encloses a creature in a battle where nobody can cast the spell. */
export function withEnclosingBarrier(
  state: BattleState,
  creatureId: CombatantId,
): BattleState {
  const barrier: Omit<EnclosingBarrierActiveEffect, "effectRef"> = {
    kind: "enclosingBarrier",
    sourceProcedureRef: battleProcedureExecutionRefForTest("enclosing-barrier"),
    sourceCombatantId: creatureId,
    sourceSpellLevel: BattleSpellEffectLevel.make(4),
    expiresAt: {
      kind: "concentration",
      combatantId: creatureId,
      durationTicks: elapsedTimeTicks(10),
    },
  };
  return battleStateWithAllocatedEffectForTest({
    state,
    ownerId: creatureId,
    effect: barrier,
  });
}
