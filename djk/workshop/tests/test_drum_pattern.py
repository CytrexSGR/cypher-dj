"""werkstatt.drum_pattern: a loop with a known drum pattern (synthesized here, not one of the training sounds) comes back as the same hits on the
1/16 grid, folded into 1, 2 or 4 bars, with swing and accents kept. The pure parts (folding, velocity, grid offset) are tested on hand made hits."""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from scipy import signal

from werkstatt import drum_pattern as dp
from werkstatt import drum_pattern_train as tr

HERE = Path(__file__).resolve().parent.parent
SR = 48000
pytestmark = pytest.mark.skipif(not dp.MODEL.exists(), reason="the weights drum_pattern.npz are not part of this tree (docs/veroeffentlichung/export.py)")


def steps(voice_hits):
    return [h["step"] for h in voice_hits]


def hit(voice, step, bpm, off=0.0, amp=1.0):
    return {"voice": voice, "t": (step + off / 100) * 15.0 / bpm, "amp": amp}


def test_fold_keeps_what_repeats_and_drops_a_single_accident():
    bpm = 174
    hits = [hit("kick", b * 16 + s, bpm) for b in range(4) for s in (0, 10)]
    hits += [hit("snare", b * 16 + s, bpm) for b in range(4) for s in (4, 12)]
    hits.append(hit("clap", 7, bpm))   # once in four bars: not part of the pattern
    p = dp.fold(hits, bpm, source_bars=4, bars=1)
    assert p["bars"] == 1
    assert steps(p["voices"]["kick"]) == [0, 10]
    assert steps(p["voices"]["snare"]) == [4, 12]
    assert "clap" not in p["voices"]


def test_fold_two_bars_keeps_the_difference_of_the_second_bar():
    bpm = 174
    hits = []
    for c in range(2):
        hits += [hit("kick", c * 32 + s, bpm) for s in (0, 10, 16, 18)]
    p = dp.fold(hits, bpm, source_bars=4, bars=2)
    assert steps(p["voices"]["kick"]) == [0, 10, 16, 18]


def test_a_source_shorter_than_the_wanted_length_is_folded_into_its_own_length():
    p = dp.fold([hit("kick", 0, 170)], 170, source_bars=1, bars=4)
    assert p["bars"] == 1


def test_swing_stays_and_a_grid_offset_of_the_whole_loop_goes():
    bpm = 128
    shift = 10.0 / (15000.0 / bpm) * 100        # 10 ms in percent of a step: every hit is late by the same amount
    hits = [hit("kick", s, bpm, off=shift) for s in (0, 4, 8, 12)]
    hits += [hit("hat", s, bpm, off=shift + (20 if s % 2 else 0)) for s in range(16)]
    p = dp.fold(hits, bpm, source_bars=1, bars=1)
    assert [h["off"] for h in p["voices"]["kick"]] == [0, 0, 0, 0]
    hats = {h["step"]: h["off"] for h in p["voices"]["hat"]}
    assert hats[0] == 0 and hats[2] == 0
    assert all(19 <= hats[s] <= 21 for s in range(1, 16, 2))
    assert abs(p["anchor_ms"] - 10.0) < 0.5


def test_a_hit_just_before_the_loop_end_belongs_to_the_one():
    bpm = 174
    p = dp.fold([hit("kick", 15.8, bpm)], bpm, source_bars=1, bars=1)
    assert steps(p["voices"]["kick"]) == [0]
    assert -21 <= p["voices"]["kick"][0]["off"] <= -19


def test_velocity_is_relative_to_the_loudest_hit_of_the_same_voice():
    bpm = 174
    hits = [hit("snare", 4, bpm, amp=0.8), hit("snare", 7, bpm, amp=0.2), hit("hat", 2, bpm, amp=0.05)]
    p = dp.fold(hits, bpm, source_bars=1, bars=1)
    vel = {h["step"]: h["vel"] for h in p["voices"]["snare"]}
    assert vel[4] == 127 and 25 <= vel[7] <= 40
    assert p["voices"]["hat"][0]["vel"] == 127


def _env(n, tau):
    return np.exp(-np.arange(n) / SR / tau)


