import { unitId } from "@dnd/shared/game-facts";
import { DifficultyClass, movementFeet } from "@dnd/shared/types";

import { testCharacterWeaponAttackForUnit } from "../battle-runtime.test-support.ts";
import type { WeaponThrownBoltTemplateMagic } from "../character-weapon-execution-schema.ts";

export type BoltState = WeaponThrownBoltTemplateMagic["boltState"];

export const javelinUnitId = unitId("weapon_javelin");

/** The attack of a Javelin of Lightning, with its bolt ready or spent. */
export function javelinOfLightning(boltState: BoltState = "ready") {
  const attack = testCharacterWeaponAttackForUnit(javelinUnitId);
  const magic: WeaponThrownBoltTemplateMagic = {
    kind: "thrownBoltTemplate",
    templateUnitId: unitId("magic_item_javelin_of_lightning"),
    variantId: "magic_item_javelin_of_lightning",
    hitDamageType: { from: "piercing", to: "lightning" },
    bolt: {
      targetRangeFeet: movementFeet(120),
      lineWidthFeet: movementFeet(5),
      save: { ability: "dex", dc: DifficultyClass.make(13) },
      damage: { damageType: "lightning", dice: 4, dieSize: 6 },
    },
    boltState,
  };
  return {
    ...attack,
    weapon: { ...attack.weapon, magic },
  };
}
