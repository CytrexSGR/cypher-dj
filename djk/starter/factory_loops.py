"""Factory loops of the loop player beyond the starter three: DJ tools of 2, 4 and 8 bars (tops, percussion, rides, chords, textures, bass),
rendered at installation time from this repository's own device graphs and factory presets. factory_loops.json is the recipe; no audio is kept.

    cd djk && python3 -m starter.factory_loops --out <folder> [--render-kit <path>] [--only <name>] [--report]

The core takes loops at 128 BPM and stretches them to the tempo of the session with the pitch kept, so every loop is played on the 128 grid
(tempo-synced echoes of the graphs run at that tempo too). `bpm` in the recipe is the tempo a loop is made for; it stands in the title and in
loop.json as `made_for_bpm`, next to `key`, `bars` and `category`.

A loop is a circle: the graphs play `warmup` cycles before the one that is kept, the last `fade_ms` of the kept cycle are faded into what
came right before its start, and every step after that (filters, saturation, gate, loudness) works on the circle, so none of them opens the seam.

Some graphs have no cable from the velocity of a note (tom, conga, rim, metallic percussion): their ghosts and accents are put on after the
render, one gain per hit (`accents`). No device or preset is changed for a loop.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from functools import lru_cache
from pathlib import Path

import numpy as np

from . import storage as ablage, graphs as graphen, loops, render, tools as werkzeuge

DJK = Path(__file__).resolve().parents[1]
RECIPE = Path(__file__).with_name("factory_loops.json")
PRESETS = DJK / "ui" / "presets" / "factory" / "modular"
DEMOS = DJK / "instruments" / "modular_dsp" / "demos"
RATE = 48000
BEAT_FRAMES = loops.BEAT_FRAMES
STEP_S = 60.0 / loops.BPM / 4  # one sixteenth on the 128 grid
# how hard a step is played: X accent, x normal, o medium, g ghost, q barely (the symbols of the factory breaks)
VEL = {"X": 1.0, "x": 0.8, "o": 0.57, "g": 0.3, "q": 0.17}
MONO_BELOW = 150.0             # the side channel is high-passed here (four poles), so nothing is wide under 120 Hz
MAX_OVER_DB = 3.0              # how far a loudness target may push peaks into the soft clip


def recipe() -> list[dict]:
    return json.loads(RECIPE.read_text())["loops"]


def graph_file(name: str) -> Path:
    for p in (DEMOS / f"{name}.json", DEMOS / "recipes" / f"{name}.json"):
        if p.is_file():
            return p
    raise ValueError(f"no graph {name}")


def voice(layer: dict) -> tuple[Path, dict[int, float], list | None]:
    """Graph file, knob positions and pin list of a layer: the factory preset, with the layer's own knobs on top."""
    preset = json.loads((PRESETS / f"{layer['preset']}.preset.json").read_text())
    knobs = {int(k[4:]): float(v) for k, v in preset.get("werte", {}).items() if k.startswith("knob")}
    knobs.update({int(k): float(v) for k, v in layer.get("knobs", {}).items()})
    return graph_file(preset["graph"]), knobs, preset.get("stifte")


def hears_velocity(graph: Path) -> bool:
    """False when no cable of the graph starts at the velocity of a note: such a voice plays a ghost as loud as an accent. The velocity law
    behind the knob `Velocity` of the `anfang` map (instruments/modular_dsp/velocity_law.py) does not count: the knob rests at 0 and no loop
    turns it. `stab` and `ping` name nodes of their own `vlaw_` too, without that knob: those always work."""
    g = json.loads(graph.read_text())
    rests = "Velocity" in g.get("anfang", {})
    return any(k["von"] == "note.vel" and not (rests and k["nach"].startswith("vlaw_")) for k in g["kanten"])


def accents(x: np.ndarray, struck: list[tuple[int, float, float]], ramp: float = 0.001) -> np.ndarray:
    """The dynamics of the pattern for a voice that does not hear velocity (`struck` are the hits as written, `x` was rendered with all
    of them at `x` strength): from each onset to the next the gain is the written strength against that, the change done at the onset."""
    g = np.ones(len(x))
    for _, t, vel in sorted(struck, key=lambda h: h[1]):
        g[int(round(t * RATE)):] = vel / VEL["x"]
    w = max(1, int(ramp * RATE))
    run = np.cumsum(np.concatenate([[0.0], g, np.full(w, g[-1])]))
    return x * ((run[w:w + len(g)] - run[:len(g)]) / w)[:, None]


