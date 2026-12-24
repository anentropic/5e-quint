// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.DESTRUCTIBLE_GRAPPLING_PART

// RAW anchors:
// - monsters-A-Z.md, Roper, Tentacle: "The target has the Grappled condition
//   (escape DC 14) from one of six tentacles, and the target has the Poisoned
//   condition until the grapple ends. The tentacle can be damaged, freeing a
//   creature it has Grappled when destroyed (AC 20, HP 10, Immunity to Poison
//   and Psychic damage). Damaging the tentacle deals no damage to the roper,
//   and a destroyed tentacle regrows at the start of the roper's next turn."
// - ASSUMPTIONS.md A162: the table reports a tentacle destroyed, whether or not
//   it holds a creature, and ending Poisoned leaves the grapple.
module statBlockDestructibleGrapplingPart {
  /// The body parts one attack grapples with. The rest of the limit is free.
  type Parts = { limit: int, holding: int, destroyed: int }

  /// What one creature has from the attack.
  type Hold =
    | NotHeld
    | HeldWithCondition
    | HeldWithoutCondition

  pure def canTakeHoldOfAnother(parts: Parts): bool =
    parts.holding + parts.destroyed < parts.limit

  pure def afterTakingHold(parts: Parts): Parts =
    if (canTakeHoldOfAnother(parts)) { ...parts, holding: parts.holding + 1 }
    else parts

  /// An escape, or a grappler that lets go, leaves the part whole.
  pure def afterLettingGo(parts: Parts): Parts =
    if (parts.holding > 0) { ...parts, holding: parts.holding - 1 }
    else parts

  pure def afterHoldingPartDestroyed(parts: Parts): Parts =
    if (parts.holding > 0)
      { ...parts, holding: parts.holding - 1, destroyed: parts.destroyed + 1 }
    else parts

  /// A part that could take hold of a creature is free, and can be destroyed.
  pure def afterFreePartDestroyed(parts: Parts): Parts =
    if (canTakeHoldOfAnother(parts))
      { ...parts, destroyed: parts.destroyed + 1 }
    else parts

  /// All of them regrow at once, and those that hold a creature go on.
  pure def atGrapplersTurnStart(parts: Parts): Parts = { ...parts, destroyed: 0 }

  /// A hit whose grapple can't take hold does nothing.
  pure def holdAfterHit(hold: Hold, grappleTakesHold: bool): Hold =
    if (grappleTakesHold) HeldWithCondition else hold

  pure def holdAfterConditionEnds(hold: Hold): Hold =
    match hold {
      | NotHeld => NotHeld
      | HeldWithCondition => HeldWithoutCondition
      | HeldWithoutCondition => HeldWithoutCondition
    }

  pure def holdAfterPartDestroyed(_hold: Hold): Hold = NotHeld

  pure def isGrappled(hold: Hold): bool =
    match hold {
      | NotHeld => false
      | HeldWithCondition => true
      | HeldWithoutCondition => true
    }

  pure def hasCondition(hold: Hold, immuneToCondition: bool): bool =
    match hold {
      | NotHeld => false
      | HeldWithCondition => not(immuneToCondition)
      | HeldWithoutCondition => false
    }
}
