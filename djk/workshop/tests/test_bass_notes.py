"""werkstatt.bass_notes: a bass line with known notes (synthesized here) comes back on the 1/16 grid with the right MIDI numbers, repeated notes
apart, folded like the drum pattern; where there is no bass or no clear pitch the reader says so and writes nothing."""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from werkstatt import bass_notes as bn
from werkstatt import drum_pattern as dp

HERE = Path(__file__).resolve().parent.parent
SR = 48000


def tone(midi, n, harmonics=6, decay=0.25):
    t = np.arange(n) / SR
    f = 440 * 2 ** ((midi - 69) / 12)
    x = sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, harmonics + 1))
    env = np.exp(-t / decay) * np.minimum(1, t / 0.003) * np.minimum(1, (n - np.arange(n)) / (0.006 * SR))
    return 0.4 * x * env


def line(bpm, bars, notes, gate=0.8, detune=0.0, decay=0.25):
    """notes: [(step, len, midi)] over `bars` bars."""
    step = 15.0 / bpm * SR
    x = np.zeros(int(round(step * 16 * bars)))
    for s, ln, midi in notes:
        at = int(round(s * step))
        y = tone(midi + detune, int((ln - 1 + gate) * step), decay=decay)[:len(x) - at]
        x[at:at + len(y)] += y
    return x.astype(np.float32)


def got(out):
    return [(n["step"], n["midi"]) for n in out["bass"]]


OFFBEAT = [(s, 2, 33) for s in (2, 6, 10, 14)]


def test_an_offbeat_bass_comes_back_note_for_note():
    out = bn.analyse(line(132, 4, [(b * 16 + s, ln, m) for b in range(4) for s, ln, m in OFFBEAT]), 132, 4, 1)
    assert out["bass_state"] == "ok"
    assert got(out) == [(2, 33), (6, 33), (10, 33), (14, 33)]
    assert [n["len"] for n in out["bass"]] == [2, 2, 2, 2]
    assert all(1 <= n["vel"] <= 127 for n in out["bass"])


def test_rolling_sixteenths_of_one_pitch_stay_single_notes_and_a_change_is_seen():
    cell = [(s, 1, 30 if s < 29 else 31) for s in range(32) if s % 4]
    out = bn.analyse(line(145, 4, [(b * 32 + s, ln, m) for b in range(2) for s, ln, m in cell]), 145, 4, 2)
    assert out["bass_state"] == "ok"
    assert got(out) == [(s, m) for s, _, m in cell]


def test_octave_jumps_and_a_line_that_is_off_concert_pitch():
    cell = [(0, 1, 33), (2, 1, 45), (3, 1, 33), (6, 2, 40), (10, 1, 57), (12, 2, 36)]
    out = bn.analyse(line(130, 2, [(b * 16 + s, ln, m) for b in range(2) for s, ln, m in cell], detune=0.3), 130, 2, 1)
    assert got(out) == [(s, m) for s, _, m in cell]


def test_long_sub_notes_keep_their_length():
    cell = [(0, 6, 29), (10, 4, 32)]
    x = line(172, 2, [(b * 16 + s, ln, m) for b in range(2) for s, ln, m in cell], decay=2.0)       # a sub holds
    out = bn.analyse(x, 172, 2, 1)
    assert got(out) == [(0, 29), (10, 32)]
    assert [n["len"] for n in out["bass"]] == [6, 4]


def test_silence_and_noise_give_no_notes_and_say_why():
    assert bn.analyse(np.zeros(SR * 4, np.float32), 120, 2, 1) == {"bass": [], "bass_state": "none"}
    noise = (0.2 * np.random.default_rng(1).standard_normal(SR * 4)).astype(np.float32)
    out = bn.analyse(noise, 120, 2, 1)
    assert out["bass"] == [] and out["bass_state"] in ("none", "unsure")


def test_a_stem_far_below_the_drums_is_leakage_and_no_bass():
    x = line(132, 1, OFFBEAT)
    loud = (0.5 * np.random.default_rng(2).standard_normal(len(x))).astype(np.float32)
    assert bn.analyse(0.02 * x, 132, 1, 1, against=loud) == {"bass": [], "bass_state": "none"}


def test_sliding_notes_are_not_guessed():
    """A line that glides from note to note has no pitch of its own inside a sixteenth: nothing is written, and the reader says it is unsure."""
    step = 15.0 / 130 * SR
    t = np.arange(int(step * 32)) / SR
    midi = np.array([33, 45, 36, 43])[(t / (step / SR)).astype(int) % 4]
    for i in range(1, len(midi)):                        # an exponential glide of 60 ms, as a 303 slide
        midi = midi if i > 1 else midi.astype(float)
        midi[i] = midi[i - 1] + (midi[i] - midi[i - 1]) / (0.06 * SR)
    phase = 2 * np.pi * np.cumsum(440 * 2 ** ((midi - 69) / 12)) / SR
    gate = ((t % (step / SR)) / (step / SR) < 0.85).astype(float)
    x = (0.3 * sum(np.sin(k * phase) / k for k in range(1, 6)) * gate).astype(np.float32)
    assert bn.analyse(x, 130, 2, 2) == {"bass": [], "bass_state": "unsure"}


