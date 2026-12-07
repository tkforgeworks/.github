# Brief: TKFW-118 (org) + CHEESE-52 (cheesy-scribe): Play track per repo, and promotion between tracks

Two repos, two branches, both already cut, pushed and checked out; do not switch branches:

- `~/projects/.github` (this repo): `feature/TKFW-118-play-tracks`, from `main`.
- `~/projects/cheesy-scribe`: `v1.0.0/CHEESE-52-play-track`, from `v1.0.0/main`.

Jira: TKFW-118 and CHEESE-52 (read-only for you; CHEESE-52's latest comment records Tim's decision). Read both repos' `.claude/CLAUDE.md` first (this repo's may be at `claude/` or `.claude/`; find it), plus this repo's `README.md` section on `release-play-store.yml` and `announce-release.yml`, and `scripts/announce-release.js` + its test as the house style for a script with tests. Statements below about existing files come from a quick read: verify against the source and report differences.

## Ground rules

- Edit working trees only. **Never commit, push, tag, branch, open PRs, write to Jira/GitHub, set repo variables, or call any Google or GitHub API.** I review the diffs.
- Do not edit any `CLAUDE.md` in either repo; list needed changes in your report.
- Node 22 is on PATH. actionlint and shellcheck are not installed: use `mise exec actionlint@1.7.12 -- actionlint` and `mise exec shellcheck@latest -- shellcheck` (do not install globally). The org CI runs actionlint, shellcheck on `*.sh`, `node --check` on `scripts/*.js`, `node --test` on the listed test files, and `node scripts/check-links.js`.

## Decisions already made (follow them)

1. **Stable track from a repo variable.** Consumers compute the upload track as: release candidate → `internal`; stable → `vars.PLAY_STABLE_TRACK`, unset → `internal`. Allowed values for the variable: `internal`, `alpha`, `beta`. Production is reachable **only** through promotion.
2. **Guard in `release-play-store.yml`.** Add a first step (before downloading or authenticating) that fails the run with a clear `::error::` unless `inputs.track` is `internal`, `alpha` or `beta`. This deliberately removes `production` as an upload target (only cheesy-scribe consumes this workflow; verify with a repo search in your report, not by calling the API: grep the org README's adopters line). Update its header and input description: production goes through `promote-play-track.yml`. No new inputs.
3. **New `promote-play-track.yml`** (workflow_call), its own file, plus **`scripts/promote-play-track.js`** with **`scripts/promote-play-track.test.js`** (node:test, a local HTTP server or injected `fetch` standing in for the Play API, nothing leaves the machine), wired into `ci.yml`'s `node --test` line.
   - Inputs: `package-name` (required), `from-track` (required), `to-track` (required; internal, alpha, beta, production), `version-code` (optional; default: the versionCodes of the from-track release that is `completed`, or the single `inProgress` one; ambiguous or empty → fail with the list), `user-fraction` (optional string, `0 < f ≤ 1`), `release-status` (optional; default `completed`, or `inProgress` when a fraction < 1 is given), `confirm` (string), `dry-run` (boolean, default `true`), `workload-identity-provider`, `service-account`.
   - Rules: from-track ≠ to-track; for `to-track: production`, `user-fraction` is **required** (no silent full rollout; `1` must be typed explicitly to go to 100 %) and `confirm` must equal the package name; non-production promotions ignore `confirm`.
   - Auth: `google-github-actions/auth@v3` with `token_format: access_token` and `access_token_scopes: https://www.googleapis.com/auth/androidpublisher`; the script gets the token from the environment, never prints it.
   - API flow (Android Publisher v3 edits): `POST …/applications/{pkg}/edits` → `GET …/edits/{id}/tracks/{from}` → pick the release → `PUT …/edits/{id}/tracks/{to}` with one release `{name, versionCodes, releaseNotes (copied), status, userFraction?}` → dry run: `POST …/edits/{id}:validate` then `DELETE …/edits/{id}` and print what would change; real run: `POST …/edits/{id}:commit`. On any failure after the edit exists, delete the edit (best effort) and fail with Play's error message. Note in the header that with managed publishing on, the commit stages the change for review in the Console rather than going live (CHEESE-46 relies on that).
   - Summary to `$GITHUB_STEP_SUMMARY`: package, from → to, versionCodes, release name, status, fraction, dry run or committed.
4. **README** (org): a section for `promote-play-track.yml` next to `release-play-store.yml`'s, the `PLAY_STABLE_TRACK` convention with the consumer expression, and the guard. Keep the README's existing style. `node scripts/check-links.js` must pass.
5. **cheesy-scribe `.github/workflows/release.yml`**: the `play-store` job's `track:` becomes `${{ contains(needs.release.outputs.version, '-') && 'internal' || vars.PLAY_STABLE_TRACK || 'internal' }}` (verify that `version` carries the `-rc.N` suffix for RCs in `release-flutter.yml`'s outputs and that the expression evaluates as intended for an RC, a stable with the variable set, and a stable with it unset; explain in the report). Update the header comment's "Google Play" paragraph: the variable, its allowed values, that Tim sets it to `alpha` for 1.0, and promotion.
6. **cheesy-scribe `.github/workflows/promote.yml`** (new): `workflow_dispatch` with choice inputs `from-track` (internal, alpha, beta; default internal), `to-track` (alpha, beta, production; default alpha), string `version-code`, `user-fraction`, `confirm`, boolean `dry-run` (default true); `permissions: contents: read, id-token: write`; one job calling `tkforgeworks/.github/.github/workflows/promote-play-track.yml@main` with `package-name: com.tkforgeworks.cheesy_scribe` and the same two `vars.*` the play-store job uses. Header comment: what it is for (closed → production with a staged rollout at 1.0, CHEESE-46), and that it cannot run until TKFW-118 is on the org `main`.

## Files in scope

- org: `.github/workflows/release-play-store.yml`, `.github/workflows/promote-play-track.yml` (new), `.github/workflows/ci.yml` (test line only), `scripts/promote-play-track.js` (new), `scripts/promote-play-track.test.js` (new), `README.md`
- cheesy-scribe: `.github/workflows/release.yml`, `.github/workflows/promote.yml` (new)

Anything else: ask first in the pane and wait.

## Done checks

From `~/projects/.github`:
```
mise exec actionlint@1.7.12 -- actionlint                      # no output, exit 0
git ls-files -z '*.sh' | xargs -0 mise exec shellcheck@latest -- shellcheck --severity=warning   # exit 0
node --check scripts/promote-play-track.js                     # exit 0
node --test scripts/generate-release-notes.test.js scripts/announce-release.test.js scripts/promote-play-track.test.js   # all pass
node scripts/check-links.js                                    # exit 0
git status --short                                             # only files in scope
```
From `~/projects/cheesy-scribe`:
```
mise exec actionlint@1.7.12 -- actionlint .github/workflows/release.yml .github/workflows/promote.yml   # exit 0 (the reusable-workflow reference to a file not yet on main may need -ignore for that one message; say which)
git status --short                                             # only the two workflow files
```

## Report

Write `.claude/orchestrator/reports/TKFW-118.md` in this repo and reply in the pane with only its path: per-file changes in both repos; the expression check in decision 5; the consumer search for decision 2; anything you could not follow; CLAUDE.md lines to update in each repo; the last lines of every done check.
