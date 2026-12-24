"""Review findings 8, 9, 10, 12 of the stream filter branch (decision D6). A MIDI CC at the Surge host moves cutoff/resonance
without going through the host's own writers (fahre, setze). Unit part, no Carla engine: CCHost keeps the parameter values a
CC would change and writes them into the state it saves, as the real plugin does."""
import base64
import json
import re
from pathlib import Path

import pytest

import surge_sound as klang
from test_host_control import FakeHost, INIT, fxp_mit_cutoff
from host_control import CC_ZEILEN, SETZE_VORLAUF, SICHERN_NACH, Steuerung, cc_in_status, entnormiert

BEREICHE = json.loads((Path(__file__).resolve().parent.parent / "surge_bereiche.json").read_text())["parameter"]
CUTOFF, RESO = "a_filter1_cutoff", "a_filter1_resonance"
IDX = {n: BEREICHE[n]["index"] for n in (CUTOFF, RESO)}
GUT = {str(z["cc"]): z["param"] for z in CC_ZEILEN}  # every row of surge_cc.json, key form {"<cc>": param}


class CCHost(FakeHost):
    def __init__(self):
        super().__init__()
        self.karte, self.werte, self.schreib = {}, {}, []
        for n in (CUTOFF, RESO):
            self.werte[IDX[n]] = klang.normiert(BEREICHE[n]["punkte"], 3.0 if n == CUTOFF else 0.0)

    def set_parameter_mapped_control_index(self, pid, index, cc):
        self.karte[index] = cc

    def set_parameter_mapped_range(self, pid, index, lo, hi):
        pass

    def set_parameter_value(self, pid, index, wert):
        self.werte[index] = wert
        self.schreib.append((index, wert))

    def get_current_parameter_value(self, pid, index):
        return self.werte[index]

    def cc(self, name, anzeige):
        """What the audio thread does when a CC arrives: the parameter moves, no host code runs."""
        self.werte[IDX[name]] = klang.normiert(BEREICHE[name]["punkte"], anzeige)

    def anzeige(self, name):
        return entnormiert(BEREICHE[name]["punkte"], self.werte[IDX[name]])

    def save_plugin_state(self, pid, pfad):
        patch = klang.carxs_patch(INIT)
        xml = klang.setze(klang.xml_aus_patch(patch), {n: repr(self.anzeige(n)) for n in (CUTOFF, RESO)})
        Path(pfad).write_text(klang.carxs_mit_patch(INIT, klang.patch_mit_xml(patch, xml)))
        return True


def steuerung(tmp_path, host=None, aktiv=None):
    h = host or CCHost()
    return h, Steuerung(h, str(tmp_path), str(aktiv) if aktiv else None, BEREICHE)


def cutoff_in(fxp_pfad, name=CUTOFF):
    xml = klang.xml_aus_patch(klang.fxp_lesen(Path(fxp_pfad).read_bytes()))
    return float(re.search(r'value="([^"]*)"', dict(klang.werte(xml, f"^{name}$"))[name]).group(1))


def neuer_status():
    return {"fehler": []}


# ---- finding 10: the host reports a working mapping in its status file ----

def test_a_working_mapping_is_reported_with_both_ccs(tmp_path):
    _, s = steuerung(tmp_path)
    st = neuer_status()
    assert cc_in_status(st, s) is True
    assert st["cc_zuordnung"] == GUT and st["fehler"] == []
    assert cc_in_status(st, s) is False  # nothing changed: no rewrite of the status file


def test_a_host_without_the_mapping_calls_reports_no_key_and_a_fehler_entry(tmp_path):
    s = Steuerung(FakeHost(), str(tmp_path), None, BEREICHE)  # AttributeError inside cc_zuordnen
    st = neuer_status()
    assert cc_in_status(st, s) is True
    assert "cc_zuordnung" not in st
    assert len(st["fehler"]) == len(CC_ZEILEN) and all(f.startswith("cc_zuordnung:") for f in st["fehler"])
    assert CUTOFF in st["fehler"][0] and "74" in st["fehler"][0]


def test_a_partial_failure_reports_no_key(tmp_path):
    class Halb(CCHost):
        def set_parameter_mapped_range(self, pid, index, lo, hi):
            if index == IDX[RESO]:
                raise RuntimeError("range refused")

    _, s = steuerung(tmp_path, Halb())
    st = neuer_status()
    cc_in_status(st, s)
    assert "cc_zuordnung" not in st  # the key means both anchors (74 and 71) work
    assert len(st["fehler"]) == 1 and RESO in st["fehler"][0] and "range refused" in st["fehler"][0]


def test_without_the_parameter_table_there_is_no_key_and_a_fehler_entry(tmp_path):
    s = Steuerung(CCHost(), str(tmp_path), None, {})
    st = neuer_status()
    cc_in_status(st, s)
    assert "cc_zuordnung" not in st and len(st["fehler"]) == len(CC_ZEILEN)


