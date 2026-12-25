from testumgebung import isoliert  # noqa: F401  (autouse: HOME and XDG into tmp_path, no CYPHERDJ_*)
"""Every factory break as a loop of the loop player (starter stage "loops"): part A and part B of one break are one loop of four bars, a break
without a B is a loop of two. A loop is stored at 128 BPM with its pitch kept, as a recording at another tempo is. The breaks here are short
synthetic files with a burst on every beat."""
import json
import re
import subprocess

import numpy as np
import pytest

from starter import __main__ as starter_main
from starter import storage as ablage, loops
from starter.tools import WerkzeugFehlt

BEAT = 22500  # loops.ts:15


def _flac(path, bpm, hz):
    """Two bars at `bpm`: a 40 ms burst of `hz` on every beat, the first one on sample 0."""
    beat = 48000 * 60 / bpm
    x = np.zeros(int(round(8 * beat)), dtype="float32")
    t = np.arange(1920)
    burst = (0.8 * np.cos(2 * np.pi * hz * t / 48000) * np.exp(-t / 500)).astype("float32")
    for k in range(8):
        a = int(round(k * beat))
        x[a:a + len(burst)] = burst
    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ar", "48000", "-ac", "1", "-i", "-", "-c:a", "flac",
                    "-sample_fmt", "s16", str(path)], input=x.tobytes(), check=True)


def _entry(file, name, part, bpm=170, **more):
    return {"file": file, "name": name, "bpm": bpm, "bars": 2, "slices": 32, "genre": "dnb", "part": part, "feel": "A test.", **more}


def _folder(tmp_path, entries, missing=()):
    ordner = tmp_path / "breaks"
    ordner.mkdir(parents=True, exist_ok=True)
    for i, e in enumerate(entries):
        if e["file"] not in missing:
            _flac(ordner / e["file"], e["bpm"], 3000 if e["part"] == "B" else 1000)
    (ordner / "breaks.json").write_text(json.dumps({"schema": 1, "breaks": entries}))
    return ordner


def _lies(folder):
    j = json.loads((folder / "loop.json").read_text())
    return j, np.frombuffer((folder / j["datei"]).read_bytes(), dtype="<f4").reshape(-1, 2)


def _onsets(mono):
    """Where the hits start, read as the circle a loop is: the stretch leads into a hit by about 2 ms, for the downbeat at the end of the loop."""
    loud = np.flatnonzero(np.abs(np.roll(mono, 480)) > 0.15)
    return loud[np.concatenate([[True], np.diff(loud) > 4000])] - 480


def _pitch(x):
    spectrum = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    return np.fft.rfftfreq(len(x), 1 / 48000)[spectrum.argmax()]


ENTRIES = [_entry("dust-170-a.flac", "Dust Step", "A"), _entry("dust-170-b.flac", "Dust Step", "B"), _entry("lone-142.flac", "Lone Floor", "A", 142),
           _entry("gone-170-a.flac", "Gone", "A")]


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    t = tmp_path_factory.mktemp("break-loops")
    with pytest.MonkeyPatch.context() as m:
        m.setenv("HOME", str(t / "home"))
        m.setenv("XDG_DATA_HOME", str(t / "home" / ".local" / "share"))
        ordner = _folder(t, ENTRIES, missing=["gone-170-a.flac"])
        wurzel = t / "loops"
        yield wurzel, loops.baue_break_loops(wurzel, ordner=ordner), ordner, t / "home"


def test_a_and_b_are_one_loop_of_four_bars_a_lone_part_one_of_two(built):
    wurzel, r, _, _ = built
    assert r == {"break-dust-170": "neu", "break-lone-142": "neu"}
    for name, beats, titel in (("break-dust-170", 16, "Break Dust Step"), ("break-lone-142", 8, "Break Lone Floor")):
        j, x = _lies(wurzel / name)
        assert (j["schema"], j["name"], j["beats"], j["bpm"], j["frames"], j["titel"]) == (1, name, beats, 128, beats * BEAT, titel)
        assert j["quelle"].startswith("starter:break ")
        assert x.shape == (beats * BEAT, 2) and np.all(np.isfinite(x)) and np.array_equal(x[:, 0], x[:, 1])
        assert 20 * np.log10(np.abs(x).max()) <= -1.0 + 1e-3
        assert ablage.pruefe_loop(wurzel / name) is None


