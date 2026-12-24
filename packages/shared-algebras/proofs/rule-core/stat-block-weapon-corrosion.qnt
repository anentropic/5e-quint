// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.WEAPON_CORROSION

// RAW anchor: monsters-A-Z.md, "Black Pudding", Corrosive Form: "A creature that
// hits the pudding with a melee attack roll takes 4 (1d8) Acid damage. Nonmagical
// ammunition is destroyed immediately after hitting the pudding and dealing any
// damage. Any nonmagical weapon takes a cumulative -1 penalty to attack rolls
// immediately after dealing damage to the pudding and coming into contact with it.
// The weapon is destroyed if the penalty reaches -5." The Gray Ooze's is the same
// without the Acid damage.
module statBlockWeaponCorrosion {
  type Trait = { meleeHitDamage: bool, destroyedAtPenalty: int }

  type Weapon = Whole | Corroded(int) | Destroyed

  /// `touches` says whether the weapon comes into contact with the creature: one
  /// that strikes or is thrown does, one that fires ammunition doesn't.
  type Attack = { melee: bool, hits: bool, damage: int, touches: bool, magic: bool }

  /// How much worse the weapon's attack rolls are.
  pure def penalty(weapon: Weapon): int = match weapon {
    | Corroded(amount) => amount
    | _ => 0
  }

  pure def canAttack(weapon: Weapon): bool = weapon != Destroyed

  /// A miss can deal damage too (Graze), and corrodes the weapon then.
  pure def corrodes(attack: Attack): bool = and {
    attack.damage > 0,
    attack.touches,
    not(attack.magic),
  }

  pure def weaponAfter(trait: Trait, weapon: Weapon, attack: Attack): Weapon =
    if (not(canAttack(weapon)) or not(corrodes(attack))) weapon
    else {
      pure val worse = penalty(weapon) + 1
      if (worse >= trait.destroyedAtPenalty) Destroyed else Corroded(worse)
    }

  /// The hit alone brings the damage back, whatever damage it deals.
  pure def dealsDamageBack(trait: Trait, attack: Attack): bool =
    trait.meleeHitDamage and attack.melee and attack.hits
}
