import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { statBlockId } from "@dnd/shared/game-facts";
import { Result } from "effect";
import { describe, expect, test } from "vitest";

import { discoverSrdStatBlocks } from "../../../../scripts/srd521-stat-block-parity.ts";

import hydraInput from "../../content/stat_block_hydra.json";
import { decodeStatBlockRecordResult } from "./schema.ts";
import { srdStatBlockCollection } from "./stat-block-catalog.ts";
import type { CreatureTraitEffect } from "./types.ts";

const TRAIT_NAMES = [
  "Bloodied Fury",
  "Bloodied Frenzy",
  "Blood Frenzy",
  "Blurred Form",
  "Sunlight Sensitivity",
  "Sunlight Weakness",
  "Light Sensitivity",
  "Aura of Authority",
  "Agile",
  "Flyby",
  "Reactive",
  "Evasion",
  "Invisibility",
  "Greater Magic Resistance",
  "Regeneration",
] as const;

const EXPECTED_TRAITS = {
  Assassin: {
    name: "Evasion",
    effect: {
      kind: "dexterity_save_for_half_damage_takes_none_or_half_unless_incapacitated",
    },
  },
  Berserker: {
    name: "Bloodied Frenzy",
    effect: { kind: "attack_roll_and_saving_throw_advantage_while_bloodied" },
  },
  Boar: {
    name: "Bloodied Fury",
    effect: { kind: "attack_roll_advantage_while_bloodied" },
  },
  Cloaker: {
    name: "Light Sensitivity",
    effect: { kind: "attack_roll_disadvantage_in_bright_light" },
  },
  Deer: {
    name: "Agile",
    effect: { kind: "movement_does_not_provoke_opportunity_attacks" },
  },
  Drider: {
    name: "Sunlight Sensitivity",
    effect: { kind: "attack_roll_and_ability_check_disadvantage_in_sunlight" },
  },
  "Flying Snake": {
    name: "Flyby",
    effect: { kind: "flying_does_not_provoke_opportunity_attacks" },
  },
  Gargoyle: {
    name: "Flyby",
    effect: { kind: "flying_does_not_provoke_opportunity_attacks" },
  },
  "Giant Boar": {
    name: "Bloodied Fury",
    effect: { kind: "melee_attack_roll_advantage_while_bloodied" },
  },
  "Giant Owl": {
    name: "Flyby",
    effect: { kind: "flying_does_not_provoke_opportunity_attacks" },
  },
  "Giant Wasp": {
    name: "Flyby",
    effect: { kind: "flying_does_not_provoke_opportunity_attacks" },
  },
  Hippogriff: {
    name: "Flyby",
    effect: { kind: "flying_does_not_provoke_opportunity_attacks" },
  },
  "Hobgoblin Captain": {
    name: "Aura of Authority",
    effect: {
      kind: "emanation_attack_roll_and_saving_throw_advantage",
      radiusFeet: 10,
    },
  },
  "Invisible Stalker": {
    name: "Invisibility",
    effect: { kind: "has_invisible_condition" },
  },
  "Kobold Warrior": {
    name: "Sunlight Sensitivity",
    effect: { kind: "attack_roll_and_ability_check_disadvantage_in_sunlight" },
  },
  Marilith: {
    name: "Reactive",
    effect: { kind: "one_reaction_on_every_turn" },
  },
  Oni: {
    name: "Regeneration",
    effect: {
      kind: "regain_hit_points_at_turn_start_above_zero",
      hitPoints: 10,
    },
  },
  Owl: {
    name: "Flyby",
    effect: { kind: "flying_does_not_provoke_opportunity_attacks" },
  },
  Pteranodon: {
    name: "Flyby",
    effect: { kind: "flying_does_not_provoke_opportunity_attacks" },
  },
  Rakshasa: {
    name: "Greater Magic Resistance",
    effect: {
      kind: "saving_throw_success_against_magical_effects_and_spell_attack_rolls_miss",
    },
  },
  Rat: {
    name: "Agile",
    effect: { kind: "movement_does_not_provoke_opportunity_attacks" },
  },
  "Sahuagin Warrior": {
    name: "Blood Frenzy",
    effect: {
      kind: "attack_roll_advantage_against_creature_missing_hit_points",
    },
  },
  Shadow: {
    name: "Sunlight Weakness",
    effect: { kind: "d20_test_disadvantage_in_sunlight" },
  },
  "Shield Guardian": {
    name: "Regeneration",
    effect: {
      kind: "regain_hit_points_at_turn_start_above_zero",
      hitPoints: 10,
    },
  },
  Specter: {
    name: "Sunlight Sensitivity",
    effect: { kind: "attack_roll_and_ability_check_disadvantage_in_sunlight" },
  },
  "Steam Mephit": {
    name: "Blurred Form",
    effect: {
      kind: "attack_roll_against_self_disadvantage_unless_incapacitated",
    },
  },
  Troll: {
    name: "Regeneration",
    effect: {
      kind: "regain_hit_points_at_turn_start_and_die_only_without_it",
      hitPoints: 15,
      preventedByDamageTypes: ["acid", "fire"],
    },
  },
  "Troll Limb": {
    name: "Regeneration",
    effect: {
      kind: "regain_hit_points_at_turn_start_and_die_only_without_it",
      hitPoints: 5,
      preventedByDamageTypes: ["acid", "fire"],
    },
  },
  Wight: {
    name: "Sunlight Sensitivity",
    effect: { kind: "attack_roll_and_ability_check_disadvantage_in_sunlight" },
  },
  Wraith: {
    name: "Sunlight Sensitivity",
    effect: { kind: "attack_roll_and_ability_check_disadvantage_in_sunlight" },
  },
} as const;

