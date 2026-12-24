// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.GRAPPLE_ON_HIT
// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.SMOTHERING_GRAPPLE
// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.DESTRUCTIBLE_GRAPPLING_PART
// A grapple that a stat block attack's hit starts, and what it keeps its
// grappler from targeting while it holds.
// RAW: .references/srd-5.2.1/rules-glossary.md, "Grappling": "Some stat blocks
// and game effects allow a creature to grapple using a tentacle, a maw, or
// another body part. Whatever part a grappler uses, it can grapple only one
// creature at a time with that part, and the grappler can't use that part to
// target another creature unless it ends the grapple."
import { Equal } from "effect";

import type {
  StatBlockAttackActionOption,
  StatBlockAttackGrappleRider,
  SupportedAttackActionOption,
} from "../battle-action-options.ts";
import type {
  BattleCreatureState,
  BattleGrappleHoldRejection,
  BattleGrappleLink,
  BattleState,
  BattleStatBlockAttackGrappleLink,
} from "../battle-state-execution.ts";
import { allocateBattleEffectOccurrenceForCreature } from "../effect-execution-ref.ts";
import type { CombatantId } from "../identity.ts";
import { optionalProperty } from "../optional-property.ts";
import {
  statBlockAttackActionOptions,
  statBlockProcedureBinding,
} from "../stat-block-execution-state.ts";
import { creatureSizeIsAtMost } from "../statblock-attack-hit-condition-support.ts";
import { zeroHpLifecycleIsTerminal } from "../zero-hp-lifecycle.ts";
import { combatantsOnBattlefield } from "./away-from-battlefield.ts";
import { battleWithCreature } from "./battle-with-creature.ts";
import { grappledBy } from "./creature-state-leaves.ts";
import { combatantEffectiveSize } from "./druid-wild-shape.ts";
import { battleWithSmotheredCreature } from "./monster-holds.ts";
import { conditionApplicationPreventedByConditionImmunity } from "./spell-condition-effects-helpers.ts";
import { statBlockExecutionForActor } from "./stat-block-execution-for-actor.ts";

/**
 * Why no grapple can take hold of the target, however it begins, or null: the
 * target is in one already (ASSUMPTIONS A128), or can't have the Grappled
 * condition. How the grapple begins sets its other limits, such as size.
 */
export function grappleTargetRejection(
  state: BattleState,
  target: BattleCreatureState,
): Extract<
  BattleGrappleHoldRejection,
  "targetAlreadyGrappled" | "targetImmune"
> | null {
  if (grappledBy(state, target.combatantId) !== undefined) {
    return "targetAlreadyGrappled";
  }
  return conditionApplicationPreventedByConditionImmunity(
    state,
    target,
    "grappled",
  )
    ? "targetImmune"
    : null;
}

/** Whether a hit's grapple takes hold of the target, one it isn't too large for. */
export function attackGrappleTakesHold(
  state: BattleState,
  target: BattleCreatureState,
  { targetSizePredicate }: StatBlockAttackGrappleRider,
): boolean {
  return (
    (targetSizePredicate === undefined ||
      creatureSizeIsAtMost(
        combatantEffectiveSize(state, target),
        targetSizePredicate.maxCreatureSize,
      )) &&
    grappleTargetRejection(state, target) === null
  );
}

/**
 * The battle once a hit's grapple takes hold. One that smothers its target
 * does only if the attacker chose it instead of the hit's damage.
 */
export function battleWithStatBlockAttackGrapple(input: {
  readonly state: BattleState;
  readonly attackerId: CombatantId;
  readonly target: BattleCreatureState;
  readonly attack: StatBlockAttackActionOption;
}): BattleState {
  const { state, attackerId, target, attack } = input;
  const rider = attack.attack.onHit.grappleRider;
  if (
    rider === undefined ||
    (rider.smothering !== undefined &&
      attack.smothersInsteadOfDamage !== true) ||
    !attackGrappleTakesHold(state, target, rider)
  ) {
    return state;
  }
  const link = statBlockAttackGrappleLink(
    {
      grapplerId: attackerId,
      targetId: target.combatantId,
      attackProcedureRef: attack.procedureRef,
    },
    rider,
  );
  const grappled = { ...state, grapples: [...state.grapples, link] };
  return rider.smothering === undefined
    ? grappled
    : battleWithSmotheredCreature({
        ...input,
        state: grappled,
        smothering: rider.smothering,
      });
}

