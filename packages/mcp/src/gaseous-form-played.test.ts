import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { createClassLevelPathBuild } from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import { wizardLevelPathScenario } from "../../character-creation-runtime/src/wizard-level-path-scenario.test-support.ts";
import {
  attacksFrom,
  castsAt,
  hits,
  keepsConcentration,
  losesConcentration,
  rolls,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { cancels, stateOf } from "./cancelled-battle-action.test-support.ts";
import { tenFeet, twoOgresAnd } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  CASTER,
  type Json,
  OGRE,
  SECOND_OGRE,
  SURFACES,
  Table,
  casts,
  hitPointsOf,
  offeredCommands,
} from "./damage-reaction-table.test-support.ts";
import { refuses } from "./impossible-spell-battle.test-support.ts";

/** A Wizard 9 who prepared Gaseous Form, on its turn before those of two Ogres. */
const gaseousFormWizardAndTwoOgres = () => {
  const { levels } = wizardLevelPathScenario;
  const choices = levels[8].choices.map((choice) => {
    const replaced = choice.choiceKey.includes("prepared") ? "fireball" : "fly";
    return {
      ...choice,
      optionIds: choice.optionIds.map((optionId) =>
        optionId === replaced ? "gaseous_form" : optionId,
      ),
    };
  });
  return twoOgresAnd(
    createClassLevelPathBuild(
      { ...wizardLevelPathScenario, levels: { ...levels, 8: { choices } } },
      unitLibrary,
      9,
    ),
  );
};

const TargetListHoleSchema = Schema.Struct({
  sourceProcedureRef: Schema.String,
  requiresKnownWillingTargets: Schema.Literal(true),
  spellTargetSpatialFactRequest: Schema.Struct({ casterId: Schema.String }),
});

/** Touches each creature, and says of the others that these are willing. */
const castsAtEach =
  (targetIds: readonly string[], willingIds = targetIds): Answer =>
  (hole) => {
    if (hole.kind !== "spellTargetList") return undefined;
    const {
      sourceProcedureRef,
      spellTargetSpatialFactRequest: { casterId },
    } = Schema.decodeUnknownSync(TargetListHoleSchema)(hole);
    const fact = (kind: string) => (targetId: string) => ({
      kind,
      casterId,
      targetId,
      sourceProcedureRef,
    });
    return {
      value: { targetIds },
      spatialFacts: [
        ...targetIds.map(fact("spellTarget")),
        ...willingIds
          .filter((targetId) => targetId !== casterId)
          .map(fact("spellTargetKnownWilling")),
      ],
    };
  };

/** Hits the Wizard's Armor Class of 12, but not with a Shield up. */
const BARELY_HITS = rolls(15);

const NOT_WILLING =
  "A mist cloud form spell's target must be a willing creature within reach of a touch.";

/** Touches this creature, with these facts about these creatures. */
const claims =
  (
    targetId: string,
    facts: readonly (readonly [kind: string, targetId: string])[],
  ): Answer =>
  ({ kind: question, procedureRef: sourceProcedureRef }) =>
    question === "targetChoice"
      ? {
          value: targetId,
          spatialFacts: facts.map(([kind, about]) => ({
            kind,
            casterId: CASTER,
            targetId: about,
            sourceProcedureRef,
          })),
        }
      : undefined;

/** Not near, not willing, someone else is willing, and nobody's name. */
const WRONG_TARGETS = [
  [claims(OGRE, []), NOT_WILLING],
  [claims(OGRE, [["spellTargetKnownWilling", OGRE]]), NOT_WILLING],
  [claims(OGRE, [["spellTarget", OGRE]]), NOT_WILLING],
  [
    claims(OGRE, [
      ["spellTarget", OGRE],
      ["spellTargetKnownWilling", SECOND_OGRE],
    ]),
    NOT_WILLING,
  ],
  [
    claims("nobody", [
      ["spellTarget", "nobody"],
      ["spellTargetKnownWilling", "nobody"],
    ]),
    NOT_WILLING,
  ],
] as const;

/** Nobody, one twice, one too many, nobody's name, and one not willing. */
const WRONG_TARGET_LISTS = [
  [castsAtEach([]), "Spell must target at least 1 creature."],
  [castsAtEach([OGRE, OGRE]), "Spell target list must not repeat a target."],
  [
    castsAtEach([CASTER, OGRE, SECOND_OGRE]),
    "Spell can target at most 2 creatures.",
  ],
  [castsAtEach(["nobody"]), "Spell targets must be combatants"],
  [
    castsAtEach([CASTER, OGRE], []),
    "Spell targets must be known willing combatants.",
  ],
] as const;

const fliesUp: Answer = (hole) =>
  hole.kind === "movement" ? { value: tenFeet("fly", []) } : undefined;

const labels = async (table: Table) =>
  (await table.acts()).map(({ label }) => label);

/** The second Ogre hits with its Greatclub for 2d8 + 4, each die a 2. */
const secondOgreHits = (
  table: Table,
  targetId: string,
  concentration: Answer = keepsConcentration,
) =>
  table.act(casts("Greatclub"), [
    attacksFrom(targetId, 5),
    hits,
    rollsTwos,
    concentration,
  ]);

const endsMistyForm = (table: Table) =>
  table.act(({ label }) => label === "End Misty Form", []);

/** Answers where the end of the form's Fly Speed leaves the creature. */
const comesDown = (table: Table, value: Json) =>
  table.act(casts("Resolve the end of a granted Fly Speed"), [
    (hole) =>
      hole.kind === "grantedFlightEndDisposition" ? { value } : undefined,
  ]);

const speedOf = (played: Awaited<ReturnType<Table["act"]>>, id: string) =>
  played.operation.result.envelope.checkpoint.combatants.find(
    ({ combatantId }) => combatantId === id,
  )?.movement.speedFeet;

