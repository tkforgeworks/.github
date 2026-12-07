# Report: TKFW-118 (org) + CHEESE-52 (cheesy-scribe)

Worker: Claude (Opus 5.5), 2026-12-07. Working trees only: no commits, pushes, branches, Jira/GitHub writes, repo variables, or Google/GitHub API calls. I read TKFW-118 and CHEESE-52's latest comment in Jira (read-only). Both match the brief.

## Per-file changes

### tkforgeworks/.github (`feature/TKFW-118-play-tracks`)

- **`.github/workflows/release-play-store.yml`** (+28/−2)
  - New first step, `Check the track`. It runs a bash `case` on `inputs.track`: `internal|alpha|beta` echoes "Uploading to the X track."; anything else prints `::error::Track '<x>' is not allowed: release-play-store.yml uploads only to internal, alpha or beta (check PLAY_STABLE_TRACK). Production is reached by promoting a build with promote-play-track.yml.` and exits 1. It runs before `gh release download` and before `google-github-actions/auth`.
  - The `track` input description now says internal, alpha or beta, with production going through `promote-play-track.yml`. The default is still `internal` and there are no new inputs.
  - Header: new "Tracks (TKFW-118)" paragraph (guard, promotion-only production, the `PLAY_STABLE_TRACK` convention). In the consumer snippet, `track: internal` is replaced by the `PLAY_STABLE_TRACK` expression with a one-line comment (TKFW-118 AC: the header shows the consumer pattern).
- **`.github/workflows/promote-play-track.yml`** (new, `workflow_call`)
  - Inputs as briefed: `package-name`, `from-track`, `to-track` (required); `version-code`, `user-fraction`, `release-status`, `confirm` (string, default `''`); `dry-run` (boolean, default `true`); `workload-identity-provider`, `service-account` (required).
  - Top-level `permissions: contents: read, id-token: write`; one job, `timeout-minutes: 10`.
  - Steps:
    1. Checks out the org repo into `.tkforgeworks-standards`: `main` for callers, `github.sha` when run in this repo (copied from `announce-release.yml`).
    2. `setup-node@v7` with Node 22.
    3. **`Check inputs`** runs the script with `VALIDATE_ONLY=true`, so every rule that needs no Play call fails before any token exists.
    4. `google-github-actions/auth@v3` with `token_format: access_token`, `access_token_scopes: https://www.googleapis.com/auth/androidpublisher` and `create_credentials_file: false`.
    5. **`Promote`** runs the script with `PLAY_ACCESS_TOKEN: ${{ steps.auth.outputs.access_token }}`.
  - Header: the rules, the API flow, the managed-publishing note (a commit stages the change for review in the Console; CHEESE-46) and a full `workflow_dispatch` caller snippet.
- **`scripts/promote-play-track.js`** (new; no dependencies, Node 22 global fetch, same structure as `announce-release.js`)
  - **`parseOptions(env)`** (pure) enforces:
    - `package-name` must be an Android application id.
    - Both tracks must be one of `internal|alpha|beta|production`, and they must differ.
    - `version-code` must be a positive integer.
    - `user-fraction` must be a decimal with `0 < f ≤ 1`.
    - To production: `user-fraction` is required (`1` must be typed) and `confirm` must equal the package name (trimmed). Below production, `confirm` is ignored.
    - Status defaults to `completed`, or `inProgress` when the fraction is below 1. An explicit status must be `completed`, `inProgress` or `draft`. `inProgress` needs a fraction below 1, and a fraction below 1 needs `inProgress`.
    - `userFraction` is sent only with `inProgress`, as Play requires. `f = 1` therefore becomes `completed` with no fraction.
    - `DRY_RUN` is a dry run unless it is exactly `'false'`.
  - **`pickRelease`**: with a version code, it takes the from-track release that carries it, preferring a live one. Without one, it takes the single `completed`/`inProgress` release. None, or more than one, fails with the full list (name, versionCodes, status, fraction).
  - **`buildTargetRelease`** builds `{name?, versionCodes, releaseNotes (copied), status, userFraction?}`.
  - **`promote`** calls, in order:
    1. `POST …/edits`
    2. `GET …/tracks/{from}`
    3. `GET …/tracks/{to}`, best effort, used only to show what gets replaced
    4. `PUT …/tracks/{to}` with `{track, releases:[target]}`
    5. Dry run: `POST …:validate`, then `DELETE`. A failed cleanup DELETE after a successful validate is a `::warning::`, not a failure. Real run: `POST …:commit`.

    Any failure before that point deletes the edit (best effort) and throws with Play's `error.message`.
  - The token goes only into the `Authorization` header. Fetch errors report only their code. Errors are `::error::` lines, with newlines escaped as `%0A`.
  - Log output covers the source release, what the to-track had, and what it now has or would have.
  - Step summary: a table of package, tracks (from → to), release name, versionCodes, status, user fraction, what it replaces, and result (dry run or committed, with the managed-publishing note).
  - `ANDROIDPUBLISHER_API_URL` overrides the API root. It is documented as a test hook.
