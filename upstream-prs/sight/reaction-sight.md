<!-- claude-projects-attribution: {"github_login":"anentropic"} -->

Part of #1011. Stacked on the Opportunity Attacks change (`fix/opportunity-attack-sight`), so until that merges this PR also shows its commits. The new commits here start at 2ef8342f.

SRD 5.2.1 gives Cutting Words to a Bard for "a creature that you can see within 60 feet of yourself", and Uncanny Dodge to a Rogue hit by "an attacker that you can see". Both checks read conditions and effects only. A Blinded Rogue with Blindsight never got Uncanny Dodge, and the table had no way to say that the attacker stood in Darkness or fog.

## What changes

- **The responder's own senses count.** Both features now ask the shared sight decision, with the session's senses.
- **The choice says what sight it needs.** A `reactionModifier` choice carries `sightRequirement`: the creature to be seen, `withinFeet` for Cutting Words, and whether the table's facts are `required` or `optional`.
- **The table answers with the choice.** The `reactionRollOrDamageReduction` selection takes `sightFacts`: distance, cover, sight line, light and obscurement. Without them eyesight assumes an open line in good light, as before.
- **A missing fact is never a sighting (A106).** When only a special sense could show the creature, a selection without facts is refused with a message that asks for them. Facts that show the responder can't see the creature, or that it is out of range, are refused too. The window stays open, so the responder can still decline.
- **A Bard answering their own check** is at their own place, so there is no requirement and `sightFacts` are refused.
- **Opening one of these windows takes the senses.** `maybeOpenSightReactionWindow` opens the hit, damage and ability check windows. The type of `maybeOpenInterruptWindow` no longer accepts those three triggers, so a new route can't leave the senses out.
- **ChatGPT adapter.** The guide says when to state `sightFacts`. The Reaction guidance's selection schema names its two members instead of mapping over them, because the mapped type turned the new optional key into a required one.

## Not here

- Deflect Attacks' reduction has no sight rule, so it is unchanged. Its redirect ("a creature you can see") follows under #1011 with the other features that choose a visible creature (Abjure Foes, the marked creature's extra damage, Bardic Inspiration).
- A window for an attack roll or its damage opens without asking for Cutting Words' 60 feet, as before. The choice now reports the range, and `sightFacts` are checked against it when they are given.
- The attack's own distance, cover and "target cannot see the attacker" facts aren't reused, so the table states them again in `sightFacts`.
- Faerie Fire's Advantage and Frightened's line of sight come after those.

## Tests

- New `reaction-reduction-sight.test.ts` (49 tests): the same 16 combinations of conditions, senses, range, light, fog and line for Cutting Words and for Uncanny Dodge, Cutting Words' range, ability checks, and the attack routes: weapon attacks with Horde Breaker, an Opportunity Attack, Fire Bolt, Scorching Ray, Ice Knife and Chromatic Orb.
- The ChatGPT Reaction contract test covers the choice's `sightRequirement` and the schema of `sightFacts`.
- No Quint change: the shared model already covers the decision.

Upstream master (603002143) is merged into this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_014TbMLLjgHkVTxXydQsCd1U
