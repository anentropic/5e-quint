// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.REDUCED_TO_ZERO_HIT_POINTS_ON_HIT

// RAW anchors:
// - monsters-A-Z.md, Phase Spider, Bite: "If this damage reduces the target to 0
//   Hit Points, the target becomes Stable, and it has the Poisoned condition for
//   1 hour. While Poisoned, the target also has the Paralyzed condition." Vampire
//   Familiar, Umbral Dagger: "If the target is reduced to 0 Hit Points by this
//   attack, the target becomes Stable but has the Poisoned condition for 1 hour."
// - monsters-A-Z.md, Gibbering Mouther, Bite: "The target dies if it is reduced
//   to 0 Hit Points by this attack. Its body is then absorbed into the mouther,
//   leaving only equipment behind."
// - playing-the-game.md, Dropping to 0 Hit Points: a creature "either dies
//   outright or falls unconscious"; Knocking Out a Creature.
// - ASSUMPTIONS.md A165: who becomes Stable, a target that already had 0 Hit
//   Points, and what replaces the drop.
module statBlockZeroHitPointsOnHit {
  type ZeroHitPointRider = BecomesStable | DiesAndIsAbsorbed

  /// What the attack's damage does to the target's Hit Points.
  type HitPointOutcome =
    | HitPointsLeft
    | AlreadyAtZero
    | ReducedToZero({ damagePastMaximum: bool })

  /// What can keep the target at 1 Hit Point: Death Ward, an attacker's choice to
  /// knock it out, or Relentless Endurance.
  type Replacement =
    | NoReplacement
    | DamageProtection
    | KnockOut
    | RelentlessEndurance

  type ZeroHitPointResult =
    | RiderDoesNothing
    | StaysAtOneHitPoint
    | StableAtZero
    | DeadWithoutBody

  type Immunities = { poisoned: bool, paralyzed: bool }

  type Conditions = { poisoned: bool, paralyzed: bool }

  type ConditionEvent = EndsPoisoned | EndsParalyzed | RegainsHitPoints | TakesDamage | AnHourPasses

  pure val NO_CONDITIONS: Conditions = { poisoned: false, paralyzed: false }

  /// Relentless Endurance needs a creature that isn't killed outright, and the
  /// mouther's Bite kills. The other two answer either attack.
  pure def replacementApplies(rider: ZeroHitPointRider, replacement: Replacement): bool =
    match replacement {
      | NoReplacement => false
      | DamageProtection => true
      | KnockOut => true
      | RelentlessEndurance => rider == BecomesStable
    }

  /// How much damage is left over changes neither rider's result.
  pure def resultOfHit(rider: ZeroHitPointRider, outcome: HitPointOutcome, replacement: Replacement): ZeroHitPointResult =
    match outcome {
      | HitPointsLeft => RiderDoesNothing
      | AlreadyAtZero => RiderDoesNothing
      | ReducedToZero(_) =>
          if (replacementApplies(rider, replacement)) StaysAtOneHitPoint
          else if (rider == BecomesStable) StableAtZero
          else DeadWithoutBody
    }

  pure def conditionsFromHit(result: ZeroHitPointResult, immunities: Immunities): Conditions =
    if (result == StableAtZero and not(immunities.poisoned))
      { poisoned: true, paralyzed: not(immunities.paralyzed) }
    else
      NO_CONDITIONS

  /// Paralyzed lasts only while Poisoned does, and can end without it.
  pure def conditionsAfterEvent(conditions: Conditions, event: ConditionEvent): Conditions =
    match event {
      | EndsPoisoned => NO_CONDITIONS
      | AnHourPasses => NO_CONDITIONS
      | EndsParalyzed => { ...conditions, paralyzed: false }
      | RegainsHitPoints => conditions
      | TakesDamage => conditions
    }
}
