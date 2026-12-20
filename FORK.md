# anentropic/5e-quint

A fork of [dearlordylord/5e-quint](https://github.com/dearlordylord/5e-quint) for
[dnd-battle-map](https://github.com/anentropic/dnd-battle-map), which depends on it.
It carries fixes we need before upstream has them, and we offer each fix upstream.
The original licence terms apply: see `LICENSE` and `NOTICE`. Files changed in this
fork are listed by `git diff master...main`.

## Branches

- **`master`**: an exact mirror of upstream `master`. Never commit to it. The sync only
  fast-forwards it.
- **`main`**: the default branch. Upstream `master`, plus the fork's own files (this one,
  `.github/fork/`, the `.github/workflows/fork-*.yml` workflows and the agent guide in
  `CLAUDE.md`), plus merged fix branches.
- **`fix/<name>`**: one fix each, branched from `master`, never from `main`, so each can be
  opened upstream as a pull request unchanged. Merge it into `main` with a pull request.
  Once upstream merges it, the next sync brings it back through `master`, and the branch
  can be deleted.
- **Agent guide**: `CLAUDE.md` (and `AGENTS.md`, which links to it) is upstream's one line
  plus a fork section. `fix/` branches carry only upstream's line; sessions started from
  `main` have already read the guide. If a sync conflicts there, keep upstream's line and
  the fork section below it.
- **`review/<name>`** and **`stack/<name>-base`**: when a fix is based on an upstream
  commit that `main` doesn't have yet, its fork review pull request goes from
  `review/<name>` (the fix plus a cherry-pick of the review workflow from `main`) into
  `stack/<name>-base` (that upstream commit), so the diff holds only the fix. Fix findings
  on `fix/<name>` and merge them forward. Never target `master`.
- **`upstream-sync`**: made by the sync; don't commit to it by hand except to resolve a
  conflict.

## The weekly sync

`.github/workflows/fork-upstream-sync.yml` runs `.github/fork/upstream-sync.sh` every
Monday at 06:17 UTC, and on demand from the Actions tab ("Run workflow"). It:

1. fast-forwards `master` to upstream `master` (and fails if `master` has diverged);
2. stops if `main` already contains upstream;
3. merges upstream into a fresh copy of `main` on `upstream-sync`:
   - **clean**: pushes it and opens (or refreshes) one pull request into `main`, whose CI
     is upstream's own Quality workflow. Merge it when green with "Create a merge
     commit", never squash or rebase: the sync checks that upstream's commits are in
     `main`'s history;
   - **conflict**: pushes nothing, opens (or refreshes) one issue titled "Upstream sync
     needs a manual merge" with the conflicting files and the commands to resolve them,
     and the run fails so GitHub emails you. The issue closes itself once `main`
     contains upstream.

## Reviews

`.github/workflows/fork-claude-review.yml` runs
[anentropic-reviewbot](https://github.com/anentropic/github-reviewbot) when it is requested
as a reviewer on a pull request, or when the pull request gets the `claude-review` label, as
in dnd-battle-map. Use it on fix branches and fork tooling. The weekly sync pull requests
are upstream's own commits, so they aren't reviewed.

## SDK releases

`.github/workflows/fork-release-sdk.yml` ("Fork SDK release", run by hand from the Actions
tab on `main`) runs `.github/fork/release-sdk.mjs`. It builds upstream's SDK package from
`main` under the name `@anentropic/dnd-sdk`, checks it with upstream's own packed-consumer
check, and attaches the tarball to a GitHub release tagged `sdk-v<version>`. The version is
upstream's SDK version plus a fork counter, such as `0.2.0-anentropic.1`. The MCP package
isn't released.

Nothing is published to a registry, so installing needs no token. Consumers install the
tarball under upstream's name, so their imports don't change:

```json
"@dearlordylord/dnd-sdk": "https://github.com/anentropic/5e-quint/releases/download/sdk-v0.2.0-anentropic.1/anentropic-dnd-sdk-0.2.0-anentropic.1.tgz"
```

Release after merging a fix branch or an upstream sync that the battle map needs, then bump
the URL there.

## One-time setup

1. **Default branch**: Settings, General, Default branch: `main`. Scheduled workflows run
   only from the default branch.
2. **Actions**: enable workflows on the fork (Actions tab).
3. **Turn off upstream's connectivity check**: Actions, "Public MCP connectivity", "...",
   Disable workflow. It runs every 15 minutes against upstream's hosted MCP server and has
   no use here. Upstream's other workflows only run on pushes, pull requests or by hand.
4. **Issues**: Settings, General, Features, Issues, so a conflict can be reported.
5. **`SYNC_TOKEN` secret** (Settings, Secrets and variables, Actions): a fine-grained
   personal access token for `anentropic/5e-quint` only, with Contents, Pull requests,
   Issues and Workflows set to read and write. The built-in `GITHUB_TOKEN` can't push a
   merge that changes upstream's workflow files, and pull requests it opens don't run CI.
6. **Actions allowed** (Settings, Actions, General): allow actions created by GitHub, and
   allow `pnpm/action-setup@*, jdx/mise-action@*` (upstream's Quality) and
   `anthropics/claude-code-action@*` (the review bot). Don't require full-length SHA pins:
   the review bot's reusable workflow pins by tag.
7. **Review bot**: add `anentropic-reviewbot` as a collaborator, and the
   `CLAUDE_CODE_OAUTH_TOKEN` secret, as on dnd-battle-map.
8. **Optional, auto-merge**: protect `main` with upstream's Quality check required, turn on
   "Allow auto-merge" (Settings, General), and set the Actions variable
   `SYNC_AUTO_MERGE` to `true`. Each clean sync then merges itself once Quality passes.
   Without required checks, auto-merge would merge straight away, so leave it off until
   the protection is in place.
