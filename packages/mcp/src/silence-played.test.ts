// SRD 5.2.1 spells.md, "Silence": "Any creature or object entirely inside the
// Sphere has Immunity to Thunder damage, and creatures have the Deafened
// condition while entirely inside it. Casting a spell that includes a Verbal
// component is impossible there."
import { describe, expect, it } from "vitest";
import { SHARED_HOST_TEST_TIMEOUT_MILLISECONDS } from "../../../scripts/shared-host-test-policy.mjs";
import { cancelsAction } from "./cancelled-action.test-support.ts";
import { createCharacter } from "./created-character.test-support.ts";
import {
  attacksFrom,
  noting,
  rollsSpellDamage,
  rollsTwos,
  thunderwaveArea,
} from "./damage-reaction-answers.test-support.ts";
import {
  type Answer,
  type Json,
  OGRE,
  SURFACES,
  type Surface,
  Table,
  casts,
  hitPointsOf,
  offeredCommands,
  reactionIsAvailable,
} from "./damage-reaction-table.test-support.ts";

const BARD = "bard";
const SORCERER = "sorcerer";
const REPORT = "Report Creatures in the Soundless Area";

const silences =
  (insideIds: readonly string[]): Answer =>
  (hole) =>
    hole.kind === "spellAreaChoice"
      ? { value: { kind: "soundlessArea", areaId: "silence", insideIds } }
      : undefined;

const ogreFailsAgainstThunderwave: Answer = (hole) =>
  hole.kind === "savingThrowOutcome"
    ? {
        value: {
          area: thunderwaveArea(SORCERER, [OGRE]),
          outcomes: [
            {
              targetId: OGRE,
              succeeded: false,
              d20TestRoll: { tag: "single", naturalD20: 2 },
            },
          ],
        },
      }
    : undefined;

/** A roll that hits the Sorcerer, but not through Shield. */
const barelyHits: Answer = (hole) =>
  hole.kind === "attackRoll"
    ? { value: { total: 15, d20TestRoll: { tag: "single", naturalD20: 9 } } }
    : undefined;

/** Reports who is inside the soundless area, as this surface does. */
async function reportInside(
  surface: Surface,
  table: Table,
  insideIds: readonly string[],
) {
  const act = (await table.acts()).find(casts(REPORT));
  if (act === undefined) throw new Error("No report is offered.");
  return surface === "chatgpt"
    ? table.call("report_aura_members", {
        ...act.arguments,
        memberIds: insideIds,
      })
    : table.call("resolve_battle_act", {
        subject: { ...act.subject, insideIds },
      });
}

const spellActs = async (table: Table, spell: string) =>
  (await table.acts())
    .filter(({ label }) => label.includes(spell))
    .map(({ label, summary }) => `${label}: ${summary}`);

/** The Ogre's Greatclub reaches the Sorcerer. */
const ogreAttacks = (table: Table) =>
  table.act(casts("Greatclub"), [
    attacksFrom(SORCERER, 5),
    barelyHits,
    rollsTwos,
  ]);

/** A Bard 3, then an Ogre, then a Sorcerer 3, both made with the tools. */
async function openBattle(table: Table): Promise<void> {
  const bard = await createCharacter(table, {
    draftId: "draft:silent-bard",
    classPath: Array<string>(3).fill("class_bard"),
    abilityScores: { str: 8, dex: 14, con: 13, int: 12, wis: 10, cha: 15 },
    takes: ["silence"],
  });
  const sorcerer = await createCharacter(table, {
    draftId: "draft:subtle-sorcerer",
    classPath: Array<string>(3).fill("class_sorcerer"),
    abilityScores: { str: 8, dex: 13, con: 14, int: 12, wis: 10, cha: 15 },
    takes: ["shield", "thunderwave", "sorcerer_subtle_spell"],
  });
  const character = (
    characterId: string,
    combatantId: string,
    initiative: number,
  ) => ({
    kind: "characterSession",
    ammunitionStocks: [],
    characterId,
    combatantId,
    initiative,
  });
  await table.played("start_battle", {
    battleId: "battle:silence",
    initiativeMode: "direct",
    companionAdmissions: [],
    initialCombatants: [
      character(bard, BARD, 20),
      {
        kind: "statBlock",
        ammunitionStocks: [],
        statBlockId: "stat_block_ogre",
        combatantId: OGRE,
        initiative: 10,
        admissionSource: { kind: "encounterParticipant" },
      },
      character(sorcerer, SORCERER, 5),
    ],
  });
}

