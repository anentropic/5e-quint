import { expect, test } from "vitest";
import { battleRuntimeSessionForTest } from "../../battle-runtime/src/battle-runtime-session.test-support.ts";
import {
  attackDamageDispositionFill,
  battleId,
  characterSeed,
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

test.each(["phase_spider", "gibbering_mouther"])(
  "a battle saved after the %s reduced its target to 0 Hit Points reopens",
  (statBlockId) => {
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
      attackName: "Bite",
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

    const reopened = requireSuccess(
      reopenedWithEffects(hit, (effect) => effect),
    );
    expect(reopened.battle.tag).toBe("activeBattle");
  },
);
