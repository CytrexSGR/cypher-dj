"""Trains werkstatt.note_poly on material of the TRAIN graphs of loop_truth_split.json. Run by hand:

  python -m werkstatt.note_poly_train bank  --render-kit <render_kit> --dir D     up to 5 presets per train graph, every pitch, 2 gates (CPU)
  python -m werkstatt.note_poly_train stems --dir D                               full mixes through our separator (graphics card)
  python -m werkstatt.note_poly_train train --dir D --minutes 18 [--resume PT]    writes D/note_poly.pt and tunes the two thresholds

The loops are composed by loop_truth (same keys, rhythms and chords, other seeds) and laid from the note bank while training runs, with
effects, leaked drums and bass, simple synthetic voices, and random equalisation on the spectrum. Four train graphs are held out: the
thresholds are chosen on their loops and on stems, never on a test graph.
"""
import argparse
import concurrent.futures
import hashlib
import json
import math
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from scipy import signal

from werkstatt import loop_truth as lt
from werkstatt import note_poly as np_

SR = np_.SR
CLIP = 4 * SR
FRAMES = CLIP // np_.HOP + 1
GATES = (0.22, 1.8)
TAIL = 0.5
RANGES = {"bass": range(24, 61), "keys": range(36, 85), "pad": range(36, 85), "lead": range(36, 85)}
DRUMS = {"kick": (36,), "snare": (38,), "hat": (42,)}
PER_GRAPH = 5                                  # presets per graph in the bank
CLASSES = (("chords", 0.42), ("lead", 0.18), ("mix", 0.33), ("bass", 0.07))


def held_out(presets):
    """One train graph per pitched role, the one with the highest SHA-1 of the name."""
    return {max({p["graph"] for p in presets if p["role"] == role}, key=lambda g: hashlib.sha1(g.encode()).hexdigest())
            for role in ("bass", "keys", "pad", "lead")}


# ---------- the note bank ----------
def bank(program, out, workers=8):
    """out/bank.f32 (mono float16 at SR) and out/bank.json. A note is rendered held for a gate and followed by TAIL seconds."""
    def render(preset, hits, gate, seconds, knobs):
        return lt.render_kit(program, preset, hits, gate, seconds, knobs)

    out.mkdir(parents=True, exist_ok=True)
    split = lt.load_split()
    chosen, seen = [], {}
    for p in sorted(lt.factory_presets(), key=lambda p: hashlib.sha1(p["name"].encode()).hexdigest()):
        if split.get(p["graph"], "train") != "train":
            continue
        seen[p["graph"]] = seen.get(p["graph"], 0) + 1
        if seen[p["graph"]] <= PER_GRAPH:
            chosen.append(p)

    def one(p):
        try:
            offset, why = lt.sounding_offset(render, p, lt.PROBES[p["role"]])
            if why:
                return None
            pitches = DRUMS.get(p["role"]) or RANGES[p["role"]]
            gates = (0.2,) if p["role"] in DRUMS else GATES
            notes = {}
            for g, gate in enumerate(gates):
                slot = gate + TAIL
                hits = [(m - offset, i * slot, 0.8) for i, m in enumerate(pitches) if 0 <= m - offset <= 127]
                sounding = [m for m in pitches if 0 <= m - offset <= 127]
                x = render(p, hits, gate, slot * len(hits), None).mean(axis=1)
                x = signal.resample_poly(x, 1, 2)
                step = int(round(slot * SR))
                for i, m in enumerate(sounding):
                    notes[(m, g)] = x[int(round(i * slot * SR)):][:step].copy()
            top = max(float(np.abs(v).max()) for v in notes.values())
            return (p, {k: (v / top).astype(np.float16) for k, v in notes.items() if np.abs(v).max() > 0.02 * top}) if top > 0.005 else None
        except RuntimeError as e:
            print("skipped", p["name"], str(e)[:120], flush=True)
            return None

    index, at = [], 0
    with open(out / "bank.f32", "wb") as f, concurrent.futures.ThreadPoolExecutor(workers) as pool:
        for done, result in enumerate(pool.map(one, chosen)):
            if done % 20 == 0:
                print(f"bank {done}/{len(chosen)}", flush=True)
            if result is None:
                continue
            p, notes = result
            entry = {"name": p["name"], "graph": p["graph"], "role": p["role"], "notes": {}}
            for (m, g), v in notes.items():
                f.write(v.tobytes())
                entry["notes"][f"{m}/{g}"] = (at, len(v))
                at += len(v)
            index.append(entry)
    (out / "bank.json").write_text(json.dumps({"held_out": sorted(held_out(index)), "presets": index}))
    print("presets in the bank", len(index), "samples", at)


