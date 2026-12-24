// Magic items played through the MCP tools: the GM gives a character an item,
// the character attunes to it and takes it into a battle, and a dawn returns
// its charges.
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Schema } from "effect";
import { expect, test } from "vitest";

import { SHARED_HOST_TEST_TIMEOUT_MILLISECONDS } from "../../../scripts/shared-host-test-policy.mjs";
import {
  createAndFinalizeElfWizardTwo,
  createAndFinalizeOrcBarbarianOne,
  createAndFinalizeOrcClericOne,
  testCharacterId,
} from "../test-support/mcp-acceptance-scenarios.ts";
import {
  attacksFrom,
  castsAt,
  declines,
  failsSave,
  hits,
  rolls,
  rollsSpellDamage,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import {
  type Answer,
  CASTER,
  casts,
  BARBARIAN,
  hitPointsOf,
  type Json,
  OGRE,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";

const CLERIC = "cleric";
const CLERIC_HIT_POINTS = 10;
const WIZARD_ARMOR_CLASS = 12;
const BARBARIAN_HIT_POINTS = 14;
/** Unarmored: 10 + 1 for Dexterity + 2 for Constitution. */
const BARBARIAN_ARMOR_CLASS = 13;
/** 13 + 1 for Dexterity, and 2 for the Shield. */
const PLAIN_CHAIN_SHIRT_AND_SHIELD = 16;
const OGRE_HIT_POINTS = 68;
/** Two 2s on the Ogre's 2d8 + 4. */
const OGRE_DAMAGE = 8;

/** A Wizard 2 with Shield and without Fireball, and a Barbarian 1. */
const party = async (client: Client) => {
  await createAndFinalizeElfWizardTwo(client, `draft:${CASTER}`);
  await createAndFinalizeOrcBarbarianOne(client, `draft:${BARBARIAN}`);
};
/** A Cleric 1 who hasn't prepared Cure Wounds. */
const cleric = (client: Client) =>
  createAndFinalizeOrcClericOne(client, `draft:${CLERIC}`);
const characterIdOf = (id: string) => testCharacterId(`draft:${id}`);

const answered = Schema.decodeUnknownSync(
  Schema.Struct({
    operation: Schema.Struct({
      result: Schema.Struct({
        result: Schema.Record(Schema.String, Schema.Unknown),
      }),
    }),
  }),
);
const inspected = Schema.decodeUnknownSync(
  Schema.Struct({
    operation: Schema.Struct({
      result: Schema.Struct({
        detail: Schema.Struct({
          build: Schema.Struct({
            equipment: Schema.Struct({
              owned: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
            }),
          }),
        }),
      }),
    }),
  }),
);
const GivenSchema = Schema.Struct({
  tag: Schema.Literal("magicItemGiven"),
  item: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("itemInstance"),
      instanceId: Schema.String,
    }),
    Schema.Struct({
      kind: Schema.Literal("catalogItem"),
      itemId: Schema.String,
    }),
  ]),
});
type Given = (typeof GivenSchema.Type)["item"];

/** What the GM and the players do with the items between the battles. */
function betweenBattles(table: Table) {
  const attempt = (tool: string, who: string, operation: Json) =>
    table.characterOperation(tool, characterIdOf(who), operation);
  const does = async (tool: string, who: string, operation: Json) => {
    const { refused, text, json } = await attempt(tool, who, operation);
    expect(refused, text).toBe(false);
    return json;
  };
  const rest = (kind: string, item: Given) => ({
    kind: "completeShortRest",
    restedTicks: 600,
    attunementFocus: { kind, item },
  });
  return {
    attempt,
    gives: async (who: string, item: Json): Promise<Given> => {
      const given = await does("give_magic_item", who, {
        kind: "giveMagicItem",
        item,
      });
      return Schema.decodeUnknownSync(GivenSchema)(
        answered(given).operation.result.result,
      ).item;
    },
    attunes: (who: string, item: Given) =>
      does("complete_short_rest", who, rest("attune", item)),
    triesToAttune: (who: string, item: Given) =>
      attempt("complete_short_rest", who, rest("attune", item)),
    endsAttunement: (who: string, item: Given) =>
      does("complete_short_rest", who, rest("endAttunement", item)),
    equips: (who: string, loadout: Json) =>
      does("set_equipment_loadout", who, {
        kind: "setEquipmentLoadout",
        loadout,
      }),
    dawns: async (who: string, day: number, fills: readonly Json[]) =>
      answered(await does("pass_dawn", who, dawn(day, fills))).operation.result
        .result,
    owned: async (who: string) => {
      const { json } = await table.call("inspect_character_session", {
        characterId: characterIdOf(who),
      });
      return inspected(json).operation.result.detail.build.equipment.owned;
    },
  };
}

