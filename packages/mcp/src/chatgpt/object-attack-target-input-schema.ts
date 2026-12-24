import type { BattleHole } from "@dnd/battle-runtime";
import { COVER_TYPES } from "@dnd/shared/types";
import {
  jsonSchemaRecord as record,
  jsonSchemaAlternatives as alternatives,
  jsonSchemaHasKind as hasKind,
} from "../json-schema-sharing.ts";
import type { McpOutputSchema } from "../schema-codec.ts";
import {
  pinFact,
  targetFactMembers,
  thrownWeaponLandingConstraint,
  type AttackTargetRequest,
} from "./battle-target-fact-schema.ts";

/**
 * The other answer to an attack's target question: an object, where the attack
 * can hit one. `objectMembers` are the canonical objectTargetChoice fills.
 */
export function objectAttackTargetInputSchemas(
  objectMembers: readonly McpOutputSchema[],
  hole: BattleHole,
  definitions: McpOutputSchema,
): readonly McpOutputSchema[] {
  if (
    hole.kind !== "targetChoice" ||
    hole.attack?.acceptsObjectTarget !== true
  ) {
    return [];
  }
  const { attack, holeId } = hole;
  return objectMembers.map((member) => {
    const facts = targetFactMembers(member, definitions);
    const objects = facts
      .filter((fact) => hasKind(fact, "attackObjectTarget", definitions))
      .map((fact) => objectTargetFact(fact, attack, definitions));
    const thrown = attack.requiresThrownWeaponLanding === true;
    // The landing constraint takes exactly one landing fact, so that the other
    // one of the two is the object.
    const count = thrown ? 2 : 1;
    return {
      ...member,
      properties: {
        ...record(member.properties),
        kind: { const: "objectTargetChoice" },
        holeId: { const: holeId },
        spatialFacts: {
          type: "array",
          minItems: count,
          maxItems: count,
          ...(thrown
            ? {
                items: {
                  anyOf: [
                    ...objects,
                    ...facts.filter((fact) =>
                      hasKind(fact, "thrownWeaponLanding", definitions),
                    ),
                  ],
                },
                allOf: [
                  thrownWeaponLandingConstraint(facts, definitions, {
                    attackerId: attack.actorId,
                    procedureRef: attack.selection.procedureRef,
                  }),
                ],
              }
            : { items: { anyOf: objects } }),
        },
      },
    };
  });
}

const TARGETABLE_COVER = COVER_TYPES.filter((cover) => cover !== "total");

/** The table's fact about the object, as this attack needs it. */
function objectTargetFact(
  fact: McpOutputSchema,
  attack: AttackTargetRequest,
  definitions: McpOutputSchema,
): McpOutputSchema {
  const pinned = pinFact(fact, {
    kind: "attackObjectTarget",
    actorId: attack.actorId,
  });
  const properties = record(pinned.properties);
  return {
    ...pinned,
    required: [
      ...(Array.isArray(pinned.required) ? pinned.required : []),
      ...(attack.requiresObjectFlammability === true ? ["flammability"] : []),
    ],
    properties: {
      ...properties,
      range: {
        anyOf: alternatives(record(properties.range), definitions).filter(
          (range) => hasKind(range, attack.targetConstraint.kind, definitions),
        ),
      },
      // An object behind Total Cover can't be targeted.
      cover: { enum: TARGETABLE_COVER },
      projectileDeflectedBy:
        attack.projectileDeflectingEffectRefs === undefined
          ? false
          : { enum: attack.projectileDeflectingEffectRefs },
    },
  };
}
