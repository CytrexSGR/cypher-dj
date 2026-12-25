"""Made-up 8 bar loops with known bass notes, rendered with our own graphs: the material ear_bench measures the bass reader on.

  python -m werkstatt.ear_examples --out DIR [--render "cargo run --release -q -p baukasten_dsp --example render_kit --"]

Per loop a folder DIR/<name>/ with mix.wav, drums.wav, bass.wav (48 kHz stereo float) and label.json {bpm, bars, bass: [{step, len, midi}]}: step and
len in sixteenths from the start, midi is the pitch that SOUNDS (several graphs sound an octave below the played note: each bass graph is rendered
alone first and its shift is measured). DIR/shifts.json holds those shifts and the one of synth-neuro, the instrument the page server writes on.
Every loop is a two bar cell played four times. The bass ducks under each kick.
"""
import argparse
import json
import shlex
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 48000
DEMOS = Path(__file__).resolve().parents[2] / "instruments" / "modular_dsp" / "demos"
RENDER = "cargo run --release -q -p baukasten_dsp --example render_kit --"
CELLS = 4                      # the two bar cell is played this often: 8 bars
FOUR = [0, 4, 8, 12]
ROLL = [1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15]
TWO_STEP = {36: [0, 10], 38: [4, 12], 42: [0, 2, 4, 6, 8, 10, 12, 14]}
HOUSE = {36: FOUR, 39: [4, 12], 42: [2, 6, 10, 14]}
SCHRANZ = {36: FOUR, 42: [2, 6, 10, 14]}


def _bars(pattern):
    """A one bar drum pattern over both bars of the cell."""
    return [(b * 16 + s, note, 1) for b in range(2) for note, steps in pattern.items() for s in steps]


def _offbeat():
    notes = [33, 33, 33, 33, 33, 33, 36, 31]
    return [(s, notes[i], 2) for i, s in enumerate([2, 6, 10, 14, 18, 22, 26, 30])]


def _rolling():
    steps = [b * 16 + s for b in range(2) for s in ROLL]
    return [(s, 31 if s >= 29 else 30, 1) for s in steps]


ACID = [(0, 33, 1), (2, 33, 1), (3, 45, 1), (5, 33, 1), (6, 36, 1), (8, 33, 1), (10, 40, 1), (11, 33, 1), (13, 43, 1), (14, 33, 1),
        (16, 33, 1), (18, 45, 1), (20, 33, 1), (22, 38, 1), (23, 36, 1), (25, 33, 1), (27, 45, 1), (28, 31, 1), (30, 36, 1)]
SUB = [(0, 29, 6), (10, 32, 4), (16, 29, 6), (26, 36, 4)]

# name -> (bpm, drum hits of the cell, bass graph, bass notes as PLAYED (step, note, len), level of the bass, extra graph on the kicks)
LOOPS = {
    "offbeat": (132, _bars(HOUSE), "ms20-bass", _offbeat(), 0.8, None),
    "rolling": (140, _bars(SCHRANZ), "bass-banddrive", _rolling(), 0.8, None),
    "acid": (130, _bars(HOUSE), "diode-acid-bass", ACID, 0.7, None),
    "twostep_sub": (172, _bars(TWO_STEP), "fm-bass", SUB, 0.9, None),
    "offbeat_neuro": (128, _bars(HOUSE), "synth-neuro", _offbeat(), 0.7, None),
    # synth-mono sounds an octave low: played an octave up, so it sounds where the other rolling line does
    "rolling_mono": (145, _bars(SCHRANZ), "synth-mono", [(s, n + 12, ln) for s, n, ln in _rolling()], 0.8, None),
    "line_303": (130, _bars(HOUSE), "ms20-bass", ACID, 0.8, None),            # the 303 line on a bass without glide
    "kick_rumble": (140, _bars(SCHRANZ), None, [], 0.0, "rumble-kick"),
    "drums_only": (172, _bars(TWO_STEP), None, [], 0.0, None),
}


def render(cmd, work, graph, hits, dauer, off):
    """Stereo float32 (n, 2) of `graph` playing hits [(seconds, note)]."""
    out = Path(work) / "pass.wav"
    text = ",".join(f"{t:.6f}:0.9".join([f"{n}@", ""]) for t, n in hits)
    subprocess.run([*shlex.split(cmd), str(DEMOS / f"{graph}.json"), str(out), "--hits", text, "--dauer", f"{dauer:.6f}", "--off", f"{off:.6f}"],
                   check=True)
    return sf.read(out, dtype="float32", always_2d=True)[0]


