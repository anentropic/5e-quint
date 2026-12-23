<!-- claude-projects-attribution: {"github_login":"anentropic"} -->

Stacked on the Blur and Mirror Image senses (`fix/blur-mirror-image-sight`), so until that merges this PR also shows its commits. The new commits here start at 038bbd13.

Mirror Image says "each time a creature hits you with an attack roll", but only the Attack action's own attack and spell attacks asked for the duplicates' roll. Reaction attacks, Cleave and Horde Breaker went straight to damage.

## What changes

- **Every weapon attack rolls.** Opportunity Attacks and other Reaction attacks, Cleave and Horde Breaker ask for the duplicates' roll when they hit. When a duplicate takes the hit, the attack ends with no damage and still counts as made (the Reaction, Cleave or Horde Breaker is spent).
- **One shared step.** `weaponAttackDuplicateHit` holds the rule for all of these routes. The Attack action's own copy of it is gone.
- **One roll per attack.** Cleave and Horde Breaker each have their own slot for the roll, so the first and second targets can both have duplicates.
- **Criticals and ammunition.** A hit on a duplicate is a Critical Hit only on the roll itself, since a duplicate has none of the target's conditions, and a Horde Breaker shot that a duplicate takes still spends its ammunition.
- **No second roll after a Reaction.** An attack resumed from a Reaction to its hit, such as Shield, asked for the roll again. It no longer does, and Shield can still turn the hit into a miss.
- A Horde Breaker attack that hits a duplicate doesn't set off Cleave, since it hit no creature.

No Quint change: the hit-interception model already covers any attack-roll hit, and the Opportunity Attack model uses it.

## Not here

Casting Shield or Cutting Words against a spell attack with Mirror Image up is refused when it turns the hit into a miss. #1038 fixes that.

## Tests

- New `mirror-image-attack-routes.test.ts` tries the Attack action, an Opportunity Attack, Cleave and Horde Breaker: a duplicate takes the hit, none does, a Reaction to the hit, Shield turning the hit into a miss, and fills that don't belong. It also covers each kind of Reaction attack, and two targets that both have duplicates.
- `observer-sight-blur-mirror-image.test.ts` now checks Mirror Image against each sense on all four routes. Its battle setup, and the Graze Reaction tests' setup, moved to shared test support files.
- 32 of those tests fail without the runtime change, and the 9 for answers that only a hit on the target asks for fail without their check.
- 5,943 related `battle-runtime` tests pass locally, without the MBT files. The full suite passed on the fork's CI.

Upstream master (603002143) is merged into this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_014TbMLLjgHkVTxXydQsCd1U
