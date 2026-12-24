// An attack on an object, from its target hole: the table's facts for a visible
// object in reach or normal range, with no cover, and the attack up to its
// damage roll.
import { armorClass } from "@dnd/shared-algebras/armor-class-algebra";
import { Hp } from "@dnd/shared/types";
import type {
  BattleFill,
  BattleHole,
  BattleState,
} from "./battle-state-execution.ts";
import type { BattleSubject } from "./battle-subjects.ts";
import {
  attackRollFill,
  requireHole,
  resolveBattleSubject,
  thrownWeaponLandingFactsForTest,
} from "./battle-runtime.test-support.ts";
import { battleObjectId } from "./identity.ts";

export const attackedObjectId = battleObjectId("attacked-object");

/** The table's object target for an attack: Armor Class 15 and 30 Hit Points. */
export function attackObjectTargetFill(
  hole: Extract<BattleHole, { readonly kind: "targetChoice" }>,
): Extract<BattleFill, { readonly kind: "objectTargetChoice" }> {
  if (hole.attack === undefined) {
    throw new Error("Expected an attack target hole.");
  }
  return {
    kind: "objectTargetChoice",
    holeId: hole.holeId,
    value: attackedObjectId,
    spatialFacts: [
      {
        kind: "attackObjectTarget",
        actorId: hole.attack.actorId,
        objectId: attackedObjectId,
        range:
          hole.attack.targetConstraint.kind === "meleeReach"
            ? { kind: "meleeReach" }
            : {
                kind: "rangedRange",
                band: "normal",
                enemyWithin5FeetCanSeeAttacker: false,
              },
        attackerCanSeeObject: true,
        cover: "none",
        armorClass: armorClass(15),
        damageDisposition: { kind: "hitPoints", hitPoints: Hp(30) },
      },
      ...thrownWeaponLandingFactsForTest(hole),
    ],
  };
}

/** An attack on the object, resolved fill by fill from the state before it. */
export function objectAttack(state: BattleState, subject: BattleSubject) {
  const resolve = (fills: readonly BattleFill[]) =>
    resolveBattleSubject({ state, subject, fills });
  const targetHole = requireHole(resolve([]), "targetChoice");
  const target = attackObjectTargetFill(targetHole);
  const rollHole = requireHole(resolve([target]), "attackRoll");
  const rollMode = rollHole.rollMode ?? "normal";
  return {
    targetHole,
    target,
    rollHole,
    resolve,
    miss: attackRollFill(rollHole, { total: 5, naturalD20: 2, rollMode }),
    hit: attackRollFill(rollHole, { total: 18, naturalD20: 12, rollMode }),
  };
}
