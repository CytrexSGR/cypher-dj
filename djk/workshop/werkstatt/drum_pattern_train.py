"""Trains the network of werkstatt.drum_pattern and writes drum_pattern.npz. Run by hand when the sounds or the network change; the studio only
reads the weights (in numpy).

Training material: single hits of our own drum graphs (drums-909, drums-808, drum-synth, rendered offline with turned knobs), hits synthesized
in numpy and, with --samples, hits of a local drum sample folder; each retuned at random, laid into random grooves with swing, with bass, pads
and voice-like tones under them, then equalised, driven and reverberated at random. Toms, rims, crashes and percussion play too but carry no
label: the network learns to leave them. A fifth of the sample kits (held_out) is never trained on, so the accuracy can be measured on them.

  python -m werkstatt.drum_pattern_train --render-kit <instruments/target/release/examples/render_kit> [--samples DIR] [--clips 4000]
                                         [--device cuda] [--workers 4] [--out FILE]

Needs torch (the workshop venv). The material is made on the CPU; the training itself is short on a graphics card (--device cuda).
"""
import argparse
import hashlib
import json
import multiprocessing
import re
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from scipy import signal

from werkstatt import drum_pattern as dp

SR = dp.SR
ROOT = Path(__file__).resolve().parents[2]
GRAPHS = {
    "drums-909": {"kick": [36], "snare": [38, 40], "clap": [39], "hat": [42, 44], "openhat": [46], "ride": [51],
                  "_other": [37, 41, 45, 48, 49]},
    "drums-808": {"kick": [36, 35], "snare": [38, 40], "clap": [39], "hat": [42], "openhat": [46], "_other": [37, 41, 45, 48, 49, 56, 75]},
    "drum-synth": {"kick": [36], "snare": [38], "clap": [39], "hat": [42], "openhat": [46], "_other": [37, 41, 49]},
}
LEVEL_KNOBS = {"k30", "k31", "k33", "k34", "k35", "k36", "k37", "k38", "k39"}
CLIP_S = 4.0
DILATIONS = (1, 2, 4, 8, 1, 1)
KERNELS = (5, 5, 5, 5, 3, 1)
WIDTH = 48


# ---------- single hits ----------
def knob_numbers(graph):
    """The knobs of a drum graph that shape a sound, from its front panel (none: the graph has no panel file)."""
    try:
        panel = json.loads((ROOT / "instruments" / "modular_dsp" / "paneele" / f"{graph}.json").read_text())
    except FileNotFoundError:
        return []
    found = [c["bind"]["param"] for s in panel["sections"] for c in s.get("controls", []) if "param" in c.get("bind", {})]
    return sorted({int(k[1:]) for k in found if k not in LEVEL_KNOBS})


def read_wav_f32(path):
    import soundfile as sf
    x, _ = sf.read(path, dtype="float32", always_2d=True)
    return x.mean(axis=1)


def render_hit(program, graph, note, knobs, work):
    out = Path(work) / "hit.wav"
    subprocess.run([str(program), str(ROOT / "instruments" / "modular_dsp" / "demos" / f"{graph}.json"), str(out), "--hits", f"{note}@0.01:1.0",
                    "--dauer", "2.0", "--off", "1.9", *[f"{n}={v:.3f}" for n, v in knobs.items()]], check=True, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL)
    return read_wav_f32(out)[int(0.01 * SR):]


def graph_hits(program, rng, per_voice, work):
    pool = {}
    for graph, voices in GRAPHS.items():
        knobs_of = knob_numbers(graph)
        for voice, notes in voices.items():
            for i in range(per_voice):
                knobs = {} if i == 0 else {n: float(np.clip(rng.normal(0.5, 0.2), 0.05, 0.95)) for n in knobs_of}
                x = render_hit(program, graph, int(rng.choice(notes)), knobs, work)
                top = float(np.abs(x).max())
                if top > 0.01:
                    pool.setdefault(voice, []).append(x / top)
    return pool


