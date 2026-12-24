// What the table answers to the questions of a trait that deals damage as a turn
// starts or ends.
import { Schema } from "effect";
import { reportsAsAsked } from "./damage-reaction-answers.test-support.ts";
import {
  type Answer,
  type Json,
  type Table,
} from "./damage-reaction-table.test-support.ts";

const FactsHoleSchema = Schema.Struct({
  traitTurnDamageRequest: Schema.Struct({ kind: Schema.String }),
});
export const factsAsked = (hole: Json): Json | undefined =>
  Schema.is(FactsHoleSchema)(hole) ? hole.traitTurnDamageRequest : undefined;

export const reactionFacts = (hole: Json): readonly Json[] =>
  hole.damageTakenReactionRequests === undefined ? [] : reportsAsAsked(hole);

/** Who the table finds in the aura. */
export const reaches =
  (...targetIds: readonly string[]): Answer =>
  (hole) => {
    const asked = factsAsked(hole);
    return asked?.kind === "traitEmanationDamageTargets"
      ? { spatialFacts: [{ ...asked, targetIds }, ...reactionFacts(hole)] }
      : undefined;
  };

/** Which harmful places the table finds the creature in. */
export const standsIn =
  (...places: readonly string[]): Answer =>
  (hole) => {
    const asked = factsAsked(hole);
    return asked?.kind === "creatureInHarmfulPlace"
      ? {
          spatialFacts: [
            { ...asked, inPlace: places.includes(String(asked.place)) },
          ],
        }
      : undefined;
  };

/** Barbed Hide asks only who can react to it. */
export const pricksAsAsked: Answer = (hole) =>
  factsAsked(hole)?.kind === "grappleDamageTargets"
    ? { spatialFacts: reactionFacts(hole) }
    : undefined;

export const grapplesFrom =
  (grapplerId: string, targetId: string): Answer =>
  (hole) =>
    hole.kind === "targetChoice"
      ? {
          value: targetId,
          spatialFacts: [
            { kind: "grappleTargetWithinReach", grapplerId, targetId },
          ],
        }
      : undefined;

/** The grapple's target forgoes the save. */
export const isGrappled: Answer = (hole) =>
  hole.kind === "grappleOutcome"
    ? { value: { succeeded: false, withoutRoll: true } }
    : undefined;

const TraitDamageHoleSchema = Schema.Struct({
  traitTurnDamage: Schema.Struct({
    damage: Schema.Struct({
      expr: Schema.Struct({ dice: Schema.Number }),
    }),
  }),
});
/** Every die of a trait's damage shows 2. */
export const rollsTraitDamage: Answer = (hole) =>
  Schema.is(TraitDamageHoleSchema)(hole)
    ? {
        value: [
          {
            results: Array<number>(hole.traitTurnDamage.damage.expr.dice).fill(
              2,
            ),
          },
        ],
      }
    : undefined;

export const dealsDamage = (table: Table, ...answers: readonly Answer[]) =>
  table.act(({ label }) => label.includes("damage a trait deals"), answers);
