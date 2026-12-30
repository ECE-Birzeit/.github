#!/usr/bin/env bash
# Merge protection for main, the same on every repository. Shows what it would do; --apply does it.
#   - changes arrive by pull request, and the checks must pass
#   - no force pushes, and main can't be deleted
#   - no approval is required, since a lone maintainer could then never merge: once there are two, set APPROVALS=1
#   - none of this applies to organization owners: they can merge past a failing check and push straight to main.
#     Set OWNERS=pull_request to let them skip the checks but still ask for a pull request
# Run it after a repository's check has run once on a pull request.
# Usage: scripts/protect.sh [--apply] [repo ...]
set -euo pipefail
ORG=ECE-Birzeit
apply=no; [ "${1:-}" = --apply ] && { apply=yes; shift; }
[ $# -gt 0 ] || set -- .github lab-core landing-page encs4101 encs4110 encs5101 encs5150 lab-template
for repo in "$@"; do
  check="check / build"; case "$repo" in .github|lab-core) check=test;; esac
  body=$(jq -n --arg check "$check" --argjson approvals "${APPROVALS:-0}" --arg owners "${OWNERS:-always}" '{
    name: "Protect main", target: "branch", enforcement: "active",
    conditions: { ref_name: { include: ["refs/heads/main"], exclude: [] } },
    bypass_actors: [{ actor_id: 1, actor_type: "OrganizationAdmin", bypass_mode: $owners }],
    rules: [
      { type: "deletion" }, { type: "non_fast_forward" },
      { type: "pull_request", parameters: { required_approving_review_count: $approvals, dismiss_stale_reviews_on_push: true, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false } },
      # 15368 is GitHub Actions, so nothing else can report the check as passed
      { type: "required_status_checks", parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: $check, integration_id: 15368 }] } }
    ] }')
  id=$(gh api "repos/$ORG/$repo/rulesets" --jq '.[] | select(.name == "Protect main") | .id')
  if [ $apply = no ]; then echo "$repo: would $([ -n "$id" ] && echo update || echo create) \"Protect main\", requiring \"$check\"; owners bypass: ${OWNERS:-always}"; continue; fi
  if [ -n "$id" ]; then gh api -X PUT "repos/$ORG/$repo/rulesets/$id" --input - <<< "$body" > /dev/null
  else gh api -X POST "repos/$ORG/$repo/rulesets" --input - <<< "$body" > /dev/null; fi
  echo "$repo: protected"
done
