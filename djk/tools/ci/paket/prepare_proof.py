#!/usr/bin/env python3
"""prepare_proof.py DIR [--url URL]: prepare the tracks of one folder the way a person does, and report what came out.

ADD FOLDER with tracks (POST /quellen/dazu), PREPARE (POST /mediathek/vorbereiten) on every audio file, waits, and reads the track list
and the track store. Runs inside the machine the studio page runs on (the release check in a VM, a test container). Standard library only.
Prints "K key=value" lines: scan_phase, scan_new, scan_queued of the folder, and per file: <ext>_status (READY or the reason), <ext>_seconds, <ext>_bpm, <ext>_bar_one_s, <ext>_camelot,
<ext>_lufs, <ext>_deck_file_mb. Exit 0 when the folder was read and every file is READY, 1 otherwise.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

AUDIO = (".mp3", ".flac", ".wav")


def call(url: str, data=None):
    req = urllib.request.Request(url, data=None if data is None else json.dumps(data).encode(),
                                 headers={"content-type": "application/json", "x-djk-quelle": "andreas"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def slope(points) -> float:
    """Beats per second of a tempo map [[seconds, beat], ...] by least squares."""
    n = len(points)
    mx, my = sum(p[0] for p in points) / n, sum(p[1] for p in points) / n
    return sum((p[0] - mx) * (p[1] - my) for p in points) / sum((p[0] - mx) ** 2 for p in points)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", type=Path)
    ap.add_argument("--url", default="http://127.0.0.1:47300")
    ap.add_argument("--store", type=Path, default=Path.home() / "cypherdj/werke/bestand")
    a = ap.parse_args(argv)
    code, answer = call(f"{a.url}/quellen/dazu", {"name": "proof", "pfad": str(a.folder.resolve()), "art": "track"})
    scan = answer.get("einlesen") or {}
    print(f"ADD FOLDER {a.folder}: HTTP {code} {json.dumps(scan or answer)}", flush=True)
    t0 = time.monotonic()
    while code == 200 and scan.get("phase") not in ("fertig", "fehler") and time.monotonic() - t0 < 600:
        time.sleep(1)
        scan = call(f"{a.url}/quellen/einlesen")[1]
    print(f"K scan_phase={scan.get('phase')}")
    print(f"K scan_new={scan.get('neu')}")
    print(f"K scan_queued={scan.get('auftrag')}")
    ok = scan.get("phase") == "fertig"
    files = sorted(p for p in a.folder.iterdir() if p.suffix.lower() in AUDIO)
    for f in files:
        key = f.suffix.lower()[1:]
        mid = hashlib.sha256(f.read_bytes()).hexdigest()[:16]
        t0 = time.monotonic()
        code, answer = call(f"{a.url}/mediathek/vorbereiten", {"material_id": mid})
        print(f"PREPARE {f.name} ({mid}): HTTP {code} {json.dumps(answer)}", flush=True)
        while code in (200, 202) and answer.get("status") == "laeuft" and time.monotonic() - t0 < 1800:
            time.sleep(2)
            code, answer = call(f"{a.url}/mediathek/vorbereiten?material_id={mid}")
        seconds = time.monotonic() - t0
        if answer.get("status") not in ("neu", "vorhanden"):
            print(f"K {key}_status=FAILED {code} {json.dumps(answer)}", flush=True)
            ok = False
            continue
        rows = call(f"{a.url}/stoebern?typ=track")[1].get("treffer", [])
        status = next((str(r.get("status", "")).upper() for r in rows if r.get("material_id") == mid or r.get("laden_mid") == mid), "not listed")
        material = json.loads((a.store / mid / "material.json").read_text())
        version = sorted((a.store / mid / "fassungen").iterdir())[-1]
        render = json.loads((version / "fassung.json").read_text())
        points = material["tempo_karte_quelle"]
        deck = version / render["datei"]
        print(f"K {key}_status={status}")
        print(f"K {key}_seconds={seconds:.0f}")
        print(f"K {key}_bpm={60 * slope(points):.3f}")
        print(f"K {key}_bar_one_s={material['raster']['erster_schlag_quelle_s']}")
        print(f"K {key}_first_bar_beat={material['raster']['erste_eins_quell_beat']}")
        print(f"K {key}_camelot={material['tonart']['camelot']}")
        print(f"K {key}_lufs={material['lautheit_quelle']['lufs_integriert']}")
        print(f"K {key}_deck_file_mb={deck.stat().st_size / 1e6:.1f}" if deck.is_file() else f"K {key}_deck_file_mb=missing")
        print(f"K {key}_track_mb={sum(p.stat().st_size for p in (a.store / mid).rglob('*') if p.is_file()) / 1e6:.1f}")
        ok = ok and status == "READY" and deck.is_file()
    return 0 if ok and files else 1


if __name__ == "__main__":
    sys.exit(main())
