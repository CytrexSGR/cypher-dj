"""Renders the factory kits of the TAKT-16 from this repository's own instruments and factory presets, into djk/starter/takt/<kit>/.

    cd djk && python3 -m starter.bar_render [--render-kit <path of the render_kit example>] [--kit techno] [--report]

The files are committed; this script is their source. One hit per sound: rendered offline, summed to mono (so nothing is wide below 120 Hz),
DC removed, the silence before the attack cut, the tail cut at -60 dB under the peak with a short fade, and the peak set per role so the kits
are level-matched among each other. Output: 48 kHz mono 16 bit FLAC, plus kit.json per kit.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

from . import render, tools as werkzeuge

DJK = Path(__file__).resolve().parents[1]
RATE = 48000
ZIEL = Path(__file__).with_name("takt")
GRAPHEN = DJK / "instruments" / "modular_dsp" / "demos"
PRESETS = DJK / "ui" / "presets" / "factory" / "modular"

# role -> (peak in dBFS, longest length in seconds, fade out in seconds). The order is the track order of a TAKT-16 (ui/sampler/bar_kits.ts).
ROLLEN = {
    "kick": (-1.0, 0.55, 0.030), "kick2": (-3.0, 0.90, 0.060), "snare": (-4.0, 0.55, 0.030), "clap": (-5.0, 0.60, 0.030),
    "closed_hat": (-10.0, 0.18, 0.012), "open_hat": (-10.0, 0.80, 0.060), "ride": (-12.0, 1.60, 0.250), "crash": (-10.0, 2.20, 0.400),
    "tom_low": (-5.0, 0.70, 0.040), "tom_high": (-6.0, 0.55, 0.030), "perc1": (-9.0, 0.50, 0.030), "perc2": (-9.0, 0.50, 0.030),
    "rim": (-7.0, 0.20, 0.012), "bass": (-4.0, 0.90, 0.080), "stab": (-7.0, 0.90, 0.120), "fx": (-9.0, 1.80, 0.300),
}


def _s(graph: str, preset: str | None, notes: list[int], name: str, off: float = 0.1, knobs: dict[int, float] | None = None) -> tuple:
    return (graph, preset, notes, name, off, knobs or {})


def _d9(preset: str, note: int, name: str) -> tuple:
    return _s("drums-909", f"drums-909-{preset}", [note], name)


def _d8(preset: str, note: int, name: str) -> tuple:
    return _s("drums-808", f"drums-808-{preset}", [note], name)


def _hy(preset: str, notes: list[int], name: str, off: float = 0.1) -> tuple:
    return _s("synth-hydra", f"synth-hydra-{preset}", notes, name, off)


def _ks(preset: str, note: int, name: str) -> tuple:
    return _s("kick-synth", f"kick-synth-{preset}", [note], name, 0.4)


KITS = {
    "techno": ("Techno", [
        _d9("berlin-techno", 36, "Kick 909"), _ks("punchy-e1", 28, "Kick punch E"), _d9("berlin-techno", 38, "Snare 909"),
        _d9("berlin-techno", 39, "Clap 909"), _d9("berlin-techno", 42, "Closed hat"), _d9("berlin-techno", 46, "Open hat"),
        _d9("berlin-techno", 51, "Ride 909"), _d9("berlin-techno", 49, "Crash"), _d9("berlin-techno", 41, "Tom low"),
        _d9("berlin-techno", 48, "Tom high"), _d8("classic-808", 56, "Cowbell"), _hy("noise-perc", [60], "Noise perc"),
        _d9("berlin-techno", 37, "Rim"), _hy("sub-fm-techno", [33], "Sub A", 0.45), _hy("index-stab", [57, 60, 64], "Stab A min"),
        _hy("metal-hit", [52], "Metal hit", 0.3),
    ]),
    "hard": ("Hard techno", [
        _d9("hard-industrial", 36, "Kick hard"), _ks("hard-driven-g1", 31, "Kick driven G"), _d9("hard-industrial", 38, "Snare hard"),
        _d9("hard-industrial", 39, "Clap hard"), _d9("hard-industrial", 42, "Closed hat"), _d9("hard-industrial", 46, "Open hat"),
        _d9("hard-industrial", 51, "Ride hard"), _d9("hard-industrial", 49, "Crash"), _d9("rave-stab-toms", 41, "Tom low"),
        _d9("rave-stab-toms", 48, "Tom high"), _hy("metal-hit", [67], "Metal perc"), _d8("electro-clave", 75, "Clave"),
        _d9("hard-industrial", 37, "Rim hard"), _hy("fm-bass-growl", [31], "Growl G", 0.4), _hy("brass-stab", [55, 58, 62], "Stab G min", 0.15),
        _d9("zap-kit", 41, "Zap"),
    ]),
    "dub-dnb": ("Dub and drum and bass", [
        _d9("dnb-tight", 36, "Kick tight"), _d8("long-boom", 36, "Boom 808"), _d9("dnb-tight", 38, "Snare tight"),
        _d8("classic-808", 39, "Clap 808"), _d9("dnb-tight", 42, "Closed hat"), _d9("dnb-tight", 46, "Open hat"),
        _d9("dnb-tight", 51, "Ride"), _d9("dnb-tight", 49, "Crash"), _d8("classic-808", 41, "Tom low"), _d8("classic-808", 48, "Tom high"),
        _d8("classic-808", 56, "Cowbell"), _d8("classic-808", 75, "Clave"), _d8("classic-808", 37, "Rimshot"),
        _hy("fm-bass-round", [29], "Sub F", 0.6), _hy("drawbar-organ", [57, 60, 64], "Skank A min", 0.09),
        _hy("metal-texture", [45], "Space metal", 0.4),
    ]),
}


def knoepfe(preset: str | None) -> dict[int, float]:
    if preset is None:
        return {}
    werte = json.loads((PRESETS / f"{preset}.preset.json").read_text())["werte"]
    return {int(k[4:]): float(v) for k, v in werte.items() if k.startswith("knob")}


def rendere(programm: Path, graph: str, preset: str | None, notes: list[int], off: float, extra: dict[int, float], dauer: float) -> np.ndarray:
    werte = {**knoepfe(preset), **extra}
    with tempfile.TemporaryDirectory(prefix="takt-render-") as tmp:
        wav = Path(tmp) / "k.wav"
        hits = ",".join(f"{n}@0:0.9" for n in notes)
        r = subprocess.run([str(programm), str(GRAPHEN / f"{graph}.json"), str(wav), "--hits", hits, "--dauer", str(dauer), "--off", str(off),
                            *[f"{nr}={w}" for nr, w in sorted(werte.items())]], capture_output=True, text=True)
        if r.returncode != 0:
            raise SystemExit(f"render_kit failed for {graph} {preset}: {r.stderr.strip()}")
        return render.lies_wav_f32(wav)


def bearbeite(x: np.ndarray, spitze_db: float, laenge_s: float, aus_s: float) -> np.ndarray:
    """Mono, no DC, starts at the attack, ends faded, peak at `spitze_db`."""
    m = x.astype("float64").mean(axis=1)
    # one-pole high-pass at 15 Hz: removes DC without touching the sub
    a = float(np.exp(-2 * np.pi * 15 / RATE))
    y = np.empty_like(m)
    davor_x = davor_y = 0.0
    for i, v in enumerate(m):
        davor_y = a * (davor_y + v - davor_x)
        davor_x = v
        y[i] = davor_y
    spitze = float(np.abs(y).max())
    if spitze < 1e-4:
        raise SystemExit("a silent render")
    laut = np.flatnonzero(np.abs(y) >= spitze * 10 ** (-48 / 20))
    start = max(0, int(laut[0]) - 24)  # half a millisecond before the attack
    y = y[start:]
    leise = np.flatnonzero(np.abs(y) >= spitze * 10 ** (-60 / 20))
    n = min(int(leise[-1]) + 1, int(laenge_s * RATE))
    y = y[:n].copy()
    ein = min(16, n)
    y[:ein] *= np.linspace(0.0, 1.0, ein, endpoint=False)
    aus = min(int(aus_s * RATE), n)
    y[n - aus:] *= np.cos(np.linspace(0.0, np.pi / 2, aus)) ** 2
    y[-1] = 0.0
    return (y * (10 ** (spitze_db / 20) / float(np.abs(y).max()))).astype("float32")


def schreibe_flac(y: np.ndarray, ziel: Path) -> None:
    ziel.parent.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-", "-sample_fmt", "s16",
                        "-c:a", "flac", "-compression_level", "12", "-fflags", "+bitexact", "-flags:a", "+bitexact", "-map_metadata", "-1", str(ziel)],
                       input=y.tobytes(), capture_output=True)
    if r.returncode != 0:
        raise SystemExit(f"ffmpeg failed for {ziel.name}: {r.stderr.decode(errors='replace').strip()}")


def baue(slug: str, programm: Path, ziel: Path, bericht: bool) -> None:
    name, klaenge = KITS[slug]
    if len(klaenge) != len(ROLLEN):
        raise SystemExit(f"{slug}: {len(klaenge)} sounds, {len(ROLLEN)} roles")
    liste = []
    for (rolle, (db, laenge, aus)), (graph, preset, notes, titel, off, extra) in zip(ROLLEN.items(), klaenge):
        y = bearbeite(rendere(programm, graph, preset, notes, off, extra, max(laenge + 0.3, off + 0.2)), db, laenge, aus)
        datei = f"{rolle.replace('_', '-')}.flac"
        schreibe_flac(y, ziel / slug / datei)
        liste.append({"role": rolle, "file": datei, "name": titel})
        if bericht:
            rms = 20 * np.log10(float(np.sqrt(np.mean(y.astype('float64') ** 2))) + 1e-12)
            spek = np.abs(np.fft.rfft(y.astype("float64"))) ** 2
            f = np.fft.rfftfreq(len(y), 1 / RATE)
            tief = 100 * float(spek[f < 120].sum() / spek.sum())
            print(f"{slug:8s} {rolle:11s} {len(y) / RATE:5.2f} s  peak {20 * np.log10(np.abs(y).max()):6.1f} dB  rms {rms:6.1f} dB  <120 Hz {tief:5.1f} %  {titel}")
    (ziel / slug / "kit.json").write_text(json.dumps({"schema": 1, "name": name, "licence": "CC0-1.0", "sounds": liste}, indent=2) + "\n")


def vollstaendig(slug: str, ziel: Path) -> bool:
    try:
        kit = json.loads((ziel / slug / "kit.json").read_text())
        return len(kit["sounds"]) == len(ROLLEN) and all((ziel / slug / s["file"]).is_file() for s in kit["sounds"])
    except (OSError, ValueError, KeyError, TypeError):
        return False


def breaks_vollstaendig(ziel: Path) -> bool:
    try:
        liste = json.loads((ziel / "breaks" / "breaks.json").read_text())["breaks"]
        return all((ziel / "breaks" / e["file"]).is_file() for e in liste)
    except (OSError, ValueError, KeyError, TypeError):
        return False


def ergaenze_breaks(ziel: Path) -> None:
    """The factory breaks (break_render.py). Loaded only when a file is missing: it needs scipy."""
    if breaks_vollstaendig(ziel):
        return
    try:
        from . import break_render
    except ImportError as e:
        raise werkzeuge.WerkzeugFehlt("scipy", "python3-scipy is needed to render the drum breaks (INSTALL.md section 1)") from e
    break_render.ergaenze(ziel / "breaks")


def ergaenze(ziel: Path = ZIEL, programm=lambda: werkzeuge.cargo_beispiel("render_kit")) -> list[str]:
    """Renders the kits and breaks whose files are not there (a checkout without audio files); returns the names of the rendered kits."""
    fehlt = [slug for slug in KITS if not vollstaendig(slug, ziel)]
    if fehlt:
        werkzeug = programm()
        for slug in fehlt:
            baue(slug, werkzeug, ziel, False)
    ergaenze_breaks(ziel)
    return fehlt


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="takt_render")
    p.add_argument("--render-kit", type=Path, help="the built render_kit example (default: build it with cargo)")
    p.add_argument("--kit", choices=list(KITS), action="append")
    p.add_argument("--out", type=Path, default=ZIEL)
    p.add_argument("--report", action="store_true")
    a = p.parse_args(argv)
    programm = a.render_kit or werkzeuge.cargo_beispiel("render_kit")
    for slug in a.kit or list(KITS):
        baue(slug, programm, a.out, a.report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
