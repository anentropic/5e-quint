// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.REDUCED_TO_ZERO_HIT_POINTS_ON_HIT
import type { CreatureAttackRollMechanics } from "@dnd/surface/surface/types";
import { describe, expect, test } from "vitest";

import { statBlockAttackMechanicsSupport } from "./statblock-attack-execution-mechanics.ts";
import { supportedStatBlockAttackZeroHitPointRiders } from "./statblock-attack-zero-hit-point-support.ts";

type OnHit = CreatureAttackRollMechanics["onHit"];
type HitEffect = OnHit[number];

const damage: HitEffect = {
  kind: "damage",
  damageType: "piercing",
  amount: { kind: "fixed", static: 5 },
};
const prone: HitEffect = {
  kind: "apply_condition_if_target_size_at_most",
  condition: "prone",
  maxCreatureSize: "medium",
};
const poisoned: HitEffect = {
  kind: "apply_condition",
  condition: "poisoned",
  expiresAt: { kind: "source_next_turn_start" },
};
const stable: HitEffect = {
  kind: "target_reduced_to_0_hit_points",
  outcome: {
    kind: "becomes_stable",
    condition: "poisoned",
    duration: { amount: 1, unit: "hour" },
    whileAffected: { condition: "paralyzed" },
  },
};
const dies: HitEffect = {
  kind: "target_reduced_to_0_hit_points",
  outcome: { kind: "dies", body: "absorbed_leaving_equipment" },
};

const STABLE_RIDER = {
  kind: "becomesStable",
  condition: "poisoned",
  durationTicks: 600,
  dependentCondition: "paralyzed",
};
const DIES_RIDER = { kind: "diesWithoutBody", bodyLost: "absorbed" };

const attackWith = (onHit: OnHit): CreatureAttackRollMechanics => ({
  attackAbility: "dex",
  attackBonus: { kind: "literal", value: 5 },
  attackType: "melee",
  reachFeet: 5,
  onHit,
});

describe("Stat Block support for a hit that reduces its target to 0 Hit Points", () => {
  test.each<readonly [string, OnHit, readonly object[]]>([
    ["nothing", [damage], []],
    ["a Stable target", [damage, damage, stable], [STABLE_RIDER]],
    ["a dead target", [damage, dies], [DIES_RIDER]],
    ["a dead target after Prone", [damage, prone, dies], [DIES_RIDER]],
  ])("reads %s", (_shape, onHit, riders) => {
    const attack = attackWith(onHit);

    expect(supportedStatBlockAttackZeroHitPointRiders(attack)).toEqual(riders);
    expect(statBlockAttackMechanicsSupport(attack)).toEqual({
      kind: "supported",
    });
  });

  test.each<readonly [string, OnHit]>([
    ["before the damage", [dies, damage]],
    ["before another condition", [damage, dies, prone]],
    ["beside a timed condition", [damage, poisoned, stable]],
    ["beside another", [damage, stable, dies]],
  ])("refuses one %s", (_place, onHit) => {
    const attack = attackWith(onHit);

    expect(supportedStatBlockAttackZeroHitPointRiders(attack)).toBeNull();
    expect(statBlockAttackMechanicsSupport(attack).kind).toBe("unsupported");
  });
});
