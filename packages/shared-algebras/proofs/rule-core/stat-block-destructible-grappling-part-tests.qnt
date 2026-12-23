// -*- mode: Bluespec; -*-
module statBlockDestructibleGrapplingPartTests {
  import statBlockDestructibleGrapplingPart.* from "./stat-block-destructible-grappling-part"

  pure val allFree: Parts = { limit: 6, holding: 0, destroyed: 0 }
  pure val allHolding: Parts = { limit: 6, holding: 6, destroyed: 0 }

  run aPartHoldsOneCreature = all {
    assert(canTakeHoldOfAnother({ limit: 6, holding: 5, destroyed: 0 })),
    assert(not(canTakeHoldOfAnother(allHolding))),
    assert(afterTakingHold(allFree).holding == 1),
    assert(afterTakingHold(allHolding) == allHolding),
  }

  run aDestroyedPartCannotTakeHoldUntilItRegrows = all {
    assert(afterPartDestroyed(allHolding) == { limit: 6, holding: 5, destroyed: 1 }),
    assert(not(canTakeHoldOfAnother(afterPartDestroyed(allHolding)))),
    assert(canTakeHoldOfAnother(atGrapplersTurnStart(afterPartDestroyed(allHolding)))),
  }

  run destroyedPartsAddUpAndRegrowTogether = all {
    assert(afterPartDestroyed(afterPartDestroyed(allHolding)).destroyed == 2),
    assert(atGrapplersTurnStart(afterPartDestroyed(afterPartDestroyed(allHolding))) == { limit: 6, holding: 4, destroyed: 0 }),
  }

  run aPartThatLetsGoIsWhole = all {
    assert(canTakeHoldOfAnother(afterLettingGo(allHolding))),
    assert(afterLettingGo(allHolding).destroyed == 0),
    assert(afterLettingGo(allFree) == allFree),
  }

  run onlyAPartThatHoldsACreatureIsDestroyed = all {
    assert(not(canBeDestroyed(allFree))),
    assert(afterPartDestroyed(allFree) == allFree),
  }

  run aHitGrapplesWithTheConditionOrDoesNothing = all {
    assert(holdAfterHit(NotHeld, true) == HeldWithCondition),
    assert(holdAfterHit(NotHeld, false) == NotHeld),
    assert(holdAfterHit(HeldWithoutCondition, false) == HeldWithoutCondition),
  }

  run destroyingThePartFreesItsCreature = all {
    assert(not(isGrappled(holdAfterPartDestroyed(HeldWithCondition)))),
    assert(not(hasCondition(holdAfterPartDestroyed(HeldWithCondition), false))),
  }

  run endingTheConditionLeavesTheGrapple = all {
    assert(hasCondition(HeldWithCondition, false)),
    assert(isGrappled(holdAfterConditionEnds(HeldWithCondition))),
    assert(not(hasCondition(holdAfterConditionEnds(HeldWithCondition), false))),
    assert(holdAfterConditionEnds(NotHeld) == NotHeld),
  }

  run immunityToTheConditionLeavesTheGrapple = all {
    assert(isGrappled(HeldWithCondition)),
    assert(not(hasCondition(HeldWithCondition, true))),
  }
}
