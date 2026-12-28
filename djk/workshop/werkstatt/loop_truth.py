"""Loops with known notes, the shared test set of the note readers: random but musical notes in, audio from our own instruments out.

200 loops of 2 to 4 bars, 84 to 174 BPM, deterministic by seed: 50 drums, 50 bass (one voice, slides in 10), 60 chords (keys and pads,
2 to 5 voices), 20 lead lines, 20 mixes of two pitched instruments. A third is dry, a third has echo or reverb, a third filter movement.
Loop k of drums, bass and chords (lead for k 30..39) shares tempo, key and length, so 40 full mixes can be laid over each other
(`FULL_MIXES`, the stem case).

  python -m werkstatt.loop_truth --render-kit <instruments/target/release/examples/render_kit> --out DIR [--split test|train] [--seed N]

DIR gets one stereo float32 WAV per loop (exactly the loop: beat 0 = sample 0) and truth.json. A note of the truth:
{"t": s, "dur": s, "midi": sounding pitch, "vel": 1..127, "beat": float, "part": 0..}; drum notes are 36 kick, 38 snare, 39 clap, 42 hat.

Presets and graphs are split in loop_truth_split.json: the test graphs may never appear in training material. The file is the authority; a graph
it does not name is train. It was made once by `--make-split`: inside each instrument role the third of the graphs with the lowest SHA-1 of
the name is test, except the graphs the drum pattern network was trained on, which are train.
"""
import argparse
import concurrent.futures
import hashlib
import json
import math
import subprocess
import tempfile
from pathlib import Path

import numpy as np

SR = 48000
ROOT = Path(__file__).resolve().parents[2]
GRAPHS = ROOT / "instruments" / "modular_dsp" / "demos"
PRESETS = ROOT / "ui" / "presets" / "factory" / "modular"
CATEGORIES = ROOT / "instruments" / "modular_dsp" / "kategorien.json"
SPLIT_FILE = Path(__file__).resolve().parent / "loop_truth_split.json"
TRAINED_ON = ("drums-808", "drums-909", "drum-synth")        # drum_pattern_train.GRAPHS
DRUM_ROLES = {"kick-synth": "kick", "rumble-kick": "kick", "drums-kick": "kick", "drums-snare": "snare", "drums-clap": "snare",
              "gated-hall-snare": "snare", "drums-hihat": "hat", "metall-hihat": "hat", "chip-rauschen": "hat"}
ROLES = ("kick", "snare", "hat", "bass", "keys", "pad", "lead")
COUNTS = {"drums": 50, "bass": 50, "chords": 60, "lead": 20, "mix": 20}
FULL_MIXES = tuple((("drums", k), ("bass", k), ("chords", k) if k < 30 else ("lead", k - 30)) for k in range(40))
FX = ("dry", "space", "filter")
SCALES = {"major": (0, 2, 4, 5, 7, 9, 11), "minor": (0, 2, 3, 5, 7, 8, 10)}
PROGRESSIONS = {"major": ((0, 4, 5, 3), (0, 3, 4, 3), (1, 4, 0, 0), (0, 5, 3, 4)),
                "minor": ((0, 5, 2, 6), (0, 3, 4, 0), (0, 6, 5, 6), (0, 0, 3, 6))}
DRUM_PITCH = {"kick": 36, "snare": 38, "clap": 39, "hat": 42}


# ---------- composing ----------
def context(seed, number):
    """Tempo, length, key, progression and feel; loops with the same number fit together."""
    r = np.random.default_rng([seed, 1, number])
    mode = ["major", "minor"][int(r.integers(2))]
    return {"bpm": int(r.integers(84, 175)), "bars": int(r.integers(2, 5)), "root": int(r.integers(12)), "mode": mode,
            "progression": PROGRESSIONS[mode][int(r.integers(4))], "swing": float(r.uniform(0.05, 0.25)) if r.random() < 0.5 else 0.0,
            "human_s": float(r.uniform(0.0, 0.012))}


