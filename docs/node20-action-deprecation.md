# GitHub Actions Node 20 Deprecation — Audit & Fix

Source ticket: [CGUI-55](https://tkforgeworks.atlassian.net/browse/CGUI-55) —
GitHub is removing the Node 20 Actions runtime
([deprecation announcement](https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/)).
Any action still pinned to a Node-20-runtime major version hard-fails once
that shim is removed — not a self-imposed deadline, a real external one.

## Version audit (confirmed via each action's own `action.yml`, not assumed)

| Action | Node-20 majors | First Node-24 major | Adopted here |
|---|---|---|---|
| `actions/checkout` | v4 and earlier | v5 | **v7** (latest stable) |
| `actions/setup-node` | v4 and earlier | v5 | **v7** (latest stable) |
| `softprops/action-gh-release` | v2.x | v3 | **v3** (latest stable) |
| `actions/upload-artifact` | v4 (floating tag currently still node20) | v7 | **v7** (`release-flutter.yml`) |
| `actions/download-artifact` | v4 and earlier | v8 | **v8** (`release-flutter.yml`) |

Went to latest stable major rather than the bare-minimum Node-24 major for
`checkout`/`setup-node`/`action-gh-release` — reviewed each major's release
notes between the minimum and latest (v5→v6→v7 for checkout/setup-node,
v2→v3 for action-gh-release) and none contain a breaking change relevant to
how these are actually used here (plain checkout, `fetch-depth: 0`,
cross-repo checkout via `repository:`, `cache: npm`). Landing on latest now
means this doesn't need revisiting again soon.

## What's fixed in this repo

- `.github/workflows/release-notes.yml` — both `actions/checkout` calls and
  `actions/setup-node` bumped v4→v7
- `.github/workflows/ci-typescript.yml` — `actions/checkout` and
  `actions/setup-node` bumped v4→v7
- `.github/workflows/ci-electron.yml` — same, in the `electron-checks` job
  (since removed with the other Electron workflows, TKFW-112)
- `README.md`'s release-notes consumption example — `softprops/action-gh-release`
  bumped v2→v3, so repos copying this snippet don't inherit the problem

Fixing the reusable workflow here is why CGUI-55 scoped it this way: this
one change is inherited by anvil (via `release-notes.yml`) without a
per-repo edit there. Neither anvil's nor claude-observability-gui's own
`ci.yml`/`release.yml` `uses:` this repo for their CI or artifact/release
steps directly, though — those actions are pinned independently in each
repo's own workflow files, so this fix does **not** reach them. That's
recorded below.

## Other repos: resolved

CGUI-55's audit also listed bumps needed in anvil's and
claude-observability-gui's own `ci.yml`/`release.yml`, which pin these
actions independently. Both are done. Checked 2026-11-28 against each repo's
`main`:

- **anvil**: `ci.yml` at `checkout@v7` and `setup-node@v7`; `release.yml` at
  `checkout@v7`, `setup-node@v7`, `upload-artifact@v7`, `download-artifact@v8`
  and `action-gh-release@v3`. Its `v0.2.0/main` (the Flutter rewrite) calls
  only org reusable workflows.
- **claude-observability-gui**: `ci.yml` at `checkout@v7` and `setup-node@v7`;
  `release.yml` at `checkout@v7`, `setup-node@v7`, `upload-artifact@v7`,
  `download-artifact@v8` and `action-gh-release@v3`.

## Verification

Per CGUI-55's acceptance bar: "no annotations remain" is the actual
completion criterion, not "versions were bumped." After bumping in a given
repo, a fresh Actions run (CI or a real tag-triggered release) should show
zero Node-20-deprecation warning annotations in the run log — check the logs,
don't just trust the version numbers.
