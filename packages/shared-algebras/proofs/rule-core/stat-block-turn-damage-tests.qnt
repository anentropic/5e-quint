// -*- mode: Bluespec; -*-
module statBlockTurnDamageTests {
  import statBlockTurnDamage.* from "./stat-block-turn-damage"

  pure val azersAura = Emanation(true)
  pure val balorsAura = Emanation(false)

  pure val owner: Owner = { id: 1, alive: true, incapacitated: false }
  pure val dazed = { ...owner, incapacitated: true }
  pure val dead = { ...owner, alive: false }

  pure val alone: Set[Grapple] = Set()
  pure val holding = Set({ grappler: 1, target: 2 })
  pure val held = Set({ grappler: 3, target: 1 })
  pure val others = Set({ grappler: 2, target: 3 })

  pure val nobody: Table = { emanation: Set(), inPlace: false }
  pure val inPlace: Table = { emanation: Set(), inPlace: true }

  pure def dueAtStart(trait: Trait, creature: Owner, grapples: Set[Grapple]): bool =
    isDue(trait, creature, TurnStart, grapples)

  pure def dueAtEnd(trait: Trait, creature: Owner, grapples: Set[Grapple]): bool =
    isDue(trait, creature, TurnEnd, grapples)

  run eachTraitHasItsMoment = all {
    assert(balorsAura.dueAtEnd(owner, alone) and not(balorsAura.dueAtStart(owner, alone))),
    assert(Grapples.dueAtStart(owner, holding) and not(Grapples.dueAtEnd(owner, holding))),
    assert(HarmfulPlace(RunningWater).dueAtEnd(owner, alone)),
    assert(not(HarmfulPlace(RunningWater).dueAtStart(owner, alone))),
    assert(HarmfulPlace(Sunlight).dueAtStart(owner, alone)),
    assert(not(HarmfulPlace(Sunlight).dueAtEnd(owner, alone))),
  }

  run onlyTheAzersAuraStopsWhileItIsIncapacitated = all {
    assert(azersAura.dueAtEnd(owner, alone)),
    assert(not(azersAura.dueAtEnd(dazed, alone))),
    assert(balorsAura.dueAtEnd(dazed, alone)),
    assert(HarmfulPlace(Sunlight).dueAtStart(dazed, alone)),
    assert(Grapples.dueAtStart(dazed, held)),
  }

  run aDeadCreaturesTraitsDoNothing = all {
    assert(not(balorsAura.dueAtEnd(dead, alone))),
    assert(not(Grapples.dueAtStart(dead, holding))),
    assert(not(HarmfulPlace(Sunlight).dueAtStart(dead, alone))),
  }

  run spinesReachBothSidesOfItsGrapples = all {
    assert(damaged(Grapples, owner, holding.union(held), nobody) == Set(2, 3)),
    assert(damaged(Grapples, owner, others, nobody) == Set()),
    assert(not(Grapples.dueAtStart(owner, others))),
    assert(not(Grapples.dueAtStart(owner, alone))),
  }

  run anAuraReachesThoseTheTableNamesAndNotItsOwnCreature = {
    pure val table = { emanation: Set(1, 2, 3), inPlace: false }
    all {
      assert(damaged(balorsAura, owner, alone, table) == Set(2, 3)),
      assert(damaged(balorsAura, owner, holding, nobody) == Set()),
    }
  }

  run aPlaceHarmsOnlyTheCreatureInIt = all {
    assert(damaged(HarmfulPlace(RunningWater), owner, holding, inPlace) == Set(1)),
    assert(damaged(HarmfulPlace(Sunlight), owner, holding, nobody) == Set()),
  }

  run nothingComesBetweenTheLastDamageAndTheEndOfTheTurn = {
    pure val due = Acting.afterEndTurn(true)
    pure val dealt = due.afterDamage(true)
    all {
      assert(not(due.mayAct()) and not(dealt.mayAct())),
      assert(due.afterEndTurn(true) == due),
      // The aura burns once, however often the turn is said to end.
      assert(dealt.afterEndTurn(true) == Over),
      assert(due.afterDamage(false) == Over),
      assert(Acting.afterEndTurn(false) == Over),
    }
  }

  run damageAsTheTurnStartsLeavesTheTurnUnlessItKills = all {
    assert(Acting.afterDamage(true).mayAct()),
    assert(Acting.afterDamage(false) == Over),
  }
}
