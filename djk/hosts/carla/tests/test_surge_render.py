"""The offline Surge renderer of the presets (surge_render.py). The pure parts run everywhere; the parts that load Surge XT (CLAP)
skip as one class where the plugin, its factory patches or ffmpeg are missing (the runner has none)."""
import json
import os
import shutil
import struct
import subprocess
import sys
from array import array
from pathlib import Path

import pytest

import surge_sound as klang
import surge_render as sr

HIER = Path(__file__).resolve().parent
INIT_PATCH = klang.carxs_patch((HIER / "data" / "surge-init.carxs").read_text())
DATEN = Path(os.environ.get("CYPHERDJ_TEST_SURGE_DATEN") or Path.home() / ".local/share/cypherdj/surge-daten/usr")
CLAP = DATEN / "lib/clap/Surge XT.clap"
WERK = DATEN / "share/surge-xt/patches_factory"
PHRASE = {"bpm": 130.0, "beats": 8.0, "noten": [[b + 0.5, 45, 0.4, 100] for b in range(8)], "halte": 45}


def test_events_repeat_the_phrase_and_carry_offs_across_the_loop_end():
    ev = sr.ereignisse([[0.0, 60, 1.0, 100], [3.5, 62, 1.0, 127]], bpm=120.0, beats=4.0, loops=2, rate=48000)
    assert len(ev) == 8
    assert ev[0] == (0, "on", 60, 100 / 127)
    assert (24000, "off", 60, 0.0) in ev
    assert (84000, "on", 62, 1.0) in ev                       # beat 3.5 of the first pass
    assert (108000, "off", 62, 0.0) in ev                     # its end lies in the second pass
    assert (96000, "on", 60, 100 / 127) in ev
    assert ev == sorted(ev, key=lambda e: (e[0], e[1] != "off"))


class Mitschrift:
    """Stands in for the plugin: remembers the tempo it was given and the events it was sent."""

    def __init__(self):
        self.tempi, self.frames, self.events = [], [], []

    def load(self, patch, tempo):
        self.tempi.append(tempo)

    def process(self, frames, events, tempo):
        self.tempi.append(tempo)
        self.frames.append(frames)
        self.events.append(events)
        return array("f", bytes(4 * frames)), array("f", bytes(4 * frames))


def test_the_plugin_runs_at_the_studio_hosts_tempo_while_the_notes_keep_the_phrase_tempo():
    s = sr.Surge.__new__(sr.Surge)
    s.h = Mitschrift()
    job = {"bpm": 130, "beats": 4, "noten": [[1, 60, 1, 100]], "halte": 48}
    links, _ = s.phrase(b"", job, 2)
    s.stress_spitze(b"", job)
    assert sr.WIRT_TEMPO == 120 and set(s.h.tempi) == {120}
    assert len(links) == round(4 * 60 / 130 * 48000)
    assert s.h.events[0][0][0] == round(60 / 130 * 48000)


class Klaviatur(Mitschrift):
    """A plugin that is loud on a few keys only: the sample at the start is the key's level."""

    def process(self, frames, events, tempo):
        links, rechts = super().process(frames, events, tempo)
        keys = [e[2] for e in events if e[1] == "on"]
        links[0] = max({31: 0.9, 67: 0.8}.get(k, 0.001 * k) for k in keys)
        return links, rechts


def test_the_stress_test_holds_notes_and_a_chord_for_eight_seconds_and_goes_over_the_whole_keyboard():
    s = sr.Surge.__new__(sr.Surge)
    s.h = Klaviatur()
    job = {"halte": 48}
    assert s.stress_spitze(b"", job) == pytest.approx(0.9)
    held = lambda ev: (sorted(e[2] for e in ev if e[1] == "on"), round(max(e[0] for e in ev) / 48000, 2))
    probes = [held(ev) for ev in s.h.events]
    assert ([48], 16.0) in probes
    assert all(([k], 8.0) in probes for k in (36, 72))
    assert (sorted(sr.AKKORD), 8.0) in probes
    short = {keys[0] for keys, seconds in probes if len(keys) == 1 and seconds < 1.0}
    assert short == set(range(24, 97)), "every key"
    s.h.events.clear()
    assert s.stress_spitze(b"", job) == pytest.approx(0.9)
    again = [held(ev)[0] for ev in s.h.events]
    assert len(again) <= 4 and [31] in again and [67] in again, "a second measurement of the same patch plays the loudest probes only"


def test_the_wav_is_plain_32_bit_float_stereo(tmp_path):
    p = tmp_path / "a.wav"
    sr.schreibe_wav(p, array("f", [0.5, -0.25]), array("f", [1.0, 0.0]), 48000)
    b = p.read_bytes()
    assert b[:4] == b"RIFF" and b[8:16] == b"WAVEfmt "
    assert struct.unpack_from("<HHIIHH", b, 20) == (3, 2, 48000, 384000, 8, 32)
    assert b[36:40] == b"data" and struct.unpack_from("<I", b, 40)[0] == 16
    assert struct.unpack_from("<4f", b, 44) == (0.5, 1.0, -0.25, 0.0)


def test_the_volume_is_written_into_the_patch_and_read_back():
    neu = sr.mit_volume(INIT_PATCH, -7.5)
    assert sr.volume_von(neu) == -7.5
    assert sr.volume_von(INIT_PATCH) != -7.5
    ohne = lambda p: sr.ohne_volume(p)
    assert ohne(neu) == ohne(INIT_PATCH), "nothing but the volume changed"
    assert sr.volume_von(sr.mit_volume(INIT_PATCH, 40)) == 0.0 and sr.volume_von(sr.mit_volume(INIT_PATCH, -400)) == -48.0


