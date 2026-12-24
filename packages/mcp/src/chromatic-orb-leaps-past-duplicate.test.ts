import { combatantId } from "@dnd/battle-runtime";
import { unitId } from "@dnd/shared/game-facts";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  characterSheet,
  levelFiveWizardBuild,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import {
  castsAt,
  hits,
  inTurn,
  leapsTo,
  leapsToNobody,
  noting,
  rollsSpellDamage,
} from "./damage-reaction-answers.test-support.ts";
import { battleOf, ogre } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  CASTER,
  type Json,
  OGRE,
  SURFACES,
  Table,
  hitPointsOf,
  offeredCommands,
} from "./damage-reaction-table.test-support.ts";
import {
  WIZARD,
  castsSpell,
  choosesFire,
  sorcerer,
} from "./impossible-spell-battle.test-support.ts";

const character = (
  id: string,
  initiative: number,
  build: Parameters<typeof characterSheet>[0]["build"],
) =>
  characterSheet({
    characterIdText: `character:${id}`,
    combatantId: combatantId(id),
    build,
    initiative,
    unitLibrary,
  });

/** A Wizard with Mirror Image, then a Sorcerer with Chromatic Orb, then an Ogre. */
const wizardSorcererAndOgre = () =>
  battleOf({
    battleIdText: "battle:orb-and-mirrors",
    characters: [
      character(
        WIZARD,
        20,
        levelFiveWizardBuild({ preparedSpells: [unitId("mirror_image")] }),
      ),
      character(CASTER, 10, sorcerer()),
    ],
    monsters: [ogre(OGRE, 5)],
  });

const DuplicatesRollSchema = Schema.Struct({
  duplicateHitInterceptionRoll: Schema.Struct({
    remainingDuplicates: Schema.Number,
  }),
});
/** One of the duplicates takes the hit: a d6 shows 3 or higher. */
const duplicateTakesTheHit: Answer = (hole) =>
  Schema.is(DuplicatesRollSchema)(hole)
    ? {
        value: [
          {
            results: Array.from(
              { length: hole.duplicateHitInterceptionRoll.remainingDuplicates },
              () => 6,
            ),
          },
        ],
      }
    : undefined;

/** Casts the orb at the Wizard, and tells what it asked and what it left. */
async function castsOrbAtWizard(
  table: Table,
  dice: readonly [number, number, number],
  leaps: Answer,
) {
  const questions: Json[] = [];
  const played = await table.act(castsSpell("Chromatic Orb"), [
    noting(questions),
    choosesFire,
    inTurn(castsAt(WIZARD, undefined, { distanceFeet: 30 }), leaps),
    hits,
    duplicateTakesTheHit,
    rollsSpellDamage(...dice),
  ]);
  return {
    played,
    asked: questions.map(({ kind }) => kind),
    leapDecisions: questions.flatMap((hole, index) =>
      hole.decidesOnlyLeap === true ? [index] : [],
    ),
    duplicates: questions
      .filter(Schema.is(DuplicatesRollSchema))
      .map((hole) => hole.duplicateHitInterceptionRoll.remainingDuplicates),
  };
}

const AT_THE_DUPLICATE = [
  "damageTypeChoice",
  "targetChoice",
  "attackRoll",
  "rolledDice", // the duplicates
  "rolledDice", // the orb's damage, which nobody takes
];
const AT_A_CREATURE = ["targetChoice", "attackRoll", "rolledDice"];

/** The dice, what the orb leaps to, what it asks about the leap, and its damage. */
const CASTS = [
  {
    dice: [4, 4, 1],
    leaps: leapsTo(OGRE, 40),
    asked: AT_A_CREATURE,
    ogreDamage: 9,
  },
  { dice: [1, 2, 3], leaps: leapsToNobody, asked: [], ogreDamage: 0 },
  {
    dice: [2, 5, 2],
    leaps: leapsToNobody,
    asked: ["targetChoice", "targetSpatialFacts"],
    ogreDamage: 0,
  },
] as const;

// .references/srd-5.2.1/spells.md, Mirror Image: "one of the duplicates is hit
// instead of you, and the duplicate is destroyed. The duplicates otherwise
// ignore all other damage and effects. The spell ends when all three
// duplicates are destroyed." Chromatic Orb: "If you roll the same number on two
// or more of the d8s, the orb leaps to a different target of your choice within
// 30 feet of the target."
describe.each(SURFACES)(
  "Chromatic Orb hitting Mirror Image duplicates on the %s surface",
  (surface) => {
    it("leaps on when dice match and somebody is near, until the last duplicate is gone and the battle ends", async () => {
      await Table.play(surface, wizardSorcererAndOgre(), async (table) => {
        const mirrored = await table.act(castsSpell("Mirror Image"), []);
        const wizardHitPoints = hitPointsOf(mirrored, WIZARD) ?? 0;
        let ogreHitPoints = hitPointsOf(mirrored, OGRE) ?? 0;
        await table.endTurn();

        for (const [index, { dice, leaps, asked, ogreDamage }] of [
          ...CASTS.entries(),
        ]) {
          const cast = await castsOrbAtWizard(table, dice, leaps);
          expect(cast.duplicates).toEqual([CASTS.length - index]);
          expect(cast.asked).toEqual([...AT_THE_DUPLICATE, ...asked]);
          // Only the roll that nobody takes is marked as deciding the leap.
          expect(cast.leapDecisions).toEqual([AT_THE_DUPLICATE.length - 1]);
          ogreHitPoints -= ogreDamage;
          expect(hitPointsOf(cast.played, OGRE)).toBe(ogreHitPoints);
          expect(hitPointsOf(cast.played, WIZARD)).toBe(wizardHitPoints);
          // The turns of the Sorcerer, the Ogre and the Wizard.
          for (let turn = 0; turn < 3; turn += 1) await table.endTurn();
        }

        // Mirror Image has ended: the next hit is the Wizard's own, who could
        // react to it.
        const hit = await castsOrbAtWizard(table, [1, 2, 3], leapsToNobody);
        expect(hit.duplicates).toEqual([]);
        expect(offeredCommands(hit.played)).toContain(
          "castTriggeredReactionSpell",
        );
        const dealt = await table.passes(hit.played, [
          rollsSpellDamage(1, 2, 3),
        ]);
        expect(hitPointsOf(dealt, WIZARD)).toBe(wizardHitPoints - 6);
        await table.goesOn();
      });
    }, 60_000);
  },
);
