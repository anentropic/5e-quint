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
    assert(afterHoldingPartDestroyed(allHolding) == { limit: 6, holding: 5, destroyed: 1 }),
    assert(not(canTakeHoldOfAnother(afterHoldingPartDestroyed(allHolding)))),
    assert(canTakeHoldOfAnother(atGrapplersTurnStart(afterHoldingPartDestroyed(allHolding)))),
  }

  run destroyedPartsAddUpAndRegrowTogether = all {
    assert(afterHoldingPartDestroyed(afterHoldingPartDestroyed(allHolding)).destroyed == 2),
    assert(atGrapplersTurnStart(afterHoldingPartDestroyed(afterHoldingPartDestroyed(allHolding))) == { limit: 6, holding: 4, destroyed: 0 }),
  }

  run aPartThatLetsGoIsWhole = all {
    assert(canTakeHoldOfAnother(afterLettingGo(allHolding))),
    assert(afterLettingGo(allHolding).destroyed == 0),
    assert(afterLettingGo(allFree) == allFree),
  }

  run aFreePartIsDestroyedToo = all {
    assert(afterFreePartDestroyed(allFree) == { limit: 6, holding: 0, destroyed: 1 }),
    assert(atGrapplersTurnStart(afterFreePartDestroyed(allFree)) == allFree),
    assert(not(canTakeHoldOfAnother(afterFreePartDestroyed({ limit: 6, holding: 5, destroyed: 0 })))),
  }

  run onlyAPartThatIsThereIsDestroyed = all {
    assert(afterHoldingPartDestroyed(allFree) == allFree),
    assert(afterFreePartDestroyed(allHolding) == allHolding),
    assert(afterFreePartDestroyed({ limit: 6, holding: 0, destroyed: 6 }) == { limit: 6, holding: 0, destroyed: 6 }),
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