const dawn = (day: number, fills: readonly Json[]) => ({
  kind: "passDawn",
  occurrence: {
    occurrenceId: `dawn:${day}`,
    origin: "localDawn",
  },
  fills,
});

const instanceIdOf = (item: Given): string => {
  if (item.kind !== "itemInstance")
    throw new Error(`Not one item: ${item.itemId}`);
  return item.instanceId;
};
const itemIdOf = (item: Given): string => {
  if (item.kind !== "catalogItem")
    throw new Error(`Not made by a template: ${item.instanceId}`);
  return item.itemId;
};

/** Starts a battle against an Ogre, in this order of Initiative. */
const fights = async (table: Table, ...order: readonly string[]) => {
  const { refused, text } = await table.call("start_battle", {
    battleId: "battle:magic-items",
    initiativeMode: "direct",
    companionAdmissions: [],
    initialCombatants: order.map((id, index) => ({
      ...(id === OGRE
        ? {
            kind: "statBlock",
            statBlockId: "stat_block_ogre",
            admissionSource: { kind: "encounterParticipant" },
          }
        : { kind: "characterSession", characterId: characterIdOf(id) }),
      combatantId: id,
      initiative: 20 - index,
      ammunitionStocks: [],
    })),
  });
  expect(refused, text).toBe(false);
};
const ends = async (table: Table) => {
  const { refused, text } = await table.call("end_battle", {});
  expect(refused, text).toBe(false);
};

const attacks = (table: Table, weapon: string, ...answers: readonly Answer[]) =>
  table.act(
    ({ summary }) => summary.includes(`with ${weapon}`),
    [...answers, declines, rollsTwos],
  );

const drinks: Answer = (hole) =>
  hole.kind === "consumableRecipient"
    ? { value: { recipient: { kind: "drink" }, swallowed: true } }
    : undefined;

const catches = (targetId: string) => ({
  kind: "pointOriginSphereSaveDamageArea",
  originAnchor: { kind: "combatant", combatantId: targetId },
  affectedTargetIds: [targetId],
  objectIgnitionFacts: [],
});