# A sample folder: per voice (subfolder, file name pattern). "_other" plays unlabelled. Shakers are left out (hat or not is a matter of taste).
SAMPLE_GLOBS = {"kick": [("Kick", "Kick *.wav")], "snare": [("Snare", "Snare *.wav")], "clap": [("Clap", "Clap *.wav")],
                "hat": [("HiHat", "ClosedHH *.wav")], "openhat": [("HiHat", "OpenHH *.wav")], "ride": [("Cymbal", "Ride *.wav")],
                "_other": [("Cymbal", "Crash*.wav"), ("Cymbal", "China*.wav"), ("Snare", "Rim*.wav"), ("Hand Drum", "*.wav"),
                           ("Mallet Drum", "*.wav")]}


def kit_of(name):
    """The kit a sample file belongs to: the first word after its kind ("ClosedHH Stadium 2 V10.wav" -> "stadium")."""
    words = re.sub(r"\.wav$", "", name, flags=re.I).split()
    return (words[1] if len(words) > 1 else words[0]).lower()


def held_out(name):
    """A fifth of the kits is kept for measuring and never trained on."""
    return hashlib.md5(kit_of(name).encode()).digest()[0] % 5 == 0


def read_sample(path, seconds=1.5):
    """A sample as mono at SR, from where its sound starts, peak 1 (None: silent or unreadable)."""
    import soundfile as sf
    try:
        x, rate = sf.read(path, dtype="float32", always_2d=True)
    except (RuntimeError, OSError):
        return None
    x = x.mean(axis=1)
    if rate != SR:
        x = signal.resample_poly(x, SR, rate).astype(np.float32)
    top = float(np.abs(x).max()) if len(x) else 0.0
    if len(x) < 100 or top < 0.05:
        return None
    first = int(np.argmax(np.abs(x) > 0.01 * top))
    return x[first:first + int(seconds * SR)] / top


def sample_hits(folder, rng, per_voice):
    pool = {}
    for voice, globs in SAMPLE_GLOBS.items():
        files = sorted(f for sub, pattern in globs for f in (Path(folder) / sub).glob(pattern) if not held_out(f.name))
        for i in rng.permutation(len(files))[:per_voice]:
            x = read_sample(files[i])
            if x is not None:
                pool.setdefault(voice, []).append(np.asarray(x, np.float32))
    return pool


