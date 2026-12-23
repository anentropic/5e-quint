<!-- claude-projects-attribution: {"github_login":"anentropic"} -->

Part of #1011. Stacked on the Cutting Words and Uncanny Dodge change (`fix/reaction-sight`), so until that merges this PR also shows its commits. The new commits here start at 2f4f74eb7.

SRD 5.2.1 lets four features choose a creature by sight: Deflect Attacks' redirect ("a creature you can see within 5 feet" or 60), Abjure Foes ("that you can see within 60 feet of yourself"), Superior Hunter's Prey ("a different creature that you can see") and Bardic Inspiration ("another creature within 60 feet of yourself who can see or hear you"). They read conditions and effects only. A Blinded Monk with Blindsight had nobody to redirect to, and the table couldn't say that a target stood in Darkness or fog.

## What changes

- **The chooser's own senses count.** All four ask the shared sight decision with the session's senses, both when the choices are offered and when one is made. For Bardic Inspiration the observer is the target, and the Bard is what it must see.
- **The hole says what sight it needs.** `targetSightRequest` gives whose sight counts and, in `sightFactsRequiredFor`, the targets only a special sense could show.
- **The table answers on the target's own spatial fact**, with an optional `sightFacts`: distance, cover, sight line, light and obscurement. Without it eyesight assumes an open line in good light, as before.
- **A missing fact is never a sighting (A106).** A choice without required facts is refused with a message that asks for them. So is one whose facts put the target out of sight, beyond the feature's own range from the user, or behind Total Cover for a redirected ranged attack.
- **Hearing is enough for Bardic Inspiration**, within its 60 feet.
- **Act discovery takes the senses.** `discoverBattleActCandidates` has an optional second argument, and the session and transaction envelopes pass it.
- **One helper.** The Reaction reductions (Cutting Words, Uncanny Dodge) share `visible-creature-choice.ts` with these choices, with the same behaviour and messages.
- The ChatGPT adapter explains `targetSightRequest` to the model.

## Not here

- Superior Hunter's Prey damage that waits for a Reaction isn't checked for sight a second time: the choice was already made.
- Faerie Fire's Advantage and Frightened's line of sight come next.

## Tests

- New `visible-creature-choice.test.ts` (78 tests): the 16 combinations of conditions, senses, range, light, fog and line for each feature, each feature's range, Total Cover, a choice of self, the acts offered after a turn settles, and the request and facts through the codecs. The 16 cases moved out of `reaction-reduction-sight.test.ts` into shared test support.
- Two ChatGPT guidance tests.
- No Quint change: the shared model already covers the decision.

Upstream master (603002143) is merged into this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_014TbMLLjgHkVTxXydQsCd1U
