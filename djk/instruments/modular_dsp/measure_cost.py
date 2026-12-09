#!/usr/bin/env python3
"""Cost of a Baukasten graph on a quiet machine, under the real-time lock (plan synth-ausbau, Task 1).

    python3 measure_cost.py --graph GRAPH.json [--stimmen N] [--wiederholungen 5] [--warte-max 1800]
                            [--vergleich OLD.json] [--binary PATH] [--aus OUT.json] [--max-anteil FRACTION] [--leerlauf]

Runs the ignored test `kosten_graph` of `tests/kosten_graph.rs` (build it once: `cargo test --release --no-run -p baukasten_dsp
--test kosten_graph`; nothing is compiled while this script measures). One JSON line per run:
  {"graph","stimmen","block","p50_us","p99_us","p999_us","load1_vor","load1_nach","modus","verworfen"}
followed by a summary line (median of p50, worst p99 over the accepted runs, and that p99 as a fraction of the block time
`block / 48000 s`, key "anteil_p99").

Gates (exit code): `--max-anteil F` exits 3 when "anteil_p99" is above F (the summary then carries "max_anteil" and "ueber_grenze").
`--leerlauf` adds one run of the idle voice (all voices released, the test runs on until the host would sleep, see `kosten_graph.rs`
`BK_KOSTEN_LEERLAUF`): the summary carries "leerlauf" with its p99, whether it fell asleep ("schlaeft") and the ratio to the playing p99;
exit 4 when the voice never falls asleep or the idle p99 is above one tenth of the playing p99. Exit 3 wins over exit 4. The idle p99
is the cost of the host's catch-up call per skipped block (an upper bound: the host calls it once on waking), the awake-but-silent cost
when the voice does not fall asleep.

Limits of the synth-ausbau spec (D18): one voice of `demos/lowline-stimme.json` at most 6 % of the block (`--max-anteil 0.06`; the first draft said 3 %,
raised on 2026-12-08 because the machine is monophonic and four voices at once are no case for this host), idle below 0.1 of playing (`--leerlauf`).

Quiet: 1-minute load at most 2.0 before a run and at most 2.5 after it (the run itself raises load1), no build process (cargo, rustc, cc1plus, ld, cmake, ninja, make).
A run outside that is discarded and repeated. No quiet window within --warte-max seconds: mode "relativ", the old graph (--vergleich)
and the new one are measured alternately (ABABABABAB, five pairs, same load) and the ratios p50(new)/p50(old) and p99(new)/p99(old)
are reported; a verdict from them is provisional.
"""
import argparse
import fcntl
import glob
import json
import os
import statistics
import subprocess
import sys
import tempfile
import time

LAST_VOR = 2.0   # load1 limit before a run
LAST_NACH = 2.5  # load1 limit after a run: the run raises load1 itself
SR = 48000.0     # sample rate of the test (`kosten_graph.rs` translates at 48 kHz)
LEERLAUF_ANTEIL = 0.1  # idle p99 at most this fraction of the playing p99
EXIT_GRENZE, EXIT_LEERLAUF = 3, 4
BAU_PROZESSE = ("cargo", "rustc", "cc1plus", "ld", "cmake", "ninja", "make")
# CYPHERDJ_ECHTZEIT_SCHLOSS (set by djk/config/realtime_lock.sh) wins; without it a lock file in the temp directory.
SCHLOSS_STANDARD = os.path.join(tempfile.gettempdir(), "cypherdj-echtzeit.lock")
HIER = os.path.dirname(os.path.abspath(__file__))


# --- seams (replaced by the tests) -------------------------------------------------------------------------------------
def lade_last():
    with open("/proc/loadavg") as f:
        return float(f.read().split()[0])


def bau_laeuft():
    for name in BAU_PROZESSE:
        if subprocess.run(["pgrep", "-x", name], capture_output=True).returncode == 0:
            return True
    return False


def schlafe(s):
    time.sleep(s)


def jetzt():
    return time.monotonic()


