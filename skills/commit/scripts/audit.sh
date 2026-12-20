#!/bin/sh
# Print one bounded page of the staged patch. Pin subsequent reads to the same diff.
set -eu
export LC_ALL=C GIT_OPTIONAL_LOCKS=0

if [ "$#" -ne 0 ] && [ "$#" -ne 2 ]; then
  printf 'Usage: sh %s [page patch-id]\n' "$0" >&2
  exit 2
fi
page=${1-1}
case "$page" in ''|0*|*[!0-9]*) printf 'Invalid page.\n' >&2; exit 2 ;; esac

umask 077
patch=$(mktemp "${TMPDIR:-/tmp}/commit-audit.XXXXXXXX")
trap 'rm -f "$patch"' EXIT
trap 'exit 1' HUP INT TERM
git -c core.fsmonitor=false --no-pager diff --cached --no-relative --no-color --no-ext-diff --no-textconv --ignore-submodules=none --submodule=short >"$patch"
if [ ! -s "$patch" ]; then printf 'No staged patch.\n' >&2; exit 1; fi
id=$(git hash-object --stdin <"$patch")
if [ "$#" -eq 2 ] && [ "$2" != "$id" ]; then
  printf 'Staged patch changed. Restart the audit.\n' >&2
  exit 1
fi

# Buffer a file up to one page. Oversized files split at lines where possible.
awk -v wanted="$page" -v id="$id" -v bytes=16000 -v lines=500 '
function finish() {
  if (!length(body)) return
  pages++
  if (pages == wanted) selected = body
  body = ""
  rows = 0
}
function flush() {
  if (length(body) + length(file) > bytes || rows + count > lines) finish()
  body = body file
  rows += count
  file = ""
  count = 0
}
/^diff --git / { flush() }
{
  line = $0 "\n"
  if (length(file) + length(line) > bytes || count == lines) flush()
  # In the C locale offsets count bytes. Avoid cutting UTF-8 continuation bytes.
  for (start = 1; length(line) - start + 1 > bytes; start += size) {
    size = bytes
    while (size > bytes - 3 && substr(line, start + size, 1) ~ /[\200-\277]/) size--
    file = substr(line, start, size)
    count = 1
    flush()
  }
  file = file substr(line, start)
  count++
}
END {
  flush()
  finish()
  if (wanted > pages) {
    printf "Page %d exceeds %d pages.\n", wanted, pages > "/dev/stderr"
    exit 2
  }
  printf "Patch %s page %d/%d\n%s", id, wanted, pages, selected
}' "$patch"
