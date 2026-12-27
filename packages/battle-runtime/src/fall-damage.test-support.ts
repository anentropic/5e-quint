import { damageAmount } from "@dnd/shared/types";
import { fallDamageLandingHole } from "./battle-reducer/environmental-fall-procedures.ts";
import type { BattleFill, CombatantId } from "./index.ts";

/** The table's answer for a landing: the fall's damage before anything lowers it. */
export function rawFallDamageFill(
  targetId: CombatantId,
  amount: number,
): Extract<BattleFill, { readonly kind: "fallDamageLanding" }> {
  const { kind, holeId } = fallDamageLandingHole(targetId);
  return {
    kind,
    holeId,
    value: { kind: "rawFallDamage", amount: damageAmount(amount) },
  };
}
