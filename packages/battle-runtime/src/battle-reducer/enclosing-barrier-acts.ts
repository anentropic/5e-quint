// UNIT-PROFILE-COVERAGE: runtime-owner spell.invocation-enclosing-barrier
// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.ENCLOSING_BARRIER
//
// Which acts would have to pass a spell's barrier (ASSUMPTIONS.md A175). The
// target choices already leave out the creatures it keeps apart; this decides
// the acts whose subject names the creature, and checks what the fills reach.
import { Match } from "effect";
import type { BattleFill, BattleState } from "../battle-state-execution.ts";
import type {
  BattleRuntimeCommand,
  BattleSubject,
} from "../battle-subjects.ts";
import type { CombatantId } from "../identity.ts";
import { spawnedCompanionForOwner } from "../spawned-companion-state.ts";
import {
  fillCreatureIds,
  subjectOwnTurnActorId,
} from "./away-from-battlefield.ts";
import { barrierSeparates, combatantIsEnclosed } from "./enclosing-barrier.ts";

/**
 * What an act needs that a barrier can keep it from: to pass the barrier around
 * its actor or its target ("crossing"), to get from its doer to the creature it
 * names ("contact"), or nothing (null).
 */
type BarrierNeed = "crossing" | "contact" | null;

const RUNTIME_NEEDS = {
  startTurn: null,
  endTurn: null,
  endConcentration: null,
  endOngoingFeature: null,
  startSpellCasting: null,
  continueSpellCasting: null,
  move: null,
  standFromProne: null,
  dropProne: null,
  detachFromCreature: null,
  escapeGrappleWithMovement: null,
  // The table knows which objects are in the barrier with the creature.
  interactWithObject: null,
  pickUpHeldWeapon: null,
  pickUpWeaponToCarry: null,
  changeWeaponAfterAttack: null,
  consumeHeldPotion: null,
  activateHeldItemCharge: null,
  rollHeldItemDestruction: null,
  changeWeaponGrip: null,
  exchangeSpellSlotForFeatureUse: null,
  releaseReadiedSpell: null,
  releaseReadiedMovement: null,
  releaseReadiedAction: null,
  releaseReadiedAttack: "contact",
  reportReadyTrigger: null,
  reportEmanationAuraMembers: null,
  reportLightExposure: null,
  castTriggeredReactionSpell: null,
  releaseGrapple: null,
  opportunityAttack: "contact",
  retaliationAttack: "contact",
  // An area outside doesn't affect the creature the barrier protects from it.
  persistentAreaSaveConditionSave: "crossing",
  persistentAreaSaveConditionEscapeSave: "crossing",
  persistentAreaSaveCompositeSave: "crossing",
  persistentAreaSaveDamageSave: "crossing",
  persistentAreaSaveDamageExit: "crossing",
  directionalPersistentAreaSave: "crossing",
  movableZoneSave: "crossing",
  // An enclosed creature can't steer what its spell left outside.
  directionalPersistentAreaDirectionChange: "crossing",
  movableZoneReposition: "crossing",
  movableZoneRam: "crossing",
  designateDirectedMove: "crossing",
  endPersistentAreaSaveDamageForEnvironment: null,
  endPersistentAreaSaveConditionEscapeForDeparture: null,
  endPersistentAreaSaveConditionEscapeForAreaRemoval: null,
  endPersistentAreaTraitForEnvironment: null,
  endBurningForEnvironment: null,
  endAttachment: null,
  linkedDefenseResistanceDamageShareSeparation: null,
  releaseSpellCreatedHeldObject: null,
  protectionRelevantEffectSave: null,
  creatureTypeProtectionConditionAttempt: "contact",
  creatureTypeProtectionPossessionAttempt: "contact",
  fixedCostMovementReplacement: null,
  grantedAreaSaveDamageAction: null,
  replaceSelfTransformationMode: null,
  executeCompelledGrovel: null,
  executeCompelledDrop: null,
  executeCompelledApproach: null,
  executeCompelledFlee: null,
  executeDirectedMove: null,
  controlledVerticalSuspensionAltitudeControl: "contact",
  resolveFallDamageLanding: null,
  resolveGrantedFlightEnd: null,
  // The damage follows from a hit that reached the creature.
  resolveMeleeHitRetaliatoryDamage: null,
  creatureFalls: null,
} as const satisfies Record<BattleRuntimeCommand, BarrierNeed>;

/** Why a barrier keeps the subject's creature from this act, or null. */
export function enclosingBarrierSubjectIssue(
  state: BattleState,
  subject: BattleSubject,
): string | null {
  const otherId = subjectOtherCreatureId(state, subject);
  const isBlocked = Match.value(subjectNeed(subject)).pipe(
    Match.when(null, () => false),
    Match.when("crossing", () =>
      [subject.actorId, ...(otherId === null ? [] : [otherId])].some((id) =>
        combatantIsEnclosed(state, id),
      ),
    ),
    Match.when(
      "contact",
      () =>
        otherId !== null &&
        barrierSeparates(state, subjectDoerId(subject), otherId),
    ),
    Match.exhaustive,
  );
  return isBlocked ? "Nothing passes the barrier around a creature." : null;
}

function subjectNeed(subject: BattleSubject): BarrierNeed {
  return subject.tag === "runtimeCommand"
    ? RUNTIME_NEEDS[subject.command]
    : "contact";
}

/** The creature that acts: for a Reaction its taker, not the turn's creature. */
function subjectDoerId(subject: BattleSubject): CombatantId {
  if ("reactorId" in subject) return subject.reactorId;
  return "readiedSpellCasterId" in subject
    ? subject.readiedSpellCasterId
    : subject.actorId;
}

/** The creature that the subject itself names or acts through, if any. */
function subjectOtherCreatureId(
  state: BattleState,
  subject: BattleSubject,
): CombatantId | null {
  if ("targetId" in subject) return subject.targetId;
  if ("familiarId" in subject) return subject.familiarId;
  if ("sourceCombatantId" in subject && subject.sourceCombatantId !== undefined)
    return subject.sourceCombatantId;
  if (subject.tag !== "spawnedCompanionTouchSpellProxy") return null;
  const companion = spawnedCompanionForOwner(state, subject.actorId);
  return companion?.status === "present" ? companion.combatantId : null;
}

/** Why the fills reach a creature through a barrier, or null. */
export function enclosingBarrierFillIssue(input: {
  readonly state: BattleState;
  readonly subject: BattleSubject;
  readonly fills: readonly BattleFill[];
}): string | null {
  const { state, subject, fills } = input;
  const ownTurnActorId = subjectOwnTurnActorId(subject);
  // What affects other creatures as a turn starts or ends can come from an area
  // that its caster, enclosed since, left outside.
  const isReached = (id: CombatantId) =>
    ownTurnActorId === null
      ? !barrierSeparates(state, subjectDoerId(subject), id)
      : !combatantIsEnclosed(state, id);
  return fills
    .flatMap((fill) => fillCreatureIds(fill, ownTurnActorId))
    .every(isReached)
    ? null
    : "Nothing passes the barrier around a creature to target or affect another.";
}
