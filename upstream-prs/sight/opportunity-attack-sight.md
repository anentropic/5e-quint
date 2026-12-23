<!-- claude-projects-attribution: {"github_login":"anentropic"} -->

Part of #1011. Stacked on the Blur and Mirror Image change (`fix/blur-mirror-image-sight`), so until that merges this PR also shows its commits. The new commits here start at 71783e0a.

SRD 5.2.1: "You can make an Opportunity Attack when a creature that you can see leaves your reach." The check read conditions and effects only, so a Blinded reactor with Blindsight never got its Reaction, and the table had no way to say that the mover was in Darkness or fog.

## What changes

- **The reactor's own senses count.** The threat already gives distance and cover, which settle Blindsight.
- **The table can describe the line.** A threat takes optional `moverSightFacts`: the sight line, the light at the mover and any obscurement. Without them eyesight assumes an open line in good light, as before.
- **Truesight without a stated line is unknown.** When only Truesight in range could show the mover and the threat has no `moverSightFacts`, the movement is refused with a message that asks for them. This follows A106: a missing fact is never a sighting.
- **One function opens the window** for all six movement routes (`openOpportunityAttackWindow`). Dissonant Whispers' forced movement skipped the sight check before, so a Blinded reactor could attack there. Now it has the check. In the movement that comes with a feature such as Rage, movement effects are now accepted whenever no Opportunity Attack window opens.
- **`opportunityAttackExecutionCandidates`** lists a reactor that some placement would let see the mover, and takes the session's senses as an optional last argument. `battleObserverSensesForContext` is exported for that.
- **`opportunityAttackThreatEqual`** compares cover and the new facts, so a replay that changes them no longer matches.
- **The scripted SDK player** states the line and light on the threats it plans, and accepts them in table-authored movement.

## Not here

The other `combatantCanSee` callers follow under #1011: Reaction reductions (Cutting Words, Uncanny Dodge), choosing a creature you can see (Deflect Attacks' redirect, Abjure Foes, the marked creature's extra damage, Bardic Inspiration), and Faerie Fire's Advantage. Frightened's line of sight comes after those.

## Tests

- New `opportunity-attack-sight.test.ts`: 17 combinations of conditions, senses, range, light, fog and line, then the same rule through a runtime session with a character's own senses.
- The existing tests of the Rage movement, readied movement, Command's Flee, Dissonant Whispers and Jump routes also check that a Blinded reactor attacks with Blindsight and not without it, and that Truesight against an Invisible mover is refused until the line is stated. Command's Approach shares Flee's function and has no case of its own.
- No Quint change: the shared model already covers the decision. The rule that distance and cover alone settle Blindsight is tested in TypeScript only.

Upstream master (603002143) is merged into this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_014TbMLLjgHkVTxXydQsCd1U
