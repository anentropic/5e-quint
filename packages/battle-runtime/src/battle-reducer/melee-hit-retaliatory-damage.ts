// UNIT-PROFILE-COVERAGE: runtime-owner spell.invocation-melee-hit-retaliatory-damage
// UNIT-PROFILE-COVERAGE: runtime-owner unit-feature.spell-damage-roll-ability-modifier
// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.MELEE_HIT_RETALIATORY_DAMAGE
// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.WEAPON_CORROSION
import {
  holeId,
  holeInstanceKey,
} from "@dnd/shared-algebras/runtime-hole-algebra";
import {
  damageAmount as toDamageAmount,
  type MovementFeet,
} from "@dnd/shared/types";
import type {
  BattleCreatureState,
  BattleFill,
  BattleHoleId,
  BattleInterruptFrame,
  BattleMeleeAttackerDistanceFactsHole,
  BattleMeleeHitRetaliatoryDamageFrame,
  BattleMeleeHitRetaliatoryDamageRollHole,
  BattleResolutionResult,
  BattleState,
} from "../battle-state-execution.ts";
import type { BattleSubject } from "../battle-subjects.ts";
import type { CombatantId } from "../identity.ts";
import {
  isTableFallResolutionFrame,
  snapshotBattle,
} from "./battle-snapshot.ts";
import {
  damageAfterSourcePenalty,
  resolveCreatureDamage,
  type SourcePenalizedDamage,
  withoutCurrentFrame,
} from "./creature-damage-application.ts";
import {
  damageAmountByTypeEntriesToMap,
  damageByTypeWithCurseDamage,
} from "./damage-helpers.ts";
import {
  fillsAnswerDistinctHoles,
  fillsOfKind,
} from "./damage-lifecycle-answers.ts";
import { currentActorId } from "./creature-state-leaves.ts";
import { openAfterDamageSequenceInterruptWindow } from "./interrupt-execution.ts";
import type { MeleeHitOnCreature } from "./melee-hit-on-creature.ts";
import {
  type LaterSpellDamageRoll,
  laterSpellDamageRollHole,
  laterSpellDamageRollIssue,
  laterSpellRolledDamage,
} from "./later-spell-damage.ts";
import { needsHolesResult } from "./needs-holes-result.ts";
import { reactionSpellTargetFactsForAfterDamage } from "./reaction-triggered-spells.ts";
import { invalidResult } from "./result-helpers.ts";
import { stateWithLaterSpellDamageRollAbilityModifierUses } from "./spell-damage-roll-ability-modifier-uses.ts";
import { saveGatedConditionDamageOccurrenceKeyForHole } from "./staged-condition-repeat-save.ts";
import { participantIsDead } from "./turn-order-advance.ts";
import { weaponCorrosionTrait } from "./weapon-corrosion.ts";

/**
 * The state after a melee attack roll's hit, with the damage the target's
 * spells and traits deal back noted. It is dealt once the attack is over (see
 * {@link stateWithDueMeleeHitRetaliatoryDamage}). An attack that a Reaction
 * window interrupted settles its hit again from the state it left, so one
 * attack roll's hit is noted once.
 */
export function stateWithMeleeHitRetaliatoryDamageNoted(input: {
  readonly state: BattleState;
  readonly attackerId: CombatantId;
  readonly attackRollHoleId: BattleHoleId;
  readonly meleeHit: MeleeHitOnCreature | null;
}): BattleState {
  const { state, attackerId, attackRollHoleId, meleeHit } = input;
  if (meleeHit === null) return state;
  const target = state.combatants.get(meleeHit.targetId);
  const noted = state.pendingMeleeHitRetaliatoryDamage.some(
    (pending) =>
      pending.attackerId === attackerId &&
      pending.sourceCombatantId === meleeHit.targetId &&
      pending.attackRollHoleId === attackRollHoleId,
  );
  if (target === undefined || noted) return state;
  const hit = {
    kind: "meleeHitRetaliatoryDamage",
    attackerId,
    attackRollHoleId,
    reactionSpellTargetFacts: reactionSpellTargetFactsForAfterDamage({
      facts: meleeHit.targetSpatialFacts,
      damagedId: attackerId,
      damageSourceId: meleeHit.targetId,
    }),
  } as const;
  const spellFrames = target.activeEffects.flatMap(
    (effect): readonly BattleMeleeHitRetaliatoryDamageFrame[] => {
      if (effect.kind !== "meleeHitRetaliatoryDamage") return [];
      const within = attackerWithin(meleeHit, effect.attackerWithinFeet);
      return within === false
        ? []
        : [
            {
              ...hit,
              sourceCombatantId: effect.sourceCombatantId,
              spell: {
                sourceProcedureRef: effect.sourceProcedureRef,
                castOn: effect.castOn,
              },
              damage: effect.damage,
              unreportedAttackerWithinFeet:
                within === null ? effect.attackerWithinFeet : null,
            },
          ];
    },
  );
  // "A creature that hits the pudding with a melee attack roll takes 4 (1d8)
  // Acid damage", at any distance.
  const traitDamage = weaponCorrosionTrait(target)?.meleeHitDamage;
  const frames: readonly BattleMeleeHitRetaliatoryDamageFrame[] =
    traitDamage === undefined
      ? spellFrames
      : [
          ...spellFrames,
          {
            ...hit,
            sourceCombatantId: meleeHit.targetId,
            spell: null,
            damage: traitDamage,
            unreportedAttackerWithinFeet: null,
          },
        ];
  return frames.length === 0
    ? state
    : {
        ...state,
        pendingMeleeHitRetaliatoryDamage: [
          ...state.pendingMeleeHitRetaliatoryDamage,
          ...frames,
        ],
      };
}

