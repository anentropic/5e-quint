// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.CURSE_ON_HIT

// RAW anchors:
// - monsters-A-Z.md, Mummy, Rotting Fist: "If the target is a creature, it is
//   cursed. While cursed, the target can't regain Hit Points, its Hit Point
//   maximum doesn't return to normal when finishing a Long Rest, and its Hit
//   Point maximum decreases by 10 (3d6) every 24 hours that elapse."
// - monsters-A-Z.md, Mummy Lord, Rotting Fist: "it gains no benefit from
//   finishing a Long Rest" in place of the second clause.
// - rules-glossary.md, Dead: "the creature returns to life with any conditions,
//   magical contagions, or curses that were affecting it at death".
// - ASSUMPTIONS.md A178: the battle applies the first clause, and the table the
//   others.
module statBlockCurseOnHit {
  type CurseKind = MummyCurse | MummyLordCurse

  /// A creature holds each kind of curse at most once.
  type Curses = { mummy: bool, mummyLord: bool }

  type Creature = { hitPoints: int, hitPointMaximum: int, curses: Curses }

  type HitPointEvent =
    | RegainsHitPoints(int)
    | RollsTwentyOnDeathSave
    | ReturnsToLifeWith(int)

  pure val NO_CURSES: Curses = { mummy: false, mummyLord: false }

  pure def isCursed(curses: Curses): bool =
    curses.mummy or curses.mummyLord

  pure def withCurse(curses: Curses, kind: CurseKind): Curses =
    match kind {
      | MummyCurse => { ...curses, mummy: true }
      | MummyLordCurse => { ...curses, mummyLord: true }
    }

  /// A miss curses nobody. A hit curses its target whatever its damage does.
  pure def cursesAfterAttack(curses: Curses, kind: CurseKind, hits: bool): Curses =
    if (hits) withCurse(curses, kind) else curses

  pure def hitPointsUpToMaximum(creature: Creature, hitPoints: int): int =
    if (hitPoints > creature.hitPointMaximum) creature.hitPointMaximum else hitPoints

  /// A curse stops Hit Points from being regained. A return to life sets them.
  /// Neither ends the curse.
  pure def creatureAfterEvent(creature: Creature, event: HitPointEvent): Creature =
    match event {
      | RegainsHitPoints(amount) =>
          if (isCursed(creature.curses)) creature
          else { ...creature, hitPoints: hitPointsUpToMaximum(creature, creature.hitPoints + amount) }
      | RollsTwentyOnDeathSave =>
          if (isCursed(creature.curses)) creature
          else { ...creature, hitPoints: hitPointsUpToMaximum(creature, 1) }
      | ReturnsToLifeWith(hitPoints) =>
          { ...creature, hitPoints: hitPointsUpToMaximum(creature, hitPoints) }
    }
}
