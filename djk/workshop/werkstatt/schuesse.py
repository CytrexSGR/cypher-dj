"""Pad shots (spec 3.7, INTERFACES §13.1, §13.2): cut a piece of a version into `schuesse/<nr>.f32` and list it in `fassung.json`.

The shot is read from what sounds in the version (`basis.f32`, or the sum of the four stems in the deck's order, drums, bass, vocals,
other, float32 as the deck adds them), starting at the frame of the source beat (`erster_schlag_frame + q * 60 / basis_bpm * 48000`,
rounded half away from zero as the core does), with a 5 ms cosine fade in and out, at most 60 s, at most 16 shots per version.
File and list entry are written atomically (temporary file, fsync, rename); the number is the lowest free one from 1.
A sealed version (folder 0555, INTERFACES §13.1) is opened for this one write and sealed again afterwards.
A shot cut at a version that a newer one on the same base track has replaced (deck stems) is written into that newest one too, so it is still
there after the next load.

Call: python -m werkstatt.schuesse --bestand B --material-id M --bpm 128 --fassung 1 --von-beat 8 --beats 1
-> one JSON line {status, nr, frames, ...}, exit code 1 with {status: fehler, grund} when the cut is refused."""
import argparse
import contextlib
import fcntl
import hashlib
import json
import math
import os
import re
import stat
import sys
from pathlib import Path

import numpy as np

from .inventory import fassung_name, fassungen_von, fsync_pfad, lies_json, schreibe_json
from .contract import pruefe

RATE = 48000
FADE_FRAMES = 240          # 5 ms at 48 kHz
HOECHSTENS_S = 60.0
HOECHSTENS_JE_FASSUNG = 16
STEMS = ("drums", "bass", "vocals", "other")   # the deck's summing order
MATERIAL_ID = re.compile(r"^[0-9a-f]{16}$")


def _runde(x):
    """Round half away from zero (std::llround), as the core turns a beat into a frame."""
    return int(math.floor(x + 0.5)) if x >= 0 else -int(math.floor(-x + 0.5))


@contextlib.contextmanager
def _schreibbar(pfad):
    """The folder is writable inside the block; its old mode comes back afterwards, also after an error."""
    alt = os.stat(pfad).st_mode & 0o7777
    if alt & 0o200:
        yield
        return
    os.chmod(pfad, alt | 0o200)
    try:
        yield
    finally:
        os.chmod(pfad, alt)


