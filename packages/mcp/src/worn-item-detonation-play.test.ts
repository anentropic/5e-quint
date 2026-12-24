// SRD 5.2.1 magic-items.md, "Necklace of Fireballs": "You can take a Magic
// action to detach a bead and throw it up to 60 feet away. When it reaches the
// end of its trajectory, the bead detonates as a level 3 Fireball (save DC 15).
// You can hurl multiple beads, or even the whole necklace, at one time. When
// you do so, increase the damage of the Fireball by 1d6 for each bead after the
// first (maximum 12d6)."
import assert from "node:assert/strict";
import { combatantId } from "@dnd/battle-runtime";
import type { CharacterSheet } from "@dnd/character-sheet-runtime";
import { resourceCount } from "@dnd/shared/types";
import { Schema } from "effect";
import { expect, it } from "vitest";
import { SHARED_HOST_TEST_TIMEOUT_MILLISECONDS } from "../../../scripts/shared-host-test-policy.mjs";
import {
  battleSessionFromSheets,
  characterSheet,
  levelFiveLegalFighterBuild,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import { ownedWornItem } from "../../character-creation-runtime/src/worn-item.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  hitPointsOf,
  SURFACES,
  Table,
  type Answer,
  type Battle,
  type Json,
} from "./damage-reaction-table.test-support.ts";

const WEARER = "necklace-wearer";
const ENEMY = "necklace-enemy";
const BEADS = 3;
const necklace = ownedWornItem(
  "necklace:one",
  "magic_item_necklace_of_fireballs",
);

/** A Fighter who wears the necklace and acts first, and another one. */
function necklaceBattle(): Battle {
  const build = levelFiveLegalFighterBuild();
  const wearer = characterSheet({
    characterIdText: `character:${WEARER}`,
    combatantId: combatantId(WEARER),
    build: {
      ...build,
      equipment: {
        ...build.equipment,
        owned: [
          ...build.equipment.owned,
          { ...necklace, remaining: resourceCount(BEADS) },
        ],
        loadout: { wornItems: [necklace.instanceId] },
      },
    },
    initiative: 20,
  });
  const enemy = characterSheet({
    characterIdText: `character:${ENEMY}`,
    combatantId: combatantId(ENEMY),
    build,
    initiative: 10,
  });
  return {
    session: battleSessionFromSheets({
      battleIdText: "battle:necklace-play",
      characters: [wearer, enemy],
      monsters: [],
    }),
    sheets: [wearer.sheet, enemy.sheet].map((sheet) => {
      assert(hasHistory(sheet));
      return sheet;
    }),
  };
}

/** Whether the sheet has the history of its creation, which a game keeps. */
const hasHistory = (
  sheet: ReturnType<typeof characterSheet>["sheet"],
): sheet is CharacterSheet => sheet.build.development !== undefined;

const throws = ({ summary }: { readonly summary: string }) =>
  summary.startsWith("Throw ");

const Inspected = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      detail: Schema.Struct({
        build: Schema.Struct({
          equipment: Schema.Struct({
            owned: Schema.Array(JsonSchema),
            loadout: JsonSchema,
          }),
        }),
      }),
    }),
  }),
});

it.each(SURFACES)(
  "the %s surface plays a throw of two beads, and the sheet keeps the third",
  (surface) =>
    Table.play(surface, necklaceBattle(), async (table) => {
      expect(
        (await table.acts()).filter(throws).map(({ summary }) => summary),
      ).toEqual([
        "Throw 1 charge from necklace:one.",
        "Throw 2 charges from necklace:one.",
        "Throw 3 charges from necklace:one.",
      ]);
      const before = hitPointsOf(
        await table.played("discover_battle_acts", {}),
        ENEMY,
      );

      const asked: Json[] = [];
      const answers =
        (kind: string, fill: Json): Answer =>
        (hole) => {
          if (hole.kind !== kind) return undefined;
          asked.push(hole);
          return fill;
        };
      const thrown = await table.act(
        ({ summary }) => summary.startsWith("Throw 2 charges"),
        [
          answers("savingThrowOutcome", {
            value: {
              area: {
                kind: "pointOriginSphereSaveDamageArea",
                originAnchor: { kind: "tableSelectedPoint" },
                affectedTargetIds: [ENEMY],
                objectIgnitionFacts: [
                  {
                    objectId: "hay-bale",
                    disposition: { kind: "flammableUnattended" },
                  },
                ],
              },
              outcomes: [
                {
                  targetId: ENEMY,
                  succeeded: true,
                  d20TestRoll: { tag: "single", naturalD20: 18 },
                },
              ],
            },
          }),
          answers("rolledDice", {
            value: [{ results: Array.from({ length: 9 }, () => 2) }],
          }),
        ],
      );
      expect(asked).toMatchObject([
        {
          kind: "savingThrowOutcome",
          ability: "dex",
          dc: { kind: "fixed", dc: 15 },
          areaInput: { rangeFeet: 60, radiusFeet: 20 },
        },
        { kind: "rolledDice" },
      ]);
      // 9d6 of 2 is 18, half on the save.
      expect(hitPointsOf(thrown, ENEMY)).toBe(Number(before) - 9);
      expect(thrown.operation.result.result?.objectIgnitions).toMatchObject([
        { kind: "startsBurning", objectId: "hay-bale" },
      ]);
      expect((await table.acts()).filter(throws)).toEqual([]);

      await table.goesOn();
      const { json } = await table.call("inspect_character_session", {
        characterId: `character:${WEARER}`,
      });
      const { owned, loadout } =
        Schema.decodeUnknownSync(Inspected)(json).operation.result.detail.build
          .equipment;
      expect(owned).toContainEqual(
        expect.objectContaining({
          instanceId: necklace.instanceId,
          remaining: 1,
        }),
      );
      expect(loadout.wornItems).toEqual([necklace.instanceId]);
    }),
  SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
);