def retune(x, rng):
    """The hit played faster or slower (up to four semitones), now and then cut shorter."""
    ratio = float(2 ** (rng.uniform(-4, 4) / 12))
    y = np.interp(np.arange(int(len(x) / ratio)) * ratio, np.arange(len(x)), x)
    if rng.random() < 0.25 and len(y) > SR // 20:
        cut = int(rng.uniform(SR // 25, len(y)))
        fade = min(480, cut)
        y = y[:cut].copy()
        y[cut - fade:] *= np.linspace(1, 0, fade)
    return y


def _env(n, tau):
    return np.exp(-np.arange(n) / (tau * SR))


def _band(x, lo, hi, order=2):
    return signal.sosfilt(signal.butter(order, [lo, min(hi, 22000)], "bandpass", fs=SR, output="sos"), x)


def _norm(x):
    return (x / (np.abs(x).max() + 1e-9)).astype(np.float32)


def synth_hit(voice, rng):
    """One synthesized hit of a voice with random properties."""
    u = rng.uniform
    lu = lambda a, b: float(np.exp(u(np.log(a), np.log(b))))
    if voice == "kick":
        n = int(SR * lu(0.15, 0.8))
        f = lu(36, 75) + lu(60, 300) * _env(n, lu(0.006, 0.05))
        x = np.sin(2 * np.pi * np.cumsum(f) / SR + u(0, 1)) * _env(n, lu(0.04, 0.3)) * np.minimum(1, np.arange(n) / (lu(0.0003, 0.004) * SR))
        x += u(0, 0.4) * _band(rng.standard_normal(n), 1500, 9000) * _env(n, lu(0.001, 0.006))
        return _norm(np.tanh(x * lu(0.7, 5)))
    if voice == "snare":
        n = int(SR * lu(0.12, 0.6))
        t = np.arange(n) / SR
        f = lu(150, 270)
        tone = np.sin(2 * np.pi * f * t) + u(0, 0.7) * np.sin(2 * np.pi * f * u(1.5, 2.4) * t)
        noise = _norm(_band(rng.standard_normal(n), lu(400, 3000), lu(6000, 16000)))
        x = u(0.2, 1.0) * tone * _env(n, lu(0.02, 0.1)) + u(0.4, 1.2) * noise * _env(n, lu(0.03, 0.18))
        return _norm(np.tanh(x * lu(0.6, 4)))
    if voice == "clap":
        n = int(SR * lu(0.15, 0.6))
        noise = _norm(_band(rng.standard_normal(n), lu(600, 1400), lu(2500, 9000)))
        env = np.zeros(n)
        at = 0
        for _ in range(int(rng.integers(3, 6))):
            m = int(u(0.007, 0.016) * SR)
            env[at:at + m] = np.maximum(env[at:at + m], _env(m, 0.004))
            at += m
        env[at:] = _env(n - at, lu(0.02, 0.18))
        return _norm(noise * env)
    if voice in ("hat", "openhat"):
        tau = lu(0.004, 0.045) if voice == "hat" else lu(0.07, 0.6)
        n = int(SR * min(1.5, tau * 6 + 0.02))
        t = np.arange(n) / SR
        metal = sum(np.sign(np.sin(2 * np.pi * lu(2000, 9000) * t + u(0, 6))) for _ in range(6))
        x = u(0, 1) * _norm(metal) + u(0, 1) * _norm(rng.standard_normal(n)) + 1e-3 * rng.standard_normal(n)
        x = signal.sosfilt(signal.butter(int(rng.integers(2, 5)), lu(4000, 10000), "highpass", fs=SR, output="sos"), x)
        env = _env(n, tau)
        if voice == "openhat" and rng.random() < 0.5:                 # a gated open hat
            cut = int(u(0.08, 0.4) * SR)
            env[cut:] *= _env(len(env[cut:]), 0.008)
        return _norm(x * env)
    if voice == "ride":
        n = int(SR * u(0.8, 2.0))
        t = np.arange(n) / SR
        base = lu(2500, 5000)
        partials = sum(u(0.2, 1) * np.sin(2 * np.pi * base * r * t + u(0, 6)) for r in rng.uniform(0.6, 2.8, int(rng.integers(6, 20))))
        x = _norm(partials) * u(0.3, 1) + _norm(_band(rng.standard_normal(n), 4000, 14000)) * u(0.05, 0.6)
        ping = lu(0.3, 1.5)
        return _norm(x * (_env(n, ping) + u(0.5, 2) * _env(n, 0.012)))
    # not labelled: tom, rim or percussion, crash
    kind = rng.integers(3)
    if kind == 0:
        n = int(SR * lu(0.15, 0.6))
        f = lu(70, 260) * (1 + u(0, 0.6) * _env(n, 0.03))
        return _norm(np.sin(2 * np.pi * np.cumsum(f) / SR) * _env(n, lu(0.04, 0.2)))
    if kind == 1:
        n = int(SR * 0.15)
        t = np.arange(n) / SR
        return _norm((np.sin(2 * np.pi * lu(400, 2500) * t) + u(0, 1) * np.sin(2 * np.pi * lu(800, 4000) * t)) * _env(n, lu(0.004, 0.05)))
    n = int(SR * u(1.0, 2.0))
    return _norm(_band(rng.standard_normal(n), lu(2000, 5000), 16000) * _env(n, lu(0.3, 1.0)))


# ---------- grooves ----------
def _add(x, hit, at, gain, cut=None):
    """Adds hit at sample `at` (cyclic), cut off with a short fade at `cut` samples."""
    h = hit if cut is None or cut >= len(hit) else hit[:cut] * np.concatenate([np.ones(max(0, cut - 480)), np.linspace(1, 0, min(480, cut))])
    np.add.at(x, (at + np.arange(len(h))) % len(x), gain * h)


def pattern_probabilities(rng, voice):
    s = np.arange(16)
    style = rng.integers(4)
    if voice == "kick":
        p = np.where(s % 4 == 0, 0.6, 0.12)
        if style == 0:
            p = np.where(s % 4 == 0, 1.0, 0.03)
    elif voice == "snare":
        p = np.where((s == 4) | (s == 12), 0.9, 0.08)
        if style == 0:
            p = np.full(16, 0.2)
    elif voice == "clap":
        p = np.where((s == 4) | (s == 12), 0.7, 0.05)
    elif voice == "hat":
        p = [np.full(16, 0.9), np.where(s % 2 == 0, 0.95, 0.05), np.where(s % 4 == 2, 0.9, 0.3), np.full(16, 0.35)][style]
    elif voice == "openhat":
        p = np.where(s % 4 == 2, 0.45, 0.03)
    else:
        p = [np.where(s % 4 == 0, 0.9, 0.05), np.where(s % 2 == 0, 0.9, 0.05), np.where(s % 4 == 2, 0.8, 0.1), np.full(16, 0.25)][style]
    return p


def background(rng):
    """Bass notes, chords and a voice-like tone: what a separator leaves in a drum stem or a full mix carries."""
    n = int(CLIP_S * SR)
    step = 15.0 / rng.uniform(80, 182) * SR
    t = np.arange(n) / SR
    x = np.zeros(n)
    u = rng.uniform
    if rng.random() < 0.55:                                                    # bass line
        level = u(0.05, 0.9)
        for k in range(int(n / step)):
            if rng.random() < 0.35:
                m = int(min(n, step * rng.integers(1, 6)))
                f = 440 * 2 ** ((rng.integers(24, 46) - 69) / 12)
                phase = (f * t[:m]) % 1
                wave = [np.sin(2 * np.pi * phase), 2 * phase - 1, np.sign(phase - 0.5)][rng.integers(3)]
                wave = signal.sosfilt(signal.butter(2, u(120, 1500), "lowpass", fs=SR, output="sos"), wave)
                env = np.minimum(1, np.arange(m) / (u(0.001, 0.03) * SR)) * np.minimum(1, (m - np.arange(m)) / (0.01 * SR))
                _add(x, wave * env, int(k * step), level)
    if rng.random() < 0.45:                                                    # pad or stab
        level = u(0.02, 0.35)
        root = rng.integers(45, 70)
        chord = sum((2 * ((440 * 2 ** ((root + i - 69) / 12) * t + u(0, 1)) % 1) - 1) for i in (0, 3, 7, 10))
        chord = signal.sosfilt(signal.butter(2, u(600, 9000), "lowpass", fs=SR, output="sos"), chord)
        if rng.random() < 0.5:                                                 # stabs
            gate = np.zeros(n)
            for k in range(int(n / step)):
                if rng.random() < 0.15:
                    a = int(k * step)
                    gate[a:a + int(step * u(0.5, 3))] = 1
            chord = chord * np.convolve(gate, np.ones(96) / 96, "same")
        x += level * _norm(chord)
    if rng.random() < 0.25:                                                    # voice-like
        f = u(100, 350) * (1 + 0.02 * np.sin(2 * np.pi * u(4, 7) * t))
        saw = 2 * (np.cumsum(f) / SR % 1) - 1
        voice = _band(saw, 500, 900) + 0.6 * _band(saw, 1100, 2400) + 0.3 * _band(saw, 2500, 3500)
        am = np.clip(signal.sosfilt(signal.butter(2, 4, "lowpass", fs=SR, output="sos"), rng.standard_normal(n)) * 60, 0, 1)
        x += u(0.05, 0.4) * _norm(voice * am)
    return x


def effects(x, rng):
    u = rng.uniform
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    points = np.array([30, 100, 250, 600, 1500, 4000, 9000, 20000])
    gains = rng.normal(0, 4, len(points))
    spec *= 10 ** (np.interp(np.log(f + 1), np.log(points), gains) / 20)
    if rng.random() < 0.2:
        spec *= 1 / (1 + (f / u(7000, 17000)) ** 8)
    x = np.fft.irfft(spec, len(x))
    if rng.random() < 0.35:
        m = int(SR * u(0.08, 0.6))
        ir = rng.standard_normal(m) * _env(m, u(0.03, 0.2))
        wet = signal.fftconvolve(x, ir)[:len(x)]
        x = x + u(0.02, 0.25) * wet * (np.std(x) / (np.std(wet) + 1e-9))
    x = x / (np.abs(x).max() + 1e-9)
    if rng.random() < 0.4:
        drive = u(1, 4)
        x = np.tanh(drive * x)
    return (x + rng.standard_normal(len(x)) * 10 ** (u(-90, -55) / 20)).astype(np.float32)


def clip(pool, rng, tones):
    """(audio, hits {voice: [seconds]}) of one random groove; `tones` is a bank of background loops."""
    n = int(CLIP_S * SR)
    bpm = rng.uniform(80, 182)
    step = 15.0 / bpm * SR
    swing = rng.uniform(0, 0.35) if rng.random() < 0.4 else 0.0
    loose = rng.uniform(0, 0.12) if rng.random() < 0.3 else 0.0
    drums = np.zeros(n)
    times = {v: [] for v in dp.VOICES}
    present = {"kick": 0.95, "snare": 0.75, "clap": 0.35, "hat": 0.8, "openhat": 0.45, "ride": 0.25, "_other": 0.35}
    chosen = {v: retune(pool[v][rng.integers(len(pool[v]))], rng) for v in present}
    levels = {v: 10 ** (rng.uniform(-14, 0) / 20) for v in present}
    steps = int(n / step)
    plan = {}
    for voice, chance in present.items():
        if rng.random() >= chance:
            continue
        p = np.full(16, 0.07) if voice == "_other" else pattern_probabilities(rng, voice)
        bar = rng.random(16) < p
        for k in range(steps):
            if bar[k % 16] if rng.random() < 0.9 else rng.random() < p[k % 16]:
                plan[(voice, k)] = True
    for (voice, k) in list(plan):
        if voice == "hat" and ("openhat", k) in plan:
            del plan[(voice, k)]
    hat_starts = sorted(k for (voice, k) in plan if voice in ("hat", "openhat"))
    for (voice, k) in sorted(plan):
        at = k * step + (swing * step if k % 2 else 0) + rng.normal(0, loose * step)
        at = int(max(0, min(n - 1, at)))
        gain = levels[voice] * (rng.uniform(0.2, 0.6) if rng.random() < 0.25 else rng.uniform(0.7, 1.0))
        cut = None
        if voice == "openhat":
            later = [h for h in hat_starts if h > k]
            cut = int((later[0] - k) * step) if later else None
        _add(drums, chosen[voice], at, gain, cut)
        if voice in times:
            times[voice].append(at / SR)
    x = drums / (np.abs(drums).max() + 1e-9)
    if rng.random() < 0.7:
        x = x + rng.uniform(0.2, 1.0) * np.roll(tones[rng.integers(len(tones))], rng.integers(n))
    return effects(x, rng), times


def labels(times, frames):
    y = np.zeros((len(dp.VOICES), frames), np.float32)
    for v, voice in enumerate(dp.VOICES):
        for t in times[voice]:
            i = int(round(t * SR / dp.HOP))
            for d, val in ((-1, 0.5), (0, 1.0), (1, 0.5)):
                if 0 <= i + d < frames:
                    y[v, i + d] = max(y[v, i + d], val)
    return y


# ---------- the network ----------
def train(x, y, epochs, seed, device):
    import torch
    torch.manual_seed(seed)
    torch.set_num_threads(2)
    layers = []
    channels = 2 * dp.N_MEL
    for i, (k, d) in enumerate(zip(KERNELS, DILATIONS)):
        out = len(dp.VOICES) if i == len(KERNELS) - 1 else WIDTH
        layers.append(torch.nn.Conv1d(channels, out, k, padding=d * (k // 2), dilation=d, bias=i == len(KERNELS) - 1))
        if i < len(KERNELS) - 1:
            layers += [torch.nn.BatchNorm1d(out), torch.nn.ReLU()]
        channels = out
    net = torch.nn.Sequential(*layers).to(device)
    with torch.no_grad():
        layers[-1].bias.fill_(-4.0)
    opt = torch.optim.AdamW(net.parameters(), lr=6e-3, weight_decay=0.01)
    batch = 16
    steps = len(x) // batch
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 6e-3, total_steps=steps * epochs, pct_start=0.1)
    weight = torch.tensor(4.0, device=device)
    rng = np.random.default_rng(seed)
    for epoch in range(epochs):
        order = rng.permutation(len(x))
        total = 0.0
        for s in range(steps):
            i = order[s * batch:(s + 1) * batch]
            xb = torch.from_numpy(x[i]).to(device).float()
            yb = torch.from_numpy(y[i]).to(device)
            if rng.random() < 0.5:                                        # holes in the spectrum, as a separator leaves them
                lo = int(rng.integers(0, dp.N_MEL - 6))
                xb[:, lo:lo + 6] *= float(rng.uniform(0, 0.6))
                xb[:, dp.N_MEL + lo:dp.N_MEL + lo + 6] *= float(rng.uniform(0, 0.6))
            out = net(xb)
            loss = torch.nn.functional.binary_cross_entropy_with_logits(out, yb, pos_weight=weight)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            total += loss.detach()
        total = float(total)
        print(f"epoch {epoch + 1}/{epochs} loss {total / steps:.4f}", flush=True)
    return net.eval().cpu()


def export(net):
    """Weights as numpy, the batch norms folded into their convolutions."""
    import torch
    out = []
    mods = list(net)
    i = 0
    while i < len(mods):
        conv = mods[i]
        w = conv.weight.detach().numpy().copy()
        if i + 1 < len(mods) and isinstance(mods[i + 1], torch.nn.BatchNorm1d):
            bn = mods[i + 1]
            scale = (bn.weight / torch.sqrt(bn.running_var + bn.eps)).detach().numpy()
            w *= scale[:, None, None]
            b = (bn.bias.detach().numpy() - bn.running_mean.detach().numpy() * scale)
            i += 3
        else:
            b = conv.bias.detach().numpy().copy()
            i += 1
        out.append((w.astype(np.float32), b.astype(np.float32)))
    return out


def save(path, layers, threshold, offset_s):
    data = {"dilation": np.array(DILATIONS), "threshold": np.array(threshold), "offset_s": np.array(offset_s)}
    for i, (w, b) in enumerate(layers):
        data[f"w{i}"], data[f"b{i}"] = w.astype(np.float16).astype(np.float32), b
    np.savez_compressed(path, **data)


def match(found, truth, tolerance=0.03):
    """(hits, false alarms, misses, time errors of the hits) of two lists of seconds."""
    left = sorted(truth)
    errors = []
    false = 0
    for t in sorted(found):
        near = [u for u in left if abs(u - t) <= tolerance]
        if near:
            best = min(near, key=lambda u: abs(u - t))
            left.remove(best)
            errors.append(t - best)
        else:
            false += 1
    return len(errors), false, len(left), errors


# ---------- making the material, in worker processes (fork: the pool is shared, not copied) ----------
_MATERIAL = {}


def _clip_job(seed):
    audio, times = clip(_MATERIAL["pool"], np.random.default_rng(seed), _MATERIAL["tones"])
    f = dp.features(audio)
    return f.astype(np.float16), labels(times, f.shape[1])


def _calibration_job(seed):
    x, times = clip(_MATERIAL["pool"], np.random.default_rng(seed), _MATERIAL["tones"])
    return dp.detect(x, model={**_MATERIAL["model"], "threshold": np.full(len(dp.VOICES), 0.15)}, cyclic=False), times


def made(job, seeds, workers):
    if workers <= 1:
        yield from map(job, seeds)
        return
    with multiprocessing.get_context("fork").Pool(workers) as procs:
        yield from procs.imap(job, seeds, chunksize=8)


def calibrate(path, layers, seed, workers, clips=160):
    """Threshold and time offset per voice from fresh grooves."""
    save(path, layers, [0.02] * len(dp.VOICES), [0.0] * len(dp.VOICES))
    dp.load_model.cache_clear()
    _MATERIAL["model"] = dp.load_model(str(path))
    runs = list(made(_calibration_job, range(seed, seed + clips), workers))
    threshold, offsets = [], []
    for voice in dp.VOICES:
        best = (0, 0.5, 0.0)
        for th in np.arange(0.2, 0.96, 0.05):
            hit = false = miss = 0
            errors = []
            for found, times in runs:
                h, f, m, e = match([d["t"] for d in found if d["voice"] == voice and d["p"] >= th], times[voice])
                hit, false, miss, errors = hit + h, false + f, miss + m, errors + e
            score = 2 * hit / max(1, 2 * hit + false + miss)
            if score > best[0]:
                best = (score, float(th), float(np.median(errors)) if errors else 0.0)
        print(f"{voice:8s} F1 {best[0]:.3f} threshold {best[1]:.2f} offset {best[2] * 1000:+.1f} ms", flush=True)
        threshold.append(best[1])
        offsets.append(best[2])
    return threshold, offsets


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--render-kit", required=True)
    ap.add_argument("--clips", type=int, default=4000)
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--device", default="cpu", help="cpu or cuda (a few minutes, about 1 GB of graphics memory)")
    ap.add_argument("--hits-per-graph", type=int, default=16)
    ap.add_argument("--samples", help="a drum sample folder (Kick/, Snare/, Clap/, HiHat/, Cymbal/, ...)")
    ap.add_argument("--samples-per-voice", type=int, default=700)
    ap.add_argument("--workers", type=int, default=1, help="processes that make the material")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--out", default=str(dp.MODEL))
    a = ap.parse_args(argv)
    rng = np.random.default_rng(a.seed)
    with tempfile.TemporaryDirectory() as work:
        pool = graph_hits(Path(a.render_kit).resolve(), rng, a.hits_per_graph, work)
    samples = sample_hits(a.samples, rng, a.samples_per_voice) if a.samples else {}
    for voice in (*dp.VOICES, "_other"):
        have = pool.setdefault(voice, [])
        have += [synth_hit(voice, rng) for _ in range(max(250, 3 * len(have)))]
        real = samples.get(voice, [])
        have += real
        print(f"{voice}: {len(have)} hits, {len(real)} of them samples", flush=True)
    _MATERIAL["pool"] = pool
    _MATERIAL["tones"] = [background(rng) for _ in range(300)]
    print("background loops made", flush=True)
    x = y = None
    for i, (f, lab) in enumerate(made(_clip_job, range(a.seed * 1_000_000, a.seed * 1_000_000 + a.clips), a.workers)):
        if x is None:
            x = np.zeros((a.clips, *f.shape), np.float16)
            y = np.zeros((a.clips, *lab.shape), np.float32)
        x[i], y[i] = f, lab
        if i % 500 == 0:
            print(f"clip {i}", flush=True)
    net = train(x, y, a.epochs, a.seed, a.device)
    del x, y
    layers = export(net)
    threshold, offsets = calibrate(Path(a.out), layers, a.seed * 1_000_000 + a.clips, a.workers)
    save(Path(a.out), layers, threshold, offsets)


if __name__ == "__main__":
    main()
