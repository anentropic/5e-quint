import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  castsAt,
  hits,
  noting,
  rollsSpellDamage,
} from "./damage-reaction-answers.test-support.ts";
import { orbAndMirrorWizards } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  type Json,
  OGRE,
  SURFACES,
  Table,
  WIZARD,
  casts,
  hitPointsOf,
} from "./damage-reaction-table.test-support.ts";

const DuplicatesRollSchema = Schema.Struct({
  duplicateHitInterceptionRoll: Schema.Struct({
    remainingDuplicates: Schema.Number,
  }),
});
const LeapTargetSchema = Schema.Struct({
  spellLeapTargetSpatialFactRequest: Schema.Struct({
    previousTargetId: Schema.String,
    rangeFeet: Schema.Number,
  }),
  spellTargetSpatialFactRequest: Schema.Struct({
    sourceProcedureRef: Schema.String,
  }),
});

const choosesFire: Answer = (hole) =>
  hole.kind === "damageTypeChoice" ? { value: "fire" } : undefined;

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

/** Leaps to the creature, within the range that the question names. */
const leapsTo =
  (targetId: string): Answer =>
  (hole) =>
    Schema.is(LeapTargetSchema)(hole)
      ? castsAt(
          targetId,
          () => [
            {
              kind: "spellLeapTargetWithinRange",
              ...hole.spellLeapTargetSpatialFactRequest,
              sourceProcedureRef:
                hole.spellTargetSpatialFactRequest.sourceProcedureRef,
              targetId,
            },
          ],
          { distanceFeet: 30 },
        )(hole)
      : undefined;

/** Casts the orb at the Wizard, and tells what it asked and what it left. */
async function castsOrbAtWizard(
  table: Table,
  dice: readonly [number, number, number],
) {
  const questions: Json[] = [];
  const played = await table.act(casts("Chromatic Orb"), [
    noting(questions),
    choosesFire,
    leapsTo(OGRE),
    castsAt(WIZARD, undefined, { distanceFeet: 30 }),
    hits,
    duplicateTakesTheHit,
    rollsSpellDamage(...dice),
  ]);
  return {
    played,
    asked: questions.map(({ kind }) => kind),
    leapDecisions: questions.map((hole) => hole.decidesOnlyLeap === true),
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

// .references/srd-5.2.1/spells.md, Mirror Image: "one of the duplicates is hit
// instead of you, and the duplicate is destroyed. The duplicates otherwise
// ignore all other damage and effects. The spell ends when all three
// duplicates are destroyed." Chromatic Orb: "If you roll the same number on two
// or more of the d8s, the orb leaps to a different target of your choice within
// 30 feet of the target."
describe.each(SURFACES)(
  "Chromatic Orb hitting Mirror Image duplicates on the %s surface",
  (surface) => {
    it("leaps on when dice match, until the last duplicate is gone and the battle ends", async () => {
      await Table.play(surface, orbAndMirrorWizards(), async (table) => {
        const mirrored = await table.act(casts("Mirror Image"), []);
        const wizardHitPoints = hitPointsOf(mirrored, WIZARD) ?? 0;
        let ogreHitPoints = hitPointsOf(mirrored, OGRE) ?? 0;
        await table.endTurn();

        for (const { duplicates, dice, leaps } of [
          { duplicates: 3, dice: [4, 4, 1], leaps: true },
          { duplicates: 2, dice: [1, 2, 3], leaps: false },
          { duplicates: 1, dice: [2, 5, 2], leaps: true },
        ] as const) {
          const cast = await castsOrbAtWizard(table, dice);
          expect(cast.duplicates).toEqual([duplicates]);
          expect(cast.asked).toEqual([
            ...AT_THE_DUPLICATE,
            ...(leaps ? AT_A_CREATURE : []),
          ]);
          // Only the duplicate's damage roll is marked as deciding the leap.
          expect(cast.leapDecisions).toEqual(
            cast.asked.map((_, index) => index === AT_THE_DUPLICATE.length - 1),
          );
          if (leaps) ogreHitPoints -= dice[0] + dice[1] + dice[2];
          expect(hitPointsOf(cast.played, OGRE)).toBe(ogreHitPoints);
          expect(hitPointsOf(cast.played, WIZARD)).toBe(wizardHitPoints);
          // The turns of the caster, the Ogre and the Wizard.
          for (let turn = 0; turn < 3; turn += 1) await table.endTurn();
        }

        // Mirror Image has ended: the next hit is the Wizard's own.
        const unmirrored = await castsOrbAtWizard(table, [1, 2, 3]);
        expect(unmirrored.asked).toEqual([
          "damageTypeChoice",
          ...AT_A_CREATURE,
        ]);
        expect(unmirrored.duplicates).toEqual([]);
        expect(hitPointsOf(unmirrored.played, WIZARD)).toBe(
          wizardHitPoints - 6,
        );
        await table.goesOn();
      });
    }, 60_000);
  },
);
