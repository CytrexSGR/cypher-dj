"""Command line of the Phoenix analyser. Run from djk/workshop:  python3 -m werkstatt.phoenix <command> ..."""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

from . import analysis, fileformat, metrics, level as pegel
from .analysis import Params
from .resynth import resynth

MAX_PARTIALS = 128


def _load(path, sr):
    from werkstatt.audio import lade_mono       # ffmpeg decode: wav/flac/..., stereo -> mono, resampled to sr
    return lade_mono(path, sr).astype(np.float64)


def _params(a) -> Params:
    if not 1 <= a.partials <= MAX_PARTIALS:
        raise SystemExit(f"--partials must be 1..{MAX_PARTIALS}")
    return Params(sr=a.sr, fft_size=a.fft, hop=a.hop, zeropad=a.zeropad, keep=a.partials, bands=a.bands,
                  harmonic=a.harmonic, keep_phase=a.phase, frame_slots=a.slots, delta_rel=a.delta, min_track_frames=a.min_frames,
                  peak_floor_db=a.floor_db, f0_min=a.f0_min, f0_max=a.f0_max)


def cmd_analyse(a) -> int:
    p = _params(a)
    if a.f0 is not None and not 20.0 <= a.f0 <= 2000.0:
        raise SystemExit("--f0 must be 20..2000 Hz")
    x = _load(a.input, p.sr)
    pf, secs = analysis.timed_analyse(x, p, a.f0)
    begrenzt = pegel.begrenzt(pf)
    pf, gewinn_db = pegel.normalisiere(pf)        # every file the instrument plays has the factory level, whatever the level of its source
    out = Path(a.output)
    n = fileformat.write(pf, out)
    d = fileformat.summary(pf, n, Path(a.input).name, secs, analysis.partial_level_db(pf))
    d["pegel_db"] = round(gewinn_db, 3)
    d["pegel_begrenzt"] = begrenzt                # True: the source was too quiet, the gain stopped at the cap and the file stays below the factory level
    fileformat.write_summary(out.with_suffix(".json"), d)
    print(json.dumps(d, indent=2))
    return 0


def cmd_info(a) -> int:
    pf = fileformat.read(a.input)
    print(json.dumps(fileformat.summary(pf, Path(a.input).stat().st_size,
                                        level_db=analysis.partial_level_db(pf)), indent=2))
    print(f"f0_ref {pf.f0_ref:g} ({fileformat.QUELLE_NAMEN[pf.f0_quelle]})")
    return 0


def cmd_resynth(a) -> int:
    import soundfile as sf
    pf = fileformat.read(a.input)
    y = resynth(pf, noise=not a.no_noise)
    sf.write(a.output, y.astype(np.float32), pf.sr)
    return 0


def cmd_check(a) -> int:
    """Analyse, resynthesise and report the numbers (no listening judgement)."""
    p = _params(a)
    p.keep_phase = True
    x = _load(a.input, p.sr)
    pf, secs = analysis.timed_analyse(x, p)
    y = resynth(pf, len(x))
    yd = resynth(pf, len(x), noise=False)
    full = analysis.analyse(x, Params(**{**p.__dict__, "keep": 100000}))
    red = analysis.reduce(full, p.keep)
    res = {
        "samples": len(x), "duration_s": round(len(x) / p.sr, 3), "analysis_seconds": round(secs, 3),
        "partials_slots": pf.partials, "mean_live": round(float((pf.amp > 0).sum(1).mean()), 1),
        "spectral_difference_db_with_noise": round(metrics.spectral_difference_db(x, y), 2),
        "spectral_difference_db_partials_only": round(metrics.spectral_difference_db(x, yd), 2),
        "rms_db_original": round(metrics.rms_db(x), 2), "rms_db_resynth": round(metrics.rms_db(y), 2),
        "tracked_all_slots": full.partials,
        "reduction_level_change_db": round(analysis.partial_level_db(red) - analysis.partial_level_db(full), 3),
        "f0_median_hz": round(pf.f0_median(), 2) if pf.harmonic else None,
    }
    print(json.dumps(res, indent=2))
    return 0


def cmd_fixture(a) -> int:
    from . import spiel
    for name in spiel.write_fixtures(a.dir):
        print(name)
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="phoenix", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def common(s):
        s.add_argument("--sr", type=int, default=48000)
        s.add_argument("--fft", type=int, default=2048)
        s.add_argument("--hop", type=int, default=512)
        s.add_argument("--zeropad", type=int, default=2)
        s.add_argument("--partials", type=int, default=64, help=f"N strongest partials, 1..{MAX_PARTIALS}")
        s.add_argument("--bands", type=int, default=24, help="residual noise bands")
        s.add_argument("--harmonic", action="store_true", help="track harmonics of an f0 estimate")
        s.add_argument("--phase", action="store_true", help="write phase into the file")
        s.add_argument("--slots", action="store_true", help="frame-local slot assignment instead of whole-file packing (default)")
        s.add_argument("--delta", type=float, default=0.03, help="tracking interval, fraction of frequency")
        s.add_argument("--min-frames", type=int, default=3)
        s.add_argument("--floor-db", type=float, default=-70.0)
        s.add_argument("--f0-min", type=float, default=60.0)
        s.add_argument("--f0-max", type=float, default=1000.0)

    s = sub.add_parser("analyse", help="audio file -> .phx + .json")
    s.add_argument("input"); s.add_argument("output"); common(s)
    s.add_argument("--f0", type=float, default=None, help="fundamental in Hz the keys are relative to (20..2000)"); s.set_defaults(fn=cmd_analyse)
    s = sub.add_parser("info", help="print the summary of a .phx")
    s.add_argument("input"); s.set_defaults(fn=cmd_info)
    s = sub.add_parser("resynth", help=".phx -> wav (reference resynthesis)")
    s.add_argument("input"); s.add_argument("output"); s.add_argument("--no-noise", action="store_true")
    s.set_defaults(fn=cmd_resynth)
    s = sub.add_parser("check", help="analyse + resynthesise + print fidelity numbers")
    s.add_argument("input"); common(s); s.set_defaults(fn=cmd_check)
    s = sub.add_parser("fixture", help="write the reference file and the reference renders for the Rust tests into DIR")
    s.add_argument("dir"); s.set_defaults(fn=cmd_fixture)
    a = ap.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