- **`scripts/promote-play-track.test.js`** (new, 25 tests, node:test): input rules, release picking, target building, and the edit flow against a local HTTP stand-in for Play:
  - dry-run call sequence and request body
  - commit with a staged fraction
  - a 403 on PUT deletes the edit and surfaces Play's message
  - a failed commit deletes the edit
  - an ambiguous from-track deletes the edit before any write
  - a failed dry-run cleanup only warns
  - end to end through `execFile`: validate-only needs no token; bad inputs fail with zero requests; missing token; a 401 and an unreachable API never log the token; summary contents for a dry run and a commit
- **`.github/workflows/ci.yml`**: only the `node --test` run line changed, adding `scripts/promote-play-track.test.js`.
- **`README.md`** (+11/−1, inside "Release pipeline → Flutter", after the `release-play-store.yml` paragraph, in the same paragraph style and with no new headings):
  - The `release-play-store.yml` paragraph now describes the guard.
  - New paragraph on the `PLAY_STABLE_TRACK` convention, with the consumer expression in a yaml block, the `gh variable set` command, and what happens when the value is bad (fix the variable, re-run `play-store`).
  - New paragraph on `promote-play-track.yml` + script: inputs, production rules, edit flow, managed publishing, step summary, caller shape, tests.

### cheesy-scribe (`v1.0.0/CHEESE-52-play-track`)

- **`.github/workflows/release.yml`** (+12/−4)
  - In the `play-store` job, `track: internal` became `${{ contains(needs.release.outputs.version, '-') && 'internal' || vars.PLAY_STABLE_TRACK || 'internal' }}`, with a one-line comment above it.
  - The header's "Google Play" paragraph now covers the variable, its allowed values, that Tim sets it to `alpha` for 1.0, that anything else (production included) fails the upload, and promotion through `promote.yml`.
- **`.github/workflows/promote.yml`** (new)
  - Name "Promote Play build", triggered by `workflow_dispatch`.
  - Choice inputs: `from-track` (internal/alpha/beta, default internal) and `to-track` (alpha/beta/production, default alpha). String inputs: `version-code`, `user-fraction`, `confirm`. Boolean `dry-run`, default true.
  - Top-level `permissions: contents: read, id-token: write`.
  - One job, `promote`, calling `tkforgeworks/.github/.github/workflows/promote-play-track.yml@main` with `package-name: com.tkforgeworks.cheesy_scribe`, the inputs, and `vars.GCP_WORKLOAD_IDENTITY_PROVIDER` / `vars.PLAY_SERVICE_ACCOUNT`.
  - Header: its purpose (closed → production with a staged rollout at 1.0, CHEESE-46), how to run it, the managed-publishing note, and that it cannot run until TKFW-118 is on org `main`.

## Decision 5: the expression check

`release-flutter.yml` verified:
- `check-release` sets `VERSION="${FULL%%+*}"` from pubspec `version: X.Y.Z[-rc.N]+BUILD`.
- It writes `version=$VERSION` only on the release path.
- The `workflow_call` output `version` is `jobs.check-release.outputs.version`, described as "The released version without the v prefix".

So an RC gives `1.0.0-rc.1` and a stable release gives `1.0.0`; the build number is already stripped. `play-store` runs only when `released == 'true'`, so `version` is never empty there.

GitHub's `&&` and `||` return an operand, `''` is falsy, an unset `vars.*` is `''`, and `contains()` is a case-insensitive substring test. I simulated the expression with those semantics:

| version | PLAY_STABLE_TRACK | track |
|---|---|---|
| 1.0.0-rc.1 | alpha | internal |
| 1.0.0-rc.1 | (unset) | internal |
| 1.0.0 | alpha | alpha |
| 1.0.0 | beta | beta |
| 1.0.0 | (unset) | internal |
| 1.0.0 | production | production → **guard fails the play-store job before download/auth** |

Difference to note: `release-flutter.yml` decides prerelease with `grep -qE '(rc|alpha|beta)'`, but the expression tests for `-`. The two agree for every version `bump-version` produces (`-rc.N` for RCs; stable has no `-`, and `+BUILD` is stripped). They would disagree only for a hand-edited version like `1.0.0rc1` (no dash), which the org process forbids. The `is-prerelease` job output exists but is **not** exposed as a `workflow_call` output, so callers can't use it. Exposing it would be a cleaner test and a small follow-up in `release-flutter.yml`, which is out of scope here.

## Decision 2: the consumer search

- The org README adopters line names only cheesy-scribe for this workflow: "`cheesy-scribe` (Android only, `build-windows: false`; first adopter of `release-play-store.yml`, CHEESE-42; …)". lazy-sleeper-app and anvil are listed for `release-flutter.yml` only; anvil has `build-android: false`.
- Local search: `grep -l 'release-play-store.yml\|promote-play-track.yml'` over `.github/workflows/*.yml` in every local clone (anvil, bellows, cheesy-scribe, claude-observability-gui, fedora-configs, forge-core, forge-ui, hearth, skills, TKForgeWorks_website). Hits: only `cheesy-scribe/.github/workflows/release.yml` and the new `promote.yml`.
- lazy-sleeper-app has no local clone, so only the README covers it. I made no API call.
- cheesy-scribe passed `track: internal` before this change. No consumer is broken by removing production.

## What I could not follow, or did differently

1. **Default release pick.** The brief says to default to "the release that is `completed`, or the single `inProgress` one". I treat a track that holds one `completed` **and** one `inProgress` release (typical of production mid-rollout) as ambiguous. The run fails with the list rather than silently picking the older completed build. Exactly one live release of either status is picked as briefed. This is a one-line change in `pickRelease` if you want the literal reading.
2. **`from-track` values.** The brief gives allowed values only for `to-track`. I accept the same four for `from-track`. The cheesy-scribe caller restricts it to internal/alpha/beta.
3. **`release-status` values.** `completed`, `inProgress` and `draft`. `halted` makes no sense for a promotion, so it is rejected. Play allows `userFraction` only with `inProgress`/`halted`, so a fraction below 1 combined with `completed` or `draft` is an input error rather than a Play 400.
4. **Not in the brief, added:**
   - The `VALIDATE_ONLY` pre-auth check step, so bad inputs fail before authentication.
   - A best-effort GET of the to-track, so the dry run can print what gets replaced.
   - `create_credentials_file: false` on auth, because only the token is needed.
5. **`ci.yml`.** Only the run line changed, per the brief. The step name ("Test the release-notes generator and the release announcer") and the header comment ("the tests of the release-notes generator and the release announcer") now leave out the promoter. Say if you want them updated.
6. **TKFW-118 AC "A dry run from cheesy-scribe's caller (internal to alpha) passes"** can't be checked here. It needs this merged to org `main` and a real dispatch, which would be an API call.
7. **Out-of-scope git status entries.**
   - `.claude/orchestrator/ledger.md` is modified in the org repo. That change is yours (the TKFW-118 dispatch row), not mine.
   - `briefs/TKFW-118.md` is untracked.
   - My report is under `.claude/orchestrator/reports/`, as the brief asked.
8. **Pre-existing shellcheck warning.** Running actionlint with `mise exec … shellcheck@latest` on PATH reports **SC2337** in `release-flutter.yml:169` (`echo "$VERSION" | grep -qE` under pipefail). That file is untouched and the rule is new in shellcheck 0.12.0, which may be newer than the runner's copy. My new `run:` blocks are clean, and cheesy-scribe's two files are clean with shellcheck on PATH. The briefed done check (actionlint alone) exits 0.
9. **README adopters line.** I left it alone because nothing is merged. Once both PRs land, it can say cheesy-scribe also adopts `PLAY_STABLE_TRACK` (`alpha`) and `promote-play-track.yml` (CHEESE-52).

