# TK ForgeWorks Branching & Release Flow

The org branching model. It applies to **every** tkforgeworks repo, with or
without a release pipeline — a repo that never cuts a release still branches
this way so the shape is the same everywhere.

## The model

```
<KEY>-N-topic ──PR──▶ vX.Y.Z/main ──release PR──▶ main
   (topic)            (release branch)             (released state)
```

| Branch | Role | Protection |
|---|---|---|
| `main` (or `master`) | The released state. Only ever moves by merging a release PR, with one exception: the PR that points Dependabot at a new release branch (see "Dependabot"). | Org ruleset: PR-only, required CI check, no force-push/delete, no bypass — `docs/branch-protection-ruleset.md`. |
| `vX.Y.Z/main` | The release branch: everything that will ship as `X.Y.Z` accumulates here. Cut from the default branch when work on the next version starts. RCs are cut from it; the stable release happens when it merges. | Second ruleset: no force-push/delete. **No** PR rule and **no** required check — see "Why release branches are only lightly protected" below. |
| `vX.Y.Z/<KEY>-N-topic` | Topic branch. One ticket, PR into `vX.Y.Z/main`. Deleted automatically when its PR merges (repo setting, see `docs/branch-protection-ruleset.md`). | None. |

Naming: `vX.Y.Z/` is a literal prefix. The topic segment follows the org
convention `<KEY>-N-short-topic` (Jira key + number + a few words).
Dependabot's own `dependabot/<ecosystem>/…` branches are an accepted
exception: Dependabot names them, and they are deleted when their PR merges
like any topic branch.

### Choosing X.Y.Z

The release branch is named for the version it will ship, decided when the
branch is cut. Bump the segment that matches the biggest change you intend
to land (semver: breaking → major, feature → minor, fix → patch). If the
scope grows, rename the branch (`git branch -m`, push, delete the old one)
before the first RC — after an RC exists the version is public and stays.

An unreleased project starts at whatever its manifest says: lazy-sleeper-app
opened `v0.1.0/main` because `pubspec.yaml` was `0.1.0+1` and nothing had
shipped.

### What the version in the manifest means

- **Flutter** — `pubspec.yaml` holds the *upcoming* version from the moment
  the branch is cut, so the scripts (`bump-version.{ps1,sh} <rc|final>`)
  take the base version from the **branch name** and there is no
  patch/minor/major to choose.
- **Electron / npm** — the org no longer hosts an npm release pipeline
  (removed in TKFW-112). An npm repo that still releases uses its own
  scripts; COG's `rc-tag.js`/`release-tag.js` treat `package.json` as the
  *last shipped* version and compute the next one from it.

Either way: **never hand-edit the version or push tags.** Tags are created
server-side by the release workflow when it publishes.

## Day to day

