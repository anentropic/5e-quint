import { expect, test } from "vitest";
import { battleRuntimeSessionForTest } from "../../battle-runtime/src/battle-runtime-session.test-support.ts";
import {
  attackDamageDispositionFill,
  battleId,
  characterSeed,
  fighterId,
  goblinId,
  requireHole,
  requireResolved,
  resolveBattleSubject,
  startBattleSessionRight,
} from "../../battle-runtime/src/battle-runtime.test-support.ts";
import {
  monster,
  rolledAttack,
} from "../../battle-runtime/src/stat-block-attack-rider.test-support.ts";
import {
  reopenedWithEffects,
  requireSuccess,
} from "./continuation-saved-effect.test-support.ts";

test.each([
  [
    "phase_spider",
    "Bite",
    {
      zeroHpLifecycle: { deathSaves: { tag: "stable" } },
      activeEffects: [
        { end: { kind: "dependentCondition", endsOnDamage: false } },
      ],
    },
  ],
  [
    "gibbering_mouther",
    "Bite",
    { zeroHpLifecycle: { deathSaves: { tag: "dead" } }, bodyLost: "absorbed" },
  ],
  [
    "mummy",
    "Rotting Fist",
    {
      zeroHpLifecycle: { deathSaves: { tag: "dead" } },
      bodyLost: "turnedToDust",
      curses: [{ longRest: "keepsHitPointMaximumReduced" }],
    },
  ],
])(
  "a battle saved after the %s reduced its target to 0 Hit Points reopens unchanged",
  (statBlockId, attackName, expected) => {
    const session = startBattleSessionRight({
      battleId: battleId("saved-zero-hit-points-on-hit"),
      combatants: [
        monster(statBlockId, goblinId, 20),
        characterSeed({ initiative: 10, currentHp: 5, maxHp: 50 }),
      ],
    });
    const { state } = session;
    const { subject, fills, result } = rolledAttack({
      state,
      attackName,
      notation: "static",
    });
    const hole = requireHole(result, "attackDamageDisposition");
    const [ordinaryDamage] = hole.choices;
    expect(ordinaryDamage.kind).toBe("ordinaryDamage");
    const hit = battleRuntimeSessionForTest({
      ...session,
      state: requireResolved(
        resolveBattleSubject({
          state,
          subject,
          fills: [...fills, attackDamageDispositionFill(hole, ordinaryDamage)],
        }),
      ).state,
    });

    const { battle } = requireSuccess(
      reopenedWithEffects(hit, (effect) => effect),
    );
    if (battle.tag !== "activeBattle") throw new Error("Expected a battle.");
    const target = battle.battle.sessions[0]?.state.combatants.get(fighterId);
    expect(target).toEqual(hit.state.combatants.get(fighterId));
    expect(target).toMatchObject({ hp: 0, ...expected });
  },
);
