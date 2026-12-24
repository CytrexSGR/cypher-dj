#!/usr/bin/env python3
"""BREED for Surge presets (presets/surge_breed.ts calls it): one job as JSON on stdin, one JSON line out.

Two kept presets give a child: the first one's oscillators and mixer, whole blocks of shape (filter, envelopes, modulation) from the
second, the effects from either. Parents are first loaded and saved by Surge, so both sides are of the same patch revision. Every
parent, known sound and child is measured on the same note (surge_features.py); a child that is silent, never ends, lies outside what
the parents measure or too close to a sound that exists is left out. The rest get the role their sound has and are levelled into
their state (surge_render.py: the loudness of the bench phrase of that role, the peak ceiling over held notes, a chord and the whole
keyboard), so what is heard on the bench is what is kept.

Job: {clap, data (Surge's data folder), home (a folder Surge may write to), cache? (measures by patch), out (folder for the children),
      parents: [{path (.fxp), role?}], known: [path], count, seed, threads (1..4), phrases: {role: {bpm, beats, noten, halte}},
      target_lufs, ceiling_dbfs, budget_s?, ffmpeg?}
Answer: {"ok": true, children: [{file, a, b, near, role, sub, word, distance, volume, lufs, peak_db}], tried, clean, min_distance,
      seconds, short?} or {"ok": false, grund, text}. a, b, near are indexes into parents; a child's distance is to the closest sound
      that existed before it. short is there when fewer children came than asked for and says why: "time" (the budget is used up) or
      "nothing_new" (no cross is left that gives a new sound)."""
import hashlib
import itertools
import json
import multiprocessing
import os
import random
import struct
import sys
import time
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")   # one process per core already
os.environ.setdefault("OMP_NUM_THREADS", "1")
sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np   # noqa: E402

import surge_sound as klang                   # noqa: E402
import surge_features as sf    # noqa: E402
import surge_render as sr      # noqa: E402

TAKES = 3                      # renders of every sound
VELOCITY = 0.8
TAIL_S = 10.0                  # a child still above -60 dBFS this long after note off never ends
MIN_APART, MAX_APART = 3.0, 5.2   # dB per band a child keeps from everything known; the upper one is what neighbouring factory patches have
ROUND, SPARE = 12, 3           # children measured at once; further candidates the ceiling may take out (at least)
LEVEL_SHARE = 0.25             # of the budget: what levelling one child is reckoned to take while none was levelled
KNOWN_SHARE = 0.2              # of the budget, for measuring known sounds that are not cached yet
MIN_LUFS = -30.0               # a child the ceiling holds further down cannot be judged next to the others
BUDGET_S = 45.0                # no further work is started after this; a run has to be over within a minute
GRACE_S = 8.0                  # what is running then may take this much longer
CACHE_VERSION, CACHE_STEP = 1, 8


# --- the plugin, one per process of the pool ---------------------------------------------------------------------------------------
_CFG: dict = {}
_SURGE = None


def _start(cfg: dict) -> None:
    global _CFG
    _CFG = cfg


def _surge() -> sr.Surge:
    global _SURGE
    if _SURGE is None:
        _SURGE = sr.Surge(_CFG["clap"], _CFG["data"], os.path.join(_CFG["home"], str(os.getpid())))
    return _SURGE


def _upgrade(patch: bytes):
    try:
        s = _surge()
        s.h.load(patch, sr.WIRT_TEMPO)
        return s.h.save()
    except Exception as e:                      # a patch Surge will not take is no parent
        print(f"upgrade: {e}", file=sys.stderr)
        return None


def _measure(patch: bytes):
    try:
        s, takes = _surge(), []
        held = int(sf.HOLD_S * sf.RATE)
        for _ in range(TAKES):
            s.h.load(patch, sr.WIRT_TEMPO)
            left, right = s.h.process(int(sf.TOTAL_S * sf.RATE), [(0, "on", sf.NOTE, VELOCITY), (held, "off", sf.NOTE, 0.0)], tempo=sr.WIRT_TEMPO)
            if not np.isfinite(sr.spitze_von((left, right))):
                return None
            takes.append(sf.analyse(left, right))
        median = lambda values: float(np.median(values))
        return {"takes": [t["timbre"] for t in takes], "health": [median([t["health"][k] for t in takes]) for k in range(5)],
                "role": {k: median([t["role"][k] for t in takes]) for k in takes[0]["role"]},
                "peak_db": max(t["peak_db"] for t in takes)}
    except Exception as e:
        print(f"measure: {e}", file=sys.stderr)
        return None


