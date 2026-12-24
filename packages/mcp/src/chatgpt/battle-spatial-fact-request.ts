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

/** The spatial fact of a hole that takes exactly one. */
function singleSpatialFactRequest(hole: BattleHole) {
  if ("sphereFactRequest" in hole) return hole.sphereFactRequest;
  if ("sizeChangeSpaceRequest" in hole) return hole.sizeChangeSpaceRequest;
  if ("meleeAttackerDistanceRequest" in hole)
    return hole.meleeAttackerDistanceRequest;
  if ("noLeapTargetRequest" in hole) return hole.noLeapTargetRequest;
  if ("attachedMonsterReachRequest" in hole)
    return hole.attachedMonsterReachRequest;
  return hole.kind === "abilityCheck" ? hole.helperReachRequest : undefined;
}

/** The spatial fact a hole asks for, and how many answers it takes. */
export function spatialFactRequest(hole: BattleHole): {
  readonly request: { readonly kind: string } | undefined;
  readonly count: { readonly minItems: number; readonly maxItems?: number };
  /** A kind of fact the hole asks for besides. */
  readonly alsoAccepts?: SpatialFactKind;
} {
  if ("traitTurnDamageRequest" in hole) return traitTurnDamageFactRequest(hole);
  const single = singleSpatialFactRequest(hole);
  return single === undefined
    ? {
        request:
          "targetSpatialFactRequest" in hole
            ? hole.targetSpatialFactRequest
            : undefined,
        count: { minItems: 1 },
      }
    : { request: single, count: { minItems: 1, maxItems: 1 } };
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
        ? "every other living creature on the battlefield"
        : "the other living creatures on the battlefield that it chooses"
    } within radiusFeet that no Total Cover shields, or [] for none.`,
  ];
}
