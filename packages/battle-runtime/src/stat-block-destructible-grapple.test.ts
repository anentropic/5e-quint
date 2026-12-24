// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.DESTRUCTIBLE_GRAPPLING_PART
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Roper, "Tentacle". The readings
// of it are in ASSUMPTIONS.md A162.
import { armorClass } from "@dnd/shared-algebras/armor-class-algebra";
import { statBlockId } from "@dnd/shared/game-facts";
import { classLevel, Hp } from "@dnd/shared/types";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import { Result } from "effect";
import { describe, expect, test } from "vitest";

import { attackActionOptionsForActor } from "./battle-reducer/attack-damage-apply.ts";
import {
  battleAfterConditionRemoval,
  battleAfterEndingConditionContributions,
} from "./battle-reducer/spell-condition-effects-helpers.ts";
import { battleRuntimeSessionForTest } from "./battle-runtime-session.test-support.ts";
import {
  battleObjectId,
  characterSeed,
  endTurn,
  fighterAttackSubject,
  fighterId,
  goblinId,
  requireHole,
  requireResolved,
  resolveBattleSubject,
  startBattleRight,
  statBlockCatalog,
  supportedBattleUnitRef,
  unitLibrary,
} from "./battle-runtime.test-support.ts";
import { battleId } from "./identity.ts";
import {
  combatantId,
  discoverBattleActCandidates,
  snapshotBattle,
  type AvailableBattleAct,
  type BattleFill,
  type BattleRuntimeSession,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";
import {
  attackSubject,
  attackTargetHole,
  battleAfterAttack,
  battleAfterOpportunityAttack,
  battleAfterReadiedAttack,
  battleSessionWith,
  battleWith,
  combatantHasCondition,
  concentrates,
  concentrating,
  CRITICAL_HIT,
  hpLost,
  MISS,
  monster,
  offeredActsRoundTrip,
  readBack,
  rolledAttack,
  snapshotRoundTrip,
  withImmunityTo,
} from "./stat-block-attack-rider.test-support.ts";
import {
  lesserRestorationUnitId,
  protectionFromPoisonUnitId,
  spellCasterId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  bonusSpellAct,
  spellAct,
  spellConditionChoiceFill,
  spellTargetFill,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import {
  requireCombatant,
  requireHole as requireInitialHole,
} from "./unit-profile-admission-creature-fixture.test-support.ts";

const TENTACLE = "Tentacle";

const goblins = [2, 3, 4, 5, 6, 7, 8].map((ordinal) =>
  combatantId(`target-${ordinal}`),
);
const roper = (others: readonly CombatantId[] = []): BattleState =>
  battleWith("roper", {
    others: others.map((id) => monster("goblin_warrior", id, 5)),
  });

/** One Tentacle hit for each target, on the same turn of the roper. */
const holding = (
  targets: readonly CombatantId[],
  start: BattleState = roper(targets.filter((id) => id !== fighterId)),
): BattleState =>
  targets.reduce((state, targetId) => {
    const hit = battleAfterAttack({ state, attackName: TENTACLE, targetId });
    return { ...hit, currentTurnResources: state.currentTurnResources };
  }, start);

const destroyed = (
  state: BattleState,
  targetId: CombatantId = fighterId,
  actorId: CombatantId = goblinId,
) =>
  resolveBattleSubject({
    state,
    subject: {
      tag: "runtimeCommand",
      actorId,
      command: "destroyGrapplingPart",
      targetId,
    },
    fills: [],
  });

const afterDestroyed = (state: BattleState, targetId?: CombatantId) =>
  requireResolved(destroyed(state, targetId)).state;

const offersOfDestruction = (state: BattleState) =>
  discoverBattleActCandidates(state).flatMap(({ subject }) =>
    subject.tag === "runtimeCommand" &&
    subject.command === "destroyGrapplingPart"
      ? [subject.targetId]
      : [],
  );

const freeTentacleDestroyed = (
  state: BattleState,
  grapplerId: CombatantId = goblinId,
) =>
  resolveBattleSubject({
    state,
    subject: {
      tag: "runtimeCommand",
      actorId: goblinId,
      command: "destroyFreeGrapplingPart",
      grapplerId,
    },
    fills: [],
  });

const afterFreeTentaclesDestroyed = (state: BattleState, count: number) =>
  Array.from({ length: count }).reduce<BattleState>(
    (battle) => requireResolved(freeTentacleDestroyed(battle)).state,
    state,
  );

const offersOfFreeDestruction = (state: BattleState) =>
  discoverBattleActCandidates(state).flatMap(({ subject }) =>
    subject.tag === "runtimeCommand" &&
    subject.command === "destroyFreeGrapplingPart"
      ? [subject.grapplerId]
      : [],
  );

const offeredTargets = (state: BattleState) =>
  attackTargetHole(state, TENTACLE).choices;

const heldCreatures = (state: BattleState) =>
  state.grapples.map(({ targetId }) => targetId);

const expectHeldAndPoisoned = (state: BattleState) => {
  expect(heldCreatures(state)).toEqual([fighterId]);
  expect(combatantHasCondition(state, "grappled")).toBe(true);
  expect(combatantHasCondition(state, "poisoned")).toBe(true);
};

const expectFree = (state: BattleState) => {
  expect(heldCreatures(state)).toEqual([]);
  expect(combatantHasCondition(state, "grappled")).toBe(false);
  expect(combatantHasCondition(state, "poisoned")).toBe(false);
};

const afterTurnOf = (state: BattleState, actorId: CombatantId) =>
  requireResolved(endTurn({ state, actorId })).state;

describe("battle runtime: a Stat Block attack whose hit only grapples", () => {
  test("the roper's Tentacle holds its target Poisoned and deals no damage", () => {
    const state = roper();
    const after = battleAfterAttack({ state, attackName: TENTACLE });

    expectHeldAndPoisoned(after);
    expect(hpLost(state, after)).toBe(0);
    expect(after.grapples).toEqual([
      {
        grapplerId: goblinId,
        targetId: fighterId,
        escapeDc: 14,
        reachFeet: 60,
        attackProcedureRef: attackSubject(state, TENTACLE).procedureRef,
        conditionWhileGrappled: "poisoned",
        destructiblePart: {
          armorClass: 20,
          hitPoints: 10,
          damageImmunities: ["poison", "psychic"],
        },
      },
    ]);
    expect(snapshotRoundTrip(after)).toEqual(snapshotBattle(after));
  });

  test("a Critical Hit has no damage dice to roll either", () => {
    const state = roper();
    const { result } = rolledAttack({
      state,
      attackName: TENTACLE,
      roll: CRITICAL_HIT,
    });

    const after = requireResolved(result).state;
    expect(hpLost(state, after)).toBe(0);
    expectHeldAndPoisoned(after);
  });

  test("a miss does nothing", () => {
    expectFree(
      battleAfterAttack({
        state: roper(),
        attackName: TENTACLE,
        roll: MISS,
      }),
    );
  });

  test("the hit doesn't test the target's Concentration", () => {
    const after = battleAfterAttack({
      state: concentrating(roper(), TENTACLE),
      attackName: TENTACLE,
    });

    expectHeldAndPoisoned(after);
    expect(concentrates(after)).toBe(true);
  });

  test("an Opportunity Attack and a readied attack hold the target too", () => {
    const fightersTurn = afterTurnOf(roper(), goblinId);

    expectHeldAndPoisoned(battleAfterOpportunityAttack(fightersTurn, TENTACLE));
    expectHeldAndPoisoned(battleAfterReadiedAttack(fightersTurn, TENTACLE));
  });

  test("a target immune to Grappled isn't Poisoned", () => {
    expectFree(
      battleAfterAttack({
        state: withImmunityTo(roper(), TENTACLE, "grappled"),
        attackName: TENTACLE,
      }),
    );
  });

  test("a target immune to Poisoned is only held", () => {
    const after = battleAfterAttack({
      state: withImmunityTo(roper(), TENTACLE, "poisoned"),
      attackName: TENTACLE,
    });

    expect(combatantHasCondition(after, "grappled")).toBe(true);
    expect(combatantHasCondition(after, "poisoned")).toBe(false);
  });
});

/** A caster on its turn, held by a roper's tentacle. */
const heldCaster = (spellId: string) => {
  const battle = spellBattle({
    preparedSpells: [spellRecord(spellId)],
    spellSlots: [{ spellLevel: 2, count: 1 }],
    targetStatBlock: assertStatBlockForTest(
      statBlockCatalog,
      statBlockId("stat_block_roper"),
    ),
  });
  const [link] = holding([fighterId]).grapples;
  const tentacle = attackActionOptionsForActor(
    battle.state,
    spellTargetId,
  ).find(
    (option) =>
      option.kind === "statBlockAttack" &&
      option.attack.onHit.grappleRider !== undefined,
  );
  if (link === undefined || tentacle?.kind !== "statBlockAttack") {
    throw new Error("Expected the Tentacle's grapple.");
  }
  const state: BattleState = {
    ...battle.state,
    grapples: [
      {
        ...link,
        attackProcedureRef: tentacle.procedureRef,
        grapplerId: spellTargetId,
        targetId: spellCasterId,
      },
    ],
  };
  return battleRuntimeSessionForTest({ ...battle, state });
};

const afterCastingOnItself = (
  { state }: BattleRuntimeSession,
  spellId: string,
  { subject, initialHoles }: AvailableBattleAct,
) => {
  const target = spellTargetFill(
    requireInitialHole(initialHoles, "targetChoice"),
    spellId,
    spellCasterId,
    spellCasterId,
  );
  const condition = initialHoles
    .filter((hole) => hole.kind === "conditionChoice")
    .map((hole) => spellConditionChoiceFill(hole, "poisoned"));
  return requireResolved(
    resolveBattleSubject({ state, subject, fills: [target, ...condition] }),
  ).state;
};

describe("battle runtime: ending the condition a grapple gives", () => {
  test.each([
    [
      "Lesser Restoration",
      lesserRestorationUnitId,
      (session: BattleRuntimeSession) =>
        bonusSpellAct({ session, spellId: lesserRestorationUnitId }),
    ],
    [
      "Protection from Poison",
      protectionFromPoisonUnitId,
      (session: BattleRuntimeSession) =>
        spellAct({ session, spellId: protectionFromPoisonUnitId }),
    ],
  ])("%s leaves the creature only Grappled", (_name, spellId, act) => {
    const session = heldCaster(spellId);
    const after = afterCastingOnItself(session, spellId, act(session));

    expect(
      combatantHasCondition(session.state, "poisoned", spellCasterId),
    ).toBe(true);
    expect(combatantHasCondition(after, "poisoned", spellCasterId)).toBe(false);
    expect(combatantHasCondition(after, "grappled", spellCasterId)).toBe(true);
  });

  test.each([
    [
      "a spell or feature that removes it",
      (state: BattleState) =>
        battleAfterConditionRemoval(state, fighterId, "poisoned"),
    ],
    [
      "an effect that ends several conditions",
      (state: BattleState) =>
        battleAfterEndingConditionContributions(state, fighterId, [
          "charmed",
          "poisoned",
        ]),
    ],
  ])("%s leaves the grapple", (_how, end) => {
    const after = end(holding([fighterId]));

    expect(combatantHasCondition(after, "poisoned")).toBe(false);
    expect(combatantHasCondition(after, "grappled")).toBe(true);
    expect(offersOfDestruction(after)).toEqual([fighterId]);
  });

  test("ending another condition, or another creature's, leaves it Poisoned", () => {
    const [other] = goblins;
    if (other === undefined) throw new Error("Expected another target.");
    const held = holding([fighterId, other]);

    expect(
      battleAfterConditionRemoval(held, fighterId, "blinded").grapples,
    ).toEqual(held.grapples);
    const after = battleAfterConditionRemoval(held, other, "poisoned");
    expect(combatantHasCondition(after, "poisoned")).toBe(true);
    expect(combatantHasCondition(after, "poisoned", other)).toBe(false);
  });
});

describe("battle runtime: Self-Restoration in a grapple", () => {
  const heldMonk = () =>
    afterTurnOf(
      holding(
        [fighterId],
        startBattleRight({
          battleId: battleId("held-monk"),
          combatants: [
            monster("roper", goblinId, 20),
            characterSeed({
              initiative: 10,
              classLevels: [{ className: "monk", level: classLevel(10) }],
              characterUnitRefs: [
                supportedBattleUnitRef(
                  unitLibrary.requireUnit("monk_self_restoration"),
                ),
              ],
            }),
          ],
        }),
      ),
      goblinId,
    );
  const endMonksTurn = (state: BattleState, ...fills: BattleFill[]) =>
    endTurn({ state, actorId: fighterId, fills });

  test("a Monk ends the Poisoned condition and stays Grappled", () => {
    const held = heldMonk();
    const choice = requireHole(endMonksTurn(held), "selfRestorationChoice");

    expect(choice.conditions).toEqual(["poisoned"]);
    const after = requireResolved(
      endMonksTurn(held, {
        kind: "selfRestorationChoice",
        holeId: choice.holeId,
        value: { kind: "remove", condition: "poisoned" },
      }),
    ).state;
    expect(combatantHasCondition(after, "poisoned")).toBe(false);
    expect(combatantHasCondition(after, "grappled")).toBe(true);
  });

  test("a Monk who declines stays Poisoned", () => {
    const held = heldMonk();
    const { holeId } = requireHole(endMonksTurn(held), "selfRestorationChoice");

    expectHeldAndPoisoned(
      requireResolved(
        endMonksTurn(held, {
          kind: "selfRestorationChoice",
          holeId,
          value: { kind: "decline" },
        }),
      ).state,
    );
  });
});

describe("battle runtime: a body part that can be destroyed", () => {
  test("destroying it frees the creature and doesn't hurt the roper", () => {
    const held = holding([fighterId]);
    const freed = afterDestroyed(held);

    expect(offersOfDestruction(held)).toEqual([fighterId]);
    expectFree(freed);
    expect(offersOfDestruction(freed)).toEqual([]);
    expect(requireCombatant(freed, goblinId).hp).toBe(
      requireCombatant(held, goblinId).hp,
    );
    expect(freed.currentTurnResources).toEqual(held.currentTurnResources);
  });

  test("the act and the battle after it read back unchanged", () => {
    const held = holding([fighterId]);

    expect(offeredActsRoundTrip(held).map(({ subject }) => subject)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: "destroyGrapplingPart",
          targetId: fighterId,
        }),
      ]),
    );
    const freed = afterDestroyed(held);
    expect(snapshotRoundTrip(freed)).toEqual(snapshotBattle(freed));
  });

  test("the creature it holds attacks it as an object, and then reports it", () => {
    const turn = afterTurnOf(holding([fighterId]), goblinId);
    const subject: BattleSubject = fighterAttackSubject(turn);
    const objectId = battleObjectId("roper-tentacle");
    const target: BattleFill = {
      kind: "objectTargetChoice",
      holeId: requireHole(
        resolveBattleSubject({ state: turn, subject, fills: [] }),
        "targetChoice",
      ).holeId,
      value: objectId,
      spatialFacts: [
        {
          kind: "attackObjectTarget",
          actorId: fighterId,
          objectId,
          range: { kind: "meleeReach" },
          attackerCanSeeObject: true,
          cover: "none",
          armorClass: armorClass(20),
          damageDisposition: { kind: "hitPoints", hitPoints: Hp(10) },
        },
      ],
    };
    const roll = requireHole(
      resolveBattleSubject({ state: turn, subject, fills: [target] }),
      "attackRoll",
    );

    // The fighter is Poisoned.
    expect(roll.rollMode).toBe("disadvantage");
    expectFree(requireResolved(destroyed(turn, fighterId, fighterId)).state);
  });

  test("a creature can escape or be let go, which destroys nothing", () => {
    const held = holding([fighterId]);
    const released = requireResolved(
      resolveBattleSubject({
        state: held,
        subject: {
          tag: "runtimeCommand",
          actorId: goblinId,
          command: "releaseGrapple",
          targetId: fighterId,
        },
        fills: [],
      }),
    ).state;

    expectFree(released);
    expect(requireCombatant(released, goblinId).activeEffects).toEqual([]);
  });

  test("it is refused when no such part holds the creature, and takes no fills", () => {
    const held = holding([fighterId]);
    const crocodile = battleAfterAttack({
      state: battleWith("crocodile"),
      attackName: "Bite",
    });

    for (const state of [roper(), crocodile, afterDestroyed(held)]) {
      expect(offersOfDestruction(state)).toEqual([]);
      expect(destroyed(state)).toMatchObject({
        tag: "invalid",
        reason: "staleSubject",
      });
    }
    const { holeId } = attackTargetHole(roper(), TENTACLE);
    expect(
      resolveBattleSubject({
        state: held,
        subject: {
          tag: "runtimeCommand",
          actorId: goblinId,
          command: "destroyGrapplingPart",
          targetId: fighterId,
        },
        fills: [{ kind: "targetChoice", holeId, value: fighterId }],
      }),
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
  });
});