1. **Start a version.** From the default branch: `git switch -c vX.Y.Z/main`,
   push. (For Flutter, set `pubspec.yaml` to `X.Y.Z+<build>` in the first
   topic PR if it isn't already.) Then point Dependabot at it: a PR
   **straight into the default branch** that sets every `target-branch` in
   `.github/dependabot.yml` to `vX.Y.Z/main`, and once it merges, merge the
   default branch back into `vX.Y.Z/main` and push. See "Dependabot" below.
2. **Work.** `git switch -c vX.Y.Z/<KEY>-N-topic` from the release branch.
   Push early — CI runs on every push to a non-default branch. Open the PR
   **into `vX.Y.Z/main`**; the merge-gate check runs on it (the CI trigger
   envelope in `docs/ci-standards.md` includes `'v*/main'` for exactly this).
3. **Cut RCs** from the release branch as often as useful:
   `scripts/release/bump-version.sh rc`. The bump is an
   ordinary commit pushed straight to `vX.Y.Z/main`; the release workflow
   publishes a prerelease and creates the `vX.Y.Z-rc.N` tag.
4. **Finalize.** `bump-version.sh final` bumps to
   `X.Y.Z` on the release branch, pushes, and opens the release PR into the
   default branch. Merging it publishes the stable release and creates the
   `vX.Y.Z` tag. Release notes span every RC since the previous stable tag.
5. **Next version.** Cut `vX.Y.(Z+1)/main` (or the next minor) from the
   freshly merged default branch and point Dependabot at it (step 1). Delete
   the old release branch once its tag exists **and** `target-branch` names
   the new one. The release-branch ruleset blocks that deletion, so follow
   "Deleting a finished release branch" in
   `docs/branch-protection-ruleset.md`. Between the final merge and the next
   cut, `dependabot.yml` still names the finished branch, so any update PR
   Dependabot opens in that window goes there: leave it open and retarget it
   to the new branch once that exists (`gh pr edit <N> --base <new>`).

Repos without a release pipeline follow steps 1, 2, and a plain PR from the
release branch to the default branch in place of steps 3–4. The version is
then just a label for "this batch of work".

## Dependabot

Dependabot opens version-update PRs against the default branch unless
`target-branch` says otherwise, and under this flow nothing lands on the
default branch except release PRs. So every `updates` entry in
`.github/dependabot.yml` sets `target-branch` to the active release branch
(`templates/dependabot.yml`), and its PRs get the normal merge-gate check
there and ship with the next release.

- **Config lives on the default branch only.** GitHub reads
  `dependabot.yml` from the default branch, so a change made on the release
  branch would only take effect after the release PR, one version late. The
  `target-branch` change is therefore a PR **straight into the default
  branch**, the one exception to "only moves by a release PR". Name its
  branch like any topic (`vX.Y.Z/<KEY>-N-dependabot-target`) and use the
  ticket that starts the version. Afterwards merge the default branch into
  `vX.Y.Z/main`, so the release branch carries the same config and the
  release PR is not out of date when it is opened.
- **Security updates ignore `target-branch`.** GitHub always opens them
  against the default branch. Retarget each one to the release branch by
  hand (`gh pr edit <N> --base vX.Y.Z/main`) instead of merging it into the
  default branch.
- **A deleted `target-branch` is undefined.** GitHub does not document what
  Dependabot does when the named branch no longer exists, so don't rely on
  it: delete a finished release branch only after `target-branch` names the
  next one (step 5).
- **Release notes.** Dependabot commits keep their default `Bump …`
  subjects (no `commit-message` prefix). `generate-release-notes.js` lists
  them in a separate "Dependencies" section, one line per dependency, with a
  grouped update split into its packages and a dependency bumped more than
  once collapsed to one line from its first version to its last. A commit
  that only changes `.github/dependabot.yml` (the retarget PR) is excluded
  by default.

| Repo | Dependabot state (2026-12-04) |
|---|---|
| cheesy-scribe | `dependabot.yml` (github-actions, pub) targets `v0.4.0/main` (CHEESE-89). PR #81, opened against `main` before the change, was retargeted and then closed by Dependabot because `v0.4.0/main` already had its versions |
| anvil | No `dependabot.yml` yet: ANVL-294 |
| lazy-sleeper-app | No `dependabot.yml` yet: LS-83 |
| forge-core | `dependabot.yml` (github-actions, pub) without `target-branch`: FC-16 |
| forge-ui | `dependabot.yml` (github-actions, pub) without `target-branch`; no active release branch (`v0.2.2` shipped), so it waits for the next cut: FU-13 |
| claude-observability-gui | `dependabot.yml` (github-actions, npm) targets `v2.0.2/main` (CGUI-153, 2026-12-25). Ignores major updates of `electron` and `react-router-dom`, held by `docs/cog-flutter-plan.md` |

## Why release branches are only lightly protected

The org ruleset on the default branch requires a PR and a passing check.
That combination cannot be applied to `vX.Y.Z/main`: a required status check
rejects any direct push whose head commit has not already had the check
pass ("commits must first be pushed to another branch, then merged or pushed
after status checks have passed" — GitHub docs), and the RC/final bump is
exactly such a direct push of a brand-new commit. Requiring the check would
turn every bump into a PR, which the scripts do not do and which adds a
round-trip to every RC.

So the release-branch ruleset carries only `non_fast_forward` and
`deletion`. That stops the two irreversible mistakes (force-push over merged
work, deleting the branch mid-version). It does **not** stop merging a topic
PR whose check is red — that stays manual discipline: the check *reports* on
the PR (the envelope includes `'v*/main'`), it just isn't *required*. A red
merge is caught again at the release PR, where the default-branch ruleset
does require it.

Revisit if the org gains a second maintainer: at that point the fix is to
make the bump scripts open a PR (option C in the original handoff), not to
add the required check without changing the scripts.

## Where this is enforced / referenced

- `docs/branch-protection-ruleset.md` — both rulesets (default branch,
  release branches) with replication commands, the delete-merged-branches
  repo setting, and how to delete a finished release branch.
- `docs/ci-standards.md` — trigger envelope (`pull_request: branches:
  [<default-branch>, 'v*/main']`).
- `.github/workflows/release-flutter.yml` — RC-from-`v*/main`,
  stable-from-default gates.
- `scripts/release/` — `bump-version.{ps1,sh}`.
- `templates/CLAUDE.md` — the per-repo summary agents read.
- `CONTRIBUTING.md` — the inherited contributor-facing version.

## Adopters

| Repo | Release branch in use | Notes |
|---|---|---|
| lazy-sleeper-app | `v0.1.0/main` | First repo on the full flow (LS-39, 2026-08-28). `v0.1.0-rc.1` cut from it. |
| cheesy-scribe | `v0.4.0/main` | Android only. First stable release through the full flow: `v0.1.0` (CHEESE-40, 2026-10-12) after seven RCs from `v0.1.0/main`. `v0.1.0/main` was deleted the same day by disabling and re-enabling the release-branch ruleset. |
| anvil | `v0.2.0/main` | Flutter rewrite. `v0.2.0-rc.1` and `v0.2.0-rc.2` cut from it (2026-11-04). `ci.yml` has the `'v*/main'` PR trigger and the `release-branches` ruleset (22348077) is in place (checked 2026-11-28). |
| claude-observability-gui | `v2.0.2/main` | `v2.0.0` shipped through the flow: `v2.0.0/main` merged into `main` by PR #37 (2026-11-28). `v2.0.1` followed by PR #41 (2026-12-23). `v2.0.2-rc.1` cut from `v2.0.2/main` (2026-12-25). `ci.yml` and `release.yml` trigger on `'v*/main'`, and the `release-branches` ruleset (30540576) is in place (CGUI-152). |
| lazy-sleeper, TKForgeWorks_website | — | No release pipeline; adopt the branch shape only. |