/** The grapple an attack holds a creature in, as its hit's rider prints it. */
function statBlockAttackGrappleLink(
  {
    grapplerId,
    targetId,
    attackProcedureRef,
  }: Pick<
    BattleStatBlockAttackGrappleLink,
    "grapplerId" | "targetId" | "attackProcedureRef"
  >,
  rider: StatBlockAttackGrappleRider,
): BattleStatBlockAttackGrappleLink {
  return {
    grapplerId,
    targetId,
    escapeDc: rider.escapeDc,
    reachFeet: rider.reachFeet,
    attackProcedureRef,
    ...optionalProperty("conditionWhileGrappled", rider.conditionWhileGrappled),
    ...optionalProperty("barredProcedureOrdinal", rider.barredProcedureOrdinal),
    ...optionalProperty("escapeCheckRollMode", rider.escapeCheckRollMode),
    ...optionalProperty("preventsTeleportation", rider.preventsTeleportation),
    ...optionalProperty("destructiblePart", rider.destructiblePart),
  };
}

/**
 * Whether the link is the grapple its attack's rider prints. An effect can have
 * ended its Poisoned condition and left the grapple (ASSUMPTIONS A162).
 */
function linkIsGrappleOf(
  link: BattleStatBlockAttackGrappleLink,
  rider: StatBlockAttackGrappleRider,
): boolean {
  const printed = statBlockAttackGrappleLink(link, rider);
  if (Equal.equals(link, printed)) return true;
  const { conditionWhileGrappled, ...conditionEnded } = printed;
  return (
    conditionWhileGrappled === "poisoned" && Equal.equals(link, conditionEnded)
  );
}

/**
 * Why a saved battle's Stat Block grapples are none its attacks could hold, or
 * null: each must be the grapple its attack's hit prints, and an attack holds
 * no more creatures than it has body parts that aren't destroyed (ASSUMPTIONS
 * A128 and A162).
 */
export function savedStatBlockGrappleIssue(state: BattleState): string | null {
  const links = state.grapples.filter(isStatBlockAttackGrappleLink);
  for (const link of links) {
    const rider = grappleRiderHolding(state, link);
    if (rider === undefined || !linkIsGrappleOf(link, rider)) {
      return "A saved grapple does not match an attack of its grappler.";
    }
    if (partsInUse(state, link) > rider.creatureLimit) {
      return "A saved grapple's attack holds more creatures than it can.";
    }
  }
  return null;
}

/** The grapple the attack that holds this link prints, if it prints one. */
function grappleRiderHolding(
  state: BattleState,
  { grapplerId, attackProcedureRef }: BattleStatBlockAttackGrappleLink,
): StatBlockAttackGrappleRider | undefined {
  const execution = statBlockExecutionForActor(
    state,
    state.combatants.get(grapplerId),
  );
  return execution === undefined
    ? undefined
    : statBlockAttackActionOptions(execution).find(
        ({ procedureRef, attack }) =>
          procedureRef === attackProcedureRef &&
          attack.onHit.grappleRider !== undefined,
      )?.attack.onHit.grappleRider;
}

/** Whether a grapple keeps the creature from teleporting (ASSUMPTIONS A158). */
export function grapplePreventsTeleportation(
  state: Pick<BattleState, "grapples">,
  creatureId: CombatantId,
): boolean {
  return state.grapples.some(
    (link) =>
      link.targetId === creatureId &&
      isStatBlockAttackGrappleLink(link) &&
      link.preventsTeleportation === true,
  );
}

/**
 * Whether the grapples the attacker's own stat block attacks hold let this
 * attack target the creature. An attack whose body parts all hold a creature
 * can target only one of those (ASSUMPTIONS A128), a destroyed one is no use
 * until it regrows (ASSUMPTIONS A162), and a grapple can keep
 * another attack off the creature it holds ("can't be targeted by the
 * crocodile's Tail"). An attack that smothers can't be made at all while it
 * does: "While grappling the target, the rug can't take this action."
 */
export function grapplesLetAttackTarget(input: {
  readonly state: BattleState;
  readonly attackerId: CombatantId;
  readonly targetId: CombatantId;
  readonly attack: SupportedAttackActionOption;
}): boolean {
  const { state, attackerId, targetId, attack } = input;
  if (attack.kind !== "statBlockAttack") return true;
  const held = grapplesHeldBy(state, attackerId);
  const holdsTarget = (link: BattleGrappleLink) => link.targetId === targetId;
  const heldByAttack = held.filter(
    (link) => link.attackProcedureRef === attack.procedureRef,
  );
  const { creatureLimit, smothering } = attack.attack.onHit.grappleRider ?? {};
  return (
    (smothering === undefined || heldByAttack.length === 0) &&
    (creatureLimit === undefined ||
      partsInUse(state, {
        grapplerId: attackerId,
        attackProcedureRef: attack.procedureRef,
      }) < creatureLimit ||
      heldByAttack.some(holdsTarget)) &&
    !held
      .filter(holdsTarget)
      .some((link) => grappleBarsAttack(state, link, attack))
  );
}

