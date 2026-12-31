#!/usr/bin/env python3
"""Builds djk/ui/presets/hoerbank_phrasen.json, the listening phrases of the Hoerbank (listening bench).

One phrase per genre and tonal role (bass, lead, pad, keys, pluck): notes at the genre's own tempo, 4 or 8 bars. The notes come from the
pattern tables of `preset_ohr_phrasen.py` (branch feat/preset-ohr, pure Python, no audio). This script is the one-off port: it reads that
module, writes the JSON and the page server only ever reads the JSON, so nothing at runtime depends on the branch.

    python3 djk/tools/hoerbank_phrasen_build.py              # source: git show feat/preset-ohr:djk/starter/preset_ohr_phrasen.py
    python3 djk/tools/hoerbank_phrasen_build.py --quelle F   # source: a local copy of preset_ohr_phrasen.py
    python3 djk/tools/hoerbank_phrasen_build.py --pruefen    # exit 1 when the committed JSON differs from what the source builds

Drums, percussion and fx are not in the table: they keep the starter-loop preview of vorhoeren_phrasen.json.
Note format in the JSON: [beat, midi, gate_beats, velocity 0..1].
"""
from __future__ import annotations

import argparse
import importlib
import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ZIEL = REPO / "djk" / "ui" / "presets" / "hoerbank_phrasen.json"
BRANCH_DATEI = "djk/starter/preset_ohr_phrasen.py"
ROLLEN = ("bass", "lead", "pad", "keys", "pluck")
LAENGE_MAX_S = 12.5   # 8 bars when they last at most this long, else 4 bars: a preview is a short loop, not a song
# The finer genre words play the notes of a relative at their own tempo.
RELATIVES = {"hard_techno": ("techno", 148.0), "schranz": ("techno", 155.0), "hypnotic": ("minimal", 132.0), "rave": ("breaks", 140.0),
             "dub": ("deep_house", 124.0), "jungle": ("dnb", 168.0)}
