// No two acts a turn offers read the same, on either tool surface.
import { combatantId } from "@dnd/battle-runtime";
import { describe, expect, it } from "vitest";
import { repeatedActTexts } from "../../battle-runtime/src/battle-act-distinct-summaries.test-support.ts";
import { characterSheet } from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import { barbarianLevelPathScenario } from "../../character-creation-runtime/src/barbarian-level-path-scenario.test-support.ts";
import { bardLevelPathScenario } from "../../character-creation-runtime/src/bard-level-path-scenario.test-support.ts";
import {
  type ClassLevelPathScenario,
  createClassLevelPathBuild,
} from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { clericLevelPathScenario } from "../../character-creation-runtime/src/cleric-level-path-scenario.test-support.ts";
import { monkLevelPathScenario } from "../../character-creation-runtime/src/monk-level-path-scenario.test-support.ts";
import { paladinLevelPathScenario } from "../../character-creation-runtime/src/paladin-level-path-scenario.test-support.ts";
import { rangerLevelPathScenario } from "../../character-creation-runtime/src/ranger-level-path-scenario.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import { rogueLevelPathScenario } from "../../character-creation-runtime/src/rogue-level-path-scenario.test-support.ts";
import { wizardLevelPathScenario } from "../../character-creation-runtime/src/wizard-level-path-scenario.test-support.ts";
import {
  attacksFrom,
  castsAt,
  declines,
  hits,
  misses,
  rolls,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import {
  battleOf,
  longswordFighterScenario,
  ogre,
} from "./damage-reaction-battle.test-support.ts";
import {
  OGRE,
  SURFACES,
  Table,
  hitPointsOf,
} from "./damage-reaction-table.test-support.ts";

const WIZARD = "wizard";
const LEVEL = 9;

/** Characters of level 9, one of each path, who act in this order. */
const party = (
  scenarios: Readonly<Record<string, ClassLevelPathScenario>>,
  firstInitiative: number,
) =>
  Object.entries(scenarios).map(([id, scenario], index) =>
    characterSheet({
      characterIdText: `character:${id}`,
      combatantId: combatantId(id),
      build: createClassLevelPathBuild(scenario, unitLibrary, LEVEL),
      initiative: firstInitiative - index,
      unitLibrary,
    }),
  );

const nothingRepeats = async (table: Table) =>
  expect(repeatedActTexts(await table.acts())).toEqual([]);

const says =
  (summary: string) =>
  (act: { readonly summary: string }): boolean =>
    act.summary === summary;

describe.each(SURFACES)("the acts on the %s surface", (surface) => {
  it("say which weapon change, damage and slot they are, from a Longsword through Shield to the end of the battle", async () => {
    const battle = battleOf({
      battleIdText: "battle:distinct-acts",
      characters: [
        ...party({ fighter: longswordFighterScenario }, 20),
        ...party({ [WIZARD]: wizardLevelPathScenario }, 5),
      ],
      monsters: [ogre(OGRE, 10)],
    });
    await Table.play(surface, battle, async (table) => {
      await nothingRepeats(table);
      await table.act(
        says(
          "Take the Attack action with Unarmed Strike. Stow Longsword first.",
        ),
        [attacksFrom(OGRE, 5), hits, rollsTwos, declines],
      );
      await nothingRepeats(table);
      // The Longsword is stowed, so there is nothing to drop.
      expect(
        (await table.acts()).filter(({ summary }) =>
          summary.includes("Longsword first"),
        ),
      ).toEqual([]);
      await table.endTurn();

      await nothingRepeats(table);
      const answers = [attacksFrom(WIZARD, 5), rolls(15), rollsTwos, declines];
      const hit = await table.act(
        says("Take the Attack action with Greatclub. Damage: 13 bludgeoning."),
        answers,
      );
      const missed = await table.react(
        hit,
        "castTriggeredReactionSpell",
        answers,
      );
      expect(hitPointsOf(missed, WIZARD)).toBe(hitPointsOf(hit, WIZARD));
      await nothingRepeats(table);
      await table.endTurn();

      await nothingRepeats(table);
      const cast = await table.act(
        says("Use Ray of Sickness. Level 2 Spell Slot."),
        [castsAt(OGRE, undefined, { distanceFeet: 5, cover: "none" }), misses],
      );
      expect(cast.operation.result.result?.tag).toBe("resolved");
      await nothingRepeats(table);
      await table.goesOn();
    });
  });

  it("differ on the first turn of a character of any class path", async () => {
    const characters = party(
      {
        barbarian: barbarianLevelPathScenario,
        bard: bardLevelPathScenario,
        cleric: clericLevelPathScenario,
        fighter: longswordFighterScenario,
        monk: monkLevelPathScenario,
        paladin: paladinLevelPathScenario,
        ranger: rangerLevelPathScenario,
        rogue: rogueLevelPathScenario,
        [WIZARD]: wizardLevelPathScenario,
      },
      20,
    );
    const battle = battleOf({
      battleIdText: "battle:distinct-acts",
      characters,
      monsters: [ogre(OGRE, 1)],
    });
    await Table.play(surface, battle, async (table) => {
      for (const _character of characters) {
        await nothingRepeats(table);
        await table.endTurn();
      }
    });
  });
});