/** The grapples whose body part can be destroyed to free the creature. */
export function grapplesWithDestructiblePart(
  state: Pick<BattleState, "grapples">,
): readonly BattleStatBlockAttackGrappleLink[] {
  return state.grapples
    .filter(isStatBlockAttackGrappleLink)
    .filter(({ destructiblePart }) => destructiblePart !== undefined);
}

/** A creature's body part that one of its attacks grapples with. */
type GrapplingPart = Pick<
  BattleStatBlockAttackGrappleLink,
  "grapplerId" | "attackProcedureRef"
>;

/**
 * The creatures with a body part that can be destroyed, holds nobody and isn't
 * destroyed already, with one such part for each (ASSUMPTIONS A162).
 */
export function freeDestructibleGrapplingParts(
  state: BattleState,
): readonly GrapplingPart[] {
  return combatantsOnBattlefield(state)
    .filter((grappler) => !zeroHpLifecycleIsTerminal(grappler))
    .flatMap((grappler) => {
      const execution = statBlockExecutionForActor(state, grappler);
      const attack =
        execution &&
        statBlockAttackActionOptions(execution).find((option) =>
          attackHasFreeDestructiblePart(state, grappler.combatantId, option),
        );
      return attack === undefined
        ? []
        : [
            {
              grapplerId: grappler.combatantId,
              attackProcedureRef: attack.procedureRef,
            },
          ];
    });
}

function attackHasFreeDestructiblePart(
  state: BattleState,
  grapplerId: CombatantId,
  attack: StatBlockAttackActionOption,
): boolean {
  const { destructiblePart, creatureLimit } =
    attack.attack.onHit.grappleRider ?? {};
  return (
    destructiblePart !== undefined &&
    creatureLimit !== undefined &&
    partsInUse(state, {
      grapplerId,
      attackProcedureRef: attack.procedureRef,
    }) < creatureLimit
  );
}

/** The battle once the part that holds the creature is destroyed: it is free. */
export function battleWithHoldingPartDestroyed(
  state: BattleState,
  destroyed: BattleStatBlockAttackGrappleLink,
): BattleState {
  return battleWithGrapplingPartDestroyed(
    {
      ...state,
      grapples: state.grapples.filter((link) => link !== destroyed),
    },
    destroyed,
  );
}

/** The grappler has one part fewer until its next turn starts. */
export function battleWithGrapplingPartDestroyed(
  state: BattleState,
  { grapplerId, attackProcedureRef }: GrapplingPart,
): BattleState {
  const grappler = state.combatants.get(grapplerId);
  if (grappler === undefined) return state;
  const { owner, effect } = allocateBattleEffectOccurrenceForCreature({
    owner: grappler,
    effect: {
      kind: "grapplingPartDestroyed",
      sourceProcedureRef: attackProcedureRef,
      sourceCombatantId: grapplerId,
      expiresAt: { kind: "startOfSourceTurn" },
    },
  });
  return battleWithCreature(state, {
    ...owner,
    activeEffects: [...owner.activeEffects, effect],
  });
}

function grapplesHeldBy(
  state: Pick<BattleState, "grapples">,
  grapplerId: CombatantId,
): readonly BattleStatBlockAttackGrappleLink[] {
  return state.grapples
    .filter(isStatBlockAttackGrappleLink)
    .filter((link) => link.grapplerId === grapplerId);
}

/** How many of the attack's body parts hold a creature or are destroyed. */
function partsInUse(
  state: Pick<BattleState, "combatants" | "grapples">,
  { grapplerId, attackProcedureRef }: GrapplingPart,
): number {
  const holding = grapplesHeldBy(state, grapplerId).filter(
    (link) => link.attackProcedureRef === attackProcedureRef,
  );
  const effects = state.combatants.get(grapplerId)?.activeEffects ?? [];
  const destroyed = effects.filter(
    (effect) =>
      effect.kind === "grapplingPartDestroyed" &&
      effect.sourceProcedureRef === attackProcedureRef,
  );
  return holding.length + destroyed.length;
}

function isStatBlockAttackGrappleLink(
  link: BattleGrappleLink,
): link is BattleStatBlockAttackGrappleLink {
  return "attackProcedureRef" in link;
}

function grappleBarsAttack(
  state: BattleState,
  link: BattleStatBlockAttackGrappleLink,
  attack: StatBlockAttackActionOption,
): boolean {
  if (link.barredProcedureOrdinal === undefined) return false;
  const execution = statBlockExecutionForActor(
    state,
    state.combatants.get(link.grapplerId),
  );
  if (execution === undefined) return false;
  const [grappling, barred] = [
    link.attackProcedureRef,
    attack.procedureRef,
  ].map((ref) => statBlockProcedureBinding(execution, ref)?.procedure);
  // A stat block numbers each section's procedures on their own.
  return (
    grappling?.kind === "attack" &&
    barred?.kind === "attack" &&
    barred.section === grappling.section &&
    barred.procedureOrdinal === link.barredProcedureOrdinal
  );
}
