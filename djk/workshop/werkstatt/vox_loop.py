"""Takes of a vocal stem -> a loop of the loop library plus the words in loop frames (plan P3-vox, task 1).

Follows the rules of the reference roh_loop.py: the library grid is fixed at 128 BPM = 22500 frames per beat at 48 kHz; each take is
normalised to a peak of --spitze-db (-3 dBFS) after 10 ms fades; a tempo factor f is applied with `rubberband -q -3 -T f` (pitch kept).
A take runs from a bar (takt, from 1) on; one that runs past the loop end is cut there with a 10 ms fade; overlapping takes are summed
and the overlap is reported. The loop is built in a temp folder and renamed into place, so no half-written folder stays.
`--worte` is the transcript of werkstatt.worte; the words inside a take go to worte.json in frames of loop.f32 (before any `versatz`):
frame = (t - take_start) / dehnen * 48000 + (takt - 1) * 4 * 22500.
Call: python -m werkstatt.vox_loop --quelle WAV [--worte JSON] --loops DIR --name N --beats B --take von:bis:takt[:dehnen] ...
      [--spitze-db -3] [--dehner rubberband|attrappe]   (attrappe stretches by linear resampling: tests without rubberband)
stdout: one JSON line {status: 'ok', loop, beats, takes, worte, ueberlappung} or {status: 'fehler', grund, text}."""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

import numpy as np

from werkstatt.worte import sha256_datei

SR = 48000
BPM = 128
BEAT = 22500
FADE_S = 0.01
NAME = re.compile(r"^[a-z0-9_-]{1,32}$")
BEATS = (4, 8, 16, 32)


class VoxFehler(Exception):
    def __init__(self, grund, text):
        super().__init__(text)
        self.grund = grund
        self.text = text


def parse_take(z):
    t = z.split(":")
    if len(t) not in (3, 4):
        raise VoxFehler("take_ungueltig", f"take {z!r}: expected von:bis:takt[:dehnen]")
    try:
        von, bis, takt = float(t[0]), float(t[1]), int(t[2])
        dehnen = float(t[3]) if len(t) == 4 else 1.0
    except ValueError:
        raise VoxFehler("take_ungueltig", f"take {z!r}: numbers expected")
    if not (0 <= von < bis) or takt < 1 or not (0.5 <= dehnen <= 2.0):
        raise VoxFehler("take_ungueltig", f"take {z!r}: need 0 <= von < bis, takt >= 1, dehnen 0.5..2")
    return {"von": von, "bis": bis, "takt": takt, "dehnen": dehnen}


def dehne_attrappe(seg, f):
    n = max(1, int(round(len(seg) / f)))
    xs = np.linspace(0, len(seg) - 1, n)
    return np.stack([np.interp(xs, np.arange(len(seg)), seg[:, c]) for c in range(seg.shape[1])], 1).astype(np.float32)


def dehne_rubberband(seg, f):
    import soundfile as sf
    with tempfile.TemporaryDirectory() as t:
        sf.write(f"{t}/i.wav", seg, SR)
        r = subprocess.run(["rubberband", "-q", "-3", "-T", str(f), f"{t}/i.wav", f"{t}/o.wav"], capture_output=True, text=True)
        if r.returncode != 0:
            raise VoxFehler("dehnen_fehlt", f"rubberband failed: {r.stderr.strip()[:200]}")
        out, _ = sf.read(f"{t}/o.wav", dtype="float32", always_2d=True)
    return out


def lade_stereo(pfad):
    import soundfile as sf
    x, sr = sf.read(str(pfad), dtype="float32", always_2d=True)
    if x.shape[1] == 1:
        x = np.repeat(x, 2, 1)
    x = x[:, :2]
    if sr != SR:
        import soxr
        x = soxr.resample(x, sr, SR).astype(np.float32)
    return x


