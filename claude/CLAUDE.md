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
- `docs/rulesets/` — the org ruleset standard as JSON (`main.json`,
  `release-branches.json`); `scripts/check-ruleset.sh` checks repos against it
- `.github/workflows/ci.yml` — this repo's own CI (not reusable): one job,
  `ci`, running actionlint, shellcheck (`--severity=warning`), `node --check`,
  the `node:test` suites (release-notes generator, release announcer,
  Play promoter),
  `scripts/check-links.js` (relative links + `#heading` anchors in every
  tracked `.md`) and `jq empty` on `docs/rulesets/*.json`. Ruleset 28302645
  on `main` requires `ci`, no bypass, so changes here go through a PR like
  every other org repo.

## Shared items currently available

### Branching model — `docs/branching-and-release.md`

- Org-wide, every repo: topic `vX.Y.Z/<KEY>-N-topic` → PR into release
  branch `vX.Y.Z/main` → release PR into the default branch. Release branch
  is named for the version it will ship; Flutter manifests hold the
  *upcoming* version (hence the `rc|final` CLI). Written 2026-09-03 from the
  lazy-sleeper-app handoff.
- Release branches get only `non_fast_forward` + `deletion` — a required
  status check would reject the scripts' direct bump pushes (GitHub docs:
  commits must pass the check on another branch first). The handoff's
  "option B" assumed otherwise; corrected during implementation. Red topic
  merges are caught at the release PR.
- **Adopters:** lazy-sleeper-app (`v0.1.0/main`), cheesy-scribe, anvil
  (`v0.2.0/main`, rc.1 and rc.2 cut 2026-11-04). COG has the `'v*/main'`
  triggers but still needs the release-branch ruleset (tracked in CGUI).

- `scripts/generate-release-notes.js` — canonical generator, builds Markdown
  release notes from commit subjects since the previous tag
- `.github/workflows/release-notes.yml` — reusable `workflow_call` wrapper;
  checks out this repo alongside the caller, runs the script, exposes a
  `body` output