class Bank:
    def __init__(self, folder, part):
        """part: "fit" (all train graphs but the held out ones) or "val" (the held out graphs, drums shared)."""
        d = json.loads((folder / "bank.json").read_text())
        self.data = np.memmap(folder / "bank.f32", np.float16, "r")
        self.roles = {}
        for p in d["presets"]:
            if p["role"] not in DRUMS and (p["graph"] in d["held_out"]) != (part == "val"):
                continue
            notes = {}
            for key, at in p["notes"].items():
                m, g = key.split("/")
                notes.setdefault(int(m), {})[int(g)] = at
            self.roles.setdefault(p["role"], []).append({**p, "notes": notes, "offset": 0, "knobs": {}})

    def note(self, preset, midi, dur, release):
        """The note `midi` held for `dur` seconds (None when the bank has none)."""
        have = preset["notes"].get(midi)
        if not have:
            return None, 0.0
        g = min((g for g in have if GATES[g] >= dur), default=max(have))
        dur = min(dur, GATES[g])
        at, n = have[g]
        x = self.data[at:at + n].astype(np.float32)
        off = int((dur + 0.005) * SR)
        if off < len(x):
            x[off:] *= np.exp(-np.arange(len(x) - off) / (release * SR))
        return x, dur


# ---------- loops ----------
def synth_voice(r):
    """A simple random voice (additive, detuned, optionally decaying brightness), so the network does not only know our graphs."""
    partials = np.arange(1, int(r.integers(2, 16)))
    amps = partials ** -float(r.uniform(0.4, 2.0)) * r.uniform(0.2, 1.0, len(partials))
    if r.random() < 0.25:
        amps[partials % 2 == 0] *= 0.1
    return {"partials": partials, "amps": amps, "detune": [0.0] + ([float(r.uniform(0.02, 0.15)), -float(r.uniform(0.02, 0.15))] if r.random() < 0.4 else []),
            "attack": float(r.uniform(0.002, 0.04)), "decay": float(r.uniform(0.1, 3.0)), "bright": float(r.uniform(0, 8.0)) if r.random() < 0.5 else 0.0}


def synth_note(voice, midi, dur, release, r):
    n = int((dur + min(0.4, 4 * release)) * SR)
    t = np.arange(n) / SR
    x = np.zeros(n)
    for cents in voice["detune"]:
        f = 440.0 * 2 ** ((midi - 69 + cents) / 12)
        for k, a in zip(voice["partials"], voice["amps"]):
            if k * f > 0.45 * SR:
                break
            tone = a * np.sin(2 * np.pi * k * f * t + float(r.uniform(0, 6.28)))
            x += tone * np.exp(-voice["bright"] * (k - 1) / 8 * t) if voice["bright"] else tone
    env = np.minimum(1.0, t / voice["attack"]) * np.exp(-t / voice["decay"])
    env[t > dur] *= np.exp(-(t[t > dur] - dur) / release)
    x *= env
    return (x / max(np.abs(x).max(), 1e-9)).astype(np.float32)


def add_wrapped(buf, x, at):
    n = len(buf)
    at %= n
    while len(x):
        k = min(len(x), n - at)
        buf[at:at + k] += x[:k]
        x, at = x[k:], 0


