#!/usr/bin/env bash
# Compares a repo's live ruleset with the org standard in docs/rulesets/
# (TKFW-113). The standard is the source of truth; repos are checked
# against it, not the other way round.
#
# Usage: scripts/check-ruleset.sh <repo> <ruleset-id> [main|release-branches]
#   e.g. scripts/check-ruleset.sh anvil 16447467
#        scripts/check-ruleset.sh anvil 22348077 release-branches
#
# Two things differ per repo on purpose and are printed, not compared: the
# required check names, and the ref include list (a repo whose default branch
# is not `main`). Two pull_request fields GitHub fills in by default and the
# standard never sets (`dismissal_restriction`,
# `require_extra_approval_for_unattributed_changes`) are ignored.
# Everything else must match. Exit 0 = matches, 1 = differs (diff printed).
# Needs gh (authenticated) and jq. Reads the standard from the local checkout
# when run inside it, otherwise from tkforgeworks/.github@main.

set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo "usage: $0 <repo> <ruleset-id> [main|release-branches]" >&2
  exit 2
fi
repo=$1
id=$2
kind=${3:-main}
case $kind in main | release-branches) ;; *)
  echo "unknown ruleset kind: $kind (main or release-branches)" >&2
  exit 2
  ;;
esac

local_file="$(dirname "$0")/../docs/rulesets/$kind.json"
if [[ -f $local_file ]]; then
  standard=$(cat "$local_file")
else
  standard=$(gh api "repos/tkforgeworks/.github/contents/docs/rulesets/$kind.json" \
    -H 'Accept: application/vnd.github.raw')
fi
live=$(gh api "repos/tkforgeworks/$repo/rulesets/$id")

# Reduce a ruleset to the fields the standard fixes, in a stable order.
norm='{
  name, target, enforcement,
  exclude: .conditions.ref_name.exclude,
  rules: ([.rules[] | {type} + (
    if .parameters then {parameters: (.parameters
      | del(.dismissal_restriction, .require_extra_approval_for_unattributed_changes)
      | if has("required_status_checks")
        then .required_status_checks |= (map(.integration_id) | unique)
        else . end)}
    else {} end)] | sort_by(.type)),
  bypass_actors
}'
checks='[.rules[] | select(.type == "required_status_checks")
  | .parameters.required_status_checks[].context] | join(", ")'

echo "$repo ruleset $id ($kind)"
echo "  include: $(jq -r '.conditions.ref_name.include | join(", ")' <<<"$live")"
if [[ $kind == main ]]; then
  echo "  required checks: $(jq -r "$checks" <<<"$live")"
fi

if diff -u --label "standard (docs/rulesets/$kind.json)" --label "$repo/$id" \
  <(jq -S "$norm" <<<"$standard") <(jq -S "$norm" <<<"$live"); then
  echo "  matches the standard"
else
  exit 1
fi
