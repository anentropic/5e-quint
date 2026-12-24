// -*- mode: Bluespec; -*-
module statBlockCurseOnHitTests {
  import statBlockCurseOnHit.* from "./stat-block-curse-on-hit"

  pure val MUMMY_ONLY: Curses = { mummy: true, mummyLord: false }
  pure val LORD_ONLY: Curses = { mummy: false, mummyLord: true }
  pure val BOTH: Curses = { mummy: true, mummyLord: true }

  pure val HURT: Creature = { hitPoints: 10, hitPointMaximum: 30, curses: NO_CURSES }
  pure val DOWN: Creature = { ...HURT, hitPoints: 0 }

  run onlyAHitCurses = all {
    assert(cursesAfterAttack(NO_CURSES, MummyCurse, false) == NO_CURSES),
    assert(cursesAfterAttack(NO_CURSES, MummyCurse, true) == MUMMY_ONLY),
    assert(cursesAfterAttack(NO_CURSES, MummyLordCurse, true) == LORD_ONLY),
  }

  run theSameCurseAgainAddsNothing = all {
    assert(cursesAfterAttack(MUMMY_ONLY, MummyCurse, true) == MUMMY_ONLY),
    assert(cursesAfterAttack(LORD_ONLY, MummyLordCurse, true) == LORD_ONLY),
  }

  run bothCursesAreKept = all {
    assert(cursesAfterAttack(MUMMY_ONLY, MummyLordCurse, true) == BOTH),
    assert(cursesAfterAttack(LORD_ONLY, MummyCurse, true) == BOTH),
  }

  run eitherCurseStopsHitPointsBeingRegained = all {
    assert(creatureAfterEvent(HURT, RegainsHitPoints(5)).hitPoints == 15),
    assert(creatureAfterEvent(HURT, RegainsHitPoints(50)).hitPoints == 30),
    assert(creatureAfterEvent({ ...HURT, curses: MUMMY_ONLY }, RegainsHitPoints(5)).hitPoints == 10),
    assert(creatureAfterEvent({ ...HURT, curses: LORD_ONLY }, RegainsHitPoints(5)).hitPoints == 10),
  }

  run aTwentyOnADeathSaveRegainsNothing = all {
    assert(creatureAfterEvent(DOWN, RollsTwentyOnDeathSave).hitPoints == 1),
    assert(creatureAfterEvent({ ...DOWN, curses: MUMMY_ONLY }, RollsTwentyOnDeathSave).hitPoints == 0),
  }

  run aReturnToLifeSetsHitPointsAndKeepsTheCurse = all {
    assert(creatureAfterEvent({ ...DOWN, curses: BOTH }, ReturnsToLifeWith(1)) ==
      { ...DOWN, hitPoints: 1, curses: BOTH }),
  }
}