MINOR, MAJOR = (0, 3, 7), (0, 4, 7)
# The Jamaican and the band genres have no table in the source: their phrases are written here. Per genre the tempo, one chord per bar (root, intervals) and per role
# the figure of a bar, [beat, chord tone or semitones above the root, gate, velocity]. The bass leaves the one free, the chords sit on the offbeats.
OWN = {
    "reggae": {"bpm": 74.0, "bars": ((55, MINOR), (55, MINOR), (60, MINOR), (60, MINOR)),
               "bass": ((0.5, 0, 1.3, 0.9), (2.0, "third", 0.45, 0.8), (2.5, 7, 1.4, 0.85)), "chop": ((1.0, 0.15, 0.85), (3.0, 0.15, 0.85), (3.5, 0.15, 0.6)),
               "tune": (((0.0, 7, 0.9), (1.0, "third", 0.45), (1.5, 0, 1.2), (3.0, -2, 0.8)), ((0.5, 0, 0.45), (1.0, "third", 0.9), (2.0, 7, 1.8)))},
    "dancehall": {"bpm": 92.0, "bars": ((50, MINOR), (50, MINOR), (48, MAJOR), (50, MINOR)),
                  "bass": ((0.0, 0, 0.6, 0.9), (0.75, 0, 0.6, 0.8), (1.5, 7, 0.4, 0.8), (2.0, 0, 0.6, 0.85), (2.75, 10, 0.6, 0.8), (3.5, 7, 0.4, 0.8)),
                  "chop": ((0.75, 0.2, 0.8), (1.5, 0.2, 0.85), (2.75, 0.2, 0.8), (3.5, 0.2, 0.85)),
                  "tune": (((0.0, 0, 0.35), (0.75, "third", 0.35), (1.5, 7, 0.9), (3.0, "third", 0.45)), ((0.0, 7, 0.35), (0.75, "third", 0.35), (1.5, 0, 1.8)))},
    "ska": {"bpm": 126.0, "bars": ((58, MAJOR), (55, MINOR), (51, MAJOR), (53, MAJOR)),
            "bass": ((0.0, 0, 0.9, 0.9), (1.0, "third", 0.9, 0.8), (2.0, 7, 0.9, 0.85), (3.0, 9, 0.9, 0.8)),
            "chop": ((0.5, 0.2, 0.85), (1.5, 0.2, 0.85), (2.5, 0.2, 0.85), (3.5, 0.2, 0.85)),
            "tune": (((0.0, 0, 0.45), (0.5, "third", 0.45), (1.5, 7, 0.9), (3.0, "third", 0.45)), ((0.5, 7, 0.45), (1.0, 9, 0.45), (1.5, 7, 1.4)))},
    # straight eighths on the root, the flat seventh chord of the rock riff, a pentatonic answer
    "rock": {"bpm": 128.0, "bars": ((52, MAJOR), (52, MAJOR), (50, MAJOR), (57, MAJOR)),
             "bass": ((0.0, 0, 0.42, 0.95), (0.5, 0, 0.42, 0.75), (1.0, 0, 0.42, 0.85), (1.5, 0, 0.42, 0.75), (2.0, 0, 0.42, 0.9), (2.5, 0, 0.42, 0.75),
                      (3.0, 7, 0.42, 0.85), (3.5, 10, 0.42, 0.8)),
             "chop": ((0.0, 0.7, 0.95), (1.5, 0.35, 0.8), (2.5, 0.35, 0.75), (3.0, 0.8, 0.9)),
             "tune": (((0.0, 7, 0.45), (0.5, 10, 0.45), (1.0, 12, 1.4), (3.0, 10, 0.45), (3.5, 7, 0.45)), ((0.0, 5, 0.45), (0.5, 7, 1.4), (2.5, 3, 0.45), (3.0, 0, 0.9)))},
    # one, five, six, four with a pulse bass and a hook that repeats
    "pop": {"bpm": 116.0, "bars": ((48, MAJOR), (55, MAJOR), (57, MINOR), (53, MAJOR)),
            "bass": ((0.0, 0, 0.9, 0.9), (1.5, 0, 0.4, 0.75), (2.0, 0, 0.9, 0.85), (3.5, 12, 0.4, 0.75)),
            "chop": ((0.0, 0.45, 0.85), (1.5, 0.45, 0.75), (3.0, 0.45, 0.8)),
            "tune": (((0.5, 7, 0.45), (1.0, 7, 0.45), (1.5, "third", 0.9), (3.0, 0, 0.45)), ((0.5, 7, 0.45), (1.0, 7, 0.45), (1.5, 9, 0.9), (2.5, 7, 1.2)))},
    # swung: two five one six in B flat, a walking bass in quarters, comping on one and the swung and of two
    "jazz": {"bpm": 140.0, "bars": ((48, MINOR), (53, MAJOR), (58, MAJOR), (55, MINOR)),
             "bass": ((0.0, 0, 0.9, 0.85), (1.0, "third", 0.9, 0.7), (2.0, 7, 0.9, 0.8), (3.0, 11, 0.9, 0.7)),
             "chop": ((0.0, 0.3, 0.65), (1.667, 0.5, 0.75)),
             "tune": (((0.0, 7, 0.6), (0.667, 9, 0.3), (1.0, 7, 0.6), (1.667, "third", 0.9), (3.667, 2, 0.3)), ((0.0, 0, 1.2), (1.667, "third", 0.3), (2.0, 7, 0.6), (2.667, 10, 1.0)))},
    # a broken bass and chords pushed ahead of the beat over one minor vamp
    "nu_jazz": {"bpm": 122.0, "bars": ((57, MINOR), (57, MINOR), (50, MINOR), (52, MINOR)),
                "bass": ((0.0, 0, 0.5, 0.95), (0.75, 0, 0.2, 0.6), (1.75, 7, 0.5, 0.8), (2.5, 10, 0.4, 0.8), (3.25, 12, 0.3, 0.7)),
                "chop": ((0.75, 0.4, 0.8), (2.25, 0.25, 0.65), (3.5, 0.4, 0.75)),
                "tune": (((0.5, "third", 0.25), (0.75, 7, 0.7), (2.0, 10, 0.25), (2.25, 9, 1.2)), ((1.0, 14, 0.4), (1.75, 10, 0.4), (2.5, 7, 1.3)))},
}


def own_phrase(o: dict) -> dict:
    """The roles of one genre of OWN: bass E1 to D#2, chords from C#3, the tune from G4; keys play the chop, pluck the chop as single notes."""
    b = takte(o["bpm"])
    lift = lambda root, low: low + (root - low) % 12
    step = lambda tones, x: tones[1] if x == "third" else x
    out: dict[str, list] = {r: [] for r in ROLLEN}
    for bar in range(b):
        (root, tones), t = o["bars"][bar % len(o["bars"])], bar * 4.0
        low, mid, high = lift(root, 28), lift(root, 49), lift(root, 67)
        out["bass"] += [[t + at, low + step(tones, x), g, v] for at, x, g, v in o["bass"]]
        out["pad"] += [[t, mid + x, 3.88, 0.8] for x in (*tones, 12)]
        out["keys"] += [[t + at, mid + x, g, v] for at, g, v in o["chop"] for x in tones]
        out["pluck"] += [[t + at, mid + 12 + tones[n % 3], g, v] for n, (at, g, v) in enumerate(o["chop"])]
        out["lead"] += [[t + at, high + step(tones, x), g, 0.85] for at, x, g in o["tune"][bar % 2]]
    return {"bpm": o["bpm"], "takte": b, **{r: sorted(n, key=lambda e: (e[0], e[1])) for r, n in out.items()}}