def test_the_report_follows_a_later_state_load_and_keeps_foreign_fehler_entries(tmp_path):
    h, s = steuerung(tmp_path)
    st = {"fehler": ["bereiche: something else"]}
    cc_in_status(st, s)
    assert st["cc_zuordnung"] == GUT

    def kaputt(pid, index, cc):
        raise RuntimeError("no")
    h.set_parameter_mapped_control_index = kaputt
    assert s.bearbeite({"befehl": "lade", "pfad": str(fxp_mit_cutoff(tmp_path, "-30.0"))}, 0.0)["ok"]
    assert cc_in_status(st, s) is True
    assert "cc_zuordnung" not in st
    assert st["fehler"][0] == "bereiche: something else" and len(st["fehler"]) == 1 + len(CC_ZEILEN)
    del h.set_parameter_mapped_control_index  # back to the working class method
    s.bearbeite({"befehl": "lade", "pfad": str(fxp_mit_cutoff(tmp_path, "-20.0"))}, 0.0)
    cc_in_status(st, s)
    assert st["cc_zuordnung"] == GUT and st["fehler"] == ["bereiche: something else"]


def test_a_host_that_is_no_surge_steuerung_is_left_alone():
    st = neuer_status()
    assert cc_in_status(st, object()) is False and st == {"fehler": []}


# ---- finding 8: the cached ist value is not trusted for CC-mapped parameters ----

def test_ist_reads_the_value_a_cc_set_not_the_cache_of_the_last_fahre(tmp_path):
    h, s = steuerung(tmp_path)
    assert s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": -20.0, "dauer": 0}, 100.0) == {"ok": True}
    assert s.bearbeite({"befehl": "ist", "namen": [CUTOFF]}, 100.0)["werte"][CUTOFF] == pytest.approx(-20.0)
    h.cc(CUTOFF, 40.0)
    assert s.bearbeite({"befehl": "ist", "namen": [CUTOFF, RESO]}, 100.0)["werte"][CUTOFF] == pytest.approx(40.0, abs=1e-3)


def test_a_fahre_without_von_starts_at_the_value_a_cc_set(tmp_path):
    h, s = steuerung(tmp_path)
    s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": -20.0, "dauer": 0}, 100.0)
    h.cc(CUTOFF, 40.0)
    h.schreib.clear()
    assert s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": 60.0, "dauer": 4.0}, 101.0) == {"ok": True}
    s.takt(101.0)
    assert h.anzeige(CUTOFF) == pytest.approx(40.0, abs=1e-3)  # no jump to the cached -20 at the start of the ramp
    s.takt(103.0)
    assert h.anzeige(CUTOFF) == pytest.approx(50.0, abs=1e-3)


def test_a_timed_setze_does_not_put_the_cached_value_over_a_cc(tmp_path):
    h, s = steuerung(tmp_path)
    s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": -20.0, "dauer": 0}, 100.0)
    h.cc(CUTOFF, 40.0)
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 3}, "ab": 101.0}, 100.0)
    s.takt(101.0 - SETZE_VORLAUF)
    h.schreib.clear()
    s.takt(101.0)
    assert len(h.geladen) == 1
    assert h.anzeige(CUTOFF) == pytest.approx(40.0, abs=1e-3)  # the sounding value survives the reload, not -20


def test_a_timed_setze_that_names_the_parameter_sets_it(tmp_path):
    h, s = steuerung(tmp_path)
    h.cc(CUTOFF, 40.0)
    s.bearbeite({"befehl": "setze", "werte": {CUTOFF: 12.0}, "ab": 101.0}, 100.0)
    s.takt(101.0 - SETZE_VORLAUF)
    s.takt(101.0)
    assert h.anzeige(CUTOFF) == pytest.approx(12.0, abs=1e-3)


def test_a_whole_patch_setze_brings_its_own_filter_values(tmp_path):
    h, s = steuerung(tmp_path)
    h.cc(CUTOFF, 40.0)
    patch = klang.carxs_patch(INIT)
    s.bearbeite({"befehl": "setze", "patch_b64": base64.b64encode(patch).decode(), "ab": 101.0}, 100.0)
    s.takt(101.0 - SETZE_VORLAUF)
    h.schreib.clear()
    s.takt(101.0)
    assert h.schreib == []  # nothing is re-applied over the loaded patch


def test_an_unmapped_host_keeps_the_cache_behaviour(tmp_path):
    class Ohne(CCHost):
        def set_parameter_mapped_control_index(self, pid, index, cc):
            raise RuntimeError("no mapping here")

    h, s = steuerung(tmp_path, Ohne())
    s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": -20.0, "dauer": 0}, 100.0)
    h.cc(CUTOFF, 40.0)  # without a mapping nothing but the host's own writers moves the parameter
    assert s.bearbeite({"befehl": "ist", "namen": [CUTOFF]}, 100.0)["werte"][CUTOFF] == -20.0


