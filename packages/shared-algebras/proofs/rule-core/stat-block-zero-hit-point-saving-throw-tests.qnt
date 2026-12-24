// -*- mode: Bluespec; -*-
module statBlockZeroHitPointSavingThrowTests {
  import statBlockZeroHitPointSavingThrow.* from "./stat-block-zero-hit-point-saving-throw"

  pure val zombie: Creature = { hitPoints: 15, temporaryHitPoints: 0 }
  pure val warded: Creature = { ...zombie, temporaryHitPoints: 5 }

  pure def blow(amount: int): Damage =
    { amount: amount, radiant: false, fromCriticalHit: false }

  run aSuccessfulSaveLeavesOneHitPoint = all {
    assert(zombie.makesSavingThrow(blow(15), NoReplacement)),
    assert(
      zombie.afterDamage(blow(15), NoReplacement, true)
        == { creature: { hitPoints: 1, temporaryHitPoints: 0 }, outcome: Stands }
    ),
    assert(zombie.afterDamage(blow(40), NoReplacement, true).creature.hitPoints == 1),
  }

  run aFailedSaveLetsItDrop =
    assert(
      zombie.afterDamage(blow(15), NoReplacement, false)
        == { creature: { hitPoints: 0, temporaryHitPoints: 0 }, outcome: Dies }
    )

  run lesserDamageAsksForNoSave = all {
    assert(not(zombie.makesSavingThrow(blow(14), NoReplacement))),
    assert(zombie.afterDamage(blow(14), NoReplacement, false).creature.hitPoints == 1),
    assert(zombie.afterDamage(blow(0), NoReplacement, false).creature == zombie),
  }

  run theDcCountsAllTheDamage = all {
    assert(savingThrowDc(blow(15)) == 20),
    assert(savingThrowDc(blow(40)) == 45),
  }

  run temporaryHitPointsTakeTheirPartFirst = all {
    assert(not(warded.makesSavingThrow(blow(19), NoReplacement))),
    assert(warded.afterDamage(blow(19), NoReplacement, false).creature.hitPoints == 1),
    assert(warded.makesSavingThrow(blow(20), NoReplacement)),
    assert(warded.afterDamage(blow(3), NoReplacement, false).creature.temporaryHitPoints == 2),
    assert(warded.afterDamage(blow(3), NoReplacement, false).creature.hitPoints == 15),
  }

  run radiantDamageAndCriticalHitsDenyTheSave = all {
    assert(not(zombie.makesSavingThrow({ ...blow(15), radiant: true }, NoReplacement))),
    assert(
      not(zombie.makesSavingThrow({ ...blow(15), fromCriticalHit: true }, NoReplacement))
    ),
    assert(
      zombie.afterDamage({ ...blow(15), radiant: true }, NoReplacement, true).outcome == Dies
    ),
    assert(
      zombie.afterDamage({ ...blow(15), fromCriticalHit: true }, NoReplacement, true).outcome
        == Dies
    ),
  }

  run whatElseHoldsItAtOneAsksForNoSave = all {
    assert(not(zombie.makesSavingThrow(blow(15), KnockOut))),
    assert(not(zombie.makesSavingThrow(blow(15), SpellProtection))),
    assert(zombie.afterDamage(blow(15), KnockOut, false).outcome == KnockedOut),
    assert(zombie.afterDamage(blow(15), SpellProtection, false).creature.hitPoints == 1),
  }

  run aCreatureAlreadyAtZeroMakesNoSave = {
    pure val fallen = { ...zombie, hitPoints: 0 }
    all {
      assert(not(fallen.makesSavingThrow(blow(15), NoReplacement))),
      assert(fallen.afterDamage(blow(15), NoReplacement, true).creature == fallen),
    }
  }
}
