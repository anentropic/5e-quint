// -*- mode: Bluespec; -*-
// UNIT-PROFILE-COVERAGE: verification-owner:qnt-proof spell.invocation-soundless-area

module spellSoundlessAreaCoreExamples {
  import spellSoundlessAreaCore.* from "./spell-soundless-area-core"

  pure val ogreInside = { inside: Set("ogre"), suppressed: false }
  pure val bothInside = { inside: Set("ogre", "caster"), suppressed: false }
  pure val ogreInsideSuppressed = { inside: Set("ogre"), suppressed: true }
  pure val everyCast = tuples(Set(true, false), Set(true, false))
    .map(((verbal, subtle)) => { hasVerbalComponent: verbal, subtle: subtle })

  run test_only_creatures_inside_are_immune_to_thunder = all {
    assert(damageTaken(Set(ogreInside), "ogre", "thunder", 8) == 0),
    assert(damageTaken(Set(ogreInside), "caster", "thunder", 8) == 8),
    assert(damageTaken(Set(ogreInside), "ogre", "fire", 8) == 8),
  }

  run test_only_creatures_inside_are_deafened = all {
    assert(deafenedByArea(Set(ogreInside), "ogre")),
    assert(not(deafenedByArea(Set(ogreInside), "caster"))),
    assert(not(deafenedByArea(Set(), "ogre"))),
  }

  run test_inside_only_a_cast_that_takes_a_verbal_component_is_impossible = all {
    assert(everyCast.filter(cast => not(canCast(Set(bothInside), "caster", cast))) ==
      Set({ hasVerbalComponent: true, subtle: false })),
    assert(everyCast.forall(cast => canCast(Set(ogreInside), "caster", cast))),
  }

  run test_a_suppressed_area_does_nothing = all {
    assert(not(deafenedByArea(Set(ogreInsideSuppressed), "ogre"))),
    assert(damageTaken(Set(ogreInsideSuppressed), "ogre", "thunder", 8) == 8),
    assert(everyCast.forall(cast => canCast(Set(ogreInsideSuppressed), "ogre", cast))),
    // Another area that isn't suppressed still does.
    assert(deafenedByArea(Set(ogreInsideSuppressed, bothInside), "ogre")),
  }

  run test_a_report_changes_who_is_inside_that_area_only = {
    val moved = areasAfterReport(Set(ogreInside, bothInside), ogreInside, Set())
    all {
      assert(moved == Set({ inside: Set(), suppressed: false }, bothInside)),
      assert(not(deafenedByArea(areasAfterReport(Set(ogreInside), ogreInside, Set("caster")), "ogre"))),
      assert(deafenedByArea(areasAfterReport(Set(ogreInside), ogreInside, Set("caster")), "caster")),
    }
  }

  run test_the_area_stands_for_ten_minutes_of_concentration = all {
    assert(standsAfterRounds(99, true)),
    assert(not(standsAfterRounds(100, true))),
    assert(not(standsAfterRounds(1, false))),
  }
}
