// -*- mode: Bluespec; -*-
module statBlockRegenerationTests {
  import statBlockRegeneration.* from "./stat-block-regeneration"

  pure val oni = AboveZeroHitPoints(10)
  pure val troll = DiesOnlyWithoutIt(15)

  pure val woundedOni = withHitPoints(119, 50)
  pure val woundedTroll = withHitPoints(94, 50)

  pure def turnStarts(trait: RegenerationTrait, creature: Creature): Creature =
    afterRegeneration(trait, atOwnTurnStart(creature), true)

  pure def hit(creature: Creature, damage: int): Creature =
    afterDamage(troll, creature, damage, 0, false)

  pure def burn(creature: Creature, damage: int): Creature =
    afterDamage(troll, creature, damage, 0, true)

  run hitPointsComeBackEachTurnUpToTheMaximum = all {
    assert(turnStarts(oni, woundedOni).hitPoints == 60),
    assert(turnStarts(oni, turnStarts(oni, woundedOni)).hitPoints == 70),
    assert(turnStarts(oni, withHitPoints(119, 115)).hitPoints == 119),
    assert(turnStarts(troll, woundedTroll).hitPoints == 65),
  }

  run acidOrFireDamageStopsTheNextTurnsOnly = {
    pure val stopped = turnStarts(troll, woundedTroll.burn(1))
    all {
      assert(stopped.hitPoints == 49),
      assert(turnStarts(troll, stopped).hitPoints == 64),
      assert(turnStarts(troll, woundedTroll.hit(20)).hitPoints == 45),
      assert(turnStarts(troll, woundedTroll.burn(0)).hitPoints == 65),
    }
  }

  run damageOnItsOwnTurnCountsForTheTurnAfter = {
    pure val ownTurn = turnStarts(troll, woundedTroll)
    assert(turnStarts(troll, ownTurn.burn(5)).hitPoints == 60)
  }

  run damageThatTemporaryHitPointsAbsorbStopsIt =
    assert(turnStarts(troll, afterDamage(troll, woundedTroll, 5, 5, true)).hitPoints == 50)

  run anOniDiesAtZeroHitPoints = {
    pure val dead = afterDamage(oni, woundedOni, 50, 0, false)
    all {
      assert(dead.life == Dead),
      assert(turnStarts(oni, dead) == atOwnTurnStart(dead)),
    }
  }

  run aTrollAtZeroHitPointsDiesOnlyIfItDoesNotRegenerate = {
    pure val down = woundedTroll.hit(1000)
    all {
      assert(down.life == UnconsciousAtZero),
      assert(down.hit(1000).life == UnconsciousAtZero),
      assert(turnStarts(troll, down).life == Alive),
      assert(turnStarts(troll, down).hitPoints == 15),
      assert(turnStarts(troll, down.burn(1)).life == Dead),
      assert(turnStarts(troll, woundedTroll.burn(50)).life == Dead),
      assert(afterRegeneration(troll, atOwnTurnStart(down), false).life == Dead),
      assert(turnStarts(troll, turnStarts(troll, down.burn(1))).life == Dead),
    }
  }

  run aPreventedTrollWithHitPointsLives =
    assert(turnStarts(troll, woundedTroll.burn(49)).life == Alive)
}
