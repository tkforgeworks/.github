# TK ForgeWorks Branch Protection Standard (Repository Ruleset)

Source of truth: `tkforgeworks/anvil` ruleset id 16447467 ("main"; named "master" until anvil's default branch was renamed on 2026-10-11, ANVL-145), read 2026-08-01.
First mirrored to: `tkforgeworks/claude-observability-gui` ruleset id 20203739 ("main"), created 2026-08-01.

## Mechanism

Protection is implemented as a **repository ruleset** (`POST /repos/{owner}/{repo}/rulesets`), NOT classic branch protection (`PUT /repos/.../branches/.../protection`). Anvil has no classic protection configured — do not use that API when replicating.

**Plan requirement:** repository rulesets on **private/internal** repos require GitHub Team or Enterprise Cloud — they are not available on the Free plan for private repos (public repos get rulesets on any plan). If a future tkforgeworks repo is private on Free, the `POST` below will fail on permissions/plan, not on anything in this doc. Confirm org plan before assuming this standard applies as-is.

## What the ruleset enforces (on the default branch)

| Rule | Setting | Effect |
|---|---|---|
| `deletion` | — | Default branch cannot be deleted |
| `non_fast_forward` | — | Force pushes blocked |
| `pull_request` | 0 required approvals; stale-review dismissal off; no code-owner review; no last-push approval; no review-thread resolution; merge methods: merge, squash, rebase (all) | All changes must arrive via PR, but a solo maintainer can merge their own PR without a reviewer |
| `required_status_checks` | strict policy on; `do_not_enforce_on_create` off; one check from GitHub Actions (`integration_id: 15368`) | The named CI job must pass AND the branch must be up to date with the base before merge |
| `bypass_actors` | `[]` (empty) | Nobody can bypass, including admins (`current_user_can_bypass: never`) |
| `enforcement` | `active` | Live immediately |

Ref condition: `include: ["refs/heads/master", "refs/heads/main"]`, `exclude: []` — covers either default-branch name so the same ruleset JSON works in repos that use `master` or `main`. (anvil used `master` until 2026-10-11; every tkforgeworks repo's default branch is now `main`, and anvil's own ruleset is trimmed to `refs/heads/main`.) **New repos should trim this to their actual default branch name** rather than cargo-culting both — including a branch name that doesn't exist is harmless, but it's noise, and if a repo's default branch is neither `main` nor `master` (e.g. `develop`, `trunk`), the ruleset silently protects nothing until the include list is corrected.

Release branches (`vX.Y.Z/main`) get a **second, lighter ruleset** (below): no force-push, no deletion, and deliberately *no* PR rule and *no* required check, because the release scripts push version-bump commits straight to the release branch and a required check rejects any direct push whose commit hasn't already passed it. The branching model and the reasoning live in `docs/branching-and-release.md`.

## Prerequisite: CI must already exist and have reported on a PR

Apply this ruleset only **after** the repo's CI workflow exists, runs on `pull_request`, and has reported at least once against the default branch. A required status check that has never reported for that ref sits "expected" indefinitely and blocks every PR — this is not just the wrong-context failure mode below, it's the same dead-end for a check that's merely never run yet. Applying the ruleset before CI exists locks the repo out of merging via PR entirely (and since `bypass_actors` is empty, there's no bypass — see Operational consequences below for the disable/re-enable escape hatch).

## Per-repo adaptation (the ONLY thing that changes)

The `required_status_checks[].context` must equal the repo's CI **job name** (job-level `name:` if set, else the job key in the workflow YAML):

| Repo | CI job / context |
|---|---|
| anvil | `validate` |
| claude-observability-gui | `typecheck-and-test` |
| lazy-sleeper-app | `ci / ci` (caller job `ci` → reusable job `ci`) |
| cheesy-scribe | `ci / ci` (caller job `ci` → reusable job `ci`); rulesets 20916528 (`main`) and 22367582 (`release-branches`) |
| .github | `ci` (a plain job in its own `ci.yml`, no reusable workflow); ruleset 28302645 (`main`, `refs/heads/main` only). No `release-branches` ruleset: the repo is unversioned. |

A wrong context blocks every PR forever (the required check never reports). Verify with:
`grep -A2 "^jobs:" .github/workflows/ci.yml`

Also verify the CI workflow actually runs on PRs targeting the default branch (`on.pull_request.branches` must include it), or the required check never fires.

**Nested reusable workflows change the check name.** Adopting a nested reusable workflow (see `docs/ci-standards.md` — `ci-electron.yml` calls `ci-typescript.yml` as a sub-job) produces check names like `ci / typescript / validate` rather than a single flat job name. Update `required_status_checks[].context` to match via the update flow below whenever a repo switches its CI to one of these standards, or the ruleset waits forever on a context that no longer reports.

