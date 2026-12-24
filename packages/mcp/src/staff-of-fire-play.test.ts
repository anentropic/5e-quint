// A table that plays a Staff of Fire as a host does: from the acts the tools
// offer to the saved sheet, answering only what they ask.
// RAW: .references/srd-5.2.1/magic-items.md, "Staff of Fire".
import type { CharacterSheet } from "@dnd/character-sheet-runtime";
import { Schema } from "effect";
import { describe, expect, test } from "vitest";
import {
  chargedItemBattle,
  enemyId,
  heldItem,
  holderId,
  nonCaster,
  wizard,
} from "../../character-battle-runtime/src/charged-item-sdk.test-support.ts";
import { characterSheet } from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import { keepsConcentration } from "./damage-reaction-answers.test-support.ts";
import {
  casts,
  hitPointsOf,
  SURFACES,
  Table,
  type Answer,
  type Battle,
  type Json,
} from "./damage-reaction-table.test-support.ts";

const CHARGES = 8;
const STAFF = {
  ...heldItem,
  definitionId: "magic_item_staff_of_fire",
} as const;

type Sheet = ReturnType<typeof characterSheet>["sheet"];
const canBeSaved = (sheet: Sheet): sheet is CharacterSheet =>
  sheet.build.development !== undefined;

/** No tool gives a character a magic item yet, so the sheet starts with it. */
function wizardWithStaff(): Battle {
  const { sheet, session } = chargedItemBattle(wizard(), {
    item: STAFF.definitionId,
    charges: CHARGES,
    attuned: true,
  });
  const enemy = characterSheet({
    characterIdText: "character:wand-enemy",
    combatantId: enemyId,
    build: nonCaster(),
    initiative: 10,
  });
  return { session, sheets: [sheet, enemy.sheet].filter(canBeSaved) };
}

const rolls =
  (...results: readonly number[]): Answer =>
  (hole) =>
    hole.kind === "rolledDice" ? { value: [{ results }] } : undefined;

const rollsOnes = (dice: number) => rolls(...Array<number>(dice).fill(1));

const failSaves =
  (targetIds: readonly string[], area?: Json): Answer =>
  (hole) =>
    hole.kind === "savingThrowOutcome"
      ? {
          value: {
            ...(area === undefined
              ? {}
              : { area: { ...area, affectedTargetIds: targetIds } }),
            outcomes: targetIds.map((targetId) => ({
              targetId,
              succeeded: false,
              withoutRoll: true,
            })),
          },
        }
      : undefined;

const raisesWall: Answer = (hole) =>
  hole.kind === "spellAreaChoice"
    ? {
        value: {
          kind: "anchoredPointOriginWallArea",
          areaId: "staff:wall",
          originAnchor: { kind: "tableSelectedPoint" },
        },
      }
    : undefined;

const FIREBALL_ON_ENEMY = {
  kind: "pointOriginSphereSaveDamageArea",
  originAnchor: { kind: "combatant", combatantId: enemyId },
  objectIgnitionFacts: [],
};

type Offered = Awaited<ReturnType<Table["acts"]>>[number];

/** The wizard also knows this spell, so the table picks the staff's casting. */
const burningHandsFromStaff = ({ label, summary, presentation }: Offered) =>
  label === "Burning Hands" &&
  (presentation?.invocation?.tag === "heldItemCharges" ||
    summary.includes("from the item's charges"));

const EndedBattleSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      characters: Schema.Array(
        Schema.Struct({
          characterId: Schema.String,
          session: Schema.Struct({
            hitPoints: Schema.Struct({ currentHp: Schema.Number }),
            build: Schema.Struct({
              equipment: Schema.Struct({
                owned: Schema.Array(
                  Schema.Record(Schema.String, Schema.Unknown),
                ),
                attunements: Schema.optionalKey(Schema.Array(Schema.Unknown)),
              }),
            }),
          }),
        }),
      ),
    }),
  }),
});

/** Ends the battle and reads the holder's sheet from the answer. */
async function endedSheet(table: Table) {
  const { refused, text, json } = await table.call("end_battle", {});
  if (refused) throw new Error(`end_battle: ${text}`);
  const { characters } =
    Schema.decodeUnknownSync(EndedBattleSchema)(json).operation.result;
  const holder = characters.find(
    ({ characterId }) => characterId === "character:wand-holder",
  );
  if (holder === undefined) throw new Error("Expected the holder's sheet.");
  const { hitPoints, build } = holder.session;
  return {
    hp: hitPoints.currentHp,
    staffs: build.equipment.owned.filter(
      ({ definitionId }) => definitionId === STAFF.definitionId,
    ),
    attunements: build.equipment.attunements ?? [],
  };
}

describe.each(SURFACES)("a Staff of Fire on the %s surface", (surface) => {
  test.each([
    {
      face: 20,
      staffs: [{ ...STAFF, remaining: 0 }],
      attunements: [heldItem],
    },
    { face: 1, staffs: [], attunements: [] },
  ])(
    "casts its spells, protects its holder, and keeps or loses the staff on a $face for its last charge",
    async ({ face, staffs, attunements }) => {
      await Table.play(surface, wizardWithStaff(), async (table) => {
        const hitPoints = { holder: 32, enemy: 44 };
        const lostAfter = async (
          ...[match, answers]: Parameters<Table["act"]>
        ) => {
          const played = await table.act(match, answers);
          return {
            holder: hitPoints.holder - Number(hitPointsOf(played, holderId)),
            enemy: hitPoints.enemy - Number(hitPointsOf(played, enemyId)),
          };
        };

        // Wall of Fire, 4 charges. Its holder stands in it and takes half of 5.
        expect(
          await lostAfter(casts("Use Wall of Fire"), [raisesWall]),
        ).toEqual({ holder: 0, enemy: 0 });
        expect(
          await lostAfter(casts(`Wall of Fire Appears on ${holderId}`), [
            failSaves([holderId]),
            rollsOnes(5),
            keepsConcentration,
          ]),
        ).toEqual({ holder: 2, enemy: 0 });
        await table.endTurn();
        expect(
          await lostAfter(casts(`${enemyId} Ends Its Turn in Wall of Fire`), [
            rollsOnes(5),
          ]),
        ).toEqual({ holder: 2, enemy: 5 });
        await table.endTurn();

        // Fireball, 3 charges: 8 damage, of which its holder takes half.
        expect(
          await lostAfter(casts("Use Fireball"), [
            failSaves([enemyId, holderId], FIREBALL_ON_ENEMY),
            rollsOnes(8),
            keepsConcentration,
          ]),
        ).toEqual({ holder: 6, enemy: 13 });
        await table.endTurn();
        await table.endTurn();

        // Burning Hands, the last charge.
        expect(
          await lostAfter(burningHandsFromStaff, [
            failSaves([enemyId], { originAnchorId: holderId }),
            rollsOnes(3),
          ]),
        ).toEqual({ holder: 6, enemy: 16 });
        await table.act(casts("Roll for the Item's Last Charge"), [
          rolls(face),
        ]);

        // A battle ends only once its castings have.
        await table.act(casts("End Concentration"), []);
        expect(await endedSheet(table)).toEqual({
          hp: hitPoints.holder - 6,
          staffs,
          attunements,
        });
      });
    },
  );
});
