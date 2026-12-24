// -*- mode: Bluespec; -*-
module statBlockSeveredLimbsTests {
  import statBlockSeveredLimbs.* from "./stat-block-severed-limbs"

  pure val troll: Trait = { damageInTurn: 15, usesPerDay: 4 }
  pure val bloodied: Creature =
    { limbs: allItsLimbs, bloodied: true, dead: false, otherExhaustion: 0 }

  pure def hitFor(creature: Creature, damage: int): Creature =
    { ...creature, limbs: creature.limbs.afterDamage(damage) }

  pure def turnEnds(creature: Creature): Creature =
    { ...creature, limbs: troll.limbsAfterTurn(creature) }

  run fifteenDamageInATurnSeversALimb = all {
    assert(troll.turnSeversLimb(bloodied.hitFor(15))),
    assert(troll.turnSeversLimb(bloodied.hitFor(7).hitFor(8))),
    assert(not(troll.turnSeversLimb(bloodied.hitFor(14)))),
    assert(not(troll.turnSeversLimb(bloodied.hitFor(14).hitFor(0)))),
  }

  run eachTurnCountsItsOwnDamage = all {
    assert(not(troll.turnSeversLimb(bloodied.hitFor(14).turnEnds().hitFor(14)))),
    assert(bloodied.hitFor(15).turnEnds().limbs
      == { damageThisTurn: 0, missing: 1, severed: 1 }),
  }

  run oneLimbATurnAtMost =
    assert(bloodied.hitFor(45).turnEnds().limbs.missing == 1)

  run onlyABloodiedLivingTrollLosesOne = all {
    assert(not(troll.turnSeversLimb({ ...bloodied, bloodied: false }.hitFor(30)))),
    assert(not(troll.turnSeversLimb({ ...bloodied, dead: true }.hitFor(30)))),
  }

  run fourLimbsADayThoughTheyGrowBack = {
    pure val used: Limbs = { damageThisTurn: 0, missing: 4, severed: 4 }
    pure val regrown = used.afterRegaining(15)
    all {
      assert(regrown == { damageThisTurn: 0, missing: 0, severed: 4 }),
      assert(not(troll.turnSeversLimb({ ...bloodied, limbs: regrown }.hitFor(15)))),
    }
  }

  run eachMissingLimbIsAnExhaustionLevel = all {
    assert(bloodied.hitFor(15).turnEnds().exhaustion() == 1),
    assert({ ...bloodied, otherExhaustion: 4 }.hitFor(15).turnEnds().exhaustion() == 5),
    assert(not({ ...bloodied, otherExhaustion: 4 }.hitFor(15).turnEnds().exhaustionKills())),
    assert({ ...bloodied, otherExhaustion: 5 }.hitFor(15).turnEnds().exhaustionKills()),
  }

  run regainingNothingGrowsNothingBack = {
    pure val maimed = bloodied.hitFor(15).turnEnds()
    all {
      assert(maimed.limbs.afterRegaining(0) == maimed.limbs),
      assert(maimed.limbs.afterRegaining(1).missing == 0),
    }
  }
}
