// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.TURN_DAMAGE
// RAW: .references/srd-5.2.1/monsters-A-Z.md:
// - "Azer Sentinel", Fire Aura: "At the end of each of the azer's turns, each
//   creature of the azer's choice in a 5-foot Emanation originating from the
//   azer takes 5 (1d10) Fire damage unless the azer has the Incapacitated
//   condition." The Salamander's (2d6), Balor's (3d8) and Remorhaz's Heat Aura
//   (3d10) don't stop for that, and the last two damage each creature.
// - "Barbed Devil", Barbed Hide: "At the start of each of its turns, the devil
//   deals 5 (1d10) Piercing damage to any creature it is grappling or any
//   creature grappling it."
// - "Vampire" and "Vampire Spawn", Running Water: "The vampire takes 20 Acid
//   damage if it ends its turn in running water." Sunlight: "The vampire takes
//   20 Radiant damage if it starts its turn in sunlight. While in sunlight, it
//   has Disadvantage on attack rolls and ability checks."
// ASSUMPTIONS.md A163 says how these are read.
import { applyCondition } from "@dnd/shared-algebras/conditions-algebra";
import { statBlockId } from "@dnd/shared/game-facts";
import { difficultyClass, movementFeet } from "@dnd/shared/types";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import type { StatBlockRecord } from "@dnd/surface/surface/types";
import { Schema } from "effect";
import { describe, expect, test } from "vitest";
import { abilityCheckRollModeContributions } from "./battle-reducer/ability-check-roll-mode-collector.ts";
import { withDerivedConditions } from "./condition-ledger.test-support.ts";
import { BattleHoleSchema } from "./battle-reducer/battle-codecs.ts";
import { currentActorId } from "./battle-reducer/creature-state-leaves.ts";
import { combatantIsInLight } from "./battle-reducer/light-exposure.ts";
import type {
  BattleCreatureState,
  BattleFill,
  BattleGrappleLink,
  BattleHole,
  BattleResolutionResult,
  BattleState,
  BattleTargetSpatialFact,
  BattleTraitTurnDamageFactsHole,
} from "./battle-state-execution.ts";
import type { BattleSubject } from "./battle-subjects.ts";
import {
  assertBattleSnapshotCodecRoundTripForTest,
  battleEffectExecutionRefForTest,
  battleFrontierInterruptDecisionForState,
  battleId,
  battleProcedureExecutionRefForTest,
  battleResolutionHolesForTest,
  cantripSpellInvocationRef,
  characterSeed,
  concentrationSavingThrowFill,
  damageRollFillWithGroups,
  discoverBattleActCandidates,
  endTurn,
  fighterId,
  findAct,
  goblinId,
  interruptDecisionFill,
  movementFill,
  readyDeclarationFillForTest,
  removeBattleCombatantsRight,
  requireCharacterSpellProcedureRefForTest,
  requireResolved,
  resolveBattleInterrupt,
  resolveBattleSubject,
  resolveReadySpellForTest,
  savingThrowOutcomeFill,
  snapshotBattle,
  startBattleRight,
  startBattleSessionRight,
  statBlockCatalog,
  statBlockCreatureInit,
  testBattleCreatureStateWithConditions,
  wizardId,
  wizardSpellcasting,
} from "./battle-runtime.test-support.ts";
import { battleAreaId, combatantId, type CombatantId } from "./identity.ts";
import {
  spellCasterId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  requireCombatant,
  requireHole,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  persistentAreaSaveCompositeSaveAct,
  singleTargetSavingThrowOutcomeFill,
  sleetStormAreaFill,
  spellAct,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";

const monsterId = combatantId("combatant:turn-damage");
type MonsterName =
  | "azer_sentinel"
  | "balor"
  | "barbed_devil"
  | "remorhaz"
  | "salamander"
  | "vampire"
  | "vampire_spawn";
/** The stat block, at the smaller size where it leaves that to the table. */
function statBlock(name: MonsterName): StatBlockRecord {
  const record = assertStatBlockForTest(
    statBlockCatalog,
    statBlockId(`stat_block_${name}`),
  );
  return typeof record.statBlock.size === "string"
    ? record
    : { ...record, statBlock: { ...record.statBlock, size: "medium" } };
}

/** The Fighter's turn first, then the monster's, then the Goblin's. */
const battle = (name: MonsterName, currentHp?: number): BattleState =>
  startBattleRight({
    battleId: battleId("battle:turn-damage"),
    combatants: [
      characterSeed({ initiative: 20 }),
      statBlockCreatureInit({
        combatantId: monsterId,
        statBlock: statBlock(name),
        inLair: false,
        initiative: 10,
        ...(currentHp === undefined ? {} : { currentHp }),
      }),
      statBlockCreatureInit({ initiative: 5 }),
    ],
  });

const endTurnOf = (state: BattleState, actorId: CombatantId) =>
  requireResolved(endTurn({ state, actorId })).state;
const monstersTurn = (state: BattleState) => endTurnOf(state, fighterId);
const hp = (state: BattleState, id: CombatantId) =>
  Number(requireCombatant(state, id).hp);

function changing(
  state: BattleState,
  id: CombatantId,
  change: (creature: BattleCreatureState) => BattleCreatureState,
): BattleState {
  return {
    ...state,
    combatants: new Map(state.combatants).set(
      id,
      change(requireCombatant(state, id)),
    ),
  };
}

const damageSubject = {
  tag: "runtimeCommand",
  actorId: monsterId,
  command: "resolveTraitTurnDamage",
} as const satisfies BattleSubject;
const offeredCommands = (state: BattleState) =>
  discoverBattleActCandidates(state).map(({ subject }) =>
    subject.tag === "runtimeCommand" ? subject.command : subject.tag,
  );

type Answers = {
  readonly targetIds?: readonly CombatantId[];
  readonly inPlace?: boolean;
  readonly dice?: readonly number[];
  /** Whether the table reports the source near and in sight, where asked. */
  readonly reactorsSeeIt?: boolean;
  readonly other?: (hole: BattleHole) => BattleFill | undefined;
};

function reachedBy(
  request: BattleTraitTurnDamageFactsHole["traitTurnDamageRequest"],
  answers: Answers,
): readonly BattleTargetSpatialFact[] {
  if (request.kind === "grappleDamageTargets") return [];
  return [
    request.kind === "traitEmanationDamageTargets"
      ? { ...request, targetIds: answers.targetIds ?? [] }
      : { ...request, inPlace: answers.inPlace ?? false },
  ];
}

function answer(hole: BattleHole, answers: Answers): BattleFill | undefined {
  if (hole.kind === "targetSpatialFacts" && "traitTurnDamageRequest" in hole) {
    const { traitTurnDamageRequest: request, damageTakenReactionRequests } =
      hole;
    return {
      kind: "targetSpatialFacts",
      holeId: hole.holeId,
      spatialFacts: [
        ...reachedBy(request, answers),
        ...(answers.reactorsSeeIt === true
          ? (damageTakenReactionRequests ?? []).map(
              ({ requiresVisibleSource: _asked, ...fact }) => ({
                ...fact,
                reactorCanSeeSource: true,
              }),
            )
          : []),
      ],
    };
  }
  return hole.kind === "rolledDice" &&
    "traitTurnDamage" in hole &&
    answers.dice !== undefined
    ? damageRollFillWithGroups(hole, [answers.dice])
    : answers.other?.(hole);
}

/** Resolves the damage, answering each hole asked, up to one left unanswered. */
function dealDamage(
  state: BattleState,
  answers: Answers = {},
  actorId: CombatantId = monsterId,
): {
  readonly result: BattleResolutionResult;
  readonly asked: readonly BattleHole[];
} {
  const fills: BattleFill[] = [];
  const asked: BattleHole[] = [];
  for (;;) {
    const result = resolveBattleSubject({
      state,
      subject: { ...damageSubject, actorId },
      fills,
    });
    if (result.tag !== "needsHoles") return { result, asked };
    const holes = battleResolutionHolesForTest(result);
    if (
      holes.some(({ holeId }) => fills.some((fill) => fill.holeId === holeId))
    )
      throw new Error("Asked again for what was answered.");
    asked.push(...holes);
    const answered = holes.flatMap((hole) => answer(hole, answers) ?? []);
    if (answered.length === 0) return { result, asked };
    fills.push(...answered);
  }
}
const dealt = (state: BattleState, answers?: Answers, actorId?: CombatantId) =>
  requireResolved(dealDamage(state, answers, actorId).result).state;

const grapple = (
  grapplerId: CombatantId,
  targetId: CombatantId,
): BattleGrappleLink => ({
  grapplerId,
  targetId,
  escapeDc: difficultyClass(14),
  reachFeet: movementFeet(5),
  hand: "left",
});

const incapacitated = (state: BattleState) =>
  changing(state, monsterId, (creature) =>
    testBattleCreatureStateWithConditions(
      creature,
      applyCondition(creature.standaloneConditions, "incapacitated"),
    ),
  );

const concentrating = (state: BattleState, id: CombatantId) =>
  changing(state, id, (creature) => ({
    ...creature,
    concentration: {
      sourceProcedureRef: battleProcedureExecutionRefForTest("held"),
      effectKind: "spellEffect",
    },
  }));

describe("an aura that burns as the creature's turn ends", () => {
  test.each([
    { name: "azer_sentinel", dice: [7], affects: "creaturesOfItsChoice" },
    { name: "salamander", dice: [3, 4], affects: "creaturesOfItsChoice" },
    { name: "balor", dice: [1, 2, 4], affects: "eachCreature" },
    { name: "remorhaz", dice: [1, 1, 5], affects: "eachCreature" },
  ] as const)(
    "the $name damages the creatures the table names, with one roll",
    ({ name, dice, affects }) => {
      const due = endTurnOf(monstersTurn(battle(name)), monsterId);
      expect(currentActorId(due)).toBe(monsterId);
      expect(offeredCommands(due)).toEqual(["resolveTraitTurnDamage"]);
      const { result, asked } = dealDamage(due, {
        targetIds: [fighterId, goblinId],
        dice,
      });
      expect(asked).toMatchObject([
        {
          kind: "targetSpatialFacts",
          traitTurnDamageRequest: {
            kind: "traitEmanationDamageTargets",
            sourceCombatantId: monsterId,
            radiusFeet: 5,
            affects,
          },
        },
        {
          kind: "rolledDice",
          traitTurnDamage: {
            sourceCombatantId: monsterId,
            targetIds: [fighterId, goblinId],
            damage: { damageType: "fire" },
          },
        },
      ]);
      for (const hole of asked) {
        expect(Schema.decodeUnknownSync(BattleHoleSchema)(hole)).toEqual(hole);
      }
      const after = requireResolved(result).state;
      const amount = dice.reduce<number>((total, die) => total + die, 0);
      expect(hp(after, fighterId)).toBe(hp(due, fighterId) - amount);
      expect(hp(after, goblinId)).toBe(hp(due, goblinId) - amount);
      expect(hp(after, monsterId)).toBe(hp(due, monsterId));
    },
  );

  test("the turn then has only its end left, and ends", () => {
    const due = endTurnOf(monstersTurn(battle("azer_sentinel")), monsterId);
    const after = dealt(due, { targetIds: [goblinId], dice: [1] });
    expect(currentActorId(after)).toBe(monsterId);
    expect(offeredCommands(after)).toEqual(["endTurn"]);
    expect(
      resolveBattleSubject({
        state: after,
        subject: { tag: "action", actorId: monsterId, action: "dodge" },
        fills: [],
      }),
    ).toMatchObject({ tag: "invalid", reason: "staleSubject" });
    const next = endTurnOf(after, monsterId);
    expect(currentActorId(next)).toBe(goblinId);
    expect(next.interruptStack).toEqual([]);
  });

  test("it burns again as its next turn ends, and no other creature's", () => {
    const first = dealt(
      endTurnOf(monstersTurn(battle("salamander")), monsterId),
    );
    const goblins = endTurnOf(first, monsterId);
    const fighters = endTurnOf(goblins, goblinId);
    const second = monstersTurn(fighters);
    expect(offeredCommands(second)).not.toContain("resolveTraitTurnDamage");
    expect(offeredCommands(endTurnOf(second, monsterId))).toEqual([
      "resolveTraitTurnDamage",
    ]);
  });

  test("with nobody in it, nothing is rolled", () => {
    const due = endTurnOf(monstersTurn(battle("balor")), monsterId);
    const { result, asked } = dealDamage(due, { targetIds: [] });
    expect(asked).toHaveLength(1);
    expect(requireResolved(result).state.combatants).toEqual(due.combatants);
  });

  test("an Incapacitated azer's aura does nothing, and a salamander's still burns", () => {
    const azer = incapacitated(monstersTurn(battle("azer_sentinel")));
    expect(currentActorId(endTurnOf(azer, monsterId))).toBe(goblinId);
    const salamander = incapacitated(monstersTurn(battle("salamander")));
    expect(currentActorId(endTurnOf(salamander, monsterId))).toBe(monsterId);
  });

  test("answers to what the end of the turn asks wait for the damage", () => {
    const state = monstersTurn(battle("balor"));
    const due = endTurnOf(state, monsterId);
    const [hole] = dealDamage(due).asked;
    if (hole?.kind !== "targetSpatialFacts")
      throw new Error("Expected a hole.");
    expect(
      resolveBattleSubject({
        state,
        subject: {
          tag: "runtimeCommand",
          actorId: monsterId,
          command: "endTurn",
        },
        fills: [
          {
            kind: "savingThrowOutcome",
            holeId: hole.holeId,
            value: { outcomes: [] },
          },
        ],
      }),
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
  });

  const dead = combatantId("nobody");
  test.each([
    { problem: "the creature itself", targetIds: [monsterId] },
    { problem: "a creature twice", targetIds: [goblinId, goblinId] },
    { problem: "a creature that isn't there", targetIds: [dead] },
  ])("the table can't name $problem", ({ targetIds }) => {
    const due = endTurnOf(monstersTurn(battle("balor")), monsterId);
    expect(dealDamage(due, { targetIds }).result).toMatchObject({
      tag: "invalid",
      reason: "invalidFill",
    });
  });

  test("the table answers the question asked, once", () => {
    const due = endTurnOf(monstersTurn(battle("balor")), monsterId);
    const [hole] = dealDamage(due).asked;
    if (hole?.kind !== "targetSpatialFacts")
      throw new Error("Expected a hole.");
    const answered: BattleTargetSpatialFact = {
      kind: "traitEmanationDamageTargets",
      sourceCombatantId: monsterId,
      radiusFeet: movementFeet(5),
      affects: "eachCreature",
      targetIds: [],
    };
    const inWater: BattleTargetSpatialFact = {
      kind: "creatureInHarmfulPlace",
      creatureId: monsterId,
      place: "runningWater",
      inPlace: true,
    };
    const answerWith = (
      first: BattleTargetSpatialFact,
      ...rest: readonly BattleTargetSpatialFact[]
    ) =>
      resolveBattleSubject({
        state: due,
        subject: damageSubject,
        fills: [
          {
            kind: "targetSpatialFacts",
            holeId: hole.holeId,
            spatialFacts: [first, ...rest],
          },
        ],
      }).tag;
    expect(answerWith(answered)).toBe("resolved");
    expect(answerWith(answered, answered)).toBe("invalid");
    expect(answerWith(inWater)).toBe("invalid");
    expect(answerWith({ ...answered, radiusFeet: movementFeet(10) })).toBe(
      "invalid",
    );
  });

  test("a roll of other dice, or one nobody asked for, is refused", () => {
    const due = endTurnOf(monstersTurn(battle("balor")), monsterId);
    expect(
      dealDamage(due, { targetIds: [goblinId], dice: [9, 1, 1] }).result,
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
    const { asked } = dealDamage(due, { targetIds: [goblinId] });
    const [reach, roll] = asked;
    if (reach === undefined || roll?.kind !== "rolledDice")
      throw new Error("Expected the damage roll.");
    const nobody = answer(reach, { targetIds: [] });
    if (nobody === undefined) throw new Error("Expected an answer.");
    expect(
      resolveBattleSubject({
        state: due,
        subject: damageSubject,
        fills: [nobody, damageRollFillWithGroups(roll, [[1, 1, 1]])],
      }),
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
  });

  test("no other subject comes before the damage", () => {
    const state = monstersTurn(battle("balor"));
    const due = endTurnOf(state, monsterId);
    const end = {
      tag: "runtimeCommand",
      actorId: monsterId,
      command: "endTurn",
    } as const;
    const resolve = (from: BattleState, subject: BattleSubject) =>
      resolveBattleSubject({ state: from, subject, fills: [] });
    const stale = { tag: "invalid", reason: "staleSubject" };
    expect(resolve(due, end)).toMatchObject(stale);
    expect(resolve(state, damageSubject)).toMatchObject(stale);
    expect(resolve(due, { ...damageSubject, actorId: goblinId })).toMatchObject(
      stale,
    );
  });

  test("each creature that concentrates saves for itself, and one can die", () => {
    const due = concentrating(
      concentrating(
        endTurnOf(monstersTurn(battle("balor")), monsterId),
        fighterId,
      ),
      goblinId,
    );
    const saves = (hole: BattleHole) =>
      hole.kind === "concentrationSavingThrow"
        ? concentrationSavingThrowFill(hole, hole.combatantId === fighterId)
        : undefined;
    const { result, asked } = dealDamage(due, {
      targetIds: [fighterId, goblinId],
      dice: [1, 1, 1],
      other: saves,
    });
    expect(asked.map(({ kind }) => kind)).toEqual([
      "targetSpatialFacts",
      "rolledDice",
      "concentrationSavingThrow",
      "concentrationSavingThrow",
    ]);
    const after = requireResolved(result).state;
    expect(requireCombatant(after, fighterId).concentration).not.toBeNull();
    expect(requireCombatant(after, goblinId).concentration).toBeNull();

    const killed = dealt(due, {
      targetIds: [goblinId],
      dice: [8, 8, 8],
      other: saves,
    });
    expect(hp(killed, goblinId)).toBe(0);
    // The dead Goblin's turn passes: the Fighter is next.
    expect(currentActorId(endTurnOf(killed, monsterId))).toBe(fighterId);
  });

  test("the Balor's own Resistances aside, a creature's Immunity counts", () => {
    const due = endTurnOf(monstersTurn(battle("balor")), monsterId);
    const fireproof = changing(due, goblinId, (creature) =>
      creature.origin.kind === "statBlock"
        ? {
            ...creature,
            origin: {
              ...creature.origin,
              mechanics: {
                ...creature.origin.mechanics,
                immunities: {
                  ...creature.origin.mechanics.immunities,
                  damageTypes: ["fire"],
                },
              },
            },
          }
        : creature,
    );
    expect(
      hp(
        dealt(fireproof, { targetIds: [goblinId], dice: [8, 8, 8] }),
        goblinId,
      ),
    ).toBe(hp(due, goblinId));
  });

  test("a spell that lowers its damage rolls lowers the one roll", () => {
    const due = changing(
      endTurnOf(monstersTurn(battle("salamander")), monsterId),
      monsterId,
      (creature) => ({
        ...creature,
        activeEffects: [
          {
            kind: "sourceDamageRollPenalty",
            effectRef: battleEffectExecutionRefForTest("weakened"),
            sourceProcedureRef: battleProcedureExecutionRefForTest("weakening"),
            sourceCombatantId: fighterId,
            amount: { dice: 1, dieSize: 8 },
            expiresAt: { kind: "concentration", combatantId: fighterId },
          },
        ],
      }),
    );
    const { result, asked } = dealDamage(due, {
      targetIds: [fighterId, goblinId],
      dice: [3, 3],
      other: (hole) =>
        hole.kind === "rolledDice"
          ? damageRollFillWithGroups(hole, [[2]])
          : undefined,
    });
    expect(asked).toHaveLength(3);
    const after = requireResolved(result).state;
    expect(hp(after, fighterId)).toBe(hp(due, fighterId) - 4);
    expect(hp(after, goblinId)).toBe(hp(due, goblinId) - 4);
  });

  test("a readied response can answer the damage", () => {
    const state = battle("balor");
    const readySubject = {
      tag: "action" as const,
      actorId: fighterId,
      action: "ready" as const,
    };
    const [declaration] = findAct(state, readySubject).initialHoles;
    if (declaration === undefined) throw new Error("Expected a declaration.");
    const readied = requireResolved(
      resolveBattleSubject({
        state,
        subject: readySubject,
        fills: [
          readyDeclarationFillForTest(declaration, "the balor burns me", {
            kind: "movement",
          }),
        ],
      }),
    ).state;
    const after = dealt(endTurnOf(monstersTurn(readied), monsterId), {
      targetIds: [fighterId],
      dice: [1, 1, 1],
    });
    expect(offeredCommands(after)).toEqual(["reportReadyTrigger", "endTurn"]);
    const reported = resolveBattleSubject({
      state: after,
      subject: {
        tag: "runtimeCommand",
        actorId: monsterId,
        command: "reportReadyTrigger",
        readiedActorId: fighterId,
      },
      fills: [],
    });
    if (reported.tag !== "needsHoles") throw new Error("Expected the window.");
    const window = battleFrontierInterruptDecisionForState(reported.state);
    const movement = window?.choices[0]?.initialHoles[0];
    if (window === null || movement === undefined)
      throw new Error("Expected the readied movement.");
    const moved = requireResolved(
      resolveBattleInterrupt({
        state: reported.state,
        fill: interruptDecisionFill(window.decisionHole, {
          kind: "resolve",
          responderId: fighterId,
          choice: {
            kind: "releaseReadiedMovement",
            fills: [
              movementFill(movement, {
                distanceFeet: 5,
                provokedOpportunityAttacks: [],
              }),
            ],
          },
        }),
      }),
    ).state;
    expect(requireCombatant(moved, fighterId).reactionAvailable).toBe(false);
    expect(currentActorId(endTurnOf(moved, monsterId))).toBe(goblinId);
  });

  test("a readied spell can answer the damage", () => {
    const session = startBattleSessionRight({
      battleId: battleId("battle:turn-damage-readied-spell"),
      combatants: [
        characterSeed({
          combatantId: wizardId,
          initiative: 20,
          attack: null,
          spellcasting: wizardSpellcasting(),
        }),
        statBlockCreatureInit({
          combatantId: monsterId,
          statBlock: statBlock("balor"),
          initiative: 10,
        }),
      ],
    });
    const readied = requireResolved(
      resolveReadySpellForTest({
        state: session.state,
        actorId: wizardId,
        procedureRef: requireCharacterSpellProcedureRefForTest(
          session,
          wizardId,
          cantripSpellInvocationRef("ray_of_frost", "spellAttackDamage"),
        ),
        trigger: "attackHit",
      }),
    ).state;
    const after = dealt(endTurnOf(endTurnOf(readied, wizardId), monsterId));
    expect(offeredCommands(after)).toEqual(["endTurn", "releaseReadiedSpell"]);
    const release = discoverBattleActCandidates(after).find(
      ({ subject }) =>
        subject.tag === "runtimeCommand" &&
        subject.command === "releaseReadiedSpell",
    );
    if (release === undefined) throw new Error("Expected the readied spell.");
    expect(
      resolveBattleSubject({
        state: after,
        subject: release.subject,
        fills: [],
      }).tag,
    ).toBe("needsHoles");
  });

  test("a battle saved with the damage due, or dealt, reads back", () => {
    const due = endTurnOf(monstersTurn(battle("balor")), monsterId);
    assertBattleSnapshotCodecRoundTripForTest(snapshotBattle(due));
    assertBattleSnapshotCodecRoundTripForTest(snapshotBattle(dealt(due)));
  });

  test("a creature leaving the battle leaves the damage due, unless it is the source", () => {
    const due = endTurnOf(monstersTurn(battle("balor")), monsterId);
    const without = (id: CombatantId) =>
      removeBattleCombatantsRight({ state: due, combatantIds: [id] });
    expect(without(goblinId).interruptStack).toHaveLength(1);
    const gone = without(monsterId);
    expect(gone.interruptStack).toEqual([]);
    expect(gone.currentTurnResources.traitDamageDealtAt).toBeUndefined();
  });
});

describe("a turn that begins because the last creature left the battle", () => {
  test("opens with the damage due at its start", () => {
    const state = battle("vampire");
    const left = removeBattleCombatantsRight({
      state,
      combatantIds: [fighterId],
    });
    expect(currentActorId(left)).toBe(monsterId);
    expect(offeredCommands(left)).toEqual(["resolveTraitTurnDamage"]);
    const burned = dealt(left, { inPlace: true });
    expect(hp(burned, monsterId)).toBe(hp(state, monsterId) - 20);
    expect(offeredCommands(burned)).not.toContain("resolveTraitTurnDamage");
  });
});

describe("Hellish Rebuke answers a trait's damage", () => {
  const rebukerBeside = (name: "barbed_devil" | "salamander") => {
    const { state } = spellBattle({
      preparedSpells: [spellRecord("shield")],
      targetPreparedSpells: [spellRecord("hellish_rebuke")],
      statBlockTargets: [
        {
          combatantId: monsterId,
          statBlock: statBlock(name),
          initiative: 19,
        },
      ],
    });
    return state;
  };
  const burning = () =>
    endTurnOf(endTurnOf(rebukerBeside("salamander"), spellCasterId), monsterId);
  const pricking = (...grapples: readonly BattleGrappleLink[]) =>
    endTurnOf({ ...rebukerBeside("barbed_devil"), grapples }, spellCasterId);

  test.each([
    {
      trait: "an aura",
      due: burning(),
      dice: [1, 1],
      request: "traitEmanationDamageTargets",
      left: ["endTurn"],
    },
    {
      trait: "Barbed Hide",
      due: pricking(grapple(monsterId, spellTargetId)),
      dice: [1],
      request: "grappleDamageTargets",
      left: expect.arrayContaining(["action", "endTurn"]),
    },
  ])(
    "$trait asks for the facts, and the turn goes on after it",
    ({ due, dice, request, left }) => {
      const { result, asked } = dealDamage(due, {
        targetIds: [spellTargetId],
        dice,
        reactorsSeeIt: true,
      });
      expect(asked[0]).toMatchObject({
        traitTurnDamageRequest: { kind: request },
        damageTakenReactionRequests: [
          {
            reactorId: spellTargetId,
            damageSourceId: monsterId,
            rangeFeet: 60,
            requiresVisibleSource: true,
          },
        ],
      });
      expect(
        asked.map((hole) => Schema.decodeUnknownSync(BattleHoleSchema)(hole)),
      ).toEqual(asked);
      if (result.tag !== "needsHoles") throw new Error("Expected the window.");
      const window = battleFrontierInterruptDecisionForState(result.state);
      expect(window).toMatchObject({ trigger: "afterDamage" });
      const choice = window?.choices.find(
        (candidate) =>
          candidate.kind === "nestedProcedure" &&
          candidate.subject.tag === "runtimeCommand" &&
          candidate.subject.command === "castTriggeredReactionSpell",
      );
      if (
        window === null ||
        choice?.kind !== "nestedProcedure" ||
        choice.subject.tag !== "runtimeCommand" ||
        choice.subject.command !== "castTriggeredReactionSpell"
      )
        throw new Error("Expected Hellish Rebuke's choice.");
      const rebuked = requireResolved(
        resolveBattleInterrupt({
          state: result.state,
          fill: interruptDecisionFill(window.decisionHole, {
            kind: "resolve",
            responderId: spellTargetId,
            choice: {
              kind: "castTriggeredReactionSpell",
              procedureRef: choice.subject.procedureRef,
              fills: choice.initialHoles.flatMap(
                (hole): readonly BattleFill[] =>
                  hole.kind === "savingThrowOutcome"
                    ? [
                        savingThrowOutcomeFill(hole, [
                          {
                            targetId: monsterId,
                            succeeded: false,
                            withoutRoll: true,
                          },
                        ]),
                      ]
                    : [damageRollFillWithGroups(hole, [[2, 3]])],
              ),
            },
          }),
        }),
      ).state;
      // The Salamander and the Barbed Devil are immune to Fire damage.
      expect(hp(rebuked, monsterId)).toBe(hp(due, monsterId));
      expect(requireCombatant(rebuked, spellTargetId).reactionAvailable).toBe(
        false,
      );
      expect(offeredCommands(rebuked)).toEqual(left);
      expect(currentActorId(endTurnOf(rebuked, monsterId))).not.toBe(monsterId);
    },
  );

  test("Barbed Hide takes no other fact, and none when the devil is out of sight", () => {
    const due = pricking(grapple(monsterId, spellTargetId));
    const [hole] = dealDamage(due, { dice: [1] }).asked;
    if (hole === undefined) throw new Error("Expected the facts' question.");
    const other = resolveBattleSubject({
      state: due,
      subject: damageSubject,
      fills: [
        {
          kind: "targetSpatialFacts",
          holeId: hole.holeId,
          spatialFacts: [
            {
              kind: "creatureInHarmfulPlace",
              creatureId: monsterId,
              place: "sunlight",
              inPlace: true,
            },
          ],
        },
      ],
    });
    expect(other).toMatchObject({ tag: "invalid" });
    const unseen = dealt(due, { dice: [1] });
    expect(hp(unseen, spellTargetId)).toBe(hp(due, spellTargetId) - 1);
    expect(requireCombatant(unseen, spellTargetId).reactionAvailable).toBe(
      true,
    );
  });
});

describe("Barbed Hide", () => {
  const held = (...grapples: readonly BattleGrappleLink[]) =>
    monstersTurn({ ...battle("barbed_devil"), grapples });

  test("pricks what the devil grapples and what grapples it, with one roll", () => {
    const state = held(
      grapple(monsterId, fighterId),
      grapple(goblinId, monsterId),
    );
    expect(offeredCommands(state)).toEqual(["resolveTraitTurnDamage"]);
    const { result, asked } = dealDamage(state, { dice: [5] });
    expect(asked).toMatchObject([
      {
        kind: "rolledDice",
        traitTurnDamage: {
          targetIds: [fighterId, goblinId],
          damage: { damageType: "piercing" },
        },
      },
    ]);
    const after = requireResolved(result).state;
    expect(hp(after, fighterId)).toBe(hp(state, fighterId) - 5);
    expect(hp(after, goblinId)).toBe(hp(state, goblinId) - 5);
    expect(offeredCommands(after)).toContain("endTurn");
    expect(currentActorId(endTurnOf(after, monsterId))).toBe(goblinId);
  });

  test("does nothing with no grapple, nor for one that begins later in the turn", () => {
    const state = held();
    expect(offeredCommands(state)).not.toContain("resolveTraitTurnDamage");
    const grappling = {
      ...state,
      grapples: [grapple(monsterId, fighterId)],
    };
    const reported = requireResolved(
      resolveBattleSubject({
        state: grappling,
        subject: { tag: "action", actorId: monsterId, action: "dodge" },
        fills: [],
      }),
    ).state;
    expect(offeredCommands(reported)).not.toContain("resolveTraitTurnDamage");
  });

  test("a grapple between two others doesn't matter", () => {
    expect(offeredCommands(held(grapple(goblinId, fighterId)))).not.toContain(
      "resolveTraitTurnDamage",
    );
  });
});

describe("the vampire's weaknesses", () => {
  const strengthCheck = (state: BattleState) =>
    abilityCheckRollModeContributions(state, monsterId, { ability: "str" });

  test.each(["vampire", "vampire_spawn"] as const)(
    "a %s that starts its turn in sunlight takes 20 Radiant damage",
    (name) => {
      const state = monstersTurn(battle(name));
      expect(offeredCommands(state)).toEqual(["resolveTraitTurnDamage"]);
      const { result, asked } = dealDamage(state, { inPlace: true });
      expect(asked).toMatchObject([
        {
          traitTurnDamageRequest: {
            kind: "creatureInHarmfulPlace",
            creatureId: monsterId,
            place: "sunlight",
          },
        },
      ]);
      const [hole] = asked;
      expect(Schema.decodeUnknownSync(BattleHoleSchema)(hole)).toEqual(hole);
      const after = requireResolved(result).state;
      expect(hp(after, monsterId)).toBe(hp(state, monsterId) - 20);
      // It is in sunlight for its rolls too.
      expect(
        combatantIsInLight(requireCombatant(after, monsterId), "sunlight"),
      ).toBe(true);
      expect(strengthCheck(after)).toMatchObject([{ mode: "disadvantage" }]);
    },
  );

  test("one that starts it in the shade takes none", () => {
    const state = monstersTurn(battle("vampire"));
    const after = dealt(state, { inPlace: false });
    expect(hp(after, monsterId)).toBe(hp(state, monsterId));
    expect(strengthCheck(after)).toEqual([]);
    expect(offeredCommands(after)).toContain("endTurn");
  });

  test("one that was in sunlight is asked again as each turn starts, and can have left it", () => {
    const burned = dealt(monstersTurn(battle("vampire_spawn")), {
      inPlace: true,
    });
    const nextTurn = [monsterId, goblinId, fighterId].reduce(
      endTurnOf,
      dealt(endTurnOf(burned, monsterId)),
    );
    expect(offeredCommands(nextTurn)).toEqual(["resolveTraitTurnDamage"]);

    const { result, asked } = dealDamage(nextTurn, { inPlace: false });
    expect(asked).toMatchObject([
      { traitTurnDamageRequest: { place: "sunlight" } },
    ]);
    const inTheShade = requireResolved(result).state;
    expect(hp(inTheShade, monsterId)).toBe(hp(burned, monsterId));
    expect(strengthCheck(burned)).not.toEqual([]);
    expect(strengthCheck(inTheShade)).toEqual([]);

    const inTheSun = dealt(nextTurn, { inPlace: true });
    expect(hp(inTheSun, monsterId)).toBe(hp(burned, monsterId) - 20);
  });

  test("a battle that opens with its turn asks before anything else", () => {
    const state = startBattleRight({
      battleId: battleId("battle:vampire-first"),
      combatants: [
        statBlockCreatureInit({
          combatantId: monsterId,
          statBlock: statBlock("vampire"),
          inLair: false,
          initiative: 25,
        }),
        characterSeed({ initiative: 20 }),
      ],
    });
    expect(offeredCommands(state)).toEqual(["resolveTraitTurnDamage"]);
  });

  test("one that ends its turn in running water takes 20 Acid damage", () => {
    const state = dealt(monstersTurn(battle("vampire_spawn")));
    const due = endTurnOf(state, monsterId);
    const { result, asked } = dealDamage(due, { inPlace: true });
    expect(asked).toMatchObject([
      { traitTurnDamageRequest: { place: "runningWater" } },
    ]);
    const after = requireResolved(result).state;
    expect(hp(after, monsterId)).toBe(hp(due, monsterId) - 20);
    expect(offeredCommands(after)).toEqual(["reportLightExposure", "endTurn"]);
    expect(currentActorId(endTurnOf(after, monsterId))).toBe(goblinId);
    const dry = dealt(due);
    expect(hp(dry, monsterId)).toBe(hp(due, monsterId));
  });

  test.each(["sunlight", "runningWater"] as const)(
    "one that %s destroys loses the rest of its turn",
    (place) => {
      const start = monstersTurn(battle("vampire", 15));
      const due =
        place === "sunlight" ? start : endTurnOf(dealt(start), monsterId);
      const after = dealt(due, { inPlace: true });
      expect(hp(after, monsterId)).toBe(0);
      expect(currentActorId(after)).toBe(goblinId);
      expect(after.interruptStack).toEqual([]);
    },
  );

  test("a Wall of Fire can still burn one whose turn's end dealt its damage", () => {
    const session = spellBattle({
      preparedSpells: [spellRecord("wall_of_fire")],
      spellSlots: [{ spellLevel: 4, count: 1 }],
      targetStatBlock: statBlock("vampire_spawn"),
    });
    const cast = spellAct({ session, spellId: "wall_of_fire", slotLevel: 4 });
    const { holeId } = requireHole(cast.initialHoles, "spellAreaChoice");
    const { state: walled } = requireResolved(
      resolveBattleSubject({
        state: session.state,
        subject: cast.subject,
        fills: [
          {
            kind: "spellAreaChoice",
            holeId,
            value: {
              kind: "anchoredPointOriginWallArea",
              areaId: battleAreaId("wall"),
              originAnchor: { kind: "tableSelectedPoint" },
            },
          },
        ],
      }),
    );
    const ofVampire = (state: BattleState, inPlace: boolean) =>
      dealt(state, { inPlace }, spellTargetId);
    const inTheShade = ofVampire(endTurnOf(walled, spellCasterId), false);
    const soaked = ofVampire(endTurnOf(inTheShade, spellTargetId), true);
    expect(hp(soaked, spellTargetId)).toBe(hp(walled, spellTargetId) - 20);

    const report = discoverBattleActCandidates(soaked).find(
      ({ subject }) =>
        subject.tag === "runtimeCommand" &&
        subject.command === "persistentAreaSaveDamageSave" &&
        subject.actorId === spellTargetId &&
        subject.areaMembershipTrigger.kind === "turnEndInArea",
    );
    if (report === undefined) throw new Error("Expected the wall's report.");
    const burned = requireResolved(
      resolveBattleSubject({
        state: soaked,
        subject: report.subject,
        fills: [
          damageRollFillWithGroups(
            requireHole(report.initialHoles, "rolledDice"),
            [[1, 1, 1, 1, 1]],
          ),
        ],
      }),
    ).state;
    expect(hp(burned, spellTargetId)).toBe(hp(soaked, spellTargetId) - 5);
    expect(currentActorId(endTurnOf(burned, spellTargetId))).not.toBe(
      spellTargetId,
    );
  });

  test("Sleet Storm's reports offered after a turn's end damage are taken", () => {
    const session = spellBattle({
      preparedSpells: [spellRecord("sleet_storm")],
      spellSlots: [{ spellLevel: 3, count: 1 }],
      targetStatBlock: statBlock("vampire_spawn"),
    });
    const cast = spellAct({ session, spellId: "sleet_storm", slotLevel: 3 });
    const { state: stormy } = requireResolved(
      resolveBattleSubject({
        state: session.state,
        subject: cast.subject,
        fills: [
          sleetStormAreaFill(requireHole(cast.initialHoles, "spellAreaChoice")),
        ],
      }),
    );
    const started = dealt(
      endTurnOf(stormy, spellCasterId),
      { inPlace: false },
      spellTargetId,
    );
    const soaked = dealt(
      endTurnOf(started, spellTargetId),
      { inPlace: true },
      spellTargetId,
    );
    const reports = discoverBattleActCandidates(soaked).filter(
      ({ subject }) =>
        subject.tag === "runtimeCommand" &&
        subject.command === "persistentAreaSaveCompositeSave",
    );
    expect(reports).not.toEqual([]);
    for (const { subject } of reports)
      expect(
        resolveBattleSubject({ state: soaked, subject, fills: [] }),
      ).toMatchObject({ tag: "needsHoles" });

    const entry = persistentAreaSaveCompositeSaveAct(
      soaked,
      spellTargetId,
      "entersArea",
    );
    const slipped = requireResolved(
      resolveBattleSubject({
        state: soaked,
        subject: entry.subject,
        fills: [
          singleTargetSavingThrowOutcomeFill(
            requireHole(entry.initialHoles, "savingThrowOutcome"),
            spellTargetId,
            false,
          ),
        ],
      }),
    ).state;
    expect(
      withDerivedConditions(requireCombatant(slipped, spellTargetId)),
    ).toMatchObject({ conditions: expect.objectContaining({ prone: true }) });
    expect(currentActorId(endTurnOf(slipped, spellTargetId))).not.toBe(
      spellTargetId,
    );
  });

  test("the damage asks for its Concentration", () => {
    const state = concentrating(
      monstersTurn(battle("vampire_spawn")),
      monsterId,
    );
    const { result, asked } = dealDamage(state, {
      inPlace: true,
      other: (hole) =>
        hole.kind === "concentrationSavingThrow"
          ? concentrationSavingThrowFill(hole, false)
          : undefined,
    });
    expect(asked.map(({ kind }) => kind)).toEqual([
      "targetSpatialFacts",
      "concentrationSavingThrow",
    ]);
    expect(
      requireCombatant(requireResolved(result).state, monsterId).concentration,
    ).toBeNull();
  });
});
