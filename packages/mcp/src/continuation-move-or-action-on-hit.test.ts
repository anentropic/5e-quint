import { expect, test } from "vitest";
import { battleRuntimeSessionForTest } from "../../battle-runtime/src/battle-runtime-session.test-support.ts";
import {
  battleId,
  characterSeed,
  fighterId,
  goblinId,
  startBattleSessionRight,
} from "../../battle-runtime/src/battle-runtime.test-support.ts";
import {
  battleAfterAttack,
  monster,
} from "../../battle-runtime/src/stat-block-attack-rider.test-support.ts";
import {
  reopenedWithEffects,
  requireSuccess,
} from "./continuation-saved-effect.test-support.ts";

test("a battle saved after an Ice Spear hit reopens with its target still limited", () => {
  const session = startBattleSessionRight({
    battleId: battleId("saved-move-or-action-limit"),
    combatants: [
      monster("ice_devil", goblinId, 20),
      characterSeed({ initiative: 10, currentHp: 50, maxHp: 50 }),
    ],
  });
  const hit = battleRuntimeSessionForTest({
    ...session,
    state: battleAfterAttack({
      state: session.state,
      attackName: "Ice Spear",
    }),
  });

  const { battle } = requireSuccess(
    reopenedWithEffects(hit, (effect) => effect),
  );
  if (battle.tag !== "activeBattle") throw new Error("Expected a battle.");
  const target = battle.battle.sessions[0]?.state.combatants.get(fighterId);
  expect(target).toEqual(hit.state.combatants.get(fighterId));
  expect(target?.activeEffects).toContainEqual(
    expect.objectContaining({ kind: "limitedToMoveOrAction" }),
  );
});