const SOURCE_PATHS = [
  ".references/srd-5.2.1/monsters-A-Z.md",
  ".references/srd-5.2.1/animals.md",
] as const;

const TRAIT_LINE = /^\*\*_(.+?)\._\*\* (.+)$/;

const repositoryRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../",
);

function isCheckedTraitName(name: string | undefined): boolean {
  return TRAIT_NAMES.some((candidate) => candidate === name);
}

/** The lines of a RAW entry before its actions, which can share a trait's name. */
function linesBeforeActions(entry: readonly string[]): readonly string[] {
  const actions = entry.indexOf("#### Actions");
  return actions === -1 ? entry : entry.slice(0, actions);
}

/** Each creature whose RAW entry has one of the traits, with its text. */
function rawCheckedTraits(): ReadonlyMap<
  string,
  { readonly name: string; readonly description: string }
> {
  return new Map(
    SOURCE_PATHS.flatMap((sourcePath) => {
      const contents = readFileSync(join(repositoryRoot, sourcePath), "utf8");
      const lines = contents.split(/\r?\n/);
      const discovery = discoverSrdStatBlocks([{ sourcePath, contents }]);
      expect(discovery.issues).toEqual([]);
      return discovery.occurrences.flatMap(({ name, anchor }) =>
        linesBeforeActions(
          lines.slice(anchor.lineStart - 1, anchor.lineEnd),
        ).flatMap((line) => {
          const [, traitName, description] = line.match(TRAIT_LINE) ?? [];
          return traitName !== undefined &&
            description !== undefined &&
            isCheckedTraitName(traitName)
            ? [[name, { name: traitName, description }] as const]
            : [];
        }),
      );
    }),
  );
}

describe("Stat Block traits with a typed effect of their own, RAW fidelity", () => {
  test("every RAW creature that has one, and no other, carries its effect", () => {
    const raw = rawCheckedTraits();
    const effectKinds: ReadonlySet<string> = new Set(
      Object.values(EXPECTED_TRAITS).map(({ effect }) => effect.kind),
    );
    const authored = Object.fromEntries(
      srdStatBlockCollection.statBlocks.flatMap(({ name, statBlock }) =>
        (statBlock.traits ?? []).flatMap((trait) =>
          isCheckedTraitName(trait.name) ||
          (trait.effect !== undefined && effectKinds.has(trait.effect.kind))
            ? [[name, trait] as const]
            : [],
        ),
      ),
    );

    expect([...raw.keys()].sort()).toEqual(Object.keys(EXPECTED_TRAITS));
    expect(authored).toEqual(
      Object.fromEntries(
        Object.entries(EXPECTED_TRAITS).map(([name, trait]) => [
          name,
          { ...trait, description: raw.get(name)?.description },
        ]),
      ),
    );
  });
});

type ExpectedTraits = Readonly<
  Record<
    string,
    readonly {
      readonly name: string;
      readonly effect: Readonly<Record<string, unknown>> & {
        readonly kind: CreatureTraitEffect["kind"];
      };
    }[]
  >
>;

/** Text without the emphasis and line breaks that a description leaves out. */
const unformatted = (text: string) =>
  text
    .replaceAll(/<br>|&emsp;/g, " ")
    .replaceAll(/[*_]/g, "")
    .replaceAll(/\s+/g, " ");

