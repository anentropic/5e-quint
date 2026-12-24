// -*- mode: Bluespec; -*-
module statBlockWeaponCorrosionTests {
  import statBlockWeaponCorrosion.* from "./stat-block-weapon-corrosion"

  pure val pudding: Trait = { meleeHitDamage: true, destroyedAtPenalty: 5 }
  pure val ooze: Trait = { ...pudding, meleeHitDamage: false }
  pure val swing: Attack =
    { melee: true, hits: true, damage: 4, touches: true, magic: false }

  run eachDamagingHitAddsOne = all {
    assert(pudding.weaponAfter(Whole, swing) == Corroded(1)),
    assert(pudding.weaponAfter(Corroded(1), swing) == Corroded(2)),
    assert(ooze.weaponAfter(Corroded(3), swing).penalty() == 4),
  }

  run theFifthDestroysTheWeapon = all {
    assert(pudding.weaponAfter(Corroded(4), swing) == Destroyed),
    assert(not(Destroyed.canAttack())),
    assert(Corroded(4).canAttack()),
    assert(pudding.weaponAfter(Destroyed, swing) == Destroyed),
  }

  run aWeaponThatDealsNoDamageStaysWhole = all {
    assert(pudding.weaponAfter(Whole, { ...swing, damage: 0 }) == Whole),
    assert(pudding.weaponAfter(Whole, { ...swing, hits: false, damage: 0 }) == Whole),
  }

  run aMissThatDealsDamageCorrodes =
    assert(pudding.weaponAfter(Whole, { ...swing, hits: false, damage: 3 }) == Corroded(1))

  run aMagicWeaponKeepsThePenaltyItHad = all {
    assert(pudding.weaponAfter(Whole, { ...swing, magic: true }) == Whole),
    assert(pudding.weaponAfter(Corroded(2), { ...swing, magic: true }) == Corroded(2)),
  }

  run aThrownWeaponTouchesAndABowDoesNot = all {
    assert(pudding.weaponAfter(Whole, { ...swing, melee: false }) == Corroded(1)),
    assert(
      pudding.weaponAfter(Whole, { ...swing, melee: false, touches: false }) == Whole
    ),
  }

  run onlyThePuddingDealsDamageBackForAMeleeHit = all {
    assert(pudding.dealsDamageBack(swing)),
    assert(pudding.dealsDamageBack({ ...swing, damage: 0, magic: true })),
    assert(not(pudding.dealsDamageBack({ ...swing, hits: false }))),
    assert(not(pudding.dealsDamageBack({ ...swing, melee: false }))),
    assert(not(ooze.dealsDamageBack(swing))),
  }
}
