// Magic items played through the MCP tools: the GM gives a character an item,
// the character attunes to it and takes it into a battle, and a dawn returns
// its charges.
import { combatantId } from "@dnd/battle-runtime";
import { unitId } from "@dnd/shared/game-facts";
import { Schema } from "effect";
import { expect, test } from "vitest";

import { SHARED_HOST_TEST_TIMEOUT_MILLISECONDS } from "../../../scripts/shared-host-test-policy.mjs";
import {
  characterSheet,
  levelFiveLegalFighterBuild,
  levelFiveWizardBuild,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import {
  classUnitId,
  creationChoiceOptionId,
  finalizeCharacterDraft,
} from "../../character-creation-runtime/src/index.ts";
import { CLASS_PREPARED_SPELL_CHOICE_KEY } from "../../character-creation-runtime/src/phase1-manifest.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import {
  completeSupportedProgressionDraft,
  manifestFixtureOptionIds,
  testProgression,
  testUnitChoiceSourceKey,
} from "../../character-creation-runtime/src/supported-progression-fill.test-support.ts";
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
import { sheetsOf } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  CASTER,
  casts,
  FIGHTER,
  hitPointsOf,
  type Json,
  OGRE,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";

const CLERIC = "cleric";
const FIGHTER_HIT_POINTS = 44;
const FIGHTER_ARMOR_CLASS = 19;
const OGRE_HIT_POINTS = 68;
/** Two 2s on the Ogre's 2d8 + 4. */
const OGRE_DAMAGE = 8;

const sheet = (
  id: string,
  build: Parameters<typeof characterSheet>[0]["build"],
) =>
  characterSheet({
    characterIdText: `character:${id}`,
    combatantId: combatantId(id),
    build,
    initiative: 1,
  });
const fighter = () => sheet(FIGHTER, levelFiveLegalFighterBuild());

/** A Wizard 5 who hasn't learned Fireball. */
const wizard = () =>
  sheet(
    CASTER,
    levelFiveWizardBuild({ preparedSpells: [unitId("counterspell")] }),
  );

