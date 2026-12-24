// -*- mode: Bluespec; -*-
module statBlockDamageResponsesTests {
  import statBlockDamageResponses.* from "./stat-block-damage-responses"

  pure val golem: Creature = {
    hitPoints: 50,
    maximumHitPoints: 252,
    temporaryHitPoints: 0,
    dead: false,
    cannotGainHitPoints: false,
  }
  pure val swarm: Creature = { ...golem, cannotGainHitPoints: true }

  pure def hit(creature: Creature, absorbable: int, rest: int): Creature =
    absorberAfterHit(creature, false, { absorbable: absorbable, rest: rest }, RestFirst)
  pure def hitAbsorbedFirst(creature: Creature, absorbable: int, rest: int): Creature =
    absorberAfterHit(creature, false, { absorbable: absorbable, rest: rest }, AbsorbedFirst)
  pure def asks(creature: Creature, absorbable: int, rest: int): bool =
    orderMatters(creature, false, { absorbable: absorbable, rest: rest })

  run absorbedDamageComesBackAsHitPoints = all {
    assert(golem.hit(12, 0).hitPoints == 62),
    assert(golem.hit(0, 12).hitPoints == 38),
    assert(golem.hit(300, 0).hitPoints == 252),
    assert(absorberAfterHit(golem, true, { absorbable: 13, rest: 0 }, RestFirst).hitPoints == 56),
  }

  run theRestOfTheHitCanComeFirst = all {
    assert(golem.hit(9, 45).hitPoints == 14),
    assert(golem.hit(9, 50).dead),
    assert(golem.hit(9, 50).hitPoints == 0),
    assert(golem.hit(9, 50).hit(9, 0).hitPoints == 0),
  }

  run theAbsorbedDamageCanComeFirst = all {
    assert(golem.hitAbsorbedFirst(9, 50).hitPoints == 9),
    assert(not(golem.hitAbsorbedFirst(9, 50).dead)),
    assert(golem.hitAbsorbedFirst(9, 59).dead),
    assert({ ...golem, hitPoints: 252 }.hitAbsorbedFirst(3, 8).hitPoints == 244),
  }

  run theOrderIsAskedOnlyWhenItMatters = all {
    assert(golem.asks(9, 50)),
    assert({ ...golem, hitPoints: 252 }.asks(3, 8)),
    assert(not(golem.asks(9, 45))),
    assert(not(golem.asks(9, 59))),
    assert(not(golem.asks(9, 0))),
    assert(not(golem.asks(0, 50))),
  }

  run absorbedDamageLeavesTemporaryHitPointsAlone = {
    pure val warded = { ...golem, temporaryHitPoints: 7 }
    all {
      assert(warded.hit(9, 0).temporaryHitPoints == 7),
      assert(warded.hit(9, 10).hitPoints == 56),
      assert(warded.hit(9, 10).temporaryHitPoints == 0),
    }
  }

  run aSwarmGainsNoHitPoints = all {
    assert(swarm.afterHealing(10) == swarm),
    assert(swarm.afterTemporaryHitPoints(10) == swarm),
    assert(golem.afterHealing(10).hitPoints == 60),
    assert(golem.afterTemporaryHitPoints(10).temporaryHitPoints == 10),
  }

  run aPenaltyLastsUntilTheNextTurnEnds = {
    pure val chilled = penaltyAfterDamage(NO_PENALTY, damageTaken(Ordinary, 5))
    pure val ownTurn = penaltyAtOwnTurnStart(chilled)
    all {
      assert(speedUnderPenalty(30, 20, chilled) == 10),
      assert(speedUnderPenalty(30, 20, ownTurn) == 10),
      assert(speedUnderPenalty(30, 20, penaltyAtOwnTurnEnd(ownTurn)) == 30),
      assert(speedUnderPenalty(15, 20, chilled) == 0),
    }
  }

  run damageOnItsOwnTurnCountsForTheTurnAfter = {
    pure val ownTurn = penaltyAtOwnTurnStart(NO_PENALTY)
    pure val after = penaltyAtOwnTurnEnd(penaltyAfterDamage(ownTurn, 5))
    pure val nextTurn = penaltyAtOwnTurnStart(after)
    all {
      assert(penaltyInEffect(after)),
      assert(penaltyInEffect(nextTurn)),
      assert(not(penaltyInEffect(penaltyAtOwnTurnEnd(nextTurn)))),
    }
  }

  run aPenaltyDoesNotAddToItself = {
    pure val chilled = penaltyAfterDamage(NO_PENALTY, 5)
    assert(penaltyAfterDamage(chilled, 5) == chilled)
  }

  run damageThatImmunityStopsBringsNoPenalty =
    assert(penaltyAfterDamage(NO_PENALTY, damageTaken(Immune, 30)) == NO_PENALTY)
}
