import type { BattleFill, BattleHole } from "@dnd/battle-runtime";

type TraitTurnDamageHole = Extract<
  BattleHole,
  { readonly traitTurnDamageRequest: unknown }
>;
type SpatialFactKind = Extract<
  BattleFill,
  { readonly kind: "targetSpatialFacts" }
>["spatialFacts"][number]["kind"];

/** Who the damage reaches, and then who can react to it, if anyone could. */
function traitTurnDamageFactRequest({
  traitTurnDamageRequest,
  damageTakenReactionRequests,
}: TraitTurnDamageHole) {
  const request =
    traitTurnDamageRequest.kind === "grappleDamageTargets"
      ? undefined
      : traitTurnDamageRequest;
  const minItems = request === undefined ? 0 : 1;
  return damageTakenReactionRequests === undefined
    ? { request, count: { minItems, maxItems: minItems } }
    : {
        request,
        count: { minItems },
        alsoAccepts: "damageSourceWithinReactionRange" as const,
      };
}

/** The spatial fact a hole asks for, and how many answers it takes. */
export function spatialFactRequest(hole: BattleHole): {
  readonly request: { readonly kind: string } | undefined;
  readonly count: { readonly minItems: number; readonly maxItems?: number };
  /** A kind of fact the hole asks for besides. */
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
  if ("traitTurnDamageRequest" in hole) return traitTurnDamageFactRequest(hole);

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
  if (request.kind === "grappleDamageTargets")
    return [
      "The trait damages the targetIds of traitTurnDamageRequest, who are in a grapple with the creature. Supply spatialFacts only for damageTakenReactionRequests, or [] when nobody can react.",
    ];
  return [
    `Supply one spatialFacts entry matching traitTurnDamageRequest, with targetIds ${
      request.affects === "eachCreature"
        ? "every other creature"
        : "the other creatures it chooses"
    } within radiusFeet that no Total Cover shields, or [] for none.`,
  ];
}
