"""The factory loops: the recipe is complete and names things that exist, the finishing chain keeps its promises (closed seam, clean
low end, mono bass, level), and the loops land in the loop folder with their data. The renderer is replaced by a fake one."""
from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np
import pytest

from starter import factory_loops as fl, loops, render

RATE = fl.RATE
RECIPE = fl.recipe()


def _noise(n: int, seed: int = 1, amp: float = 0.2) -> np.ndarray:
    return np.random.default_rng(seed).standard_normal((n, 2)) * amp


def _side_low_db(x: np.ndarray) -> float:
    return fl.measure(x)["side_low_db"]


@pytest.mark.parametrize("loop", RECIPE, ids=[l["name"] for l in RECIPE])
def test_a_recipe_entry_is_complete_and_its_presets_exist(loop):
    assert re.fullmatch(r"tool-[a-z0-9-]{1,27}", loop["name"])
    assert loop["title"].isascii() and str(loop["bpm"]) in loop["title"]
    assert loop["bars"] in (2, 4, 8)
    assert loop["category"] and isinstance(loop["key"], str)
    assert -26 <= loop["lufs"] <= -14
    for layer in loop["layers"]:
        graph, knobs, _ = fl.voice(layer)
        assert graph.is_file()
        assert all(0 <= v <= 1 for v in knobs.values())
        ride = layer.get("ride")
        assert not ride or (0 <= ride["from"] < ride["to"] <= 1 and ride["positions"] >= 2 and 0 < ride["peak"] < 1)
        hits = fl.hits(loop, layer)
        assert hits and all(0 <= note <= 127 and t >= 0 and 0 < vel <= 1 for note, t, vel in hits)
    if loop["category"] in ("tops", "ride"):
        assert loop["highpass"] >= 300


def test_the_recipe_has_twenty_loops_with_names_and_titles_of_their_own():
    assert len(RECIPE) >= 20
    assert len({l["name"] for l in RECIPE}) == len(RECIPE) == len({l["title"] for l in RECIPE})


def test_a_pattern_is_repeated_with_its_warmup_and_swung_on_the_odd_steps():
    loop = {"name": "tool-x", "bars": 2, "warmup": 1}
    got = fl.hits(loop, {"note": 42, "steps": "xo.. .... .... ....", "swing_ms": 10, "lag_ms": 2})
    step, bar = fl.STEP_S, 16 * fl.STEP_S
    want = [c * bar + t for c in range(4) for t in (0.002, step + 0.012)]
    assert [round(t, 9) for _, t, _ in got] == [round(t, 9) for t in want]
    assert [v for _, _, v in got[:2]] == [fl.VEL["x"], fl.VEL["o"]]
    with pytest.raises(ValueError, match="divide 32 sixteenths"):
        fl.hits(loop, {"note": 42, "steps": "x.."})


def test_a_voice_that_does_not_hear_velocity_still_gets_ghosts_and_accents(tmp_path, monkeypatch):
    sent = []

    def deaf_kit(graph, wav, hits, seconds, off, knobs=None, stifte=None, wurzel=None, program=None):
        sent.append({vel for _, _, vel in hits})
        x = np.zeros((int(round(seconds * RATE)), 2), dtype="float32")
        for _, t, _ in hits:                       # every hit as loud as every other one
            x[int(round(t * RATE)):][:2000] = 0.5
        wav.write_bytes(render.schreibe_wav_f32(x, RATE))

    monkeypatch.setattr(render, "render_hits", deaf_kit)
    loop = {"name": "tool-x", "bars": 2, "warmup": 0}
    layer = {"preset": "percussion-tom-tom-techno-low", "note": 60, "steps": "x... g... X... ...."}
    assert not fl.hears_velocity(fl.voice(layer)[0])
    x = fl._layer(loop, layer, 2 * 4 * fl.BEAT_FRAMES / RATE, None, tmp_path)
    at = [float(np.abs(x[int(i * fl.STEP_S * RATE):][:2000]).max()) for i in (0, 4, 8)]
    assert sent == [{fl.VEL["x"]}]
    assert at[1] / at[0] == pytest.approx(fl.VEL["g"] / fl.VEL["x"]) and at[2] / at[0] == pytest.approx(fl.VEL["X"] / fl.VEL["x"])


def test_only_the_law_behind_the_resting_knob_counts_as_not_hearing_velocity():
    demos = Path(fl.__file__).resolve().parents[1] / "instruments/modular_dsp/demos"
    assert fl.hears_velocity(demos / "stab.json") and fl.hears_velocity(demos / "ping.json")   # `vlaw_` nodes, no knob
    assert not fl.hears_velocity(demos / "wavetable-supersaw.json")


def test_the_gain_of_a_hit_is_reached_at_its_onset():
    x = np.ones((1000, 2))
    y = fl.accents(x, [(60, 0.0, fl.VEL["x"]), (60, 500 / RATE, fl.VEL["g"])])
    assert y[400, 0] == pytest.approx(1.0) and y[500, 0] == pytest.approx(fl.VEL["g"] / fl.VEL["x"])
    assert y[-1, 1] == pytest.approx(fl.VEL["g"] / fl.VEL["x"]) and np.abs(np.diff(y[:, 0])).max() < 0.02


def test_a_figure_has_its_own_pitches_and_a_ride_turns_the_knob_round_the_circle():
    loop = {"name": "tool-x", "bars": 2, "warmup": 0}
    got = fl.hits(loop, {"note": 33, "notes": [33, 45, 36], "steps": "x.x. x... .... ...."})
    assert [n for n, _, _ in got] == [33, 45, 36, 33, 45, 36]
    w = fl.ride_weights(2000, 1000, 5, 0.8)
    assert w.shape == (5, 2000) and np.allclose(w.sum(axis=0), 1.0)
    way = (w * np.arange(5)[:, None]).sum(axis=0)
    assert way[0] == way[1000] == 0 and way[800] == pytest.approx(4.0) and way[999] < 0.01


