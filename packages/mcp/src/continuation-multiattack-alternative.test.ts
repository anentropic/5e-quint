import { expect, test } from "vitest";
import { battleRuntimeSessionForTest } from "../../battle-runtime/src/battle-runtime-session.test-support.ts";
import {
  battleId,
  characterSeed,
  goblinId,
  startBattleSessionRight,
} from "../../battle-runtime/src/battle-runtime.test-support.ts";
import {
  afterMultiattack,
  monster,
} from "../../battle-runtime/src/stat-block-attack-rider.test-support.ts";
import {
  reopenedWithEffects,
  requireSuccess,
} from "./continuation-saved-effect.test-support.ts";

test("a battle saved before the first attack of a Multiattack keeps both its options", () => {
  const session = startBattleSessionRight({
    battleId: battleId("saved-multiattack-alternative"),
    combatants: [
      monster("medusa", goblinId, 20),
      characterSeed({ initiative: 10, currentHp: 50, maxHp: 50 }),
    ],
  });
  const attacking = battleRuntimeSessionForTest({
    ...session,
    state: afterMultiattack(session.state),
  });

  const { battle } = requireSuccess(
    reopenedWithEffects(attacking, (effect) => effect),
  );
  if (battle.tag !== "activeBattle") throw new Error("Expected a battle.");
  const pending =
    battle.battle.sessions[0]?.state.currentTurnResources.actionResources;
  expect(pending).toHaveLength(6);
  expect(pending).toEqual(attacking.state.currentTurnResources.actionResources);
});