@contextlib.contextmanager
def sperre(material_ordner):
    """One writer of shot lists at a time per material: two clicks must not take the same number, and a new version takes over a list that holds
    still. The lock sits on the folder itself, so it writes nothing into a store that is only read."""
    fd = os.open(material_ordner, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def _quellen(ordner, fj):
    """[(path, frames)] of the files that sound: the four stems in the deck's order, or the base file."""
    if fj["analyse_quelle"] == "stems":
        return [(ordner / fj["stems"][n]["datei"], fj["stems"][n]["frames"]) for n in STEMS]
    return [(ordner / fj["datei"], fj["frames"])]


def _lies_abschnitt(pfad, frames_gesamt, f0, n):
    """n stereo frames from frame f0 as float32 (N, 2); only that slice is read."""
    if os.path.getsize(pfad) != frames_gesamt * 8:
        raise ValueError(f"{pfad.name}: Dateigröße passt nicht zu frames {frames_gesamt}")
    m = np.memmap(pfad, dtype="<f4", mode="r", shape=(frames_gesamt, 2))
    try:
        return np.array(m[f0:f0 + n], dtype=np.float32)
    finally:
        del m


def _blende(x):
    """5 ms cosine fade in and out in place; each fade is at most half the shot."""
    n = min(FADE_FRAMES, x.shape[0] // 2)
    if n < 1:
        return
    rampe = (0.5 * (1.0 - np.cos(np.pi * np.arange(n) / n))).astype(np.float32)
    x[:n] *= rampe[:, None]
    x[-n:] *= rampe[::-1][:, None]


def _pruefe_ort(material_id, basis_bpm, fassung):
    if not MATERIAL_ID.match(str(material_id)):
        raise ValueError(f"material_id {material_id!r}: kein Material-Name (16 Hex-Zeichen)")
    if not isinstance(fassung, int) or isinstance(fassung, bool) or fassung < 1:
        raise ValueError(f"fassung {fassung!r}: ganze Zahl ab 1 verlangt")
    if not math.isfinite(basis_bpm) or basis_bpm <= 0:
        raise ValueError(f"basis_bpm {basis_bpm!r}: verlangt wird eine endliche Zahl über 0")


def _neueste_danach(bestand, material_id, fj):
    """(folder, fassung.json) of the newest version after `fj` on the same basis, when it plays the same base track; else None."""
    neuer = [(r, p) for bpm, r, p in fassungen_von(Path(bestand) / material_id) if abs(bpm - fj["basis_bpm"]) < 1e-9 and r > fj["fassung"]]
    if not neuer:
        return None
    ordner = max(neuer)[1]
    dort = lies_json(ordner / "fassung.json")
    return (ordner, dort) if dort["sha256"] == fj["sha256"] else None


def _mit_eintrag(fj, eintrag):
    neu = dict(fj, schuesse=sorted(fj["schuesse"] + [eintrag], key=lambda e: e["nr"]))
    pruefe("fassung.schema.json", neu)
    return neu


def schneide_eintrag(bestand, material_id, basis_bpm, fassung, von_beat, laenge_beats, versatz_frames=0):
    """Cuts one shot and returns its list entry. `versatz_frames` is the deck's grid offset (frames, default 0)."""
    _pruefe_ort(material_id, basis_bpm, fassung)
    von_beat, laenge_beats = float(von_beat), float(laenge_beats)
    if not (math.isfinite(von_beat) and von_beat >= 0.0):
        raise ValueError(f"von_beat {von_beat}: verlangt wird eine endliche Zahl ab 0")
    if not (math.isfinite(laenge_beats) and laenge_beats > 0.0):
        raise ValueError(f"laenge_beats {laenge_beats}: verlangt wird eine endliche Zahl über 0")
    ordner = Path(bestand) / material_id / "fassungen" / fassung_name(basis_bpm, fassung)
    if not (ordner / "fassung.json").is_file():
        raise FileNotFoundError(f"{material_id}/{ordner.name}: Fassung nicht im Bestand")
    with sperre(Path(bestand) / material_id):
        fj = lies_json(ordner / "fassung.json")
        if abs(float(fj["basis_bpm"]) - basis_bpm) > 1e-6 or fj["fassung"] != fassung:
            raise ValueError(f"{ordner.name}: fassung.json nennt {fj['basis_bpm']} bpm, Fassung {fj['fassung']}")
        fpb = 60.0 / float(fj["basis_bpm"]) * RATE
        f0 = fj["erster_schlag_frame"] + _runde(von_beat * fpb) + int(versatz_frames)
        n = _runde(laenge_beats * fpb)
        if n < 1:
            raise ValueError(f"laenge_beats {laenge_beats}: weniger als ein Frame")
        if n > HOECHSTENS_S * RATE:
            raise ValueError(f"Schuss von {n / RATE:.2f} s: höchstens {HOECHSTENS_S:.0f} s")
        if f0 < 0 or f0 + n > fj["frames"]:
            raise ValueError(f"Schnitt Frame {f0} bis {f0 + n} liegt über dem Ende der Fassung ({fj['frames']} Frames) oder davor")
        if len(fj["schuesse"]) >= HOECHSTENS_JE_FASSUNG:
            raise ValueError(f"{ordner.name} hat schon {HOECHSTENS_JE_FASSUNG} Schüsse (Höchstzahl)")
        belegt = {e["nr"] for e in fj["schuesse"]}
        auch = _neueste_danach(bestand, material_id, fj)
        dort = {e["nr"] for e in auch[1]["schuesse"]} if auch else set()
        # the same number in both versions where one is free, so a pad keeps finding the shot after the next load
        frei = [i for i in range(1, HOECHSTENS_JE_FASSUNG + 1) if i not in belegt]
        nr = next((i for i in frei if i not in dort), frei[0])
        x = None
        for pfad, frames in _quellen(ordner, fj):
            teil = _lies_abschnitt(pfad, frames, f0, n)
            x = teil if x is None else x + teil     # ((d + b) + v) + o in float32, as the deck sums
        if not np.all(np.isfinite(x)):
            raise ValueError("Material enthält NaN oder Inf im Schnitt")
        _blende(x)
        roh = np.ascontiguousarray(x, dtype="<f4").tobytes()
        eintrag = {"nr": nr, "datei": f"schuesse/{nr}.f32", "frames": int(x.shape[0]), "quell_beat": von_beat,
                   "name": f"s{nr}", "laenge_beats": laenge_beats, "sha256": hashlib.sha256(roh).hexdigest()}
        neu = _mit_eintrag(fj, eintrag)
        if auch and nr not in dort:     # a newest version with no number left keeps what it has
            _schreibe(auch[0], nr, roh, _mit_eintrag(auch[1], eintrag))
        _schreibe(ordner, nr, roh, neu)
    return eintrag


def _schreibe(ordner, nr, roh, fj_neu):
    """File first, then the list: a crash in between leaves a shot file without an entry, which its number may replace."""
    versiegelt = not (os.stat(ordner).st_mode & 0o200)
    with _schreibbar(ordner):
        sdir = ordner / "schuesse"
        neu = not sdir.exists()
        if neu:
            sdir.mkdir(mode=0o755)
        try:
            with _schreibbar(sdir):
                ziel = sdir / f"{nr}.f32"
                tmp = sdir / f".{nr}.f32.tmp"
                try:
                    with open(tmp, "wb") as f:
                        f.write(roh)
                        f.flush()
                        os.fsync(f.fileno())
                    os.chmod(tmp, 0o444)
                    os.replace(tmp, ziel)
                    fsync_pfad(sdir)
                    _liste_schreiben(ordner, fj_neu)
                except BaseException:
                    for p in (tmp, ziel):
                        with contextlib.suppress(OSError):
                            p.unlink()
                    raise
                fsync_pfad(ordner)
        except BaseException:
            if neu:     # a failed first cut must not leave an empty, writable folder inside a sealed version
                with contextlib.suppress(OSError):
                    sdir.rmdir()
            raise
        if versiegelt:
            os.chmod(sdir, 0o555)


def _liste_schreiben(ordner, fj_neu):
    tmp = ordner / ".fassung.json.tmp"
    try:
        schreibe_json(tmp, fj_neu)
        os.chmod(tmp, stat.S_IMODE((ordner / "fassung.json").stat().st_mode))   # the list keeps its mode (sealed: 0444)
        os.replace(tmp, ordner / "fassung.json")
    except BaseException:
        with contextlib.suppress(OSError):
            tmp.unlink()
        raise


def schneide(bestand, material_id, basis_bpm, fassung, von_beat, laenge_beats, versatz_frames=0):
    """Cuts one shot and returns its number (lowest free from 1)."""
    return schneide_eintrag(bestand, material_id, basis_bpm, fassung, von_beat, laenge_beats, versatz_frames)["nr"]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--bestand", required=True)
    ap.add_argument("--material-id", required=True)
    ap.add_argument("--bpm", type=float, required=True)
    ap.add_argument("--fassung", type=int, default=1)
    ap.add_argument("--von-beat", type=float, required=True, help="source beat of the first frame")
    ap.add_argument("--beats", type=float, required=True, help="length in beats")
    ap.add_argument("--versatz-frames", type=int, default=0, help="the deck's grid offset in frames")
    a = ap.parse_args(argv)
    try:
        e = schneide_eintrag(a.bestand, a.material_id, a.bpm, a.fassung, a.von_beat, a.beats, a.versatz_frames)
    except (ValueError, FileNotFoundError, OSError) as ex:
        print(json.dumps({"status": "fehler", "grund": f"{type(ex).__name__}: {ex}"}, ensure_ascii=False))
        return 1
    print(json.dumps({"status": "neu", "material_id": a.material_id, "fassung": fassung_name(a.bpm, a.fassung), **e}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