describe("battle runtime: the roper's six tentacles", () => {
  const six = [fighterId, ...goblins.slice(0, 5)];
  const [seventh] = goblins.slice(5);
  if (seventh === undefined) throw new Error("Expected a seventh target.");
  const full = () => holding(six, roper(goblins.slice(0, 6)));

  test("they hold six creatures, and then attack only those", () => {
    const offered = offeredTargets(full());

    expect(offered).toHaveLength(6);
    expect(offered).toEqual(expect.arrayContaining(six));
  });

  test("a destroyed one can't take hold of anyone until the roper's next turn starts", () => {
    const [other] = goblins;
    if (other === undefined) throw new Error("Expected another target.");
    const once = afterDestroyed(full());
    const twice = afterDestroyed(once, other);

    // Five hold, one is gone: only the five can be attacked.
    expect(offeredTargets(once)).toHaveLength(5);
    expect(offeredTargets(once)).not.toContain(fighterId);
    expect(offeredTargets(twice)).toHaveLength(4);

    const regrown = [goblinId, fighterId, ...goblins.slice(0, 6)].reduce(
      afterTurnOf,
      twice,
    );
    expect(heldCreatures(regrown)).toEqual(goblins.slice(1, 5));
    expect(offeredTargets(regrown)).toEqual(
      expect.arrayContaining([fighterId, seventh, ...goblins.slice(0, 5)]),
    );
    expect(requireCombatant(regrown, goblinId).activeEffects).toEqual([]);
  });

  test("a free one can be destroyed too, which frees nobody", () => {
    const held = holding([fighterId]);
    const after = afterFreeTentaclesDestroyed(held, 1);

    expect(offersOfFreeDestruction(held)).toEqual([goblinId]);
    expectHeldAndPoisoned(after);
    expect(requireCombatant(after, goblinId).hp).toBe(
      requireCombatant(held, goblinId).hp,
    );
    expect(after.currentTurnResources).toEqual(held.currentTurnResources);
    expect(snapshotRoundTrip(after)).toEqual(snapshotBattle(after));
    expect(offeredActsRoundTrip(held).map(({ subject }) => subject)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: "destroyFreeGrapplingPart",
          grapplerId: goblinId,
        }),
      ]),
    );
  });

  test("with every free one destroyed it attacks only the creature it holds, until they regrow", () => {
    const [other] = goblins;
    if (other === undefined) throw new Error("Expected another target.");
    const after = afterFreeTentaclesDestroyed(
      holding([fighterId], roper([other])),
      5,
    );

    expect(offeredTargets(after)).toEqual([fighterId]);
    expect(offersOfFreeDestruction(after)).toEqual([]);
    expect(offersOfDestruction(after)).toEqual([fighterId]);

    const regrown = [goblinId, fighterId, other].reduce(afterTurnOf, after);
    expect(offeredTargets(regrown)).toEqual(
      expect.arrayContaining([fighterId, other]),
    );
    expect(offersOfFreeDestruction(regrown)).toEqual([goblinId]);
  });

  test("no free one is offered or destroyed when all are holding or gone", () => {
    for (const state of [
      full(),
      afterFreeTentaclesDestroyed(roper(), 6),
      battleWith("crocodile"),
    ]) {
      expect(offersOfFreeDestruction(state)).toEqual([]);
      expect(freeTentacleDestroyed(state)).toMatchObject({
        tag: "invalid",
        reason: "staleSubject",
      });
    }
    expect(freeTentacleDestroyed(roper(), fighterId)).toMatchObject({
      tag: "invalid",
      reason: "staleSubject",
    });
  });

  test("the report about a free one takes no fills", () => {
    const { holeId } = attackTargetHole(roper(), TENTACLE);

    expect(
      resolveBattleSubject({
        state: roper(),
        subject: {
          tag: "runtimeCommand",
          actorId: goblinId,
          command: "destroyFreeGrapplingPart",
          grapplerId: goblinId,
        },
        fills: [{ kind: "targetChoice", holeId, value: fighterId }],
      }),
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
  });

  test("with tentacles to spare the roper can take hold again", () => {
    const freed = afterDestroyed(holding([fighterId]));

    expect(offeredTargets(freed)).toContain(fighterId);
    expectHeldAndPoisoned(holding([fighterId], freed));
  });
});

