// -*- mode: Bluespec; -*-
// UNIT-PROFILE-COVERAGE: verification-owner:qnt-proof spell.invocation-accompanied-teleportation

module spellAccompaniedTeleportationExamples {
  import hitPointDamage.* from "./hit-point-damage"
  import spellAccompaniedTeleportation.* from "./spell-accompanied-teleportation"

  // 500 feet, with a creature within 5 feet at both ends.
  pure val TELEPORT: AccompaniedTeleportation = {
    maxDistanceFeet: 500,
    companionWithinFeet: 5,
    companionArrivesWithinFeet: 5,
  }
  pure val CASTER: CreatureVitals = {
    kind: PlayerCharacter,
    hitPoints: 30,
    hitPointMaximum: 30,
    temporaryHitPoints: 0,
    dead: false,
    unconscious: false,
  }
  pure val COMPANION: CreatureVitals = { ...CASTER, hitPoints: 12 }

  pure def companionAt(willing: bool, fromCaster: int, fromDestination: int): TeleportCompanion =
    TravelsWith({
      willing: willing,
      distanceFromCasterFeet: fromCaster,
      distanceFromDestinationFeet: fromDestination,
    })

  run test_accompanied_teleport_reaches_five_hundred_feet =
    all {
      assert(teleportIsLegal(500, TravelsAlone, TELEPORT)),
      assert(not(teleportIsLegal(501, TravelsAlone, TELEPORT))),
      assert(not(teleportIsLegal(0, TravelsAlone, TELEPORT))),
    }

  run test_accompanied_teleport_companion_is_willing_and_near_at_both_ends =
    all {
      assert(teleportIsLegal(100, companionAt(true, 5, 5), TELEPORT)),
      assert(not(teleportIsLegal(100, companionAt(false, 5, 5), TELEPORT))),
      assert(not(teleportIsLegal(100, companionAt(true, 6, 5), TELEPORT))),
      assert(not(teleportIsLegal(100, companionAt(true, 5, 6), TELEPORT))),
    }

  run test_accompanied_teleport_clear_arrival_moves_both_unhurt = {
    val arrival = teleportArrival(false, false)
    all {
      assert(
        travellerAfterTeleport(CASTER, arrival, 14) == { place: AtDestination, vitals: CASTER }
      ),
      assert(
        travellerAfterTeleport(COMPANION, arrival, 14) == { place: AtDestination, vitals: COMPANION }
      ),
    }
  }

  run test_accompanied_teleport_either_blocked_space_fails_both =
    all {
      assert(teleportArrival(true, false) == ArrivalBlocked),
      assert(teleportArrival(false, true) == ArrivalBlocked),
      assert(teleportArrival(true, true) == ArrivalBlocked),
    }

  run test_accompanied_teleport_blocked_arrival_damages_both_with_one_roll = {
    val caster = travellerAfterTeleport(CASTER, ArrivalBlocked, 14)
    val companion = travellerAfterTeleport(COMPANION, ArrivalBlocked, 14)
    all {
      assert(caster.place == WhereItWas),
      assert(caster.vitals.hitPoints == 16),
      assert(companion.place == WhereItWas),
      assert(companion.vitals.hitPoints == 0),
      assert(legalVitals(companion.vitals)),
    }
  }
}