def lay(bank_, r, klass, seed, synth=0.35):
    """(loop audio per part, [(t, midi, dur)] per part, seconds) of one composed loop."""
    index = 5 * int(r.integers(200)) + int(r.integers(1, 5))                   # never 0 mod 5: no slides, no glide preset needed
    ctx, parts = lt.compose(seed, klass, index, int(r.integers(0, 10**7)), bank_.roles)
    loop_s = ctx["bars"] * 240.0 / ctx["bpm"]
    audios, truths = [], []
    for preset, notes, _ in parts:
        buf = np.zeros(int(round(loop_s * SR)), np.float32)
        truth = []
        release = float(np.exp(r.uniform(np.log(0.02), np.log(0.35))))
        voice = synth_voice(r) if preset["role"] not in DRUMS and r.random() < synth else None
        shift = 12 * int(r.choice([-1, 1])) if preset["role"] not in DRUMS and preset["role"] != "bass" and r.random() < 0.2 else 0
        cache = {}
        for n in notes:
            midi = n["midi"] + shift
            gain = 0.3 + 0.7 * n["vel"] / 127
            if preset["role"] in DRUMS:
                midi = DRUMS[preset["role"]][0]
                x, dur = bank_.note(preset, midi, 0.2, release)
            elif voice:
                key = (midi, round(n["dur"], 4))
                if key not in cache:
                    cache[key] = synth_note(voice, midi, n["dur"], release, r)
                x, dur = cache[key], n["dur"]
            else:
                x, dur = bank_.note(preset, midi, n["dur"], release)
            if x is None:
                continue
            add_wrapped(buf, x * gain, int(n["t"] * SR))
            truth.append((n["t"], midi, dur))
        top = float(np.abs(buf).max())
        if top > 0:
            buf *= {"kick": 1.0, "snare": 0.7, "hat": 0.35}.get(preset["role"], 0.7) / top
        audios.append(buf)
        truths.append(truth)
    return audios, truths, loop_s


def effects(x, bpm_s, r):
    """Echo, reverb or a moving low-pass, circular like the generator's; or nothing."""
    kind = r.random()
    if kind < 0.17:
        delay = int(bpm_s * float(r.choice([0.5, 0.75])) * SR)
        fb, wet = float(r.uniform(0.3, 0.55)), float(r.uniform(0.2, 0.5))
        return x + sum(wet * fb ** (k - 1) * np.roll(x, k * delay) for k in range(1, 5))
    if kind < 0.34:
        decay = float(r.uniform(0.3, 1.4))
        m = min(len(x), int(2 * decay * SR))
        ir = r.standard_normal(m) * np.exp(-np.arange(m) / (decay * SR / 3))
        ir /= np.sqrt(np.sum(ir ** 2))
        return x + float(r.uniform(0.15, 0.6)) * np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(ir, len(x)), len(x)).astype(np.float32)
    if kind < 0.67:
        _, _, z = signal.stft(np.tile(x, 3), SR, nperseg=1024)
        f = np.linspace(0, SR / 2, z.shape[0])[:, None]
        low, high = float(r.uniform(250, 900)), float(r.uniform(3000, 9000))
        t = np.arange(z.shape[1]) * 512 / len(x)
        cutoff = low * (high / low) ** (0.5 + 0.5 * np.cos(2 * np.pi * t + float(r.uniform(0, 6.28))))
        z = z / np.sqrt(1 + (f / cutoff) ** 8)
        return signal.istft(z, SR, nperseg=1024)[1][len(x):2 * len(x)].astype(np.float32)
    return x


def targets(notes, frames):
    onset, hold = np.zeros((frames, np_.PITCHES), np.float32), np.zeros((frames, np_.PITCHES), np.float32)
    for t, midi, dur in notes:
        p = midi - np_.LOW
        if not 0 <= p < np_.PITCHES:
            continue
        a = int(round(t * SR / np_.HOP))
        if -1 <= a < frames:
            for k, v in ((a - 1, 0.5), (a, 1.0), (a + 1, 0.5)):              # a soft peak, so the network's maximum is the start
                if 0 <= k < frames:
                    onset[k, p] = max(onset[k, p], v)
        hold[max(0, a):max(0, int(round((t + dur) * SR / np_.HOP))), p] = 1.0
    return onset, hold


