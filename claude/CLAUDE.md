# tkforgeworks/.github — Reference & Update Log

This is the **org-wide `.github` repo** for tkforgeworks. Its purpose is to hold
standards, reusable workflows, and shared tooling that other tkforgeworks repos
consume — not application code. `profile/README.md` renders as the org's public
GitHub profile page; the root `README.md` mirrors it with a "Shared Standards"
section documenting what's available.

This file is a working reference for Claude sessions: what's currently shared,
where it lives, and a log of notable changes made in this repo. Keep it in
sync when shared items are added, changed, or adopted elsewhere.

## Repo layout

- `README.md` — repo-facing docs, includes the "Shared Standards" catalog
- `profile/README.md` — org profile page (GitHub renders this on the org homepage);
  `profile/assets/` holds the brand logo lockup SVGs it embeds
- `.github/workflows/` — reusable workflows (`workflow_call`), consumed via
  `uses: tkforgeworks/.github/.github/workflows/<name>.yml@main`
- `scripts/` — canonical scripts backing the reusable workflows
- `.github/workflows/ci.yml` — this repo's own CI (not reusable): one job,
  `ci`, running actionlint, shellcheck (`--severity=warning`), `node --check`
  and `scripts/check-links.js` (relative links + `#heading` anchors in every
  tracked `.md`). Ruleset 28302645 on `main` requires `ci`, no bypass, so
  changes here go through a PR like every other org repo.

## Shared items currently available

### Branching model — `docs/branching-and-release.md`

- Org-wide, every repo: topic `vX.Y.Z/<KEY>-N-topic` → PR into release
  branch `vX.Y.Z/main` → release PR into the default branch. Release branch
  is named for the version it will ship; Electron manifests hold the *last
  shipped* version, Flutter manifests the *upcoming* one (drives the two
  script CLIs). Written 2026-09-03 from the lazy-sleeper-app handoff.
- Release branches get only `non_fast_forward` + `deletion` — a required
  status check would reject the scripts' direct bump pushes (GitHub docs:
  commits must pass the check on another branch first). The handoff's
  "option B" assumed otherwise; corrected during implementation. Red topic
  merges are caught at the release PR.
- **Adopters:** lazy-sleeper-app (`v0.1.0/main`). anvil / COG need the
  `'v*/main'` PR trigger + release-branch ruleset on their side.

- `scripts/generate-release-notes.js` — canonical generator, builds Markdown
  release notes from commit subjects since the previous tag
- `.github/workflows/release-notes.yml` — reusable `workflow_call` wrapper;
  checks out this repo alongside the caller, runs the script, exposes a
  `body` output

Behavior: version-bump and merge commits are filtered out; subjects split into
**Changes** vs **Bug Fixes** (fix subjects start with `Fix` or
`<TICKET>-N: Fix ...`); Jira ticket keys auto-link when `JIRA_BASE_URL` +
`ticket-prefix` are set. Stable releases diff against the previous *stable*
tag so final notes span all RCs. Supports both tag-triggered (tag exists
already) and push-triggered (pass `release-version` explicitly) callers.
Commits whose changed files all match the exclude list are skipped (defaults
`.claude/**`, `**/CLAUDE.md`, `AGENTS.md`; extend with the `exclude-paths`
input, replace with `exclude-default-paths: false`), and identical subjects
appear once (TKFW-92).

Consume from a repo's release workflow:

```yaml
jobs:
  release-notes:
    uses: tkforgeworks/.github/.github/workflows/release-notes.yml@main
    with:
      ticket-prefix: CGUI   # Jira project key

  build:
    needs: release-notes
    # ...
      - uses: softprops/action-gh-release@v3
        with:
          body: ${{ needs.release-notes.outputs.body }}
```

Requires a `JIRA_BASE_URL` repo/org variable (e.g.
`https://tkforgeworks.atlassian.net/browse`) for ticket linking. The contract
is commit-subject discipline: subjects become changelog lines.

**Adopters:** `claude-observability-gui` (tag-push releases), `anvil`
(push-to-main releases, pattern originated here — passes `release-version`
explicitly).

