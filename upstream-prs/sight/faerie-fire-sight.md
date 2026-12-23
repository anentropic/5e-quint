<!-- claude-projects-attribution: {"github_login":"anentropic"} -->

Part of #1011. Stacked on the features that choose "a creature you can see" (`fix/visible-creature-choices`), so until that merges this PR also shows its commits. The new commits here start at b42097de0.

SRD 5.2.1, "Faerie Fire": "Attack rolls against an affected creature or object have Advantage if the attacker can see it." The attack roll worked that out with its own mix of conditions, Blindsight and Truesight. It had no way to say that the target stood in Darkness or fog, only that the attacker "can't see" it, so the table had to work out Darkvision itself. For an outlined object the table's yes gave Advantage even to a Blinded attacker.

## What changes

- **One question.** Faerie Fire's Advantage and the Disadvantage for a target the attacker can't see both ask the shared sight decision whether the attacker sees the target, with the attacker's own senses. Blur and an Invisible target ask it about Blindsight and Truesight.
- **The table can give the geometry.** The `attackTargetDistance` and `spellTarget` facts take optional `targetSightFacts`: the sight line, the light at the target and any obscurement. A target in Darkness gives Disadvantage unless the attacker's Darkvision, Devil's Sight, Truesight or Blindsight reaches it. On a spell attack they need the exact `distanceFeet`.
- **Existing calls keep working.** Without `targetSightFacts` eyesight assumes an open line in good light, and `attackAttackerCannotSeeTarget` still closes the line.
- **Objects.** The table still says whether the attacker can see an object. A yes gives no sight to a Blinded attacker without Blindsight in range, so it gets no Advantage from the outline. Where the fact has no exact distance (a weapon attack), the table's yes covers Blindsight's range.
- **Quint.** A small `battle-runtime-faerie-fire-attacker-sight.qnt` asks the shared sight model the same two questions.
- **A106** describes both. No new assumption.

## Not here

- The other direction, whether the target sees the attacker, still takes the table's `attackTargetCannotSeeAttacker`.
- An Opportunity Attack's roll doesn't carry the threat's `moverSightFacts`: the Reaction only opens for a reactor that sees the mover.
- `combatantCanSee` stays as a public query; no rule in the reducer calls it now.
- Frightened's line of sight comes next.

## Tests

- New `attack-roll-attacker-sight.test.ts` (71 tests): 20 combinations of conditions, senses, light, fog, line and the table's denial, each on a weapon attack and a spell attack, with and without the outline; each sense past its range; objects for a weapon, Fire Bolt and Eldritch Blast, including a Blinded attacker with and without Blindsight. Creature fills go through the public schema. Blur's immunity has seven cases of its own: Truesight and Blindsight with an open line, magical Darkness, fog and no line, and Darkvision, which gives none.
- Two new Quint runs for the outlined creature and object.

Upstream master (603002143) is merged into this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_014TbMLLjgHkVTxXydQsCd1U
