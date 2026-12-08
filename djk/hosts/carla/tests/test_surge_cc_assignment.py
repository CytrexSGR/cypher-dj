"""Strand C of the stream filter spec: the Surge host maps MIDI CC 74 -> a_filter1_cutoff and CC 71 -> a_filter1_resonance.
Unit part (no Carla engine): the mapping calls, at start and after every state load."""
import json
from pathlib import Path

import pytest

from test_host_control import FakeHost, fxp_mit_cutoff
from host_control import CC_ZEILEN, Steuerung

BEREICHE = json.loads((Path(__file__).resolve().parent.parent / "surge_bereiche.json").read_text())["parameter"]


class MapHost(FakeHost):
    def __init__(self):
        super().__init__()
        self.karte, self.bereich, self.werte = {}, {}, {}

    def set_parameter_mapped_control_index(self, pid, index, cc):
        self.karte[index] = cc

    def set_parameter_mapped_range(self, pid, index, lo, hi):
        self.bereich[index] = (lo, hi)

    def set_parameter_value(self, pid, index, wert):
        self.werte[index] = wert


def erwartet():
    return ({BEREICHE[r["param"]]["index"]: r["cc"] for r in CC_ZEILEN}, {BEREICHE[r["param"]]["index"]: (0.0, 1.0) for r in CC_ZEILEN})


def test_table_is_linear_so_the_normalized_range_0_1_is_the_full_musical_range():
    """The mapped range is in Carla parameter units (0..1 over the whole range); equal CC steps are equal musical steps only if
    the measured points are equally spaced."""
    for name in ("a_filter1_cutoff", "a_filter1_resonance"):
        p = BEREICHE[name]["punkte"]
        schritt = (p[-1] - p[0]) / 4
        assert [x for x in p] == pytest.approx([p[0] + k * schritt for k in range(5)], abs=1e-3)
    assert (BEREICHE["a_filter1_cutoff"]["punkte"][0], BEREICHE["a_filter1_cutoff"]["punkte"][-1]) == (-60.0, 70.0)
    assert (BEREICHE["a_filter1_resonance"]["punkte"][0], BEREICHE["a_filter1_resonance"]["punkte"][-1]) == (0.0, 1.0)


def test_mapping_is_set_at_construction(tmp_path):
    h = MapHost()
    Steuerung(h, str(tmp_path), None, BEREICHE)
    assert (h.karte, h.bereich) == erwartet()


def test_mapping_is_set_again_after_lade_and_after_a_timed_setze(tmp_path):
    h = MapHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    h.karte.clear(), h.bereich.clear()
    assert s.bearbeite({"befehl": "lade", "pfad": str(fxp_mit_cutoff(tmp_path, "-30.0"))}, 0.0)["ok"]
    assert (h.karte, h.bereich) == erwartet()
    h.karte.clear(), h.bereich.clear()
    assert s.bearbeite({"befehl": "setze", "werte": {"a_filter1_cutoff": 12.0}, "ab": 1.0}, 0.0)["ok"]
    s.takt(1.0)
    assert h.geladen and (h.karte, h.bereich) == erwartet()


def test_a_host_without_the_mapping_calls_still_loads(tmp_path):
    h = FakeHost()  # no set_parameter_mapped_*: AttributeError inside cc_zuordnen must not fail the host
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    assert s.bearbeite({"befehl": "lade", "pfad": str(fxp_mit_cutoff(tmp_path, "-30.0"))}, 0.0)["ok"]


def test_no_mapping_without_the_parameter_in_the_table(tmp_path):
    h = MapHost()
    Steuerung(h, str(tmp_path), None, {})
    assert h.karte == {}