/** Whether the attacker is within the distance, or null when the hit leaves it open. */
function attackerWithin(
  hit: MeleeHitOnCreature,
  withinFeet: MovementFeet,
): boolean | null {
  if (hit.statedDistanceFeet !== null)
    return hit.statedDistanceFeet <= withinFeet;
  return hit.reachFeet !== null && hit.reachFeet <= withinFeet ? true : null;
}

/** An interrupt stack frame that resolves on its own, resuming no procedure. */
export function isStandaloneInterruptFrame(
  frame: BattleInterruptFrame,
): boolean {
  return (
    isTableFallResolutionFrame(frame) ||
    frame.kind === "meleeHitRetaliatoryDamage" ||
    frame.kind === "traitTurnDamage"
  );
}

/**
 * The state after a subject resolved, with the damage its hits noted next to
 * be dealt, the first hit's first. While a procedure is still open the damage
 * waits for it. A creature that died in the meantime takes no damage.
 */
export function stateWithDueMeleeHitRetaliatoryDamage(
  state: BattleState,
): BattleState {
  if (
    state.subjectResolutionPhase.kind !== "subjectSelection" ||
    !state.interruptStack.every(isStandaloneInterruptFrame)
  ) {
    return state;
  }
  const due = [
    ...state.interruptStack,
    ...[...state.pendingMeleeHitRetaliatoryDamage].reverse(),
  ];
  const interruptStack = due.filter(
    (frame) =>
      frame.kind !== "meleeHitRetaliatoryDamage" ||
      !participantIsDead(state, frame.attackerId),
  );
  return interruptStack.length === state.interruptStack.length &&
    state.pendingMeleeHitRetaliatoryDamage.length === 0
    ? state
    : { ...state, interruptStack, pendingMeleeHitRetaliatoryDamage: [] };
}

export type ResolveMeleeHitRetaliatoryDamageSubject = Extract<
  BattleSubject,
  { readonly command: "resolveMeleeHitRetaliatoryDamage" }
>;

export function meleeHitRetaliatoryDamageSubject(
  state: BattleState,
  frame: BattleMeleeHitRetaliatoryDamageFrame,
): ResolveMeleeHitRetaliatoryDamageSubject {
  return {
    tag: "runtimeCommand",
    actorId: currentActorId(state),
    command: "resolveMeleeHitRetaliatoryDamage",
    targetId: frame.attackerId,
    retaliatorId: frame.sourceCombatantId,
  };
}

/** The first thing the damage dealt back asks: the open distance, or the roll. */
export function meleeHitRetaliatoryDamageInitialHole(
  state: BattleState,
  frame: BattleMeleeHitRetaliatoryDamageFrame,
):
  | BattleMeleeAttackerDistanceFactsHole
  | BattleMeleeHitRetaliatoryDamageRollHole {
  return frame.unreportedAttackerWithinFeet === null
    ? meleeHitRetaliatoryDamageRollHole(state, frame)
    : meleeAttackerDistanceHole(frame);
}

function frameHoleKey(
  frame: BattleMeleeHitRetaliatoryDamageFrame,
  part: string,
): string {
  return `melee-hit-retaliatory-damage:${part}:${JSON.stringify([
    frame.sourceCombatantId,
    frame.spell?.sourceProcedureRef ?? null,
    frame.attackerId,
  ])}`;
}

function meleeAttackerDistanceHole(
  frame: BattleMeleeHitRetaliatoryDamageFrame,
): BattleMeleeAttackerDistanceFactsHole {
  const key = frameHoleKey(frame, "attacker-distance");
  return {
    kind: "targetSpatialFacts",
    holeId: holeId(key),
    holeInstanceKey: holeInstanceKey(key),
    label: "Distance of the creature that hit from the creature it hit",
    requiresTableSpatialFact: true,
    meleeAttackerDistanceRequest: {
      kind: "meleeAttackerDistance",
      attackerId: frame.attackerId,
      targetId: frame.sourceCombatantId,
    },
  };
}

