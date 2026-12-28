"""The notes of the chords and melody of a piece of audio, on the sixteenth grid: what the page writes as the SEQ pattern `notes`.

The network werkstatt.note_poly reads them (weights: note_poly.npz beside this file). About one note in four is wrong or missing (measured on
rendered test loops): good enough to play on with, not a transcription.

Command line (the page server starts it as a child process, low priority):
  python -m werkstatt.note_pattern --source X.wav|X.f32 [--source Y ...] [--f0 N] --bpm B --source-bars S [--bars 1|2|4] [--separate] [--cyclic]
                                   [--downbeat N]
The arguments mean what they mean for werkstatt.drum_pattern. Several sources are stems of the same range and are summed. --separate takes the
harmony out of a full mix first: the stem `other` of werkstatt.stems, with `guitar` and `piano` where the separator gives them a stem of their own.
The pattern holds the first `bars` bars of the range. It is not folded over the repetitions as a drum pattern is: a chord progression longer
than the pattern would mix its chords.
stdout: one JSON line {"status": "ok", "bars", "notes": [{step, len, midi, vel}], "separated": bool} (step and len in sixteenths, midi the pitch
that sounds, vel 30..120 from the level of the note against the loudest one) or {"status": "fehler", "grund", "text"}, exit code != 0.
"""
import argparse
import json
import sys
import tempfile
from pathlib import Path

import numpy as np
from scipy import signal

from werkstatt import drum_pattern as dp

WEIGHTS = Path(__file__).resolve().parent / "note_poly.npz"
HARMONY = ("other", "guitar", "piano")
SILENT = 1e-3              # peak under -60 dBFS: nothing is read
VEL_TOP, VEL_LOW = 120, 30
VEL_PER_DB = 2.5
CARD_FREE_MB = 1500        # the network needs a few hundred MB; with less free it reads on the CPU


def read(x, sr, cyclic, weights=WEIGHTS, device="auto"):
    """Notes [{t, dur, midi, db}] of a mono signal: seconds from its start, db the level of the fundamental when the note starts."""
    import torch
    from werkstatt import note_poly as np_
    x = np.asarray(x, np.float32)
    if not len(x) or float(np.abs(x).max()) < SILENT:
        return []
    y = x if sr == np_.SR else signal.resample_poly(x, np_.SR, sr).astype(np.float32)
    if device == "auto":
        device = "cuda" if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] > CARD_FREE_MB * 2 ** 20 else "cpu"
    try:
        net, th = np_.load(weights, device)
        found = np_.read_notes(net, y, device, loop=cyclic, **th)
        with torch.no_grad():
            spec = net.spectrum(torch.from_numpy(y).to(device)[None])[0].cpu().numpy()
    except RuntimeError as e:
        if device == "cpu":
            raise
        print(f"note network on the card failed, reading on the CPU: {e}", file=sys.stderr)
        return read(x, sr, cyclic, weights, "cpu")
    out = []
    for t, midi, dur in found:
        frame = min(len(spec) - 1, int(t * np_.SR / np_.HOP))
        level = spec[frame:frame + 6, (midi - np_.LOW) * np_.BPS + 1].max()   # the 60 ms from the start on
        out.append({"t": t, "dur": dur, "midi": midi, "db": float(10 * level)})
    return out


def quantise(found, bpm, source_bars, bars, cyclic=True):
    """(bars written, [{step, len, midi, vel}]): the notes on the sixteenth grid, those that start in the first `bars` bars of the range."""
    bars = min(bars, max(1, int(round(source_bars))))
    total = max(16, int(round(source_bars * 16)))
    end = bars * 16
    step_s = 15.0 / bpm
    top = max((n["db"] for n in found), default=0.0)
    placed = {}
    for n in found:
        step = int(np.floor(n["t"] / step_s + 0.5))
        if cyclic:
            step %= total
        if not 0 <= step < end:
            continue
        note = {"step": step, "len": max(1, int(np.floor(n["dur"] / step_s + 0.5))), "midi": int(n["midi"]),
                "vel": int(round(max(VEL_LOW, min(VEL_TOP, VEL_TOP + (n["db"] - top) * VEL_PER_DB))))}
        old = placed.get((step, note["midi"]))
        if old is None or old["vel"] < note["vel"]:
            placed[(step, note["midi"])] = note
    out = sorted(placed.values(), key=lambda n: (n["step"], n["midi"]))
    for i, a in enumerate(out):                              # a note ends where the same pitch starts again, and at the end of the pattern
        nxt = next((b["step"] for b in out[i + 1:] if b["midi"] == a["midi"]), end)
        a["len"] = max(1, min(a["len"], nxt - a["step"]))
    return bars, out


def analyse(x, bpm, source_bars, bars, cyclic=True, weights=WEIGHTS, device="auto"):
    if source_bars < 1:                                      # a loop shorter than a bar repeats until the bar is full
        x = np.tile(x, int(round(1 / source_bars)))
        source_bars = 1
    bars, notes = quantise(read(x, dp.SR, cyclic, weights, device), bpm, source_bars, bars, cyclic)
    return {"bars": bars, "notes": notes}


def run(a):
    frames = int(round(a.source_bars * 4 * 60.0 / a.bpm * dp.SR))
    audio = sum(dp.read_range(s, a.f0, frames) for s in a.source)
    if a.downbeat:
        audio = np.roll(audio, -a.downbeat, axis=0)
    if a.separate:
        copies = 3 if a.cyclic else 1
        with tempfile.TemporaryDirectory(prefix="note-pattern-") as work:
            stems = dp.separate(np.tile(audio, (copies, 1)), work, "auto" if a.device == "auto" else a.device)
        middle = slice(frames * (copies // 2), frames * (copies // 2) + frames)
        audio = sum((stems[k][middle] for k in HARMONY if k in stems), np.zeros((frames, 2), np.float32))
    device = {"gpu": "cuda"}.get(a.device, a.device)
    out = analyse(audio.mean(axis=1), a.bpm, a.source_bars, a.bars, cyclic=a.cyclic, weights=a.weights, device=device)
    return {"status": "ok", **out, "separated": bool(a.separate)}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", action="append", required=True)
    ap.add_argument("--f0", type=int, default=0)
    ap.add_argument("--bpm", type=float, required=True)
    ap.add_argument("--source-bars", type=float, required=True)
    ap.add_argument("--bars", type=int, choices=dp.BARS, default=2)
    ap.add_argument("--separate", action="store_true")
    ap.add_argument("--cyclic", action="store_true")
    ap.add_argument("--downbeat", type=int, default=0)
    ap.add_argument("--weights", default=str(WEIGHTS))
    ap.add_argument("--device", choices=("auto", "gpu", "cpu"), default="auto")
    a = ap.parse_args(argv)
    try:
        if not (a.bpm > 0 and 0 < a.source_bars <= 64):
            raise dp.PatternError("argumente", "bpm and source-bars must be positive, at most 64 bars")
        out = run(a)
    except dp.PatternError as e:
        out = {"status": "fehler", "grund": e.reason, "text": str(e)}
    except Exception as e:                                   # noqa: BLE001 - every failure becomes the result line
        out = {"status": "fehler", "grund": "lauf", "text": f"{type(e).__name__}: {e}"}
    print(json.dumps(out))
    return 0 if out["status"] == "ok" else 2


if __name__ == "__main__":
    sys.exit(main())