def clip_of(audio, notes, loop_s, start):
    """CLIP samples of the endless loop from sample `start`, and the targets."""
    x = audio[(start + np.arange(CLIP)) % len(audio)]
    begin, length = start / SR, len(audio) / SR
    moved = [(t - begin + k * length, m, d) for k in range(-1, int(math.ceil((begin + CLIP / SR) / length)) + 1) for t, m, d in notes]
    return x, targets([n for n in moved if n[0] + n[2] > 0 and n[0] < CLIP / SR], FRAMES)


def pick_class(r):
    return CLASSES[int(r.choice(len(CLASSES), p=[w for _, w in CLASSES]))][0]


def loop_of(bank_, r, synth=0.35):
    """One training loop: (audio, pitched notes, seconds, class)."""
    klass = pick_class(r)
    audios, truths, loop_s = lay(bank_, r, klass, int(r.integers(1000, 10**6)), synth)
    levels = [float(10 ** (r.uniform(-8, 0) / 20)) for _ in audios]
    x = sum(a * g for a, g in zip(audios, levels))
    x = effects(x, 60.0 / 120.0 if r.random() < 0.3 else loop_s / 8, r)
    notes = [n for t in truths for n in t]
    if r.random() < 0.3:                                    # leaked drums and bass, not to be read
        leak = ["drums"] + (["bass"] if klass in ("chords", "lead") else [])
        for what in leak:
            if r.random() < 0.7:
                la, _, _ = lay(bank_, r, what, int(r.integers(1000, 10**6)), 0.0)
                y = sum(la)
                y = y[np.arange(len(x)) % len(y)]
                rms = lambda v: float(np.sqrt(np.mean(v ** 2))) + 1e-9
                x = x + y * (rms(x) / rms(y)) * float(10 ** (r.uniform(-30, -12) / 20))
    return np.asarray(x, np.float32), notes, loop_s, klass


# ---------- separated material ----------
def stems(folder, count=250, seed=7, weights=None):
    """Full mixes (drums, bass, chords or lead) through werkstatt.stems; keeps the "other" stem with the notes of its part."""
    out = {}
    for part, n in (("fit", count), ("val", 60)):
        b = Bank(folder, part)
        r = np.random.default_rng([seed, part == "val"])
        long, meta, at = [], [], 0
        for _ in range(n):
            klass = "chords" if r.random() < 0.7 else "lead"
            audios, truths, loop_s = lay(b, r, klass, int(r.integers(1000, 10**6)), 0.35 if part == "fit" else 0.0)
            length = len(audios[0])
            own = effects(audios[0], loop_s / 8, r)
            mix = 0.6 * own
            for what, gain in (("drums", 0.9), ("bass", 0.7)):
                la, _, _ = lay(b, r, what, int(r.integers(1000, 10**6)), 0.0)
                y = sum(la)
                mix = mix + gain * y[np.arange(length) % len(y)]
            mix *= 0.9 / max(float(np.abs(mix).max()), 1e-9)
            piece = mix[np.arange(-SR, length + SR) % length]
            long.append(piece)
            meta.append({"at": at + SR, "n": length, "notes": truths[0], "loop_s": loop_s})
            at += len(piece)
        x = signal.resample_poly(np.concatenate(long), 2, 1).astype("<f4")
        np.repeat(x[:, None], 2, 1).tofile(folder / f"long-{part}.f32")
        parts, chunk = [], 6 * 60 * 2 * SR                                     # in pieces: the separator holds six stems in memory
        for f0 in range(0, len(x), chunk):
            aus = folder / f"sep-{part}-{f0 // chunk:02d}"
            args = [sys.executable, "-m", "werkstatt.stems", "--quelle", str(folder / f"long-{part}.f32"), "--f0", str(f0),
                    "--f1", str(min(f0 + chunk, len(x))), "--aus", str(aus), "--geraet", "gpu"]
            if weights:
                args += ["--gewichte", str(weights)]
            done = subprocess.run(args, capture_output=True, text=True)
            if done.returncode != 0:
                raise RuntimeError(f"separator: {done.returncode} {done.stdout.strip()[-300:]}")
            parts.append(sum(np.fromfile(aus / f"{s}.f32", "<f4").reshape(-1, 2).mean(1)
                             for s in ("other", "guitar", "piano") if (aus / f"{s}.f32").is_file()))
            for f in aus.glob("*.f32"):
                f.unlink()                                                     # our own intermediate files
        signal.resample_poly(np.concatenate(parts), 1, 2).astype(np.float16).tofile(folder / f"other-{part}.f16")
        out[part] = meta
        (folder / f"long-{part}.f32").unlink()
    (folder / "stems.json").write_text(json.dumps(out))