describe.each(SURFACES)("Silence played on the %s surface", (surface) => {
  it(
    "stops Shield and all but a Subtle Thunderwave until the Sorcerer steps out",
    () =>
      Table.open(surface, async (table) => {
        await openBattle(table);
        const questions: Json[] = [];
        await table.act(casts("Silence"), [
          noting(questions),
          silences([OGRE, SORCERER]),
        ]);
        expect(questions).toMatchObject([
          {
            kind: "spellAreaChoice",
            area: { kind: "pointOriginSphere", radiusFeet: 20 },
          },
        ]);
        await table.endTurn();

        const offered = await ogreAttacks(table);
        expect(offeredCommands(offered)).not.toContain(
          "castTriggeredReactionSpell",
        );
        const struck = await table.passes(offered, [rollsTwos]);
        expect(struck.operation.result.result?.tag).toBe("resolved");
        expect(reactionIsAvailable(struck, SORCERER)).toBe(true);
        await table.endTurn();

        const silenced = await spellActs(table, "Thunderwave");
        expect(silenced).toHaveLength(2);
        expect(silenced.filter((act) => !act.includes("Subtle"))).toEqual([]);
        const unharmed = await table.act(casts("Thunderwave"), [
          ogreFailsAgainstThunderwave,
          rollsSpellDamage(4, 4),
        ]);
        expect(hitPointsOf(unharmed, OGRE)).toBe(hitPointsOf(struck, OGRE));
        await reportInside(surface, table, []);
        await table.endTurn();

        await table.endTurn();
        const hit = await ogreAttacks(table);
        expect(offeredCommands(hit)).toContain("castTriggeredReactionSpell");
        const shielded = await table.passes(
          await table.react(hit, "castTriggeredReactionSpell", []),
          [],
        );
        expect(reactionIsAvailable(shielded, SORCERER)).toBe(false);
        expect(hitPointsOf(shielded, SORCERER)).toBe(
          hitPointsOf(struck, SORCERER),
        );
        await table.endTurn();

        const thunder = await table.act(casts("Thunderwave"), [
          ogreFailsAgainstThunderwave,
          rollsSpellDamage(4, 4),
        ]);
        expect(hitPointsOf(thunder, OGRE)).toBe(
          Number(hitPointsOf(unharmed, OGRE)) - 8,
        );
        await table.endTurn();

        await table.act(casts("End Concentration"), []);
        expect(await spellActs(table, REPORT)).toEqual([]);
        await table.goesOn();
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );

  it(
    "refuses each wrong answer once, then cancels Silence, or ends it, and the battle ends",
    () =>
      Table.open(surface, async (table) => {
        await openBattle(table);
        const wrong = [
          {
            insideIds: [OGRE, OGRE],
            message: "Report each creature inside a soundless area once.",
          },
          {
            insideIds: ["nobody"],
            message:
              "The creatures inside a soundless area must be in the battle.",
          },
        ];
        for (const { insideIds, message } of wrong) {
          await expect(
            table.act(casts("Silence"), [silences(insideIds)]),
          ).rejects.toThrow(message);
          await cancelsAction(table);
        }
        await table.act(casts("Silence"), [silences([OGRE])]);
        for (const { insideIds, message } of wrong) {
          expect(
            (await reportInside(surface, table, insideIds)).text,
          ).toContain(message);
        }
        expect(await spellActs(table, REPORT)).toEqual([
          `${REPORT}: Report which creatures are entirely inside the soundless area of ${BARD}. Last report: ${OGRE}.`,
        ]);
        await table.act(casts("End Concentration"), []);
        await table.goesOn();
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );
});
