// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.SEVERED_LIMBS

import { Hp } from "@dnd/shared/types";
import { Result } from "effect";

import type {
  BattleCreatureState,
  BattleState,
} from "../battle-state-execution.ts";
import type { CombatantId } from "../identity.ts";
import {
  admittedBattleStatBlockCombatantMaxHp,
  type AdmittedBattleStatBlockCombatant,
} from "../stat-block-combatant-execution-state.ts";
import { zeroHpLifecycleIsTerminal } from "../zero-hp-lifecycle.ts";
import { combatantIdsOnBattlefield } from "./away-from-battlefield.ts";
import { battleWithCreature } from "./battle-with-creature.ts";
import { battleAfterCreatureDies } from "./damage-apply.ts";
import {
  creatureAfterLimbSevered,
  creatureLimbsAfterTurn,
  creatureWithSeverableLimbs,
  limbSeveredByTurn,
  missingLimbsKill,
} from "./severed-limbs.ts";
import { addBattleStatBlockCombatant } from "./stat-block-combatant-execution.ts";

/**
 * The battle as a turn ends, whoever's it is: each creature whose trait has it
 * lose a limb for the turn's damage loses one, and the count starts anew.
 */
export function battleAfterTurnSeversLimbs(state: BattleState): BattleState {
  const severed = combatantIdsOnBattlefield(state).reduce(
    battleAfterCreatureLosesLimb,
    state,
  );
  return [...severed.combatants.values()].reduce((battle, creature) => {
    const counted = creatureLimbsAfterTurn(creature);
    return counted === creature ? battle : battleWithCreature(battle, counted);
  }, severed);
}

function battleAfterCreatureLosesLimb(
  state: BattleState,
  creatureId: CombatantId,
): BattleState {
  const creature = state.combatants.get(creatureId);
  const limbed =
    creature === undefined || zeroHpLifecycleIsTerminal(creature)
      ? null
      : creatureWithSeverableLimbs(creature);
  const limb = limbed === null ? undefined : limbSeveredByTurn(limbed);
  if (limbed === null || limb === undefined) return state;
  const maimed = creatureAfterLimbSevered(limbed, limb.combatantId);
  const withLimb = battleWithSeveredLimb(
    battleWithCreature(state, maimed),
    maimed,
    limb,
  );
  return missingLimbsKill(maimed)
    ? battleAfterCreatureDies(withLimb, maimed)
    : withLimb;
}

/** The limb joins the battle whole, with the turn directly after the creature's. */
function battleWithSeveredLimb(
  state: BattleState,
  creature: BattleCreatureState,
  limb: AdmittedBattleStatBlockCombatant,
): BattleState {
  const added = addBattleStatBlockCombatant({
    state,
    combatant: {
      combatantId: limb.combatantId,
      initiative: creature.initiative,
      directlyAfter: creature.combatantId,
      admission: limb,
      currentHp: admittedBattleStatBlockCombatantMaxHp(limb),
      tempHp: Hp(0),
      ammunitionStocks: [],
      reactionAvailable: true,
    },
  });
  /* v8 ignore start -- @preserve -- Internal invariant: the limb was admitted with the creature, and its id is one that no combatant has had (idThatKeepsCreatureOut, combatantIdIsInUse). */
  if (Result.isFailure(added)) {
    throw new Error("A severed limb was admitted with its creature.");
  }
  /* v8 ignore stop -- @preserve */
  return added.success;
}