class Separated:
    def __init__(self, folder, part):
        self.meta = json.loads((folder / "stems.json").read_text())[part]
        self.data = np.memmap(folder / f"other-{part}.f16", np.float16, "r")

    def loop(self, i):
        m = self.meta[i]
        x = self.data[m["at"]:m["at"] + m["n"]].astype(np.float32)
        return x, [tuple(n) for n in m["notes"]], m["loop_s"]


# ---------- training ----------
def dataset(folder, seed):
    import torch

    class Clips(torch.utils.data.IterableDataset):
        def __iter__(self):
            info = torch.utils.data.get_worker_info()
            r = np.random.default_rng([seed, info.id if info else 0])
            b, s = Bank(folder, "fit"), Separated(folder, "fit")
            while True:
                if r.random() < 0.2:
                    x, notes, loop_s = s.loop(int(r.integers(len(s.meta))))
                else:
                    x, notes, loop_s, _ = loop_of(b, r)
                for _ in range(2):
                    audio, (onset, hold) = clip_of(x, notes, loop_s, int(r.integers(len(x))))
                    audio = audio / max(float(np.abs(audio).max()), 1e-3) * float(r.uniform(0.2, 0.9))
                    if r.random() < 0.3:
                        audio = audio + r.standard_normal(len(audio)).astype(np.float32) * float(10 ** r.uniform(-4, -2.3))
                    yield audio.astype(np.float32), onset, hold

    return Clips()


def shake(spec, torch):
    """Random equalisation, a coarse band limit like a codec's and a smear in time, on the log spectrum of a batch."""
    b, frames, bins = spec.shape
    curve = torch.nn.functional.interpolate(torch.randn(b, 1, 10, device=spec.device) * 0.45, size=bins, mode="linear", align_corners=True)
    spec = spec + curve * (torch.rand(b, 1, 1, device=spec.device) < 0.8)
    top = torch.randint(230, bins + 60, (b, 1, 1), device=spec.device)
    spec = spec - 3.0 * (torch.arange(bins, device=spec.device) > top)
    for i in range(b):
        if torch.rand(()) < 0.15:
            decay = float(torch.rand(())) * 0.12 + 0.06
            tail = spec[i]
            for k in (4, 8, 16):
                tail = torch.maximum(tail, torch.roll(tail, k, 0) - decay * k)
            spec[i] = tail
    return spec + torch.randn_like(spec) * 0.08


def transpose(spec, onset, hold, torch):
    """Each example of a batch moved by up to five semitones on the spectrum, the targets with it."""
    for i in range(len(spec)):
        k = int(torch.randint(-5, 6, ()))
        if k == 0:
            continue
        floor = spec[i].amin()
        spec[i] = torch.roll(spec[i], k * np_.BPS, 1)
        onset[i], hold[i] = torch.roll(onset[i], k, 1), torch.roll(hold[i], k, 1)
        gone = slice(0, k * np_.BPS) if k > 0 else slice(k * np_.BPS, None)
        spec[i][:, gone] = floor
        edge = slice(0, k) if k > 0 else slice(k, None)
        onset[i][:, edge] = 0
        hold[i][:, edge] = 0
    return spec, onset, hold


def validation(folder, count=60, seed=99):
    r = np.random.default_rng(seed)
    b = Bank(folder, "val")
    clean = []
    while len(clean) < count:
        x, notes, _, klass = loop_of(b, r, synth=0.0)
        if klass != "bass":
            clean.append((x, notes))
    s = Separated(folder, "val")
    return {"clean": clean, "separated": [s.loop(i)[:2] for i in range(len(s.meta))]}


