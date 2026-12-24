// The table plays Resilient Sphere with a Wizard's own sheet, from the cast that
// the tools offer to the end of the battle, and answers only what they ask.
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  cancels,
  says,
  stateOf,
} from "./cancelled-battle-action.test-support.ts";
import {
  attacksFrom,
  castsAt,
  declines,
  failsSave,
  noting,
  rolls,
} from "./damage-reaction-answers.test-support.ts";
import {
  resilientSphereCasterAndOgre,
  resilientSphereCasterAndTwoOgres,
  tenFeet,
  walksAwayFrom,
} from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  CASTER,
  type Json,
  OGRE,
  SURFACES,
  Table,
  casts,
  hitPointsOf,
  offeredCommands,
} from "./damage-reaction-table.test-support.ts";

const MovementHoleSchema = Schema.Struct({
  kind: Schema.Literal("movement"),
  movementBudgetFeet: Schema.Number,
});

/** Rolls the sphere as far as the question lets it, and this much farther. */
const rollsAsFarAsItGoes =
  (fartherFeet = 0): Answer =>
  (hole) =>
    Schema.is(MovementHoleSchema)(hole)
      ? {
          value: {
            speedKind: "walk",
            path: [
              {
                distanceFeet: hole.movementBudgetFeet + fartherFeet,
                activity: "ordinary",
                difficultTerrain: "none",
                movesCloserThroughDirectionalArea: false,
                draggedGrappledTargetIds: [],
              },
            ],
            provokedOpportunityAttacks: [],
          },
        }
      : undefined;

const teleportsFarOff: Answer = (hole) =>
  hole.kind === "teleportDestination"
    ? {
        value: {
          kind: "unoccupiedVisibleDestination",
          actorId: hole.actorId,
          sourceProcedureRef: hole.sourceProcedureRef,
          destinationId: "across-the-room",
          distanceFeet: hole.maxDistanceFeet,
          magicSuppressionTransit: [],
        },
      }
    : undefined;

/** Gives each of these wrong answers to the act's open question. */
async function refusesEach(
  table: Table,
  act: ReturnType<typeof casts>,
  right: readonly Answer[],
  wrong: readonly Answer[],
) {
  const [first, ...others] = wrong;
  if (first === undefined) throw new Error("Expected a wrong answer.");
  await expect(table.act(act, [...right, first])).rejects.toThrow("invalid");
  for (const answer of others) {
    const open = await table.played("read_battle_state", {});
    await expect(table.settle(open, [answer])).rejects.toThrow("invalid");
  }
}

const offered = async (table: Table) =>
  (await table.acts()).map(({ label }) => label);

