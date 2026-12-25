"""Deck stems (INTERFACES §13.1): a stage after the render. Separates the newest version of a material on the set base and publishes a
new version `r+1` beside it with the four stems the core loads (drums, bass, vocals, other), 32-bit float, 48 kHz, stereo interleaved.
The older versions stay as they are. Guitar and piano of a six-stem model go into other.

Residual: the stems of a model do not add up to the input. With `--residual share` (default) what the model lost is handed to the four stems by
their share of the energy in blocks of 1024 frames, and other = base - (drums + bass + vocals), summed in float32 in the order of the core
(core/src/deck_read.h), so the deck with all four stems open plays the render within one rounding step. A stem the model hears as silent stays
silent. Putting the whole residual into one stem was rejected: on a track whose other is silent half of the time it was left there in the open
(measured 2026-12-22: -38 dB to the track, drums audible in it). `--residual none` keeps the model's stems as they are.

Output: only into `--out`, which is a track store. It may be the source store itself (then only the new version folder appears there) or another
folder (then the material is mirrored there with the source version). Everything is built under `<out>/.arbeit/` and renamed into place, so a
failed run leaves no half version. NOTE: as soon as a version with stems exists in the store a deck loads it by itself.

The separation is a plain function `separate(source_f32, frames, out_dir) -> dict` that writes `<stem>.f32`; the default runs
`python -m werkstatt.stems` on the GPU as a child process.

Call: python -m werkstatt.deck_stems --bestand B --material-id M --out OUT [--residual share|none] [--weights CKPT] [--device gpu|cpu|auto]
stdout: one JSON line {status: new | exists | fehler, ...}."""
import argparse
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from .inventory import (aufraeumen, fassung_name, fassungen_von, fsync_baum, lies_json, rename_ohne_ueberschreiben, schreibe_json,
                      sha256_datei, versiegeln)
from .index import eintragen, oeffne
from .schuesse import sperre as shot_lock
from .table import ablage as _storage_table  # noqa: F401  (registers the package that holds the track lock)
from .contract import pruefe

from ablage.track_lock import track_lock

SET_BASIS = 128.0
SR = 48000
DECK_STEMS = ("drums", "bass", "vocals", "other")   # the order the core adds them in (core/src/rendition.cpp STEM_NAMEN)
FOLDED = ("guitar", "piano")
LAG_MAX = 2048
SHARE_BLOCK = 1024   # frames per energy share of the residual (21 ms), interpolated between the block centres


class SeparationError(RuntimeError):
    def __init__(self, reason, text=""):
        super().__init__(f"{reason}: {text}" if text else reason)
        self.reason = reason


def stems_child(weights=None, device="gpu", separator="modell"):
    """The production separator: werkstatt.stems as its own process, so the model and its GPU memory are gone when it ends."""
    def separate(source, frames, out):
        cmd = [sys.executable, "-m", "werkstatt.stems", "--quelle", str(source), "--f0", "0", "--f1", str(frames), "--aus", str(out),
               "--geraet", device, "--trenner", separator]
        if weights:
            cmd += ["--gewichte", str(weights)]
        run = subprocess.run(cmd, cwd=Path(__file__).resolve().parents[1], stdout=subprocess.PIPE, text=True)
        try:
            result = json.loads(run.stdout.strip().splitlines()[-1])
        except (IndexError, ValueError):
            raise SeparationError("stems_crashed", f"exit code {run.returncode}") from None
        if result.get("status") != "ok":
            raise SeparationError(result.get("grund", "stems_fehler"), result.get("text", ""))
        return result
    return separate


def _read(path, frames):
    size = path.stat().st_size
    if size != frames * 8:
        raise SeparationError("stem_length", f"{path.name} holds {size // 8} frames, {frames} expected")
    return np.fromfile(path, dtype="<f4").reshape(frames, 2)


def _energy(x, block=1 << 20):
    return sum(float(np.sum(x[a:a + block].astype(np.float64) ** 2)) for a in range(0, len(x), block))


def _rel_db(x, ref_energy):
    e = _energy(x)
    return None if e == 0.0 or ref_energy == 0.0 else round(10 * float(np.log10(e / ref_energy)), 2)


