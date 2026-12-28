Use pnpm. Implement the requested task and run focused checks.

Before proposing or revising a design, read the [project architecture](ARCHITECTURE.md)
and follow the [context map](CONTEXT-MAP.md) to the relevant contracts.

Old saves never block a change. Add no compatibility or migration code for them.

When a calculation implements a named game rule, use a shared procedure named
for that rule. For example, express the SRD's Round Down rule as
`roundDown(damage / 2)`. Keep any exception with the rule that grants it.

When you ask a person to decide a D&D rule, quote the exact SRD sentence with file
and line from `.references/srd-5.2.1/`. Say where it is silent or ambiguous, give
the readings and your recommendation, and say what the engine does today. If the
text decides it, don't ask: follow it and say so.

Before you call a capability ready, or open or review a PR, read
[CONTRIBUTING.md](CONTRIBUTING.md).

The Quint specs formalize the SRD rules. Model-based testing (MBT) holds production
TypeScript to them. Lean, unit tests and MCP play don't replace it. Never delete
or cut that bridge for speed; repair or move stale or fake drivers. See
[executable owners](ARCHITECTURE.md#executable-owners) and
[CONTEXT-MAP.md](CONTEXT-MAP.md).

## Working in the anentropic fork

This section is fork only (`AGENTS.md` links here). Branches, sync and releases:
[FORK.md](FORK.md). Start with [CONTEXT-MAP.md](CONTEXT-MAP.md) rather than exploring.

### Reading and searching

- Search with `rg`, scoped to the directory you work in (`rg -n foo packages/<pkg>/src`). A
  repo-wide search hits the generated files below: upstream's `.rgignore` (in `main` from
  the next sync) drops most of them from `rg`, and `git grep` or `grep -r` drop none.
- Never read these whole; `rg -n` for the line, or `jq` a field:
  `plans/**/*.json`, `plans/**/*.jsonl`, `packages/surface/publication/`,
  `packages/surface/portable-cases/`, `packages/opaque-oracle/{corpus,publication}/`,
  `.references/` (search the SRD Markdown, not the PDF), `pnpm-lock.yaml`,
  `cyclomatic-complexity-baseline.json`, `ASSUMPTIONS.md`, `UBIQUITOUS_LANGUAGE.md`.
- About 40 source files are over 4,000 lines (the biggest: the battle-runtime MBT driver kit,
  19,500). Check `wc -l` first, then read a range around an `rg -n` hit.
- `pnpm declarations:diagnose` must write under `.audit/`, which git doesn't ignore. Run
  `echo .audit/ >> "$(git rev-parse --git-common-dir)/info/exclude"` once per clone, and
  take only the "actual" block's bytes and `contentLedgerSha256` from its output.

### Checks while working

Run the narrowest check that covers the change. Full suites, MBT and proofs run on CI:
push the branch and read the results.

- Tests: `pnpm exec vitest run <files> --maxWorkers=2`. In battle-runtime, leave out
  `*.mbt.test.ts` (they take hours); compare MBT failures against a clean worktree of the
  base (`git worktree add`, then `pnpm install --offline`).
- Typecheck one package: `pnpm exec tsc --noEmit --singleThreaded -p packages/<pkg>`
  (battle-runtime about 5 min). Two at once at most: more gets OOM killed (exit 137).
  `pnpm typecheck:affected --base <rev>` also checks every dependent, so it is broad.
  The mcp package's `check:operation-accounting` needs `GOMEMLIMIT=9GiB`.
- Quint and filtered MBT runs take the MBT lock ([verification](docs/agents/verification.md)),
  sourced in the same shell command:
  `. scripts/resource-lock-owner.sh && with_resource_lock_owner scripts/with-mbt-lock.sh <cmd>`.
  Quint tests need the TypeScript backend (the Rust evaluator can't download here):
  `pnpm exec quint test --backend=typescript --main <module> --match ".*" <file>`.
  MBT runs 1 trace; to prove a new branch is reached, break it once and run with
  `MBT_TRACES=40`.
- Before pushing: `pnpm rules-kernel-coverage:check -- --write`;
  `pnpm check:complexity` (prune the baseline when a function gets simpler);
  `pnpm check:authored-id-dispatch`, `check:markdown-links`, `check:qnt-inventory`,
  `check:qnt-run-block-separation`, `check:qnt-proof-closure`;
  `pnpm --filter @dnd/opaque-oracle check:corpus`. Commit, then
  `pnpm spell-lifecycle-owner-manifest:write` in its own commit (it records the last
  registry commit, so amending leaves it stale). Run its `:check` on the `fix/` branch
  itself: fork CI checks another commit (the `review/` branch or a merge commit), whose last
  registry commit can differ.
- A public signature change anywhere changes the declaration bundle: update
  `scripts/raw-swarm/sdk-player/public-declaration-manifest.json` from
  `declarations:diagnose`. After the last edit, run
  `node packages/mcp/scripts/continuation-codec.mjs --check`.
- Lock-wrapped scripts (`with_resource_lock_owner`): redirect output to a file, never pipe
  it (the pipe's subshell cancels the run). `declarations:diagnose` takes its own lock, so
  run it outside another locked command (exit 70).
- The commit hook needs gitleaks: `go install github.com/zricethezav/gitleaks/v8@v8.21.2`
  and `PATH=$HOME/go/bin:$PATH`.

### Waiting

The prompt cache lasts about 5 minutes. After a longer gap, the next step re-reads the whole
context at full price, so each wait costs about the context's size.

- A check over about 5 minutes costs a cache miss however it runs, so group them. Push what
  CI runs. Run the local-only ones together (battle-runtime's typecheck, `MBT_TRACES=40`
  runs, baseline worktree comparisons, the manifest check on `fix/`) in the background with
  output to a file, and end the turn instead of polling or sleeping. Start them in one turn,
  but within the limits above: two typechecks at most, and locked runs queue on their lock.
- Push all of a review round's fixes at once. Each push cancels the running CI, and every
  cancelled run wakes the thread again.
- Answer a review in one PR comment and resolve its threads, rather than replying on each
  thread: GitHub sends every reply back to the thread as another wake.

### Reading CI

A job log is about 300 KB. Read the check run's annotations first
(`gh api repos/anentropic/5e-quint/check-runs/<job id>/annotations`); if you need the log,
filter it: `gh api .../actions/jobs/<id>/logs | rg -a '##\[error\]| FAIL ' | head`.
Quality takes about 14 min and QNT proofs about 35; a new push cancels running jobs.

### Before asking for a review

Most review findings repeat. Check the diff for each before requesting a review:

- A helper that already exists: `rg` for the predicate or shape before writing one.
- A new branch, error or record kind without a test that reaches it.
- Comments, names, test titles or messages left describing the old behaviour.
- One-caller aliases, wrappers and types; parsing what a codec already guarantees;
  `toBeDefined` or `arrayContaining` where an exact value is known.
- A PR description that claims coverage the tests don't have.
- Registries and reports (`plans/**/*.jsonl`, `distribution/CHANGELOG.md`) still agreeing
  with the code.

For a `stack/` review PR (see [FORK.md](FORK.md)), cherry-pick the review workflow onto the
`review/` branch:

```sh
git cherry-pick $(git log -1 --format=%H origin/main -- .github/workflows/fork-claude-review.yml)
```

Findings on that file are about fork infrastructure, not the fix: say so in the review
answer and leave the file as it is on `main`.
