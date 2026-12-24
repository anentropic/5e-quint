// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.ZERO_HIT_POINT_SAVING_THROW

// RAW anchors:
// - monsters-A-Z.md, "Zombie", Undead Fortitude: "If damage reduces the zombie to
//   0 Hit Points, it makes a Constitution saving throw (DC 5 plus the damage
//   taken) unless the damage is Radiant or from a Critical Hit. On a successful
//   save, the zombie drops to 1 Hit Point instead." The Ogre Zombie's is the same.
// - rules-glossary.md, "Knocking Out a Creature": "When you would reduce a
//   creature to 0 Hit Points with a melee attack, you can instead reduce the
//   creature to 1 Hit Point."
module statBlockZeroHitPointSavingThrow {
  type Creature = { hitPoints: int, temporaryHitPoints: int }

  /// What a creature takes from one damage, after Resistance and the like.
  /// `radiant` says whether any of it is Radiant (ASSUMPTIONS.md A176).
  type Damage = { amount: int, radiant: bool, fromCriticalHit: bool }

  /// What else keeps the creature from dropping: the attacker knocks it out, or
  /// a spell such as Death Ward holds it at 1 Hit Point.
  type Replacement = NoReplacement | KnockOut | SpellProtection

  type Outcome = Stands | KnockedOut | Dies

  pure val BASE_DC = 5

  /// Temporary Hit Points take the damage first.
  pure def hitPointsAfter(creature: Creature, amount: int): int = {
    pure val left = creature.hitPoints + creature.temporaryHitPoints - amount
    if (left >= creature.hitPoints) creature.hitPoints else if (left > 0) left else 0
  }

  pure def temporaryHitPointsAfter(creature: Creature, amount: int): int =
    if (creature.temporaryHitPoints > amount) creature.temporaryHitPoints - amount else 0

  pure def dropsToZero(creature: Creature, damage: Damage): bool =
    creature.hitPoints > 0 and hitPointsAfter(creature, damage.amount) == 0

  pure def makesSavingThrow(
    creature: Creature,
    damage: Damage,
    replacement: Replacement
  ): bool = and {
    dropsToZero(creature, damage),
    not(damage.radiant),
    not(damage.fromCriticalHit),
    replacement == NoReplacement,
  }

  /// All the damage counts, also what Temporary Hit Points take and what goes
  /// beyond the creature's last Hit Point (ASSUMPTIONS.md A176).
  pure def savingThrowDc(damage: Damage): int = BASE_DC + damage.amount

  /// `saveSucceeded` matters only when the creature makes the saving throw.
  pure def afterDamage(
    creature: Creature,
    damage: Damage,
    replacement: Replacement,
    saveSucceeded: bool
  ): { creature: Creature, outcome: Outcome } = {
    pure val temporaryHitPoints = temporaryHitPointsAfter(creature, damage.amount)
    pure val held = { hitPoints: 1, temporaryHitPoints: temporaryHitPoints }
    pure val damaged = {
      hitPoints: hitPointsAfter(creature, damage.amount),
      temporaryHitPoints: temporaryHitPoints,
    }
    if (creature.hitPoints <= 0) { creature: creature, outcome: Dies }
    else if (not(dropsToZero(creature, damage))) { creature: damaged, outcome: Stands }
    else match replacement {
      | KnockOut => { creature: held, outcome: KnockedOut }
      | SpellProtection => { creature: held, outcome: Stands }
      | NoReplacement =>
        if (makesSavingThrow(creature, damage, replacement) and saveSucceeded)
          { creature: held, outcome: Stands }
        else { creature: damaged, outcome: Dies }
    }
  }
}