# ---- finding 9: precedence of a running fahre ramp over the CC ----

def test_a_running_ramp_overrides_a_cc_until_it_ends_then_the_cc_stands(tmp_path):
    h, s = steuerung(tmp_path)
    s.bearbeite({"befehl": "fahre", "name": CUTOFF, "von": -60.0, "bis": 70.0, "dauer": 4.0}, 100.0)
    s.takt(100.0)
    for t, erwartet in ((101.0, -27.5), (102.0, 5.0), (103.0, 37.5)):
        h.cc(CUTOFF, -50.0)  # a CC arrives between two ticks
        s.takt(t)
        assert h.anzeige(CUTOFF) == pytest.approx(erwartet, abs=1e-3), t  # the ramp rewrote its value in the tick
    s.takt(104.0)
    assert h.anzeige(CUTOFF) == pytest.approx(70.0, abs=1e-3)
    h.cc(CUTOFF, -50.0)
    h.schreib.clear()
    s.takt(104.1)
    assert h.schreib == [] and h.anzeige(CUTOFF) == pytest.approx(-50.0, abs=1e-3)  # the ramp is over: the CC stands


# ---- finding 12: the Aktiv-Klang backup holds the last non-CC value ----

def test_a_backup_that_cannot_be_written_does_not_end_the_host_and_the_next_one_is_written(tmp_path):
    ordner = tmp_path / "noch-nicht-da"  # stands for a full or unwritable disk: open() raises OSError
    h, s = steuerung(tmp_path, aktiv=ordner / "klang-bass.fxp")
    s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": 12.0, "dauer": 0}, 100.0)
    s.takt(100.0 + SICHERN_NACH)  # instrument_host.py calls takt unprotected: it must not raise
    ordner.mkdir()
    s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": 9.0, "dauer": 0}, 101.0)
    s.takt(101.0 + SICHERN_NACH)
    assert cutoff_in(ordner / "klang-bass.fxp") == pytest.approx(9.0, abs=1e-3)


def test_the_aktiv_klang_keeps_the_last_fahre_value_not_a_momentary_cc_value(tmp_path):
    h, s = steuerung(tmp_path, aktiv=tmp_path / "klang-bass.fxp")
    s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": 12.0, "dauer": 0}, 100.0)
    h.cc(CUTOFF, -55.0)
    h.cc(RESO, 1.0)
    s.takt(100.0 + SICHERN_NACH)
    assert cutoff_in(tmp_path / "klang-bass.fxp") == pytest.approx(12.0, abs=1e-3)
    assert cutoff_in(tmp_path / "klang-bass.fxp", RESO) == pytest.approx(0.0, abs=1e-3)  # the start value, never a CC


def test_the_aktiv_klang_keeps_the_loaded_value_and_a_timed_setze_value(tmp_path):
    aktiv = tmp_path / "klang-bass.fxp"
    h, s = steuerung(tmp_path, aktiv=aktiv)
    assert s.bearbeite({"befehl": "lade", "pfad": str(fxp_mit_cutoff(tmp_path, "-30.0"))}, 0.0)["ok"]
    h.cc(CUTOFF, 50.0)
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 3}, "ab": 101.0}, 100.0)
    s.takt(101.0 - SETZE_VORLAUF)
    s.takt(101.0)
    s.takt(101.0 + SICHERN_NACH)
    assert cutoff_in(aktiv) == pytest.approx(-30.0, abs=1e-3)  # the loaded sound's value, not the CC's 50
    s.bearbeite({"befehl": "setze", "werte": {CUTOFF: 8.0, "a_ws_type": 2}, "ab": 102.0}, 101.5)
    s.takt(102.0 - SETZE_VORLAUF)
    h.cc(CUTOFF, 60.0)
    s.takt(102.0)
    h.cc(CUTOFF, 61.0)
    s.takt(102.0 + SICHERN_NACH)
    assert cutoff_in(aktiv) == pytest.approx(8.0, abs=1e-3)  # a setze that names the parameter is a non-CC writer


def test_without_a_working_mapping_the_aktiv_klang_is_the_live_state_as_before(tmp_path):
    class Ohne(CCHost):
        def set_parameter_mapped_control_index(self, pid, index, cc):
            raise RuntimeError("no mapping here")

    aktiv = tmp_path / "klang-bass.fxp"
    h, s = steuerung(tmp_path, Ohne(), aktiv)
    s.bearbeite({"befehl": "fahre", "name": CUTOFF, "bis": 12.0, "dauer": 0}, 100.0)
    h.cc(CUTOFF, -55.0)  # the human moved it in the plugin window: the state is the truth without a mapping
    s.takt(100.0 + SICHERN_NACH)
    assert cutoff_in(aktiv) == pytest.approx(-55.0, abs=1e-3)
