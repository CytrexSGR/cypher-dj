#!/usr/bin/env bash
# Starts, reads and checks the full-run CI job from the workstation (for the steering instance, not for every branch):
#   djk/tools/ci/full_run.sh start [--queue] [--no-wait]   dispatch the full-run job on main, wait for it, print its marker
#   djk/tools/ci/full_run.sh status                        one line: the newest marker on the runner (last full run: ...)
#   djk/tools/ci/full_run.sh show [<sha>]                  the marker of a commit (default: the newest), stage lines first
#   djk/tools/ci/full_run.sh probe                         read-only check of token and API: one line per recent task
# A run holds the capacity-1 runner for about 60-75 minutes; the job runs every night at 01:30 anyway, so prefer the night run. Read `status`
# before a merge: the marker warns, it never blocks.
# start: refuses while another job runs or waits (exit 5) unless --queue; --no-wait returns as soon as the task appeared
#   ("dispatched full-run run <N> for <sha12>"). When main moves between the sha it read and the dispatch, it says so and reads the marker of the
#   commit the task really ran. A run that ends before its Summary step leaves no marker: exit 3, never the marker of another commit.
# Exit codes: 0 GREEN (or ok), 1 RED, 2 usage or config, 3 no marker, 4 poll timeout (start), 5 runner busy (start), 6 dispatch or API refused,
#   7 ssh to the runner failed (status, show).
# Config file ${CYPHERDJ_CI_ENV:-~/.config/cypherdj/ci.env}, lines KEY=value (never in the repo): CI_FORGE_API (API base of the repository),
#   CI_FORGE_TOKEN_FILE (a file whose first line is the token, bare or TOKEN=...), CI_RUNNER_SSH (user@host), CI_RUNNER_STORE (optional, default
#   cypherdj-ci/full-run, relative to the runner user's home).
# Test hooks (environment): FULL_RUN_CURL, FULL_RUN_SSH, FULL_RUN_POLL_S (default 30), FULL_RUN_TIMEOUT_S (default 9600), FULL_RUN_GIT_SHA.
# Marker (written by full_run_report.py on the runner, one file per commit):
#   full-run <run> <sha> <UTC date> <GREEN|RED>
#   stage <pins|sieve|gate|quiet|slow> <green|red|load-skipped|not-run>
#   suite <gate|quiet|slow> <suite> <green|red|flaky|quarantined|load-skipped|not-run> passed=<n> failed=<n> skipped=<n> seconds=<n>
#   missing <suite> <reason>
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
CONF=${CYPHERDJ_CI_ENV:-$HOME/.config/cypherdj/ci.env}
CURL=${FULL_RUN_CURL:-curl}
SSH=${FULL_RUN_SSH:-ssh -o BatchMode=yes -o ConnectTimeout=10}
POLL_S=${FULL_RUN_POLL_S:-30}
TIMEOUT_S=${FULL_RUN_TIMEOUT_S:-9600}

usage() { sed -n '2,/^set -u/{/^#/s/^# \{0,1\}//p}' "$0"; }
die() { echo "full_run.sh: $*" >&2; exit "${2:-2}"; }