def degree(ctx, step, base):
    """MIDI note of a scale step (0 = root, 7 = octave) above the key's root in the octave that starts at `base`."""
    scale = SCALES[ctx["mode"]]
    return base + ctx["root"] + 12 * (step // 7) + scale[step % 7]


def _place(ctx, sixteenth, length, midi, vel, r, part=0):
    """A note on the grid with swing and human timing; `length` in sixteenths."""
    step = 15.0 / ctx["bpm"]
    loop = ctx["bars"] * 16 * step
    t = sixteenth * step + (ctx["swing"] * step if sixteenth % 2 else 0.0) + float(r.uniform(-1, 1)) * ctx["human_s"]
    t = abs(t) if t < 0 else min(t, loop - 0.02)
    return {"t": round(t, 5), "dur": round(length * step, 5), "midi": int(midi), "vel": int(max(1, min(127, round(vel)))),
            "beat": sixteenth / 4.0, "part": part}


def drum_notes(ctx, r):
    kick = [[0, 4, 8, 12], [0, 10], [0, 7, 10], [0, 3, 8, 11], [0, 8, 14]][int(r.integers(5))]
    back = [[4, 12], [4, 12], [8], [4, 11, 12]][int(r.integers(4))]
    hats = [list(range(16)), list(range(0, 16, 2)), [2, 6, 10, 14], [0, 2, 3, 6, 8, 10, 11, 14]][int(r.integers(4))]
    backbeat = "snare" if r.random() < 0.6 else "clap"
    voices = {"kick": kick, backbeat: back, "hat": hats}
    accents = {v: {s: float(r.uniform(80, 127) if s % 4 == 0 else r.uniform(45, 105)) for s in steps} for v, steps in voices.items()}
    return [_place(ctx, bar * 16 + s, 1, DRUM_PITCH[v], accents[v][s] + r.uniform(-6, 6), r)
            for bar in range(ctx["bars"]) for v, steps in voices.items() for s in steps]


def bass_notes_of(ctx, r, slides=False, part=0):
    """One voice on the chord roots. With slides: eighths held a tenth longer than an eighth, so neighbours overlap and the voice glides."""
    if slides:
        cells = [[0, 2, 6, 8, 10], [0, 2, 4, 10, 12, 14], [2, 4, 6, 10, 14], [0, 6, 8, 10, 14]]
    else:
        cells = [[0, 4, 8, 12], [2, 6, 10, 14], [0, 3, 6, 8, 11, 14], [0, 2, 3, 8, 10, 11], [0, 7, 10, 12]]
    cell = cells[int(r.integers(len(cells)))]
    offs = [int(r.choice([0, 0, 0, 7, 4, 2])) for _ in cell]
    vels = [float(r.uniform(70, 120)) for _ in cell]
    notes, last = [], None
    for bar in range(ctx["bars"]):
        root = ctx["progression"][bar % 4]
        for i, s in enumerate(cell):
            nxt = cell[i + 1] if i + 1 < len(cell) else 16 + cell[0]
            steps = root + offs[i]
            midi = degree(ctx, steps, 24)
            midi += 12 if midi < 29 else (-12 if midi > 47 else 0)
            if slides and midi == last:
                midi += 12 if midi < 40 else -12
            last = midi
            length = 2.2 if slides else max(1, min(nxt - s, 4)) * 0.8
            notes.append(_place(ctx, bar * 16 + s, length, midi, vels[i] + r.uniform(-5, 5), r, part))
    if slides:                                               # swing and timing may open a gap; the flag says where notes really overlap
        for a, b in zip(notes, notes[1:]):
            a["slide_into_next"] = b["t"] < a["t"] + a["dur"]
    return notes


def chord_notes(ctx, r, part=0):
    rhythm = [[(0, 15)], [(0, 7), (8, 7)], [(2, 2), (6, 2), (10, 2), (14, 2)], [(0, 3), (3, 3), (10, 4)], [(0, 6), (6, 6), (12, 4)]]
    hits = rhythm[int(r.integers(len(rhythm)))]
    voices = int(r.integers(2, 6))
    tones = {2: (0, 4), 3: (0, 2, 4), 4: (0, 2, 4, 6), 5: (0, 2, 4, 6, 8)}[voices]
    base = 48 if voices >= 4 else 55 - ctx["root"] // 2
    inversion = int(r.integers(0, 2)) if voices >= 3 else 0
    notes = []
    for bar in range(ctx["bars"]):
        root = ctx["progression"][bar % 4]
        root -= 7 if root >= 4 else 0                        # keeps the chords in one register
        chord = [degree(ctx, root + t, base) for t in tones]
        chord = sorted(chord[inversion:] + [m + 12 for m in chord[:inversion]])
        for s, length in hits:
            vel = float(r.uniform(60, 115))
            step = bar * 16 + s
            first = _place(ctx, step, length * 0.95, chord[0], vel, r, part)
            notes.append(first)
            for m in chord[1:]:                              # one hand: the notes of a chord lie within a few ms
                t = max(0.0, first["t"] + float(r.uniform(0, ctx["human_s"] / 3)))
                notes.append({**first, "midi": int(m), "t": round(t, 5), "vel": int(max(1, min(127, round(vel + r.uniform(-8, 8)))))})
    return notes


def lead_notes(ctx, r, part=0):
    """A two bar motif from the scale, repeated; small steps, a few leaps."""
    motif, s, step = [], 0, int(r.integers(7, 12))
    while s < 32:
        length = int(r.choice([1, 2, 2, 3, 4]))
        if r.random() < 0.8:
            motif.append((s, min(length, 32 - s), step, float(r.uniform(65, 120))))
        s += length
        step = int(np.clip(step + int(r.choice([-2, -1, -1, 1, 1, 2, 4, -4, 0])), 3, 16))
    total = ctx["bars"] * 16
    return [_place(ctx, k + s, max(0.5, length * 0.85), degree(ctx, st, 48), vel + r.uniform(-5, 5), r, part)
            for k in range(0, total, 32) for s, length, st, vel in motif if k + s < total]


# ---------- the split and the presets ----------
def role_of(graph, categories):
    cat = categories.get(graph, {}).get("kategorie")
    if cat == "drums":
        return DRUM_ROLES.get(graph, "percussion")
    return cat


def make_split(graphs_by_role):
    """{graph: "test"|"train"}: per role the third with the lowest SHA-1 of the name is test; graphs a reader was trained on are train."""
    split = {}
    for role, graphs in graphs_by_role.items():
        free = sorted((g for g in graphs if g not in TRAINED_ON), key=lambda g: hashlib.sha1(g.encode()).hexdigest())
        test = set(free[:math.ceil(len(free) / 3)])
        split.update({g: "test" if g in test else "train" for g in graphs})
    return dict(sorted(split.items()))


def factory_presets():
    """[{name, graph, role, knobs, pins}] of the factory presets that can play here: no sampler graph, no preset that plays a chord or an
    arpeggio from one note."""
    categories = json.loads(CATEGORIES.read_text())
    out = []
    for path in sorted(PRESETS.glob("*.preset.json")):
        d = json.loads(path.read_text())
        graph = d["graph"]
        file = GRAPHS / f"{graph}.json"
        if not file.is_file():
            file = GRAPHS / "recipes" / f"{graph}.json"
        role = role_of(graph, categories)
        if role not in ROLES or not file.is_file():
            continue
        if any(k.get("art") in ("sampler", "faltung", "paula", "eingang") for k in json.loads(file.read_text())["knoten"]):
            continue
        name = path.name[:-len(".preset.json")]
        kind = d.get("tags", {}).get("unterart") if isinstance(d.get("tags"), dict) else None
        if kind == "chord" or graph == "lead-arp" or (kind == "stab" and graph == "stab") or "min7" in name:
            continue
        knobs = {int(k[4:]): float(v) for k, v in d["werte"].items() if k.startswith("knob")}
        out.append({"name": name, "graph": graph, "file": str(file), "role": role, "knobs": knobs, "pins": d.get("stifte")})
    return out


def load_split():
    return json.loads(SPLIT_FILE.read_text())["graphs"]


def write_split():
    by_role = {}
    for p in factory_presets():
        by_role.setdefault(p["role"], set()).add(p["graph"])
    data = {"rule": "per role the third of the graphs with the lowest sha1(name) is test; drum_pattern_train graphs are train; "
                    "a graph not named here is train; no test graph may appear in training material",
            "trained_on": list(TRAINED_ON), "graphs": make_split(by_role)}
    SPLIT_FILE.write_text(json.dumps(data, indent=1) + "\n")


# ---------- rendering ----------
def render_kit(program, preset, hits, gate_s, seconds, knobs=None):
    """Stereo (frames, 2) of one preset playing hits [(midi, t, velocity 0..1)], every note released gate_s after its start."""
    import soundfile as sf
    values = {**preset["knobs"], **(knobs or {})}
    with tempfile.TemporaryDirectory(prefix="loop-truth-") as tmp:
        wav = Path(tmp) / "r.wav"
        args = [str(program), preset["file"], str(wav), "--hits", ",".join(f"{m}@{t:.5f}:{v:.3f}" for m, t, v in hits),
                "--dauer", f"{seconds:.5f}", "--off", f"{gate_s:.5f}"]
        if preset.get("pins"):
            args += ["--stifte", json.dumps(preset["pins"])]
        run = subprocess.run(args + [f"{n}={v}" for n, v in sorted(values.items())], capture_output=True, text=True)
        if run.returncode != 0:
            raise RuntimeError(f"render_kit failed for {preset['name']}: {run.stderr.strip()}")
        return sf.read(wav, dtype="float32", always_2d=True)[0]


def render_part(render, preset, notes, loop_s, turned=None):
    """The notes as one seamless loop: played twice, the second pass is kept, so tails wrap around. Notes of one length share an instance (all
    of them when the gates are equal, which the slides need)."""
    n = int(round(loop_s * SR))
    groups = {}
    for note in notes:
        groups.setdefault(round(note["dur"], 4), []).append(note)
    out = np.zeros((n, 2), np.float64)
    for gate, found in sorted(groups.items()):
        hits = [(x["send"], x["t"] + k * loop_s, x["vel"] / 127.0) for k in (0, 1) for x in found]
        audio = render(preset, sorted(hits, key=lambda h: h[1]), gate, 2 * loop_s, turned)
        part = audio[n:2 * n]
        out[:len(part)] += part
    return out


# ---------- effects, all of them circular so that the loop stays seamless ----------
def echo(x, bpm, r):
    delay = int(round(float(r.choice([0.5, 0.75])) * 60.0 / bpm * SR))
    feedback, wet = float(r.uniform(0.3, 0.5)), float(r.uniform(0.25, 0.45))
    out = x.copy()
    for k in range(1, 6):
        out += wet * feedback ** (k - 1) * np.roll(x, k * delay, axis=0)
    return out


def reverb(x, r):
    decay = float(r.uniform(0.3, 1.2))
    m = min(len(x), int(2 * decay * SR))
    impulse = r.standard_normal((m, 2)) * np.exp(-np.arange(m) / (decay * SR / 3))[:, None]
    impulse /= np.sqrt(np.sum(impulse ** 2, axis=0, keepdims=True))
    wet = np.fft.irfft(np.fft.rfft(x, axis=0) * np.fft.rfft(impulse, len(x), axis=0), len(x), axis=0)
    return x + float(r.uniform(0.2, 0.5)) * wet


def filter_sweep(x, r, low, high):
    """A low-pass whose cutoff goes once down and up per loop."""
    block, hop, n = 2048, 512, len(x)
    window = np.hanning(block + 1)[:block]
    freqs = np.fft.rfftfreq(block, 1 / SR)
    phase = float(r.uniform(0, 2 * np.pi))
    out, weight = np.zeros_like(x), np.zeros(n)
    for start in range(0, n, hop):
        at = (start + np.arange(block)) % n
        sweep = 0.5 + 0.5 * np.cos(2 * np.pi * (start + block / 2) / n + phase)
        cutoff = low * (high / low) ** sweep
        gain = 1 / np.sqrt(1 + (freqs / cutoff) ** 8)
        piece = np.fft.irfft(np.fft.rfft(x[at] * window[:, None], axis=0) * gain[:, None], block, axis=0)
        np.add.at(out, at, piece)
        np.add.at(weight, at, window)
    return out / np.maximum(weight, 1e-9)[:, None]


def effect(x, kind, klass, bpm, r):
    """(audio, name of what was done)."""
    if kind == "space":
        if r.random() < 0.5:
            return echo(x, bpm, r), "echo"
        return reverb(x, r), "reverb"
    if kind == "filter":
        low, high = {"bass": (150, 2500), "drums": (600, 12000)}.get(klass, (400, 7000))
        return filter_sweep(x, r, low, high), "filter"
    return x, "dry"


# ---------- which presets can be truth ----------
def holds_a_line(render, preset, offset):
    """A short line in one instance, as a loop plays it: every note must have the pitch sent plus the offset. Sounds that glide, step or smear
    a line by themselves cannot be truth."""
    line = (36, 43, 39, 31) if preset["role"] == "bass" else (60, 67, 63, 72)
    x = render(preset, [(m, 0.3 * i, 0.8) for i, m in enumerate(line)], 0.22, 1.2, None).mean(axis=1)
    for i, midi in enumerate(line):
        heard = pitch_of(x[int((0.3 * i + 0.04) * SR):int((0.3 * i + 0.26) * SR)])
        if heard is None or abs(heard - midi - offset) > 0.5:
            return False
    return True


def sounding_offset(render, preset, probe):
    """(offset in semitones, None) or (None, why not). Two single notes: both must sound, start at once and have a clear pitch at the same
    number of octaves from the note sent. Drums only have to sound."""
    offsets = []
    for midi in probe:
        try:
            x = render(preset, [(midi, 0.0, 0.8)], 0.6, 0.8, None).mean(axis=1)
        except RuntimeError as e:
            if "no sample root" not in str(e):
                raise
            return None, "needs a sample file"
        env = np.convolve(np.abs(x), np.ones(240) / 240, "same")
        if env.max() < 0.005:
            return None, "silent"
        if preset["role"] in ("kick", "snare", "hat"):
            return 0, None
        if not (env[:int(0.25 * SR)] >= 0.25 * env.max()).any():
            return None, "slow attack"
        heard = pitch_of(x[int(0.08 * SR):int(0.55 * SR)])
        if heard is None:
            return None, "no clear pitch"
        k = int(round((heard - midi) / 12))
        if abs(heard - midi - 12 * k) > 0.5 or abs(k) > 2:
            return None, "other interval"
        offsets.append(12 * k)
    if len(set(offsets)) != 1:
        return None, "offset not stable"
    if preset["role"] in ("bass", "lead") and not holds_a_line(render, preset, offsets[0]):
        return None, "loses the pitch in a line"
    return offsets[0], None


def pitch_of(x):
    """MIDI (float) of a held note by essentia's YIN, None when fewer than half of the frames are confident."""
    import essentia.standard as es
    yin = es.PitchYin(frameSize=4096, sampleRate=SR, minFrequency=20, maxFrequency=2200)
    found, frames = [], 0
    for frame in es.FrameGenerator(np.ascontiguousarray(x, np.float32), frameSize=4096, hopSize=1024, startFromZero=True):
        f, confidence = yin(frame)
        frames += 1
        if f > 0 and confidence > 0.6:
            found.append(f)
    if not frames or len(found) * 2 < frames:
        return None
    return float(69 + 12 * np.log2(np.median(found) / 440.0))


PROBES = {"bass": (36, 43), "keys": (57, 64), "pad": (57, 64), "lead": (57, 64), "kick": (36,), "snare": (38,), "hat": (42,)}


def usable_presets(render, split, part_split, workers=8):
    """({role: [preset with "offset"]}, {preset name: why rejected}) of the presets whose graph is in `part_split`."""
    found = [p for p in factory_presets() if split.get(p["graph"], "train") == part_split]
    with concurrent.futures.ThreadPoolExecutor(workers) as pool:
        results = list(pool.map(lambda p: sounding_offset(render, p, PROBES[p["role"]]), found))
    roles, rejected = {}, {}
    for p, (offset, why) in zip(found, results):
        if why:
            rejected[p["name"]] = why
        else:
            roles.setdefault(p["role"], []).append({**p, "offset": offset})
    return roles, rejected


def pick(r, roles, names):
    """A preset of one of the roles: first a graph, then one of its presets, so a graph with many presets does not fill the set."""
    pool = [p for n in names for p in roles.get(n, [])]
    graphs = sorted({p["graph"] for p in pool})
    graph = graphs[int(r.integers(len(graphs)))]
    mine = [p for p in pool if p["graph"] == graph]
    return mine[int(r.integers(len(mine)))]


GLIDE_KNOBS = {"glide-sub": 4, "synth-mono": 7, "synth-neuro": 23, "bass-banddrive": 9}
PITCHED = {"bass": ("bass",), "chords": ("keys", "pad"), "lead": ("lead",)}


# ---------- the loops ----------
def plan():
    """[(class, index, context number)] of the 200 loops. The first 40 of drums, bass and the full-mix partners share their context."""
    numbers = {"drums": lambda k: k, "bass": lambda k: k, "chords": lambda k: k if k < 30 else 100 + k,
               "lead": lambda k: 30 + k if k < 10 else 200 + k, "mix": lambda k: 300 + k}
    return [(klass, k, numbers[klass](k)) for klass, count in COUNTS.items() for k in range(count)]


def compose(seed, klass, index, number, roles):
    """(context, [(preset, notes, knobs turned for this loop)]) of one loop. Drum presets are turned a little, there are few of them. Notes carry `send` (the note played) and `midi` (what sounds)."""
    ctx = context(seed, number)
    r = np.random.default_rng([seed, 2, list(COUNTS).index(klass), index])
    parts = []

    def pitched(kind, part, slides=False):
        names = PITCHED[kind]
        glide = None
        if slides:
            gliding = [p for p in roles.get("bass", []) if p["graph"] in GLIDE_KNOBS]
            preset = pick(r, {"bass": gliding}, names)
            glide = {GLIDE_KNOBS[preset["graph"]]: 0.3}
            notes = bass_notes_of(ctx, r, slides=True, part=part)
        else:
            preset = pick(r, roles, names)
            notes = {"bass": bass_notes_of, "chords": chord_notes, "lead": lead_notes}[kind](ctx, r, part=part)
        for n in notes:                                      # `midi` is composed as the sounding pitch; the preset may sit octaves away
            n["send"] = n["midi"] - preset["offset"]
        parts.append((preset, notes, glide))

    if klass == "drums":
        notes = drum_notes(ctx, r)
        for voice, role in (("kick", "kick"), ("snare", "snare"), ("clap", "snare"), ("hat", "hat")):
            mine = [n for n in notes if n["midi"] == DRUM_PITCH[voice]]
            if mine:
                preset = pick(r, roles, (role,))
                pitch = mine[0]["midi"]
                if role == "snare":                          # the graph decides what is heard, not the note
                    pitch = DRUM_PITCH["clap" if preset["graph"] == "drums-clap" else "snare"]
                turned = {n: float(np.clip(v + r.uniform(-0.15, 0.15), 0, 1)) for n, v in preset["knobs"].items()}
                parts.append((preset, [{**n, "midi": pitch, "send": pitch} for n in mine], turned))
    elif klass == "mix":
        for part, kind in enumerate([("bass", "chords"), ("bass", "lead"), ("chords", "lead")][index % 3]):
            pitched(kind, part)
    else:
        pitched(klass, 0, slides=klass == "bass" and index % 5 == 0)
    return ctx, parts


def make_loop(render, seed, klass, index, number, roles):
    """(stereo float32 audio, truth entry) of one loop."""
    ctx, parts = compose(seed, klass, index, number, roles)
    loop_s = ctx["bars"] * 240.0 / ctx["bpm"]
    levels = {"kick": 1.0, "snare": 0.7, "hat": 0.35}
    audio = np.zeros((int(round(loop_s * SR)), 2))
    for preset, notes, turned in parts:
        x = render_part(render, preset, notes, loop_s, turned)
        top = float(np.abs(x).max())
        if top > 0:
            audio += x * levels.get(preset["role"], 0.7) / top
    r = np.random.default_rng([seed, 3, list(COUNTS).index(klass), index])
    audio, fx = effect(audio, FX[index % 3], klass, ctx["bpm"], r)
    audio *= 0.7 / max(float(np.abs(audio).max()), 1e-9)
    notes = sorted(({k: v for k, v in n.items() if k != "send"} for _, found, _ in parts for n in found), key=lambda n: (n["t"], n["midi"]))
    if klass in ("bass", "lead"):                            # one voice: a note ends where the next one starts
        for a, b in zip(notes, notes[1:]):
            a["dur"] = round(min(a["dur"], b["t"] - a["t"]), 5)
    truth = {"name": f"{klass}-{index:02d}", "class": klass, "index": index, "bpm": ctx["bpm"], "bars": ctx["bars"], "swing": ctx["swing"],
             "fx": fx, "slides": any(n.get("slide_into_next") for n in notes), "presets": [p["name"] for p, _, _ in parts], "notes": notes}
    return audio.astype(np.float32), truth


def generate(program, out, seed=1, part_split="test", wanted=None, workers=8):
    """Writes the loops (all of the plan, or those `wanted` as (class, index)) and truth.json into `out`."""
    import soundfile as sf

    def render(preset, hits, gate, seconds, knobs):
        return render_kit(program, preset, hits, gate, seconds, knobs)

    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    roles, rejected = usable_presets(render, load_split(), part_split, workers)
    todo = [p for p in plan() if wanted is None or (p[0], p[1]) in wanted]

    def one(entry):
        audio, truth = make_loop(render, seed, *entry, roles)
        sf.write(out / f"{truth['name']}.wav", audio, SR, subtype="FLOAT")
        return truth

    with concurrent.futures.ThreadPoolExecutor(workers) as pool:
        loops = list(pool.map(one, todo))
    data = {"seed": seed, "split": part_split, "loops": loops, "rejected": rejected,
            "presets": {role: [{"name": p["name"], "graph": p["graph"], "offset": p["offset"]} for p in found] for role, found in roles.items()}}
    (out / "truth.json").write_text(json.dumps(data))
    return data


# ---------- scoring ----------
def match(truth, found, tolerance=0.05, pitch=lambda m: m):
    """Counts of one loop. truth and found: [(seconds, midi)]. Notes are paired one to one within the tolerance, pairs of the same pitch first.
    onset: paired at all; note: paired with the same pitch."""
    pairs = sorted((pitch(a[1]) != pitch(b[1]), abs(a[0] - b[0]), i, j)
                   for i, a in enumerate(truth) for j, b in enumerate(found) if abs(a[0] - b[0]) <= tolerance)
    used_t, used_f, onset, note = set(), set(), 0, 0
    for wrong, _, i, j in pairs:
        if i not in used_t and j not in used_f:
            used_t.add(i)
            used_f.add(j)
            onset += 1
            note += not wrong
    return {"onset": onset, "note": note, "truth": len(truth), "found": len(found)}


def scores(counts):
    """Micro averages over the counts of many loops: onset F1, note F1, pitch accuracy (same pitch among the paired onsets)."""
    total = {k: sum(c[k] for c in counts) for k in ("onset", "note", "truth", "found")}
    both = total["truth"] + total["found"]
    return {"onset_f1": 2 * total["onset"] / both if both else 0.0, "note_f1": 2 * total["note"] / both if both else 0.0,
            "pitch_acc": total["note"] / total["onset"] if total["onset"] else 0.0, "loops": len(counts), "notes": total["truth"]}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--render-kit", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--split", choices=("test", "train"), default="test")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--make-split", action="store_true", help="write loop_truth_split.json anew (moves graphs between train and test)")
    a = ap.parse_args(argv)
    if a.make_split:
        write_split()
        return 0
    if not a.render_kit or not a.out:
        ap.error("--render-kit and --out are needed")
    data = generate(a.render_kit.resolve(), a.out, a.seed, a.split, workers=a.workers)
    print(json.dumps({"loops": len(data["loops"]), "rejected_presets": len(data["rejected"]),
                      "presets": {k: len(v) for k, v in data["presets"].items()}}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