def test_every_hit_sits_on_its_beat_at_128_and_keeps_its_pitch(built):
    wurzel, _, _, _ = built
    for name, beats in (("break-dust-170", 16), ("break-lone-142", 8)):
        _, x = _lies(wurzel / name)
        found = _onsets(x[:, 0])
        assert len(found) == beats, (name, found)
        assert np.abs(found - np.arange(beats) * BEAT).max() <= 480, (name, found - np.arange(beats) * BEAT)   # 10 ms
    _, x = _lies(wurzel / "break-dust-170")
    assert abs(_pitch(x[:2400, 0]) - 1000) < 60, "part A first, not transposed"
    assert abs(_pitch(x[8 * BEAT:8 * BEAT + 2400, 0]) - 3000) < 180, "part B from bar three"


def test_the_library_gets_the_break_at_its_own_tempo(built):
    _, _, ordner, home = built
    wav = home / ".local" / "share" / "cypherdj" / "starter" / "klaenge" / "loops"
    assert sorted(p.name for p in wav.iterdir()) == ["break-dust-170_170bpm.wav", "break-lone-142_142bpm.wav"]
    # two bars of A and two of B, untouched: 16 beats at 170 BPM, 32 bit float stereo
    assert (wav / "break-dust-170_170bpm.wav").stat().st_size == pytest.approx(16 * 48000 * 60 / 170 * 8, abs=200)


def test_a_second_run_keeps_the_loops_and_stretches_nothing(built, monkeypatch):
    wurzel, _, ordner, _ = built
    before = (wurzel / "break-dust-170" / "loop.f32").read_bytes()
    monkeypatch.setattr(loops, "_strecke", lambda *a: pytest.fail("stretched although kept"))
    assert loops.baue_break_loops(wurzel, ordner=ordner) == {"break-dust-170": "behalten", "break-lone-142": "behalten"}
    assert (wurzel / "break-dust-170" / "loop.f32").read_bytes() == before
    (wurzel / "break-lone-142" / "loop.f32").write_bytes(b"short")
    assert loops.baue_break_loops(wurzel, ordner=ordner)["break-lone-142"] == "beschaedigt"


def test_the_stretch_changes_no_level(tmp_path):
    """A steady tone far below the ceiling comes out of the stretch as loud as it went in."""
    x = (0.2 * np.sin(2 * np.pi * 220 * np.arange(135529) / 48000)).astype("float32")
    (tmp_path / "breaks.json").write_text(json.dumps({"schema": 1, "breaks": [_entry("loud-170-a.flac", "Loud", "A")]}))
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ar", "48000", "-ac", "1", "-i", "-", "-c:a", "flac",
                    "-sample_fmt", "s16", str(tmp_path / "loud-170-a.flac")], input=x.tobytes(), check=True)
    loops.baue_break_loops(tmp_path / "loops", ordner=tmp_path)
    _, y = _lies(tmp_path / "loops" / "break-loud-170")

    def level(a):
        return 10 * np.log10(np.mean(np.asarray(a, dtype="float64") ** 2))
    assert abs(level(y[:, 0]) - level(x)) < 0.5, (level(x), level(y[:, 0]))


def _drums(bpm=170):
    """Two bars of synthetic drums, driven hard into their ceiling as a break is: kick, snare, a hat on every sixteenth."""
    step = 48000 * 60 / bpm / 4
    rng = np.random.default_rng(7)
    x = np.zeros(int(round(32 * step)))

    def put(at, y):
        a = int(round(at * step))
        x[a:a + len(y)] += y[:len(x) - a]
    t = np.arange(6000) / 48000
    kick = np.sin(2 * np.pi * (50 * t + 2.0 * (1 - np.exp(-t / 0.02)))) * np.exp(-t / 0.06)
    snare = (0.7 * rng.standard_normal(len(t)) + np.sin(2 * np.pi * 190 * t)) * np.exp(-t / 0.035) * 0.8
    hat = np.diff(rng.standard_normal(901)) * np.exp(-np.arange(900) / 200) * 0.15
    for k in range(32):
        put(k, hat)
    for k in (0, 10, 16, 26):
        put(k, kick)
    for k in (4, 12, 20, 28):
        put(k, snare)
    x = np.tanh(2.5 * x)
    return (x * 10 ** (-1 / 20) / np.abs(x).max()).astype("float32")