def hits(loop: dict, layer: dict) -> list[tuple[int, float, float]]:
    """(note, seconds, velocity) of one layer over all cycles. `steps` are sixteenths (a shorter line repeats), `swing_ms` delays every
    second sixteenth, `lag_ms` the whole layer. `notes` gives the struck steps of a cycle their pitches in turn (else all are `note`).
    A `drone` is one note struck at the start of the first cycle."""
    cycles, length = 1 + loop.get("warmup", 1), loop["bars"] * 16
    if layer.get("drone"):
        return [(int(layer["note"]), 0.0, float(layer.get("velocity", 0.9)))]
    steps = layer["steps"].replace(" ", "")
    if not steps or length % len(steps) or set(steps) - set(VEL) - {"."}:
        raise ValueError(f"{loop['name']}: steps must be {''.join(VEL)} or . and divide {length} sixteenths")
    out = []
    notes = layer.get("notes") or [layer["note"]]
    for c in range(cycles):
        struck = 0
        for i in range(length):
            symbol = steps[i % len(steps)]
            if symbol == ".":
                continue
            late = layer.get("lag_ms", 0.0) + (layer.get("swing_ms", 0.0) if i % 2 else 0.0)
            out.append((int(notes[struck % len(notes)]), (c * length + i) * STEP_S + late / 1000.0, VEL[symbol]))
            struck += 1
    return out


# ---------------------------------------------------------------- the circle

def _shape(x: np.ndarray, response) -> np.ndarray:
    """`x` (n, channels) through a filter given as its response over frequency: the steady state of the filter on the loop."""
    n = len(x)
    h = response(np.fft.rfftfreq(n, 1.0 / RATE))
    return np.fft.irfft(np.fft.rfft(x, axis=0) * h[:, None], n, axis=0)


def _butter(kind: str, corner: float, poles: int = 4):
    """Response of an analog Butterworth high or low pass (phase included)."""
    def response(f: np.ndarray) -> np.ndarray:
        s = 1j * np.maximum(f, 1e-3) / corner
        if kind == "high":
            s = 1.0 / s
        h = np.ones_like(s)
        for k in range(poles):
            h /= s - np.exp(1j * np.pi * (2 * k + poles + 1) / (2 * poles))
        return h
    return response


def highpass(x: np.ndarray, corner: float, poles: int = 4) -> np.ndarray:
    return _shape(x, _butter("high", corner, poles))


def lowpass(x: np.ndarray, corner: float, poles: int = 4) -> np.ndarray:
    return _shape(x, _butter("low", corner, poles))