/** A Cleric 1 who hasn't prepared Cure Wounds. */
const cleric = () => {
  const clericClass = classUnitId(unitId("class_cleric"));
  const finalized = finalizeCharacterDraft({
    draft: completeSupportedProgressionDraft({
      draftId: "draft:staff-cleric",
      unitLibrary,
      fixtureOptionIds: manifestFixtureOptionIds,
      progression: testProgression(unitLibrary, clericClass, 1),
      preferredOptionIdsBySource: {
        [testUnitChoiceSourceKey(clericClass, CLASS_PREPARED_SPELL_CHOICE_KEY)]:
          ["bless", "command", "guiding_bolt", "sanctuary"].map(
            creationChoiceOptionId,
          ),
      },
    }),
    unitLibrary,
  });
  if (finalized.tag !== "ready") throw new Error("Expected a legal Cleric.");
  return sheet(CLERIC, finalized.build);
};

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
    table.characterOperation(tool, `character:${who}`, operation);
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
        characterId: `character:${who}`,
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
        : { kind: "characterSession", characterId: `character:${id}` }),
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
    await Table.playFromSheets(
      surface,
      sheetsOf([wizard(), fighter()]),
      async (table) => {
        const items = betweenBattles(table);
        const wand = await items.gives(CASTER, {
          kind: "magicItem",
          unitId: "magic_item_wand_of_fireballs",
          charges: 3,
        });
        await items.attunes(CASTER, wand);
        await items.equips(CASTER, {
          shield: null,
          weapon: null,
          heldItem: { instanceId: instanceIdOf(wand), hand: "right" },
        });
        const ring = await items.gives(FIGHTER, {
          kind: "magicItem",
          unitId: "magic_item_ring_of_resistance",
          damageType: "fire",
        });
        await items.equips(FIGHTER, { wornItems: [instanceIdOf(ring)] });

        await fights(table, CASTER, FIGHTER, OGRE);
        const burned = await table.act(casts("Fireball"), [
          failsSave(FIGHTER, catches(FIGHTER)),
          rollsSpellDamage(3, 3, 3, 3, 3, 3, 3, 3),
        ]);
        expect(hitPointsOf(burned, FIGHTER)).toBe(FIGHTER_HIT_POINTS - 24 / 2);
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
        expect(await items.dawns(FIGHTER, 1, [])).toEqual({
          tag: "dawnPassed",
          recharged: [],
        });
      },
    );
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: only a spellcaster attunes to a wand",
  async (surface) => {
    await Table.playFromSheets(
      surface,
      sheetsOf([fighter()]),
      async (table) => {
        const items = betweenBattles(table);
        const wand = await items.gives(FIGHTER, {
          kind: "magicItem",
          unitId: "magic_item_wand_of_fireballs",
        });
        const { refused, text } = await items.triesToAttune(FIGHTER, wand);
        expect(refused).toBe(true);
        expect(text).toContain("requires a spellcaster");
      },
    );
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a staff heals with its charges",
  async (surface) => {
    await Table.playFromSheets(
      surface,
      sheetsOf([cleric(), fighter()]),
      async (table) => {
        const items = betweenBattles(table);
        const staff = await items.gives(CLERIC, {
          kind: "magicItem",
          unitId: "magic_item_staff_of_healing",
        });
        await items.attunes(CLERIC, staff);
        await items.equips(CLERIC, {
          shield: null,
          weapon: null,
          heldItem: { instanceId: instanceIdOf(staff), hand: "right" },
        });
        await fights(table, OGRE, CLERIC, FIGHTER);
        await attacks(table, "Greatclub", attacksFrom(FIGHTER, 5), hits);
        await table.endTurn();
        const healed = await table.act(casts("Cure Wounds"), [
          castsAt(FIGHTER),
          rollsSpellDamage(1, 1),
        ]);
        expect(hitPointsOf(healed, FIGHTER)).toBeGreaterThan(
          FIGHTER_HIT_POINTS - OGRE_DAMAGE,
        );
        await ends(table);
        expect(await items.owned(CLERIC)).toContainEqual(
          expect.objectContaining({
            instanceId: instanceIdOf(staff),
            remaining: 9,
          }),
        );
      },
    );
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a potion heals once and is gone",
  async (surface) => {
    await Table.playFromSheets(
      surface,
      sheetsOf([fighter()]),
      async (table) => {
        const items = betweenBattles(table);
        const potion = await items.gives(FIGHTER, {
          kind: "magicItem",
          unitId: "potion_of_healing",
        });
        await items.equips(FIGHTER, {
          shield: null,
          heldItem: { instanceId: instanceIdOf(potion), hand: "left" },
        });
        await fights(table, OGRE, FIGHTER);
        await attacks(table, "Greatclub", attacksFrom(FIGHTER, 5), hits);
        await table.endTurn();
        // Two 2s on 2d4 + 2.
        const healed = await table.act(casts("Use Held Potion"), [
          drinks,
          rollsSpellDamage(2, 2),
        ]);
        expect(hitPointsOf(healed, FIGHTER)).toBe(
          FIGHTER_HIT_POINTS - OGRE_DAMAGE + 6,
        );
        await ends(table);
        expect(await items.owned(FIGHTER)).not.toContainEqual(
          expect.objectContaining({ instanceId: instanceIdOf(potion) }),
        );
      },
    );
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a ring protects its wearer until the Attunement ends",
  async (surface) => {
    await Table.playFromSheets(
      surface,
      sheetsOf([fighter()]),
      async (table) => {
        const items = betweenBattles(table);
        const ring = await items.gives(FIGHTER, {
          kind: "magicItem",
          unitId: "magic_item_ring_of_protection",
        });
        await items.attunes(FIGHTER, ring);
        await items.equips(FIGHTER, { wornItems: [instanceIdOf(ring)] });
        const ogreRollsTheArmorClass = async () => {
          await fights(table, OGRE, FIGHTER);
          const played = await attacks(
            table,
            "Greatclub",
            attacksFrom(FIGHTER, 5),
            rolls(FIGHTER_ARMOR_CLASS),
          );
          await ends(table);
          return hitPointsOf(played, FIGHTER);
        };
        expect(await ogreRollsTheArmorClass()).toBe(FIGHTER_HIT_POINTS);
        await items.endsAttunement(FIGHTER, ring);
        expect(await ogreRollsTheArmorClass()).toBe(
          FIGHTER_HIT_POINTS - OGRE_DAMAGE,
        );
      },
    );
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);

test.each(SURFACES)(
  "%s: a +1 weapon, +1 armor and a +1 Shield add their bonuses",
  async (surface) => {
    await Table.playFromSheets(
      surface,
      sheetsOf([fighter()]),
      async (table) => {
        const items = betweenBattles(table);
        const givesPlusOne = async (kind: string, unit: string) =>
          itemIdOf(
            await items.gives(FIGHTER, {
              kind: "magicEquipment",
              unitId: unit,
              magicVariantId: `magic_item_${kind}_plus_1`,
            }),
          );
        await items.equips(FIGHTER, {
          weapon: {
            itemId: await givesPlusOne("weapon", "weapon_longsword"),
            grip: "one_handed",
          },
          armor: await givesPlusOne("armor", "armor_chain_mail"),
          shield: await givesPlusOne("shield", "equipment_shield"),
        });
        await fights(table, FIGHTER, OGRE);
        const struck = await attacks(
          table,
          "Longsword +1",
          attacksFrom(OGRE, 5),
          hits,
        );
        // A 2 on the 1d8, 4 for Strength and 1 for the weapon.
        expect(hitPointsOf(struck, OGRE)).toBe(OGRE_HIT_POINTS - 7);
        await table.endTurn();
        const missed = await attacks(
          table,
          "Greatclub",
          attacksFrom(FIGHTER, 5),
          rolls(FIGHTER_ARMOR_CLASS + 1),
        );
        expect(hitPointsOf(missed, FIGHTER)).toBe(FIGHTER_HIT_POINTS);
        await ends(table);
      },
    );
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);
