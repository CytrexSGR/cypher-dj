#!/usr/bin/env bash
# Samples the machine's load while a CI job runs, so a flaky test can be held against the load at the time it failed
# (sysstat samples every 10 minutes only).
#   djk/tools/ci/load_sampler.sh start <dir>    start the loop; a loop that still runs for <dir> is ended first
#   djk/tools/ci/load_sampler.sh stop <dir>     end the loop; exits 0 also when none runs
# <dir>/load.tsv: header `epoch load1 busy_0_15 busy_16_31 max_mhz` (tab separated), then one row every LOAD_SAMPLER_S seconds (default 5):
# busy in percent over the CPU ranges LOAD_SAMPLER_OWN (default 0-15, the gate's CPUs) and LOAD_SAMPLER_FOREIGN (default 16-31), from two
# reads of /proc/stat per interval; load1 from /proc/loadavg; max_mhz the highest `cpu MHz` of /proc/cpuinfo. <dir>/load_sampler.pid
# holds the loop's own pid while it runs. Names matter: alles.sh deletes only *.meta *.log SUMMARY.md flaky.txt schmal ganz rerun in its
# result folder, so sichere_ergebnis.sh keeps load.tsv with the run.
# The loop ends by itself when <dir>/load_sampler.stop exists, when <dir> is gone (the next job's checkout removed the workspace), or after
# LOAD_SAMPLER_MAX_S seconds (default 7200; the longest job timeout is 90 minutes). It removes its pid file when it ends.
# It runs in its own session (setsid): a CI step is its own shell and the runner ends the step's process group with the step, as it
# would end the loop (the export sieve is started the same way). bash and awk only, no Python.

sampler_snapshot() {   # per CPU: number, total ticks, idle ticks (idle + iowait)
  awk '/^cpu[0-9]+ /{t=0; for (i=2; i<=9; i++) t+=$i; print substr($1,4), t, $5+$6}' /proc/stat
}

sampler_busy() {       # busy percent of one CPU range between two snapshots (text $1 before, $2 after); range "lo-hi" in $3
  awk -v lo="${3%-*}" -v hi="${3#*-}" '
    NR==FNR { t0[$1]=$2; i0[$1]=$3; next }
    ($1+0)>=lo && ($1+0)<=hi && ($1 in t0) { dt+=$2-t0[$1]; di+=$3-i0[$1] }
    END { b = (dt>0) ? 100*(dt-di)/dt : 0; if (b<0) b=0; if (b>100) b=100; printf "%.1f", b }' <(printf '%s\n' "$1") <(printf '%s\n' "$2")
}

sampler_loop() {
  export LC_ALL=C   # decimal point, not the locale's comma
  # dir and sp are globals: the EXIT trap runs after this function has returned
  dir=$1; sp=
  local step=${LOAD_SAMPLER_S:-5} max=${LOAD_SAMPLER_MAX_S:-7200}
  local own=${LOAD_SAMPLER_OWN:-0-15} foreign=${LOAD_SAMPLER_FOREIGN:-16-31}
  local prev cur l1 mhz
  trap 'exit 0' TERM INT HUP
  trap '[ -n "$sp" ] && kill "$sp" 2>/dev/null; [ "$(cat "$dir/load_sampler.pid" 2>/dev/null)" = "$BASHPID" ] && rm -f "$dir/load_sampler.pid"' EXIT
  echo "$BASHPID" > "$dir/load_sampler.pid"
  printf 'epoch\tload1\tbusy_0_15\tbusy_16_31\tmax_mhz\n' > "$dir/load.tsv"
  prev=$(sampler_snapshot)
  SECONDS=0
  while [ "$SECONDS" -lt "$max" ] && [ -d "$dir" ] && [ ! -e "$dir/load_sampler.stop" ]; do
    sleep "$step" & sp=$!
    wait "$sp"
    sp=
    [ -d "$dir" ] && [ ! -e "$dir/load_sampler.stop" ] || break
    cur=$(sampler_snapshot)
    read -r l1 _ < /proc/loadavg
    mhz=$(awk -F: '/^cpu MHz/{ if ($2+0>m) m=$2+0 } END { printf "%.0f", m }' /proc/cpuinfo 2>/dev/null)
    printf '%s\t%s\t%s\t%s\t%s\n' "$(date +%s)" "$l1" "$(sampler_busy "$prev" "$cur" "$own")" "$(sampler_busy "$prev" "$cur" "$foreign")" "${mhz:-0}" \
      >> "$dir/load.tsv" 2>/dev/null
    prev=$cur
  done
}

sampler_alive() {      # $1 pid: a running sampler loop (not a zombie, not a reused pid)
  [ -n "$1" ] && [ -r "/proc/$1/cmdline" ] || return 1
  tr '\0' ' ' < "/proc/$1/cmdline" 2>/dev/null | grep -q sampler_loop || return 1
  [ "$(awk '{print $3}' "/proc/$1/stat" 2>/dev/null)" != Z ]
}

sampler_stop() {
  local dir=$1 pid i
  [ -d "$dir" ] || return 0
  pid=$(cat "$dir/load_sampler.pid" 2>/dev/null)
  touch "$dir/load_sampler.stop" 2>/dev/null
  if sampler_alive "$pid"; then
    for i in $(seq 1 20); do sampler_alive "$pid" || break; sleep 0.1; done
    if sampler_alive "$pid"; then kill "$pid" 2>/dev/null; for i in $(seq 1 20); do sampler_alive "$pid" || break; sleep 0.1; done; fi
  fi
  rm -f "$dir/load_sampler.pid"
}

case "${1:-}" in
  start)
    dir=${2:?usage: load_sampler.sh start <dir>}
    mkdir -p "$dir" || exit 1
    sampler_stop "$dir"
    rm -f "$dir/load_sampler.stop" "$dir/load_sampler.pid"
    # own session; the loop is the text of the function above, so it does not depend on this file staying in place
    setsid bash -c "$(declare -f sampler_snapshot sampler_busy sampler_loop); sampler_loop \"\$1\"" sampler_loop "$dir" </dev/null >/dev/null 2>&1 &
    for _ in $(seq 1 50); do [ -s "$dir/load_sampler.pid" ] && break; sleep 0.1; done
    exit 0
    ;;
  stop)
    sampler_stop "${2:?usage: load_sampler.sh stop <dir>}"
    exit 0
    ;;
  *)
    echo "usage: load_sampler.sh start|stop <dir>" >&2
    exit 2
    ;;
esac