def _kick():
    n = int(0.3 * SR)
    f = 48 + 120 * _env(n, 0.028)
    return 0.9 * np.sin(2 * np.pi * np.cumsum(f) / SR) * _env(n, 0.09) * np.minimum(1, np.arange(n) / (0.002 * SR))


def _noise(n, lo, hi, seed):
    sos = signal.butter(4, [lo, hi], "bandpass", fs=SR, output="sos")
    y = signal.sosfilt(sos, np.random.default_rng(seed).standard_normal(n))
    return y / np.abs(y).max()


def _snare():
    n = int(0.22 * SR)
    t = np.arange(n) / SR
    return 0.45 * np.sin(2 * np.pi * 190 * t) * _env(n, 0.05) + 0.5 * _noise(n, 1200, 9000, 3) * _env(n, 0.06)


def _hat(tau, seed):
    n = int(max(0.05, tau * 5) * SR)
    return 0.35 * _noise(n, 7500, 16000, seed) * _env(n, tau)


def render(bpm, bars, pattern, swing=0.0):
    """pattern: {voice: [(step, amp)]} of one bar; odd steps late by `swing` percent of a step. Cyclic."""
    step = 15.0 / bpm * SR
    n = int(round(step * 16 * bars))
    x = np.zeros(n)
    sounds = {"kick": _kick(), "snare": _snare(), "hat": _hat(0.012, 4), "openhat": _hat(0.11, 5)}
    for voice, hits in pattern.items():
        for b in range(bars):
            for s, a in hits:
                at = int(round((b * 16 + s + (swing / 100 if s % 2 else 0)) * step))
                idx = (at + np.arange(len(sounds[voice]))) % n
                np.add.at(x, idx, a * sounds[voice])
    return x.astype(np.float32)


DNB = {"kick": [(0, 1.0), (10, 1.0)], "snare": [(4, 1.0), (12, 1.0)],
       "hat": [(0, 1.0), (2, 1.0), (4, 1.0), (6, 1.0), (8, 1.0), (10, 1.0), (12, 1.0)], "openhat": [(14, 1.0)]}


def test_a_dnb_loop_comes_back_as_it_was_played():
    p = dp.analyse(render(174, 4, DNB), 174, source_bars=4, bars=2)
    assert p["bars"] == 2
    for voice, hits in DNB.items():
        want = [b * 16 + s for b in range(2) for s, _ in hits]
        assert steps(p["voices"].get(voice, [])) == want, voice
    assert "clap" not in p["voices"] and "ride" not in p["voices"]
    assert all(abs(h["off"]) <= 8 for hits in p["voices"].values() for h in hits)


def test_silence_gives_an_empty_pattern():
    assert dp.analyse(np.zeros(SR * 4, np.float32), 120, source_bars=2, bars=2)["voices"] == {}


def test_command_line_reads_a_range_of_a_file(tmp_path):
    x = render(174, 2, DNB)
    pad = np.zeros(1000, np.float32)
    wav = tmp_path / "loop.wav"
    sf.write(wav, np.concatenate([pad, x]), SR, subtype="FLOAT")
    run = subprocess.run([sys.executable, "-m", "werkstatt.drum_pattern", "--source", str(wav), "--f0", "1000", "--bpm", "174",
                          "--source-bars", "2", "--bars", "1"], cwd=HERE, capture_output=True, text=True)
    out = json.loads(run.stdout.strip().splitlines()[-1])
    assert run.returncode == 0 and out["status"] == "ok", run.stdout + run.stderr
    assert steps(out["voices"]["kick"]) == [0, 10]
    assert steps(out["voices"]["snare"]) == [4, 12]


