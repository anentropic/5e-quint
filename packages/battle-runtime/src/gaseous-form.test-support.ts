import type { MistCloudFormEffect } from "./active-effect/types.ts";
import { addMovablePersistentAreaShapeShiftSuppression } from "./battle-reducer/spells-active-effects.ts";
import type { BattleRuntimeSession } from "./battle-runtime-context.ts";
import { battleRuntimeSessionForTest } from "./battle-runtime-session.test-support.ts";
import {
  battleProcedureExecutionRefForTest,
  battleStateWithAllocatedEffectForTest,
  elapsedTimeTicks,
  movementFeet,
  requireResolved,
} from "./battle-runtime.test-support.ts";
import {
  resolveBattleSubject,
  type BattleActiveEffect,
  type BattleFill,
  type BattleState,
  type CombatantId,
} from "./index.ts";
import {
  moonbeamUnitId,
  spellCasterId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  requireCombatant,
  requireHole,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  knownWillingSpellTargetFill,
  knownWillingSpellTargetListFill,
  moonbeamAreaFill,
  spellAct,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import { combatantId } from "./unit-profile-admission.test-support.ts";

type FlySpeedEffect = Extract<
  BattleActiveEffect,
  { readonly kind: "specialSpeedGrant"; readonly speedKind: "fly" }
>;

export const gaseousFormUnitId = "gaseous_form";
export const gaseousAllyId = combatantId("unit-profile-gaseous-form-ally");

/** The effects one casting gives each target, in order. */
export const GASEOUS_FORM_EFFECTS = [
  "mistCloudForm",
  "specialSpeedGrant",
  "damageResistance",
  "damageResistance",
  "damageResistance",
  "conditionImmunity",
  "savingThrowRollMode",
  "savingThrowRollMode",
  "savingThrowRollMode",
];

export function gaseousBattle(
  input: Partial<Parameters<typeof spellBattle>[0]> = {},
): BattleRuntimeSession {
  return spellBattle({
    spellSlots: [
      { spellLevel: 1, count: 1 },
      { spellLevel: 3, count: 3 },
      { spellLevel: 4, count: 1 },
      { spellLevel: 5, count: 1 },
    ],
    extraTargetIds: [gaseousAllyId],
    ...input,
    preparedSpells: [
      spellRecord(gaseousFormUnitId),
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
    currentTurnResources: gaseousBattle().state.currentTurnResources,
  });
}

/** The cast's first request and the fill that names its willing targets. */
export function gaseousFormCast(
  session: BattleRuntimeSession,
  targetIds: readonly [CombatantId, ...CombatantId[]],
  slotLevel = 3,
) {
  const { subject, initialHoles } = spellAct({
    session,
    spellId: gaseousFormUnitId,
    slotLevel,
  });
  const fill: BattleFill =
    slotLevel === 3
      ? knownWillingSpellTargetFill(
          requireHole(initialHoles, "targetChoice"),
          gaseousFormUnitId,
          spellCasterId,
          targetIds[0],
        )
      : knownWillingSpellTargetListFill(
          requireHole(initialHoles, "spellTargetList"),
          spellCasterId,
          gaseousFormUnitId,
          targetIds,
        );
  return {
    initialHoles,
    result: resolveBattleSubject({
      state: session.state,
      subject,
      fills: [fill],
    }),
  };
}

export function castGaseousForm(
  session: BattleRuntimeSession,
  targetIds: readonly [CombatantId, ...CombatantId[]] = [spellTargetId],
  slotLevel = 3,
): BattleRuntimeSession {
  const { result } = gaseousFormCast(session, targetIds, slotLevel);
  return sessionWithState(session, requireResolved(result).state);
}

/** Turns a creature to mist in a battle where nobody can cast the spell. */
export function withMistCloudForm(
  state: BattleState,
  creatureId: CombatantId,
): BattleState {
  const source = {
    sourceProcedureRef: battleProcedureExecutionRefForTest("mist-cloud-form"),
    sourceCombatantId: creatureId,
    expiresAt: {
      kind: "concentration" as const,
      combatantId: creatureId,
      durationTicks: elapsedTimeTicks(600),
    },
  };
  const form: Omit<MistCloudFormEffect, "effectRef"> = {
    ...source,
    kind: "mistCloudForm",
    dismissal: "magicAction",
  };
  const flySpeed: Omit<FlySpeedEffect, "effectRef"> = {
    ...source,
    kind: "specialSpeedGrant",
    speedKind: "fly",
    speed: { kind: "fixed", speedFeet: movementFeet(10) },
    hover: true,
  };
  return battleStateWithAllocatedEffectForTest({
    state: battleStateWithAllocatedEffectForTest({
      state,
      ownerId: creatureId,
      effect: form,
    }),
    ownerId: creatureId,
    effect: flySpeed,
  });
}

/** The battle once this creature's Moonbeam keeps another from shape-shifting. */
export function moonbeamOn(
  session: BattleRuntimeSession,
  casterId: CombatantId,
  targetId: CombatantId,
): BattleState {
  const { subject, initialHoles } = spellAct({
    session,
    spellId: moonbeamUnitId,
    slotLevel: 2,
  });
  const { state } = requireResolved(
    resolveBattleSubject({
      state: session.state,
      subject,
      fills: [moonbeamAreaFill(requireHole(initialHoles, "spellAreaChoice"))],
    }),
  );
  const beam = requireCombatant(state, casterId).activeEffects.find(
    (effect) =>
      effect.kind === "persistentAreaSaveDamage" &&
      effect.lifecycle === "directedReposition",
  );
  if (
    beam?.kind !== "persistentAreaSaveDamage" ||
    beam.lifecycle !== "directedReposition"
  )
    throw new Error("Expected Moonbeam's area.");
  return addMovablePersistentAreaShapeShiftSuppression(state, targetId, beam);
}
