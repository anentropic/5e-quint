// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.SPELL.ACCOMPANIED_TELEPORTATION
// UNIT-PROFILE-COVERAGE: qnt-owner spell.invocation-accompanied-teleportation

// RAW trace:
// - .references/srd-5.2.1/spells.md, "Dimension Door": "You can also teleport
//   one willing creature. The creature must be within 5 feet of you when you
//   teleport, and it teleports to a space within 5 feet of your destination
//   space. If you, the other creature, or both would arrive in a space occupied
//   by a creature or completely filled by one or more objects, you and any
//   creature traveling with you each take 4d6 Force damage, and the
//   teleportation fails."
//
// Scope: which teleports the spell can make, and what each traveller comes out
// with. The damage is one roll for both (ASSUMPTIONS.md A172). Whether a
// creature is willing and whether a space is blocked are the table's facts. The
// casting's cost, and what the damage asks of each creature, are other owners'.

module spellAccompaniedTeleportation {
  import hitPointDamage.* from "./hit-point-damage"

  type AccompaniedTeleportation = {
    maxDistanceFeet: int,
    companionWithinFeet: int,
    companionArrivesWithinFeet: int,
  }

  type TeleportCompanion =
    | TravelsAlone
    | TravelsWith({
        willing: bool,
        distanceFromCasterFeet: int,
        distanceFromDestinationFeet: int,
      })

  type TeleportArrival = ArrivalClear | ArrivalBlocked

  type TravellerPlace = AtDestination | WhereItWas

  type TravellerOutcome = { place: TravellerPlace, vitals: CreatureVitals }

  pure def companionCanTravel(companion: TeleportCompanion, teleport: AccompaniedTeleportation): bool =
    match companion {
      | TravelsAlone => true
      | TravelsWith(traveller) => all {
          traveller.willing,
          traveller.distanceFromCasterFeet <= teleport.companionWithinFeet,
          traveller.distanceFromDestinationFeet <= teleport.companionArrivesWithinFeet,
        }
    }

  pure def teleportIsLegal(
    distanceFeet: int,
    companion: TeleportCompanion,
    teleport: AccompaniedTeleportation
  ): bool = all {
    distanceFeet > 0,
    distanceFeet <= teleport.maxDistanceFeet,
    companionCanTravel(companion, teleport),
  }

  // One space that is blocked fails the teleportation of both.
  pure def teleportArrival(casterSpaceBlocked: bool, companionSpaceBlocked: bool): TeleportArrival =
    if (casterSpaceBlocked or companionSpaceBlocked) ArrivalBlocked else ArrivalClear

  // The caster and its companion each come out this way, from the same roll.
  pure def travellerAfterTeleport(
    vitals: CreatureVitals,
    arrival: TeleportArrival,
    blockedArrivalDamage: int
  ): TravellerOutcome =
    match arrival {
      | ArrivalClear => { place: AtDestination, vitals: vitals }
      | ArrivalBlocked => {
          place: WhereItWas,
          vitals: applyResolvedDamageToPositiveHitPoints(vitals, blockedArrivalDamage).vitals,
        }
    }
}