**Multiple required checks:** the examples above assume one CI job gates merge. If a repo has separate jobs that should all be required (e.g. `lint`, `test`, `build` as independent jobs rather than steps in one job), add one entry per job to the `required_status_checks` array:

```json
"required_status_checks": [
  { "context": "lint", "integration_id": 15368 },
  { "context": "test", "integration_id": 15368 },
  { "context": "build", "integration_id": 15368 }
]
```

Each entry is independently subject to the same "must have reported at least once" prerequisite above.

## Replication command

```sh
gh api repos/tkforgeworks/<REPO>/rulesets --method POST --input - <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": {
    "ref_name": { "include": ["refs/heads/main", "refs/heads/master"], "exclude": [] }
  },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "required_reviewers": [],
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false,
        "allowed_merge_methods": ["merge", "squash", "rebase"]
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "<CI_JOB_NAME>", "integration_id": 15368 }
        ]
      }
    }
  ],
  "bypass_actors": []
}
JSON
```

`integration_id: 15368` is the GitHub Actions app — it pins the check to Actions so a differently-sourced check with the same name can't satisfy the rule. Keep it as-is.

## Release-branch ruleset (`v*/main`)

The second ruleset every repo on the version-branch flow gets. Same repo, separate ruleset, name `release-branches`:

```sh
gh api repos/tkforgeworks/<REPO>/rulesets --method POST --input - <<'JSON'
{
  "name": "release-branches",
  "target": "branch",
  "enforcement": "active",
  "conditions": {
    "ref_name": { "include": ["refs/heads/v*/main"], "exclude": [] }
  },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" }
  ],
  "bypass_actors": []
}
JSON
```

What it does and doesn't do, on purpose:

- **Blocks** force-pushes and deletion of any `vX.Y.Z/main` — the two irreversible mistakes on a branch that holds weeks of merged work.
- **Does not require a PR.** `rc-tag.js` / `bump-version.{ps1,sh}` push bump commits directly.
- **Does not require a status check.** Per GitHub's own docs, with a required check "any commits must either be pushed to another branch and then merged or pushed directly to the protected branch" *after* the check has passed — a bump commit is new, so the push would be rejected with `Required status check "…" is expected`. Adding the check here would force every RC through a PR; if that is ever wanted, change the scripts to open PRs first, don't just add the rule. A red topic-PR merged into the release branch is therefore possible; it is caught at the release PR, where the default-branch ruleset does require the check.
- No `include` fan-out needed: `refs/heads/v*/main` matches every release branch regardless of default-branch name.

Apply it as soon as the first release branch exists (there is no "check must have reported" prerequisite — it has no checks). Verify with `gh api repos/tkforgeworks/<REPO>/rules/branches/v0.1.0%2Fmain` (URL-encode the slash).

## Companion repository setting: delete merged branches

Every repo also turns on **Automatically delete head branches**. It is a repository setting (`delete_branch_on_merge`), not a ruleset rule: a ruleset can only restrict deletion, and there is no org-wide default, so it is set once per repo:

```sh
gh api -X PATCH repos/tkforgeworks/<REPO> -F delete_branch_on_merge=true
```

Verify with `gh api repos/tkforgeworks/<REPO> --jq .delete_branch_on_merge`.

- **Topic branches go away when their PR merges.** Only a merged PR triggers it: a branch whose PR was closed unmerged, or that never had a PR, is still deleted by hand.
- **Release branches are not auto-deleted.** The release PR's head is `vX.Y.Z/main`, and per GitHub's docs "repository rules can also prevent branches being automatically deleted", so the `deletion` rule above still holds. Not yet observed here: cheesy-scribe's 0.2.0 release PR will be the first merge with both in place. A finished release branch is removed by hand (next section).
- **Stacked PRs.** GitHub's docs say open PRs based on a merged, deleted head branch are retargeted to the merged PR's base. Not yet relied on here; until it has been seen to work, retarget dependents first (`gh api -X PATCH repos/tkforgeworks/<REPO>/pulls/<N> -f base=<branch>`).

Set on every tkforgeworks repo on 2026-10-12 (all 15, none archived; cheesy-scribe first). It is not inherited, so **a new repo needs it set when it is created**. Audit with:

```sh
gh api orgs/tkforgeworks/repos --paginate --jq '.[] | select(.archived|not) | "\(.name)\t\(.delete_branch_on_merge)"'
```

## Deleting a finished release branch

Step 5 of the flow in `docs/branching-and-release.md` deletes the old release branch once its tag exists. The `release-branches` ruleset blocks that and has no bypass, so it takes the disable/re-enable escape hatch. Done once so far: cheesy-scribe `v0.1.0/main` on 2026-10-12, after `v0.1.0`.

