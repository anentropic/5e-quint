// -*- mode: Bluespec; -*-
module statBlockZeroHitPointsOnHitTests {
  import statBlockZeroHitPointsOnHit.* from "./stat-block-zero-hit-points-on-hit"

  pure val DROP: HitPointOutcome = ReducedToZero({ damagePastMaximum: false })
  pure val MASSIVE_DROP: HitPointOutcome = ReducedToZero({ damagePastMaximum: true })
  pure val NOT_IMMUNE: Immunities = { poisoned: false, paralyzed: false }
  pure val POISONED_AND_PARALYZED: Conditions = { poisoned: true, paralyzed: true }
  pure val POISONED_ONLY: Conditions = { poisoned: true, paralyzed: false }

  run onlyADropToZeroMatters = all {
    assert(resultOfHit(BecomesStable, HitPointsLeft, NoReplacement) == RiderDoesNothing),
    assert(resultOfHit(DiesAndIsAbsorbed, HitPointsLeft, NoReplacement) == RiderDoesNothing),
    assert(resultOfHit(BecomesStable, AlreadyAtZero, NoReplacement) == RiderDoesNothing),
    assert(resultOfHit(DiesAndIsAbsorbed, AlreadyAtZero, NoReplacement) == RiderDoesNothing),
  }

  run theDropMakesTheTargetStableOrKillsIt = all {
    assert(resultOfHit(BecomesStable, DROP, NoReplacement) == StableAtZero),
    assert(resultOfHit(DiesAndIsAbsorbed, DROP, NoReplacement) == DeadWithoutBody),
  }

  run massiveDamageStillKills = all {
    assert(resultOfHit(BecomesStable, MASSIVE_DROP, NoReplacement) == Dead),
    assert(resultOfHit(DiesAndIsAbsorbed, MASSIVE_DROP, NoReplacement) == DeadWithoutBody),
  }

  run deathWardAndAKnockOutAnswerBoth = all {
    assert(resultOfHit(BecomesStable, DROP, DamageProtection) == StaysAtOneHitPoint),
    assert(resultOfHit(DiesAndIsAbsorbed, DROP, DamageProtection) == StaysAtOneHitPoint),
    assert(resultOfHit(BecomesStable, DROP, KnockOut) == StaysAtOneHitPoint),
    assert(resultOfHit(DiesAndIsAbsorbed, DROP, KnockOut) == StaysAtOneHitPoint),
  }

  run relentlessEnduranceNeedsATargetNotKilledOutright = all {
    assert(resultOfHit(BecomesStable, DROP, RelentlessEndurance) == StaysAtOneHitPoint),
    assert(resultOfHit(BecomesStable, MASSIVE_DROP, RelentlessEndurance) == Dead),
    assert(resultOfHit(DiesAndIsAbsorbed, DROP, RelentlessEndurance) == DeadWithoutBody),
  }

  run onlyAStableTargetHasTheConditions = all {
    assert(conditionsFromHit(StableAtZero, NOT_IMMUNE) == POISONED_AND_PARALYZED),
    assert(conditionsFromHit(Dead, NOT_IMMUNE) == NO_CONDITIONS),
    assert(conditionsFromHit(DeadWithoutBody, NOT_IMMUNE) == NO_CONDITIONS),
    assert(conditionsFromHit(StaysAtOneHitPoint, NOT_IMMUNE) == NO_CONDITIONS),
    assert(conditionsFromHit(RiderDoesNothing, NOT_IMMUNE) == NO_CONDITIONS),
  }

  run paralyzedNeedsPoisoned = all {
    assert(conditionsFromHit(StableAtZero, { ...NOT_IMMUNE, poisoned: true }) == NO_CONDITIONS),
    assert(conditionsFromHit(StableAtZero, { ...NOT_IMMUNE, paralyzed: true }) == POISONED_ONLY),
    assert(conditionsAfterEvent(POISONED_AND_PARALYZED, EndsPoisoned) == NO_CONDITIONS),
    assert(conditionsAfterEvent(POISONED_AND_PARALYZED, EndsParalyzed) == POISONED_ONLY),
  }

  run onlyTimeOrACureEndsThem = all {
    assert(conditionsAfterEvent(POISONED_AND_PARALYZED, RegainsHitPoints) == POISONED_AND_PARALYZED),
    assert(conditionsAfterEvent(POISONED_AND_PARALYZED, TakesDamage) == POISONED_AND_PARALYZED),
    assert(conditionsAfterEvent(POISONED_AND_PARALYZED, AnHourPasses) == NO_CONDITIONS),
  }
}