Behavior: version-bump and merge commits are filtered out; subjects split into
**Changes** vs **Bug Fixes** (fix subjects start with `Fix` or
`<TICKET>-N: Fix ...`); Jira ticket keys auto-link when `JIRA_BASE_URL` +
`ticket-prefix` are set. Stable releases diff against the previous *stable*
tag so final notes span all RCs. Dependabot commits (author
`dependabot[bot]`) go in a **Dependencies** section, one line per dependency:
grouped updates split via the body's "Updates `x` from A to B" lines, and a
dependency bumped more than once in the release collapses to first-from →
last-to (TKFW-114; tests in `scripts/generate-release-notes.test.js`, run
by `ci.yml`). Supports both tag-triggered (tag exists
already) and push-triggered (pass `release-version` explicitly) callers.
Commits whose changed files all match the exclude list are skipped (defaults
`.claude/**`, `**/CLAUDE.md`, `AGENTS.md`, `.github/dependabot.yml`; extend with the `exclude-paths`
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

**Adopters:** every `release-flutter.yml` caller (lazy-sleeper-app,
cheesy-scribe, anvil) through that workflow, which passes `release-version`
itself; `claude-observability-gui` calls it from its own `release.yml` and
passes `release-version` too.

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

Source of truth: `docs/rulesets/main.json` and
`docs/rulesets/release-branches.json` in this repo (since 2026-11-28,
TKFW-113; anvil's ruleset 16447467 was the reference before). The
replication commands fetch them and set only the per-repo check names;
`scripts/check-ruleset.sh <repo> <id> [release-branches]` diffs a live
ruleset against them. Change the files first, then `PUT` adopters from them.
**Adopters** (all matched on 2026-11-28): anvil (16447467, `ci / ci` +
`core / ci`; release-branches 22348077), claude-observability-gui
(20203739, `typecheck-and-test`), lazy-sleeper-app (21023856, `ci / ci`),
cheesy-scribe (20916528, `ci / ci`; 22367582), forge-core (24830613;
24830577) and forge-ui (24830672; 24830561), both `ci / ci`, and `.github`
itself (28302645, `ci`; no release-branch ruleset).

### Runner OS — `docs/ci-standards.md` "Runner OS"

- Linux first (TKFW-112, 2026-11-28): every reusable-workflow input and every
  job defaults to `ubuntu-*`. `windows-*`/`macos-*` only for a job that builds
  or tests something specific to that OS, with a one-line reason comment
  directly above its `runs-on:`. Worked example: `release-flutter.yml`'s
  `build-windows` (Inno Setup, VC++). Windows bills 2×, macOS more.
- Check: `grep -rn -i "windows-latest\|macos" .github/workflows` hits only
  reason-commented jobs, comments and input descriptions.

### Electron — retired from the org workflows

- Decision (Tim, 2026-11-28, TKFW-112): the org is moving off Electron and
  does not make Electron CI easy to adopt. `ci-electron.yml`,
  `release-electron.yml` and `scripts/release/{rc-tag,release-tag}.js` were
  deleted; an org code search found no callers (COG uses its own older copies
  of the two scripts). An Electron app that stays keeps hand-rolled,
  per-repo CI on Linux runners.
- COG stays on Electron 41 and react-router 6 with accepted advisories while
  its app builds are planned to move to Flutter; see
  `docs/cog-flutter-plan.md` before any dependency audit of COG. CI's
  `npm audit --omit=dev` never reports Electron (it is a devDependency).

### CI / validation (TypeScript) — `ci-typescript.yml`

- Generic TS/Node CI: lint (non-blocking), typecheck, test, audit, build.
  Requires the caller to have `lint`/`typecheck`/`test`/`build` npm scripts
  (fixed contract, no per-repo script-name inputs). `build-env-json` input
  (JSON object, default `'{}'`) is merged into the build step's `env`.
  Shared job is named `validate`, so a caller job `ci` reports `ci / validate`.
- `docs/ci-standards.md` — the standard doc: rationale for what's blocking,
  the canonical trigger/concurrency envelope (`push: branches-ignore:
  [<default>]` + `pull_request: [<default>, 'v*/main']` + a concurrency
  group, one job for both events), and per-repo adoption runbooks
  (TKForgeWorks_website, lazy-sleeper). The `quick`/`full` split was removed
  with `ci-electron.yml`; it only existed because that workflow was a
  costlier Windows superset.
- **Not yet adopted anywhere.** Intended first adopter: TKForgeWorks_website.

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
  with `flutter-version: '3.47.2'` pinned; cheesy-scribe; anvil (0.2.0),
  called twice for its pub workspace (`ci` at the root, `core` with
  `working-directory: packages/anvil_core`; checks `ci / ci`, `core / ci`).
  Also runs nested as
  `release-flutter.yml`'s gate. Adopter gotcha: `dart format` ignores
  `analysis_options.yaml` excludes, so `.dart` files under `docs/` must be
  formatted too.

### Flutter release pipeline — `release-flutter.yml` + `scripts/release/bump-version.{ps1,sh}`

- Built in lazy-sleeper-app (LS-73, PR #14), validated by `v0.1.0-rc.1`
  (run 33223651283: Inno Setup installer + zip, keystore-signed APK), then
  promoted here unchanged apart from the header. Jobs: `check-release` (pubspec `version:`, `+BUILD` stripped) →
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
- `bump-version.{ps1,sh}` — standalone pubspec version bumpers (Flutter
  repos don't need Node). CLI is `rc` | `final` [`X.Y.Z`]: **base version
  comes from the `vX.Y.Z/main` branch name**, since pubspec carries the
  upcoming version from branch cut. `+BUILD` bumps every time. Refuses the default
  branch; `final` refuses if the tag exists.
- **Adopters:** lazy-sleeper-app (source). Its switch-over to the org path
  (`uses: tkforgeworks/.github/...@main`, delete local copy) is a PR on its
  side, followed by an RC to prove the org-hosted copy.

### Google Play — `release-play-store.yml` + `promote-play-track.yml` + `scripts/promote-play-track.js`

- `release-play-store.yml` (CHEESE-42) uploads a published release's `.aab`
  to a **testing** track only: since TKFW-118 (2026-12-07) its first step
  fails the run unless `track` is `internal`, `alpha` or `beta`, before any
  download or auth.
- Consumer convention (TKFW-118, Tim's decision on CHEESE-52): release
  candidates go to `internal`; stable releases go to the repo variable
  `PLAY_STABLE_TRACK` (internal / alpha / beta; unset = internal):
  `${{ contains(needs.release.outputs.version, '-') && 'internal' ||
  vars.PLAY_STABLE_TRACK || 'internal' }}`. A repo can step to open testing
  or back to internal-only by changing the variable, no workflow edit.
- `promote-play-track.yml` + `scripts/promote-play-track.js` move a build
  already on Play between tracks through the Android Publisher edits API
  (same versionCodes, release notes copied; nothing uploaded). Dry run by
  default (validate, then delete the edit); inputs are checked before auth
  (`VALIDATE_ONLY`); production needs an explicit `user-fraction` (`1`
  typed for 100 %) and `confirm` = the package name; a from-track holding
  both a completed and an inProgress release is refused as ambiguous unless
  `version-code` picks one. With managed publishing on, a commit stages the
  change for review in the Console. Tests run against a local HTTP stand-in
  for Play. Keyless auth (`token_format: access_token`, androidpublisher
  scope).
- **Adopters:** cheesy-scribe (upload CHEESE-42; track variable and
  `promote.yml` dispatch caller CHEESE-52).

### Release announcements — `announce-release.yml` + `scripts/announce-release.js`

- TKFW-101 (2026-12-05). Posts a published release (stable or RC) to the
  product's Discord channel as one embed: title `<product> <tag>` linking to
  the release, ` (pre-release)` + amber for RCs, green for stable; the notes
  as the description (`## What's Changed` dropped, headings bold, cut at a
  whole line to 4096 chars with a full-notes link); footer `owner/repo`;
  `timestamp` = `publishedAt`; `allowed_mentions.parse: []`.
- Called as an `announce` job chained after the release job (a release
  published with `GITHUB_TOKEN` starts no `on: release` workflow). Inputs
  `tag` (required), `repository`, `product-name`, `announce-prereleases`,
  `dry-run`. The workflow runs `gh release view` itself, so callers pass only
  the tag. Checks out this repo at `main` for callers and at the dispatched
  commit for manual runs here.
- Secret `DISCORD_RELEASE_WEBHOOK_URL`, one per repo (one channel per
  product), passed explicitly by the caller. `required: false` at the
  workflow level so a dry run needs none; a real post without it fails with a
  readable error. This repo's own copy is the test channel's webhook (private
  test server), used by manual dispatches.
- Posting: `POST <webhook>?wait=true`; 429 waits `retry_after`, 5xx waits 2 s,
  each retried once; errors carry the status and Discord's body, never the
  URL (fetch errors report only their code). Tests in
  `scripts/announce-release.test.js` run against a local HTTP server.
- Onboarding runbook: README, "Release announcements (Discord)". Pilot:
  cheesy-scribe (CHEESE-86). hearth's README links here (its tools table).

### Worker deploys — `deploy-worker.yml`

- TKFW-99 (2026-12-30). Deploys one Cloudflare Worker:
  `wrangler deploy --env <environment>` in `tool-path`, after `npm ci` at the
  repo root (so npm workspaces work; `npx --no-install wrangler`). Inputs
  `tool-path`, `environment` (required), `runs-on`, `node-version-file`,
  `dry-run` (no token needed).
- The job declares `environment: <environment>`, so the GitHub environment's
  secret `CLOUDFLARE_API_TOKEN` and variable `CLOUDFLARE_ACCOUNT_ID` are used
  (environment secrets win over caller-passed ones) and its protection rules
  gate the deploy. The secret is also declared `required: false` on
  `workflow_call` so callers can use `secrets: inherit`.
- Concurrency per repo + tool + environment, `cancel-in-progress: false`.
- Worker secrets (Discord bot tokens) never go through it; they are set with
  `op read ... | wrangler secret put`.
- Onboarding runbook: README, "Worker deploys (Cloudflare)". Adopter: hearth
  (`deploy.yml`: changed tools to dev on merge to main, production by manual
  dispatch until per-tool releases, TKFW-100).

### Community health files & `templates/`

- Inherited org-wide by public repos without their own: `SECURITY.md`,
  `CONTRIBUTING.md`, `.github/PULL_REQUEST_TEMPLATE.md`,
  `.github/ISSUE_TEMPLATE/{bug_report,feature_request}.md` + `config.yml`.
  All stubs (marked `<!-- STUB -->`).
- `templates/` (must be copied per repo — NOT inherited): `dependabot.yml`
  (every entry sets `target-branch` to the active `vX.Y.Z/main`; retargeted
  by a PR straight into `main` when a release branch is cut, the one
  exception to release-PR-only `main` — branching doc "Dependabot"),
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
  `ci-typescript.yml`, `ci-electron.yml` (since deleted), and the README's
  `action-gh-release` example — reviewed each major's release notes between
  minimum-Node24 and latest to confirm no breaking change applies to how
  they're used here.
- anvil's and claude-observability-gui's own `ci.yml`/`release.yml` pin
  these actions independently; both were found already bumped on
  2026-11-28 (TKFW-112), and the doc's per-repo list is marked resolved.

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

- **2026-12-30** — Worker deploys (TKFW-99). New reusable
  `deploy-worker.yml` deploys one Cloudflare Worker through a GitHub
  environment of the same name, so production deploys wait for the
  environment's required reviewer; README gained the onboarding runbook. Its
  own workflow rather than more inputs on `ci-typescript.yml`, per the org
  rule for new pipeline capabilities. First adopter hearth's `discord-mcp`.

- **2026-12-07** — Play track per repo and promotion (TKFW-118, the org half
  of cheesy-scribe CHEESE-52). Tim chose a repo variable for the stable
  track (`PLAY_STABLE_TRACK`) over a fixed alpha, so apps can move between
  internal-only, closed and open testing without workflow edits;
  `release-play-store.yml` now refuses production (upload goes to testing
  tracks only) and the new `promote-play-track.yml` is the only way to
  production, with a staged fraction, typed confirmation and dry run by
  default.

- **2026-12-05** — Release announcer (TKFW-101). New reusable
  `announce-release.yml` + `scripts/announce-release.js` post each published
  release with its notes to the product's Discord channel through a per-repo
  `DISCORD_RELEASE_WEBHOOK_URL` webhook secret; README gained the onboarding
  runbook. Decided with Tim on top of the ticket spec: green/amber embed
  colours, name and avatar set on the webhook (not in the payload), dry run
  needs no secret (so the secret is `required: false`), truncation at a whole
  line, one retry on 5xx as well as 429, and posting tests against a local
  HTTP server. Pilot adopter cheesy-scribe (CHEESE-86).
- **2026-11-28** — Dependabot pointed at release branches (TKFW-114).
  `templates/dependabot.yml` sets `target-branch` on every entry; the
  branching doc gained a "Dependabot" section: the retarget is a PR
  straight into `main` (Dependabot reads config only from the default
  branch), security updates still open on `main` and are retargeted by
  hand, and a finished release branch is deleted only once `target-branch`
  names the next. Release notes list Dependabot updates in their own
  section, one line per dependency, repeats merged (Tim, 2026-11-28);
  `.github/dependabot.yml`-only commits are excluded by default.
- **2026-11-28** — Anvil's 0.2.0 Flutter rewrite written into the org docs,
  and the ruleset standard moved into this repo (TKFW-113). The JSON now
  lives in `docs/rulesets/`, the replication commands fetch it, and
  `scripts/check-ruleset.sh` diffs a repo's live ruleset against it; anvil's
  ruleset is an adopter, no longer the reference. Every org ruleset
  (11 across 7 repos) matched when checked. Anvil's rows now give its real
  checks (`ci / ci`, `core / ci`), its release-branch ruleset and
  `v0.2.0/main`, and the 0.1.6 release PR is recorded as observed. Anvil's
  `main` still has the Electron `ci.yml` (`validate`) until 0.2.0 final
  merges; the ruleset already requires the new names, which works because
  a PR's checks come from its head.
- **2026-11-28** — Linux-first runner rule written down and the Electron
  workflows retired (TKFW-112, from COG's org-standards check against
  `31c3284`). New "Runner OS" and "Electron" sections in
  `docs/ci-standards.md`; `build-windows` got its reason comment. Deleted
  `ci-electron.yml`, `release-electron.yml`, `rc-tag.js` and `release-tag.js`
  after an org code search found no callers. Removed the anvil and COG
  Electron adoption runbooks and the `quick`/`full` envelope split, and
  scrubbed the references from the README, `templates/CLAUDE.md`, the
  branching, ruleset and node20 docs, the `bump-version` headers and
  `release-flutter.yml`'s header. Corrected stale COG statements: its
  `'v*/main'` PR trigger and Node 24 action pins were already in place
  (anvil's pins too). Dated entries below still name the deleted files;
  they are history.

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