def baue(quelle, loops, name, beats, takes, worte=None, spitze_db=-3.0, dehner="rubberband", vor_umbenennen=None):
    """Build the loop folder. `worte` is the parsed worte.json of werkstatt.worte or None. `vor_umbenennen` is a test hook."""
    if not NAME.match(name):
        raise VoxFehler("argument_ungueltig", f"name {name!r} must match [a-z0-9_-]{{1,32}}")
    if beats not in BEATS:
        raise VoxFehler("argument_ungueltig", f"beats must be one of {BEATS}")
    if not takes:
        raise VoxFehler("take_ungueltig", "at least one take is needed")
    ziel = Path(loops) / name
    if ziel.exists():
        raise VoxFehler("loop_vorhanden", f"the loop {name} exists already")
    frames = beats * BEAT
    for t in takes:
        if t["takt"] > beats // 4:
            raise VoxFehler("take_ungueltig", f"takt {t['takt']} is beyond the {beats // 4} bars of the loop")
    x = lade_stereo(quelle)
    stretch = dehne_rubberband if dehner == "rubberband" else dehne_attrappe
    out = np.zeros((frames, 2), np.float32)
    belegt = np.zeros(frames, bool)
    ueberlappung = 0
    wort_aus = []
    fade = int(FADE_S * SR)
    for t in takes:
        seg = x[int(t["von"] * SR):int(t["bis"] * SR)]
        if len(seg) < 2 * fade or not np.abs(seg).max() > 0:
            raise VoxFehler("take_ungueltig", f"take {t['von']}-{t['bis']} is empty, silent or shorter than 20 ms")
        if t["dehnen"] != 1.0:
            seg = stretch(seg, t["dehnen"])
        p = (t["takt"] - 1) * 4 * BEAT
        n = min(len(seg), frames - p)
        if not np.abs(seg[:n]).max() > 0:
            raise VoxFehler("take_ungueltig", f"take {t['von']}-{t['bis']} is silent inside the loop")
        env = np.ones(len(seg))
        env[:fade] = np.linspace(0, 1, fade)
        env[n - fade:n] = np.minimum(env[n - fade:n], np.linspace(1, 0, fade))   # the end of the take, or of the loop where it is cut
        seg = seg * env[:, None]
        seg = seg * (10 ** (spitze_db / 20) / np.abs(seg[:n]).max())
        ueberlappung += int(belegt[p:p + n].sum())
        out[p:p + n] += seg[:n]
        belegt[p:p + n] = True
        for w in (worte or {}).get("woerter", []):
            if w["start"] >= t["von"] and w["start"] < t["bis"]:
                v = int(round((w["start"] - t["von"]) / t["dehnen"] * SR)) + p
                b = int(round((min(w["ende"], t["bis"]) - t["von"]) / t["dehnen"] * SR)) + p
                if v < p + n:
                    wort_aus.append({"wort": w["wort"], "von": v, "bis": min(max(b, v + 1), p + n), "p": w["p"], "zweifel": w["zweifel"]})
    sha = (worte or {}).get("quelle", {}).get("sha256") or sha256_datei(quelle)
    Path(loops).mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix=f".{name}.tmp", dir=loops))
    try:
        out.astype("<f4").tofile(tmp / "loop.f32")
        (tmp / "loop.json").write_text(json.dumps({
            "schema": 1, "name": name, "beats": beats, "bpm": BPM, "frames": frames, "datei": "loop.f32", "quelle": "cypher",
            "erstellt": date.today().isoformat(),
            "herkunft": {"art": "vox", "quelle_sha256": sha, "takes": takes}}))
        (tmp / "worte.json").write_text(json.dumps({"schema": 1, "art": "loop_worte", "quelle_sha256": sha, "woerter": wort_aus}, ensure_ascii=False))
        if vor_umbenennen:
            vor_umbenennen(tmp)
        if ziel.exists():
            raise VoxFehler("loop_vorhanden", f"the loop {name} exists already")
        os.rename(tmp, ziel)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return {"status": "ok", "loop": name, "beats": beats, "takes": len(takes), "worte": len(wort_aus), "ueberlappung": ueberlappung}


def main(argv=None, vor_umbenennen=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--quelle", required=True)
    ap.add_argument("--worte")
    ap.add_argument("--loops", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--beats", type=int, required=True)
    ap.add_argument("--take", action="append", default=[])
    ap.add_argument("--spitze-db", type=float, default=-3.0)
    ap.add_argument("--dehner", choices=("rubberband", "attrappe"), default="rubberband")
    a = ap.parse_args(argv)
    try:
        if not Path(a.quelle).is_file():
            raise VoxFehler("quelle_fehlt", f"no such file: {a.quelle}")
        worte = json.loads(Path(a.worte).read_text()) if a.worte else None
        r = baue(a.quelle, a.loops, a.name, a.beats, [parse_take(z) for z in a.take], worte, a.spitze_db, a.dehner, vor_umbenennen)
        code = 0
    except VoxFehler as e:
        r, code = {"status": "fehler", "grund": e.grund, "text": e.text}, 1
    except Exception as e:
        r, code = {"status": "fehler", "grund": "vox_fehler", "text": f"{type(e).__name__}: {e}"}, 1
    sys.stdout.write(json.dumps(r, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return code


if __name__ == "__main__":
    sys.exit(main())
