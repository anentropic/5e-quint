// -*- mode: Bluespec; -*-
// KERNEL-COVERAGE: qnt-owner BATTLE.STAT_BLOCK.SHORT_LIVED_EFFECT_ON_HIT

// RAW anchors:
// - monsters-A-Z.md, Worg, Bite: "the next attack roll made against the target
//   before the start of the worg's next turn has Advantage."
// - monsters-A-Z.md, Pirate Captain, Rapier: "the pirate has Advantage on the
//   next attack roll it makes before the end of this turn."
// - monsters-A-Z.md, Balor, Lightning Blade: "the target can't take Reactions
//   until the start of the balor's next turn."
// - monsters-A-Z.md, Frost Giant, Great Bow: "and the target's Speed decreases
//   by 10 feet until the end of its next turn." Merfolk Skirmisher, Ocean Spear:
//   "If the target is a creature, its Speed decreases by 10 feet until the end
//   of its next turn."
// - monsters-A-Z.md, Ice Devil, Ice Spear: "Until the end of its next turn, the
//   target can't take a Bonus Action or Reaction, its Speed decreases by 10
//   feet, and it can move or take one action on its turn, not both."
// - ASSUMPTIONS.md A129: the hit's damage and what limits the target come as
//   one step, so a Reaction to the damage dealt comes too late.
// - ASSUMPTIONS.md A137: each hit's Speed decrease applies.
// - ASSUMPTIONS.md A177: what the target did that turn before the hit counts, a
//   Bonus Action doesn't, and its one move can be made in parts.
module statBlockShortLivedEffectOnHit {
  type AttackOutcome = AttackMissed | AttackHit

  type AttackTarget = CreatureTarget | ObjectTarget

  type Creature = Attacker | HitTarget

  type TurnBoundary =
    | TurnStart(Creature)
    | TurnEnd(Creature)

  /// `LimitedToMoveOrAction`: no Bonus Action or Reaction, less Speed, and the
  /// move or one action, not both.
  type ShortLivedEffect =
    | AdvantageAgainstTarget
    | AdvantageForAttacker
    | ReactionsPrevented
    | SpeedDecreasedBy(int)
    | LimitedToMoveOrAction(int)

  /// What the creature whose turn it is has already done on it.
  type TurnSoFar = { moved: bool, acted: bool }

  /// `turnStarted` tells the target's next turn from the one a hit lands in.
  type HeldEffect =
    | NothingHeld
    | Holding({ effect: ShortLivedEffect, turnStarted: bool })

  /// An attack roll after the hit, by who makes it and against whom.
  type LaterAttackRoll =
    | AttackerAgainstTarget
    | AttackerAgainstAnother
    | AnotherAgainstTarget

  type ReactionTrigger = HitDamageRolled | HitDamageDealt | LaterTrigger

  /// Only what the hit gives its attacker doesn't need a creature to hit.
  pure def effectReaches(effect: ShortLivedEffect, target: AttackTarget): bool =
    match target {
      | CreatureTarget => true
      | ObjectTarget =>
          match effect {
            | AdvantageAgainstTarget => false
            | AdvantageForAttacker => true
            | ReactionsPrevented => false
            | SpeedDecreasedBy(_) => false
            | LimitedToMoveOrAction(_) => false
          }
    }

  pure def effectAfterAttack(
    effect: ShortLivedEffect,
    outcome: AttackOutcome,
    target: AttackTarget,
  ): HeldEffect =
    match outcome {
      | AttackMissed => NothingHeld
      | AttackHit =>
          if (effectReaches(effect, target)) Holding({ effect: effect, turnStarted: false })
          else NothingHeld
    }

  pure def endsAtTurnStart(effect: ShortLivedEffect, creature: Creature): bool =
    match effect {
      | AdvantageAgainstTarget => creature == Attacker
      | AdvantageForAttacker => false
      | ReactionsPrevented => creature == Attacker
      | SpeedDecreasedBy(_) => false
      | LimitedToMoveOrAction(_) => false
    }

  /// "This turn" is the turn the hit lands in, whoever takes it.
  pure def endsAtTurnEnd(effect: ShortLivedEffect, creature: Creature, turnStarted: bool): bool =
    match effect {
      | AdvantageAgainstTarget => false
      | AdvantageForAttacker => true
      | ReactionsPrevented => false
      | SpeedDecreasedBy(_) => creature == HitTarget and turnStarted
      | LimitedToMoveOrAction(_) => creature == HitTarget and turnStarted
    }

