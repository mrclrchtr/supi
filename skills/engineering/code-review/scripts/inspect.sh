#!/bin/sh
# Read-only facts for the current review, not a choice of review scope.
set -eu
export LC_ALL=C GIT_OPTIONAL_LOCKS=0

probe() {
  git -c core.fsmonitor=false --no-pager "$@"
}

summary() {
  probe diff --no-relative --shortstat --no-ext-diff --no-textconv "$@" --
}

if [ "$#" != 1 ] && ! { [ "$#" = 3 ] && [ "$2" = --check ]; }; then
  printf 'Usage: sh %s <fixed-point> [--check <freshness>]\n' "$0" >&2
  exit 2
fi
fixed=$(probe rev-parse --verify --end-of-options "$1^{commit}")
tip=$(probe rev-parse --verify --end-of-options 'HEAD^{commit}')
base=$(probe merge-base --all "$fixed" "$tip") || {
  code=$?
  if [ "$code" = 1 ]; then printf 'No common ancestor.\n' >&2; fi
  exit "$code"
}
case "$base" in
  *[!0-9a-f]*) printf 'Multiple merge bases:\n%s\n' "$base" >&2; exit 1 ;;
esac
status=$(probe status --porcelain=v1 --untracked-files=all)
# Compare the full status, not just displayed paths. This is not a content snapshot.
stamp=$(printf '%s\n' "$fixed" "$tip" "$base" "$status" | cksum)
stamp="${stamp% *}-${stamp##* }"
if [ "$#" = 3 ]; then
  if [ "$stamp" != "$3" ]; then
    printf 'Review endpoints or status changed. Inspect again.\n' >&2
    exit 1
  fi
  printf 'Endpoints and status unchanged.\n'
  exit 0
fi

committed=$(summary "$base" "$tip")
working=$committed
if [ -n "$status" ]; then
  working=$(summary "$base")
fi

printf 'Fixed: %s\nHEAD: %s\nMerge base: %s\n' "$fixed" "$tip" "$base"
# Join on full IDs; cherry skips merges, but reviewers need conflict resolutions.
marks=$(probe cherry --abbrev=64 "$fixed" "$tip")
commits=$(probe log --no-notes --no-show-signature --no-color --format='%H %P%x09%h %s' "$fixed..$tip" --)
printf '%s\n' "$marks" "$commits" | awk '
  !NF { next }
  $1 == "+" || $1 == "-" { mark[$2] = $1; next }
  {
    tab = index($0, "\t")
    parents = split(substr($0, 1, tab - 1), ids, " ") - 1
    sign = parents > 1 ? "M" : mark[$1]
    if (!tab || !sign) {
      print "Missing cherry status for " $1 > "/dev/stderr"
      exit 1
    }
    print sign, substr($0, tab + 1)
  }'
printf 'Committed: %s\nWorking tree: %s\n' "${committed:-none}" "${working:-none}"
printf '%s\n' "$status" | awk -v tracked="$working" '
  /^\?\? / { untracked++ }
  NR <= 20 && length { print }
  END {
    if (NR == 1 && !length) print "Status: clean"
    if (NR > 20) printf "... %d more paths (%d total)\n", NR - 20, NR
    printf "Untracked: %d\n", untracked
    if (!tracked && !untracked) print "Change: empty"
  }'
printf 'Freshness: %s\n' "$stamp"
