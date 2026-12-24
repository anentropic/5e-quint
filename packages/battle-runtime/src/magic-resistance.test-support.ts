import { Hp } from "@dnd/shared/types";
import type { DamageType } from "@dnd/surface/surface/types";
import type {
  BattleCreatureState,
  BattleState,
} from "./battle-state-execution.ts";
import type { CombatantId } from "./identity.ts";
import { requireCombatant } from "./unit-profile-admission-creature-fixture.test-support.ts";

type StatBlockMechanics = Extract<
  BattleCreatureState["origin"],
  { readonly kind: "statBlock" }
>["mechanics"];

/** The state with these mechanics given to a Stat Block creature. */
export function battleStateWithStatBlockMechanicsForTest(
  state: BattleState,
  targetId: CombatantId,
  mechanics: Partial<StatBlockMechanics>,
): BattleState {
  const target = requireCombatant(state, targetId);
  if (target.origin.kind !== "statBlock") {
    throw new Error("Expected a Stat Block creature.");
  }
  return {
    ...state,
    combatants: new Map(state.combatants).set(targetId, {
      ...target,
      origin: {
        ...target.origin,
        mechanics: { ...target.origin.mechanics, ...mechanics },
      },
    }),
  };
}

/** The state with Magic Resistance added to a Stat Block creature's traits. */
export function battleStateWithMagicResistanceForTest(
  state: BattleState,
  targetId: CombatantId,
): BattleState {
  return battleStateWithStatBlockMechanicsForTest(state, targetId, {
    savingThrowRollModes: [
      { mode: "advantage", predicate: "againstSpellOrOtherMagicalEffect" },
    ],
  });
}

/** The state with a Stat Block creature at 1 Hit Point that is Immune to the type and absorbs it. */
export function battleStateWithDamageAbsorptionForTest(
  state: BattleState,
  targetId: CombatantId,
  damageType: DamageType,
): BattleState {
  const absorbing = battleStateWithStatBlockMechanicsForTest(state, targetId, {
    absorbedDamageTypes: [damageType],
    immunities: { damageTypes: [damageType], conditions: [] },
  });
  return battleStateWithHitPointsForTest(absorbing, targetId, 1);
}

/** The state with a conscious creature at these Hit Points. */
export function battleStateWithHitPointsForTest(
  state: BattleState,
  targetId: CombatantId,
  hitPoints: number,
): BattleState {
  const target = requireCombatant(state, targetId);
  if (target.positiveHpUnconscious !== null) {
    throw new Error("Expected a conscious creature.");
  }
  return {
    ...state,
    combatants: new Map(state.combatants).set(targetId, {
      ...target,
      hp: Hp(hitPoints),
    }),
  };
}