  pure def effectAfterBoundary(held: HeldEffect, boundary: TurnBoundary): HeldEffect =
    match held {
      | NothingHeld => NothingHeld
      | Holding(holding) =>
          match boundary {
            | TurnStart(creature) =>
                if (endsAtTurnStart(holding.effect, creature)) NothingHeld
                else if (creature == HitTarget) Holding({ effect: holding.effect, turnStarted: true })
                else held
            | TurnEnd(creature) =>
                if (endsAtTurnEnd(holding.effect, creature, holding.turnStarted)) NothingHeld
                else held
          }
    }

  pure def rollIsByAttacker(roll: LaterAttackRoll): bool =
    match roll {
      | AttackerAgainstTarget => true
      | AttackerAgainstAnother => true
      | AnotherAgainstTarget => false
    }

  pure def rollIsAgainstTarget(roll: LaterAttackRoll): bool =
    match roll {
      | AttackerAgainstTarget => true
      | AttackerAgainstAnother => false
      | AnotherAgainstTarget => true
    }

  pure def rollHasAdvantage(held: HeldEffect, roll: LaterAttackRoll): bool =
    match held {
      | NothingHeld => false
      | Holding(holding) =>
          match holding.effect {
            | AdvantageAgainstTarget => rollIsAgainstTarget(roll)
            | AdvantageForAttacker => rollIsByAttacker(roll)
            | ReactionsPrevented => false
            | SpeedDecreasedBy(_) => false
            | LimitedToMoveOrAction(_) => false
          }
    }

  /// The next attack roll uses its Advantage up, hit or miss.
  pure def effectAfterAttackRoll(held: HeldEffect, roll: LaterAttackRoll): HeldEffect =
    if (rollHasAdvantage(held, roll)) NothingHeld else held

  pure def targetCanTakeReaction(held: HeldEffect, trigger: ReactionTrigger): bool =
    match trigger {
      | HitDamageRolled => true
      | HitDamageDealt => not(targetReactionsArePrevented(held))
      | LaterTrigger => not(targetReactionsArePrevented(held))
    }

  pure def targetReactionsArePrevented(held: HeldEffect): bool =
    match held {
      | NothingHeld => false
      | Holding(holding) =>
          holding.effect == ReactionsPrevented or targetIsLimitedToMoveOrAction(held)
    }

  pure def targetIsLimitedToMoveOrAction(held: HeldEffect): bool =
    match held {
      | NothingHeld => false
      | Holding(holding) =>
          match holding.effect {
            | AdvantageAgainstTarget => false
            | AdvantageForAttacker => false
            | ReactionsPrevented => false
            | SpeedDecreasedBy(_) => false
            | LimitedToMoveOrAction(_) => true
          }
    }

  /// A target that has moved can go on with its move, but not after an action.
  pure def targetCanMove(held: HeldEffect, turn: TurnSoFar): bool =
    not(targetIsLimitedToMoveOrAction(held) and turn.acted)

  /// Another action, for a creature that has one left.
  pure def targetCanTakeAction(held: HeldEffect, turn: TurnSoFar): bool =
    not(targetIsLimitedToMoveOrAction(held) and (turn.moved or turn.acted))

  pure def targetCanTakeBonusAction(held: HeldEffect): bool =
    not(targetIsLimitedToMoveOrAction(held))

  pure def speedDecreaseFeet(held: HeldEffect): int =
    match held {
      | NothingHeld => 0
      | Holding(holding) =>
          match holding.effect {
            | AdvantageAgainstTarget => 0
            | AdvantageForAttacker => 0
            | ReactionsPrevented => 0
            | SpeedDecreasedBy(feet) => feet
            | LimitedToMoveOrAction(feet) => feet
          }
    }

  /// A later hit replaces nothing an earlier one left (ASSUMPTIONS A137).
  pure def allHeldAfterAttack(held: List[HeldEffect], gained: HeldEffect): List[HeldEffect] =
    held.append(gained)

  /// Each hit's effect ends at its own time.
  pure def allHeldAfterBoundary(held: List[HeldEffect], boundary: TurnBoundary): List[HeldEffect] =
    held.foldl([], (kept, one) => kept.append(effectAfterBoundary(one, boundary)))

  pure def totalSpeedDecreaseFeet(held: List[HeldEffect]): int =
    held.foldl(0, (total, one) => total + speedDecreaseFeet(one))
}