def finde_binary():
    kandidaten = [p for p in glob.glob(os.path.join(HIER, "..", "target", "release", "deps", "kosten_graph-*"))
                  if os.access(p, os.X_OK) and not p.endswith((".d", ".rlib", ".rmeta"))]
    if not kandidaten:
        sys.exit("no kosten_graph test binary; build it: cargo test --release --no-run -p baukasten_dsp --test kosten_graph")
    return max(kandidaten, key=os.path.getmtime)


def fuehre_aus(binary, graph, stimmen, leerlauf=False):
    """One measurement under the lock; returns the dict the test prints. `leerlauf`: the idle voice (BK_KOSTEN_LEERLAUF=1)."""
    env = dict(os.environ, BK_KOSTEN_GRAPH=graph)
    if stimmen:
        env["BK_KOSTEN_STIMMEN"] = str(stimmen)
    if leerlauf:
        env["BK_KOSTEN_LEERLAUF"] = "1"
    schloss = os.environ.get("CYPHERDJ_ECHTZEIT_SCHLOSS", SCHLOSS_STANDARD)
    os.makedirs(os.path.dirname(schloss), exist_ok=True)
    with open(schloss, "a") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            out = subprocess.run([binary, "--ignored", "--nocapture", "--exact", "kosten_graph"], env=env,
                                 capture_output=True, text=True, check=True).stdout
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)
    for zeile in out.splitlines():
        if zeile.startswith("{") and '"p50_us"' in zeile:
            return json.loads(zeile)
    raise RuntimeError("no result line in test output:\n" + out)


# --- logic ----------------------------------------------------------------------------------------------------------------
def ruhig():
    return lade_last() <= LAST_VOR and not bau_laeuft()


def warte_auf_ruhe(frist):
    """True when a quiet moment came before `frist` (monotonic time)."""
    while True:
        if ruhig():
            return True
        if jetzt() >= frist:
            return False
        schlafe(5)


def messe_einmal(binary, graph, stimmen, modus, leerlauf=False):
    vor = lade_last()
    vor_ruhig = bau_laeuft() is False
    r = fuehre_aus(binary, graph, stimmen, leerlauf=True) if leerlauf else fuehre_aus(binary, graph, stimmen)
    nach = lade_last()
    ok = modus == "relativ" or (vor <= LAST_VOR and nach <= LAST_NACH and vor_ruhig and not bau_laeuft())
    r.update(load1_vor=vor, load1_nach=nach, modus=modus, verworfen=not ok)
    return r


def block_us(block):
    """Time of one block in microseconds (the real-time budget the cost is held against)."""
    return block / SR * 1e6


def zusammen(laeufe):
    gut = [r for r in laeufe if not r["verworfen"]]
    if not gut:
        return {"angenommen": 0}
    p99 = max(r["p99_us"] for r in gut)
    return {"angenommen": len(gut), "p50_us": statistics.median(r["p50_us"] for r in gut),
            "p99_us_max": p99, "p999_us_max": max(r["p999_us"] for r in gut),
            # the worst accepted p99 against the block time, the number the cost gate reads
            "anteil_p99": p99 / block_us(max(r["block"] for r in gut))}


def messe_leerlauf(binary, graph, stimmen, frist, spielend):
    """One run of the idle voice, or a "gemessen": False answer when no quiet moment came before `frist`. `spielend` is the summary of the playing runs."""
    if not warte_auf_ruhe(frist):
        return {"gemessen": False, "zu_teuer": True, "grund": "no quiet moment for the idle run"}
    r = messe_einmal(binary, graph, stimmen, "ruhig", leerlauf=True)
    out = {"p99_us": r["p99_us"], "p50_us": r["p50_us"], "schlaeft": bool(r.get("schlaeft")),
           "schlaf_nach_s": r.get("schlaf_nach_s"), "tauglich": r.get("tauglich"), "grund": r.get("grund"),
           "load1_vor": r["load1_vor"], "load1_nach": r["load1_nach"], "verworfen": r["verworfen"]}
    if spielend.get("p99_us_max"):
        out["verhaeltnis_p99"] = r["p99_us"] / spielend["p99_us_max"]
    out["zu_teuer"] = not out["schlaeft"] or out.get("verhaeltnis_p99", float("inf")) > LEERLAUF_ANTEIL
    return out


