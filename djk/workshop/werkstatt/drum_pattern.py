"""The drum pattern of a piece of audio: which drum plays on which step of the grid, how hard and how far off the grid.

  detect(x)             hits [{voice, t, amp}] in a mono 48 kHz signal that holds drums (a drum loop, a drum stem)
  fold(hits, ...)       the hits of several bars laid over each other into a pattern of 1, 2 or 4 bars
  analyse(x, ...)       both

The voices are kick, snare, clap, hat (closed), openhat, ride. A small network (drum_pattern.npz, six convolutions over a mel spectrum, trained by
drum_pattern_train.py on our own drum graphs, synthesized hits and local drum samples) says per 5 ms frame which drum starts there; this file runs it in numpy.
The exact time and the strength of each hit are then read from the signal in the frequency range of that drum, so both are measured, not guessed.

A pattern: {"bars": 1|2|4, "anchor_ms": ms taken off every hit (the offset of the beats against the grid), "voices": {voice: [{step, vel, off}]}}
with step in sixteenths from the start of the pattern, vel 1..127 (relative to the loudest hit of that voice) and off in percent of a sixteenth
(the field `versatz` of a note: swing stays).

Command line (the page server starts it as a child process, low priority):
  python -m werkstatt.drum_pattern --source X.wav|X.f32 [--f0 N] --bpm B --source-bars S [--bars 1|2|4] [--separate] [--cyclic] [--downbeat N]
                                  [--notes [--bass-source Y.wav|Y.f32]]
X.f32 is 48 kHz stereo float32. --separate takes the drums out of a full mix first (werkstatt.stems, a child process: GPU, else CPU).
--cyclic says the range is a loop: it is repeated around itself before the separation, so the separator has context at both ends.
--downbeat: the frame inside a loop where a bar begins (a loop set from beat 2): the range is turned so that step 0 is that bar line.
--notes reads the bass line too (werkstatt.bass_notes): from the bass stem of the separation, or from --bass-source (a bass stem of the same range;
f0, downbeat and cyclic apply to it as to the source). The answer gains "bass": [{step, len, midi, vel}] and "bass_state": ok|none|unsure.
stdout: one JSON line {"status": "ok", ...pattern, "separated": bool} or {"status": "fehler", "grund": ..., "text": ...}, exit code != 0.
"""
import argparse
import json
import subprocess
import sys
import tempfile
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import signal

from werkstatt import bass_notes

SR = 48000
VOICES = ("kick", "snare", "clap", "hat", "openhat", "ride")
BARS = (1, 2, 4)
N_FFT, HOP, N_MEL = 2048, 256, 64
MODEL = Path(__file__).resolve().parent / "drum_pattern.npz"
# the frequency range in which time and strength of a hit are read
BANDS = {"kick": (30, 140), "snare": (170, 5000), "clap": (700, 5000), "hat": (7000, 16000), "openhat": (7000, 16000), "ride": (3000, 12000)}
MIN_GAP_S = 0.038          # two hits of one drum closer than this are one (a 1/32 at 180 bpm is 41 ms)
# voices the network names both for one sound: at one instant only the more probable one counts
CHOICE = (("hat", "openhat"), ("snare", "clap"))
MIN_OFF = 3                # percent of a step below which a hit is on the grid
MARGIN_S = 0.3             # silence or wrapped signal around the signal for the network