### Branch protection (repository ruleset)

- `docs/branch-protection-ruleset.md` — standard for locking down a repo's
  default branch via a **repository ruleset** (not classic branch
  protection): no force-push/deletion, PRs required with a passing named CI
  check, zero bypass actors (not even admins). Includes the replication
  `gh api` POST command, per-repo adaptation (CI job name must match exactly,
  how to require multiple checks), an update flow for an existing mirrored
  ruleset (**`PUT`** — `PATCH` 404s on this endpoint, verified 2026-08-28),
  prerequisites (CI must exist and have reported on a PR first, or the
  required check blocks merges forever), and a plan-requirement note
  (private repos need GitHub Team/Enterprise for rulesets).
- Second ruleset `release-branches` on `refs/heads/v*/main`: deletion +
  non-fast-forward only. Replication command in the same doc.

Source of truth: `tkforgeworks/anvil` (ruleset id 16447467, "main" — named
"master" until anvil's default branch was renamed on 2026-10-11, ANVL-145).
**Adopters:** `claude-observability-gui` (ruleset id 20203739, "main",
created 2026-08-01); `lazy-sleeper-app` (ruleset id 21023856, "main",
required check `ci / ci`); `.github` itself (ruleset id 28302645, "main",
required check `ci`, created 2026-11-28; no release-branch ruleset).

### CI / validation (TypeScript & Electron)

- `.github/workflows/ci-typescript.yml` — generic TS/Node CI: lint (non-
  blocking), typecheck, test, audit, build. Requires the caller to have
  `lint`/`typecheck`/`test`/`build` npm scripts (fixed contract, no per-repo
  script-name inputs).
- `.github/workflows/ci-electron.yml` — calls `ci-typescript.yml` as a nested
  job, adds Electron-specific checks on top: native module rebuild
  (`npm run rebuild --if-present`, genuinely optional), electronegativity
  (Electron security misconfig lint), and an `electron-builder --dir`
  packaging dry-run. All three Electron-specific checks are non-blocking.
  Both workflows also take a `build-env-json` input (JSON object, default
  `'{}'`) merged into the build step's `env` — added specifically because
  anvil's current build passes `VITE_TELEMETRY_ENABLED: 'true'` and the
  first workflow draft had no passthrough mechanism for that.
- `docs/ci-standards.md` — the standard doc: full rationale for what's
  blocking vs. not, plus an **"Agent Adoption Runbook"** section with
  ordered, concrete steps per repo (anvil, claude-observability-gui) —
  written to be followed by a fresh agent session with no memory of this
  design discussion, running inside the target repo itself. Covers exact
  ESLint/Prettier setup, script renames, the full replacement `ci.yml`
  content per repo (including `build-env-json` for anvil), the runner-OS fix
  for claude-observability-gui, and the reminder that adopting changes CI
  check names — the branch-protection ruleset's required context needs a
  ruleset update (PUT) read from the actual Actions run, never guessed in advance.

**Designed against real state, not abstractly:** reviewed both repos' actual
`ci.yml` and `package.json` on 2026-08-01 before drafting — neither had
ESLint/Prettier/electronegativity configured at all; anvil already used
`typecheck` while claude-observability-gui used `compile` for the same
purpose (hence the contract requiring a rename there).

**Trigger/concurrency envelope is now part of the standard too**, not just
the `jobs:` block — see `docs/ci-standards.md`'s "Trigger & concurrency
envelope" section. anvil's `push: branches-ignore` + PR trigger + concurrency
dedup is canonical; claude-observability-gui's plain `push: branches: [main]`
(no concurrency block) was unintentional drift, not a deliberate choice —
its runbook step now replaces that block instead of preserving it.

**Push and PR now run different jobs — `quick` vs `full`.** Both used to run
the identical full check set (a topic-branch push and its PR-sync event both
triggered the same job for the same commit), which meant electronegativity/
native-rebuild/packaging-dry-run ran twice per commit on `windows-latest`
(2x-billed runner). Now: `quick` (`if: github.event_name == 'push'`) calls
`ci-typescript.yml` only; `full` (`if: github.event_name == 'pull_request'`)
calls `ci-electron.yml`. Neither needs a `runs-on` override — the reusable
workflows' own defaults (`ubuntu-latest` / `windows-latest`) already match.
The branch-protection ruleset only needs `full`'s check names as required
context. This was the user's idea, prompted by noticing the earlier
single-job design didn't distinguish light pre-PR feedback from the full
merge-gate check set.

**Not yet adopted anywhere.** anvil and claude-observability-gui are the
intended first adopters; see `docs/ci-standards.md`'s Agent Adoption Runbook
before doing that work in either repo.

### CI / validation (Python) — `ci-python.yml`

- uv (`uv sync --locked --dev`) + ruff check/format (**blocking**) + pytest.
- Inputs: `python-version` (defaults to caller's `.python-version`),
  `postgres-image` + `postgres-user/password/db` + `database-url-driver`
  (starts a container via `docker run` because a `services:` block can't be
  conditional in a reusable workflow; exports `DATABASE_URL`), `test-command`,
  `post-test-command` (alembic round-trip etc.), `env-json`.
- Job name is `ci` — matches lazy-sleeper's existing required check, so its
  ruleset needs no update on migration.
- **Adopters:** none yet. Intended: `lazy-sleeper` (LS-54).

### CI / validation (Flutter) — `ci-flutter.yml`

- `subosito/flutter-action@v2` → `flutter pub get` → `dart format
  --set-exit-if-changed` → `flutter analyze` → `flutter test`. No builds.
- **Adopters:** lazy-sleeper-app (LS-39 PR #1, 2026-08-28) — passed unchanged
  with `flutter-version: '3.47.2'` pinned. Also runs nested as
  `release-flutter.yml`'s gate. Adopter gotcha: `dart format` ignores
  `analysis_options.yaml` excludes, so `.dart` files under `docs/` must be
  formatted too.

### Flutter release pipeline — `release-flutter.yml` + `scripts/release/bump-version.{ps1,sh}`

- Built in lazy-sleeper-app (LS-73, PR #14), validated by `v0.1.0-rc.1`
  (run 33223651283: Inno Setup installer + zip, keystore-signed APK), then
  promoted here unchanged apart from the header. Job for job the Electron
  twin: `check-release` (pubspec `version:`, `+BUILD` stripped) →
  `release-notes` + `gate` (`uses: ci-flutter.yml`) → `build-windows` /
  `build-linux` / `build-android` → `publish` (`if: always()` so a platform switched off by
  input doesn't skip publishing; a failed one still blocks).
- Inputs: `flutter-version` (required), `ticket-prefix` (optional; omit in a
  repo with no Jira project), `default-branch`,
  `flutter-channel`, `java-version`, `build-windows`, `build-linux`
  (default `false`; added 2026-11-03 for Anvil, ANVL-168), `build-android`.
  Secrets (`required: false`, caller passes `secrets: inherit`):
  `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
  and `DART_DEFINES_JSON` (TKFW-84, 2026-10-18): a `--dart-define-from-file`
  JSON object of public build-time configuration (Supabase URL and key,
  OAuth client ID), written to `config/release.json` with
  `DART_DEFINES_FILE` exported so `build-android.sh` passes it to
  `flutter build`; unset means a plain build. First consumer cheesy-scribe
  (CHEESE-59).
- Caller script contract: `scripts/release/build-windows.ps1` →
  `release/*.exe` (+`*.zip`); `scripts/release/build-linux.sh` → any of
  `release/*.AppImage`, `*.deb`, `*.rpm`, run on `ubuntu-22.04` (pinned so
  the glibc floor stays at or under 2.35) after only `clang cmake ninja-build pkg-config
  libgtk-3-dev liblzma-dev libstdc++-12-dev`, so the script downloads its own
  packaging tools; `scripts/release/build-android.sh` →
  `release/*.apk` (+ optional `release/*.aab`, the Google Play bundle,
  uploaded and published next to the APK); `release/` gitignored.
- `bump-version.{ps1,sh}` — standalone pubspec adapter (Flutter repos don't
  need Node). CLI is `rc` | `final` [`X.Y.Z`]: **base version comes from the
  `vX.Y.Z/main` branch name**, since pubspec carries the upcoming version
  from branch cut (package.json holds the last shipped one, hence
  patch/minor/major there). `+BUILD` bumps every time. Refuses the default
  branch; `final` refuses if the tag exists.
- **Adopters:** lazy-sleeper-app (source). Its switch-over to the org path
  (`uses: tkforgeworks/.github/...@main`, delete local copy) is a PR on its
  side, followed by an RC to prove the org-hosted copy.

### Electron release pipeline — `release-electron.yml` + `scripts/release/`

- Extracted from claude-observability-gui's `release.yml` (CGUI-65). Jobs:
  `check-release` (tag-exists + branch/version legality gates, parameterised
  by `default-branch`) → `release-notes` (nested call) + `gate`
  (typecheck/test) → `build` matrix over `runs-on-json` (upload-artifact@v7)
  → `publish` (download-artifact@v8 merge, draft release via
  action-gh-release@v3, then `gh api` PATCH draft=false).
- Inputs: `ticket-prefix` (optional; omit in a repo with no Jira project),
  `default-branch`, `node-version`,
  `runs-on-json`, `dist-command`, `build-env-json`.
- Script contract: `typecheck`, `test`, `build`, `dist`; `rebuild` optional.
- `scripts/release/rc-tag.js`, `release-tag.js` — canonical copies of COG's
  scripts; `release-tag.js` now detects the default branch from
  `origin/HEAD` instead of hardcoding `main`, and when run from the default
  branch creates `vX.Y.Z/main` (was `release/vX.Y.Z`, which nothing else
  in the pipeline recognised). Callers vendor them.
- **Adopters:** none yet. Intended first: claude-observability-gui (source).
  anvil deliberately NOT targeted for now (being worked separately;
  ANVL-124/138 cover its own pin bumps).
- COG stays on Electron 41 and react-router 6 with accepted advisories while
  its app builds are planned to move to Flutter; see
  `docs/cog-flutter-plan.md` before any dependency audit of COG. CI's
  `npm audit --omit=dev` never reports Electron (it is a devDependency).

### Community health files & `templates/`

- Inherited org-wide by public repos without their own: `SECURITY.md`,
  `CONTRIBUTING.md`, `.github/PULL_REQUEST_TEMPLATE.md`,
  `.github/ISSUE_TEMPLATE/{bug_report,feature_request}.md` + `config.yml`.
  All stubs (marked `<!-- STUB -->`).
- `templates/` (must be copied per repo — NOT inherited): `dependabot.yml`,
  `CODEOWNERS` (`@tkm3d1a`), `.gitattributes` (from homelab), `.editorconfig`,
  `claude-settings.json` (commit-reminder hook, wording identical to anvil's),
  `CLAUDE.md` skeleton.

### Licensing — `docs/licensing.md`, root `LICENSE` + `NOTICE`, `templates/NOTICE`, `scripts/add-license.sh`

- Org standard decided 2026-09-03: **Apache-2.0 for code, image assets
  (`.svg`/`.png`/`.jpg`/`.gif`/`.webp`/`.ico`/`.icns`) all rights reserved.**
  Chosen over MIT for the patent grant, trademark exclusion (§6), and the
  NOTICE mechanism (§4(d)) — the last is what carries the asset carve-out
  downstream. Copyleft rejected: no problem to solve for hobby projects, and
  GPL is awkward on the App Store for the Flutter app.
- **`LICENSE` is verbatim** (canonical sha256
  `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`,
  fetched from apache.org). Never edit it — the ASF forbids it and GitHub's
  `licensee` detection would flip the badge to "Other". All custom wording
  (asset exclusion, names/marks) lives in `NOTICE`.
- **GitHub does not inherit `LICENSE` from the `.github` repo** (community
  health files exclude it), so every repo needs its own copy. Before this
  change all 8 public repos had *no* license — legally "all rights reserved"
  by default. `scripts/add-license.sh <repo>[:<base>]` opens one PR per repo
  via `gh api` (branch `chore/apache-2-license`, subject `Add Apache-2.0
  LICENSE and NOTICE`); skips repos with an existing LICENSE and empty
  repos (robo-narc has no commits, so its `main` ref 404s). Repos on the release-branch flow
  pass `repo:vX.Y.Z/main` as base. README "License" section and manifest
  `license` fields are deliberate hand follow-ups, not scripted.
- **`AetherGears_r1` is out of scope** — game art/audio/story get their own
  decision when it goes public. User said so explicitly on 2026-09-03.
- Copyright holder is written as "Tim Klimpel (TK ForgeWorks)" because TK
  ForgeWorks is not a legal entity.
- **Adopters:** `.github` (PR #9). Rollout PRs opened 2026-09-03: anvil #18,
  COG #23, TKForgeWorks_website #16, lazy-sleeper #48, cheesy-scribe #2,
  lazy-sleeper-app #15 (into `v0.1.0/main`). robo-narc skipped (empty repo).
  First run hit a script bug: `gh api` prints a 409 "repository is empty"
  JSON body on *stdout*, which got captured as the sha — fixed by
  validating the sha as 40 hex chars.

### Parked: brand repo & plugin marketplace

- `docs/future-brand-and-plugins.md` — findings + proposal, not started.
  User explicitly parked this on 2026-08-22.

### Node 20 Actions runtime deprecation fix

- `docs/node20-action-deprecation.md` — source: Jira
  [CGUI-55](https://tkforgeworks.atlassian.net/browse/CGUI-55). GitHub is
  removing the Node 20 Actions runtime; confirmed via each action's own
  `action.yml` (not assumed) that `actions/checkout`/`actions/setup-node`
  need v5+ and `softprops/action-gh-release` needs v3 for Node 24. Bumped to
  latest stable majors (v7 / v7 / v3) in this repo's `release-notes.yml`,
  `ci-typescript.yml`, `ci-electron.yml`, and the README's
  `action-gh-release` example — reviewed each major's release notes between
  minimum-Node24 and latest to confirm no breaking change applies to how
  they're used here.
- **anvil and claude-observability-gui's own `ci.yml`/`release.yml` are NOT
  fixed by this** — they pin these actions independently, not through this
  repo's reusable workflows for their build/release steps. The doc records
  the exact per-repo version bumps still needed there (including
  `actions/upload-artifact`→v7 and `actions/download-artifact`→v8, both
  anvil-only), so a future session doesn't have to re-derive them from
  CGUI-55's audit again.

### Org profile page (profile/README.md)

- `profile/README.md` — the org's public GitHub landing page. Replaced a
  4-line placeholder with real content sourced from `tkforgeworks/TKForgeWorks_website`'s
  actual `content/pages/about.md`/`faq.md`/homepage hero copy (fetched via
  `gh api` — the live site 403s on direct `WebFetch`), and the brand-voice
  rules from the `tkforgeworks-design` skill. Voice: first-person,
  sarcastic-but-warm, self-aware asides undercutting confident claims — see
  the skill's README before writing any more copy for this page.
- `profile/assets/tkforgeworks-lockup-{light,dark}.svg` — the real brand
  logo (illustrated forge/anvil mark with "TK ForgeWorks" as vector paths,
  not live text), copied from the design skill's `assets/logo/` directory.
  Embedded via a `<picture>`/`prefers-color-scheme` switch (GitHub's
  supported light/dark-logo pattern). **Note for next time:** the skill also
  has thinner placeholder "wordmark" SVGs (`assets/wordmark-{light,dark}.svg`)
  — those looked off-center when centered in a `<div align="center">`
  because their text is left-aligned inside a wide viewBox with dead space
  to the right. Use the `logo/` lockup files instead; don't re-reach for the
  wordmark placeholders. Also: a shallow `find -maxdepth 2` from the skill
  root misses `assets/logo/` (it's 3 levels deep) — go deeper next time
  before concluding an asset doesn't exist.
- The repo table only links **public** repos (`anvil`,
  `claude-observability-gui`, `.github`) — checked the org's real repo
  visibility via `gh api orgs/tkforgeworks/repos` first. `AetherGears_r1` is
  private; it's mentioned in prose (matching how the real About page already
  describes it publicly) without a dead repo link.
- Deliberately skips typical GitHub-profile bling (stats widgets, visitor
  counters, badge walls) — the brand voice is understated/editorial, not
  flashy. Revisit only if the user actually wants that.

## Update log

Newest first. One entry per notable change — what changed and why, not a
line-by-line diff (git history already has that).

- **2026-11-28** — This repo got its own CI and ruleset (TKFW-115). Until
  then nothing reported a check on its PRs, so there was no green state to
  gate a merge on, and `main` took direct pushes. `ci.yml` lints the
  workflows, scripts and doc links; ruleset 28302645 is the org `main`
  ruleset trimmed to `refs/heads/main` with required check `ci`. The
  `docs/licensing.md` LICENSE/NOTICE "broken links" were inside a fenced
  README example, so the link checker skips code blocks.
- **2026-11-13** — Added `docs/cog-flutter-plan.md` (TKFW-94): the plan to
  move COG's app builds to Flutter (timeline and scope not decided), the
  Electron 41 and react-router 6 advisories accepted until then with why
  each doesn't reach COG, and the triggers that reopen the decision. Decided
  at the COG 2.0.0 close-out (CGUI-148, 2026-11-03), where the Electron 42
  upgrade and react-router 7 migration were declined. Linked from both
  README Electron sections; `docs/ci-standards.md` now notes that
  `npm audit --omit=dev` leaves Electron out.
- **2026-11-13** — Release notes skip agent-doc-only commits and duplicate
  subjects (TKFW-92). Found preparing COG 2.0.0: its notes listed every
  "Document … in CLAUDE.md" commit and "Add Apache-2.0 LICENSE and NOTICE"
  twice. `getCommits()` now reads each commit's files (`--name-only -z`); a
  commit is dropped when every file matches the excludes, and a small
  in-script glob matcher keeps the script dependency-free on Node 22. New
  optional inputs `exclude-paths` and `exclude-default-paths` (default
  `true`), so existing callers get the defaults with no change. Re-rendering
  COG `v2.0.0/main` against v1.2.1 went from 48 to 39 lines with every
  Bug Fixes line kept. A `Release-Notes: skip` trailer was left out.
- **2026-10-11** — anvil's default branch renamed `master` → `main`
  (ANVL-145), so every tkforgeworks repo is now on `main`. Updated the
  places that cited anvil as the `master` example (`README.md`, this file,
  `docs/branch-protection-ruleset.md`, the anvil runbook in
  `docs/ci-standards.md`) and added a "Renaming a default branch under the
  ruleset" section to the ruleset doc as a reference for any later rename:
  GitHub's rename API is not blocked by the `deletion` rule, so the ruleset
  never had to be disabled. The replication JSON still includes
  `refs/heads/master`; left as is, since trimming it is a standards change
  rather than a doc correction.
- **2026-10-10** — `release-flutter.yml`: `publish` now needs `gate` and
  requires it to have succeeded. Found while adopting the pipeline in
  forge-ui with both builds off: nothing tied publishing to the gate, and
  for callers with a build, a failed gate leaves the build "skipped", which
  the `always()` condition let through. Read from the workflow, not seen in
  a run. `release-electron.yml` is unaffected (its `publish` has no
  `always()`).
- **2026-10-10** — `ticket-prefix` is optional in `release-flutter.yml` and
  `release-electron.yml` (it already was in `release-notes.yml`). A repo
  with no Jira project (forge-ui, forge-core) leaves it out and gets notes
  that are the plain commit subjects; `generate-release-notes.js` already
  handled an empty prefix. Existing callers pass a key and are unaffected.
- **2026-09-26** — `release-flutter.yml` uploads and publishes
  `release/*.aab` alongside the APK when the caller's `build-android.sh`
  emits one (cheesy-scribe CHEESE-35, for the Play Console internal track).
  Optional, so APK-only callers (lazy-sleeper-app) are unaffected.
- **2026-09-03** — Org licensing standard. User asked for a comparison of
  open-source licenses for an "org standard"; scan found zero licensed
  public repos and that GitHub won't inherit `LICENSE` from `.github`. User
  chose Apache-2.0 and asked for image assets (svg/png) to be all rights
  reserved. Added verbatim `LICENSE` + `NOTICE` at root, `templates/NOTICE`,
  `docs/licensing.md` (rationale, per-repo checklist, README snippet,
  manifest fields, rollout runbook), `scripts/add-license.sh` (gh-api PR
  opener), README "Licensing" section + License footer, CONTRIBUTING
  inbound=outbound line (§5, no CLA), `templates/CLAUDE.md` license line.
  AetherGears explicitly excluded until it goes public.

- **2026-09-03** — Branching model + CI envelope + ruleset fixes (handoff
  items 1–4, second PR). New `docs/branching-and-release.md` makes
  topic → `vX.Y.Z/main` → default the org standard for every repo. CI
  envelope now `pull_request: branches: [<default>, 'v*/main']` so PRs into
  release branches get the merge gate (before, only the release PR was
  gated); all four runbook snippets updated; anvil and COG still need the
  one-line change in their own `ci.yml`. Ruleset doc: PATCH → PUT (PATCH
  404s). User chose "option B" (release-branch ruleset with a required
  check); while implementing, verified against GitHub docs that a required
  check rejects direct pushes of unchecked commits, which would break every
  `rc`/`final` bump — shipped the ruleset with only `non_fast_forward` +
  `deletion` and documented why. CONTRIBUTING/templates/CLAUDE.md updated;
  handoff file deleted. Follow-on tickets created: LS-76 (lazy-sleeper-app
  switch to the org-hosted workflow + release-branch ruleset + RC to prove
  it), ANVL-141 and CGUI-95 (`'v*/main'` PR trigger + release-branch
  ruleset in each repo). PRs #6 and #8 on this repo (#7 was the same
  branch, auto-closed when its stacked base was deleted).
- **2026-09-03** — Promoted the Flutter release pipeline from lazy-sleeper-app
  per `HANDOFF-flutter-version-branch-flow.md` (items 5, 6, and the Flutter
  bits of 7): `release-flutter.yml` (header rewritten for the org repo,
  consumer snippet now the org `uses:` path, otherwise unchanged) and
  `scripts/release/bump-version.{ps1,sh}`. Dropped every "STUB — UNVALIDATED"
  marker on `ci-flutter.yml` and recorded lazy-sleeper-app as adopter of
  both. README "Electron release pipeline" → "Release pipeline" with
  Electron/Flutter subsections. Fixed `release-tag.js` creating
  `release/vX.Y.Z` instead of `vX.Y.Z/main`. `templates/CLAUDE.md` gained
  the "never hand-edit the version or push tags" release line. Handoff
  items 1–4 (branching-model docs, CI envelope for PRs into `v*/main`,
  release-branch ruleset — option B chosen, PUT-not-PATCH fix) are the next
  PR.
- **2026-08-22** — Org-wide alignment pass. Inventoried all 8 active repos +
  homelab + `~/.claude`; findings: zero consumers of `ci-typescript`/
  `ci-electron`, no Python/Flutter CI, anvil↔COG release.yml drift, no
  community files anywhere, all Claude skills global-only. Added
  `ci-python.yml`, `ci-flutter.yml` (stub), `release-electron.yml` +
  `scripts/release/`, inherited community-file stubs, `templates/`, and
  `docs/future-brand-and-plugins.md`. Jira migration tickets created: CGUI-94,
  TKFW-47 (website), LS-54 (lazy-sleeper) — migrations happen via an agent
  inside each repo, not from here. ANVL ticket deliberately not created and
  anvil's release pipeline left alone: user is working anvil separately.
  PR #5 on this repo.
- **2026-08-01** — Rebuilt `profile/README.md` from a 4-line placeholder into
  a real org landing page: real voice/copy pulled from
  `TKForgeWorks_website`'s actual content files (not invented), a repo table
  scoped to what's actually public, and a light/dark brand logo. First pass
  used the design skill's placeholder "wordmark" SVGs, which rendered
  off-center (left-aligned text in a wide viewBox) — user caught it; fixed
  by swapping in the real `assets/logo/` lockup files instead of patching
  the placeholder. Merged via PR #4 (`profile/readme-refresh` → `main`).
- **2026-08-01** — Fixed GitHub Actions Node 20 runtime deprecation
  (Jira CGUI-55) in this repo's reusable workflows: bumped
  `actions/checkout`, `actions/setup-node` (v4→v7), and the README's
  `softprops/action-gh-release` example (v2→v3) across `release-notes.yml`,
  `ci-typescript.yml`, `ci-electron.yml`. Verified via each action's actual
  `action.yml` `runs:` field which major introduced `node24`, rather than
  guessing from version numbers. Also audited (but did not fix — separate
  repos) anvil's and claude-observability-gui's own `ci.yml`/`release.yml`,
  recording the exact remaining bumps in `docs/node20-action-deprecation.md`.
- **2026-08-01** — Split CI into `quick` (push, `ci-typescript.yml` only) and
  `full` (PR-to-default, `ci-electron.yml`) jobs per repo, per user request,
  eliminating the double-run-on-every-commit waste of the single-job design.
  Updated the canonical trigger envelope, both repos' runbook `ci.yml`
  blocks, and the ruleset-context guidance (only `full`'s checks are
  required context) accordingly.
- **2026-08-01** — User caught that the runbook silently preserved each
  repo's existing `on:`/`concurrency:` block instead of reconciling them —
  anvil fires CI on every topic-branch push (fast feedback pre-PR) while
  claude-observability-gui only fired on pushes to `main` itself (no
  feedback until a PR exists, since the ruleset blocks direct pushes
  anyway). Added a canonical "Trigger & concurrency envelope" section
  (anvil's pattern) and fixed claude-observability-gui's runbook step to
  replace its block rather than carry the weaker one forward.
- **2026-08-01** — Added an "Agent Adoption Runbook" to `docs/ci-standards.md`
  (step-by-step, per repo, written for a fresh agent session) and fixed a
  gap found while drafting it: neither reusable workflow had a way to pass
  per-repo build env vars, which anvil's build actually needs
  (`VITE_TELEMETRY_ENABLED`). Added a `build-env-json` input to both
  `ci-typescript.yml` and `ci-electron.yml` to carry it through.
- **2026-08-01** — Added `ci-typescript.yml` / `ci-electron.yml` reusable
  workflows + `docs/ci-standards.md`. Pulled anvil's and
  claude-observability-gui's actual `ci.yml`/`package.json` via `gh api`
  first to design against reality: found neither had lint/electronegativity
  configured, script names diverged (`typecheck` vs `compile`), and
  claude-observability-gui's CI runs on `ubuntu-latest` despite shipping an
  NSIS-only native-module app. User decided: (1) fixed script-name contract
  (lint/typecheck/test/build) rather than per-repo inputs — a rename he'd
  already meant to do; (2) all net-new checks (lint, electronegativity,
  rebuild check, packaging dry-run) land non-blocking until he has time to
  actually author lint configs. Also added a cross-reference note in
  `docs/branch-protection-ruleset.md` about nested-workflow check naming.
  Merged via PR #3 (`claude/init-memory-reference` → `main`).
- **2026-08-01** — Added `docs/branch-protection-ruleset.md`: repository
  ruleset standard mirrored from `anvil`, folded in review gaps (update/PATCH
  flow, multiple required checks, CI-must-exist-first prerequisite, private
  repo plan requirement, ref-list trimming note) before committing. Linked
  from root `README.md`. Merged via PR #3 (`claude/init-memory-reference` →
  `main`).
- **2026-08-01** — Initialized this `claude/CLAUDE.md` reference file. No
  code changes; repo already contained the release-notes standard
  (script + reusable workflow) from prior sessions.