/** The casting whose damage this is, or null for a Stat Block trait's. */
function retaliatingSpell({
  sourceCombatantId,
  spell,
}: BattleMeleeHitRetaliatoryDamageFrame): LaterSpellDamageRoll["source"] {
  return spell === null ? null : { sourceCombatantId, ...spell };
}

function retaliatoryDamageRoll(
  frame: BattleMeleeHitRetaliatoryDamageFrame,
): LaterSpellDamageRoll {
  return {
    source: retaliatingSpell(frame),
    damage: frame.damage,
    targetIds: [frame.attackerId],
  };
}

function meleeHitRetaliatoryDamageRollHole(
  state: BattleState,
  frame: BattleMeleeHitRetaliatoryDamageFrame,
): BattleMeleeHitRetaliatoryDamageRollHole {
  const { expr } = frame.damage;
  const key = frameHoleKey(frame, "damage-result");
  return laterSpellDamageRollHole<BattleMeleeHitRetaliatoryDamageRollHole>(
    state,
    retaliatoryDamageRoll(frame),
    {
      kind: "rolledDice",
      holeId: holeId(key),
      holeInstanceKey: holeInstanceKey(key),
      label: `Damage dealt back for a melee hit (${expr.dice}d${expr.dieSize})`,
      meleeHitRetaliatoryDamage: {
        targetId: frame.attackerId,
        sourceCombatantId: frame.sourceCombatantId,
        ...(frame.spell === null
          ? {}
          : { sourceProcedureRef: frame.spell.sourceProcedureRef }),
        damage: frame.damage,
      },
    },
  );
}

type RetaliatoryDamageInput = {
  readonly state: BattleState;
  readonly subject: ResolveMeleeHitRetaliatoryDamageSubject;
  readonly frame: BattleMeleeHitRetaliatoryDamageFrame;
  readonly fills: readonly BattleFill[];
};

type RolledDiceFill = Extract<BattleFill, { readonly kind: "rolledDice" }>;

/**
 * Deals the damage a spell or a Stat Block trait deals back for a melee hit: a
 * damage roll from the spell's caster, or the creature with the trait, to the
 * creature that hit.
 */
export function resolveMeleeHitRetaliatoryDamage(
  input: RetaliatoryDamageInput,
): BattleResolutionResult {
  const { state, subject, frame, fills } = input;
  if (
    subject.actorId !== currentActorId(state) ||
    subject.targetId !== frame.attackerId ||
    subject.retaliatorId !== frame.sourceCombatantId
  ) {
    return invalidResult(
      state,
      "staleSubject",
      "Resolve the damage dealt back for the current melee hit.",
    );
  }
  const attacker = state.combatants.get(frame.attackerId);
  /* v8 ignore start -- @preserve -- Malformed internal state: a creature stays in the battle once it is in it, so the creature that hit is still present. */
  if (attacker === undefined) {
    return invalidResult(
      state,
      "missingCombatant",
      "The creature that hit is no longer in the battle.",
    );
  }
  /* v8 ignore stop -- @preserve */
  const distance = attackerDistanceAnswer(frame, fills);
  if (distance.tag === "invalid")
    return invalidResult(state, "invalidFill", distance.message);
  if (distance.tag === "needsHoles")
    return needsHolesResult(state, subject, [distance.hole]);
  if (!distance.within) return resolvedWithoutDamage(input, distance.holeIds);
  return resolveRolledRetaliatoryDamage(input, attacker, distance.holeIds);
}

type AttackerDistanceAnswer =
  | {
      readonly tag: "ok";
      readonly within: boolean;
      readonly holeIds: readonly BattleHoleId[];
    }
  | {
      readonly tag: "needsHoles";
      readonly hole: BattleMeleeAttackerDistanceFactsHole;
    }
  | { readonly tag: "invalid"; readonly message: string };

function attackerDistanceAnswer(
  frame: BattleMeleeHitRetaliatoryDamageFrame,
  fills: readonly BattleFill[],
): AttackerDistanceAnswer {
  const withinFeet = frame.unreportedAttackerWithinFeet;
  if (withinFeet === null) return { tag: "ok", within: true, holeIds: [] };
  const hole = meleeAttackerDistanceHole(frame);
  const fill = fills.find(
    (
      candidate,
    ): candidate is Extract<
      BattleFill,
      { readonly kind: "targetSpatialFacts" }
    > =>
      candidate.kind === "targetSpatialFacts" &&
      candidate.holeId === hole.holeId,
  );
  if (fill === undefined) return { tag: "needsHoles", hole };
  const [fact, ...others] = fill.spatialFacts;
  const request = hole.meleeAttackerDistanceRequest;
  return fact?.kind === request.kind &&
    fact.attackerId === request.attackerId &&
    fact.targetId === request.targetId &&
    others.length === 0
    ? {
        tag: "ok",
        within: fact.distanceFeet <= withinFeet,
        holeIds: [hole.holeId],
      }
    : {
        tag: "invalid",
        message:
          "State the distance between the creature that hit and the creature it hit.",
      };
}

