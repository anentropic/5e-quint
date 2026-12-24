// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.CURSE_ON_HIT
// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.REDUCED_TO_ZERO_HIT_POINTS_ON_HIT
import type { CreatureAttackRollMechanics } from "@dnd/surface/surface/types";
import { describe, expect, test } from "vitest";

import { supportedStatBlockAttackCurses } from "./statblock-attack-curse-support.ts";
import { statBlockAttackMechanicsSupport } from "./statblock-attack-execution-mechanics.ts";
import { supportedStatBlockAttackZeroHitPointRiders } from "./statblock-attack-zero-hit-point-support.ts";

type OnHit = CreatureAttackRollMechanics["onHit"];
type HitEffect = OnHit[number];

const damage: HitEffect = {
  kind: "damage",
  damageType: "necrotic",
  amount: { kind: "fixed", static: 5 },
};
const prone: HitEffect = {
  kind: "apply_condition_if_target_size_at_most",
  condition: "prone",
  maxCreatureSize: "medium",
};
const curse = (
  longRest: "keeps_hit_point_maximum_reduced" | "gives_no_benefit",
): HitEffect => ({
  kind: "curse_target",
  whileCursed: {
    preventsHitPointRegain: true,
    longRest,
    hitPointMaximumDecrease: {
      amount: {
        kind: "fixed",
        static: 10,
        expr: { dice: 3, dieSize: 6 },
      },
      every: { amount: 24, unit: "hour" },
    },
  },
});
const mummyCurse = curse("keeps_hit_point_maximum_reduced");
const lordCurse = curse("gives_no_benefit");
const dust: HitEffect = {
  kind: "target_reduced_to_0_hit_points",
  outcome: { kind: "dies", body: "turns_to_dust" },
};

const curseRider = (longRest: string) => ({
  longRest,
  hitPointMaximumDecrease: {
    expr: { dice: 3, dieSize: 6 },
    every: { amount: 24, unit: "hour" },
  },
});

const attackWith = (onHit: OnHit): CreatureAttackRollMechanics => ({
  attackAbility: "str",
  attackBonus: { kind: "literal", value: 5 },
  attackType: "melee",
  reachFeet: 5,
  onHit,
});

describe("Stat Block support for a hit that curses its target", () => {
  test.each<readonly [string, OnHit, readonly object[]]>([
    ["nothing", [damage], []],
    [
      "the Mummy's curse",
      [damage, damage, mummyCurse, dust],
      [curseRider("keepsHitPointMaximumReduced")],
    ],
    [
      "the Mummy Lord's curse",
      [damage, damage, lordCurse, dust],
      [curseRider("givesNoBenefit")],
    ],
  ])("reads %s", (_shape, onHit, curses) => {
    const attack = attackWith(onHit);

    expect(supportedStatBlockAttackCurses(attack)).toEqual(curses);
    expect(statBlockAttackMechanicsSupport(attack)).toEqual({
      kind: "supported",
    });
  });

  test("reads the dust after the curse", () => {
    expect(
      supportedStatBlockAttackZeroHitPointRiders(
        attackWith([damage, mummyCurse, dust]),
      ),
    ).toEqual([{ kind: "diesWithoutBody", bodyLost: "turnedToDust" }]);
  });

  test.each<readonly [string, OnHit]>([
    ["before the damage", [mummyCurse, damage, dust]],
    ["after the dust", [damage, dust, mummyCurse]],
    ["with nothing at 0 Hit Points", [damage, mummyCurse]],
    ["beside a condition", [damage, prone, mummyCurse, dust]],
    ["beside another", [damage, mummyCurse, lordCurse, dust]],
  ])("refuses one %s", (_place, onHit) => {
    const attack = attackWith(onHit);

    expect(supportedStatBlockAttackCurses(attack)).toBeNull();
    expect(statBlockAttackMechanicsSupport(attack).kind).toBe("unsupported");
  });
});
