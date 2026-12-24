#!/usr/bin/env bash
# superseded.sh <ref> <sha>: exit 0 and print "superseded by <sha>" when origin's <ref> no longer points at <sha>.
# Exit 1 (run normally) when it still does, the branch is gone, or ls-remote fails or times out. Exit 2 on bad arguments.
set -u
usage() { echo "usage: superseded.sh refs/heads/<branch> <40 or 64 hex sha>" >&2; exit 2; }
[ $# -eq 2 ] || usage
case "$1" in refs/heads/?*) ;; *) usage ;; esac
[[ "$2" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] || usage
out=$(timeout "${CI_SUPERSEDED_TIMEOUT_S:-30}" git ${CI_GIT_AUTH:+-c "$CI_GIT_AUTH"} ls-remote origin "$1")
rc=$?
if [ "$rc" -ne 0 ]; then
  echo "superseded.sh: ls-remote failed (rc $rc), run normally" >&2
  exit 1
fi
# ls-remote matches ref tails, so keep only the line whose ref is exactly $1
remote=$(printf '%s\n' "$out" | awk -v ref="$1" '$2 == ref { print $1; exit }')
if [ -n "$remote" ] && [ "$remote" != "$2" ]; then
  echo "superseded by $remote"
  exit 0
fi
exit 1
