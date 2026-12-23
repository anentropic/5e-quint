<!-- claude-projects-attribution: {"github_login":"anentropic"} -->

Part of #1011. Stacked on the Elven Lineage and Devil's Sight senses (`fix/battle-observer-senses`), so until that merges this PR also shows its commits. The new commits here start at 2872ebed.

Blur and Mirror Image took the table's word that an attacker had Blindsight or Truesight, though the battle already knows its senses.

## What changes

- **Blur.** The Disadvantage goes when the attacker's Blindsight or Truesight reaches the caster at the attack's distance. Where the table says the attacker can't see the target, the line is closed to Truesight and the Disadvantage stays. Blindsight still works.
- **Mirror Image.** An attacker that has Blindsight or Truesight is unaffected, at any range: the spell says "has", not "perceives".
- **Every attack route.** Opportunity Attacks and other Reaction attacks, Cleave and Horde Breaker didn't count Blindsight or Truesight at all. They now read the session's senses, so those also count against an Invisible creature. The field that carries them is required, so a new route can't leave it out unnoticed.
- **Quint.** Blur asks the shared sight model whether Blindsight or Truesight succeeds, instead of taking a table boolean. Mirror Image's parameter is renamed to say "has".
- **A106** no longer says that these two spells take the table's word.

Breaking for SDK callers: the target facts `attackerPerceivesObscuredTargetWithSense` and `attackerUnaffectedByDuplicateHitInterceptionWithSense` are gone. Give the combatant the sense instead. A battle or continuation saved while an attack with one of those facts was in progress no longer loads. Noted in `distribution/CHANGELOG.md`.

## Not here

- The remaining `combatantCanSee` callers and Frightened's line of sight follow under #1011.
- The runtime doesn't roll for Mirror Image's duplicates on Reaction attacks, Cleave or Horde Breaker. That gap was there before this change.

## Tests

- New `observer-sight-blur-mirror-image.test.ts`: characters with and without each sense, on weapon attacks, Opportunity Attacks, Cleave, Horde Breaker, Fire Bolt, Scorching Ray and Ice Knife. The Opportunity Attack, Horde Breaker, Scorching Ray and Ice Knife cases failed when I dropped the senses from their routes.
- The Blur and Mirror Image admission tests give the attacker a Stat Block sense and check it at and past its range.
- The Blur MBT attacker has Blindsight 30 feet and Truesight 40 feet. It passes 40 traces, and it failed when I took Truesight out of the reducer. One plain test in that file left out `durationTicks` and was already failing, so I fixed it.

Upstream master (603002143) is merged into this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_014TbMLLjgHkVTxXydQsCd1U