# --- config: a line parser, the file is never sourced ---
cfg_get() { # key -> value (first assignment wins); status 1 when absent
  local line k v
  [ -r "$CONF" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    case "$line" in *=*) ;; *) continue ;; esac
    k=${line%%=*}; v=${line#*=}
    k=${k//[[:space:]]/}
    [ "$k" = "$1" ] || continue
    v=${v#"${v%%[![:space:]]*}"}; v=${v%"${v##*[![:space:]]}"}
    case "$v" in \"*\") v=${v#\"}; v=${v%\"} ;; \'*\') v=${v#\'}; v=${v%\'} ;; esac
    printf '%s' "$v"
    return 0
  done < "$CONF"
  return 1
}
need() { # key...: load into variables of the same name, or exit 2 naming file and key
  local k v
  [ -r "$CONF" ] || die "config file $CONF is missing or unreadable (keys: $*)"
  for k in "$@"; do
    v=$(cfg_get "$k") && [ -n "$v" ] || die "config file $CONF has no $k"
    printf -v "$k" '%s' "$v"
  done
}
load_runner() {
  need CI_RUNNER_SSH
  CI_RUNNER_STORE=$(cfg_get CI_RUNNER_STORE) || CI_RUNNER_STORE=""
  [ -n "$CI_RUNNER_STORE" ] || CI_RUNNER_STORE=cypherdj-ci/full-run
}
load_api() {
  need CI_FORGE_API CI_FORGE_TOKEN_FILE
  local f=${CI_FORGE_TOKEN_FILE/#\~/$HOME} line
  [ -r "$f" ] || die "token file $f (CI_FORGE_TOKEN_FILE in $CONF) is missing or unreadable"
  TOKEN=""
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line#"${line%%[![:space:]]*}"}; line=${line%"${line##*[![:space:]]}"}
    [ -n "$line" ] || continue
    line=${line#export }; line=${line#TOKEN=}
    case "$line" in \"*\") line=${line#\"}; line=${line%\"} ;; \'*\') line=${line#\'}; line=${line%\'} ;; esac
    TOKEN=$line
    break
  done < "$f"
  [ -n "$TOKEN" ] || die "token file $f has no token line"
  CI_FORGE_API=${CI_FORGE_API%/}
}

TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

# --- forge API: the token goes to curl on stdin only; HTTP_CODE and HTTP_BODY after the call ---
api() { # METHOD URL [BODY]
  local method=$1 url=$2 body=${3:-} out esc=$TOKEN
  local args=(-sS -m 30 -w '\n%{http_code}')
  [ "$method" = POST ] && args+=(-X POST -H 'Content-Type: application/json' -d "$body")
  esc=${esc//\\/\\\\}; esc=${esc//\"/\\\"}
  out=$(printf 'header = "Authorization: token %s"\n' "$esc" | $CURL --config - "${args[@]}" "$url" 2>"$TMPD/curl.err")
  case "$out" in
    *$'\n'*) HTTP_CODE=${out##*$'\n'}; HTTP_BODY=${out%$'\n'*} ;;
    *) HTTP_CODE=000; HTTP_BODY=$(head -c 300 "$TMPD/curl.err") ;;
  esac
}
tasks() { api GET "$CI_FORGE_API/actions/tasks?limit=${1:-50}"; }

# --- JSON helpers (stdlib python, the answer on stdin) ---
PY_TASKS=$(cat <<'PYEOF'
import json, sys
from datetime import datetime, timezone

mode = sys.argv[1]
try:
    data = json.load(sys.stdin)
    runs = data["workflow_runs"]
    assert isinstance(runs, list)
except Exception:
    sys.exit(3)


def when(s):
    d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp()


def field(t, k):
    v = t.get(k)
    return str(v) if v not in (None, "") else "-"


if mode == "busy":
    for t in runs:
        if t.get("status") in ("running", "waiting", "blocked"):
            print(field(t, "name"), field(t, "run_number"), field(t, "status"))
elif mode == "probe":
    for t in runs:
        print(field(t, "name"), field(t, "run_number"), field(t, "status"), field(t, "event"))
elif mode == "pick":
    since = float(sys.argv[2]) - 120
    best = None
    for t in runs:
        if t.get("name") != "full-run" or t.get("event") != "workflow_dispatch":
            continue
        try:
            c = when(t.get("created_at"))
        except Exception:
            continue
        if c < since:
            continue
        key = (c, int(t.get("run_number") or 0))
        if best is None or key > best[0]:
            best = (key, t)
    if best:
        t = best[1]
        print("\t".join(field(t, k) for k in ("run_number", "head_sha", "status", "url")))
PYEOF
)
pyt() { python3 -c "$PY_TASKS" "$@"; }

# the marker, header and stage lines first, then the rest in its own order
reorder() {
  printf '%s\n' "$1" | grep -m1 '^full-run '
  printf '%s\n' "$1" | grep '^stage '
  printf '%s\n' "$1" | grep -v -e '^full-run ' -e '^stage '
}
header_exit() { # marker text -> exit status by its header
  local h; h=$(printf '%s\n' "$1" | grep -m1 '^full-run ')
  case "$h" in *" GREEN") return 0 ;; *) return 1 ;; esac
}
runner_cat() { # sha -> marker on stdout; status 0 found, 3 none, 7 ssh failed
  local out rc
  out=$($SSH "$CI_RUNNER_SSH" "cat '$CI_RUNNER_STORE/$1' 2>/dev/null"); rc=$?
  [ "$rc" = 255 ] && return 7
  [ "$rc" = 0 ] && [ -n "$out" ] || return 3
  printf '%s\n' "$out"
}
print_marker() { # sha [run] -> prints the marker, returns its exit status; 3 and 7 as above
  local m rc
  m=$(runner_cat "$1"); rc=$?
  [ "$rc" = 0 ] || return "$rc"
  printf '%s\n' "$m" | grep -q '^full-run ' || return 3
  if [ -n "${2:-}" ] && ! printf '%s\n' "$m" | grep -q "^full-run $2 "; then
    echo "full_run.sh: note: the marker of $1 belongs to another run than $2" >&2
  fi
  reorder "$m"
  header_exit "$m"
}

cmd_start() {
  local queue=0 wait=1 a
  for a in "$@"; do
    case "$a" in --queue) queue=1 ;; --no-wait) wait=0 ;; *) usage >&2; exit 2 ;; esac
  done
  load_api; load_runner
  local main_sha
  if [ -n "${FULL_RUN_GIT_SHA:-}" ]; then main_sha=$FULL_RUN_GIT_SHA
  else main_sha=$(git -C "$HERE" ls-remote origin refs/heads/main 2>/dev/null | cut -f1); fi
  printf '%s' "$main_sha" | grep -qE '^[0-9a-f]{40}$' || die "cannot read the sha of main (git ls-remote origin refs/heads/main)"
  local t0; t0=$(date -u +%s)

  tasks 50
  [ "$HTTP_CODE" = 200 ] || { echo "task list refused: HTTP $HTTP_CODE $HTTP_BODY"; exit 6; }
  local busy; busy=$(printf '%s' "$HTTP_BODY" | pyt busy) || { echo "task list has an unexpected shape: $HTTP_BODY"; exit 6; }
  if [ -n "$busy" ]; then
    if [ "$queue" = 0 ]; then echo "runner busy:"; printf '%s\n' "$busy"; exit 5; fi
    echo "runner busy, queued behind:"; printf '%s\n' "$busy"
  fi

  api POST "$CI_FORGE_API/actions/workflows/ci.yml/dispatches" '{"ref":"main"}'
  [ "$HTTP_CODE" = 204 ] || { echo "dispatch refused: HTTP $HTTP_CODE $HTTP_BODY"; exit 6; }

  local run="" sha="" status="" url="" line moved=0 now
  while :; do
    tasks 50
    if [ "$HTTP_CODE" = 200 ]; then
      line=$(printf '%s' "$HTTP_BODY" | pyt pick "$t0" 2>/dev/null)
      if [ -n "$line" ]; then
        IFS=$'\t' read -r run sha status url <<< "$line"
        if [ "$sha" != "$main_sha" ] && [ "$moved" = 0 ]; then echo "main moved: the run tests ${sha:0:12}"; moved=1; fi
        if [ "$wait" = 0 ]; then echo "dispatched full-run run $run for ${sha:0:12}"; exit 0; fi
        case "$status" in running|waiting|blocked) ;; *) break ;; esac
      fi
    fi
    now=$(date -u +%s)
    if [ $((now - t0)) -ge "$TIMEOUT_S" ]; then
      if [ -n "$run" ]; then echo "timeout: run $run still $status, read it later with full_run.sh show ${sha:0:12}"
      else echo "timeout: no full-run task appeared after ${TIMEOUT_S}s (the dispatch was accepted)"; fi
      exit 4
    fi
    sleep "$POLL_S"
  done

  print_marker "$sha" "$run"; local rc=$?
  case "$rc" in
    3) echo "run $run ended $status: $url"; echo "no marker: the run ended before its Summary step"; exit 3 ;;
    7) die "ssh to the runner failed; read the marker later with full_run.sh show ${sha:0:12}" 7 ;;
  esac
  exit "$rc"
}

