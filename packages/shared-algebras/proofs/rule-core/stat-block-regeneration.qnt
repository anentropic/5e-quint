// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.REGENERATION

// RAW anchors:
// - monsters-A-Z.md, "Oni", Regeneration: "The oni regains 10 Hit Points at the
//   start of each of its turns if it has at least 1 Hit Point." The Shield
//   Guardian's is the same.
// - monsters-A-Z.md, "Troll", Regeneration: "The troll regains 15 Hit Points at
//   the start of each of its turns. If the troll takes Acid or Fire damage, this
//   trait doesn't function on the troll's next turn. The troll dies only if it
//   starts its turn with 0 Hit Points and doesn't regenerate." The Troll Limb
//   regains 5.
module statBlockRegeneration {
  type RegenerationTrait = AboveZeroHitPoints(int) | DiesOnlyWithoutIt(int)

  type LifeState = Alive | UnconsciousAtZero | Dead

  type Creature = {
    hitPoints: int,
    maximumHitPoints: int,
    life: LifeState,
    preventedThisTurn: bool,
    preventedNextTurn: bool,
  }

  pure def withHitPoints(maximum: int, hitPoints: int): Creature = {
    hitPoints: hitPoints,
    maximumHitPoints: maximum,
    life: Alive,
    preventedThisTurn: false,
    preventedNextTurn: false,
  }

  /// What 0 Hit Points do: a creature that dies only without its Regeneration
  /// lies there Unconscious, however much damage it took.
  pure def lifeAtZeroHitPoints(trait: RegenerationTrait): LifeState =
    match trait {
      | AboveZeroHitPoints(_) => Dead
      | DiesOnlyWithoutIt(_) => UnconsciousAtZero
    }

  /// `stopsRegeneration` says the damage was of a type that stops the trait.
  /// Damage that Temporary Hit Points absorb is taken, so it stops it too
  /// (ASSUMPTIONS.md A161).
  pure def afterDamage(
    trait: RegenerationTrait,
    creature: Creature,
    damage: int,
    absorbed: int,
    stopsRegeneration: bool,
  ): Creature =
    if (damage <= 0 or creature.life == Dead) creature
    else {
      pure val left = creature.hitPoints - (damage - absorbed)
      {
        hitPoints: if (left > 0) left else 0,
        maximumHitPoints: creature.maximumHitPoints,
        life: if (left > 0) creature.life else lifeAtZeroHitPoints(trait),
        preventedThisTurn: creature.preventedThisTurn,
        preventedNextTurn: creature.preventedNextTurn or stopsRegeneration,
      }
    }

  /// Before anything happens at the start of its turn: what it took since its
  /// last turn started counts for this turn, and what it takes from now on for
  /// the next one.
  pure def atOwnTurnStart(creature: Creature): Creature = {
    hitPoints: creature.hitPoints,
    maximumHitPoints: creature.maximumHitPoints,
    life: creature.life,
    preventedThisTurn: creature.preventedNextTurn,
    preventedNextTurn: false,
  }

  pure def hitPointsRegained(
    trait: RegenerationTrait,
    creature: Creature,
    canRegainHitPoints: bool,
  ): int =
    if (creature.life == Dead or not(canRegainHitPoints)) 0
    else match trait {
      | AboveZeroHitPoints(hitPoints) => if (creature.hitPoints > 0) hitPoints else 0
      | DiesOnlyWithoutIt(hitPoints) => if (creature.preventedThisTurn) 0 else hitPoints
    }

  /// The creature once its Regeneration did what it does this turn. One that is
  /// still at 0 Hit Points then dies.
  pure def afterRegeneration(
    trait: RegenerationTrait,
    creature: Creature,
    canRegainHitPoints: bool,
  ): Creature = {
    pure val healed =
      creature.hitPoints + hitPointsRegained(trait, creature, canRegainHitPoints)
    {
      hitPoints:
        if (healed > creature.maximumHitPoints) creature.maximumHitPoints else healed,
      maximumHitPoints: creature.maximumHitPoints,
      life: if (creature.life == Dead or healed == 0) Dead else Alive,
      preventedThisTurn: creature.preventedThisTurn,
      preventedNextTurn: creature.preventedNextTurn,
    }
  }
}
