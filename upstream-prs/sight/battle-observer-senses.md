<!-- claude-projects-attribution: {"github_login":"anentropic"} -->

Part of #1011. Stacked on the shared sight model for #1017 (`fix/observer-sight-model`), so until that merges this PR also shows its commits. The new commits here start at 7a7719cb.

A battle kept neither an Elf's chosen lineage nor a Warlock's Devil's Sight. A Drow's Darkvision stopped at the Elf's 60 feet, and Devil's Sight did nothing.

## What changes

- **Elven Lineage.** Battle initialization passes the lineage the Character Build chose (`speciesLineageId`) and the battle's character context keeps it. The sense projection then reads that option's `grant_sense` like any other passive grant, so a Drow's Darkvision reaches 120 feet. A Wild Shape form sets it aside with the other species traits. Nothing dispatches on the Elf or Drow identity.
- **Devil's Sight.** The invocation's option carries its 120-foot range, and the battle records it as a `normalSightInTheDark` invocation feature. The observer then has the sense the shared model already describes: normal sight in Dim Light and in Darkness of both kinds, but not through fog. A Wild Shape form keeps it.
- **One entry per sense.** The perception projection names each sense once, with its longest range, when two sources give it. A Darkvision that magical Darkness doesn't impede stays separate from an ordinary one.
- **A106** says these senses count, and the Elven Lineage claim no longer defers the Drow's range to the table.

Breaking for SDK callers: `specialSenses` can list the `normalSightInTheDark` kind, and it no longer repeats a sense. Battle sessions saved earlier keep the senses they had. Noted in `distribution/CHANGELOG.md`.

## Not here

Every rule that already reads the shared decision gets these senses. Blur, Mirror Image and the remaining `combatantCanSee` callers still ask their old questions, and follow under #1011.

## Tests

- New `observer-senses-sdk-handoff.test.ts` takes real characters from creation through their sheets into a battle: a Drow, High Elf and Wood Elf at and just past their range, a Drow Druid in Wild Shape, and a Warlock with and without Devil's Sight in Darkness, magical Darkness and fog.
- The caster sight MBT now also varies normal sight in Darkness, carried by the invocation route. It passes 40 traces, and it failed while the test fixture dropped the invocation.
- `creature-perception-communication.test.ts`: one entry per sense, and the unimpeded Darkvision kept apart.

Upstream master (603002143) is merged into this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_014TbMLLjgHkVTxXydQsCd1U