/** The creatures with a trait of these effects, and what the SRD prints for each. */
function expectPrintedTraits(expected: ExpectedTraits): void {
  const printed = unformatted(
    SOURCE_PATHS.map((sourcePath) =>
      readFileSync(join(repositoryRoot, sourcePath), "utf8"),
    ).join("\n"),
  );
  const effectKinds: ReadonlySet<string> = new Set(
    Object.values(expected).flatMap((traits) =>
      traits.map(({ effect }) => effect.kind),
    ),
  );
  const authored = srdStatBlockCollection.statBlocks.flatMap(
    ({ name, statBlock }) => {
      const traits = (statBlock.traits ?? []).filter(
        ({ effect }) => effect !== undefined && effectKinds.has(effect.kind),
      );
      return traits.length === 0 ? [] : [[name, traits] as const];
    },
  );

  expect(
    Object.fromEntries(
      authored.map(([name, traits]) => [
        name,
        traits.map(({ description: _description, ...trait }) => trait),
      ]),
    ),
  ).toEqual(expected);
  for (const { name, description } of authored.flatMap(
    ([, traits]) => traits,
  )) {
    expect(printed).toContain(unformatted(`${name}. ${description}`));
  }
}

describe("traits that deal damage as a turn starts or ends", () => {
  const fire = (dice: number, dieSize: number, average: number) => ({
    damageType: "fire",
    expr: { dice, dieSize },
    static: average,
  });
  const vampireWeaknesses: ExpectedTraits[string] = [
    {
      name: "Running Water",
      effect: {
        kind: "takes_damage_at_turn_end_in_running_water",
        damage: { damageType: "acid", static: 20 },
      },
    },
    {
      name: "Sunlight",
      effect: {
        kind: "takes_damage_at_turn_start_and_attack_roll_and_ability_check_disadvantage_in_sunlight",
        damage: { damageType: "radiant", static: 20 },
      },
    },
  ];
  const expected: ExpectedTraits = {
    "Azer Sentinel": [
      {
        name: "Fire Aura",
        effect: {
          kind: "emanation_damage_at_turn_end",
          radiusFeet: 5,
          affects: "creatures_of_its_choice",
          inactiveWhileOriginHas: "incapacitated",
          damage: fire(1, 10, 5),
        },
      },
    ],
    Balor: [
      {
        name: "Fire Aura",
        effect: {
          kind: "emanation_damage_at_turn_end",
          radiusFeet: 5,
          affects: "each_creature",
          damage: fire(3, 8, 13),
        },
      },
    ],
    "Barbed Devil": [
      {
        name: "Barbed Hide",
        effect: {
          kind: "damage_to_grappled_and_grappling_creatures_at_turn_start",
          damage: { ...fire(1, 10, 5), damageType: "piercing" },
        },
      },
    ],
    Remorhaz: [
      {
        name: "Heat Aura",
        effect: {
          kind: "emanation_damage_at_turn_end",
          radiusFeet: 5,
          affects: "each_creature",
          damage: fire(3, 10, 16),
        },
      },
    ],
    Salamander: [
      {
        name: "Fire Aura",
        effect: {
          kind: "emanation_damage_at_turn_end",
          radiusFeet: 5,
          affects: "creatures_of_its_choice",
          damage: fire(2, 6, 7),
        },
      },
    ],
    Vampire: vampireWeaknesses,
    "Vampire Spawn": vampireWeaknesses,
  };

  test("each one says what the SRD prints", () => {
    expectPrintedTraits(expected);
  });

  test("the Fire Elemental's aura, which also burns, stays text", () => {
    const fireElemental = srdStatBlockCollection.statBlocks.find(
      ({ name }) => name === "Fire Elemental",
    );
    const aura = fireElemental?.statBlock.traits?.find(
      ({ name }) => name === "Fire Aura",
    );

    expect(aura?.description).toContain("start burning");
    expect(aura?.effect).toBeUndefined();
  });
});