def test_levelling_keeps_the_ceiling_for_the_loudest_render_it_has_seen(monkeypatch):
    spitzen = iter([-2.0, 0.0, 1.5] + [-2.0] * 9)   # peak of each render at volume 0: a patch with random elements
    monkeypatch.setattr(sr, "messung", lambda surge, p, job: (-24.0 + sr.volume_von(p), next(spitzen) + sr.volume_von(p)))
    patch, bericht = sr.pegle(None, sr.mit_volume(INIT_PATCH, 0.0), {})
    assert sr.volume_von(patch) == pytest.approx(-4.4 - 1.5, abs=0.05)
    assert bericht["spitze_db"] == pytest.approx(-4.4, abs=0.05)


def test_levelling_gives_up_after_one_measurement_when_the_ceiling_keeps_the_patch_too_quiet(monkeypatch):
    seen = []
    monkeypatch.setattr(sr, "messung", lambda surge, p, job: seen.append(1) or (-36.0 + sr.volume_von(p), 4.0 + sr.volume_von(p)))
    patch = sr.mit_volume(INIT_PATCH, 0.0)
    with pytest.raises(sr.Abgelehnt) as e:
        sr.pegle(None, patch, {"min_lufs": -30.0})
    assert e.value.grund == "too_quiet" and len(seen) == 1
    assert sr.pegle(None, patch, {"min_lufs": -50.0})[1]["lufs"] < -40     # without the floor it is levelled as far as it goes


@pytest.mark.parametrize("lufs, spitze, alt, neu", [
    (-30.0, -20.0, -12.0, -3.4),        # quiet and with room: up to the loudness target
    (-10.0, -2.0, -2.0, -13.4),         # loud: down to the target
    (-30.0, -5.0, -12.0, -11.4),        # quiet but peaky: only as far as the peak allows
    (-22.0, +6.0, -3.0, -13.4),         # the peak wins over the loudness
    (-40.0, -30.0, -2.0, 0.0),          # the volume knob ends at 0 dB
])
def test_the_new_volume_meets_loudness_without_passing_the_peak_ceiling(lufs, spitze, alt, neu):
    assert sr.neues_volume(alt, lufs, spitze, ziel_lufs=-21.4, spitze_dbfs=-4.4) == pytest.approx(neu)


FEHLT = None if CLAP.is_file() and WERK.is_dir() and shutil.which("ffmpeg") else f"Surge XT (CLAP), its factory patches or ffmpeg are not installed ({CLAP})"


def rufe(auftrag: dict, tmp_path: Path) -> dict:
    voll = {"clap": str(CLAP), "daten": str(DATEN / "share/surge-xt"), "home": str(tmp_path / "home"), **auftrag}
    r = subprocess.run([sys.executable, str(HIER.parent / "surge_render.py")], input=json.dumps(voll).encode(), capture_output=True, timeout=240)
    return json.loads(r.stdout)


def wav_werte(p: Path) -> array:
    a = array("f")
    a.frombytes(p.read_bytes()[44:])
    return a


@pytest.mark.skipif(FEHLT is not None, reason=str(FEHLT))
class TestWithSurge:
    def test_a_factory_patch_renders_one_loop_of_the_phrase_and_is_not_silent(self, tmp_path):
        r = rufe({"cmd": "render", "fxp": str(WERK / "Basses/Sub 1.fxp"), "out": str(tmp_path / "o.wav"), "loops": 2, **PHRASE}, tmp_path)
        assert r["ok"], r
        frames = round(8 * 60 / 130 * 48000)
        assert r["frames"] == frames
        x = wav_werte(tmp_path / "o.wav")
        assert len(x) == 2 * frames and max(x) > 0.01
        assert (tmp_path / "home/.local/share/surge-xt").is_symlink(), "Surge finds its data below the private home, not below the user's"

    def test_levelling_writes_a_volume_that_holds_the_loudness_or_the_peak_ceiling(self, tmp_path):
        quelle = WERK / "Basses/Sub 1.fxp"
        r = rufe({"cmd": "level", "fxp": str(quelle), "out": str(tmp_path / "l.fxp"), "name": "Levelled", "ziel_lufs": -21.4, "spitze_dbfs": -4.4, **PHRASE}, tmp_path)
        assert r["ok"], r
        daten = (tmp_path / "l.fxp").read_bytes()
        assert klang.fxp_name(daten) == "Levelled"
        assert sr.volume_von(klang.fxp_lesen(daten)) == pytest.approx(r["volume"], abs=1e-5)
        assert r["spitze_db"] <= -4.4 + 0.3
        assert r["lufs"] == pytest.approx(-21.4, abs=0.7) or r["spitze_db"] == pytest.approx(-4.4, abs=0.7) or r["volume"] == 0.0

    def test_measuring_reports_loudness_and_peak_and_writes_nothing(self, tmp_path):
        r = rufe({"cmd": "measure", "fxp": str(WERK / "Basses/Sub 1.fxp"), "out": str(tmp_path / "nie.fxp"), **PHRASE}, tmp_path)
        assert r["ok"], r
        assert r["lufs"] is not None and r["spitze_db"] < 6.0
        assert not (tmp_path / "nie.fxp").exists()

    def test_a_file_that_is_no_surge_patch_is_refused_with_a_reason(self, tmp_path):
        (tmp_path / "x.fxp").write_bytes(b"not a patch")
        r = rufe({"cmd": "render", "fxp": str(tmp_path / "x.fxp"), "out": str(tmp_path / "o.wav"), **PHRASE}, tmp_path)
        assert r["ok"] is False and r["grund"] == "zustand_ungueltig"
