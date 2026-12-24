// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.DAMAGE_ABSORPTION BATTLE.STAT_BLOCK.PENALTY_AFTER_DAMAGE BATTLE.STAT_BLOCK.NO_HIT_POINT_REGAIN

// RAW anchors:
// - monsters-A-Z.md, "Iron Golem", Fire Absorption: "Whenever the golem is
//   subjected to Fire damage, it regains a number of Hit Points equal to the Fire
//   damage dealt." The Clay Golem's Acid Absorption, and the Lightning Absorption
//   of the Flesh Golem and the Shambling Mound, are the same.
// - monsters-A-Z.md, "Water Elemental", Freeze: "If the elemental takes Cold
//   damage, its Speed decreases by 20 feet until the end of its next turn."
// - monsters-A-Z.md, "Flesh Golem", Aversion to Fire: "If the golem takes Fire
//   damage, it has Disadvantage on attack rolls and ability checks until the end
//   of its next turn."
// - rules-glossary.md, "Simultaneous Effects": "If two or more things happen at
//   the same time on a turn, the person at the game table—player or GM—whose turn
//   it is decides the order in which those things happen."
// - animals.md, "Swarm of Rats", Swarm: "The swarm can't regain Hit Points or
//   gain Temporary Hit Points."
module statBlockDamageResponses {
  type Defense = Ordinary | Resistant | Immune

  type Creature = {
    hitPoints: int,
    maximumHitPoints: int,
    temporaryHitPoints: int,
    dead: bool,
    cannotGainHitPoints: bool,
  }

  /// One hit: damage of a type the creature absorbs, and the rest of it as the
  /// creature takes it.
  type Hit = { absorbable: int, rest: int }

  /// Which part of a hit comes first, as whoever's turn it is decides.
  type Order = RestFirst | AbsorbedFirst

  pure def halved(amount: int): int = amount / 2

  pure def damageTaken(defense: Defense, amount: int): int =
    match defense {
      | Ordinary => amount
      | Resistant => halved(amount)
      | Immune => 0
    }

  /// Damage of the absorbed type becomes Hit Points. The creature's Immunity to
  /// the type isn't counted, and its Resistance is (ASSUMPTIONS.md A164).
  pure def damageAbsorbed(resistant: bool, amount: int): int =
    damageTaken(if (resistant) Resistant else Ordinary, amount)

  pure def afterDamage(creature: Creature, damage: int): Creature =
    if (damage <= 0 or creature.dead) creature
    else {
      pure val fromTemporary =
        if (damage < creature.temporaryHitPoints) damage else creature.temporaryHitPoints
      pure val left = creature.hitPoints - (damage - fromTemporary)
      {
        ...creature,
        hitPoints: if (left > 0) left else 0,
        temporaryHitPoints: creature.temporaryHitPoints - fromTemporary,
        dead: left <= 0,
      }
    }

  pure def afterHealing(creature: Creature, amount: int): Creature =
    if (creature.dead or creature.cannotGainHitPoints or amount <= 0) creature
    else {
      pure val healed = creature.hitPoints + amount
      {
        ...creature,
        hitPoints:
          if (healed > creature.maximumHitPoints) creature.maximumHitPoints else healed,
      }
    }

  pure def afterTemporaryHitPoints(creature: Creature, amount: int): Creature =
    if (creature.cannotGainHitPoints or amount <= creature.temporaryHitPoints) creature
    else { ...creature, temporaryHitPoints: amount }

  /// A creature that the rest of the hit kills first regains nothing.
  pure def absorberAfterHit(
    creature: Creature,
    resistant: bool,
    hit: Hit,
    order: Order
  ): Creature = {
    pure val absorbed = damageAbsorbed(resistant, hit.absorbable)
    match order {
      | RestFirst => creature.afterDamage(hit.rest).afterHealing(absorbed)
      | AbsorbedFirst => creature.afterHealing(absorbed).afterDamage(hit.rest)
    }
  }

  /// Whether the order is asked: only when it changes what the hit does.
  pure def orderMatters(creature: Creature, resistant: bool, hit: Hit): bool =
    absorberAfterHit(creature, resistant, hit, RestFirst)
      != absorberAfterHit(creature, resistant, hit, AbsorbedFirst)

  /// Until when a penalty that damage brought on lasts: the end of the creature's
  /// turn under way, and the end of the one after.
  type Penalty = { throughThisTurn: bool, throughNextTurn: bool }

  pure val NO_PENALTY: Penalty = { throughThisTurn: false, throughNextTurn: false }

  pure def penaltyInEffect(penalty: Penalty): bool =
    penalty.throughThisTurn or penalty.throughNextTurn

  /// `taken` is the damage of the trait's type after Resistance and Immunity.
  /// What Temporary Hit Points take of it counts (ASSUMPTIONS.md A164).
  pure def penaltyAfterDamage(penalty: Penalty, taken: int): Penalty =
    if (taken <= 0) penalty else { ...penalty, throughNextTurn: true }

  pure def penaltyAtOwnTurnStart(penalty: Penalty): Penalty =
    { throughThisTurn: penalty.throughNextTurn, throughNextTurn: false }

  pure def penaltyAtOwnTurnEnd(penalty: Penalty): Penalty =
    { ...penalty, throughThisTurn: false }

  pure def speedUnderPenalty(speed: int, reductionFeet: int, penalty: Penalty): int =
    if (not(penaltyInEffect(penalty))) speed
    else if (speed > reductionFeet) speed - reductionFeet
    else 0
}