1. **Check the branch is finished:** the `vX.Y.Z` tag exists, the branch is contained in the default branch (`git merge-base --is-ancestor origin/vX.Y.Z/main origin/main`), and no open PR uses it as base or head.
2. **Disable the ruleset:** `PUT` its full body with `"enforcement": "disabled"` (see "Updating an existing ruleset").
3. **Delete the branch:** `git push origin --delete vX.Y.Z/main`.
4. **Re-enable straight away:** `PUT` the same body with `"enforcement": "active"`, whether or not the delete succeeded. While the ruleset is disabled every `v*/main` branch is unprotected, including the one in use, so do nothing else in between.
5. **Verify:** the ruleset reads back `active` with both rules, and `gh api repos/tkforgeworks/<REPO>/rules/branches/<current release branch>` lists them.

## Updating an existing ruleset

The commands above are `POST` (create) — re-running one against a repo that already has a ruleset of that name will fail on the duplicate name rather than update it. To change a mirrored ruleset (new CI job name, added check, adjusted parameters):

1. Find the ruleset id: `gh api repos/tkforgeworks/<REPO>/rulesets` (look for `"name": "main"` or `"release-branches"`, note its `"id"`)
2. `PUT` it with the full desired body (partial updates are not merged — send the complete rule set):
   ```sh
   gh api repos/tkforgeworks/<REPO>/rulesets/<ID> --method PUT --input - <<'JSON'
   { ...same shape as the POST body... }
   JSON
   ```
   The endpoint is `PUT`, **not `PATCH`** — `PATCH` returns `404 Not Found` on `/repos/{owner}/{repo}/rulesets/{id}` (verified 2026-08-28 adding `ci / ci` to lazy-sleeper-app's ruleset; `PUT` with the same body worked first time).
3. Re-run the verification steps below to confirm the change took.

## Operational consequences to document for future repos

1. **No more direct pushes to the default branch** — including release merges. `git push origin main` is rejected; everything lands via PR.
2. **Version-bump flow changes:** `npm version` + `git push --follow-tags` from the default branch no longer works as a direct push. Bump on the release branch (or a PR branch), merge via PR, then push the tag (tag pushes are unaffected — the ruleset targets branches).
3. **Strict up-to-date policy:** if the default branch moves after a PR's last CI run, the PR must be updated (merge/rebase the base in) before merging.
4. **Admins cannot bypass.** Emergency changes require editing the ruleset (set `enforcement: "disabled"`, act, re-enable) — deliberate friction.

## Renaming a default branch under the ruleset

Done once so far: anvil `master` → `main` on 2026-10-11 (ANVL-145, anvil PR #25). The order that worked:

1. **Check the ruleset's `include` list contains the new name** (`refs/heads/main`) before renaming, or the renamed branch is unprotected until it is added. Anvil's already listed both names.
2. **Rename with GitHub's rename API**, not by pushing a new branch:
   ```sh
   gh api -X POST repos/tkforgeworks/<REPO>/branches/<OLD>/rename -f new_name=main
   ```
   The `deletion` rule does **not** block a rename, even with no bypass actors — the ruleset stayed `active` throughout and did not need the disable/re-enable escape hatch. Anvil had no open PRs at the time, so PR retargeting was not exercised.
3. **Fix up each local clone:** `git branch -m <OLD> main && git fetch origin --prune && git branch -u origin/main main && git remote set-head origin -a`.
4. **`PUT` the ruleset** (see "Updating an existing ruleset"): trim `include` to the new name and rename the ruleset to match. Read the rules back and diff them against the pre-change body to confirm nothing else moved.
5. **Update the repo's own references in a topic PR into the release branch**, not into the default branch: the CI trigger filters, the release workflow's push trigger **and** its branch gates in the same commit (changing only the trigger makes the default branch look like a version branch, so an RC version landing there would publish), the release scripts' PR base, and the repo's `CLAUDE.md`.

Until that PR reaches the default branch through the next release PR, the workflow files on the default branch still name the old branch. For anvil that means pushes to `main` do not trigger `release.yml` in the meantime, which is fine because nothing is waiting to release. Not yet observed end to end: anvil's 0.1.6 release PR will be the first run of `validate` and the release against `main`.

## Verification

- Read back: `gh api repos/tkforgeworks/<REPO>/rulesets` → confirm `enforcement: "active"`.
- Live check: `gh api repos/tkforgeworks/<REPO>/rules/branches/main` lists the effective rules on the branch.
- Negative test: a direct `git push origin main` with a trivial commit should be rejected with a rules violation.
