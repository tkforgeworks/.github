# TK ForgeWorks CI/Validation Standard

First drafted on 2026-08-01 against the then-current `tkforgeworks/anvil`
and `tkforgeworks/claude-observability-gui` (both Electron + React +
TypeScript, npm, Node 22), rather than designed in the abstract. Both have
moved on since: anvil was rewritten in Flutter for 0.2.0, COG plans the same
move ([COG's Flutter plan](cog-flutter-plan.md)), and the org is retiring
Electron (see "Electron" below).

## Mechanism

One reusable workflow per toolchain in this repo:

- **`.github/workflows/ci-typescript.yml`**: generic TS/Node validation
  (lint, typecheck, test, audit, build).
- **`.github/workflows/ci-python.yml`**: uv + ruff + pytest.
- **`.github/workflows/ci-flutter.yml`**: format, analyze, test.

The caller's `ci.yml` owns the trigger and concurrency block (below) and
calls one of them:

```yaml
jobs:
  ci:
    uses: tkforgeworks/.github/.github/workflows/ci-<typescript|python|flutter>.yml@main
```

A reusable workflow that calls another one in this repo (as
`release-flutter.yml` calls `ci-flutter.yml` for its gate) uses the full
`owner/repo/path@ref` form even though both files live here. Relative
(`./...`) references resolve against the repo that *initiated* the run (the
adopter), not the repo the reusable workflow lives in.

## Runner OS

**Linux by default.** Every reusable-workflow input that picks a runner
defaults to `ubuntu-*`, and every job, here and in callers, runs on
`ubuntu-*` unless it builds or tests something specific to another OS.

**Windows or macOS only when the job needs that OS**, and the job carries a
one-line comment saying why, directly above its `runs-on:`. The worked
example is `release-flutter.yml`'s `build-windows`: Inno Setup and the VC++
toolchain only exist on Windows. Lint, typecheck, unit tests, audits and
release notes are never a reason. "The app ships on Windows" isn't either,
unless the job packages or tests the Windows build itself.

Pinning a specific Ubuntu image is fine and takes the same kind of comment
(`build-linux` pins `ubuntu-22.04` for its glibc floor).

Why: Windows runner minutes bill at 2× Linux, and macOS more than that.

Check: `grep -rn -i "windows-latest\|macos" .github/workflows` should only
hit jobs with a reason comment (plus comments and input descriptions that
mention the image).

## Electron

The org is moving off Electron (decision 2026-11-28, TKFW-112), so it no
longer hosts Electron CI or release workflows. `ci-electron.yml`,
`release-electron.yml` and `scripts/release/{rc-tag,release-tag}.js` were
removed. No repo called them, and COG uses its own copies of the two
scripts.

An Electron app that stays keeps hand-rolled CI in its own repo, as a
deliberate choice, not an org workflow to adopt. Its jobs follow the Runner
OS rule: Linux for everything except a job that packages or tests the
Windows build. `ci-typescript.yml` still covers its TypeScript checks.

**Electron audit gap:** `npm audit --omit=dev --audit-level=high` in
`ci-typescript.yml` excludes `electron` because it is a devDependency, even
though it is the shipped runtime. Audit Electron repos with the full
`npm audit` or check `electron` separately; CI will not surface Electron
advisories. See [COG's Flutter plan and accepted advisories](cog-flutter-plan.md)
for its accepted findings and reopen triggers.

## Trigger & concurrency envelope (canonical, required in the caller)

A `workflow_call` reusable workflow can't declare its own top-level `on:`,
so the caller's wrapper file owns the trigger and concurrency config. Use
this envelope in every adopter, substituting the repo's actual default
branch name:

```yaml
on:
  push:
    branches-ignore: [<default-branch>]
  pull_request:
    branches: [<default-branch>, 'v*/main']

concurrency:
  group: ci-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.number) || github.ref }}
  cancel-in-progress: true

jobs:
  ci:
    uses: tkforgeworks/.github/.github/workflows/ci-<typescript|python|flutter>.yml@main
```

Pushes to topic branches get feedback while iterating, before a PR exists.
PR events get the merge-gate check, and the concurrency group dedupes a push
and the PR sync for the same commit. This came from anvil's original
`ci.yml`. COG's at the time only fired on pushes to `main`, which the
ruleset blocks except through PR merges, so it gave no feedback until a PR
was opened.

The same job runs on both events. (An earlier version of this envelope split
it into a `quick` push job and a `full` PR job; that only paid off for
`ci-electron.yml`, a costlier Windows superset, and went with it.) A repo
that needs several jobs, such as a pub workspace calling `ci-flutter.yml`
once per package, runs all of them on both events and requires each one.

`'v*/main'` in the `pull_request` list is what makes the org branching model
(`docs/branching-and-release.md`) work: topic branches PR into a release
branch, so the merge-gate check has to run on PRs *into* `vX.Y.Z/main`, not
only on the release PR into the default branch. Without it, a PR into a
release branch gets only the `push` run (or nothing, in a repo with no
`push` trigger), and the first real gate is after every topic branch is
already in. lazy-sleeper-app's `ci.yml` is the worked example of this
envelope.

Merge commits landing on `vX.Y.Z/main` also fire the `push` run (it is not
the default branch, so `branches-ignore` doesn't exclude it). That is
intended: it re-checks the merged result. Don't "fix" it by adding `v*/main`
to `branches-ignore`.

The branch-protection ruleset requires the check by its reported name,
`<caller job> / <reusable job>` (`ci / ci` for the snippet above with
`ci-python.yml` or `ci-flutter.yml`; `ci / validate` with
`ci-typescript.yml`). Read it from a real PR run, never guess it.

## Script-name contract (required in the caller's `package.json`)

| Script | Purpose |
|---|---|
| `lint` | ESLint (or equivalent) |
| `typecheck` | `tsc --noEmit`, across all project references if more than one |
| `test` | test runner, any framework |
| `build` | production build |

This is the same kind of contract as the release-notes standard's
commit-subject discipline: the workflow is generic *because* callers conform
to fixed script names rather than the workflow taking per-repo script-name
inputs.

## What's blocking vs. non-blocking, and why

| Check | Blocking? | Reason |
|---|---|---|
| `typecheck`, `test`, `build` | Yes | Already real, established practice when this was drafted (anvil's Electron CI) |
| `npm audit --omit=dev --audit-level=high` | Yes | Cheap, low false-positive rate, already established in anvil at the time |
| `lint` | **No** (`continue-on-error`) | Net-new: no adopter had ESLint/Prettier configured when this was drafted |

Deliberate choice: land the checks now so they're visible (warnings in the
Actions UI) without turning them into a merge-blocker before the underlying
configs exist. Revisit promoting `lint` to blocking once configs are
actually authored and stable. Do this deliberately, not as a silent side
effect of an unrelated change.

## Python: `ci-python.yml`

Same philosophy, different toolchain. Contract in the caller:

- uv project with a committed `uv.lock` (the workflow runs
  `uv sync --locked --dev` — an out-of-date lock fails fast, by design)
- ruff configured in `pyproject.toml`; both `ruff check` and
  `ruff format --check` run and are **blocking** (lazy-sleeper, the first
  adopter, already gates on them — no transition period needed)
- pytest discoverable from the repo root (`test-command` overrides)

Database-backed tests: set `postgres-image` and the `postgres-*` inputs; the
workflow starts the container with `docker run` (a `services:` block can't
be conditional inside a reusable workflow), waits for `pg_isready`, and
exports `DATABASE_URL` built from `database-url-driver` (default
`postgresql+psycopg`). Anything that must run after tests — alembic
upgrade/downgrade/upgrade round-trips — goes in `post-test-command`.

The job is named `ci` so a repo whose ruleset already requires `ci` (as
lazy-sleeper's does) migrates without a ruleset update.

## Flutter: `ci-flutter.yml`

Runs `flutter pub get`, `dart format --set-exit-if-changed`,
`flutter analyze`, `flutter test` via `subosito/flutter-action@v2`. No
platform builds — those live in `release-flutter.yml`. Job is named `ci`
(ruleset context `ci / ci` when called from a caller job also named `ci`).

Validated by `lazy-sleeper-app` (LS-39 PR #1, 2026-08-28): passed unchanged,
~1m25s–2m05s on `ubuntu-latest` with `flutter-version: '3.47.2'`. Also
adopted by `cheesy-scribe` (CHEESE-16, 2026-09-06; Android only, same pin,
~2–4 min with its widget-test suite), and by `anvil` for its 0.2.0 Flutter
rewrite. Anvil is a pub workspace, and a bare `flutter test` only runs the
package it is invoked in, so its `ci.yml` calls this workflow twice: `ci`
for the app at the repo root and `core` with
`working-directory: packages/anvil_core`. Its ruleset requires both,
`ci / ci` and `core / ci`. Adopter notes:

- **Pin `flutter-version`.** Empty means latest stable, which drifts.
- `dart format` does **not** honour `analysis_options.yaml` excludes — every
  `.dart` file in the repo (including any under `docs/`) must be formatted
  or the format step fails.
- `release-flutter.yml` calls this workflow as its `gate` job (nested
  reusable, depth 3 counting `release-notes.yml`), so the PR check *is* the
  release gate. Keep the `flutter-version` in a repo's `ci.yml` and
  `release.yml` identical, or the release can gate on a different SDK than
  the one the PR was checked with. Observed: ~1m25s as a PR check; the full
  release run with both platform builds ~9 minutes.

## Agent Adoption Runbook

Adopting a workflow is a change made **inside the consuming repo**, not this
one; this repo only hosts the standard. The steps below are written for an
agent session that starts with no memory of the design discussion that
produced this doc. Read `docs/branch-protection-ruleset.md` too before the
ruleset step in each runbook: it owns the ruleset update (`PUT`) mechanics.

Before starting, skim this file's "Script-name contract" and "What's
blocking vs. non-blocking" sections above for the reasoning; the steps
below assume that context.

### Adopting in TKForgeWorks_website

Plain Next.js static-export repo, so `ci-typescript.yml`.

1. `package.json` already has `lint`, `typecheck`, `build`. Add a `test`
   script. There is no test framework installed; `"test": "echo \"no tests yet\" && exit 0"`
   is acceptable as the first increment so the contract is satisfied — do
   not skip `test` in the workflow.
2. Replace the body of `.github/workflows/ci.yml` with the canonical trigger/
   concurrency envelope above plus
   `uses: tkforgeworks/.github/.github/workflows/ci-typescript.yml@main`.
   Keep the top-level job id `ci` if you want to preserve the job name for
   the ruleset; the shared job is named `validate`, so the reported check
   becomes `ci / validate`.
3. `npm audit --omit=dev --audit-level=high` is blocking — run it locally
   first and resolve anything it flags before opening the PR.
4. The repo's ruleset ("Branch Protection Rules") differs from the org
   standard: one bypass actor, no required check. Align it with
   `docs/branch-protection-ruleset.md` and require the new check name once
   it has reported on a PR.

### Adopting in lazy-sleeper

1. Replace `.github/workflows/ci.yml` body with the envelope plus
   `uses: tkforgeworks/.github/.github/workflows/ci-python.yml@main` and
   the inputs shown in the README (`postgres-image: postgres:16-alpine`,
   lazysleeper user/password/db, the alembic `post-test-command`).
2. Job name stays `ci` → ruleset needs no change. Verify on the PR that the
   required check reports under the same name before merging.
3. `daily-pull.yml` is unrelated to validation and stays hand-rolled.

## Verification

Once a repo adopts, confirm the Actions run shows: `lint` step flagged
yellow/warning (not red/failing) if lint errors exist, since it's
`continue-on-error`; `typecheck`/`test`/`audit`/`build` genuinely fail the
job (and therefore the required check) if broken. Also confirm the envelope
behaves as intended: a push to a topic branch runs the job once, opening or
updating a PR into the default branch or a `v*/main` branch runs it again
for the PR, and the PR shows the check under the exact name the ruleset
requires.