def _offset(base, total):
    """Lag in samples of `total` against `base` (positive = late): peak of the cross correlation over the loudest window."""
    n = min(len(base), 1 << 20)
    if len(base) > n:
        steps = range(0, len(base) - n + 1, n)
        start = max(steps, key=lambda a: _energy(base[a:a + n]))
    else:
        start = 0
    a = base[start:start + n].mean(axis=1, dtype=np.float64)
    b = total[start:start + n].mean(axis=1, dtype=np.float64)
    size = 1 << int(np.ceil(np.log2(2 * n)))
    c = np.fft.irfft(np.fft.rfft(b, size) * np.conj(np.fft.rfft(a, size)), size)
    lags = np.arange(-min(LAG_MAX, n - 1), min(LAG_MAX, n - 1) + 1)
    return int(lags[np.argmax(c[lags])])


def share_residual(parts, rest):
    """Adds `rest` to drums, bass and vocals by each stem's share of the energy; other's share is what build_stems leaves to it."""
    frames = len(rest)
    starts = np.arange(0, frames, SHARE_BLOCK)
    power = {n: np.add.reduceat((parts[n].astype(np.float64) ** 2).sum(axis=1), starts) for n in DECK_STEMS}
    total = sum(power.values()) + 1e-30
    at, centres = np.arange(frames), starts + SHARE_BLOCK / 2
    for name in DECK_STEMS[:-1]:
        weight = np.interp(at, centres, power[name] / total).astype(np.float32)
        parts[name] = parts[name] + rest * weight[:, None]


def build_stems(base, raw_dir, stem_dir, residual):
    """raw_dir: the separator's files at model level. Writes the four deck stems to stem_dir and returns the measurement."""
    frames = len(base)
    parts = {p.stem: _read(p, frames) for p in sorted(raw_dir.glob("*.f32"))}
    absent = [n for n in DECK_STEMS if n not in parts]
    if absent:
        raise SeparationError("stem_missing", ", ".join(absent))
    for name in FOLDED:
        if name in parts:
            parts["other"] = parts["other"] + parts.pop(name)
    if set(parts) != set(DECK_STEMS):
        raise SeparationError("stem_unknown", ", ".join(sorted(set(parts) - set(DECK_STEMS))))
    ref = _energy(base)
    total = parts["drums"] + parts["bass"] + parts["vocals"] + parts["other"]
    measured = {"offset_samples": _offset(base, total), "residual_db": _rel_db(total - base, ref),
                "other_model_db": _rel_db(parts["other"], ref), "residual": residual}
    if residual == "share":
        share_residual(parts, base - total)
        parts["other"] = base - (parts["drums"] + parts["bass"] + parts["vocals"])
        total = parts["drums"] + parts["bass"] + parts["vocals"] + parts["other"]
    difference = total - base
    measured["sum_residual_db"] = _rel_db(difference, ref)
    measured["sum_max_difference"] = float(np.abs(difference).max())
    measured["stem_db"] = {n: _rel_db(parts[n], ref) for n in DECK_STEMS}
    stem_dir.mkdir()
    for name in DECK_STEMS:
        parts[name].astype("<f4").tofile(stem_dir / f"{name}.f32")
    return measured


def _take(source, target, link):
    """A file of an existing version into the new one: a hard link inside one store, a copy otherwise."""
    if link:
        try:
            os.link(source, target)
            return
        except OSError:
            pass
    shutil.copyfile(source, target)


def _newest(material_dir):
    versions = [(r, p) for bpm, r, p in fassungen_von(material_dir) if abs(bpm - SET_BASIS) < 1e-9]
    if not versions:
        raise FileNotFoundError(f"{material_dir}: no version on the set base")
    return max(versions)


