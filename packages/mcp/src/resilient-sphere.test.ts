// The table plays Resilient Sphere with a Wizard's own sheet, from the cast that
// the tools offer to the end of the battle, and answers only what they ask.
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  castsAt,
  failsSave,
  noting,
} from "./damage-reaction-answers.test-support.ts";
import { resilientSphereCasterAndOgre } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  CASTER,
  type Json,
  OGRE,
  SURFACES,
  Table,
  casts,
} from "./damage-reaction-table.test-support.ts";

const MovementHoleSchema = Schema.Struct({
  kind: Schema.Literal("movement"),
  movementBudgetFeet: Schema.Number,
});

/** Rolls the sphere as far as the question lets it. */
const rollsAsFarAsItGoes: Answer = (hole) =>
  Schema.is(MovementHoleSchema)(hole)
    ? {
        value: {
          speedKind: "walk",
          path: [
            {
              distanceFeet: hole.movementBudgetFeet,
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
        rollsAsFarAsItGoes,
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
});
