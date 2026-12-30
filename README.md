# TK ForgeWorks

One mans dream to make it out, and build the things he wants.  No deadlines, no customers, no pressure.  A place to make and tinker, to create and learn.  Mechanical, electrical, software, whatever it may be - This is the place to find it and to build it.

## Shared Standards

### Branching model

See [`docs/branching-and-release.md`](docs/branching-and-release.md). Every repo, with or without a release pipeline: `main` is the released state; work accumulates on a `vX.Y.Z/main` release branch named for the version it will ship; topic branches are `vX.Y.Z/<KEY>-N-topic` and PR into the release branch; the release branch reaches `main` via a release PR. RCs are cut from the release branch, the stable release on merge. The doc covers how X.Y.Z is chosen, what the manifest version means per toolchain, and why release branches get only force-push/deletion protection (a required check would reject the scripts' direct bump pushes).

Adopters: `lazy-sleeper-app` (`v0.1.0/main`, first on the full flow), `cheesy-scribe` (`v0.4.0/main`; first stable release through the flow, `v0.1.0`, 2026-10-12), `anvil` (`v0.2.0/main`; `v0.2.0-rc.1` and `-rc.2` cut from it, 2026-11-04), `claude-observability-gui` (`v2.0.1/main`; `v2.0.0` shipped through the flow, 2026-11-28).

### Release notes generation

`scripts/generate-release-notes.js` + the `release-notes.yml` reusable workflow build release bodies from commit subjects since the previous tag: version-bump and merge commits filtered, subjects split into Changes vs Bug Fixes (bug-fix subjects start with `Fix` or `<KEY>-N: Fix ...`), Jira ticket keys auto-linked. Stable releases diff against the previous *stable* tag so final notes span all release candidates; a first stable release has none and covers the whole history. Works whether the release tag already exists (tag-triggered) or is created after notes generation (push-triggered — pass `release-version`).

Commits changing only `.claude/**`, `**/CLAUDE.md` (including root `CLAUDE.md`), or `AGENTS.md` are skipped; mixed commits and commits with no changed files are kept. Add newline-separated globs with `exclude-paths`; set `exclude-default-paths: false` to replace the defaults. Identical trimmed subjects appear once, keeping the first in git-log order.

Consume from any repo''s release workflow:

```yaml
jobs:
  release-notes:
    uses: tkforgeworks/.github/.github/workflows/release-notes.yml@main
    with:
      ticket-prefix: CGUI   # your Jira project key

  build:
    needs: release-notes
    # ...
      - uses: softprops/action-gh-release@v3
        with:
          body: ${{ needs.release-notes.outputs.body }}
```

Set a `JIRA_BASE_URL` repo (or org) variable, e.g. `https://tkforgeworks.atlassian.net/browse`. Commit-subject discipline is the contract: subjects become changelog lines, and `Fix ...` prefixes drive the Bug Fixes section. Dependabot commits go in a separate Dependencies section, one line per dependency: grouped updates are split into their packages, and a dependency bumped more than once in a release collapses to one line from its first version to its last.

Adopters: every `release-flutter.yml` caller (`lazy-sleeper-app`, `cheesy-scribe`, `anvil`), which gets it through that workflow (it passes `release-version` itself), and `claude-observability-gui`, whose own `release.yml` calls it and passes `release-version`.

### Branch protection (repository ruleset)

See [`docs/branch-protection-ruleset.md`](docs/branch-protection-ruleset.md) for the standard: a repository ruleset (not classic branch protection) that blocks force-pushes and deletion of the default branch, requires PRs with a passing named CI check, and disallows all bypass — including admins. A second, lighter ruleset covers release branches (`v*/main`): no force-push or deletion, nothing else. The source of truth is the JSON in [`docs/rulesets/`](docs/rulesets/); `scripts/check-ruleset.sh <repo> <id> [release-branches]` diffs a repo's live ruleset against it. Includes the replication `gh api` commands for both, per-repo adaptation notes (CI job name, multiple required checks), an update flow for existing rulesets (`PUT`, not `PATCH` — the latter 404s), and verification steps. Also covers the companion repo setting that deletes a topic branch when its PR merges (a repository setting, since rulesets cannot do it) and the runbook for deleting a finished release branch.

Adopters (all matched `docs/rulesets/` on 2026-11-28): `anvil` (ruleset 16447467, required checks `ci / ci` and `core / ci`; release-branch ruleset 22348077), `claude-observability-gui` (ruleset 20203739, required check `typecheck-and-test`), `lazy-sleeper-app` (ruleset 21023856, required check `ci / ci`), `cheesy-scribe` (ruleset 20916528, required check `ci / ci`; release-branch ruleset 22367582), `forge-core` and `forge-ui` (`ci / ci`, both rulesets), `.github` (this repo: ruleset 28302645, required check `ci`; no release-branch ruleset, since it is unversioned).

### Runner OS

See [`docs/ci-standards.md` → Runner OS](docs/ci-standards.md#runner-os). Every job runs on `ubuntu-*` by default. `windows-*` or `macos-*` is only for a job that builds or tests something specific to that OS, and that job carries a one-line comment saying why (`release-flutter.yml`'s `build-windows` is the worked example). Windows minutes bill at 2× Linux, macOS more.

### Electron

The org is moving off Electron, so it no longer hosts Electron CI or release workflows (`ci-electron.yml`, `release-electron.yml` and `scripts/release/{rc-tag,release-tag}.js` were removed in TKFW-112; nothing called them). An Electron app that stays keeps hand-rolled, per-repo CI on Linux runners. See [`docs/ci-standards.md` → Electron](docs/ci-standards.md#electron), and [COG's Flutter plan and accepted advisories](docs/cog-flutter-plan.md) for its Electron/react-router decision and the Electron gap in `npm audit --omit=dev`.

### CI / validation (TypeScript)

See [`docs/ci-standards.md`](docs/ci-standards.md) for the standard: `ci-typescript.yml`, generic lint/typecheck/test/audit/build for any TS/Node repo. Requires a fixed `lint`/`typecheck`/`test`/`build` npm script contract in the caller. `lint` is intentionally non-blocking for now; see the doc for why and the per-repo adoption checklist.

Not yet adopted by any repo. `TKForgeWorks_website` (plain TS, a 1:1 fit) is the intended first adopter.

### CI / validation (Python)

`ci-python.yml` — uv + ruff + pytest for any Python repo with a committed `uv.lock`. Optional `postgres-image` input starts a Postgres container and exports `DATABASE_URL`; optional `post-test-command` runs extra validation after tests (e.g. an alembic upgrade/downgrade round-trip). Lint is **blocking** here (unlike the TS workflow) because the first adopter already gates on ruff. Intended first adopter: `lazy-sleeper`.

```yaml
jobs:
  ci:
    uses: tkforgeworks/.github/.github/workflows/ci-python.yml@main
    with:
      postgres-image: postgres:16-alpine
      postgres-user: lazysleeper
      postgres-password: lazysleeper
      postgres-db: lazysleeper
      post-test-command: |
        uv run alembic upgrade head
        uv run alembic downgrade base
        uv run alembic upgrade head
```

### CI / validation (Flutter)

`ci-flutter.yml` — `flutter pub get` → `dart format` → `flutter analyze` → `flutter test`. Pin `flutter-version` in the caller. `dart format` does not honour `analysis_options.yaml` excludes, so every `.dart` file in the repo (including any under `docs/`) must be formatted. Also used as the release gate by `release-flutter.yml` (nested reusable), so a repo's `ci.yml` and `release.yml` should pass the same `flutter-version`.

Adopters: `lazy-sleeper-app` (first adopter, LS-39 PR #1, 2026-08-28 — passed unchanged, ~1m25s–2m05s on `ubuntu-latest` with `flutter-version: '3.47.2'`), `cheesy-scribe` (CHEESE-16, 2026-09-06), `anvil` (0.2.0 Flutter rewrite: two caller jobs, `ci` at the repo root and `core` with `working-directory: packages/anvil_core` for its pub workspace member; checks `ci / ci` and `core / ci`).

### Release pipeline

Tagless RC → stable model: version bumps are ordinary commits made by a vendored script, the release workflow self-gates on whether `v{version}` already exists and on branch/version legality (RCs only from `vX.Y.Z/main` release branches, stable only from the default branch), and the tag is created server-side when the release is published — so it works under a no-bypass ruleset. The workflow consumes `release-notes.yml` internally. Never hand-edit the version or push tags.

#### Flutter — `release-flutter.yml` + `scripts/release/bump-version.{ps1,sh}`

`release-flutter.yml`: `check-release` (reads `pubspec.yaml` `version:`, strips `+BUILD`) → `release-notes` + `gate` (`uses: ci-flutter.yml` — the PR check *is* the release gate) → `build-windows` (Inno Setup installer + zip, `windows-latest`, the one Windows job; see Runner OS), `build-linux` (AppImage, deb and rpm, `ubuntu-22.04`; off by default) and `build-android` (keystore-signed APK, plus the Play Store AAB when the caller builds one, `ubuntu-latest`) → `publish` (draft → upload → publish; a platform switched off via input is skipped without blocking publish, a failed one still blocks). Inputs: `ticket-prefix`, `flutter-version` (both required — pin the SDK), `default-branch`, `flutter-channel`, `java-version`, `build-windows` / `build-linux` / `build-android`. Secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and the optional `DART_DEFINES_JSON` (a `--dart-define-from-file` JSON object of public build-time configuration such as a Supabase URL and key; written to `config/release.json` and named by `DART_DEFINES_FILE` for `build-android.sh` to pass to `flutter build`) via `secrets: inherit`. Script contract in the caller: `scripts/release/build-windows.ps1` → `release/*.exe` (+ `*.zip`), `scripts/release/build-linux.sh` → any of `release/*.AppImage`, `*.deb`, `*.rpm` (the workflow installs only Flutter's Linux toolchain packages, so the script fetches its own packaging tools), `scripts/release/build-android.sh` → `release/*.apk` (+ optional `release/*.aab` for Google Play, published as a release asset alongside the APK), `release/` gitignored. Outputs `released` (`'true'` when the run published a release) and `version`, for follow-on jobs such as the Play upload below. See the workflow header for the caller wrapper.

`release-play-store.yml` — separate on purpose: `release-flutter.yml` publishes the GitHub release, this one only distributes it, so a Play failure is its own job and never blocks the release (re-run it alone to retry). Takes a `tag`, downloads that release's `.aab` (never a `-debugsigned` one) and turns its note bullets into Play's "What's new" (links stripped, ≤ 500 chars), then uploads to `track` (default `internal`) with `release-status` `completed` (rolls out to testers) or `draft`. `track` must be `internal`, `alpha` or `beta`: the first step fails the run on anything else, production included, before anything is downloaded or authenticated, so production is reached only through `promote-play-track.yml` below. Auth is keyless Workload Identity Federation (`workload-identity-provider`, `service-account` — store them as repo variables); the calling job must grant `id-token: write`. Call it as a second job gated on `needs.release.outputs.released == 'true'`; the header has the wrapper and the Google Cloud prerequisites.

**Which track a release lands on** is the caller's choice, by convention: release candidates always go to `internal`; stable releases go to the track in the repo variable `PLAY_STABLE_TRACK` (`internal`, `alpha` or `beta`; unset means `internal`), so an app moves from internal-only to closed (`alpha`) or open (`beta`) testing by changing a variable, not a workflow. `version` carries the `-rc.N` suffix for RCs and none for stable, so the caller's `play-store` job passes:

```yaml
track: ${{ contains(needs.release.outputs.version, '-') && 'internal' || vars.PLAY_STABLE_TRACK || 'internal' }}
```

Set the variable with `gh variable set PLAY_STABLE_TRACK -R tkforgeworks/<repo> --body alpha`. A value outside the three fails the upload job with the guard's error; the GitHub release is already published, so fix the variable and re-run just `play-store`.

`promote-play-track.yml` + `scripts/promote-play-track.js` move a build that is already on Play to another track with the same versionCodes and release notes; nothing is built or uploaded. It is the only way the org pipeline reaches production. Inputs: `package-name`, `from-track` and `to-track` (each `internal`, `alpha`, `beta` or `production`, and different), `version-code` (default: the from-track's one live release, the single `completed` or `inProgress` one; none or several fails with the list), `user-fraction` (`0 < f ≤ 1`; below 1 is a staged rollout), `release-status` (default `completed`, or `inProgress` with a fraction below 1), `confirm`, `dry-run` (default `true`), and the same two Workload Identity inputs as the upload. To production, `user-fraction` is required (type `1` for a full rollout; there is no silent 100 %) and `confirm` must be the package name; below production `confirm` is ignored. Input rules are checked before the job authenticates. It uses the Android Publisher edits API: insert an edit, read the from-track, write the to-track with that one release, then validate and delete the edit (dry run, which prints what would change) or commit it; any failure deletes the edit and fails with Play's message. With managed publishing on, a commit waits for review in the Play Console rather than going live. The run's step summary lists the package, tracks, versionCodes, release name, status, fraction and whether it was committed. Call it from a `workflow_dispatch` workflow in the app's repo with `contents: read` and `id-token: write` (the header has the wrapper); run it with `dry-run` first. Tests in `scripts/promote-play-track.test.js` run against a local stand-in for the Play API.

`bump-version.ps1` / `bump-version.sh` (identical behaviour; vendor both into the caller's `scripts/release/`) make the version-bump commits. **The base version comes from the release-branch name** (`vX.Y.Z/main`), because `pubspec.yaml` carries the *upcoming* version from the moment the branch is cut. So there is no `patch|minor|major` — the CLI is `rc` | `final` (optional `X.Y.Z` override). `rc` → `X.Y.Z-rc.N+BUILD`, commits `Release candidate X.Y.Z-rc.N`, pushes; `final` → `X.Y.Z+BUILD`, commits `X.Y.Z`, pushes, opens the release PR. `+BUILD` (Android `versionCode`) increments on every bump. Refuses to run on the default branch; `final` refuses if `vX.Y.Z` already exists. Flutter repos do not need Node.

Adopters: `lazy-sleeper-app` (source, LS-73 PR #14; validated end to end by `v0.1.0-rc.1`, run `33223651283` — Windows installer + zip + signed APK, ~9 min for the full run), `anvil` (Windows and Linux, `build-android: false`, `build-linux: true`; ANVL-167/168), `cheesy-scribe` (Android only, `build-windows: false`; first adopter of `release-play-store.yml`, CHEESE-42; first stable release `v0.1.0`, run `38333242641` — signed APK + AAB and the Play internal upload, ~9 min).

### Release announcements (Discord)

`announce-release.yml` + `scripts/announce-release.js` post each published GitHub release, stable or RC, to the product's own Discord channel as an embed: the title `<product> <tag>` links to the release (RCs get ` (pre-release)` and an amber colour, stable is green), the description is the release notes (the `## What's Changed` line dropped, headings made bold, cut at a whole line to Discord's 4096-character limit with a link to the full notes), and the footer names the repo. Mentions are disabled, so commit text never pings anyone. A 429 waits Discord's `retry_after` and a 5xx waits briefly, each retried once; any other failure fails the job with the status and Discord's error, never the webhook URL. Inputs: `tag` (required), `repository` (defaults to the caller), `product-name` (defaults to the repo name), `announce-prereleases` (default `true`; `false` skips RCs with a notice), `dry-run` (prints the payload, posts nothing, needs no secret).

It runs as a job chained after the release job, because a release published with `GITHUB_TOKEN` starts no `on: release` workflow. A failed announcement turns the release run red but leaves the release published: re-run just the `announce` job, or dispatch the workflow by hand.

**Onboarding a product** (one channel and one webhook per product):

1. **Channel and webhook.** In the TK ForgeWorks Discord server, create the product's channel. Server Settings → Integrations → Webhooks → New Webhook (needs the Manage Webhooks permission): pick the channel, set the name and avatar the posts should show (the payload doesn't override them), then Copy Webhook URL.
2. **1Password.** Save the URL as a concealed field (e.g. field `url`) on an item named for the product and channel. Anyone with the URL can post to the channel, so it lives only in 1Password and the repo secret.
3. **Repo secret.** Set it without the URL touching the screen or shell history (`gh secret set` reads stdin; replacing a secret is the same command, no delete first):

   ```bash
   op read "op://<Vault>/<item>/url" | gh secret set DISCORD_RELEASE_WEBHOOK_URL -R tkforgeworks/<repo>
   gh secret list -R tkforgeworks/<repo>   # names and update times only
   ```

   Use the vault's name exactly as `op vault list` prints it. The trailing newline `op read` adds is trimmed by the script.
4. **Release workflow.** Add an `announce` job after the job that publishes, modelled on `play-store` (the caller snippet is in the workflow header). Pass the secret explicitly, not with `secrets: inherit`:

   ```yaml
   announce:
     needs: release
     if: needs.release.outputs.released == 'true'
     permissions:
       contents: read
     uses: tkforgeworks/.github/.github/workflows/announce-release.yml@main
     with:
       tag: v${{ needs.release.outputs.version }}
       product-name: Cheesy Scribe
     secrets:
       DISCORD_RELEASE_WEBHOOK_URL: ${{ secrets.DISCORD_RELEASE_WEBHOOK_URL }}
   ```

   Set the secret before this merges: otherwise the next release still publishes, but its announce job fails.
5. **Check it.** In this repo, Actions → Announce Release → Run workflow with `repository: tkforgeworks/<repo>`, an existing tag and `dry-run: true` shows the payload. The same run without `dry-run` posts that release to the test channel, since a manual run here uses this repo's own `DISCORD_RELEASE_WEBHOOK_URL` (the test channel's webhook, in a private test server). The product's channel sees its first post on the next release.

Adopters: none yet. `cheesy-scribe` is the pilot (CHEESE-86).

### Worker deploys (Cloudflare)

`deploy-worker.yml` deploys one Cloudflare Worker with `wrangler deploy --env <environment>`. The job runs in the GitHub environment of the same name, so that environment's secrets and protection rules apply: give `production` a required reviewer and every production deploy waits for approval. Inputs: `tool-path` (required, the folder holding `wrangler.jsonc`, `.json` or `.toml`), `environment` (required, both the GitHub environment and the wrangler `env` name), `runs-on`, `node-version-file` (default `.nvmrc`), `dry-run` (bundles and validates only, needs no token). Deploys of the same Worker and environment queue rather than cancel each other.

**Onboarding a repo:**

1. **wrangler.** Add `wrangler` as a devDependency (at the root in an npm workspace; the workflow runs `npm ci` at the root and `npx --no-install wrangler` in `tool-path`). Give the Worker's config an `env` block per environment, e.g. `dev` and `production`.
2. **Cloudflare token.** Create a custom API token scoped to the account (Workers Scripts: Edit, Workers KV Storage: Edit, Account Settings: Read) and to the zones it serves (Workers Routes: Edit, Zone: Read), and save it in 1Password.
3. **GitHub environments.** Create one per environment. On each, set the secret `CLOUDFLARE_API_TOKEN` and the variable `CLOUDFLARE_ACCOUNT_ID`, without the token touching the screen:

   ```bash
   op read "op://<Vault>/<item>/credential" | gh secret set CLOUDFLARE_API_TOKEN --env dev -R tkforgeworks/<repo>
   gh variable set CLOUDFLARE_ACCOUNT_ID --env dev --body <account-id> -R tkforgeworks/<repo>
   ```

4. **Caller.** Call the workflow from a deploy workflow with `secrets: inherit`. Environment secrets take precedence over anything passed, so the token never needs to be a repo secret:

   ```yaml
   deploy:
     uses: tkforgeworks/.github/.github/workflows/deploy-worker.yml@main
     with:
       tool-path: tools/discord-mcp
       environment: dev
     secrets: inherit
   ```

5. **Worker secrets** (bot tokens and the like) are set by hand with `op read ... | npx wrangler secret put <NAME> --env <environment>`. This workflow never handles them.

Adopters: `hearth` (TKFW-99), whose `deploy.yml` deploys changed tools to `dev` on a merge to `main` and production by manual dispatch.

### Community health files & templates

Files at this repo's root / `.github/` are **inherited by every public org repo that lacks its own**: `SECURITY.md`, `CONTRIBUTING.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/ISSUE_TEMPLATE/`. All are deliberately short stubs — refine as needed.

Files GitHub does **not** inherit live under [`templates/`](templates/) and must be copied into each repo: `dependabot.yml` (grouped weekly, delete unused ecosystems; every entry's `target-branch` must name the repo's active `vX.Y.Z/main` and changes, by a PR straight into `main`, each time a release branch is cut — see [`docs/branching-and-release.md`](docs/branching-and-release.md#dependabot)), `CODEOWNERS`, `.gitattributes` (LF/CRLF policy for Windows + WSL, promoted from homelab), `.editorconfig`, `claude-settings.json` (the "CLAUDE.md CHECK REQUIRED" pre-commit hook used in anvil/cheesy-scribe/lazy-sleeper-app), `CLAUDE.md` (skeleton with the org-standard process sections; convention is `<repo>/.claude/CLAUDE.md`), and `NOTICE` (see Licensing below).

### Licensing

See [`docs/licensing.md`](docs/licensing.md). **Apache-2.0 for code, all rights reserved for image assets** (logos, icons, illustrations, screenshots — every `.svg`/`.png`/etc.). GitHub does *not* inherit `LICENSE` from this repo, so each repo carries its own copy: the root [`LICENSE`](LICENSE) here byte-for-byte (verbatim Apache text, or GitHub's license detection breaks) plus [`templates/NOTICE`](templates/NOTICE) with the repo name and year filled in — the asset carve-out lives in `NOTICE`, which Apache-2.0 §4(d) requires redistributors to preserve. `scripts/add-license.sh <repo>[:<base-branch>] ...` opens the PR per repo via `gh api`. `AetherGears_r1` is explicitly out of scope until it goes public.

Adopters: `.github` (this repo). Rollout PRs to the other public repos pending.

### Parked: brand repo & Claude plugin marketplace

See [`docs/future-brand-and-plugins.md`](docs/future-brand-and-plugins.md) — findings and a proposal for splitting the design system into `tkforgeworks/brand` and distributing shared Claude skills/agents/hooks via a plugin marketplace. Not started.

### Node 20 Actions runtime deprecation

See [`docs/node20-action-deprecation.md`](docs/node20-action-deprecation.md) — GitHub is removing the Node 20 Actions runtime; `actions/checkout`/`actions/setup-node` need v5+ and `softprops/action-gh-release` needs v3 to stay on Node 24. Fixed here in `release-notes.yml` and `ci-typescript.yml` (bumped to the latest stable majors). anvil's and claude-observability-gui's own workflows have since been bumped too (checked 2026-11-28); see the doc.

## License

Apache-2.0 — see [`LICENSE`](LICENSE). Image assets (logos, icons,
illustrations, screenshots — including everything under `profile/assets/`)
are **not** covered and are all rights reserved; see [`NOTICE`](NOTICE).