# ---------- features ----------
@lru_cache(maxsize=1)
def _mel_bank():
    mel = lambda f: 2595 * np.log10(1 + f / 700)
    points = 700 * (10 ** (np.linspace(mel(30), mel(18000), N_MEL + 2) / 2595) - 1)
    freqs = np.arange(N_FFT // 2 + 1) * SR / N_FFT
    bank = np.zeros((N_MEL, len(freqs)), np.float32)
    for m in range(N_MEL):
        lo, mid, hi = points[m], points[m + 1], points[m + 2]
        tri = np.maximum(0, np.minimum((freqs - lo) / (mid - lo), (hi - freqs) / (hi - mid)))
        if not tri.any():                                  # narrower than one bin (the lowest bands): take the nearest one
            tri[np.argmin(np.abs(freqs - mid))] = 1
        bank[m] = tri / tri.sum()
    return bank


def features(x):
    """(2 * N_MEL, frames): the log mel spectrum and its rise over two frames. Frame i is centred on sample i * HOP. Level independent."""
    x = np.asarray(x, np.float32)
    top = float(np.percentile(np.abs(x), 99.9)) if len(x) else 0.0
    x = x / (top + 1e-9)
    padded = np.pad(x, (N_FFT // 2, N_FFT // 2))
    frames = np.lib.stride_tricks.sliding_window_view(padded, N_FFT)[::HOP]
    window = np.hanning(N_FFT).astype(np.float32)
    mags = []
    for i in range(0, len(frames), 2048):
        mags.append(np.abs(np.fft.rfft(frames[i:i + 2048] * window, axis=1)).astype(np.float32))
    spec = np.concatenate(mags) @ _mel_bank().T
    log = np.log1p(spec).T.astype(np.float32)
    rise = np.zeros_like(log)
    rise[:, 2:] = np.maximum(0, log[:, 2:] - log[:, :-2])
    return np.concatenate([log, rise])


# ---------- the network ----------
def _conv(x, w, b, dilation):
    """x (channels, T), w (out, in, k): convolution over time with the same length out."""
    k = w.shape[2]
    pad = dilation * (k // 2)
    padded = np.pad(x, ((0, 0), (pad, pad)))
    out = np.repeat(b[:, None], x.shape[1], axis=1)
    for j in range(k):
        out += w[:, :, j] @ padded[:, j * dilation:j * dilation + x.shape[1]]
    return out


@lru_cache(maxsize=2)
def load_model(path=str(MODEL)):
    with np.load(path) as z:
        layers = [(z[f"w{i}"], z[f"b{i}"], int(z["dilation"][i])) for i in range(len(z["dilation"]))]
        return {"layers": layers, "threshold": z["threshold"].astype(float), "offset_s": z["offset_s"].astype(float)}


def activations(model, x):
    """(voices, frames) in 0..1."""
    h = features(x)
    for i, (w, b, d) in enumerate(model["layers"]):
        h = _conv(h, w, b, d)
        if i < len(model["layers"]) - 1:
            h = np.maximum(h, 0)
    return 1 / (1 + np.exp(-h))


# ---------- hits ----------
def _peaks(a, threshold):
    """Frames of the local maxima above the threshold, at least MIN_GAP_S apart (the higher one wins)."""
    gap = int(round(MIN_GAP_S * SR / HOP))
    found = []
    for i in np.argsort(a)[::-1]:
        if a[i] < threshold:
            break
        if all(abs(int(i) - j) >= gap for j in found):
            found.append(int(i))
    return sorted(found)


def _envelope(x, lo, hi):
    sos = signal.butter(4, [lo, hi], "bandpass", fs=SR, output="sos")
    y = signal.sosfiltfilt(sos, x)
    from scipy.fft import next_fast_len
    env = np.abs(signal.hilbert(y, next_fast_len(len(y)))[:len(y)])
    return np.convolve(env, np.ones(96) / 96, "same")     # 2 ms


def _onset(env, t):
    """(seconds, strength) of the hit the network saw at t: the half-way point of the rise, and the rise of the level."""
    i = int(t * SR)
    a, b = max(0, i - int(0.025 * SR)), min(len(env), i + int(0.045 * SR))
    if b - a < 2:
        return t, 0.0
    peak_at = a + int(np.argmax(env[a:b]))
    peak = float(env[peak_at])
    start = max(0, peak_at - int(0.035 * SR))
    low_at = start + int(np.argmin(env[start:peak_at + 1]))
    low = float(env[low_at])
    half = low + 0.5 * (peak - low)
    over = np.flatnonzero(env[low_at:peak_at + 1] >= half)
    at = (low_at + int(over[0])) / SR if len(over) else t
    if abs(at - t) > 0.03:                                  # the range holds another drum's energy only: keep the network's time
        at = t
    return at, float(np.sqrt(max(peak ** 2 - low ** 2, 0)))


def detect(x, model=None, cyclic=True):
    """Hits of a mono 48 kHz signal, sorted by time. cyclic: the signal is a loop (a hit on its very start is found)."""
    x = np.asarray(x, np.float64)
    if len(x) == 0 or float(np.max(np.abs(x))) < 1e-4:
        return []
    model = model or load_model()
    m = int(MARGIN_S * SR)
    if cyclic:
        around = np.pad(x, (m, m), mode="wrap")
    else:
        around = np.pad(x, (m, m))
    act = activations(model, around.astype(np.float32))
    length = len(x) / SR
    raw = []
    for v, voice in enumerate(VOICES):
        frames = _peaks(act[v], model["threshold"][v])
        if not frames:
            continue
        env = _envelope(around, *BANDS[voice])
        for f in frames:
            t, amp = _onset(env, f * HOP / SR)
            t = t - MARGIN_S - model["offset_s"][v]
            if -0.02 <= t < length - 0.02:
                raw.append({"voice": voice, "t": t, "amp": amp, "p": float(act[v][f])})
    for pair in CHOICE:
        drop = [h for h in raw if h["voice"] in pair and any(o["voice"] in pair and o["voice"] != h["voice"] and abs(o["t"] - h["t"]) < MIN_GAP_S
                                                            and o["p"] > h["p"] for o in raw)]
        raw = [h for h in raw if h not in drop]
    return sorted(raw, key=lambda h: h["t"])


# ---------- the pattern ----------
def fold(hits, bpm, source_bars, bars):
    """The hits of `source_bars` bars from a bar line, laid into a pattern of `bars` bars: a step belongs to the pattern when the drum plays there in
    at least half of the repetitions."""
    bars = min(bars, max(1, int(round(source_bars))))
    total = max(16, int(round(source_bars * 16)))
    cycle = bars * 16
    step_s = 15.0 / bpm
    placed = {}                                             # (voice, step in the source) -> (off, amp)
    for h in hits:
        pos = h["t"] / step_s
        step = int(np.floor(pos + 0.5))
        key = (h["voice"], step % total)
        if key not in placed or placed[key][1] < h["amp"]:
            placed[key] = ((pos - step) * 100, h["amp"])
    on_beat = [off for (_, step), (off, _) in placed.items() if step % 4 == 0]
    anchor = float(np.median(on_beat)) if len(on_beat) >= 2 else 0.0
    slots = {}
    for (voice, step), (off, amp) in placed.items():
        slots.setdefault((voice, step % cycle), []).append((off - anchor, amp))
    voices = {}
    for (voice, idx), found in sorted(slots.items(), key=lambda kv: (VOICES.index(kv[0][0]), kv[0][1])):
        repetitions = len(range(idx, total, cycle))
        if len(found) * 2 < repetitions:
            continue
        off = float(np.median([f[0] for f in found]))
        off = 0 if abs(off) < MIN_OFF else int(round(max(-50.0, min(50.0, off))))
        voices.setdefault(voice, []).append({"step": idx, "off": off, "amp": float(np.median([f[1] for f in found]))})
    for found in voices.values():
        top = max(f["amp"] for f in found) or 1.0
        for f in found:
            f["vel"] = int(max(1, min(127, round(127 * f.pop("amp") / top))))
    return {"bars": bars, "anchor_ms": round(anchor / 100 * step_s * 1000, 1), "voices": voices}


def analyse(x, bpm, source_bars, bars, model=None, cyclic=True):
    if source_bars < 1:                                     # a loop shorter than a bar repeats until the bar is full
        x = np.tile(x, int(round(1 / source_bars)))
        source_bars = 1
    return fold(detect(x, model=model, cyclic=cyclic), bpm, source_bars, bars)


# ---------- command line ----------
class PatternError(Exception):
    def __init__(self, reason, text=""):
        super().__init__(text or reason)
        self.reason = reason


def read_range(source, f0, frames):
    """Stereo float32 (frames, 2) of a WAV or raw .f32 file from frame f0; zeros behind the end."""
    path = Path(source)
    if not path.is_file():
        raise PatternError("datei", f"no such file: {source}")
    if path.suffix == ".f32":
        total = path.stat().st_size // 8
        mm = np.memmap(path, dtype="<f4", mode="r", shape=(total, 2)) if total else np.zeros((0, 2), np.float32)
        part = np.array(mm[max(0, f0):max(0, f0 + frames)], np.float32)
    else:
        import soundfile as sf
        data, rate = sf.read(path, dtype="float32", always_2d=True)
        if rate != SR:
            data = signal.resample_poly(data, SR, rate, axis=0).astype(np.float32)
        data = data[:, :2] if data.shape[1] > 1 else np.repeat(data, 2, axis=1)
        part = data[max(0, f0):max(0, f0 + frames)]
    out = np.zeros((frames, 2), np.float32)
    lead = max(0, -f0)
    out[lead:lead + len(part)] = part[:frames - lead]
    return out


def separate(audio, work, device="auto"):
    """The stems {name: audio} of stereo float32 audio, by werkstatt.stems in its own process (the model and its memory are gone when it ends).
    A busy graphics card does not end the run: the CPU path takes over (slower, a few seconds for a short range). A stem that holds next to
    nothing has no file and is missing from the answer."""
    source = Path(work) / "range.f32"
    np.asarray(audio, "<f4").tofile(source)
    result = {}
    for dev in (device, "cpu"):
        out = Path(work) / f"stems-{dev}"
        out.mkdir(exist_ok=True)
        run = subprocess.run([sys.executable, "-m", "werkstatt.stems", "--quelle", str(source), "--f0", "0", "--f1", str(len(audio)),
                              "--aus", str(out), "--geraet", dev], cwd=Path(__file__).resolve().parents[1], stdout=subprocess.PIPE, text=True)
        try:
            result = json.loads(run.stdout.strip().splitlines()[-1])
        except (IndexError, ValueError):
            result = {"status": "fehler", "grund": "stems_crashed", "text": f"exit code {run.returncode}"}
        if result.get("status") == "ok":
            return {f.stem: np.fromfile(f, "<f4").reshape(-1, 2)[:len(audio)] for f in out.glob("*.f32")}
        if result.get("grund") not in ("gpu_belegt", "keine_gpu"):
            break
    raise PatternError(result.get("grund", "stems_fehler"), result.get("text", ""))


def run(a):
    frames = int(round(a.source_bars * 4 * 60.0 / a.bpm * SR))
    audio = read_range(a.source, a.f0, frames)
    if a.downbeat:
        audio = np.roll(audio, -a.downbeat, axis=0)
    bass = None
    if a.separate:
        copies = 3 if a.cyclic else 1
        with tempfile.TemporaryDirectory(prefix="drum-pattern-") as work:
            stems = separate(np.tile(audio, (copies, 1)), work, a.device)
        middle = slice(frames * (copies // 2), frames * (copies // 2) + frames)
        audio = stems["drums"][middle]
        bass = stems["bass"][middle] if "bass" in stems else None
    elif a.notes and a.bass_source:                         # a stem of its own: the same range, turned like the drums
        try:
            bass = read_range(a.bass_source, a.f0, frames)
        except Exception as e:                              # noqa: BLE001 - a bass stem that is gone or broken never takes the beat with it
            print(f"bass stem not read: {e}", file=sys.stderr)
        if bass is not None and a.downbeat:
            bass = np.roll(bass, -a.downbeat, axis=0)
    drums = audio.mean(axis=1)
    pattern = analyse(drums, a.bpm, a.source_bars, a.bars, cyclic=a.cyclic)
    notes = {}
    if a.notes:
        notes = {"bass": [], "bass_state": "none"} if bass is None else bass_notes.analyse(
            bass.mean(axis=1), a.bpm, a.source_bars, a.bars, anchor_ms=pattern["anchor_ms"], cyclic=a.cyclic, against=drums)
    return {"status": "ok", **pattern, **notes, "separated": bool(a.separate)}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    ap.add_argument("--f0", type=int, default=0)
    ap.add_argument("--bpm", type=float, required=True)
    ap.add_argument("--source-bars", type=float, required=True)
    ap.add_argument("--bars", type=int, choices=BARS, default=2)
    ap.add_argument("--separate", action="store_true")
    ap.add_argument("--cyclic", action="store_true")
    ap.add_argument("--downbeat", type=int, default=0)
    ap.add_argument("--notes", action="store_true")
    ap.add_argument("--bass-source")
    ap.add_argument("--device", choices=("auto", "gpu", "cpu"), default="auto")
    a = ap.parse_args(argv)
    try:
        if not (a.bpm > 0 and 0 < a.source_bars <= 64):
            raise PatternError("argumente", "bpm and source-bars must be positive, at most 64 bars")
        out = run(a)
    except PatternError as e:
        out = {"status": "fehler", "grund": e.reason, "text": str(e)}
    except Exception as e:                                  # noqa: BLE001 - every failure becomes the result line
        out = {"status": "fehler", "grund": "lauf", "text": f"{type(e).__name__}: {e}"}
    print(json.dumps(out))
    return 0 if out["status"] == "ok" else 2


if __name__ == "__main__":
    sys.exit(main())