## CLAUDE.md lines to update (I did not edit them)

**Org `claude/CLAUDE.md`:**
- "Repo layout": the `ci.yml` bullet's "the `node:test` suites (release-notes generator, release announcer)" should add "Play promoter".
- No "Shared items" entry exists for `release-play-store.yml`; it is covered only in passing at line 215 and in the update log. Add an entry, e.g. "### Google Play — `release-play-store.yml` + `promote-play-track.yml` + `scripts/promote-play-track.js`":
  - Upload only to internal/alpha/beta (first-step guard).
  - Consumer convention: RC → internal, stable → `vars.PLAY_STABLE_TRACK` (unset = internal), with the expression.
  - Promotion through the edits API: production needs `user-fraction` and `confirm` = package; dry run by default; validate-only before auth.
  - With managed publishing, a commit stages the change for Console review.
  - Tests use a local HTTP stand-in.
  - Adopter: cheesy-scribe (CHEESE-42 upload, CHEESE-52 track and promote).
- Update log: a 2026-12-07 TKFW-118 entry covering the above, including the decision (Tim, CHEESE-52 comment: option 2 + 3 with a repo variable) and the deviation in item 1 above, if kept.

**cheesy-scribe `.claude/CLAUDE.md`:**
- Lines ~637–645, the "**Play upload (CHEESE-42):**" sentence: "uploads the release's AAB to internal testing" becomes "RCs to internal, stable to the repo variable `PLAY_STABLE_TRACK` (internal/alpha/beta, unset = internal; `alpha` for 1.0; CHEESE-52)".
- Add a sentence on `promote.yml` (dispatch-only; org `promote-play-track.yml`; production needs `user-fraction` + `confirm: com.tkforgeworks.cheesy_scribe`; dry run by default; the route to production for CHEESE-46).
- Lines ~875–879 (the 0.2.0/1.0.0 scope notes) say CHEESE-50 promotion was done "by hand". Optionally add that later promotions go through `promote.yml`.
- Note that `PLAY_STABLE_TRACK` must be set (Tim, `alpha`) before the 1.0.0 stable release. Until then, stable releases keep going to internal.

## Done checks (last lines)

From `~/projects/.github`:
```
$ mise exec actionlint@1.7.12 -- actionlint
(no output besides mise's "actionlint is deprecated … jactionlint" notice)   exit=0
$ git ls-files -z '*.sh' | xargs -0 mise exec shellcheck@latest -- shellcheck --severity=warning
exit=0   (shellcheck 0.12.0)
$ node --check scripts/promote-play-track.js
exit=0
$ node --test scripts/generate-release-notes.test.js scripts/announce-release.test.js scripts/promote-play-track.test.js
1..45
# tests 45
# pass 45
# fail 0
# cancelled 0
# skipped 0
$ node scripts/check-links.js
Checked relative links in 20 Markdown files: all resolve.   exit=0
$ git status --short
 M .claude/orchestrator/ledger.md        (orchestrator's, not mine)
 M .github/workflows/ci.yml
 M .github/workflows/release-play-store.yml
 M README.md
?? .claude/orchestrator/briefs/TKFW-118.md   (orchestrator's)
?? .claude/orchestrator/reports/TKFW-118.md  (this report)
?? .github/workflows/promote-play-track.yml
?? scripts/promote-play-track.js
?? scripts/promote-play-track.test.js
```
From `~/projects/cheesy-scribe`:
```
$ mise exec actionlint@1.7.12 -- actionlint .github/workflows/release.yml .github/workflows/promote.yml
exit=0   (no -ignore needed: actionlint does not resolve the remote reusable-workflow reference)
$ git status --short
 M .github/workflows/release.yml
?? .github/workflows/promote.yml
```
Extra: with shellcheck on PATH too (`mise exec actionlint@1.7.12 shellcheck@latest -- actionlint`), cheesy-scribe exits 0. The org repo exits 1 only on the pre-existing SC2337 in `release-flutter.yml` (item 8).
