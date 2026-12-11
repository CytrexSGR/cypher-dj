#!/usr/bin/env bash
# Runs the type check of djk/ui and djk/hand for alles.sh (suite typen) and prints marker lines like alles_shell_run.sh (kind shell):
#   SHELL ok typen                          no count above djk/ui/typen_basis.json
#   SHELL FAIL typen <file> <code>: a -> b  one line per new or risen count (the list of `node djk/tools/types.mjs`)
#   SHELL FAIL typen (no result)            types.mjs failed without a list (tsc did not run, see the log above)
# The whole output of types.mjs comes first, so the log holds the same text the command prints. Exit 1 when any marker is FAIL, else 0.
# Usage: alles_types_run.sh <djk folder>
cd "${1:?djk folder}/ui" || exit 2
aus=$(node --max-old-space-size=3072 ../tools/types.mjs 2>&1)
rc=$?
printf '%s\n' "$aus"
if [ "$rc" = 0 ]; then echo "SHELL ok typen"; exit 0; fi
neu=$(printf '%s\n' "$aus" | awk '/^new type errors:/ { an = 1; next } an && /^  / { sub(/^  /, ""); print; next } { an = 0 }')
if [ -n "$neu" ]; then
  printf '%s\n' "$neu" | while IFS= read -r z; do echo "SHELL FAIL typen $z"; done
else
  echo "SHELL FAIL typen (no result)"
fi
exit 1
