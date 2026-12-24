// A Javelin of Lightning played through the MCP tools, from the act they offer
// to the sheet the battle leaves.
import { combatantId } from "@dnd/battle-runtime";
import { statBlockId } from "@dnd/shared/game-facts";
import { Schema } from "effect";
import { expect, test } from "vitest";

import { SHARED_HOST_TEST_TIMEOUT_MILLISECONDS } from "../../../scripts/shared-host-test-policy.mjs";
import {
  characterSheet,
  levelFiveLegalFighterBuild,
  monsterBattleInput,
  srdStatBlock,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import {
  equipmentItemIdForTest,
  ownedWeapon,
} from "../../character-creation-runtime/src/magic-item.test-support.ts";
import {
  attacksFrom,
  declines,
  failsSave,
  hits,
  noting,
  rollsSpellDamage,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { battleOf } from "./damage-reaction-battle.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  FIGHTER,
  hitPointsOf,
  type Json,
  OGRE,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";

const CHARACTER = "character:javelin-thrower";
const JAVELIN = equipmentItemIdForTest(
  "main",
  "weapon_javelin",
  "magic_item_javelin_of_lightning",
);
const BOLT = `Throw ${JAVELIN} as a bolt.`;
const STAB = "Take the Attack action with Javelin (magic).";
const LIGHTNING_STAB =
  "Take the Attack action with Javelin (magic, lightning).";
const OGRE_HIT_POINTS = 68;
const STRENGTH_MODIFIER = 4;

/** A Fighter 5 with one Javelin of Lightning in hand, facing an Ogre. */
const javelinAndOgre = () => {
  const build = levelFiveLegalFighterBuild();
  return battleOf({
    battleIdText: "battle:javelin",
    characters: [
      characterSheet({
        characterIdText: CHARACTER,
        combatantId: combatantId(FIGHTER),
        initiative: 20,
        build: {
          ...build,
          equipment: {
            ...build.equipment,
            owned: [ownedWeapon(JAVELIN)],
            loadout: { weapon: { itemId: JAVELIN, grip: "one_handed" } },
          },
        },
      }),
    ],
    monsters: [
      monsterBattleInput(
        combatantId(OGRE),
        1,
        srdStatBlock(statBlockId("stat_block_ogre")),
      ),
    ],
  });
};

const InspectedSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      detail: Schema.Struct({
        build: Schema.Struct({ equipment: JsonSchema }),
      }),
    }),
  }),
});

const equipmentOf = ({ json }: Awaited<ReturnType<Table["call"]>>) =>
  Schema.decodeUnknownSync(InspectedSchema)(json).operation.result.detail.build
    .equipment;

const accepted = async (table: Table, name: string, args: Json) => {
  const response = await table.call(name, args);
  expect(response.refused, response.text).toBe(false);
  return response;
};

test.each(SURFACES)(
  "%s: a javelin becomes a bolt once, and deals Lightning damage after it",
  async (surface) => {
    await Table.play(surface, javelinAndOgre(), async (table) => {
      const taken = (wanted: string, ...answers: Parameters<Table["act"]>[1]) =>
        table.act(({ summary }) => summary === wanted, answers);
      const offered = async () =>
        (await table.acts()).map(({ summary }) => summary);

      const boltQuestions: Json[] = [];
      const afterBolt = await taken(
        BOLT,
        noting(boltQuestions),
        failsSave(OGRE, {
          originAnchorId: FIGHTER,
          affectedTargetIds: [OGRE],
        }),
        rollsSpellDamage(1, 2, 3, 4),
      );
      expect(boltQuestions).toMatchObject([
        {
          ability: "dex",
          dc: { kind: "fixed", dc: 13 },
          areaInput: { lineToTarget: { targetRangeFeet: 120, widthFeet: 5 } },
        },
        { label: "Thrown weapon bolt damage (4d6 lightning)" },
      ]);
      expect(hitPointsOf(afterBolt, OGRE)).toBe(OGRE_HIT_POINTS - 10);

      // The javelin is back in hand for a level 5 Fighter's other attack.
      const afterwards = await offered();
      expect(afterwards).toEqual(
        expect.arrayContaining([STAB, LIGHTNING_STAB]),
      );
      expect(afterwards).not.toContain(BOLT);
      const stabQuestions: Json[] = [];
      const afterStab = await taken(
        LIGHTNING_STAB,
        noting(stabQuestions),
        attacksFrom(OGRE, 5),
        hits,
        declines,
        rollsTwos,
      );
      expect(stabQuestions).toContainEqual(
        expect.objectContaining({
          label: "weapon_javelin damage (1d6+4-lightning)",
        }),
      );
      expect(hitPointsOf(afterStab, OGRE)).toBe(
        OGRE_HIT_POINTS - 10 - 2 - STRENGTH_MODIFIER,
      );

      await accepted(table, "end_battle", {});
      const sheet = await accepted(table, "inspect_character_session", {
        characterId: CHARACTER,
      });
      expect(equipmentOf(sheet)).toMatchObject({
        owned: [{ itemId: JAVELIN, quantity: 1 }],
        weaponDawnUses: [{ itemId: JAVELIN, spentCopies: 1 }],
      });

      // No dawn has passed when the next battle starts from that sheet.
      await accepted(table, "start_battle", {
        battleId: "battle:before-dawn",
        initiativeMode: "direct",
        companionAdmissions: [],
        initialCombatants: [
          {
            kind: "characterSession",
            characterId: CHARACTER,
            combatantId: FIGHTER,
            ammunitionStocks: [],
            initiative: 20,
          },
          {
            kind: "statBlock",
            statBlockId: "stat_block_ogre",
            combatantId: OGRE,
            ammunitionStocks: [],
            initiative: 1,
            admissionSource: { kind: "encounterParticipant" },
          },
        ],
      });
      const beforeDawn = await offered();
      expect(beforeDawn).toContain(LIGHTNING_STAB);
      expect(beforeDawn).not.toContain(BOLT);
      await table.goesOn();
    });
  },
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);