cmd_status() {
  load_runner
  $SSH "$CI_RUNNER_SSH" "python3 - last --store '$CI_RUNNER_STORE'" < "$HERE/full_run_report.py" || die "ssh to the runner failed" 7
}

cmd_show() {
  load_runner
  local sha=${1:-} rc
  if [ -z "$sha" ]; then
    sha=$($SSH "$CI_RUNNER_SSH" "ls -t '$CI_RUNNER_STORE' 2>/dev/null | grep -E '^[0-9a-f]{40}\$' | head -1"); rc=$?
    [ "$rc" = 255 ] && die "ssh to the runner failed" 7
    [ -n "$sha" ] || { echo "no marker in the store"; exit 3; }
  fi
  printf '%s' "$sha" | grep -qE '^[0-9a-f]{40}$' || die "show takes a full 40-character commit sha"
  print_marker "$sha"; rc=$?
  case "$rc" in
    3) echo "no marker for $sha"; exit 3 ;;
    7) die "ssh to the runner failed" 7 ;;
  esac
  exit "$rc"
}

cmd_probe() {
  load_api
  tasks 5
  [ "$HTTP_CODE" = 200 ] || { echo "probe failed: HTTP $HTTP_CODE $HTTP_BODY"; exit 6; }
  local out; out=$(printf '%s' "$HTTP_BODY" | pyt probe) || { echo "probe failed: unexpected answer shape: $HTTP_BODY"; exit 6; }
  [ -z "$out" ] || printf '%s\n' "$out"
  exit 0
}

cmd=${1:-}
[ $# -gt 0 ] && shift
case "$cmd" in
  start) cmd_start "$@" ;;
  status) cmd_status ;;
  show) cmd_show "$@" ;;
  probe) cmd_probe ;;
  -h|--help|help) usage ;;
  *) usage >&2; exit 2 ;;
esac
