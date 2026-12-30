#!/usr/bin/env bash
# Prints "<run id> <version>" of the version to put back: the run given, or the newest successful deploy
# before the live one that still has its built site. A version is "<commit>-<run id>". Needs GH_TOKEN, REPO, CURRENT (this run's id); RUN is optional.
set -euo pipefail
if [ -n "${RUN:-}" ]; then
  [[ $RUN =~ ^[0-9]+$ ]] || { echo "::error::'$RUN' is not a run number" >&2; exit 1; }
  runs="$RUN $(gh api "repos/$REPO/actions/runs/$RUN" --jq 'select(.head_branch == "main" and .conclusion == "success") | .head_sha')"
else
  runs=$(gh api "repos/$REPO/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=30" --jq '.workflow_runs[] | "\(.id) \(.head_sha)"')
fi
# If the live version is in the list, only older ones count: a second rollback must not go forward again
live_run=${LIVE:-}; live_run=${live_run##*-}; [[ $live_run =~ ^[0-9]+$ ]] || live_run=none
if [ -z "${RUN:-}" ] && grep -q "^$live_run " <<< "$runs"; then runs=$(awk -v live="$live_run" 'past; $1 == live { past = 1 }' <<< "$runs"); fi
while read -r id sha; do
  { [ -n "$id" ] && [ -n "$sha" ] && [ "$id" != "$CURRENT" ]; } || continue
  kept=$(gh api "repos/$REPO/actions/runs/$id/artifacts?name=github-pages" --jq '[.artifacts[] | select(.expired | not)] | length')
  if [ "$kept" -gt 0 ]; then echo "$id $sha-$id"; exit 0; fi
done <<< "$runs"
echo "::error::No earlier version is kept (they last 90 days). Revert the bad change on main instead." >&2
exit 1