def _peak(item) -> float:
    return _surge().peak(*item)


def _phrase(item):
    return _surge().phrase(*item)


def _ends(patch: bytes) -> bool:
    """Whether a note of one second is below -60 dBFS TAIL_S after it was let go."""
    s = _surge()
    s.h.load(patch, sr.WIRT_TEMPO)
    left, right = s.h.process(int((1 + TAIL_S) * sf.RATE), [(0, "on", sf.NOTE, VELOCITY), (sf.RATE, "off", sf.NOTE, 0.0)], tempo=sr.WIRT_TEMPO)
    return sr.db(sr.spitze_von((left[-sf.RATE // 2:], right[-sf.RATE // 2:]))) <= -60


class Farm(sr.Surge):
    """The renders of one patch spread over the processes, so one child is done after the other and each as soon as it can be:
    what sr.pegle asks of a Surge, without a plugin in this process."""

    def __init__(self, pool, end: float):
        self.pool, self.end = pool, end

    def _get(self, running):
        return running.get(max(0.05, self.end - time.monotonic()))

    def phrase(self, patch: bytes, job: dict, loops: int):
        return self._get(self.pool.apply_async(_phrase, ((patch, job, loops),)))

    def peaks(self, patch: bytes, probes: list) -> list:
        return self._get(self.pool.map_async(_peak, [(patch, p) for p in probes], chunksize=2))

    def ends(self, patch: bytes) -> bool:
        return self._get(self.pool.apply_async(_ends, (patch,)))


class Lab:
    """Surge in a pool of processes. A run that hangs ends with a refusal, not with a hanging process."""

    def __init__(self, job: dict, threads: int):
        self.end = time.monotonic() + float(job.get("budget_s", BUDGET_S)) + GRACE_S
        cfg = {k: job[k] for k in ("clap", "data", "home")}
        if not os.path.isfile(cfg["clap"]):
            raise sr.Abgelehnt("surge_fehlt", f"Surge XT (CLAP) is not installed: {cfg['clap']}")
        self.pool = multiprocessing.get_context("fork").Pool(threads, _start, (cfg,))

    def _run(self, work, items: list) -> list:
        try:
            return self.pool.map_async(work, items, chunksize=1).get(max(1.0, self.end - time.monotonic()))
        except multiprocessing.TimeoutError:
            raise sr.Abgelehnt("breed_too_slow", "Surge did not finish in time: the computer is busy or a patch hangs") from None

    def upgrade(self, patches: list) -> list:
        return self._run(_upgrade, patches)

    def measure(self, patches: list) -> list:
        return self._run(_measure, patches)

    def level(self, items: list, job: dict) -> list:
        """A child that is not done when the time is up is None; the others are kept."""
        limits = {"ziel_lufs": job["target_lufs"], "spitze_dbfs": job["ceiling_dbfs"], "min_lufs": MIN_LUFS, "ffmpeg": job.get("ffmpeg") or ["ffmpeg"]}
        farm, out = Farm(self.pool, self.end), []
        for patch, phrase in items:
            try:
                done, report = sr.pegle(farm, patch, {**phrase, **limits})
                out.append((done, report) if farm.ends(done) else None)
            except multiprocessing.TimeoutError:
                out.append(None)
            except Exception as e:                  # silent or refused: no child
                print(f"level: {e}", file=sys.stderr)
                out.append(None)
        return out


# --- measures of parents and known sounds, kept between runs ----------------------------------------------------------------------
def _cache_file(job: dict, patch: bytes):
    if not job.get("cache"):
        return None
    try:
        stat = os.stat(job.get("clap", ""))
        plugin = f"{stat.st_size}-{stat.st_mtime_ns}"
    except OSError:
        plugin = "none"
    key = hashlib.sha256(f"{CACHE_VERSION}/{sf.NOTE}/{TAKES}/{sf.FEATURES}/{plugin}/".encode() + patch).hexdigest()
    return Path(job["cache"]) / f"{key}.json"


def _remember(job: dict, patch: bytes, s) -> None:
    f = _cache_file(job, patch)
    if f is not None and s is not None:
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps({**s, "takes": [[round(float(v), 3) for v in t] for t in s["takes"]]}))


def measured(job: dict, lab, patches: list, rendered: list, in_time=lambda: True) -> list:
    """The sounds of `patches`; `rendered` is what is actually played for each (the upgraded parent). Cached by the patch. What is
    not cached and no longer in time stays None."""
    out, missing = [None] * len(patches), []
    for i, patch in enumerate(patches):
        f = _cache_file(job, patch)
        try:
            s = json.loads(f.read_text())
            out[i] = {**s, "takes": [np.array(t) for t in s["takes"]]}
        except (AttributeError, OSError, ValueError, KeyError):
            missing.append(i)
    for at in range(0, len(missing), CACHE_STEP):         # kept as they come: many known sounds take more than one run
        if not in_time():
            break
        step = missing[at:at + CACHE_STEP]
        for i, s in zip(step, lab.measure([rendered[i] for i in step])):
            out[i] = s
            _remember(job, patches[i], s)
    return out


# --- the run ------------------------------------------------------------------------------------------------------------------------
def read_patch(path: str):
    try:
        return sr.lies_patch(path)
    except sr.Abgelehnt:
        return None


def recipes(n: int, rng: random.Random) -> list:
    """(first parent, second parent, blocks taken from the second) in the order they are tried: every other one takes the whole
    shape, the others some of its blocks; with and without the second one's effects."""
    pairs = list(itertools.permutations(range(n), 2))
    parts = [set(c) for k in (1, 2) for c in itertools.combinations(sf.SHAPE, k)]
    whole = [(a, b, set(sf.SHAPE) | fx) for a, b in pairs for fx in (set(), {"fx"})]
    some = [(a, b, p | fx) for a, b in pairs for p in parts for fx in (set(), {"fx"})]
    rng.shuffle(whole)
    rng.shuffle(some)
    return [r for two in itertools.zip_longest(whole, some) for r in two if r is not None]


def healthy(s, bounds) -> bool:
    return s is not None and s["peak_db"] > -60 and all(lo <= v <= hi for v, (lo, hi) in zip(s["health"], bounds))


def breed(job: dict, lab, clock=time.monotonic) -> dict:
    t0, budget = clock(), float(job.get("budget_s", BUDGET_S))
    count, threads = int(job["count"]), max(1, min(4, int(job.get("threads", 4))))
    read = [(i, read_patch(p["path"]), p.get("role")) for i, p in enumerate(job["parents"])]
    read = [r for r in read if r[1] is not None]
    upgraded = lab.upgrade([r[1] for r in read]) if read else []
    read = [(i, patch, role, new) for (i, patch, role), new in zip(read, upgraded) if new is not None]
    sounds = measured(job, lab, [r[1] for r in read], [r[3] for r in read])
    parents = [(i, new, role, s) for (i, _, role, new), s in zip(read, sounds) if s is not None]
    if len(parents) < 3:
        raise sr.Abgelehnt("parents_unusable", f"only {len(parents)} of the {len(job['parents'])} parents can be read and played by Surge")
    others = [p for p in (read_patch(path) for path in job.get("known", [])) if p is not None]
    # known sounds not measured yet get a share of the time; the rest catch up in the next run (the same state is left out anyway)
    until = clock() + KNOWN_SHARE * budget
    known = [s for s in measured(job, lab, others, others, lambda: clock() < until) if s is not None]
    heard = [p[3] for p in parents]
    nearest = [min(sf.distance(a, b) for b in heard if b is not a) for a in heard]
    apart = min(MAX_APART, max(MIN_APART, float(np.median(nearest))))
    bounds = []
    for k in range(5):
        v = [s["health"][k] for s in heard]
        extra = 0.1 * float(np.percentile(v, 95) - np.percentile(v, 5))
        bounds.append((min(v) - extra, max(v) + extra))

    existing = heard + known
    states = {sr.ohne_volume(p) for p in [x[1] for x in parents] + others}
    todo = recipes(len(parents), random.Random(job.get("seed", 1)))
    found, tried, clean, used, searched = [], 0, 0, 0, 0.0
    wanted = count + max(SPARE, count // 2)

    def search(limit: int) -> None:
        """The next crosses of `todo`, measured at once; what is healthy and new joins `found`, up to `limit` entries."""
        nonlocal tried, clean, used, searched
        began = clock()
        batch, size = [], max(threads, min(ROUND, 2 * (limit - len(found))))
        while used < len(todo) and len(batch) < size:
            a, b, take = todo[used]
            used += 1
            child = sf.cross(parents[a][1], parents[b][1], take)
            state = sr.ohne_volume(child)
            if state not in states:
                states.add(state)
                batch.append((a, b, child))
        tried += len(batch)
        for (a, b, child), s in zip(batch, lab.measure([c for _, _, c in batch]) if batch else []):
            if not healthy(s, bounds):
                continue
            clean += 1
            if len(found) >= limit or any(sf.too_close(s, k, apart) for k in existing):
                continue
            near = min(range(len(parents)), key=lambda i: sf.distance(s, heard[i]))
            role, sub = sf.role_of(s["role"], sf.is_mono(child), parents[near][2])
            found.append({"patch": child, "sound": s, "a": parents[a][0],"b": parents[b][0], "near": parents[near][0], "role": role, "sub": sub,
                          "word": sf.word_of(s["role"]["centroid_hz"], s["role"]["side_db"]),
                          "distance": round(min(sf.distance(s, k) for k in existing), 2)})
            existing.append(s)
        searched = clock() - began

    # the search gets the first part of the time; without a single child it goes on a little longer
    while used < len(todo) and len(found) < wanted and clock() - t0 < (0.35 if found else 0.6) * budget:
        search(wanted)

    out = Path(job["out"])
    out.mkdir(parents=True, exist_ok=True)
    children, at, last, short = [], 0, 0.0, None
    # one child after the other; with none left to level the search goes on while the time holds one more batch and one more child
    while len(children) < count:
        left = budget - (clock() - t0)
        if at >= len(found):
            if used >= len(todo):
                short = "nothing_new"
                break
            if left < searched + (last or LEVEL_SHARE * budget):
                short = "time"
                break
            try:
                search(at + count - len(children) + SPARE)
            except sr.Abgelehnt as e:                 # the plugin ran into the hard end: what there is stays
                if e.grund != "breed_too_slow" or not children:
                    raise
                short = "time"
                break
            continue
        if children and left < last:                  # a child is only started when one more like the last still fits
            short = "time"
            break
        c = found[at]                                 # every process working on this one
        at += 1
        began = clock()
        (r,) = lab.level([(c["patch"], job["phrases"][c["role"]])], job)
        if r is None:
            continue
        patch, report = r
        if report["lufs"] is None or report["lufs"] < MIN_LUFS or report["spitze_db"] > job["ceiling_dbfs"] + 0.3:
            continue
        file = out / f"child-{len(children):02d}.fxp"
        file.write_bytes(klang.fxp_bauen(patch, "bred"))
        _remember(job, patch, c["sound"])             # the level does not change the measures: the next run knows this draft at once
        children.append({**{k: c[k] for k in ("a", "b", "near", "role", "sub", "word", "distance")}, "file": str(file),
                         "volume": report["volume"], "lufs": report["lufs"], "peak_db": report["spitze_db"]})
        last = clock() - began
    if not children and short == "time":                # not "nothing new": the computer was too slow to say
        raise sr.Abgelehnt("breed_too_slow", "no child was ready in time, the computer is busy: press BREED again, what was measured is kept")
    return {"children": children, "tried": tried, "clean": clean, "min_distance": round(apart, 2), "seconds": round(clock() - t0, 1),
            **({"short": short} if short else {})}


def main() -> int:
    answer_fd = os.dup(1)
    os.dup2(2, 1)                                # anything the plugin prints goes to stderr, stdout carries the answer alone
    lab = None
    try:
        job = json.loads(sys.stdin.buffer.read())
        lab = Lab(job, max(1, min(4, int(job.get("threads", 4)))))
        answer = {"ok": True, **breed(job, lab)}
    except sr.Abgelehnt as e:
        answer = {"ok": False, "grund": e.grund, "text": e.text}
    except (Exception, struct.error) as e:       # every failure is an answer, not a traceback
        answer = {"ok": False, "grund": "render_fehlgeschlagen", "text": f"{type(e).__name__}: {e}"}
    if lab is not None:
        lab.pool.terminate()                     # the plugin's own teardown is not needed and can hang
    os.write(answer_fd, (json.dumps(answer) + "\n").encode())
    sys.stdout.flush()
    os._exit(0 if answer["ok"] else 1)


if __name__ == "__main__":
    main()
