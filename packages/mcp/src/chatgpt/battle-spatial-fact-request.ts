import type { BattleFill, BattleHole } from "@dnd/battle-runtime";

type SpatialFactKind = Extract<
  BattleFill,
  { readonly kind: "targetSpatialFacts" }
>["spatialFacts"][number]["kind"];

/**
 * The creatures an aura damages can react to it, so the table may add who is in
 * range to. No creature deals the damage of a place.
 */
function traitTurnDamageFactRequest(
  request: Extract<
    BattleHole,
    { readonly traitTurnDamageRequest: unknown }
  >["traitTurnDamageRequest"],
) {
  return request.kind === "traitEmanationDamageTargets"
    ? {
        request,
        count: { minItems: 1 },
        alsoAccepts: "damageSourceWithinReactionRange" as const,
      }
    : { request, count: { minItems: 1, maxItems: 1 } };
}

/** The spatial fact a hole asks for, and how many answers it takes. */
export function spatialFactRequest(hole: BattleHole): {
  readonly request: { readonly kind: string } | undefined;
  readonly count: { readonly minItems: number; readonly maxItems?: number };
  /** A kind of fact the table may add to its answer. */
  readonly alsoAccepts?: SpatialFactKind;
} {
  const exactly = (n: number) => ({ minItems: n, maxItems: n });
  if ("sphereFactRequest" in hole)
    return { request: hole.sphereFactRequest, count: exactly(1) };
  if ("sizeChangeSpaceRequest" in hole)
    return { request: hole.sizeChangeSpaceRequest, count: exactly(1) };
  if ("meleeAttackerDistanceRequest" in hole)
    return { request: hole.meleeAttackerDistanceRequest, count: exactly(1) };
  if ("attachedMonsterReachRequest" in hole)
    return { request: hole.attachedMonsterReachRequest, count: exactly(1) };
  if (hole.kind === "abilityCheck")
    return { request: hole.helperReachRequest, count: exactly(1) };
  if ("traitTurnDamageRequest" in hole)
    return traitTurnDamageFactRequest(hole.traitTurnDamageRequest);

  return {
    request:
      "targetSpatialFactRequest" in hole
        ? hole.targetSpatialFactRequest
        : undefined,
    count: { minItems: 1 },
  };
}

export function traitTurnDamageInstructions(
  hole: BattleHole,
): readonly string[] {
  if (!("traitTurnDamageRequest" in hole)) return [];
  const request = hole.traitTurnDamageRequest;
  if (request.kind === "creatureInHarmfulPlace")
    return [
      `Supply exactly one spatialFacts entry matching traitTurnDamageRequest, with inPlace true when the creature is in ${
        request.place === "sunlight" ? "sunlight" : "running water"
      } now and false when it isn't.`,
    ];
  return [
    `Supply one spatialFacts entry matching traitTurnDamageRequest, with targetIds ${
      request.affects === "eachCreature"
        ? "every other creature"
        : "the other creatures it chooses"
    } within radiusFeet that no Total Cover shields, or [] for none. A damageSourceWithinReactionRange entry may be added for each damaged creature that could react to the damage with a spell.`,
  ];
}