function resolvedWithoutDamage(
  input: RetaliatoryDamageInput,
  expected: readonly BattleHoleId[],
): BattleResolutionResult {
  if (!fillsAnswerDistinctHoles(input.fills, expected))
    return unexpectedFill(input.state);
  const state = withoutCurrentFrame(input.state);
  return { tag: "resolved", state, snapshot: snapshotBattle(state) };
}

function resolveRolledRetaliatoryDamage(
  input: RetaliatoryDamageInput,
  attacker: BattleCreatureState,
  distanceHoleIds: readonly BattleHoleId[],
): BattleResolutionResult {
  const { state, subject, frame, fills } = input;
  const rolls = fillsOfKind(fills, "rolledDice");
  const damageHole = meleeHitRetaliatoryDamageRollHole(state, frame);
  const damageRoll = rolls.find((roll) => roll.holeId === damageHole.holeId);
  if (damageRoll === undefined)
    return needsHolesResult(state, subject, [damageHole]);
  const rollIssue = laterSpellDamageRollIssue(
    state,
    retaliatoryDamageRoll(frame),
    damageRoll,
  );
  if (rollIssue !== null) return invalidResult(state, "invalidFill", rollIssue);
  const dealt = damageDealtBack(input, rolls, damageRoll);
  if (dealt.tag === "needsHoles")
    return needsHolesResult(state, subject, dealt.holes);
  if (dealt.tag === "invalid") return unexpectedFill(state);
  const applied = resolveCreatureDamage({
    state: stateWithLaterSpellDamageRollAbilityModifierUses(
      withoutCurrentFrame(state),
      retaliatingSpell(frame),
      damageRoll,
    ),
    target: attacker,
    damageByType: dealt.damageByType,
    fills,
    damageEventHoleId: damageRoll.holeId,
    repeatSaveOccurrenceKey: saveGatedConditionDamageOccurrenceKeyForHole(
      damageRoll.holeId,
    ),
    damageSourceId: frame.sourceCombatantId,
  });
  if (applied.tag === "needsHoles")
    return needsHolesResult(state, subject, applied.holes);
  if (applied.tag === "invalid")
    return invalidResult(state, "invalidFill", applied.message);
  if (
    !fillsAnswerDistinctHoles(fills, [
      ...distanceHoleIds,
      damageRoll.holeId,
      ...dealt.holeIds,
      ...applied.holeIds,
    ])
  ) {
    return unexpectedFill(state);
  }
  return openAfterDamageSequenceInterruptWindow({
    subject,
    state: applied.state,
    events: [
      {
        damageSourceId: frame.sourceCombatantId,
        damagedId: frame.attackerId,
        damageAmount: toDamageAmount(applied.damageAmount),
        reactionSpellTargetFacts: frame.reactionSpellTargetFacts,
      },
    ],
    objectDamages: [],
    objectIgnitions: [],
    droppedObjects: [],
    handledInterruptTrigger: undefined,
  });
}

/** The damage as its source deals it: the roll, its penalty, and curses. */
function damageDealtBack(
  { state, frame }: RetaliatoryDamageInput,
  rolls: readonly RolledDiceFill[],
  damageRoll: RolledDiceFill,
): SourcePenalizedDamage {
  const { rolledDamage, curseDamage } = laterSpellRolledDamage(
    state,
    retaliatoryDamageRoll(frame),
    damageRoll,
  );
  const penalized = damageAfterSourcePenalty({
    source: state.combatants.get(frame.sourceCombatantId),
    damageByType: damageAmountByTypeEntriesToMap([
      { damageType: frame.damage.damageType, amount: rolledDamage },
    ]),
    rolls,
    damageRollHoleId: damageRoll.holeId,
  });
  return penalized.tag === "ok"
    ? {
        ...penalized,
        damageByType: damageByTypeWithCurseDamage(
          state,
          penalized.damageByType,
          curseDamage,
        ),
      }
    : penalized;
}

function unexpectedFill(state: BattleState): BattleResolutionResult {
  return invalidResult(
    state,
    "invalidFill",
    "Fills must answer the questions of the damage dealt back for the melee hit.",
  );
}