// .references/srd-5.2.1/spells.md, "Gaseous Form".
describe.each(SURFACES)("Gaseous Form played on the %s surface", (surface) => {
  it("turns a willing creature to mist, which flies, is hit and ends it", async () => {
    await Table.play(surface, gaseousFormWizardAndTwoOgres(), async (table) => {
      const gaseousForms = (await table.acts()).filter(casts("Gaseous Form"));
      expect(gaseousForms).toHaveLength(3);
      const cast = await table.act(casts("Gaseous Form"), [castsAt(OGRE)]);
      expect(speedOf(cast, OGRE)).toBe(10);
      await table.endTurn();

      expect(await labels(table)).toEqual([
        "Dash",
        "Disengage",
        "Dodge",
        "Help",
        "End Misty Form",
        "Move",
        "Ready",
        "End Turn",
      ]);
      await table.act(({ label }) => label === "Move", [fliesUp]);
      await table.endTurn();

      const hit = await secondOgreHits(table, OGRE);
      expect(hitPointsOf(hit, OGRE)).toBe((hitPointsOf(cast, OGRE) ?? 0) - 4);
      await table.endTurn();
      await table.endTurn();

      const ended = await endsMistyForm(table);
      expect(speedOf(ended, OGRE)).toBe(40);
      await comesDown(table, {
        kind: "cannotStopFall",
        reactionSpellTargetFacts: [],
      });
      // It used its action to end the form, and handles objects again.
      expect(await labels(table)).toContain("Interact with an Object");
      await table.goesOn();
    });
  });

  it("turns two creatures to mist from a level 4 slot, and each ends its own", async () => {
    await Table.play(surface, gaseousFormWizardAndTwoOgres(), async (table) => {
      const [, atLevel4] = (await table.acts()).filter(casts("Gaseous Form"));
      const cast = await table.act(
        (act) => JSON.stringify(act) === JSON.stringify(atLevel4),
        [castsAtEach([CASTER, OGRE])],
      );
      expect(speedOf(cast, CASTER)).toBe(10);
      expect(speedOf(cast, OGRE)).toBe(10);
      expect((await table.acts()).filter(casts("Fire Bolt"))).toEqual([]);
      await table.endTurn();
      await table.endTurn();

      const hit = await secondOgreHits(table, CASTER);
      expect(hitPointsOf(hit, CASTER)).toBe(
        (hitPointsOf(cast, CASTER) ?? 0) - 4,
      );
      await table.endTurn();

      const casterBack = await endsMistyForm(table);
      expect(speedOf(casterBack, CASTER)).toBe(30);
      expect(speedOf(casterBack, OGRE)).toBe(10);
      await comesDown(table, { kind: "notAloft" });
      await table.endTurn();
      const ogreBack = await endsMistyForm(table);
      expect(speedOf(ogreBack, OGRE)).toBe(40);
      await comesDown(table, { kind: "notAloft" });
      await table.goesOn();
    });
  });

  it("returns a caster that loses Concentration to its own form", async () => {
    await Table.play(surface, gaseousFormWizardAndTwoOgres(), async (table) => {
      const cast = await table.act(casts("Gaseous Form"), [castsAt(CASTER)]);
      expect(speedOf(cast, CASTER)).toBe(10);
      await table.endTurn();
      await table.endTurn();

      const hit = await secondOgreHits(table, CASTER, losesConcentration);
      expect(speedOf(hit, CASTER)).toBe(30);
      await comesDown(table, { kind: "notAloft" });
      await table.goesOn();
    });
  });

  it("goes on for the Ogre while the caster's Shield stops the other one's hit", async () => {
    await Table.play(surface, gaseousFormWizardAndTwoOgres(), async (table) => {
      const cast = await table.act(casts("Gaseous Form"), [castsAt(OGRE)]);
      await table.endTurn();
      await table.endTurn();

      const offered = await table.act(casts("Greatclub"), [
        attacksFrom(CASTER, 5),
        BARELY_HITS,
        rollsTwos,
      ]);
      expect(offeredCommands(offered)).toContain("castTriggeredReactionSpell");
      const missed = await table.react(
        offered,
        "castTriggeredReactionSpell",
        [],
      );
      expect(hitPointsOf(missed, CASTER)).toBe(hitPointsOf(cast, CASTER));
      expect(speedOf(missed, OGRE)).toBe(10);
      await table.endTurn();
      await table.endTurn();

      const ended = await endsMistyForm(table);
      expect(speedOf(ended, OGRE)).toBe(40);
      await comesDown(table, { kind: "notAloft" });
      await table.goesOn();
    });
  });

  it.each([
    ["one target", 0, "targetChoice", WRONG_TARGETS],
    ["several targets", 1, "spellTargetList", WRONG_TARGET_LISTS],
  ] as const)(
    "refuses each wrong answer about %s, and can be cancelled",
    async (_targets, higherLevels, question, wrongAnswers) => {
      await Table.play(
        surface,
        gaseousFormWizardAndTwoOgres(),
        async (table) => {
          const before = await stateOf(table);
          const offered = (await table.acts()).filter(casts("Gaseous Form"));
          const cast = JSON.stringify(offered[higherLevels]);
          const [[first, issue], ...others] = wrongAnswers;
          let open = await refuses(
            table,
            table.act((act) => JSON.stringify(act) === cast, [first]),
            issue,
            question,
          );
          const asked = await stateOf(table);
          for (const [wrong, message] of others) {
            const answer = table.settle(open, [wrong]);
            open = await refuses(table, answer, message, question);
            expect(await stateOf(table)).toEqual(asked);
          }
          await cancels(table, before);
          await table.goesOn();
        },
      );
    },
  );
});