def test_snare_and_clap_on_one_instant_are_written_once(monkeypatch):
    """The network hears a clap as snare too (and the other way round): one sound, one note. Alone, each of them stays."""
    model = dp.load_model()
    said = {0.5: {"clap": 0.99, "snare": 0.9}, 1.0: {"clap": 0.99}, 1.5: {"snare": 0.99, "clap": 0.9}, 2.0: {"snare": 0.99}}
    assert all(p >= model["threshold"][dp.VOICES.index(v)] for voices in said.values() for v, p in voices.items())   # each alone would count
    x = np.zeros(int(2.5 * SR))
    for t in said:
        x[int(t * SR):int(t * SR) + len(_snare())] += _snare()

    def activations(_model, around):
        act = np.zeros((len(dp.VOICES), len(around) // dp.HOP + 1))
        for t, voices in said.items():
            for voice, p in voices.items():
                v = dp.VOICES.index(voice)
                act[v, int(round((t + dp.MARGIN_S + model["offset_s"][v]) * SR / dp.HOP))] = p
        return act

    monkeypatch.setattr(dp, "activations", activations)
    found = sorted((round(h["t"] * 2) / 2, h["voice"]) for h in dp.detect(x, model=model, cyclic=False))
    assert found == [(0.5, "clap"), (1.0, "clap"), (1.5, "snare"), (2.0, "snare")]


def test_a_loop_that_starts_off_the_bar_line_is_written_from_its_downbeat(tmp_path):
    """A deck loop may start on beat 2: the range is turned so that step 0 is the bar line inside it."""
    beat = int(round(60 / 174 * SR))
    x = render(174, 2, DNB)
    wav = tmp_path / "from_beat_2.wav"
    sf.write(wav, np.roll(x, -beat), SR, subtype="FLOAT")             # the file starts on beat 2, the bar line lies three beats in
    run = subprocess.run([sys.executable, "-m", "werkstatt.drum_pattern", "--source", str(wav), "--bpm", "174", "--source-bars", "2",
                          "--bars", "1", "--cyclic", "--downbeat", str(3 * beat)], cwd=HERE, capture_output=True, text=True)
    out = json.loads(run.stdout.strip().splitlines()[-1])
    assert run.returncode == 0 and out["status"] == "ok", run.stdout + run.stderr
    assert steps(out["voices"]["kick"]) == [0, 10]
    assert steps(out["voices"]["snare"]) == [4, 12]


def test_training_keeps_whole_sample_kits_back():
    assert tr.kit_of("ClosedHH Stadium 2 V10.wav") == "stadium" and tr.kit_of("Kick 606 1.wav") == "606"
    kits = [f"kit{i}" for i in range(200)]
    kept = [k for k in kits if tr.held_out(f"Kick {k} 1.wav")]
    assert 20 <= len(kept) <= 60                                    # about a fifth
    assert all(tr.held_out(f"Snare {k} V3.wav") for k in kept)      # the whole kit, not single files


def test_command_line_names_a_missing_source(tmp_path):
    run = subprocess.run([sys.executable, "-m", "werkstatt.drum_pattern", "--source", str(tmp_path / "no.wav"), "--bpm", "174",
                          "--source-bars", "2"], cwd=HERE, capture_output=True, text=True)
    out = json.loads(run.stdout.strip().splitlines()[-1])
    assert run.returncode != 0 and out["status"] == "fehler" and out["grund"] == "datei"


def test_every_training_graph_and_preset_is_a_file_of_this_repository():
    seen = set()
    for voice, graph, notes, base in tr.graph_variants():
        assert voice in (*dp.VOICES, "_other") and notes
        assert tr.graph_path(graph).is_file(), graph
        assert all(0 <= low <= high <= 1 for low, high in base.values())
        seen.add(voice)
    assert seen == {*dp.VOICES, "_other"}


def test_synthesized_and_coloured_hits_are_usable():
    rng = np.random.default_rng(3)
    for voice in (*dp.VOICES, "_other"):
        for _ in range(40):
            x = tr.colour(tr.synth_hit(voice, rng), rng)
            assert x.dtype == np.float32 and len(x) > 100, voice
            assert np.isfinite(x).all() and 0.99 < np.abs(x).max() < 1.01, voice


def test_colouring_never_turns_a_ringing_hit_into_a_short_one():
    """An open hat cut to a tick would be a closed hat with the wrong label."""
    n = SR // 2
    ringing = np.random.default_rng(1).standard_normal(n).astype(np.float32) * np.linspace(1, 0.2, n).astype(np.float32)
    rng = np.random.default_rng(2)
    for voice in ("openhat", "ride"):
        for _ in range(200):
            x = tr.retune(tr.colour(ringing, rng, voice=voice), rng, voice=voice)
            late = np.sqrt(np.mean(x[int(0.15 * SR):int(0.2 * SR)] ** 2))
            assert len(x) > 0.3 * SR and late > 0.03, voice