// .references/srd-5.2.1/spells.md, "Resilient Sphere".
describe.each(SURFACES)("Resilient Sphere on the %s surface", (surface) => {
  it("encloses an Ogre, which can only roll it, until the caster lets go", async () => {
    await Table.play(surface, resilientSphereCasterAndOgre(), async (table) => {
      const questions: Json[] = [];
      await table.act(casts("Resilient Sphere"), [
        noting(questions),
        castsAt(OGRE),
        failsSave(OGRE),
      ]);
      expect(questions.map(({ kind }) => kind)).toEqual([
        "targetChoice",
        "savingThrowOutcome",
      ]);
      await table.endTurn();

      expect(await offered(table)).not.toContain("Move");
      const asked: Json[] = [];
      const rolled = await table.act(casts("Roll Enclosing Barrier"), [
        noting(asked),
        rollsAsFarAsItGoes(),
      ]);
      // Half the Ogre's Speed of 40 feet.
      expect(asked).toMatchObject([
        { kind: "movement", movementBudgetFeet: 20 },
      ]);
      expect(rolled.operation.result.result).toEqual({ tag: "resolved" });
      expect(await offered(table)).not.toContain("Roll Enclosing Barrier");
      await table.endTurn();

      const early = await table.call("end_battle", {});
      expect(early.refused).toBe(true);
      expect(early.text).toContain("Concentration");
      await table.act(casts("End Concentration"), []);
      await table.endTurn();
      expect(await offered(table)).toContain("Move");
      await table.goesOn();
    });
  });

  it("encloses its caster without a save, until the caster teleports out", async () => {
    await Table.play(surface, resilientSphereCasterAndOgre(), async (table) => {
      const questions: Json[] = [];
      await table.act(casts("Resilient Sphere"), [
        noting(questions),
        castsAt(CASTER),
      ]);
      expect(questions.map(({ kind }) => kind)).toEqual(["targetChoice"]);
      expect(await offered(table)).not.toContain("Move");
      await table.endTurn();
      await table.endTurn();

      expect(await offered(table)).not.toContain("Move");
      await table.act(casts("Misty Step"), [teleportsFarOff]);
      const freed = await offered(table);
      expect(freed).toContain("Move");
      expect(freed).not.toContain("End Concentration");
      await table.goesOn();
    });
  });

  it("keeps an Ogre from the fight while its caster Shields against another", async () => {
    await Table.play(
      surface,
      resilientSphereCasterAndTwoOgres(),
      async (table) => {
        await table.act(casts("Resilient Sphere"), [
          castsAt(OGRE),
          failsSave(OGRE),
        ]);
        await table.endTurn();
        await table.endTurn();

        const greatclub = casts("with Greatclub");
        // The enclosed Ogre isn't among those it can hit.
        await refusesEach(table, greatclub, [], [attacksFrom(OGRE, 5)]);
        const questions: Json[] = [];
        const hit = await table.settle(
          await table.played("read_battle_state", {}),
          [noting(questions), attacksFrom(CASTER, 5), rolls(14), declines],
        );
        expect(questions[0]).toMatchObject({ choices: [CASTER] });
        expect(offeredCommands(hit)).toContain("castTriggeredReactionSpell");
        const missed = await table.react(hit, "castTriggeredReactionSpell", []);
        expect(hitPointsOf(missed, CASTER)).toBe(hitPointsOf(hit, CASTER));
        await table.endTurn();

        // The sphere is still there, with the Ogre in it.
        await table.act(casts("End Concentration"), []);
        await table.endTurn();
        expect(await offered(table)).toContain("Move");
        await table.goesOn();
      },
    );
  });

  it("refuses each wrong answer, and the cast and the roll can be cancelled", async () => {
    await Table.play(surface, resilientSphereCasterAndOgre(), async (table) => {
      const cast = casts("Resilient Sphere");
      const beforeCast = await stateOf(table);
      await refusesEach(
        table,
        cast,
        [],
        [
          // "within range", which is 30 feet.
          castsAt(OGRE, undefined, { distanceFeet: 35 }),
          castsAt(OGRE, undefined, { distanceFeet: 30, cover: "total" }),
          castsAt("nobody"),
        ],
      );
      await cancels(table, beforeCast);
      await refusesEach(
        table,
        cast,
        [castsAt(OGRE, undefined, { distanceFeet: 30 })],
        [failsSave(CASTER), says("savingThrowOutcome", { outcomes: [] })],
      );
      // The Ogre's save has begun, so the cast can't be cancelled any more.
      await table.settle(await table.played("read_battle_state", {}), [
        failsSave(OGRE),
      ]);
      await table.endTurn();
      const roll = casts("Roll Enclosing Barrier");
      const beforeRoll = await stateOf(table);
      await refusesEach(
        table,
        roll,
        [],
        [
          rollsAsFarAsItGoes(5),
          says("movement", tenFeet("fly", [])),
          walksAwayFrom(CASTER),
        ],
      );
      await cancels(table, beforeRoll);
      await table.endTurn();
      await table.act(casts("End Concentration"), []);
      await table.goesOn();
    });
  });
});
