// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.SHORT_LIVED_EFFECT_ON_HIT
// RAW: .references/srd-5.2.1/monsters-A-Z.md, Ice Devil, "Ice Spear": "Until the
// end of its next turn, the target can't take a Bonus Action or Reaction, its
// Speed decreases by 10 feet, and it can move or take one action on its turn,
// not both."
import {
  canSpendAction,
  canSpendBonusAction,
  canSpendMovement,
} from "@dnd/shared-algebras/action-economy-algebra";
import { movementFeet } from "@dnd/shared/types";
import { describe, expect, test } from "vitest";

import { attackExecutionSelectionForOption } from "./battle-action-options.ts";
import { attackActionOptionsForActor } from "./battle-reducer/attack-damage-apply.ts";
import { effectiveWalkSpeed } from "./battle-reducer/movement-speed.ts";
import {
  attackRollFill,
  attackTargetFill,
  battleId,
  characterSeed,
  endTurn,
  fighterId,
  goblinId,
  movementFill,
  requireHole,
  requireResolved,
  resolveBattleSubject,
  startBattleRight,
} from "./battle-runtime.test-support.ts";
import {
  discoverBattleActCandidates,
  snapshotBattle,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";
import {
  afterMultiattack,
  battleAfterAttack,
  battleAfterOpportunityAttack,
  battleAfterReadiedAttack,
  battleWith,
  HIT,
  hpLost,
  MISS,
  monster,
  offeredActsRoundTrip,
  snapshotRoundTrip,
} from "./stat-block-attack-rider.test-support.ts";
import { extraAttackBattleUnitRef } from "./unit-profile-admission-feature-fixture.test-support.ts";

const HIT_WITH_DISADVANTAGE = { ...HIT, rollMode: "disadvantage" } as const;

const start = (options?: Parameters<typeof battleWith>[1]) =>
  battleWith("ice_devil", options);

const speared = (state: BattleState) =>
  battleAfterAttack({ state, attackName: "Ice Spear" });

const afterTurnOf = (state: BattleState, actorId: CombatantId) =>
  requireResolved(endTurn({ state, actorId })).state;

/** The target's next turn, once the spear hit it on the devil's. */
const limitedTurn = (options?: Parameters<typeof battleWith>[1]) =>
  afterTurnOf(speared(start(options)), goblinId);

const target = (state: BattleState) => {
  const combatant = state.combatants.get(fighterId);
  if (combatant === undefined) throw new Error("Expected the target.");
  return combatant;
};

const limits = (state: BattleState) =>
  target(state).activeEffects.filter(
    ({ kind }) => kind === "limitedToMoveOrAction",
  );

const speed = (state: BattleState) =>
  Number(effectiveWalkSpeed(state, target(state)));

/** What the creature whose turn it is can still do on it. */
const left = ({ currentTurnResources }: BattleState) => ({
  move: canSpendMovement(currentTurnResources),
  action: canSpendAction(currentTurnResources, "dodge"),
  bonusAction: canSpendBonusAction(currentTurnResources),
});
const EVERYTHING = { move: true, action: true, bonusAction: true };
const MOVE_OR_ACTION = { move: true, action: true, bonusAction: false };
const ONLY_MOVE = { move: true, action: false, bonusAction: false };
const NOTHING = { move: false, action: false, bonusAction: false };

const moveSubject = (actorId: CombatantId) =>
  ({
    tag: "runtimeCommand",
    actorId,
    command: "move",
  }) as const satisfies BattleSubject;

const moved = (state: BattleState, distanceFeet: number) => {
  const subject = moveSubject(fighterId);
  return requireResolved(
    resolveBattleSubject({
      state,
      subject,
      fills: [
        movementFill(
          requireHole(
            resolveBattleSubject({ state, subject, fills: [] }),
            "movement",
          ),
          { distanceFeet, provokedOpportunityAttacks: [] },
        ),
      ],
    }),
  ).state;
};

const dodged = (state: BattleState) =>
  requireResolved(
    resolveBattleSubject({
      state,
      subject: { tag: "action", actorId: fighterId, action: "dodge" },
      fills: [],
    }),
  ).state;

/** The devil's move out of the fighter's reach, with the attack it risks. */
const devilsProvokingMove = (state: BattleState) => {
  const subject = moveSubject(goblinId);
  return resolveBattleSubject({
    state,
    subject,
    fills: [
      movementFill(
        requireHole(
          resolveBattleSubject({ state, subject, fills: [] }),
          "movement",
        ),
        {
          distanceFeet: 5,
          provokedOpportunityAttacks: [
            {
              reactorId: fighterId,
              distanceFeet: movementFeet(5),
              ...fightersAttack(state),
            },
          ],
        },
      ),
    ],
  });
};

const fightersAttack = (state: BattleState) => {
  const option = attackActionOptionsForActor(state, fighterId)[0];
  if (option === undefined) throw new Error("Expected the fighter's attack.");
  return attackExecutionSelectionForOption(option);
};

const offersAttack = (state: BattleState) =>
  discoverBattleActCandidates(state).some(
    ({ subject }) => subject.tag === "action" && subject.action === "attack",
  );

/** The fighter's attack on the devil, which misses. */
const missedByFighter = (state: BattleState) => {
  const subject = {
    tag: "action",
    actorId: fighterId,
    action: "attack",
    ...fightersAttack(state),
  } as const satisfies BattleSubject;
  const target = attackTargetFill(
    requireHole(
      resolveBattleSubject({ state, subject, fills: [] }),
      "targetChoice",
    ),
    fighterId,
    goblinId,
  );
  const roll = attackRollFill(
    requireHole(
      resolveBattleSubject({ state, subject, fills: [target] }),
      "attackRoll",
    ),
    MISS,
  );
  return requireResolved(
    resolveBattleSubject({ state, subject, fills: [target, roll] }),
  ).state;
};

describe("battle runtime: a hit limits its target to its move or one action", () => {
  test("a hit does, a miss doesn't", () => {
    const missed = battleAfterAttack({
      state: start(),
      attackName: "Ice Spear",
      roll: MISS,
    });

    expect(hpLost(start(), speared(start()))).toBe(14 + 10);
    expect(limits(speared(start()))).toHaveLength(1);
    expect(speed(start()) - speed(speared(start()))).toBe(10);
    expect(limits(missed)).toEqual([]);
    expect(speed(missed)).toBe(speed(start()));
  });

  test("the devil's own turn isn't limited", () => {
    expect(left(speared(start()))).toEqual({
      move: true,
      action: false,
      bonusAction: true,
    });
  });

  test("a target that moves can't act, and can make its move in parts", () => {
    const turn = limitedTurn();
    expect(left(turn)).toEqual(MOVE_OR_ACTION);

    const walked = moved(turn, 5);
    expect(left(walked)).toEqual(ONLY_MOVE);
    expect(target(moved(walked, 10)).movementSpentFeet).toBe(15);
  });

  test("a target that acts can't move", () => {
    expect(left(dodged(limitedTurn()))).toEqual(NOTHING);
  });

  test("to the end of the target's next turn", () => {
    const after = afterTurnOf(limitedTurn(), fighterId);

    expect(limits(after)).toEqual([]);
    expect(speed(after)).toBe(speed(start()));
    expect(left(afterTurnOf(after, goblinId))).toEqual(EVERYTHING);
  });

  test("the target can't take a Reaction until then", () => {
    const nextRound = afterTurnOf(limitedTurn(), fighterId);

    expect(devilsProvokingMove(start()).tag).toBe("needsHoles");
    expect(devilsProvokingMove(speared(start())).tag).toBe("resolved");
    expect(devilsProvokingMove(nextRound).tag).toBe("needsHoles");
  });

  test("three hits limit it once, and each takes 10 feet of Speed", () => {
    const turnAfterHits = (hits: number) =>
      afterTurnOf(
        Array.from({ length: hits }).reduce<BattleState>(
          (state) =>
            speared({
              ...state,
              currentTurnResources: start().currentTurnResources,
            }),
          start(),
        ),
        goblinId,
      );

    expect(limits(turnAfterHits(3))).toHaveLength(1);
    expect(speed(start()) - speed(turnAfterHits(2))).toBe(20);
    expect(speed(turnAfterHits(3))).toBe(0);
    // With no Speed left it still has its action.
    expect(left(dodged(turnAfterHits(3)))).toEqual(NOTHING);
  });

  test("a Multiattack is one action, with all its attacks", () => {
    const attacking = afterMultiattack(limitedTurn({ target: "frost_giant" }));
    const shot = (state: BattleState) =>
      battleAfterAttack({
        state,
        attackName: "Great Bow",
        attackerId: fighterId,
        targetId: goblinId,
      });
    const twice = shot(shot(attacking));

    expect(left(attacking).move).toBe(false);
    // The devil is immune to the bow's Cold damage.
    expect(
      Number(attacking.combatants.get(goblinId)?.hp) -
        Number(twice.combatants.get(goblinId)?.hp),
    ).toBe(2 * 17);
    expect(left(twice)).toEqual(NOTHING);
  });

  test("an Attack action is one action, with its extra attack", () => {
    const state = afterTurnOf(
      speared(
        startBattleRight({
          battleId: battleId("ice-spear-extra-attack"),
          combatants: [
            monster("ice_devil", goblinId, 20),
            characterSeed({
              initiative: 10,
              currentHp: 200,
              maxHp: 200,
              classLevels: [{ className: "fighter", level: 5 }],
              characterUnitRefs: [extraAttackBattleUnitRef()],
            }),
          ],
        }),
      ),
      goblinId,
    );
    const once = missedByFighter(state);

    expect(left(once).move).toBe(false);
    expect(offersAttack(once)).toBe(true);
    expect(offersAttack(missedByFighter(once))).toBe(false);
  });
});

describe("battle runtime: a hit limits its target on the target's own turn", () => {
  const fightersTurn = () => afterTurnOf(start(), goblinId);

  test("one hit as it leaves makes its move, and can't act after it", () => {
    const hit = battleAfterOpportunityAttack(fightersTurn(), "Ice Spear");

    expect(target(hit).movementSpentFeet).toBe(5);
    expect(left(hit)).toEqual(ONLY_MOVE);
  });

  test("one that has acted is stopped where it was hit", () => {
    const hit = battleAfterOpportunityAttack(
      dodged(fightersTurn()),
      "Ice Spear",
      HIT_WITH_DISADVANTAGE,
    );

    expect(limits(hit)).toHaveLength(1);
    expect(target(hit).movementSpentFeet).toBe(0);
    expect(left(hit)).toEqual(NOTHING);
  });

  test("one that has moved and acted can do no more", () => {
    const hit = battleAfterReadiedAttack(
      dodged(moved(fightersTurn(), 5)),
      "Ice Spear",
      [],
      HIT_WITH_DISADVANTAGE,
    );

    expect(left(hit)).toEqual(NOTHING);
  });

  test("a Bonus Action before the hit costs neither its move nor its action", () => {
    const turn = fightersTurn();
    const hit = battleAfterReadiedAttack(
      {
        ...turn,
        currentTurnResources: {
          ...turn.currentTurnResources,
          currentHasBonusAction: false,
        },
      },
      "Ice Spear",
    );

    expect(left(hit)).toEqual(MOVE_OR_ACTION);
  });

  test("the limit lasts through its next turn", () => {
    const hit = battleAfterOpportunityAttack(fightersTurn(), "Ice Spear");
    const nextTurn = afterTurnOf(afterTurnOf(hit, fighterId), goblinId);

    expect(left(nextTurn)).toEqual(MOVE_OR_ACTION);
    expect(limits(afterTurnOf(nextTurn, fighterId))).toEqual([]);
  });

  test("the snapshot and the offered acts keep it", () => {
    const turn = moved(limitedTurn(), 5);

    expect(snapshotRoundTrip(turn)).toEqual(snapshotBattle(turn));
    expect(offeredActsRoundTrip(turn)).toEqual(
      discoverBattleActCandidates(turn),
    );
  });
});
