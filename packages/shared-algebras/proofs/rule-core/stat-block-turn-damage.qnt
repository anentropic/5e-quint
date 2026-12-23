// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.TURN_DAMAGE

// RAW anchors, monsters-A-Z.md:
// - "Azer Sentinel", Fire Aura: "At the end of each of the azer's turns, each
//   creature of the azer's choice in a 5-foot Emanation originating from the
//   azer takes 5 (1d10) Fire damage unless the azer has the Incapacitated
//   condition." The Salamander's has no such exception, and the Balor's and the
//   Remorhaz's Heat Aura damage each creature.
// - "Barbed Devil", Barbed Hide: "At the start of each of its turns, the devil
//   deals 5 (1d10) Piercing damage to any creature it is grappling or any
//   creature grappling it."
// - "Vampire", Running Water: "The vampire takes 20 Acid damage if it ends its
//   turn in running water." Sunlight: "The vampire takes 20 Radiant damage if it
//   starts its turn in sunlight."
module statBlockTurnDamage {
  type Moment = TurnStart | TurnEnd

  type Place = RunningWater | Sunlight

  // An Emanation's flag says whether its creature being Incapacitated stops it.
  type Trait = Emanation(bool) | Grapples | HarmfulPlace(Place)

  type Grapple = { grappler: int, target: int }

  type Owner = {
    id: int,
    alive: bool,
    incapacitated: bool,
  }

  /// What the table says of the moment the trait is due.
  type Table = {
    // Those in the Emanation, only the ones it chooses where it can choose.
    emanation: Set[int],
    // Whether the creature is in the place that harms it.
    inPlace: bool,
  }

  pure def dueAt(trait: Trait): Moment =
    match trait {
      | Emanation(_) => TurnEnd
      | Grapples => TurnStart
      | HarmfulPlace(place) => match place {
          | RunningWater => TurnEnd
          | Sunlight => TurnStart
        }
    }

  /// Every creature it grapples, and every one grappling it.
  pure def grappledWith(id: int, grapples: Set[Grapple]): Set[int] =
    grapples.filter(held => held.grappler == id).map(held => held.target).union(
      grapples.filter(held => held.target == id).map(held => held.grappler)
    )

  /// Whether the trait does anything at this moment of its creature's own turn.
  pure def isDue(
    trait: Trait,
    owner: Owner,
    moment: Moment,
    grapples: Set[Grapple],
  ): bool = and {
    owner.alive,
    dueAt(trait) == moment,
    match trait {
      | Emanation(stopsIncapacitated) => not(stopsIncapacitated and owner.incapacitated)
      | Grapples => grappledWith(owner.id, grapples) != Set()
      | HarmfulPlace(_) => true
    },
  }

  /// Whom the damage reaches. A creature is outside its own Emanation unless the
  /// trait says otherwise, so an answer that names it is no answer.
  pure def damaged(
    trait: Trait,
    owner: Owner,
    grapples: Set[Grapple],
    table: Table,
  ): Set[int] =
    match trait {
      | Emanation(_) => table.emanation.exclude(Set(owner.id))
      | Grapples => grappledWith(owner.id, grapples)
      | HarmfulPlace(_) => if (table.inPlace) Set(owner.id) else Set()
    }

  /// What is left of a turn. Damage due as it ends comes once its creature says
  /// it is over: nothing but its end is left then.
  type TurnStage = Acting | DamageDueAtEnd | OnlyItsEnd | Over

  pure def afterEndTurn(stage: TurnStage, damageIsDue: bool): TurnStage =
    match stage {
      | Acting => if (damageIsDue) DamageDueAtEnd else Over
      | DamageDueAtEnd => DamageDueAtEnd
      | OnlyItsEnd => Over
      | Over => Over
    }

  /// A creature that dies of the damage has no turn left to end.
  pure def afterDamage(stage: TurnStage, ownerIsAlive: bool): TurnStage =
    match stage {
      | Acting => if (ownerIsAlive) Acting else Over
      | DamageDueAtEnd => if (ownerIsAlive) OnlyItsEnd else Over
      | OnlyItsEnd => OnlyItsEnd
      | Over => Over
    }

  pure def mayAct(stage: TurnStage): bool = stage == Acting
}