def pitch_of(x):
    """MIDI pitch of a held note: the lowest period that repeats (autocorrelation), independent of the reader under test."""
    seg = x[int(0.05 * SR):int(0.65 * SR)].astype(np.float64)
    seg = seg - seg.mean()
    spec = np.fft.rfft(seg, 2 * len(seg))
    spec[int(2000 * 2 * len(seg) / SR):] = 0
    ac = np.fft.irfft(np.abs(spec) ** 2)[:SR // 20]
    lo = SR // 1000
    best = float(ac[lo:].max())
    for lag in range(lo + 1, len(ac) - 1):
        if ac[lag] >= 0.85 * best and ac[lag] >= ac[lag - 1] and ac[lag] >= ac[lag + 1]:
            return 69 + 12 * np.log2(SR / lag / 440.0)
    raise ValueError("no pitch")


def shift_of(cmd, work, graph):
    """Semitones from the played note to the sounding one, measured at two notes."""
    found = []
    for note in (33, 40):
        x = render(cmd, work, graph, [(0.0, note)], 1.0, 0.8).mean(axis=1)
        found.append(int(round(pitch_of(x) - note)))
    return found


def _norm(x, peak):
    top = float(np.abs(x).max())
    return x * (peak / top) if top > 0 else x


def make(cmd, out, name, shifts):
    bpm, drum_cell, bass_graph, bass_cell, level, extra = LOOPS[name]
    step = 15.0 / bpm
    cell = 32 * step
    total = CELLS * cell
    n = int(round(total * SR))
    folder = Path(out) / name
    folder.mkdir(parents=True, exist_ok=True)

    def part(graph, notes, off_steps):
        hits = [(c * cell + s * step, note) for c in range(CELLS) for s, note in notes]
        return render(cmd, folder, graph, sorted(hits), total + 0.001, off_steps * step)[:n]

    drums = part("drums-909", [(s, note) for s, note, _ in drum_cell], 0.9)
    drums = _norm(drums, 0.7)
    if extra:
        rumble = part(extra, [(s, 36) for s, note, _ in drum_cell if note == 36], 0.9)
        drums = drums + _norm(rumble, 0.5)
    bass = np.zeros((n, 2), np.float32)
    if bass_graph:
        for length in sorted({ln for _, _, ln in bass_cell}):
            bass += part(bass_graph, [(s, note) for s, note, ln in bass_cell if ln == length], length - 0.2)
        duck = np.ones(n)
        kicks = [c * cell + s * step for c in range(CELLS) for s, note, _ in drum_cell if note == 36]
        for k in kicks:
            a = int(k * SR)
            t = np.arange(min(n - a, int(0.4 * SR))) / SR
            duck[a:a + len(t)] = np.minimum(duck[a:a + len(t)], 1 - 0.75 * np.exp(-t / 0.09))
        bass = _norm(bass, 0.6 * level) * duck[:, None].astype(np.float32)
    shift = shifts.get(bass_graph, [0])[0]
    label = [{"step": c * 32 + s, "len": ln, "midi": note + shift} for c in range(CELLS) for s, note, ln in bass_cell]
    for stem, x in (("drums", drums), ("bass", bass), ("mix", drums + bass)):
        sf.write(folder / f"{stem}.wav", x.astype(np.float32), SR, subtype="FLOAT")
    (folder / "pass.wav").unlink(missing_ok=True)
    (folder / "label.json").write_text(json.dumps({"bpm": bpm, "bars": 8, "graph": bass_graph, "bass": label}))


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--render", default=RENDER)
    ap.add_argument("--only", nargs="*")
    a = ap.parse_args(argv)
    out = Path(a.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    graphs = sorted({g for _, _, g, *_ in LOOPS.values() if g})
    shifts = {g: shift_of(a.render, out, g) for g in graphs}
    (out / "shifts.json").write_text(json.dumps(shifts))
    (out / "pass.wav").unlink(missing_ok=True)
    print(json.dumps(shifts))
    for name in a.only or LOOPS:
        make(a.render, out, name, shifts)
        print(name)


if __name__ == "__main__":
    main()