def test_the_seam_of_a_drone_that_does_not_come_round_is_closed():
    frames = 4 * fl.BEAT_FRAMES
    t = np.arange(2 * frames) / RATE
    tone = np.sin(2 * np.pi * 110.37 * t)          # not a whole number of turns in the loop
    x = np.stack([tone, tone], axis=1)
    assert fl.seam(x[-frames:]) > 5
    closed = fl.close_seam(x, frames, frames, int(0.05 * RATE))
    assert closed.shape == (frames, 2) and fl.seam(closed) < 1.5


def test_the_highpass_takes_the_low_end_and_stays_on_the_circle():
    x = _noise(RATE)
    y = fl.highpass(x, 500, 4)
    assert fl.measure(x)["bands"][0] > 0.3 and fl.measure(y)["bands"][0] < 0.01
    assert np.allclose(np.roll(fl.highpass(np.roll(x, 1000, axis=0), 500, 4), -1000, axis=0), y, atol=1e-9)


def test_the_low_end_is_mono_and_the_top_keeps_its_width():
    y = fl.mono_low(_noise(RATE))
    f = np.fft.rfftfreq(len(y), 1 / RATE)
    side = np.abs(np.fft.rfft(y[:, 0] - y[:, 1])) ** 2
    mid = np.abs(np.fft.rfft(y[:, 0] + y[:, 1])) ** 2
    assert 10 * np.log10(side[f < 120].sum() / mid[f < 120].sum()) < -18
    assert side[f > 1000].sum() / mid[f > 1000].sum() > 0.8


def test_the_level_reaches_the_target_and_holds_the_ceiling():
    y = fl.level(_noise(RATE * 2, amp=0.01), -20.0)
    assert abs(fl.lufs(y.astype("float64")) - -20.0) < 0.2
    assert np.abs(y).max() <= loops.SPITZE + 1e-6
    with pytest.raises(ValueError, match="silent"):
        fl.level(np.zeros((100, 2)), -20.0)


def _fake_kit(monkeypatch):
    calls = []

    def fake(graph, wav, hits, seconds, off, knobs=None, stifte=None, wurzel=None, program=None):
        calls.append((graph.name, len(hits), program))
        n = int(round(seconds * RATE))
        x = np.zeros((n, 2), dtype="float32")
        burst = _noise(2000, seed=len(calls)) * np.exp(-np.arange(2000) / 300)[:, None]
        for _, t, vel in hits:
            i = int(t * RATE)
            x[i:i + 2000] += (burst * vel)[: max(0, n - i)]
        if len(hits) == 1:                          # a drone: held noise
            x = _noise(n, seed=9).astype("float32")
        wav.write_bytes(render.schreibe_wav_f32(x, RATE))

    monkeypatch.setattr(render, "render_hits", fake)
    return calls


def test_the_loops_are_written_once_with_their_data_and_a_listening_copy(tmp_path, monkeypatch):
    calls = _fake_kit(monkeypatch)
    monkeypatch.setattr(loops, "_wav_ordner", lambda: tmp_path / "wav")
    names = [RECIPE[0]["name"], next(l["name"] for l in RECIPE if l["layers"][0].get("drone"))]
    out = tmp_path / "loops"
    assert fl.baue(out, program="kit", only=names) == {n: "neu" for n in names}
    assert calls and all(c[2] == "kit" for c in calls)
    for entry in (l for l in RECIPE if l["name"] in names):
        folder = out / entry["name"]
        meta = json.loads((folder / "loop.json").read_text())
        frames = entry["bars"] * 4 * fl.BEAT_FRAMES
        assert (meta["bpm"], meta["beats"], meta["frames"], meta["titel"]) == (128, entry["bars"] * 4, frames, entry["title"])
        assert (meta["made_for_bpm"], meta["bars"], meta["key"], meta["category"]) == (
            entry["bpm"], entry["bars"], entry["key"], entry["category"])
        x = np.fromfile(folder / "loop.f32", dtype="<f4").reshape(-1, 2)
        assert len(x) == frames and np.abs(x).max() <= loops.SPITZE + 1e-6 and fl.seam(x) < 3
        assert _side_low_db(x) < -18
        assert (tmp_path / "wav" / f"{entry['name']}_128bpm.wav").is_file()
    before = len(calls)
    (tmp_path / "wav" / f"{names[0]}_128bpm.wav").unlink()
    assert fl.baue(out, program="kit", only=names) == {n: "behalten" for n in names}
    assert len(calls) == before and (tmp_path / "wav" / f"{names[0]}_128bpm.wav").is_file()
    (out / names[1] / "loop.f32").write_bytes(b"short")
    assert fl.baue(out, program="kit", only=names)[names[1]] == "beschaedigt"


def test_the_command_writes_only_where_it_is_told(tmp_path, monkeypatch, capsys):
    _fake_kit(monkeypatch)
    name, target = RECIPE[0]["name"], tmp_path / "out"      # tmp_path itself also holds the isolated HOME
    assert fl.main(["--out", str(target), "--render-kit", "kit", "--only", name, "--report"]) == 0
    assert [p.name for p in target.iterdir()] == [f"{name}.wav"]
    out = capsys.readouterr().out
    assert "raw cut" in out and "finished" in out
    with pytest.raises(SystemExit):
        fl.main([])