def test_one_unclear_note_is_left_out_and_counted():
    x = line(132, 4, [(b * 16 + s, ln, m) for b in range(4) for s, ln, m in OFFBEAT[:3]])
    step = 15.0 / 132 * SR
    for b in range(4):                                   # a burst of noise where the fourth note would be
        at = int((b * 16 + 14) * step)
        x[at:at + int(1.6 * step)] = 0.3 * np.random.default_rng(3).standard_normal(int(1.6 * step))
    out = bn.analyse(x, 132, 4, 1)
    assert got(out) == [(2, 33), (6, 33), (10, 33)] and out["bass_unclear"] >= 1


def note(step, midi, ln=2):
    return {"step": step, "len": ln, "midi": midi, "vel": 100}


def test_fold_drops_a_note_that_is_there_in_one_of_four_repetitions():
    notes = [note(b * 16 + 2, 33) for b in range(4)] + [note(7, 40, 1)]
    assert [(n["step"], n["midi"]) for n in bn.fold_notes(notes, 4, 1)] == [(2, 33)]


def test_a_line_that_is_different_in_every_bar_is_not_passed_off_as_a_one_bar_pattern():
    cell = [(b * 16 + s, 2, m) for b, s, m in ((0, 0, 33), (0, 6, 36), (1, 2, 40), (1, 9, 31), (2, 4, 38), (2, 12, 43), (3, 3, 29), (3, 14, 45))]
    out = bn.analyse(line(128, 4, cell), 128, 4, 1)
    assert out == {"bass": [], "bass_state": "unsure"}
    assert got(bn.analyse(line(128, 4, cell), 128, 4, 4)) == [(s, m) for s, _, m in cell]


def test_the_command_line_reads_the_bass_next_to_the_drums(tmp_path):
    """--notes with a bass file of its own (a deck with stems): nothing is separated, both are read, the loop is turned by the same downbeat."""
    bpm = 132
    x = line(bpm, 4, [(b * 16 + s, ln, m) for b in range(4) for s, ln, m in OFFBEAT])
    beat = int(round(SR * 60 / bpm))
    for name, data in (("drums", np.zeros_like(x)), ("bass", np.roll(x, beat))):
        sf.write(tmp_path / f"{name}.wav", data, SR, subtype="FLOAT")
    args = [sys.executable, "-m", "werkstatt.drum_pattern", "--source", str(tmp_path / "drums.wav"), "--bpm", str(bpm), "--source-bars", "4",
            "--bars", "1", "--cyclic", "--downbeat", str(beat), "--notes", "--bass-source", str(tmp_path / "bass.wav")]
    if not dp.MODEL.exists():
        pytest.skip("the weights drum_pattern.npz are not part of this tree")
    run = subprocess.run(args, cwd=HERE, capture_output=True, text=True)
    out = json.loads(run.stdout.strip().splitlines()[-1])
    assert out["status"] == "ok", out
    assert got(out) == [(2, 33), (6, 33), (10, 33), (14, 33)]


def test_a_missing_bass_stem_is_a_normal_answer(tmp_path):
    if not dp.MODEL.exists():
        pytest.skip("the weights drum_pattern.npz are not part of this tree")
    sf.write(tmp_path / "drums.wav", np.zeros(SR * 2, np.float32), SR, subtype="FLOAT")
    run = subprocess.run([sys.executable, "-m", "werkstatt.drum_pattern", "--source", str(tmp_path / "drums.wav"), "--bpm", "120",
                          "--source-bars", "1", "--notes"], cwd=HERE, capture_output=True, text=True)
    out = json.loads(run.stdout.strip().splitlines()[-1])
    assert out["status"] == "ok" and out["bass"] == [] and out["bass_state"] == "none", out


def test_a_bass_stem_that_cannot_be_opened_never_takes_the_beat_with_it(tmp_path):
    """A module whose Bass clip file is gone, a broken file: the drum pattern is what was asked for first."""
    if not dp.MODEL.exists():
        pytest.skip("the weights drum_pattern.npz are not part of this tree")
    sf.write(tmp_path / "drums.wav", np.zeros(SR * 2, np.float32), SR, subtype="FLOAT")
    (tmp_path / "broken.wav").write_bytes(b"not audio")
    for name in ("gone.wav", "broken.wav"):
        run = subprocess.run([sys.executable, "-m", "werkstatt.drum_pattern", "--source", str(tmp_path / "drums.wav"), "--bpm", "120",
                              "--source-bars", "1", "--notes", "--bass-source", str(tmp_path / name)], cwd=HERE, capture_output=True, text=True)
        out = json.loads(run.stdout.strip().splitlines()[-1])
        assert out["status"] == "ok" and out["bass"] == [] and out["bass_state"] == "none", (name, out)