describe("battle runtime: a saved battle with the roper's tentacles", () => {
  const [other] = goblins;
  if (other === undefined) throw new Error("Expected another target.");
  const session = battleSessionWith("roper", {
    others: [monster("goblin_warrior", other, 5)],
  });
  const held = holding([fighterId], session.state);
  const poisonedEnded = battleAfterConditionRemoval(
    held,
    fighterId,
    "poisoned",
  );

  test.each([
    ["holding a Poisoned creature", held],
    ["holding a creature that is no longer Poisoned", poisonedEnded],
    [
      "with five destroyed and one holding",
      afterFreeTentaclesDestroyed(held, 5),
    ],
  ])("reads back %s", (_when, state) => {
    const restored = Result.getOrThrow(readBack(session, state));

    expect(restored.grapples).toEqual(state.grapples);
    expect(offeredTargets(restored)).toEqual(offeredTargets(state));
  });

  test("is refused when more tentacles hold or are destroyed than it has", () => {
    const { grapples } = holding([fighterId, other], session.state);
    const state = { ...afterFreeTentaclesDestroyed(held, 5), grapples };

    expect(Result.isFailure(readBack(session, state))).toBe(true);
  });

  test("is refused with a grapple whose tentacle can't be destroyed", () => {
    const grapples = held.grapples.map((link) => {
      if (!("attackProcedureRef" in link)) return link;
      const { destructiblePart: _part, ...indestructible } = link;
      return indestructible;
    });

    expect(Result.isFailure(readBack(session, { ...held, grapples }))).toBe(
      true,
    );
  });
});
