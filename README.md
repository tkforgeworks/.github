# TK ForgeWorks

One mans dream to make it out, and build the things he wants.  No deadlines, no customers, no pressure.  A place to make and tinker, to create and learn.  Mechanical, electrical, software, whatever it may be - This is the place to find it and to build it.

## Shared Standards

### Branching model

See [`docs/branching-and-release.md`](docs/branching-and-release.md). Every repo, with or without a release pipeline: `main` is the released state; work accumulates on a `vX.Y.Z/main` release branch named for the version it will ship; topic branches are `vX.Y.Z/<KEY>-N-topic` and PR into the release branch; the release branch reaches `main` via a release PR. RCs are cut from the release branch, the stable release on merge. The doc covers how X.Y.Z is chosen, what the manifest version means per toolchain, and why release branches get only force-push/deletion protection (a required check would reject the scripts' direct bump pushes).

Adopters: `lazy-sleeper-app` (`v0.1.0/main`, first on the full flow), `cheesy-scribe` (`v0.2.0/main`; first stable release through the flow, `v0.1.0`, 2026-10-12).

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

Set a `JIRA_BASE_URL` repo (or org) variable, e.g. `https://tkforgeworks.atlassian.net/browse`. Commit-subject discipline is the contract: subjects become changelog lines, and `Fix ...` prefixes drive the Bug Fixes section.

Adopters: `claude-observability-gui` (tag-push releases), pattern originated in `anvil` (push-to-main releases — pass `release-version` explicitly there).

### Branch protection (repository ruleset)

See [`docs/branch-protection-ruleset.md`](docs/branch-protection-ruleset.md) for the standard: a repository ruleset (not classic branch protection) that blocks force-pushes and deletion of the default branch, requires PRs with a passing named CI check, and disallows all bypass — including admins. A second, lighter ruleset covers release branches (`v*/main`): no force-push or deletion, nothing else. Includes the replication `gh api` commands for both, per-repo adaptation notes (CI job name, multiple required checks), an update flow for existing rulesets (`PUT`, not `PATCH` — the latter 404s), and verification steps. Also covers the companion repo setting that deletes a topic branch when its PR merges (a repository setting, since rulesets cannot do it) and the runbook for deleting a finished release branch.

Adopters: `anvil` (source of truth), `claude-observability-gui` (first mirror), `lazy-sleeper-app` (ruleset 21023856, required check `ci / ci`), `cheesy-scribe` (ruleset 20916528, required check `ci / ci`; release-branch ruleset 22367582).

### Runner OS

See [`docs/ci-standards.md` → Runner OS](docs/ci-standards.md#runner-os). Every job runs on `ubuntu-*` by default. `windows-*` or `macos-*` is only for a job that builds or tests something specific to that OS, and that job carries a one-line comment saying why (`release-flutter.yml`'s `build-windows` is the worked example). Windows minutes bill at 2× Linux, macOS more.

### CI / validation (TypeScript & Electron)

See [COG's Flutter plan and accepted advisories](docs/cog-flutter-plan.md) for its Electron/react-router decision and the Electron gap in `npm audit --omit=dev`.

See [`docs/ci-standards.md`](docs/ci-standards.md) for the standard: two composable reusable workflows, `ci-typescript.yml` (generic lint/typecheck/test/audit/build for any TS/Node repo) and `ci-electron.yml` (layers electronegativity, native-module rebuild check, and an `electron-builder --dir` packaging dry-run on top). Requires a fixed `lint`/`typecheck`/`test`/`build` npm script contract in the caller. `lint` and the Electron-specific checks are intentionally non-blocking for now — see the doc for why and the per-repo adoption checklist.

Not yet adopted by any repo — `anvil`, `claude-observability-gui`, and `TKForgeWorks_website` (plain TS, a 1:1 fit for `ci-typescript.yml`) are the intended first adopters (see the doc's adoption checklist for what each needs first).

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

Adopters: `lazy-sleeper-app` (first adopter, LS-39 PR #1, 2026-08-28 — passed unchanged, ~1m25s–2m05s on `ubuntu-latest` with `flutter-version: '3.47.2'`), `cheesy-scribe` (CHEESE-16, 2026-09-06).

### Release pipeline

Tagless RC → stable model shared by every toolchain: version bumps are ordinary commits made by a vendored script, the release workflow self-gates on whether `v{version}` already exists and on branch/version legality (RCs only from `vX.Y.Z/main` release branches, stable only from the default branch), and the tag is created server-side when the release is published — so it works under a no-bypass ruleset. Both workflows consume `release-notes.yml` internally. Never hand-edit the version or push tags.

#### Electron — `release-electron.yml` + `scripts/release/{rc-tag,release-tag}.js`

See [COG's Flutter plan and accepted advisories](docs/cog-flutter-plan.md) for the planned move of its app builds to Flutter and what remains undecided.

`release-electron.yml` — extracted from `claude-observability-gui` (CGUI-65, originally anvil): `check-release` → `release-notes` + `gate` (typecheck/test) → `build` matrix over `runs-on-json` → `publish` (draft, then published). Script contract: `typecheck`/`test`/`build`/`dist` (+ optional `rebuild`). `rc-tag.js <patch|minor|major>` bumps to `X.Y.Z-rc.N` on the release branch; `release-tag.js final` bumps to `X.Y.Z` and opens the release PR (run from the default branch it creates `vX.Y.Z/main` first). Vendor the two scripts into the caller's `scripts/release/` and wire the `rc:*` / `release:*` npm scripts. See the workflow header for the caller wrapper.

Not yet adopted — `claude-observability-gui` is the intended first adopter (its `release.yml` is the source). Note CGUI-79 (Linux targets) is served by `runs-on-json: '["windows-latest","ubuntu-latest"]'`.

#### Flutter — `release-flutter.yml` + `scripts/release/bump-version.{ps1,sh}`

`release-flutter.yml` — job for job the Electron twin: `check-release` (reads `pubspec.yaml` `version:`, strips `+BUILD`) → `release-notes` + `gate` (`uses: ci-flutter.yml` — the PR check *is* the release gate) → `build-windows` (Inno Setup installer + zip, `windows-latest`), `build-linux` (AppImage, deb and rpm, `ubuntu-22.04`; off by default) and `build-android` (keystore-signed APK, plus the Play Store AAB when the caller builds one, `ubuntu-latest`) → `publish` (draft → upload → publish; a platform switched off via input is skipped without blocking publish, a failed one still blocks). Inputs: `ticket-prefix`, `flutter-version` (both required — pin the SDK), `default-branch`, `flutter-channel`, `java-version`, `build-windows` / `build-linux` / `build-android`. Secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and the optional `DART_DEFINES_JSON` (a `--dart-define-from-file` JSON object of public build-time configuration such as a Supabase URL and key; written to `config/release.json` and named by `DART_DEFINES_FILE` for `build-android.sh` to pass to `flutter build`) via `secrets: inherit`. Script contract in the caller: `scripts/release/build-windows.ps1` → `release/*.exe` (+ `*.zip`), `scripts/release/build-linux.sh` → any of `release/*.AppImage`, `*.deb`, `*.rpm` (the workflow installs only Flutter's Linux toolchain packages, so the script fetches its own packaging tools), `scripts/release/build-android.sh` → `release/*.apk` (+ optional `release/*.aab` for Google Play, published as a release asset alongside the APK), `release/` gitignored. Outputs `released` (`'true'` when the run published a release) and `version`, for follow-on jobs such as the Play upload below. See the workflow header for the caller wrapper.

`release-play-store.yml` — separate on purpose: `release-flutter.yml` publishes the GitHub release, this one only distributes it, so a Play failure is its own job and never blocks the release (re-run it alone to retry). Takes a `tag`, downloads that release's `.aab` (never a `-debugsigned` one) and turns its note bullets into Play's "What's new" (links stripped, ≤ 500 chars), then uploads to `track` (default `internal`) with `release-status` `completed` (rolls out to testers) or `draft`. Auth is keyless Workload Identity Federation (`workload-identity-provider`, `service-account` — store them as repo variables); the calling job must grant `id-token: write`. Call it as a second job gated on `needs.release.outputs.released == 'true'`; the header has the wrapper and the Google Cloud prerequisites.

`bump-version.ps1` / `bump-version.sh` (identical behaviour; vendor both into the caller's `scripts/release/`) are the pubspec adapter for `rc-tag.js` / `release-tag.js`, with one deliberate difference: **the base version comes from the release-branch name** (`vX.Y.Z/main`), because `pubspec.yaml` carries the *upcoming* version from the moment the branch is cut, whereas `package.json` holds the *last shipped* one. So there is no `patch|minor|major` — the CLI is `rc` | `final` (optional `X.Y.Z` override). `rc` → `X.Y.Z-rc.N+BUILD`, commits `Release candidate X.Y.Z-rc.N`, pushes; `final` → `X.Y.Z+BUILD`, commits `X.Y.Z`, pushes, opens the release PR. `+BUILD` (Android `versionCode`) increments on every bump. Refuses to run on the default branch; `final` refuses if `vX.Y.Z` already exists. Flutter repos do not need Node.

Adopters: `lazy-sleeper-app` (source, LS-73 PR #14; validated end to end by `v0.1.0-rc.1`, run `33223651283` — Windows installer + zip + signed APK, ~9 min for the full run), `anvil` (Windows and Linux, `build-android: false`, `build-linux: true`; ANVL-167/168), `cheesy-scribe` (Android only, `build-windows: false`; first adopter of `release-play-store.yml`, CHEESE-42; first stable release `v0.1.0`, run `38333242641` — signed APK + AAB and the Play internal upload, ~9 min).

### Community health files & templates

Files at this repo's root / `.github/` are **inherited by every public org repo that lacks its own**: `SECURITY.md`, `CONTRIBUTING.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/ISSUE_TEMPLATE/`. All are deliberately short stubs — refine as needed.

Files GitHub does **not** inherit live under [`templates/`](templates/) and must be copied into each repo: `dependabot.yml` (grouped weekly, delete unused ecosystems), `CODEOWNERS`, `.gitattributes` (LF/CRLF policy for Windows + WSL, promoted from homelab), `.editorconfig`, `claude-settings.json` (the "CLAUDE.md CHECK REQUIRED" pre-commit hook used in anvil/cheesy-scribe/lazy-sleeper-app), `CLAUDE.md` (skeleton with the org-standard process sections; convention is `<repo>/.claude/CLAUDE.md`), and `NOTICE` (see Licensing below).

### Licensing

See [`docs/licensing.md`](docs/licensing.md). **Apache-2.0 for code, all rights reserved for image assets** (logos, icons, illustrations, screenshots — every `.svg`/`.png`/etc.). GitHub does *not* inherit `LICENSE` from this repo, so each repo carries its own copy: the root [`LICENSE`](LICENSE) here byte-for-byte (verbatim Apache text, or GitHub's license detection breaks) plus [`templates/NOTICE`](templates/NOTICE) with the repo name and year filled in — the asset carve-out lives in `NOTICE`, which Apache-2.0 §4(d) requires redistributors to preserve. `scripts/add-license.sh <repo>[:<base-branch>] ...` opens the PR per repo via `gh api`. `AetherGears_r1` is explicitly out of scope until it goes public.

Adopters: `.github` (this repo). Rollout PRs to the other public repos pending.

### Parked: brand repo & Claude plugin marketplace

See [`docs/future-brand-and-plugins.md`](docs/future-brand-and-plugins.md) — findings and a proposal for splitting the design system into `tkforgeworks/brand` and distributing shared Claude skills/agents/hooks via a plugin marketplace. Not started.

### Node 20 Actions runtime deprecation

See [`docs/node20-action-deprecation.md`](docs/node20-action-deprecation.md) — GitHub is removing the Node 20 Actions runtime; `actions/checkout`/`actions/setup-node` need v5+ and `softprops/action-gh-release` needs v3 to stay on Node 24. Fixed here in `release-notes.yml`, `ci-typescript.yml`, and `ci-electron.yml` (bumped to the latest stable majors). anvil's and claude-observability-gui's own `ci.yml`/`release.yml` pin these actions independently and still need the same bump directly in each repo — see the doc for the exact per-repo version list.

## License

Apache-2.0 — see [`LICENSE`](LICENSE). Image assets (logos, icons,
illustrations, screenshots — including everything under `profile/assets/`)
are **not** covered and are all rights reserved; see [`NOTICE`](NOTICE).