def exit_code(erg, max_anteil):
    """3 above `--max-anteil`, 4 when the idle voice misses, else 0. Writes the verdict keys into the summary `erg`."""
    erg["anteil_p99"] = erg["neu"].get("anteil_p99")
    code = 0
    if max_anteil is not None:
        erg["max_anteil"] = max_anteil
        # no accepted run means no number, which is no pass
        erg["ueber_grenze"] = erg["anteil_p99"] is None or erg["anteil_p99"] > max_anteil
        if erg["ueber_grenze"]:
            code = EXIT_GRENZE
    if code == 0 and "leerlauf" in erg and erg["leerlauf"]["zu_teuer"]:
        code = EXIT_LEERLAUF
    return code


def messe(binary, graph, stimmen, wiederholungen, warte_max, vergleich=None, melde=lambda r: None):
    frist = jetzt() + warte_max
    laeufe = []
    angenommen = 0
    while angenommen < wiederholungen:
        if not warte_auf_ruhe(frist):
            break
        r = messe_einmal(binary, graph, stimmen, "ruhig")
        melde(r)
        laeufe.append(r)
        angenommen += 0 if r["verworfen"] else 1
    if angenommen >= wiederholungen:
        return {"modus": "ruhig", "laeufe": laeufe, "neu": zusammen(laeufe)}
    # no quiet window: relative mode, old and new back to back under the same load
    rel = []
    alt = []
    for _ in range(wiederholungen):
        if vergleich:
            a = messe_einmal(binary, vergleich, stimmen, "relativ")
            melde(a)
            alt.append(a)
        n = messe_einmal(binary, graph, stimmen, "relativ")
        melde(n)
        rel.append(n)
    erg = {"modus": "relativ", "vorlaeufig": True, "laeufe": rel, "alt_laeufe": alt, "neu": zusammen(rel)}
    if alt:
        erg["alt"] = zusammen(alt)
        erg["verhaeltnis_p50"] = erg["neu"]["p50_us"] / erg["alt"]["p50_us"]
        erg["verhaeltnis_p99"] = erg["neu"]["p99_us_max"] / erg["alt"]["p99_us_max"]
    return erg


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--graph", required=True)
    ap.add_argument("--stimmen", type=int)
    ap.add_argument("--wiederholungen", type=int, default=5)
    ap.add_argument("--warte-max", type=float, default=1800)
    ap.add_argument("--vergleich")
    ap.add_argument("--binary")
    ap.add_argument("--aus")
    ap.add_argument("--max-anteil", type=float, help="exit 3 when the worst accepted p99 is above this fraction of the block time")
    ap.add_argument("--leerlauf", action="store_true", help="also measure the idle voice; exit 4 when it misses (see the module doc)")
    a = ap.parse_args(argv)
    binary = a.binary or finde_binary()
    erg = messe(binary, os.path.abspath(a.graph), a.stimmen, a.wiederholungen, a.warte_max,
                os.path.abspath(a.vergleich) if a.vergleich else None, melde=lambda r: print(json.dumps(r), flush=True))
    if a.leerlauf:
        erg["leerlauf"] = messe_leerlauf(binary, os.path.abspath(a.graph), a.stimmen, jetzt() + a.warte_max, erg["neu"])
    code = exit_code(erg, a.max_anteil)
    erg["governor"] = open("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor").read().strip() \
        if os.path.exists("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor") else None
    print(json.dumps({k: v for k, v in erg.items() if k not in ("laeufe", "alt_laeufe")}), flush=True)
    if a.aus:
        with open(a.aus, "w") as f:
            json.dump(erg, f, indent=1)
    return code


if __name__ == "__main__":
    sys.exit(main())