def _lufs(mono):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-f", "f32le", "-ar", "48000", "-ac", "1", "-i", "-", "-af", "ebur128", "-f", "null", "-"],
                       input=np.asarray(mono, dtype="float32").tobytes(), capture_output=True, check=True)
    return float(re.findall(r"I:\s*(-?[\d.]+) LUFS", r.stderr.decode())[-1])


def test_a_drum_break_is_as_loud_as_a_loop_as_it_was(tmp_path):
    """The stretch raises the peaks of drum hits over the ceiling: the loop must not pay for that with its level."""
    x = _drums()
    (tmp_path / "breaks.json").write_text(json.dumps({"schema": 1, "breaks": [_entry("drums-170-a.flac", "Drums", "A")]}))
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ar", "48000", "-ac", "1", "-i", "-", "-c:a", "flac",
                    "-sample_fmt", "s16", str(tmp_path / "drums-170-a.flac")], input=x.tobytes(), check=True)
    loops.baue_break_loops(tmp_path / "loops", ordner=tmp_path)
    _, y = _lies(tmp_path / "loops" / "break-drums-170")
    assert 20 * np.log10(np.abs(y).max()) <= -1.0 + 1e-3
    assert abs(_lufs(y[:, 0]) - _lufs(x)) < 0.5, (_lufs(x), _lufs(y[:, 0]))


def test_long_and_equal_slugs_still_give_names_the_core_takes(tmp_path):
    long = "a-very-long-break-slug-of-32-ch"
    entries = [_entry(f"{long}1.flac", "One", "A", 128), _entry(f"{long}2.flac", "Two", "A", 128)]
    r = loops.baue_break_loops(tmp_path / "loops", ordner=_folder(tmp_path, entries))
    assert len(r) == 2 and all(len(n) <= 32 and n.startswith("break-") for n in r), r
    assert set(r.values()) == {"neu"}


def test_no_list_and_a_broken_list_give_no_loops(tmp_path, capsys):
    assert loops.baue_break_loops(tmp_path / "loops", ordner=tmp_path / "nothing") == {}
    assert capsys.readouterr().err == ""
    (tmp_path / "breaks.json").write_text("{")
    assert loops.baue_break_loops(tmp_path / "loops", ordner=tmp_path) == {}
    assert "breaks.json" in capsys.readouterr().err
    assert not (tmp_path / "loops").exists()


def test_without_rubberband_the_stage_says_so_and_returns_4_after_the_other_loops(monkeypatch, capsys):
    def missing(*a, **k):
        raise WerkzeugFehlt("rubberband", "rubberband not usable: test")
    monkeypatch.setattr(loops, "baue_loops", lambda *a, **k: {"starter-909-groove": "neu"})
    monkeypatch.setattr(loops, "baue_break_loops", missing)
    monkeypatch.setattr(starter_main.factory_loops, "baue", lambda *a, **k: {})
    assert starter_main.stufe_loops() == 4
    cap = capsys.readouterr()
    assert "installed loop starter-909-groove" in cap.out and "rubberband not usable" in cap.err


def test_the_stage_installs_the_break_loops_too(monkeypatch, capsys):
    monkeypatch.setattr(loops, "baue_loops", lambda *a, **k: {"starter-909-groove": "behalten"})
    monkeypatch.setattr(loops, "baue_break_loops", lambda *a, **k: {"break-dust-170": "neu"})
    monkeypatch.setattr(starter_main.factory_loops, "baue", lambda *a, **k: {"tool-shaker-128": "neu"})
    assert starter_main.stufe_loops() == 0
    out = capsys.readouterr().out
    assert "installed loop break-dust-170" in out and "installed loop tool-shaker-128" in out
