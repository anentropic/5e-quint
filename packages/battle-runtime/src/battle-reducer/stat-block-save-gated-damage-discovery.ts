// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.SAVE_PROCEDURE
// RAW-COVERAGE: runtime-owner RAW-STAT-BLOCK-SAVE-PROCEDURE-001
// UNIT-PROFILE-COVERAGE: runtime-owner stat-block.save-procedure
// The action a Stat Block gives of dealing damage in an area that a saving
// throw halves (a dragon's breath): when it can be taken, and what it asks. The
// table says which creatures are in the area, as for a spell's area.
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Adult Red Dragon, Fire Breath
// (Recharge 5-6): "Dexterity Saving Throw: DC 21, each creature in a 60-foot
// Cone. Failure: 59 (17d6) Fire damage. Success: Half damage."
import { canSpendUnlistedAction } from "@dnd/shared-algebras/action-economy-algebra";
import {
  holeId,
  holeInstanceKey,
} from "@dnd/shared-algebras/runtime-hole-algebra";
import { Match } from "effect";
import type {
  BattleActDiscoveryCandidate,
  BattleState,
  BattleStatBlockSaveGatedDamageRollHole,
  BattleStatBlockSaveGatedDamageSavingThrowOutcomeHole,
  StatBlockBattleCreatureState,
} from "../battle-state-execution.ts";
import type { BattleSubject } from "../battle-subjects.ts";
import type { CombatantId } from "../identity.ts";
import {
  statBlockProcedureResourcesAvailable,
  statBlockSaveGatedDamageBindings,
  type StatBlockProcedureBindingFor,
  type StatBlockSaveGatedDamageArea,
  type StatBlockSaveGatedDamageProcedure,
} from "../stat-block-execution-state.ts";
import { combatantIdsOnBattlefield } from "./away-from-battlefield.ts";
import { combatantCanTakeActions } from "./creature-state-execution.ts";
import { isStatBlockBattleCreatureState } from "./creature-state-leaves.ts";
import { damageTakenReactionRequestsField } from "./damage-taken-reaction-requests.ts";
import {
  AGAINST_NONMAGICAL_EFFECT,
  savingThrowTargetModifiers,
} from "./saving-throw-modifier-collector.ts";

export type StatBlockSaveGatedDamageSubject = Extract<
  BattleSubject,
  { readonly tag: "action"; readonly action: "statBlockAreaSaveDamage" }
>;

/** One use of the action: the creature that takes it, and the action. */
export type StatBlockSaveGatedDamageUse = {
  readonly actor: StatBlockBattleCreatureState;
  readonly binding: StatBlockProcedureBindingFor<StatBlockSaveGatedDamageProcedure>;
};

/** The saving-throw damage actions the creature can take now. */
export function statBlockSaveGatedDamageUses(
  state: BattleState,
  actorId: CombatantId,
): readonly StatBlockSaveGatedDamageUse[] {
  const actor = state.combatants.get(actorId);
  if (
    !isStatBlockBattleCreatureState(actor) ||
    !combatantCanTakeActions(state, actor) ||
    !canSpendUnlistedAction(state.currentTurnResources)
  ) {
    return [];
  }
  const { execution } = actor.origin;
  return statBlockSaveGatedDamageBindings(execution)
    .filter(({ procedureRef }) =>
      statBlockProcedureResourcesAvailable(execution, procedureRef),
    )
    .map((binding) => ({ actor, binding }));
}

export function statBlockSaveGatedDamageActs(
  state: BattleState,
  actorId: CombatantId,
): readonly BattleActDiscoveryCandidate[] {
  return statBlockSaveGatedDamageUses(state, actorId).map((use) => ({
    subject: {
      tag: "action" as const,
      actorId,
      action: "statBlockAreaSaveDamage" as const,
      procedureRef: use.binding.procedureRef,
    },
    initialHoles: [statBlockSaveGatedDamageSavingThrowHole(state, use)],
  }));
}

function saveGatedDamageHoleKey(
  part: "saving-throw" | "damage-roll",
  { actor, binding }: StatBlockSaveGatedDamageUse,
): string {
  return `battle:stat-block-save-gated-damage:${part}:${JSON.stringify([
    actor.combatantId,
    binding.procedureRef,
  ])}`;
}

/** The area as the rules name it: "60-foot Cone", "90-foot-long, 5-foot-wide Line". */
function areaName(area: StatBlockSaveGatedDamageArea): string {
  return Match.value(area).pipe(
    Match.when({ kind: "cone" }, ({ lengthFeet }) => `${lengthFeet}-foot Cone`),
    Match.when(
      { kind: "line" },
      ({ lengthFeet, widthFeet }) =>
        `${lengthFeet}-foot-long, ${widthFeet}-foot-wide Line`,
    ),
    Match.exhaustive,
  );
}

/** Which creatures are in the area, and whether each one's save succeeds. */
export function statBlockSaveGatedDamageSavingThrowHole(
  state: BattleState,
  use: StatBlockSaveGatedDamageUse,
): BattleStatBlockSaveGatedDamageSavingThrowOutcomeHole {
  const { actor, binding } = use;
  const { ability, dc, area } = binding.procedure;
  const actorId = actor.combatantId;
  const key = saveGatedDamageHoleKey("saving-throw", use);
  const targetIds = combatantIdsOnBattlefield(state);
  return {
    kind: "savingThrowOutcome",
    holeId: holeId(key),
    holeInstanceKey: holeInstanceKey(key),
    label: `Saving throws of the creatures in a ${areaName(area)}`,
    statBlockSaveGatedDamage: {
      sourceProcedureRef: binding.procedureRef,
      sourceCombatantId: actorId,
      area,
    },
    areaInput: { kind: "areaMembership", originAnchorId: actorId },
    ability,
    dc: { kind: "fixed", dc },
    targetIds,
    ...savingThrowTargetModifiers(
      state,
      { ability, against: AGAINST_NONMAGICAL_EFFECT },
      targetIds,
    ),
    ...damageTakenReactionRequestsField(state, {
      damageSourceId: actorId,
      damagedIds: targetIds,
      distanceIsAsked: false,
    }),
  };
}

/** The one damage roll for every creature in the area. */
export function statBlockSaveGatedDamageRollHole(
  use: StatBlockSaveGatedDamageUse,
): BattleStatBlockSaveGatedDamageRollHole {
  const { actor, binding } = use;
  const { dice, dieSize, damageType } = binding.procedure.damage;
  const key = saveGatedDamageHoleKey("damage-roll", use);
  return {
    kind: "rolledDice",
    holeId: holeId(key),
    holeInstanceKey: holeInstanceKey(key),
    label: `Damage of the area (${dice}d${dieSize})`,
    statBlockSaveGatedDamage: {
      sourceCombatantId: actor.combatantId,
      sourceProcedureRef: binding.procedureRef,
      damageType,
      expr: { dice, dieSize },
    },
  };
}
