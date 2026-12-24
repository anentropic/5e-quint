// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.SEVERED_LIMBS

// RAW anchors:
// - monsters-A-Z.md, "Troll", Loathsome Limbs (4/Day): "If the troll ends any
//   turn Bloodied and took 15+ Slashing damage during that turn, one of the
//   troll's limbs is severed, falls into the troll's space, and becomes a Troll
//   Limb. The limb acts immediately after the troll's turn. The troll has 1
//   Exhaustion level for each missing limb, and it grows replacement limbs the
//   next time it regains Hit Points."
// - rules-glossary.md, "Exhaustion": "You die if your Exhaustion level is 6."
module statBlockSeveredLimbs {
  type Trait = { damageInTurn: int, usesPerDay: int }

  /// `severed` counts the limbs lost today, those that grew back too.
  type Limbs = { damageThisTurn: int, missing: int, severed: int }

  type Creature = { limbs: Limbs, bloodied: bool, dead: bool, otherExhaustion: int }

  pure val LETHAL_EXHAUSTION: int = 6

  pure val allItsLimbs: Limbs = { damageThisTurn: 0, missing: 0, severed: 0 }

  /// `damage` is of the trait's type alone. What Temporary Hit Points take
  /// counts, and what Resistance or Immunity takes off doesn't (ASSUMPTIONS.md
  /// A181).
  pure def afterDamage(limbs: Limbs, damage: int): Limbs =
    if (damage <= 0) limbs
    else { ...limbs, damageThisTurn: limbs.damageThisTurn + damage }

  /// Asked as any creature's turn ends, not only the creature's own.
  pure def turnSeversLimb(trait: Trait, creature: Creature): bool = and {
    not(creature.dead),
    creature.bloodied,
    creature.limbs.damageThisTurn >= trait.damageInTurn,
    creature.limbs.severed < trait.usesPerDay,
  }

  /// One limb at most, and the next turn counts its damage anew.
  pure def limbsAfterTurn(trait: Trait, creature: Creature): Limbs = {
    pure val lost = if (turnSeversLimb(trait, creature)) 1 else 0
    {
      damageThisTurn: 0,
      missing: creature.limbs.missing + lost,
      severed: creature.limbs.severed + lost,
    }
  }

  pure def exhaustion(creature: Creature): int =
    creature.otherExhaustion + creature.limbs.missing

  pure def exhaustionKills(creature: Creature): bool =
    exhaustion(creature) >= LETHAL_EXHAUSTION

  /// Healing that gives no Hit Points grows nothing back.
  pure def afterRegaining(limbs: Limbs, hitPoints: int): Limbs =
    if (hitPoints <= 0) limbs else { ...limbs, missing: 0 }
}
