// KERNEL-COVERAGE: runtime-owner BATTLE.STAT_BLOCK.ZERO_HIT_POINT_SAVING_THROW

import { difficultyClass, type DamageType } from "@dnd/shared/types";

import { optionalProperty } from "../optional-property.ts";
import type {
  BattleAttackDamageDisposition,
  BattleCreatureState,
  BattleState,
  BattleZeroHitPointSavingThrow,
} from "../battle-state-execution.ts";
import {
  hpDamageProjection,
  projectPositiveHpDamageOutcome,
} from "./damage-apply.ts";
import {
  AGAINST_NONMAGICAL_EFFECT,
  savingThrowBonusesFromContributions,
  savingThrowContributions,
  savingThrowRollModeFromContributions,
} from "./saving-throw-modifier-collector.ts";

/**
 * SRD 5.2.1 monsters-A-Z.md, "Zombie", Undead Fortitude: "If damage reduces the
 * zombie to 0 Hit Points, it makes a Constitution saving throw (DC 5 plus the
 * damage taken) unless the damage is Radiant or from a Critical Hit. On a
 * successful save, the zombie drops to 1 Hit Point instead." ASSUMPTIONS.md A176
 * records the readings.
 */
export function zeroHitPointSavingThrow({
  state,
  target,
  damageAmount,
  damageByType,
  fromCriticalHit,
  damageDisposition,
}: {
  readonly state: BattleState;
  readonly target: BattleCreatureState;
  readonly damageAmount: number;
  readonly damageByType: ReadonlyMap<DamageType, number>;
  readonly fromCriticalHit: boolean;
  /** What the attacker chose: a Knock Out keeps the creature from dropping. */
  readonly damageDisposition: BattleAttackDamageDisposition | undefined;
}): BattleZeroHitPointSavingThrow | null {
  const trait =
    target.origin.kind === "statBlock"
      ? target.origin.mechanics.zeroHitPointSavingThrow
      : undefined;
  if (
    trait === undefined ||
    fromCriticalHit ||
    damageByType.has(trait.preventedByDamageType) ||
    projectPositiveHpDamageOutcome({
      state,
      target,
      projection: hpDamageProjection(target, damageAmount),
      ...optionalProperty("damageDisposition", damageDisposition),
    }).kind !== "ordinaryDropToZero"
  )
    return null;
  const contributions = savingThrowContributions(state, target, {
    ability: "con",
    against: AGAINST_NONMAGICAL_EFFECT,
    procedureSources: {
      rollModes: [],
      automaticSuccessTargetIds: [],
      bonuses: [],
    },
  });
  return {
    ability: "con",
    dc: difficultyClass(trait.dcBase + damageAmount),
    targetBonuses: savingThrowBonusesFromContributions(contributions),
    ...optionalProperty(
      "rollMode",
      savingThrowRollModeFromContributions(contributions),
    ),
  };
}