def drive(x: np.ndarray, db: float, over: int = 4) -> np.ndarray:
    """Saturation, four times oversampled on the circle; the peak stays where it was."""
    peak = float(np.abs(x).max())
    if db <= 0 or peak == 0:
        return x
    n, gain = len(x), 10 ** (db / 20)
    up = np.fft.irfft(np.fft.rfft(x, axis=0), n * over, axis=0) * over
    up = np.tanh(gain * up / peak + 0.08) - np.tanh(0.08)
    return np.fft.irfft(np.fft.rfft(up, axis=0)[: n // 2 + 1], n, axis=0) / over * peak


def gate(x: np.ndarray, steps: str, floor_db: float = -60.0) -> np.ndarray:
    """A sixteenth gate over the loop, edges of about 4 ms."""
    n, steps = len(x), steps.replace(" ", "")
    levels = {**VEL, ".": 10 ** (floor_db / 20)}
    frames = BEAT_FRAMES / 4
    g = np.array([levels[steps[int(i // frames) % len(steps)]] for i in range(n)])
    return x * _round_edges(g, 0.004)[:, None]


def duck(x: np.ndarray, db: float) -> np.ndarray:
    """Room for the kick: down by `db` on every beat, back after half a beat."""
    pos = (np.arange(len(x)) % BEAT_FRAMES) / BEAT_FRAMES
    low = 10 ** (-abs(db) / 20)
    rise = np.clip(pos / 0.5, 0.0, 1.0)
    g = low + (1 - low) * (0.5 - 0.5 * np.cos(np.pi * rise))
    return x * _round_edges(g, 0.004)[:, None]


def _round_edges(g: np.ndarray, seconds: float) -> np.ndarray:
    """The envelope `g` of a circle, smoothed with a window of `seconds`."""
    n, w = len(g), max(3, int(seconds * RATE) | 1)
    win = np.zeros(n)
    win[:w] = np.hanning(w + 2)[1:-1]
    win = np.roll(win / win.sum(), -(w // 2))
    return np.fft.irfft(np.fft.rfft(g) * np.fft.rfft(win), n)


def mono_low(x: np.ndarray) -> np.ndarray:
    mid, side = x.sum(axis=1) / 2, (x[:, 0] - x[:, 1])[:, None] / 2
    side = highpass(highpass(side, MONO_BELOW, 4), MONO_BELOW, 4)[:, 0]
    return np.stack([mid + side, mid - side], axis=1)


def close_seam(x: np.ndarray, start: int, frames: int, fade: int) -> np.ndarray:
    """The cycle x[start:start+frames] with its last `fade` samples faded into the `fade` samples before `start`, so that the end runs into
    the start the way the render ran into it. The two are mixed at constant power: linear when they are alike, wider when they are not."""
    out = np.array(x[start:start + frames], dtype="float64")
    fade = min(fade, start, frames)
    if fade < 2:
        return out
    a, b = out[-fade:].copy(), np.array(x[start - fade:start], dtype="float64")
    norm = float(np.sqrt((a * a).sum() * (b * b).sum()))
    alike = float(np.clip((a * b).sum() / norm, 0.0, 1.0)) if norm > 0 else 1.0
    w = np.linspace(0.0, 1.0, fade + 1)[1:]
    g = 1.0 / np.sqrt((1 - w) ** 2 + w ** 2 + 2 * alike * w * (1 - w))
    out[-fade:] = a * ((1 - w) * g)[:, None] + b * (w * g)[:, None]
    return out


# ---------------------------------------------------------------- loudness

# the two K weighting stages of ITU-R BS.1770 at 48 kHz (b, a)
_K = (((1.53512485958697, -2.69169618940638, 1.19839281085285), (1.0, -1.69065929318241, 0.73248077421585)),
      ((1.0, -2.0, 1.0), (1.0, -1.99004745483398, 0.99007225036621)))


def _k_response(f: np.ndarray) -> np.ndarray:
    z = np.exp(-2j * np.pi * f / RATE)
    h = np.ones_like(z)
    for b, a in _K:
        h *= (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)
    return h


def lufs(x: np.ndarray) -> float:
    """Integrated loudness of the loop (400 ms blocks every 100 ms round the circle, gated at -70 and at -10 under the mean)."""
    p = (_shape(x, _k_response) ** 2).sum(axis=1)
    block, hop, n = int(0.4 * RATE), int(0.1 * RATE), len(p)
    run = np.concatenate([[0.0], np.cumsum(np.concatenate([p, p[:block]]))])
    z = np.array([(run[a + block] - run[a]) / block for a in range(0, n, hop)])
    for under in (-70.0, None):
        if under is None:
            under = -0.691 + 10 * np.log10(z.mean() + 1e-20) - 10.0
        kept = z[-0.691 + 10 * np.log10(z + 1e-20) > under]
        if not len(kept):
            return -120.0
        z = kept
    return float(-0.691 + 10 * np.log10(z.mean() + 1e-20))


def level(x: np.ndarray, target: float) -> np.ndarray:
    """`x` at `target` LUFS with peaks under -1 dBFS (the soft clip of the break loops). A sparse loop whose peaks would have to be bent by
    more than MAX_OVER_DB to get there stays quieter instead."""
    peak = float(np.abs(x).max())
    if peak == 0:
        raise ValueError("a silent loop")
    most = loops.SPITZE * 10 ** (MAX_OVER_DB / 20) / peak
    g = min(most, 10 ** ((target - lufs(x)) / 20))
    y = loops._weich((x * g).astype("float32"))
    for _ in range(4):
        step = 10 ** ((target - lufs(y.astype("float64"))) / 20)
        if abs(step - 1) < 0.006 or (step > 1 and g >= most):
            break
        g = min(most, g * step)
        y = loops._weich((x * g).astype("float32"))
    return y


# ---------------------------------------------------------------- a loop

def ride_weights(n: int, frames: int, positions: int, peak: float) -> np.ndarray:
    """A knob ride as cross-fades between `positions` renders, shape (positions, n): from the first position at the start of every cycle
    up to the last at `peak` (share of the cycle) and back by its end. The weights add up to 1 everywhere."""
    t = (np.arange(n) % frames) / frames
    way = np.where(t < peak, 0.5 - 0.5 * np.cos(np.pi * t / peak), 0.5 + 0.5 * np.cos(np.pi * (t - peak) / (1 - peak)))
    return np.clip(1 - np.abs(way * (positions - 1) - np.arange(positions)[:, None]), 0.0, 1.0)


def _layer(loop: dict, layer: dict, seconds: float, program: Path | None, tmp: Path) -> np.ndarray:
    """One layer as rendered (all cycles), brought to a peak of 1 and then to the layer's gain. A voice without velocity gets the dynamics
    afterwards (`accents`); a `ride` turns one knob over the cycle."""
    graph, knobs, pins = voice(layer)
    off = seconds + 1.0 if layer.get("drone") else layer.get("off", 0.2) * 60.0 / loops.BPM
    written = hits(loop, layer)
    deaf = not layer.get("drone") and not hears_velocity(graph)
    played = [(note, t, VEL["x"]) for note, t, _ in written] if deaf else written
    n = int(round(seconds * RATE))

    def once(positions: dict[int, float]) -> np.ndarray:
        wav = tmp / "layer.wav"
        render.render_hits(graph, wav, played, seconds, off, positions, pins, program=program)
        y = render.lies_wav_f32(wav).astype("float64")
        return y[:n] if len(y) >= n else np.concatenate([y, np.zeros((n - len(y), 2))])

    ride = layer.get("ride")
    if ride:
        turns = np.linspace(ride["from"], ride["to"], ride["positions"])
        shares = ride_weights(n, loop["bars"] * 4 * BEAT_FRAMES, ride["positions"], ride["peak"])
        x = sum(once({**knobs, ride["knob"]: float(v)}) * share[:, None] for v, share in zip(turns, shares))
    else:
        x = once(knobs)
    if deaf:
        x = accents(x, written)
    peak = float(np.abs(x).max())
    if not peak:
        raise ValueError(f"{loop['name']}: {layer['preset']} rendered silence")
    pan = float(layer.get("pan", 0.0))
    return x / peak * 10 ** (layer.get("gain_db", 0.0) / 20) * np.array([min(1.0, 1.0 - pan), min(1.0, 1.0 + pan)])


def sum_of_layers(loop: dict, program: Path | None = None) -> np.ndarray:
    """All cycles of all layers added up, shape (cycles * frames, 2); not yet cut."""
    frames = loop["bars"] * 4 * BEAT_FRAMES
    total = (1 + loop.get("warmup", 1)) * frames
    with tempfile.TemporaryDirectory(prefix="factory-loop-") as tmp:
        return sum(_layer(loop, layer, total / RATE, program, Path(tmp)) for layer in loop["layers"])


def finish(loop: dict, x: np.ndarray) -> np.ndarray:
    """From the added layers to the loop: cut with a closed seam, then the chain of the recipe, all of it on the circle."""
    frames = loop["bars"] * 4 * BEAT_FRAMES
    y = close_seam(x, len(x) - frames, frames, int(loop.get("fade_ms", 6.0) / 1000 * RATE))
    if loop.get("gate"):
        y = gate(y, loop["gate"], loop.get("gate_floor_db", -60.0))
    y = drive(y, loop.get("drive_db", 0.0))
    if loop.get("duck_db"):
        y = duck(y, loop["duck_db"])
    y = highpass(y, loop.get("highpass", 25.0), 4)  # last of the tone steps: also takes the DC the saturation makes
    if loop.get("lowpass"):
        y = lowpass(y, loop["lowpass"], 4)
    return level(mono_low(y), loop["lufs"])


def render_loop(loop: dict, program: Path | None = None) -> np.ndarray:
    return finish(loop, sum_of_layers(loop, program))


def baue(wurzel: Path | None = None, instanz: str = "", program: Path | None = None, only: list[str] | None = None) -> dict[str, str]:
    """Writes the factory loops that are absent; returns {loop: "neu" | "behalten" | "beschaedigt"} like loops.baue_loops."""
    wurzel = wurzel or loops.loop_ordner(instanz)
    result: dict[str, str] = {}
    for loop in recipe():
        name = loop["name"]
        if only and name not in only:
            continue
        wav = loops._wav_ordner() / f"{name}_{loops.BPM}bpm.wav"
        if os.path.lexists(wurzel / name):
            grund = ablage.pruefe_loop(wurzel / name)
            if grund:
                print(f"kept loop {name} (damaged: {grund}); delete the folder to have it rebuilt", file=sys.stderr)
                result[name] = "beschaedigt"
                continue
            if not os.path.lexists(wav):
                x = np.fromfile(wurzel / name / "loop.f32", dtype="<f4").reshape(-1, 2)
                graphen.schreibe_wenn_fehlt(render.schreibe_wav_f32(x, RATE), wav)
            result[name] = "behalten"
            continue
        x = render_loop(loop, program)
        data = {"made_for_bpm": loop["bpm"], "bars": loop["bars"], "key": loop["key"], "category": loop["category"]}
        result[name] = ablage.schreibe_loop(wurzel, name, loop["bars"] * 4, x, "starter:" + " ".join(l["preset"] for l in loop["layers"]),
                                            titel=loop["title"], data=data)
        graphen.schreibe_wenn_fehlt(render.schreibe_wav_f32(x, RATE), wav)
    return result


# ---------------------------------------------------------------- measuring

BANDS = ((0, 120), (120, 500), (500, 2000), (2000, 6000), (6000, 24000))


def seam(x: np.ndarray) -> float:
    """How sharp the seam is against the loop itself: the second difference across the wrap over the 99.9th percentile of all of them.
    Below 1 the wrap bends no harder than the signal does anyway."""
    m = np.asarray(x, dtype="float64")
    d2 = np.abs(np.roll(m, -1, axis=0) - 2 * m + np.roll(m, 1, axis=0)).max(axis=1)
    return float(max(d2[0], d2[-1]) / (np.percentile(d2, 99.9) + 1e-12))


def measure(x: np.ndarray) -> dict:
    """Peak, loudness, seam, share of the power per band and the side signal under 120 Hz against the whole."""
    m = np.asarray(x, dtype="float64")
    f = np.fft.rfftfreq(len(m), 1 / RATE)
    mid = np.abs(np.fft.rfft(m.sum(axis=1) / 2)) ** 2
    side = np.abs(np.fft.rfft((m[:, 0] - m[:, 1]) / 2)) ** 2
    total = mid.sum() + side.sum() + 1e-20
    return {"peak": float(20 * np.log10(np.abs(m).max() + 1e-12)), "lufs": lufs(m), "seam": seam(m),
            "bands": [float(100 * (mid[(f >= lo) & (f < hi)].sum() + side[(f >= lo) & (f < hi)].sum()) / total) for lo, hi in BANDS],
            "side_low_db": float(10 * np.log10(side[f < 120].sum() / total + 1e-20))}


def report(loop: dict, raw: np.ndarray, done: np.ndarray) -> str:
    """Two lines: the plain cut of the render, and the finished loop."""
    frames = loop["bars"] * 4 * BEAT_FRAMES
    lines = []
    for what, x in (("raw cut", raw[-frames:]), ("finished", done)):
        m = measure(x)
        lines.append(f"{loop['name']:22s} {what:8s} peak {m['peak']:6.1f}  lufs {m['lufs']:6.1f}  seam {m['seam']:5.2f}  "
                     + " ".join(f"{lo}:{v:5.1f}%" for (lo, _), v in zip(BANDS, m["bands"])) + f"  side<120 {m['side_low_db']:6.1f} dB")
    return "\n".join(lines)


@lru_cache(maxsize=1)
def names() -> tuple[str, ...]:
    return tuple(l["name"] for l in recipe())


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="factory_loops", description="Render the factory loops into a folder of your choice.")
    p.add_argument("--out", type=Path, required=True, help="loop folder to write into (never taken from the settings)")
    p.add_argument("--render-kit", type=Path, help="the built render_kit example (default: build it with cargo)")
    p.add_argument("--only", action="append", choices=names(), metavar="NAME")
    p.add_argument("--report", action="store_true", help="measure the plain cut and the finished loop, write no loop")
    a = p.parse_args(argv)
    program = a.render_kit or werkzeuge.cargo_beispiel("render_kit")
    for loop in recipe():
        if a.only and loop["name"] not in a.only:
            continue
        raw = sum_of_layers(loop, program)
        x = finish(loop, raw)
        a.out.mkdir(parents=True, exist_ok=True)
        (a.out / f"{loop['name']}.wav").write_bytes(render.schreibe_wav_f32(x, RATE))
        if a.report:
            print(report(loop, raw, x), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