describe("traits that respond to damage or healing", () => {
  const absorption = (name: string, damageType: string) => ({
    name,
    effect: { kind: "regain_hit_points_from_damage" as const, damageType },
  });
  const swarm: ExpectedTraits[string] = [
    {
      name: "Swarm",
      effect: { kind: "cannot_regain_hit_points_or_gain_temporary_hit_points" },
    },
  ];

  test("each one says what the SRD prints", () => {
    expectPrintedTraits({
      "Clay Golem": [absorption("Acid Absorption", "acid")],
      "Flesh Golem": [
        {
          name: "Aversion to Fire",
          effect: {
            kind: "attack_roll_and_ability_check_disadvantage_until_end_of_next_turn_after_damage",
            damageType: "fire",
          },
        },
        absorption("Lightning Absorption", "lightning"),
      ],
      "Iron Golem": [absorption("Fire Absorption", "fire")],
      "Shambling Mound": [absorption("Lightning Absorption", "lightning")],
      "Swarm of Bats": swarm,
      "Swarm of Crawling Claws": swarm,
      "Swarm of Insects": swarm,
      "Swarm of Piranhas": swarm,
      "Swarm of Rats": swarm,
      "Swarm of Ravens": swarm,
      "Swarm of Venomous Snakes": swarm,
      "Water Elemental": [
        {
          name: "Freeze",
          effect: {
            kind: "speed_reduction_until_end_of_next_turn_after_damage",
            damageType: "cold",
            reductionFeet: 20,
          },
        },
      ],
    });
  });

  test("Undead Fortitude says what the SRD prints", () => {
    const undeadFortitude: ExpectedTraits[string] = [
      {
        name: "Undead Fortitude",
        effect: {
          kind: "constitution_save_to_drop_to_1_hit_point_instead_of_0_unless_critical_hit",
          dcBase: 5,
          preventedByDamageType: "radiant",
        },
      },
    ];
    expectPrintedTraits({
      "Ogre Zombie": undeadFortitude,
      Zombie: undeadFortitude,
    });
  });

  test("Corrosive Form says what the SRD prints", () => {
    const corrosion = {
      kind: "nonmagical_weapon_attack_penalty_and_ammunition_destruction_after_dealing_damage",
      weaponDestroyedAtPenalty: 5,
    } as const;
    expectPrintedTraits({
      "Black Pudding": [
        {
          name: "Corrosive Form",
          effect: {
            ...corrosion,
            meleeHitDamage: {
              damageType: "acid",
              expr: { dice: 1, dieSize: 8 },
              static: 4,
            },
          },
        },
      ],
      "Gray Ooze": [{ name: "Corrosive Form", effect: corrosion }],
    });
  });

  test("Loathsome Limbs says what the SRD prints, and names a Stat Block", () => {
    const limbStatBlockId = statBlockId("stat_block_troll_limb");
    expectPrintedTraits({
      Troll: [
        {
          name: "Loathsome Limbs (4/Day)",
          effect: {
            kind: "bloodied_creature_loses_limb_at_turn_end_after_damage",
            damageType: "slashing",
            damageInTurn: 15,
            usesPerDay: 4,
            limbStatBlockId,
          },
        },
      ],
    });
    expect(
      srdStatBlockCollection.statBlocks.find(({ id }) => id === limbStatBlockId)
        ?.name,
    ).toBe("Troll Limb");
  });
});

describe("the Hydra's heads", () => {
  test("its traits and Multiattack say what the SRD prints", () => {
    const hydra = srdStatBlockCollection.statBlocks.find(
      ({ name }) => name === "Hydra",
    );
    const printed = readFileSync(
      join(repositoryRoot, ".references/srd-5.2.1/monsters-A-Z.md"),
      "utf8",
    );
    const traits = (hydra?.statBlock.traits ?? []).filter(
      ({ effect }) => effect !== undefined,
    );

    expect(traits).toEqual([
      {
        name: "Multiple Heads",
        description: expect.stringMatching(/^The hydra has five heads\./),
        effect: {
          kind: "multiple_heads",
          heads: 5,
          headDiesAtDamageInTurn: 25,
          headsGrownPerDeadHead: 2,
          growthPreventedByDamageType: "fire",
          hitPointsRegainedOnGrowth: 20,
        },
      },
      {
        name: "Reactive Heads",
        description: expect.stringMatching(/^For each head the hydra has/),
        effect: { kind: "opportunity_attack_reaction_per_head_beyond_first" },
      },
    ]);
    for (const { name, description } of traits) {
      expect(printed).toContain(`**_${name}._** ${description}`);
    }
    expect(printed).toContain(
      "**_Multiattack._** The hydra makes as many Bite attacks as it has heads.",
    );
    expect(hydra?.statBlock.actions?.[0]).toMatchObject({
      kind: "executable",
      procedure: {
        kind: "multiattack",
        dispatches: [{ procedureOrdinal: 2, count: { value: 1 } }],
        perLivingHead: true,
      },
    });
  });

  test("what counts heads needs the trait that gives them", () => {
    const traitless = (effectKinds: readonly string[]) => ({
      ...hydraInput,
      statBlock: {
        ...hydraInput.statBlock,
        traits: hydraInput.statBlock.traits.filter(
          (trait) =>
            !("effect" in trait) || !effectKinds.includes(trait.effect.kind),
        ),
      },
    });
    const reactiveHeads = "opportunity_attack_reaction_per_head_beyond_first";
    const decodes = (input: unknown) =>
      Result.isSuccess(decodeStatBlockRecordResult(input));

    expect(decodes(hydraInput)).toBe(true);
    expect(decodes(traitless([reactiveHeads]))).toBe(true);
    expect(decodes(traitless(["multiple_heads"]))).toBe(false);
    // Its Multiattack alone counts heads too.
    expect(decodes(traitless(["multiple_heads", reactiveHeads]))).toBe(false);
  });
});
