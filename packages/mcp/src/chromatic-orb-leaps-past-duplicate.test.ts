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
  rolls,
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
  refuses,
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

const SHIELDER = "shielder";

const wizard = (id: string, initiative: number, spell: string) =>
  character(
    id,
    initiative,
    levelFiveWizardBuild({ preparedSpells: [unitId(spell)] }),
  );

/**
 * A Wizard with Mirror Image, then a Sorcerer with Chromatic Orb, then an Ogre,
 * and then perhaps a Wizard with Shield.
 */
const wizardSorcererAndOgre = (withShielder?: "withShielder") =>
  battleOf({
    battleIdText: "battle:orb-and-mirrors",
    characters: [
      wizard(WIZARD, 20, "mirror_image"),
      character(CASTER, 10, sorcerer()),
      ...(withShielder === undefined ? [] : [wizard(SHIELDER, 3, "shield")]),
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

/** The spell's second act: a level 5 caster has slots of levels 1 to 3. */
const withLevelTwoSlot = (spell: string) => {
  let slotLevel = 0;
  return (act: { readonly summary: string }) =>
    castsSpell(spell)(act) && ++slotLevel === 2;
};

const WRONG_COUNT = "filled dice count does not match current phase";
const WRONG_ROLLS = [
  { value: [{ results: [] }], message: WRONG_COUNT },
  { value: [{ results: [4, 4] }], message: WRONG_COUNT },
  { value: [{ results: [4, 4, 1, 2] }], message: WRONG_COUNT },
  { value: [{ results: [4, 4, 1] }, { results: [4] }], message: WRONG_COUNT },
  {
    value: [{ results: [9, 9, 1] }],
    message: "filled die roll 9 is outside d8",
  },
  { value: [{ results: [0, 4, 4] }], message: "INVALID_ARGUMENTS" },
  { value: [], message: "INVALID_ARGUMENTS" },
];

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

    // .references/srd-5.2.1/spells.md, Shield: "Until the start of your next
    // turn, you have a +5 bonus to AC, including against the triggering attack."
    it.each([
      { shield: "is too weak", total: 25, damage: 9, ogreDamage: 26 },
      {
        shield: "turns the leap's hit into a miss",
        total: 15,
        damage: 0,
        ogreDamage: 0,
      },
    ])(
      "goes on after a Shield against its leap that $shield",
      async ({ total, damage, ogreDamage }) => {
        await Table.play(
          surface,
          wizardSorcererAndOgre("withShielder"),
          async (table) => {
            await table.act(castsSpell("Mirror Image"), []);
            await table.endTurn();
            const shielded = await table.act(
              withLevelTwoSlot("Chromatic Orb"),
              [
                choosesFire,
                inTurn(
                  castsAt(WIZARD, undefined, { distanceFeet: 30 }),
                  leapsTo(SHIELDER, 40),
                ),
                rolls(total),
                duplicateTakesTheHit,
                rollsSpellDamage(4, 4, 1, 2),
              ],
            );
            const cast = await table.react(
              shielded,
              "castTriggeredReactionSpell",
              [
                leapsTo(OGRE, 40),
                rolls(total),
                inTurn(
                  rollsSpellDamage(3, 3, 1, 2),
                  rollsSpellDamage(5, 6, 7, 8),
                ),
              ],
            );
            const lost = (id: string) =>
              (hitPointsOf(shielded, id) ?? 0) - (hitPointsOf(cast, id) ?? 0);
            expect([WIZARD, SHIELDER, OGRE].map(lost)).toEqual([
              0,
              damage,
              ogreDamage,
            ]);
            await table.endTurn();
            expect((await table.acts()).length).toBeGreaterThan(0);
          },
        );
      },
    );

    it("asks again after a wrong roll or leap, and the turn and the battle end", async () => {
      await Table.play(surface, wizardSorcererAndOgre(), async (table) => {
        await table.act(castsSpell("Mirror Image"), []);
        await table.endTurn();
        for (let duplicates = 3; duplicates > 1; duplicates -= 1) {
          await castsOrbAtWizard(table, [1, 2, 3], leapsToNobody);
          for (let turn = 0; turn < 3; turn += 1) await table.endTurn();
        }

        await expect(
          table.act(castsSpell("Chromatic Orb"), [
            choosesFire,
            castsAt(WIZARD, undefined, { distanceFeet: 30 }),
            hits,
            duplicateTakesTheHit,
          ]),
        ).rejects.toThrow("Nobody answers");
        const roll = await table.played("read_battle_state", {});
        for (const { value, message } of WRONG_ROLLS) {
          await refuses(
            table,
            table.settle(roll, [
              (hole) => (hole.kind === "rolledDice" ? { value } : undefined),
            ]),
            message,
            "rolledDice",
          );
        }
        // The hit is known, so the cast can only go on.
        for (const [tool, args, reason] of [
          [
            "cancel_battle_action",
            { expectedSelectionId: "battle-action-selection:3" },
            "acceptedOutcome",
          ],
          ["end_battle", {}, "BATTLE_FILLS_PENDING"],
        ] as const) {
          const { refused, text } = await table.call(tool, args);
          expect(refused, text).toBe(true);
          expect(text).toContain(reason);
        }
        expect((await table.acts()).map(({ label }) => label)).toEqual([]);

        const leap = await refuses(
          table,
          table.settle(roll, [rollsSpellDamage(4, 4, 1), leapsTo(WIZARD, 30)]),
          "invalid",
        );
        const cast = await table.settle(leap, [
          leapsTo(OGRE, 40),
          hits,
          rollsSpellDamage(4, 4, 1),
        ]);
        expect(hitPointsOf(cast, OGRE)).toBe(
          (hitPointsOf(leap, OGRE) ?? 0) - 9,
        );
        await table.goesOn();
      });
    }, 60_000);
  },
);
