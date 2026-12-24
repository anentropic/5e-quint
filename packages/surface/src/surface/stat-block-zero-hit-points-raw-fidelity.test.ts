import { describe, expect, test } from "vitest";

import {
  authoredProcedureProjection,
  loadRawStatBlockSourceFixture,
  rawProcedureProjection,
} from "./stat-block-raw-fidelity-fixture.test-support.ts";

const MONSTERS = loadRawStatBlockSourceFixture(
  ".references/srd-5.2.1/monsters-A-Z.md",
);

const STABLE_POISONED_AND_PARALYZED = {
  kind: "target_reduced_to_0_hit_points",
  outcome: {
    kind: "becomes_stable",
    condition: "poisoned",
    duration: { amount: 1, unit: "hour" },
    whileAffected: { condition: "paralyzed" },
  },
};

describe("0 Hit Points hit effect RAW fidelity", () => {
  test.each([
    ["Phase Spider", "Bite", "poison"],
    ["Vampire Familiar", "Umbral Dagger", "necrotic"],
  ])(
    "%s's %s leaves a target it reduces to 0 Hit Points Stable and Poisoned",
    (statBlock, attack, damageType) => {
      const raw = rawProcedureProjection(MONSTERS, statBlock, attack);

      expect(raw).toMatchObject({
        kind: "attack_roll",
        onHit: [
          { kind: "damage", damageType: "piercing" },
          { kind: "damage", damageType },
          STABLE_POISONED_AND_PARALYZED,
        ],
      });
      expect(authoredProcedureProjection(MONSTERS, statBlock, attack)).toEqual(
        raw,
      );
    },
  );

  test("the Gibbering Mouther's Bite kills its target and absorbs the body", () => {
    const raw = rawProcedureProjection(MONSTERS, "Gibbering Mouther", "Bite");

    expect(raw).toMatchObject({
      kind: "attack_roll",
      onHit: [
        { kind: "damage", damageType: "piercing" },
        {
          kind: "apply_condition_if_target_size_at_most",
          condition: "prone",
          maxCreatureSize: "medium",
        },
        {
          kind: "target_reduced_to_0_hit_points",
          outcome: { kind: "dies", body: "absorbed_leaving_equipment" },
        },
      ],
    });
    expect(
      authoredProcedureProjection(MONSTERS, "Gibbering Mouther", "Bite"),
    ).toEqual(raw);
  });

  test.each(["Phase Spider", "Vampire Familiar"])(
    "%s's Multiattack runs, because its attack does",
    (statBlock) => {
      const raw = rawProcedureProjection(MONSTERS, statBlock, "Multiattack");

      expect(raw).toMatchObject({ kind: "multiattack" });
      expect(
        authoredProcedureProjection(MONSTERS, statBlock, "Multiattack"),
      ).toEqual(raw);
    },
  );

  test.each([
    [
      "a second condition that doesn't depend on the first",
      "Phase Spider",
      "Bite",
      "While Poisoned, the target also has the Paralyzed condition.",
      "While Prone, the target also has the Paralyzed condition.",
    ],
    [
      "a condition with no Stable target",
      "Vampire Familiar",
      "Umbral Dagger",
      "the target becomes Stable but has the Poisoned condition",
      "the target has the Poisoned condition",
    ],
    [
      "a death that leaves the body",
      "Gibbering Mouther",
      "Bite",
      " Its body is then absorbed into the mouther, leaving only equipment behind.",
      " Its body is then thrown aside.",
    ],
  ])(
    "%s keeps the attack text-only",
    (_, statBlock, attack, printed, changed) => {
      const source = MONSTERS.source.replaceAll(printed, changed);
      expect(source).not.toBe(MONSTERS.source);

      expect(
        rawProcedureProjection(MONSTERS, statBlock, attack, source),
      ).toMatchObject({ kind: "textOnly" });
    },
  );
});