def make_deck_stems(bestand, material_id, out, *, separate=None, residual="share"):
    if residual not in ("share", "none"):
        raise ValueError(f"residual: {residual}")
    separate = separate or stems_child()
    bestand, out = Path(bestand), Path(out)
    with track_lock(material_id):
        target = out / material_id
        mirror = not target.is_dir()
        have = bestand / material_id if mirror else target
        r_old, old_dir = _newest(have)
        old = lies_json(old_dir / "fassung.json")
        if old["stems"]:
            if not mirror:   # an earlier run may have published it and failed on the index: the page reads the index
                con = oeffne(out)
                eintragen(con, target, SET_BASIS)
                con.close()
            return {"status": "exists", "material_id": material_id, "fassung": old_dir.name}
        name = fassung_name(SET_BASIS, r_old + 1)
        in_store = have.resolve() == target.resolve() or bestand.resolve() == out.resolve()
        work = out / ".arbeit" / f"s-{material_id}"
        aufraeumen(work)
        work.mkdir(parents=True)
        t0 = time.perf_counter()
        try:
            version = work / material_id / "fassungen" / name
            version.mkdir(parents=True)
            _take(old_dir / old["datei"], version / old["datei"], in_store)
            if sha256_datei(version / old["datei"]) != old["sha256"]:
                raise SeparationError("base_checksum", str(old_dir / old["datei"]))
            frames = old["frames"]
            base = _read(version / old["datei"], frames)
            # the model sees the level of the original: the render lies headroom_db below it
            gain = np.float32(10.0 ** (-old["headroom_db"] / 20.0))
            loud, raw = work / "input.f32", work / "raw"
            (base * gain).astype("<f4").tofile(loud)
            result = separate(loud, frames, raw)
            loud.unlink()
            for p in raw.glob("*.f32"):
                (_read(p, frames) / gain).astype("<f4").tofile(p)
            separated_s = time.perf_counter() - t0
            measured = build_stems(base, raw, version / "stems", residual)
            del base
            aufraeumen(raw)
            stems = {n: {"datei": f"stems/{n}.f32", "sha256": sha256_datei(version / "stems" / f"{n}.f32"), "frames": frames} for n in DECK_STEMS}
            fsync_baum(version)   # the big files reach the disk before the pad cutter has to wait
            # the shots are taken over here, not at the start: the pad cutter may have written one during the minutes of separation
            with shot_lock(have):
                for entry in old_dir.iterdir():   # one-shots and derived files of the old version
                    if entry.name in ("fassung.json", old["datei"], "stems"):
                        continue
                    if entry.is_dir():
                        shutil.copytree(entry, version / entry.name, copy_function=lambda a, b: _take(a, b, in_store))
                        os.chmod(version / entry.name, 0o755)
                    else:
                        _take(entry, version / entry.name, in_store)
                new = dict(old, fassung=r_old + 1, analyse_quelle="stems", stems=stems, schuesse=lies_json(old_dir / "fassung.json")["schuesse"])
                pruefe("fassung.schema.json", new)
                schreibe_json(version / "fassung.json", new)
                if mirror:
                    shutil.copytree(old_dir, version.parent / old_dir.name)
                    for entry in have.iterdir():
                        if entry.is_file():
                            shutil.copyfile(entry, work / material_id / entry.name)
                    for folder in sorted(version.parent.iterdir()):
                        versiegeln(folder)
                    fsync_baum(work / material_id)
                    rename_ohne_ueberschreiben(work / material_id, target)
                else:
                    versiegeln(version, ordner_selbst=False)
                    fsync_baum(version)
                    rename_ohne_ueberschreiben(version, target / "fassungen" / name)
                    os.chmod(target / "fassungen" / name, 0o555)
            con = oeffne(out)
            eintragen(con, target, SET_BASIS)
            con.close()
        finally:
            aufraeumen(work)
    return {"status": "new", "material_id": material_id, "fassung": name, "frames": frames, "seconds": round(time.perf_counter() - t0, 1),
            "separation_s": round(separated_s, 1), "model": result.get("modell"), "vram_mb": result.get("vram_mb"), "measured": measured}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--bestand", required=True)
    ap.add_argument("--material-id", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--residual", choices=("share", "none"), default="share",
                    help="share (default): the stems add up to the base file, which the silent swap on a loaded deck assumes")
    ap.add_argument("--weights")
    ap.add_argument("--device", choices=("gpu", "cpu", "auto"), default="gpu")
    ap.add_argument("--separator", default="modell", help="handed to werkstatt.stems --trenner (identitaet for a run without a model)")
    a = ap.parse_args(argv)
    try:
        result = make_deck_stems(a.bestand, a.material_id, a.out, separate=stems_child(a.weights, a.device, a.separator), residual=a.residual)
    except SeparationError as e:
        result = {"status": "fehler", "grund": e.reason, "text": str(e)}
    except (ValueError, OSError, sqlite3.Error) as e:
        result = {"status": "fehler", "grund": f"{type(e).__name__}: {e}"}
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["status"] != "fehler" else 1


if __name__ == "__main__":
    sys.exit(main())