def lade_modul(quelle: str | None):
    """The module loaded as a member of the repo's own package `starter` (it imports kernauswahl and its siblings) from a temp file."""
    if quelle:
        text = Path(quelle).read_text(encoding="utf-8")
    else:
        text = subprocess.run(["git", "show", f"feat/preset-ohr:{BRANCH_DATEI}"], cwd=REPO, check=True, capture_output=True, text=True).stdout
    tmp = Path(tempfile.mkdtemp(prefix="hoerbank_phrasen_"))
    datei = tmp / "preset_ohr_phrasen.py"
    datei.write_text(text, encoding="utf-8")
    sys.path.insert(0, str(REPO / "djk"))
    importlib.import_module("starter")
    spec = importlib.util.spec_from_file_location("starter.preset_ohr_phrasen", datei)
    m = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = m
    spec.loader.exec_module(m)
    return m, tmp


def schreibe(d: dict) -> str:
    """One line per role (its notes in a row) so that the file stays readable and small."""
    z = ["{", f' "_zweck": {json.dumps(d["_zweck"], ensure_ascii=False)},', ' "genres": {']
    gs = list(d["genres"].items())
    for gi, (g, v) in enumerate(gs):
        z.append(f'  "{g}": {{"bpm": {v["bpm"]}, "takte": {v["takte"]},')
        for ri, r in enumerate(ROLLEN):
            z.append(f'   "{r}": {json.dumps(v[r], separators=(",", ":"))}' + ("," if ri < len(ROLLEN) - 1 else ""))
        z.append("  }" + ("," if gi < len(gs) - 1 else ""))
    z += [" }", "}", ""]
    return "\n".join(z)


def takte(bpm: float) -> int:
    return 8 if 8 * 4 * 60.0 / bpm <= LAENGE_MAX_S else 4


def baue(m) -> dict:
    erzeuger = {"bass": lambda g, b, bpm: m.bass_notes(g, b, False, bpm), "lead": lambda g, b, _: m.lead_notes(g, b, False),
                "pad": lambda g, b, _: m.pad_notes(g, b, False), "keys": lambda g, b, _: m.keys_notes(g, b, False),
                "pluck": lambda g, b, _: m.pluck_notes(g, b, False)}
    genres = {}
    for g in m.GENRES:
        bpm = float(m.GENRE[g]["bpm"])
        b = takte(bpm)
        rollen = {}
        for r in ROLLEN:
            noten = [n for n in erzeuger[r](g, b, bpm) if n[0] < b * 4.0 - 1e-9]
            noten.sort(key=lambda n: (n[0], n[1]))
            if not noten:
                raise SystemExit(f"{g}/{r}: no notes")
            rollen[r] = [[round(n[0], 4), int(n[1]), round(min(n[2], b * 4.0 - n[0]), 4), round(float(n[3]), 3)] for n in noten]
        genres[g] = {"bpm": bpm, "takte": b, **rollen}
    genres |= {g: {**genres[like], "bpm": bpm} for g, (like, bpm) in RELATIVES.items()}
    genres |= {g: own_phrase(o) for g, o in OWN.items()}
    return {
        "_zweck": "Listening phrases of the Hoerbank: per genre the tempo, the bars and the notes [beat, midi, gate_beats, velocity 0..1] of the tonal roles. "
                  "GENERATED by djk/tools/hoerbank_phrasen_build.py from the pattern tables of preset_ohr_phrasen.py (branch feat/preset-ohr) and its own OWN table; "
                  "edit the script or the source, not this file.",
        "genres": genres,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--quelle", help="local copy of preset_ohr_phrasen.py (default: the file on branch feat/preset-ohr)")
    ap.add_argument("--pruefen", action="store_true", help="compare with the committed JSON, write nothing")
    a = ap.parse_args()
    m, tmp = lade_modul(a.quelle)
    try:
        text = schreibe(baue(m))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if a.pruefen:
        if not ZIEL.exists() or ZIEL.read_text(encoding="utf-8") != text:
            print("hoerbank_phrasen.json differs from what the source builds", file=sys.stderr)
            return 1
        return 0
    ZIEL.write_text(text, encoding="utf-8")
    print(f"wrote {ZIEL.relative_to(REPO)} ({len(text)} bytes, {len(json.loads(text)['genres'])} genres)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