test.each(SURFACES)(
  "%s: a wand is given, attuned to, fired, and recharged at dawn",
  async (surface) => {
    await Table.playFromCreation(surface, party, async (table) => {
      const items = betweenBattles(table);
      const wand = await items.gives(CASTER, {
        kind: "itemInstance",
        unitId: "magic_item_wand_of_fireballs",
        charges: 3,
      });
      await items.attunes(CASTER, wand);
      await items.equips(CASTER, {
        shield: null,
        weapon: null,
        heldItem: { instanceId: instanceIdOf(wand), hand: "right" },
      });
      const ring = await items.gives(BARBARIAN, {
        kind: "itemInstance",
        unitId: "magic_item_ring_of_resistance",
        damageType: "fire",
      });
      await items.equips(BARBARIAN, { wornItems: [instanceIdOf(ring)] });

      await fights(table, CASTER, BARBARIAN, OGRE);
      const burned = await table.act(casts("Fireball"), [
        failsSave(BARBARIAN, catches(BARBARIAN)),
        rollsSpellDamage(1, 1, 1, 1, 1, 1, 1, 1),
      ]);
      expect(hitPointsOf(burned, BARBARIAN)).toBe(BARBARIAN_HIT_POINTS - 8 / 2);
      // The Ogre hits the Wizard, whose own Shield spell still answers it.
      await table.endTurn();
      await table.endTurn();
      const struck = await attacks(
        table,
        "Greatclub",
        attacksFrom(CASTER, 5),
        rolls(WIZARD_ARMOR_CLASS),
      );
      const shielded = await table.react(
        struck,
        "castTriggeredReactionSpell",
        [],
      );
      expect(hitPointsOf(shielded, CASTER)).toBe(hitPointsOf(burned, CASTER));
      // Shield lasts until the Wizard's next turn, and the battle ends after it.
      await table.endTurn();
      await ends(table);
      expect(await items.owned(CASTER)).toContainEqual(
        expect.objectContaining({
          instanceId: instanceIdOf(wand),
          remaining: 2,
        }),
      );

      const asked = await items.dawns(CASTER, 1, []);
      expect(asked).toMatchObject({
        tag: "dawnNeedsHoles",
        holes: [{ kind: "rolledDice" }],
      });
      const [hole] = Schema.decodeUnknownSync(
        Schema.Struct({
          holes: Schema.NonEmptyArray(
            Schema.Struct({ kind: Schema.String, holeId: Schema.String }),
          ),
        }),
      )(asked).holes;
      const fill = {
        kind: hole.kind,
        holeId: hole.holeId,
        value: [{ results: [3] }],
      };
      for (const [wrong, message] of [
        [{ ...fill, value: [{ results: [7] }] }, "invalid"],
        [{ ...fill, value: [{ results: [3, 3] }] }, "invalid"],
        [{ ...fill, holeId: "another-roll" }, "doesn't ask for the roll"],
      ] as const) {
        const refused = await items.attempt(
          "pass_dawn",
          CASTER,
          dawn(1, [wrong]),
        );
        expect(refused.refused).toBe(true);
        expect(refused.text).toContain(message);
      }
      expect(await items.dawns(CASTER, 1, [])).toEqual(asked);
      expect(await items.dawns(CASTER, 1, [fill])).toMatchObject({
        tag: "dawnPassed",
        recharged: [{ instanceId: instanceIdOf(wand), remaining: 2 + 3 + 1 }],
      });
      const sameDawn = await items.attempt(
        "pass_dawn",
        CASTER,
        dawn(1, [fill]),
      );
      expect(sameDawn.refused).toBe(true);
      expect(sameDawn.text).toContain("Dawn dawn:1 has already recharged");
      // The Ring of Resistance has no charges, so nothing is rolled for it.
      expect(await items.dawns(BARBARIAN, 1, [])).toEqual({
        tag: "dawnPassed",
        recharged: [],
      });
    });
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a gift that the item doesn't allow is refused, and nothing is owned",
  async (surface) => {
    await Table.playFromCreation(surface, party, async (table) => {
      const items = betweenBattles(table);
      const before = await items.owned(BARBARIAN);
      const instance = (id: string, more: Json = {}) => ({
        kind: "itemInstance",
        unitId: id,
        ...more,
      });
      const template = (id: string, variant: string) => ({
        kind: "catalogItem",
        unitId: id,
        magicVariantId: variant,
      });
      for (const [item, message] of [
        [instance("magic_item_wand_of_fireballs", { charges: 8 }), "7"],
        [instance("magic_item_ring_of_protection", { charges: 1 }), "0"],
        [instance("magic_item_ring_of_resistance"), "fire"],
        [
          instance("magic_item_ring_of_protection", { damageType: "fire" }),
          "damage type",
        ],
        [instance("no_such_item"), "no_such_item"],
        [
          template("weapon_longsword", "magic_item_armor_plus_1"),
          "magic_item_armor_plus_1",
        ],
        [
          template("potion_of_healing", "magic_item_weapon_plus_1"),
          "isn't a weapon, a suit of armor or a Shield",
        ],
        [
          template("weapon+longsword", "magic_item_weapon_plus_1"),
          "isn't the id of a weapon",
        ],
      ] as const) {
        const { refused, text } = await items.attempt(
          "give_magic_item",
          BARBARIAN,
          { kind: "giveMagicItem", item },
        );
        expect(refused, text).toBe(true);
        expect(text).toContain(message);
      }
      expect(await items.owned(BARBARIAN)).toEqual(before);
    });
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: only a spellcaster attunes to a wand",
  async (surface) => {
    await Table.playFromCreation(surface, party, async (table) => {
      const items = betweenBattles(table);
      const wand = await items.gives(BARBARIAN, {
        kind: "itemInstance",
        unitId: "magic_item_wand_of_fireballs",
      });
      const { refused, text } = await items.triesToAttune(BARBARIAN, wand);
      expect(refused).toBe(true);
      expect(text).toContain("requires a spellcaster");
    });
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a staff heals with its charges",
  async (surface) => {
    await Table.playFromCreation(surface, cleric, async (table) => {
      const items = betweenBattles(table);
      const staff = await items.gives(CLERIC, {
        kind: "itemInstance",
        unitId: "magic_item_staff_of_healing",
      });
      await items.attunes(CLERIC, staff);
      await items.equips(CLERIC, {
        shield: null,
        weapon: null,
        heldItem: { instanceId: instanceIdOf(staff), hand: "right" },
      });
      await fights(table, OGRE, CLERIC);
      await attacks(table, "Greatclub", attacksFrom(CLERIC, 5), hits);
      await table.endTurn();
      const healed = await table.act(casts("Cure Wounds"), [
        castsAt(CLERIC),
        rollsSpellDamage(1, 1),
      ]);
      // Two 1s on 2d8, and 2 for Wisdom.
      expect(hitPointsOf(healed, CLERIC)).toBe(
        CLERIC_HIT_POINTS - OGRE_DAMAGE + 4,
      );
      await ends(table);
      expect(await items.owned(CLERIC)).toContainEqual(
        expect.objectContaining({
          instanceId: instanceIdOf(staff),
          remaining: 9,
        }),
      );
    });
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a potion heals once and is gone",
  async (surface) => {
    await Table.playFromCreation(surface, party, async (table) => {
      const items = betweenBattles(table);
      const potion = await items.gives(BARBARIAN, {
        kind: "itemInstance",
        unitId: "potion_of_healing",
      });
      await items.equips(BARBARIAN, {
        shield: null,
        heldItem: { instanceId: instanceIdOf(potion), hand: "left" },
      });
      await fights(table, OGRE, BARBARIAN);
      await attacks(table, "Greatclub", attacksFrom(BARBARIAN, 5), hits);
      await table.endTurn();
      // Two 2s on 2d4 + 2.
      const healed = await table.act(casts("Use Held Potion"), [
        drinks,
        rollsSpellDamage(2, 2),
      ]);
      expect(hitPointsOf(healed, BARBARIAN)).toBe(
        BARBARIAN_HIT_POINTS - OGRE_DAMAGE + 6,
      );
      await ends(table);
      expect(await items.owned(BARBARIAN)).not.toContainEqual(
        expect.objectContaining({ instanceId: instanceIdOf(potion) }),
      );
    });
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a ring protects its wearer until the Attunement ends",
  async (surface) => {
    await Table.playFromCreation(surface, party, async (table) => {
      const items = betweenBattles(table);
      const ring = await items.gives(BARBARIAN, {
        kind: "itemInstance",
        unitId: "magic_item_ring_of_protection",
      });
      await items.attunes(BARBARIAN, ring);
      await items.equips(BARBARIAN, {
        shield: null,
        wornItems: [instanceIdOf(ring)],
      });
      const ogreRollsTheArmorClass = async () => {
        await fights(table, OGRE, BARBARIAN);
        const played = await attacks(
          table,
          "Greatclub",
          attacksFrom(BARBARIAN, 5),
          rolls(BARBARIAN_ARMOR_CLASS),
        );
        await ends(table);
        return hitPointsOf(played, BARBARIAN);
      };
      expect(await ogreRollsTheArmorClass()).toBe(BARBARIAN_HIT_POINTS);
      await items.endsAttunement(BARBARIAN, ring);
      expect(await ogreRollsTheArmorClass()).toBe(
        BARBARIAN_HIT_POINTS - OGRE_DAMAGE,
      );
    });
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a +1 weapon, +1 armor and a +1 Shield add their bonuses",
  async (surface) => {
    await Table.playFromCreation(surface, party, async (table) => {
      const items = betweenBattles(table);
      const givesPlusOne = async (kind: string, unit: string) =>
        itemIdOf(
          await items.gives(BARBARIAN, {
            kind: "catalogItem",
            unitId: unit,
            magicVariantId: `magic_item_${kind}_plus_1`,
          }),
        );
      await items.equips(BARBARIAN, {
        weapon: {
          itemId: await givesPlusOne("weapon", "weapon_longsword"),
          grip: "one_handed",
        },
        armor: await givesPlusOne("armor", "armor_chain_shirt"),
        shield: await givesPlusOne("shield", "equipment_shield"),
      });
      await fights(table, BARBARIAN, OGRE);
      const struck = await attacks(
        table,
        "Longsword +1",
        attacksFrom(OGRE, 5),
        hits,
      );
      // A 2 on the 1d8, 3 for Strength and 1 for the weapon.
      expect(hitPointsOf(struck, OGRE)).toBe(OGRE_HIT_POINTS - 6);
      await table.endTurn();
      const ogreRolls = async (total: number) =>
        hitPointsOf(
          await attacks(
            table,
            "Greatclub",
            attacksFrom(BARBARIAN, 5),
            rolls(total),
          ),
          BARBARIAN,
        );
      expect(await ogreRolls(PLAIN_CHAIN_SHIRT_AND_SHIELD + 1)).toBe(
        BARBARIAN_HIT_POINTS,
      );
      await table.endTurn();
      await table.endTurn();
      expect(await ogreRolls(PLAIN_CHAIN_SHIRT_AND_SHIELD + 2)).toBe(
        BARBARIAN_HIT_POINTS - OGRE_DAMAGE,
      );
      await ends(table);
    });
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);
