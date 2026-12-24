// What can damage a creature in a battle, each as one that is about to: spells
// that attack, areas that last, a walk through spikes and effects that wait for
// a turn to start or end. The caster is an Orc.
import { elapsedTimeTicks } from "@dnd/shared-algebras/elapsed-time-algebra";
import { movementFeet } from "@dnd/shared/types";
import type { StatBlockRecord } from "@dnd/surface/surface/types";
import { Match } from "effect";

import { battleStateWithAllocatedEffectForTest } from "./battle-effect-occurrence-allocation.test-support.ts";
import { battleRuntimeSessionForTest } from "./battle-runtime-session.test-support.ts";
import {
  attackDamageDispositionFill,
  attackRollFill,
  battleProcedureExecutionRefForTest,
  battleResolutionHolesForTest,
  concentrationSavingThrowFill,
  damageRollFillWithGroups,
  deathSavingThrowFill,
  endTurn,
  movementFill,
  requireResolved,
  resolveBattleSubject,
  supportedBattleUnitRef,
  targetFill,
  testMovementPath,
} from "./battle-runtime.test-support.ts";
import {
  type BattleFill,
  type BattleHole,
  type BattleRuntimeSession,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";
import {
  cloudkillUnitId,
  eldritchBlastUnitId,
  flamingSphereUnitId,
  insectPlagueUnitId,
  moonbeamUnitId,
  orcRelentlessEnduranceUnitId,
  scorchingRayUnitId,
  spellCasterId,
  spellTargetId,
  spikeGrowthAreaId,
  spikeGrowthUnitId,
  unitLibrary,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  requireCombatant,
  requireHole,
  requireResultHole,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  cloudkillAreaFill,
  cloudkillAreaHazardSaveAct,
  flamingSphereAreaFill,
  flamingSphereEndTurnAct,
  flamingSphereRamAct,
  flamingSphereRamMovementFill,
  insectPlagueAreaFill,
  insectPlagueAreaHazardSaveAct,
  moonbeamAreaFill,
  moonbeamEndTurnSaveAct,
  singleTargetSavingThrowOutcomeFill,
  spellAct,
  spikeGrowthAreaFill,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import { optionalProperty } from "./optional-property.ts";

type AreaHole = Extract<BattleHole, { readonly kind: "spellAreaChoice" }>;
export type Disposition = Parameters<typeof attackDamageDispositionFill>[1];

/** Damage about to be dealt to a creature, and the dice it is rolled on. */
export type Damage = {
  readonly state: BattleState;
  readonly subject: BattleSubject;
  readonly given?: readonly BattleFill[];
  readonly damagedId?: CombatantId;
  /** What an attack that deals it rolls, a hit that isn't critical if left out. */
  readonly attackRoll?: {
    readonly total: number;
    readonly naturalD20: number;
  };
  readonly dice: readonly number[];
};

type Answers = {
  readonly concentration: boolean;
  readonly disposition?: (
    hole: Extract<BattleHole, { readonly kind: "attackDamageDisposition" }>,
  ) => Disposition;
};

/** The target with no cover from it, which a rug's Blindsight asks about. */
const inPlainView = (
  fill: Extract<BattleFill, { readonly kind: "targetChoice" }>,
): BattleFill => ({
  ...fill,
  spatialFacts: (fill.spatialFacts ?? []).map((fact) =>
    fact.kind === "spellTarget"
      ? { ...fact, attackerCover: "none" as const }
      : fact,
  ),
});

/** Plays the damage to its end, answering each question as it is asked. */
export const played = (
  {
    state,
    subject,
    given = [],
    damagedId = spellTargetId,
    attackRoll = { total: 25, naturalD20: 15 },
    dice,
  }: Damage,
  { concentration, disposition }: Answers,
) => {
  const answer = (question: BattleHole): BattleFill =>
    Match.value(question).pipe(
      Match.discriminators("kind")({
        savingThrowOutcome: (hole): BattleFill =>
          singleTargetSavingThrowOutcomeFill(hole, damagedId, false),
        rolledDice: (hole): BattleFill =>
          damageRollFillWithGroups(hole, [dice]),
        attackRoll: (hole): BattleFill =>
          attackRollFill(hole, {
            ...attackRoll,
            ...(hole.rollMode === undefined ? {} : { rollMode: hole.rollMode }),
          }),
        targetChoice: (hole): BattleFill =>
          inPlainView(targetFill(hole, damagedId)),
        movableZoneRamMovement: (hole): BattleFill =>
          flamingSphereRamMovementFill(hole),
        persistentAreaSourceTurnTranslation: ({
          kind,
          holeId,
        }): BattleFill => ({
          kind,
          holeId,
          value: { affectedCombatantIdsInResolutionOrder: [damagedId] },
        }),
        concentrationSavingThrow: (hole): BattleFill =>
          concentrationSavingThrowFill(hole, concentration),
        // The Orc that fell starts its next turn with one.
        deathSavingThrow: (hole): BattleFill => deathSavingThrowFill(hole, 10),
        attackDamageDisposition: (hole): BattleFill =>
          attackDamageDispositionFill(
            hole,
            disposition?.(hole) ?? { kind: "ordinaryDamage" },
          ),
      }),
      Match.orElse((hole) => {
        throw new Error(`Unexpected question: ${hole.kind}.`);
      }),
    );
  const fills = [...given];
  const asked: BattleHole[] = [];
  for (;;) {
    const result = resolveBattleSubject({ state, subject, fills });
    if (result.tag !== "needsHoles")
      return { asked, after: requireResolved(result).state };
    // Each ray's target is a creature here, not an object.
    const holes = battleResolutionHolesForTest(result).filter(
      ({ kind }) => kind !== "objectTargetChoice",
    );
    asked.push(...holes);
    fills.push(...holes.map(answer));
    if (asked.length > 30) throw new Error("The questions don't end.");
  }
};

export const relentlessEndurance = {
  resources: [{ unit: unitLibrary.requireUnit(orcRelentlessEnduranceUnitId) }],
  characterUnitRefs: [
    supportedBattleUnitRef(
      unitLibrary.requireUnit(orcRelentlessEnduranceUnitId),
    ),
  ],
};

/** The Orc that casts, and the creature it damages. */
export type DamagedCreatures = {
  readonly casterHp: number;
  /** The damaged creature, a character with 100 Hit Points if left out. */
  readonly targetStatBlock?: StatBlockRecord;
  /** The battle's state before the spell is cast. */
  readonly prepared: (state: BattleState) => BattleState;
};

/** The Orc has warded the creature it damages with Warding Bond. */
export const wardedByOrcWith = (casterHp: number): DamagedCreatures => ({
  casterHp,
  prepared: (state) =>
    battleStateWithAllocatedEffectForTest({
      state,
      ownerId: spellTargetId,
      effect: {
        kind: "linkedDefenseResistanceDamageShare",
        sourceProcedureRef: battleProcedureExecutionRefForTest("warding-bond"),
        sourceCombatantId: spellCasterId,
        expiresAt: { kind: "duration", durationTicks: elapsedTimeTicks(100) },
      },
    }),
});

const orcsBattle = (
  spell: { readonly spellId: string; readonly slotLevel?: 2 | 5 },
  { casterHp, targetStatBlock, prepared }: DamagedCreatures,
): BattleRuntimeSession => {
  const record = spellRecord(spell.spellId);
  const session = spellBattle({
    ...(spell.slotLevel === undefined
      ? { cantrips: [record] }
      : {
          preparedSpells: [record],
          spellSlots: [{ spellLevel: spell.slotLevel, count: 1 }],
        }),
    casterClassLevels: [{ className: "wizard", level: 9 }],
    casterHp,
    casterMaxHp: 100,
    targetHp: 100,
    targetMaxHp: 100,
    casterResources: relentlessEndurance.resources,
    casterUnitRefs: relentlessEndurance.characterUnitRefs,
    ...optionalProperty("targetStatBlock", targetStatBlock),
  });
  return withState(session, prepared(session.state));
};

export const withState = (
  session: BattleRuntimeSession,
  state: BattleState,
): BattleRuntimeSession => battleRuntimeSessionForTest({ ...session, state });

/** The battle once the Orc has cast the area spell it concentrates on. */
const areaCast = (
  spellId: string,
  slotLevel: 2 | 5,
  areaFill: (hole: AreaHole) => BattleFill,
  creatures: DamagedCreatures,
): BattleRuntimeSession => {
  const session = orcsBattle({ spellId, slotLevel }, creatures);
  const act = spellAct({ session, spellId, slotLevel });
  const { state } = requireResolved(
    resolveBattleSubject({
      state: session.state,
      subject: act.subject,
      fills: [areaFill(requireHole(act.initialHoles, "spellAreaChoice"))],
    }),
  );
  return withState(session, state);
};

const targetsTurn = (session: BattleRuntimeSession): BattleRuntimeSession =>
  withState(
    session,
    requireResolved(endTurn({ state: session.state, actorId: spellCasterId }))
      .state,
  );

/** The Orc concentrating on a spell it cast earlier. */
const casterConcentrates = (state: BattleState): BattleState => ({
  ...state,
  combatants: new Map(state.combatants).set(spellCasterId, {
    ...requireCombatant(state, spellCasterId),
    concentration: {
      sourceProcedureRef: battleProcedureExecutionRefForTest("earlier-spell"),
      effectKind: "spellEffect",
    },
  }),
});

export const rays = (
  spell: { readonly spellId: string; readonly slotLevel?: 2 },
  dice: readonly number[],
  creatures: DamagedCreatures,
): Damage => {
  const session = orcsBattle(spell, creatures);
  return {
    state: casterConcentrates(session.state),
    subject: spellAct({ session, ...spell }).subject,
    dice,
  };
};

const spikeGrowthWalk = (creatures: DamagedCreatures): Damage => {
  const { state } = targetsTurn(
    areaCast(spikeGrowthUnitId, 2, spikeGrowthAreaFill, creatures),
  );
  const hazard = requireCombatant(state, spellCasterId).activeEffects.find(
    (effect) => effect.kind === "areaMovementDistanceDamage",
  );
  if (hazard === undefined) throw new Error("Expected the spikes.");
  const subject = {
    tag: "runtimeCommand",
    actorId: spellTargetId,
    command: "move",
  } as const satisfies BattleSubject;
  const distanceFeet = 5;
  const walk = movementFill(
    requireResultHole(
      resolveBattleSubject({ state, subject, fills: [] }),
      "movement",
    ),
    {
      path: testMovementPath({
        distanceFeet,
        activity: "ordinary",
        difficultTerrain: "areaDifficultTerrain",
      }),
      provokedOpportunityAttacks: [],
      areaDifficultTerrain: {
        kind: "areaDifficultTerrain",
        sources: [
          {
            kind: "areaMovementDistanceDamage",
            effectRef: hazard.effectRef,
            sourceCombatantId: spellCasterId,
            sourceProcedureRef: hazard.sourceProcedureRef,
            areaId: spikeGrowthAreaId,
            damageDistanceFeet: movementFeet(distanceFeet),
          },
        ],
      },
    },
  );
  return { state, subject, given: [walk], dice: [4, 4] };
};

/** Damage from an effect on the target as a turn ends. */
const turnEnds = (
  actorId: CombatantId,
  creatures: DamagedCreatures,
  dice: readonly number[],
  effectOn: (
    state: BattleState,
  ) => Parameters<typeof battleStateWithAllocatedEffectForTest>[0]["effect"],
): Damage => {
  const session = orcsBattle({ spellId: eldritchBlastUnitId }, creatures);
  const { state } = actorId === spellCasterId ? session : targetsTurn(session);
  return {
    state: battleStateWithAllocatedEffectForTest({
      state: casterConcentrates(state),
      ownerId: spellTargetId,
      effect: effectOn(state),
    }),
    subject: { tag: "runtimeCommand", actorId, command: "endTurn" },
    dice,
  };
};

/** Each source of damage, by its name in a test's title. */
export const DAMAGE_SOURCES: Readonly<
  Record<string, (creatures: DamagedCreatures) => Damage>
> = {
  Moonbeam: (creatures) => {
    const session = targetsTurn(
      areaCast(moonbeamUnitId, 2, moonbeamAreaFill, creatures),
    );
    return {
      state: session.state,
      subject: moonbeamEndTurnSaveAct(session).subject,
      dice: [10, 10],
    };
  },
  "Flaming Sphere at the end of a turn": (creatures) => {
    const session = targetsTurn(
      areaCast(flamingSphereUnitId, 2, flamingSphereAreaFill, creatures),
    );
    return {
      state: session.state,
      subject: flamingSphereEndTurnAct(session).subject,
      dice: [6, 6],
    };
  },
  "Flaming Sphere's ram": (creatures) => {
    const session = areaCast(
      flamingSphereUnitId,
      2,
      flamingSphereAreaFill,
      creatures,
    );
    return {
      state: session.state,
      subject: flamingSphereRamAct(session).subject,
      dice: [6, 6],
    };
  },
  Cloudkill: (creatures) => {
    const session = targetsTurn(
      areaCast(cloudkillUnitId, 5, cloudkillAreaFill, creatures),
    );
    return {
      state: session.state,
      subject: cloudkillAreaHazardSaveAct(
        session,
        spellTargetId,
        "endsTurnInArea",
      ).subject,
      dice: [8, 8, 8, 8, 8],
    };
  },
  "Cloudkill, as it moves,": (creatures) => ({
    state: targetsTurn(
      areaCast(cloudkillUnitId, 5, cloudkillAreaFill, creatures),
    ).state,
    subject: {
      tag: "runtimeCommand",
      actorId: spellTargetId,
      command: "endTurn",
    },
    dice: [8, 8, 8, 8, 8],
  }),
  "Insect Plague": (creatures) => {
    const session = targetsTurn(
      areaCast(insectPlagueUnitId, 5, insectPlagueAreaFill, creatures),
    );
    return {
      state: session.state,
      subject: insectPlagueAreaHazardSaveAct(
        session,
        spellTargetId,
        "endsTurnInArea",
      ).subject,
      dice: [10, 10, 10, 10],
    };
  },
  "Spike Growth": spikeGrowthWalk,
  "Burning, as its turn starts,": (creatures) =>
    turnEnds(spellCasterId, creatures, [4], () => ({
      kind: "burning",
      sourceProcedureRef: battleProcedureExecutionRefForTest("fire-source"),
      sourceCombatantId: spellTargetId,
      outlivesSource: true,
      expiresAt: { kind: "untilExtinguished" },
    })),
  "Acid Arrow, as its turn ends,": (creatures) =>
    turnEnds(spellTargetId, creatures, [4, 4], ({ initiative: { round } }) => ({
      kind: "spellTurnEndDamage",
      sourceProcedureRef: battleProcedureExecutionRefForTest("acid-source"),
      sourceCombatantId: spellCasterId,
      damage: { expr: { dice: 2, dieSize: 4 }, damageType: "acid" },
      castOn: { actorId: spellCasterId, round },
      expiresAt: { kind: "endOfTurn", combatantId: spellTargetId, round },
    })),
  "Eldritch Blast": (creatures) =>
    rays({ spellId: eldritchBlastUnitId }, [10], creatures),
  "Scorching Ray": (creatures) =>
    rays({ spellId: scorchingRayUnitId, slotLevel: 2 }, [6, 6], creatures),
};
