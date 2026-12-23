<!-- claude-projects-attribution: {"github_login":"anentropic"} -->

Part of #1011. Stacked on the attack roll's sight of its target (`fix/faerie-fire-sight`), so until that merges this PR also shows its commits. The new commits here start at 44b1acf65.

SRD 5.2.1, "Frightened": "You have Disadvantage on ability checks and attack rolls while the source of fear is within line of sight" and "You can't willingly move closer to the source of fear." The battle runtime applied neither: it recorded the condition and left both to the table.

## What changes

- **Rolls.** A creature Frightened by another in the battle has Disadvantage on attack rolls and on the ability checks a battle asks for (Hide, Search, escaping a grapple or a spell's Restraint) while a source is within its line of sight. The shared sight decision works that out from the creature's own senses. One source in line of sight settles it, whatever is unknown of the others.
- **Movement.** A Frightened creature's own movement (Speed, a Reaction, a feature, Jump) can't bring it closer to a source. The table says for each source whether any part of the route comes closer, and a route that does is refused. Command and Turn Undead follow the same limit, and a route a rule already sends away from the source (Command's Flee, Turn Undead, Dissonant Whispers) needs no fact about it.
- **The table is asked, never guessed for.** Attack target requests and a new request before those ability checks carry `frightenedSourceSightRequest`; movement requests carry `frightenedSourceIds`. An answer that leaves out a source it needs is refused as `invalidFill`. Saying only that the attacker can't see its target doesn't place a target that is the source: Darkness breaks the line of sight and an Invisible source doesn't, so the table says which. The changelog lists what a host has to answer. A battle with no Frightened creature needs no change.
- **Quint.** New `frightened-core.qnt` owns both decisions, and the attack roll and ability check collectors take the source as one of their inputs.
- **A106** describes both readings, and A96 the Command case. No new assumption number.

## Not here

- A Frightened condition with no source in the battle, Initiative, Dispel Magic's check and Booming Voice's Influence check stay with the table, as do pushes, drags, carrying and teleports.
- The Fear spell's own end-of-turn save, which depends on line of sight too. That spell is in #1043, so it follows once both are merged.

## Tests

- `frightened-line-of-sight.test.ts` (rolls) and `frightened-approach.test.ts` (movement), plus shared checks that each other movement route (Cunning Strike, Remarkable Athlete, feature activations, Brutal Strike, bonus healing movement, forced movement and movement spells) keeps away from the source.
- Quint examples for the new model and both collectors.

Upstream master (603002143) is merged into this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_014TbMLLjgHkVTxXydQsCd1U
