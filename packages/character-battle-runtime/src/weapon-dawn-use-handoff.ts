// KERNEL-COVERAGE: runtime-owner SHEET.ITEM.WEAPON_DAWN_USE CHARACTER.BATTLE.HANDOFF.INIT_PROJECTION CHARACTER.BATTLE.HANDOFF.SETTLEMENT
// UNIT-PROFILE-COVERAGE: runtime-owner magic-item.thrown-weapon-bolt
// The use a magic weapon gets back at dawn, between the Character Sheet and
// Battle. SRD 5.2.1 magic-items.md "Javelin of Lightning": "This property can't
// be used again until the next dawn." The sheet counts the copies that spent
// it, and Battle keeps it on each weapon.
import {
  characterBoundWeaponAttacks,
  type CharacterBattleCreatureInitWeaponAttack,
  type CharacterBattleCreatureState,
} from "@dnd/battle-runtime";
import {
  characterEquipmentItemSourceFromId,
  characterEquipmentItemStockKey,
  equipmentWithSpentWeaponDawnUses,
  ownedCopiesQuantity,
  spentWeaponDawnUses,
  type CharacterBuildEquipment,
  type CharacterEquipmentItemId,
} from "@dnd/character-creation-runtime/consumer-protocol";
import {
  characterSheetWithEquipment,
  type CharacterSheet,
} from "@dnd/character-sheet-runtime";
import { Result } from "effect";

import type { CharacterBattleWeaponAttackInitProjection } from "./battle-character-build-projection.ts";
import type { BattleSheetHistory } from "./battle-creature-init.ts";
import {
  characterSheetBattleHandoffIssue,
  type CharacterSheetBattleHandoffIssue,
} from "./battle-handoff-issue.ts";

/** The owned item a battle weapon is a copy of: `<item>`, `<item>#2` and so on. */
function ownedItemIdOfWeapon(
  { owned }: Pick<CharacterBuildEquipment, "owned">,
  objectId: string | undefined,
): CharacterEquipmentItemId | undefined {
  return owned.flatMap((item) =>
    (item.kind === "catalogItem" || item.kind === "authoredCatalogItem") &&
    (objectId === item.itemId || objectId?.startsWith(`${item.itemId}#`))
      ? [item.itemId]
      : [],
  )[0];
}

function stockKeyOf(itemId: CharacterEquipmentItemId): string {
  return characterEquipmentItemStockKey(
    characterEquipmentItemSourceFromId(itemId),
  );
}

/**
 * The character's weapons, with the use of each copy spent or ready. Copies of
 * one weapon are alike, so the ones in hand have a use left before the others
 * do (ASSUMPTIONS.md A166).
 */
export function weaponsWithDawnUses(
  equipment: Pick<
    CharacterBuildEquipment,
    "owned" | "loadout" | "weaponDawnUses"
  >,
  weapons: CharacterBattleWeaponAttackInitProjection,
): CharacterBattleWeaponAttackInitProjection {
  const copies = new Map<string, number>();
  const withDawnUse = (
    attack: CharacterBattleCreatureInitWeaponAttack,
    objectId: string | undefined,
  ): CharacterBattleCreatureInitWeaponAttack => {
    const { magic } = attack.weapon;
    const itemId = ownedItemIdOfWeapon(equipment, objectId);
    if (magic?.kind !== "thrownBoltTemplate" || itemId === undefined)
      return attack;
    const stockKey = stockKeyOf(itemId);
    const earlier = copies.get(stockKey) ?? 0;
    copies.set(stockKey, earlier + 1);
    const ready =
      ownedCopiesQuantity(equipment.owned, itemId) -
      spentWeaponDawnUses(equipment, itemId);
    return earlier < ready
      ? attack
      : {
          ...attack,
          weapon: {
            ...attack.weapon,
            magic: { ...magic, boltState: "spentUntilDawn" },
          },
        };
  };
  const { attack, offHandAttack, otherOwnedWeapons } = weapons;
  const { weapon, offHandWeapon } = equipment.loadout;
  return {
    attack: attack && withDawnUse(attack, weapon?.itemId),
    offHandAttack:
      offHandAttack && withDawnUse(offHandAttack, offHandWeapon?.itemId),
    otherOwnedWeapons: otherOwnedWeapons.map((other) => ({
      ...other,
      attack: withDawnUse(other.attack, other.itemId),
    })),
  };
}

type SpentCopies = {
  readonly itemId: CharacterEquipmentItemId;
  readonly spent: number;
};

/** How many copies of each weapon have spent their use, or null if one isn't owned. */
function copiesSpentInBattle(
  equipment: Pick<CharacterBuildEquipment, "owned">,
  combatant: CharacterBattleCreatureState,
): readonly SpentCopies[] | null {
  const spentByStock = new Map<string, SpentCopies>();
  for (const { weapon, weaponObjectId } of characterBoundWeaponAttacks(
    combatant,
  )) {
    if (weapon.magic?.kind !== "thrownBoltTemplate") continue;
    const itemId = ownedItemIdOfWeapon(equipment, weaponObjectId);
    if (itemId === undefined) return null;
    const stockKey = stockKeyOf(itemId);
    const spent = weapon.magic.boltState === "spentUntilDawn" ? 1 : 0;
    spentByStock.set(stockKey, {
      itemId,
      spent: spent + (spentByStock.get(stockKey)?.spent ?? 0),
    });
  }
  return [...spentByStock.values()];
}

/**
 * The sheet once the battle's bolts are spent on it. No dawn comes during a
 * battle, so it can't give back a use the sheet had spent.
 */
export function settleWeaponDawnUsesFromBattle<
  History extends BattleSheetHistory,
>(input: {
  readonly sheet: CharacterSheet<History>;
  readonly combatant: CharacterBattleCreatureState;
}): Result.Result<CharacterSheet<History>, CharacterSheetBattleHandoffIssue> {
  const { equipment } = input.sheet.build;
  const settled = copiesSpentInBattle(equipment, input.combatant);
  return settled === null ||
    settled.some(
      ({ itemId, spent }) => spent < spentWeaponDawnUses(equipment, itemId),
    )
    ? weaponDawnUseMismatch()
    : Result.succeed(
        characterSheetWithEquipment(
          input.sheet,
          settled.reduce(
            (updated, { itemId, spent }) =>
              equipmentWithSpentWeaponDawnUses(updated, itemId, spent),
            equipment,
          ),
        ),
      );
}

function weaponDawnUseMismatch(): Result.Result<
  never,
  CharacterSheetBattleHandoffIssue
> {
  return characterSheetBattleHandoffIssue(
    { handoffReason: "validation", check: "weaponDawnUseMismatch" },
    "Battle weapons do not match the uses until dawn on the Character Sheet.",
  );
}