def tune(net, sets, device):
    """The pair of thresholds with the best mean note F1 over the two validation sets."""
    probs = {k: [(np_.probabilities(net, x, device), len(x) / SR, [(t, m) for t, m, _ in notes]) for x, notes in v]
             for k, v in sets.items()}
    best = None
    for on in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8):
        for hold in (0.15, 0.3, 0.5):
            f = {k: lt.scores([lt.match(truth, [(t, m) for t, m, _ in np_.form_notes(*p, on, hold, period)])
                                for p, period, truth in v])["note_f1"]
                 for k, v in probs.items()}
            mean = sum(f.values()) / len(f)
            if best is None or mean > best[0]:
                best = (mean, on, hold, f)
    return {"onset_at": best[1], "hold_at": best[2]}, best[3]


def train(folder, minutes, resume=None, out=None, width=112, batch=12, lr=1.5e-3, seed=1):
    import torch
    torch.manual_seed(seed)
    device = "cuda"
    torch.cuda.set_per_process_memory_fraction(min(1.0, 7.5 * 2**30 / torch.cuda.get_device_properties(0).total_memory))
    out = out or folder / "note_poly.pt"
    net = np_.Net(width).to(device)
    if resume:
        net.load_state_dict(torch.load(resume, map_location=device, weights_only=True)["state"])
    print("parameters", sum(p.numel() for p in net.parameters()), flush=True)
    sets = validation(folder)
    loader = torch.utils.data.DataLoader(dataset(folder, seed), batch_size=batch, num_workers=7, prefetch_factor=4,
                                         worker_init_fn=lambda _: torch.set_num_threads(1))
    opt = torch.optim.AdamW(net.parameters(), lr=lr, weight_decay=0.02)
    scaler = torch.amp.GradScaler()
    loss_fn = torch.nn.functional.binary_cross_entropy_with_logits
    weight_on, weight_hold = torch.tensor(4.0, device=device), torch.tensor(1.5, device=device)
    start, step, seen = time.time(), 0, []
    for audio, onset, hold in loader:
        part = (time.time() - start) / (60 * minutes)
        if part >= 1:
            break
        for g in opt.param_groups:
            g["lr"] = lr * min(1.0, (step + 1) / 200) * (0.03 + 0.97 * 0.5 * (1 + math.cos(math.pi * max(0.0, part))))
        audio, onset, hold = audio.to(device), onset.to(device), hold.to(device)
        with torch.no_grad():
            spec, onset, hold = transpose(net.features(audio), onset, hold, torch)
            spec = shake(spec, torch)
        with torch.autocast("cuda", dtype=torch.float16):
            a, b = net.body(spec)
            loss = loss_fn(a, onset, pos_weight=weight_on) + loss_fn(b, hold, pos_weight=weight_hold)
        opt.zero_grad(set_to_none=True)
        scaler.scale(loss).backward()
        scaler.unscale_(opt)
        torch.nn.utils.clip_grad_norm_(net.parameters(), 3.0)
        scaler.step(opt)
        scaler.update()
        seen.append(float(loss.detach()))
        step += 1
        if step % 500 == 0:
            net.eval()
            _, f = tune(net, {k: v[:20] for k, v in sets.items()}, device)
            net.train()
            print(f"step {step} {time.time() - start:.0f}s loss {np.mean(seen[-500:]):.4f} val {f}", flush=True)
            torch.save({"width": width, "state": net.state_dict(), "thresholds": {"onset_at": 0.5, "hold_at": 0.3}}, out)
    net.eval()
    thresholds, f = tune(net, sets, device)
    torch.save({"width": width, "state": net.state_dict(), "thresholds": thresholds}, out)
    print("done", step, "steps", thresholds, "validation", f, "peak GB", torch.cuda.max_memory_allocated() / 2**30)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=("bank", "stems", "train"))
    ap.add_argument("--dir", type=Path, required=True)
    ap.add_argument("--render-kit", type=Path)
    ap.add_argument("--separator-weights", type=Path)
    ap.add_argument("--minutes", type=float, default=18)
    ap.add_argument("--resume", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--workers", type=int, default=8)
    a = ap.parse_args(argv)
    if a.step == "bank":
        bank(a.render_kit.resolve(), a.dir, a.workers)
    elif a.step == "stems":
        stems(a.dir, weights=a.separator_weights)
    else:
        train(a.dir, a.minutes, a.resume, a.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
