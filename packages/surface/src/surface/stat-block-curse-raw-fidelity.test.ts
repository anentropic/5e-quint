import { describe, expect, test } from "vitest";

import {
  authoredProcedureProjection,
  loadRawStatBlockSourceFixture,
  rawProcedureProjection,
} from "./stat-block-raw-fidelity-fixture.test-support.ts";

const MONSTERS = loadRawStatBlockSourceFixture(
  ".references/srd-5.2.1/monsters-A-Z.md",
);
const ROTTING_FIST = "Rotting Fist";

describe("curse hit effect RAW fidelity", () => {
  test.each([
    ["Mummy", 5, 8, "keeps_hit_point_maximum_reduced"],
    ["Mummy Lord", 9, 15, "gives_no_benefit"],
  ])(
    "the %s's Rotting Fist curses its target and turns it to dust at 0 Hit Points",
    (statBlock, attackBonus, bludgeoning, longRest) => {
      const raw = rawProcedureProjection(MONSTERS, statBlock, ROTTING_FIST);

      expect(raw).toMatchObject({
        kind: "attack_roll",
        attackBonus,
        onHit: [
          {
            kind: "damage",
            damageType: "bludgeoning",
            amount: { static: bludgeoning },
          },
          { kind: "damage", damageType: "necrotic", amount: { static: 10 } },
          {
            kind: "curse_target",
            whileCursed: {
              preventsHitPointRegain: true,
              longRest,
              hitPointMaximumDecrease: {
                amount: { static: 10, expr: { dice: 3, dieSize: 6 } },
                every: { amount: 24, unit: "hour" },
              },
            },
          },
          {
            kind: "target_reduced_to_0_hit_points",
            outcome: { kind: "dies", body: "turns_to_dust" },
          },
        ],
      });
      expect(
        authoredProcedureProjection(MONSTERS, statBlock, ROTTING_FIST),
      ).toEqual(raw);
    },
  );

  test.each([
    [
      "a curse that doesn't stop healing",
      "the target can't regain Hit Points, its Hit Point maximum",
      "its Hit Point maximum",
    ],
    [
      "a curse that a Long Rest ends",
      "its Hit Point maximum doesn't return to normal when finishing a Long Rest",
      "it is free of the curse when finishing a Long Rest",
    ],
    [
      "a death that leaves the body",
      "dies and turns to dust if reduced",
      "dies if reduced",
    ],
  ])("%s keeps the attack text-only", (_, printed, changed) => {
    const source = MONSTERS.source.replaceAll(printed, changed);
    expect(source).not.toBe(MONSTERS.source);

    expect(
      rawProcedureProjection(MONSTERS, "Mummy", ROTTING_FIST, source),
    ).toMatchObject({ kind: "textOnly" });
  });
});
