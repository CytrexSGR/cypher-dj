import pytest
import base64
from pathlib import Path

import surge_sound as klang
from host_control import Steuerung
from carla_backend import PLUGIN_HAS_CUSTOM_UI

INIT = (Path(__file__).parent / "data" / "surge-init.carxs").read_text()


class FakeHost:
    def __init__(self):
        self.geladen, self.noten, self.laden_ok = [], [], True

    def save_plugin_state(self, pid, pfad):
        Path(pfad).write_text(INIT)
        return True

    def load_plugin_state(self, pid, pfad):
        self.geladen.append(Path(pfad).read_text())
        return self.laden_ok

    def send_midi_note(self, pid, kanal, note, vel):
        self.noten.append((kanal, note, vel))

    def get_last_error(self):
        return "fake"

    hints = PLUGIN_HAS_CUSTOM_UI
    ui_aufrufe = None

    def get_plugin_info(self, pid):
        return {"hints": self.hints}

    def show_custom_ui(self, pid, an):
        self.ui_aufrufe = (self.ui_aufrufe or []) + [an]


def fxp_mit_cutoff(tmp_path, wert):
    patch = klang.carxs_patch(INIT)
    xml = klang.setze(klang.xml_aus_patch(patch), {"a_filter1_cutoff": wert})
    p = tmp_path / f"k{wert}.fxp"
    p.write_bytes(klang.fxp_bauen(klang.patch_mit_xml(patch, xml), "Probe"))
    return p


def test_lade_gibt_carla_den_patch_und_schreibt_aktiv(tmp_path):
    h, aktiv = FakeHost(), tmp_path / "klang-bass.fxp"
    s = Steuerung(h, str(tmp_path), str(aktiv))
    p = fxp_mit_cutoff(tmp_path, "-30.0")
    assert s.bearbeite({"befehl": "lade", "pfad": str(p)}, 0.0) == {"ok": True, "name": "Probe"}
    assert 'a_filter1_cutoff type="2" value="-30.0"' in klang.xml_aus_patch(klang.carxs_patch(h.geladen[-1]))
    assert aktiv.read_bytes() == p.read_bytes()


def test_lade_fehler_laesst_aktiv_unberuehrt(tmp_path):
    h, aktiv = FakeHost(), tmp_path / "klang-bass.fxp"
    h.laden_ok = False
    aktiv.write_bytes(b"alt")
    s = Steuerung(h, str(tmp_path), str(aktiv))
    r = s.bearbeite({"befehl": "lade", "pfad": str(fxp_mit_cutoff(tmp_path, "-30.0"))}, 0.0)
    assert r["ok"] is False and "load_plugin_state" in r["fehler"]
    assert aktiv.read_bytes() == b"alt"
    assert s.bearbeite({"befehl": "lade", "pfad": str(tmp_path / "gibtsnicht.fxp")}, 0.0)["ok"] is False


def test_zustand_liefert_xml_und_patch(tmp_path):
    r = Steuerung(FakeHost(), str(tmp_path), None).bearbeite({"befehl": "zustand"}, 0.0)
    assert r["ok"] and r["xml"].startswith("<?xml")
    assert base64.b64decode(r["patch_b64"]) == klang.carxs_patch(INIT)


def test_note_an_und_zur_zeit_aus(tmp_path):
    h = FakeHost()
    s = Steuerung(h, str(tmp_path), None)
    assert s.bearbeite({"befehl": "note", "note": 36, "velocity": 100, "dauer": 0.5}, 10.0) == {"ok": True}
    s.takt(10.4)
    assert h.noten == [(0, 36, 100)]
    s.takt(10.5)
    assert h.noten == [(0, 36, 100), (0, 36, 0)]
    assert s.bearbeite({"befehl": "note", "note": 200}, 0.0)["ok"] is False


def test_unbekannter_befehl(tmp_path):
    r = Steuerung(FakeHost(), str(tmp_path), None).bearbeite({"befehl": "x"}, 0.0)
    assert r == {"ok": False, "fehler": "unbekannter Befehl 'x'"}


BEREICHE = {"a_filter1_cutoff": {"index": 25, "carla": "A Filter 1 Cutoff", "punkte": [-60.0, -27.5, 5.0, 37.5, 70.0]}}


class FahrHost(FakeHost):
    def __init__(self):
        super().__init__()
        self.parameter = []

    def set_parameter_value(self, pid, index, wert):
        self.parameter.append((index, round(wert, 6)))


def test_fahre_rampe_von_bis(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": -60.0, "bis": 70.0, "dauer": 2.0}, 100.0) == {"ok": True}
    s.takt(100.0)
    s.takt(101.0)
    s.takt(102.0)
    assert h.parameter == [(25, 0.0), (25, 0.5), (25, 1.0)]
    s.takt(103.0)
    assert len(h.parameter) == 3  # Rampe ist fertig und weg


def test_fahre_startwert_aus_zustand_und_dauer_null(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    # Init-Patch: a_filter1_cutoff = 3.0 → norm. (3 - -27.5) / 32.5 / 4 + 0.25
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 5.0, "dauer": 0}, 0.0) == {"ok": True}
    assert h.parameter == [(25, 0.5)]  # Dauer 0: sofort, ohne takt
    assert h.geladen == []  # kein load_plugin_state → kein Abriss


def test_fahre_unbekannt_und_ungueltig(tmp_path):
    s = Steuerung(FahrHost(), str(tmp_path), None, BEREICHE)
    r = s.bearbeite({"befehl": "fahre", "name": "a_filter1_type", "bis": 2, "dauer": 1}, 0.0)
    assert r["ok"] is False and "nicht fahrbar" in r["fehler"]
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 1, "dauer": -1}, 0.0)["ok"] is False


def test_fahre_am_ende_aktiv_klang_gesichert(tmp_path):
    h, aktiv = FahrHost(), tmp_path / "klang-bass.fxp"
    s = Steuerung(h, str(tmp_path), str(aktiv), BEREICHE)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": 0.0, "bis": 5.0, "dauer": 1.0}, 0.0)
    s.takt(0.5)
    assert not aktiv.exists()
    s.takt(1.0)
    assert not aktiv.exists()  # Surge übernimmt den Wert erst nach einigen Zyklen: nicht sofort sichern
    s.takt(1.31)
    assert klang.fxp_lesen(aktiv.read_bytes()) == klang.carxs_patch(INIT)  # FakeHost-Zustand = INIT


def test_fahre_mit_ab_wartet_und_liest_von_beim_start(tmp_path, capsys):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 5.0, "dauer": 2.0, "ab": 110.0}, 100.0) == {"ok": True}
    s.takt(105.0)
    assert h.parameter == []  # vor ab: nichts
    s.takt(110.0)  # Start: von = Ist-Wert aus dem Zustand (Init-Patch 3.0)
    s.takt(112.0)
    assert h.parameter[0] == (25, round(klang.normiert(BEREICHE["a_filter1_cutoff"]["punkte"], 3.0), 6))
    assert h.parameter[-1] == (25, 0.5)
    assert "fahre start a_filter1_cutoff soll 110.000 ist 110.000" in capsys.readouterr().err


def test_fahre_folge_zweite_startet_am_istwert_der_ersten(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": -60.0, "bis": 70.0, "dauer": 2.0, "ab": 100.0}, 99.0)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": -60.0, "dauer": 2.0, "ab": 104.0}, 99.0)
    for t in (100.0, 102.0, 103.0, 104.0, 106.0):
        s.takt(t)
    assert h.parameter == [(25, 0.0), (25, 1.0), (25, 1.0), (25, 0.0)]  # 103: keine Fahrt aktiv, nichts gesetzt


def test_fahre_frueheres_ab_verwirft_spaetere(tmp_path):
    s = Steuerung(FahrHost(), str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": 0.0, "bis": 5.0, "dauer": 1.0, "ab": 120.0}, 100.0)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": 0.0, "bis": 5.0, "dauer": 1.0, "ab": 110.0}, 100.0)
    assert [r["t0"] for r in s.rampen["a_filter1_cutoff"]] == [110.0]


def test_fahre_ab_ausserhalb_abgewiesen(tmp_path):
    s = Steuerung(FahrHost(), str(tmp_path), None, BEREICHE)
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 1, "dauer": 1, "ab": 98.0}, 100.0)["ok"] is False
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 1, "dauer": 1, "ab": 3800.0}, 100.0)["ok"] is False
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 1, "dauer": 1, "ab": "bald"}, 100.0)["ok"] is False
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 1, "dauer": 1, "ab": 99.5}, 100.0) == {"ok": True}


def test_lade_vergisst_istwert(tmp_path):
    # Plan-Review 29.09.: nach lade startet eine Fahrt ohne von am Wert des NEUEN Klangs, nicht am alten Ist-Wert
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": -60.0, "bis": -15.0, "dauer": 0}, 100.0)
    assert s.ist["a_filter1_cutoff"] == -15.0
    s.bearbeite({"befehl": "lade", "pfad": str(fxp_mit_cutoff(tmp_path, "-30.0"))}, 101.0)
    assert s.ist == {}


def test_takt_ueberlebt_kaputten_zustand(tmp_path, capsys):
    # istwert läuft in takt, außerhalb des try von bearbeite; instrument_host.py ruft takt ungeschützt (Plan-Review 29.09.)
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 5.0, "dauer": 1.0, "ab": 101.0}, 100.0)
    h.save_plugin_state = lambda pid, pfad: False
    s.takt(101.0)
    assert "a_filter1_cutoff" not in s.rampen and h.parameter == []
    assert "fahre verworfen a_filter1_cutoff" in capsys.readouterr().err


def test_halte_nur_die_eigene_spur(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": 0.0, "bis": 5.0, "dauer": 10.0, "ab": 100.0, "spur": "a"}, 99.0)
    assert s.bearbeite({"befehl": "halte", "spur": "b"}, 99.0) == {"ok": True, "gehalten": 0}
    assert s.bearbeite({"befehl": "halte", "spur": "a"}, 99.0) == {"ok": True, "gehalten": 1}
    s.takt(101.0)
    assert h.parameter == []
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": 0.0, "bis": 5.0, "dauer": 10.0, "ab": 100.0}, 99.0)
    assert s.bearbeite({"befehl": "halte"}, 99.0) == {"ok": True, "gehalten": 1}  # ohne spur: alle


def test_final_review_f7_istwert_wird_auf_den_bereich_geklemmt(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": -80.0, "dauer": 0}, 100.0)
    assert s.ist["a_filter1_cutoff"] == -60.0  # Bereich -60..70, nicht -80
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": -15.0, "dauer": 10}, 101.0)
    s.takt(101.0)
    s.takt(102.0)
    assert h.parameter[-1][1] > h.parameter[-2][1] >= 0.0 and h.parameter[-1][1] > 0.0  # Folgefahrt bewegt sich sofort
    # Negativ-Kontrolle: innerhalb des Bereichs bleibt der Wert, wie er ist; nach oben wird auch geklemmt
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 20.0, "dauer": 0}, 103.0)
    assert s.ist["a_filter1_cutoff"] == 20.0
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 99.0, "dauer": 0}, 104.0)
    assert s.ist["a_filter1_cutoff"] == 70.0


def test_final_review_f8_fahre_meldet_verworfene_wartende_fahrten(tmp_path):
    s = Steuerung(FahrHost(), str(tmp_path), None, BEREICHE)
    P = "a_filter1_cutoff"
    assert s.bearbeite({"befehl": "fahre", "name": P, "von": 0.0, "bis": 5.0, "dauer": 1.0, "ab": 110.0, "spur": "A"}, 100.0) == {"ok": True}
    assert s.bearbeite({"befehl": "fahre", "name": P, "von": 0.0, "bis": 5.0, "dauer": 1.0, "ab": 120.0, "spur": "A"}, 100.0) == {"ok": True}
    r = s.bearbeite({"befehl": "fahre", "name": P, "von": 0.0, "bis": 5.0, "dauer": 1.0, "ab": 105.0, "spur": "B"}, 100.0)
    assert r == {"ok": True, "ersetzt": 2}
    # Negativ-Kontrolle: eine spätere Fahrt verwirft nichts, Antwort unverändert
    assert s.bearbeite({"befehl": "fahre", "name": P, "von": 0.0, "bis": 5.0, "dauer": 1.0, "ab": 130.0}, 100.0) == {"ok": True}


def test_s7_fahre_form_s_wie_kern(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    assert s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": -60.0, "bis": 70.0, "dauer": 4.0, "form": "s"}, 100.0) == {"ok": True}
    for t in (100.0, 101.0, 102.0, 104.0):
        s.takt(t)
    # 3u^2 - 2u^3: u=0.25 -> 0.15625, u=0.5 -> 0.5; der Bereich -60..70 bildet linear auf 0..1 (BEREICHE)
    assert [round(v, 5) for _, v in h.parameter] == [0.0, 0.15625, 0.5, 1.0]


def test_s7_fahre_form_unbekannt_abgewiesen(tmp_path):
    s = Steuerung(FahrHost(), str(tmp_path), None, BEREICHE)
    r = s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 0.0, "dauer": 1.0, "form": "kurvig"}, 100.0)
    assert r["ok"] is False and "form" in r["fehler"]


def test_notensteuerung_spielt_noten_ohne_surge_zustand(tmp_path):
    from host_control import NotenSteuerung

    class OhneZustand(FakeHost):
        def save_plugin_state(self, pid, pfad):
            raise AssertionError("SFZ-Wirt liest keinen Surge-Zustand")

    h = OhneZustand()
    s = NotenSteuerung(h)
    assert s.bearbeite({"befehl": "note", "note": 60, "velocity": 30, "dauer": 0.5}, 10.0) == {"ok": True}
    s.takt(10.5)
    assert h.noten == [(0, 60, 30), (0, 60, 0)]
    assert s.bearbeite({"befehl": "note", "note": 60, "velocity": 0}, 0.0)["ok"] is False
    assert s.bearbeite({"befehl": "halte"}, 0.0) == {"ok": True, "gehalten": 0}
    for art in ("lade", "zustand", "fahre"):
        r = s.bearbeite({"befehl": art, "pfad": "/x.fxp", "name": "a_filter1_cutoff", "bis": 1}, 0.0)
        assert r["ok"] is False and "sfz" in r["fehler"], r


# --- RB-338 W1: VST3-Wirt (ParamSteuerung) ---
from host_control import ParamSteuerung  # noqa: E402


class FakeVst3Host:
    def __init__(self):
        self.noten = []
        self.namen = ["Volume", "Cutoff", "Resonance"]
        self.werte = [0.5, 0.3, 0.0]
        self.ranges = [{"def": w} for w in self.werte]

    def send_midi_note(self, plugin, kanal, note, vel):
        self.noten.append((note, vel))

    def get_parameter_count(self, plugin):
        return len(self.namen)

    def get_parameter_info(self, plugin, i):
        return {"name": self.namen[i]}

    def get_parameter_ranges(self, plugin, i):
        return self.ranges[i]

    def set_parameter_value(self, plugin, i, wert):
        self.werte[i] = wert

    def get_current_parameter_value(self, plugin, i):
        return self.werte[i]

    def save_plugin_state(self, plugin, pfad):
        with open(pfad, "w") as f:
            f.write("<CARLA-PRESET/>")
        return True


def test_param_steuerung_note_und_aus():
    h = FakeVst3Host()
    st = ParamSteuerung(h)
    assert st.bearbeite({"befehl": "note", "note": 36, "velocity": 110, "dauer": 0.5}, 10.0) == {"ok": True}
    st.takt(10.4)
    assert h.noten == [(36, 110)]
    st.takt(10.6)
    assert h.noten == [(36, 110), (36, 0)]


def test_param_steuerung_lehnt_surge_befehle_ab():
    st = ParamSteuerung(FakeVst3Host())
    for art in ("lade", "fahre", "zustand"):
        r = st.bearbeite({"befehl": art}, 0.0)
        assert r["ok"] is False and "vst3" in r["fehler"]


def test_param_setzt_normiert_per_name():
    h = FakeVst3Host()
    st = ParamSteuerung(h)
    assert st.bearbeite({"befehl": "param", "name": "Cutoff", "wert": 0.75}, 0.0) == {"ok": True}
    assert h.werte[1] == 0.75


def test_param_lehnt_unbekannt_und_ausserhalb_ab():
    st = ParamSteuerung(FakeVst3Host())
    r = st.bearbeite({"befehl": "param", "name": "Gibtsnicht", "wert": 0.5}, 0.0)
    assert r["ok"] is False and "Gibtsnicht" in r["fehler"]
    r = st.bearbeite({"befehl": "param", "name": "Cutoff", "wert": 1.5}, 0.0)
    assert r["ok"] is False and "0..1" in r["fehler"]


def test_params_listet_namen_und_werte():
    st = ParamSteuerung(FakeVst3Host())
    assert st.bearbeite({"befehl": "params"}, 0.0) == {"ok": True, "params": {"Volume": 0.5, "Cutoff": 0.3, "Resonance": 0.0}}


def test_param_steuerung_gleicht_vorgaben_beim_start_ab():
    h = FakeVst3Host()
    h.werte = [0.0, 0.0, 0.0]
    h.ranges = [{"def": 0.71}, {"def": 0.63}, {"def": 0.3}]
    h.get_parameter_ranges = lambda plugin, i: h.ranges[i]
    st = ParamSteuerung(h)
    assert st.bearbeite({"befehl": "params"}, 0.0)["params"] == {"Volume": 0.71, "Cutoff": 0.63, "Resonance": 0.3}


def test_param_steuerung_kaputte_parameterliste_wirft_im_konstruktor():
    """instrument_host.py fängt das und beendet mit Startfehler (rc 2, Status-Eintrag) statt mit Traceback."""
    h = FakeVst3Host()
    h.get_parameter_info = lambda plugin, i: (_ for _ in ()).throw(RuntimeError("kaputt"))
    with pytest.raises(RuntimeError):
        ParamSteuerung(h)


def test_halte_ist_wie_bei_sfz_und_beendet_keine_note():
    """server.ts cypherSpurenAbbrechen schickt bei Stop Cypher {halte, spur: klang-bass}: eine gehaltene Note darf nicht abbrechen."""
    h = FakeVst3Host()
    st = ParamSteuerung(h)
    st.bearbeite({"befehl": "note", "note": 36, "velocity": 100, "dauer": 5.0}, 0.0)
    h.noten.clear()
    assert st.bearbeite({"befehl": "halte", "spur": "klang-bass"}, 1.0) == {"ok": True, "gehalten": 0}
    assert h.noten == []
    st.takt(10.0)
    assert h.noten == [(36, 0)]  # das geplante Off der Note kommt weiter wie vorgesehen


def test_panik_ist_ein_eigener_befehl_und_schickt_note_off_fuer_alle():
    h = FakeVst3Host()
    st = ParamSteuerung(h)
    st.bearbeite({"befehl": "note", "note": 36, "velocity": 100, "dauer": 5.0}, 0.0)
    h.noten.clear()
    assert st.bearbeite({"befehl": "panik"}, 1.0) == {"ok": True, "gehalten": 128}
    assert h.noten == [(n, 0) for n in range(128)]
    st.takt(10.0)
    assert len(h.noten) == 128  # das wartende Off der Note 36 ist verworfen, kein zweites


# --- 1.9 U5 (O28 on Surge): `ist` reads the current display values, so a direction word can start from what the host really plays ---------------

def test_u5_ist_liest_zustand_und_gefahrenen_wert(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    # Init patch: a_filter1_cutoff = 3.0 (see test_fahre_startwert_aus_zustand_und_dauer_null)
    r = s.bearbeite({"befehl": "ist", "namen": ["a_filter1_cutoff"]}, 0.0)
    assert r == {"ok": True, "werte": {"a_filter1_cutoff": 3.0}}
    # after a drive the driven value wins over the (lagging) plugin state
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": 12.5, "dauer": 0}, 0.0)
    assert s.bearbeite({"befehl": "ist", "namen": ["a_filter1_cutoff"]}, 0.0)["werte"] == {"a_filter1_cutoff": 12.5}
    assert h.geladen == []  # reading loads nothing: no click


def test_u5_ist_liest_den_zustand_einmal_je_anfrage(tmp_path):
    # Defect: every name cost one full save_plugin_state + file read + XML scan (40 to 65 ms each on the real host),
    # so 50 names ran into the 3 s bound of the page server. The plugin state is read ONCE per request.
    class Zaehler(FahrHost):
        saves = 0

        def save_plugin_state(self, pid, pfad):
            Zaehler.saves += 1
            return super().save_plugin_state(pid, pfad)

    namen = ["a_osc1_octave", "a_osc1_pitch", "a_osc1_param0", "a_osc1_param1", "a_osc1_param2", "a_osc1_param3", "a_osc1_param4"]
    bereiche = {n: dict(BEREICHE["a_filter1_cutoff"]) for n in namen}
    h = Zaehler()
    s = Steuerung(h, str(tmp_path), None, bereiche)
    vorher = Zaehler.saves  # the constructor saved the template once
    r = s.bearbeite({"befehl": "ist", "namen": namen}, 0.0)
    assert r["ok"] is True and list(r["werte"]) == namen
    assert Zaehler.saves - vorher == 1


def test_u5_ist_lehnt_unbekannte_und_falsche_namen_ab(tmp_path):
    s = Steuerung(FahrHost(), str(tmp_path), None, BEREICHE)
    r = s.bearbeite({"befehl": "ist", "namen": ["a_filter1_type"]}, 0.0)
    assert r["ok"] is False and "nicht fahrbar" in r["fehler"]
    assert s.bearbeite({"befehl": "ist", "namen": "a_filter1_cutoff"}, 0.0)["ok"] is False
    assert s.bearbeite({"befehl": "ist", "namen": []}, 0.0)["ok"] is False
    assert s.bearbeite({"befehl": "ist"}, 0.0)["ok"] is False
    # negative control: a known name is answered right after the refusals
    assert s.bearbeite({"befehl": "ist", "namen": ["a_filter1_cutoff"]}, 0.0)["ok"] is True


# ---------------------------------------------------------------- plan 2026-11-11 task 9: `fenster` on the --lv2 path (Surge's own editor)

def test_fenster_zeigt_und_schliesst_den_editor_des_plugins(tmp_path, monkeypatch):
    monkeypatch.setenv("DISPLAY", ":9")
    h = FakeHost()
    s = Steuerung(h, str(tmp_path), None)
    assert s.bearbeite({"befehl": "fenster", "an": True}, 0.0) == {"ok": True, "fenster": True}
    assert s.bearbeite({"befehl": "fenster", "an": False}, 0.0) == {"ok": True, "fenster": False}
    assert h.ui_aufrufe == [True, False]


def test_fenster_ohne_display_oder_editor_nennt_den_grund(tmp_path, monkeypatch):
    h = FakeHost()
    s = Steuerung(h, str(tmp_path), None)
    monkeypatch.delenv("DISPLAY", raising=False)
    assert s.bearbeite({"befehl": "fenster", "an": True}, 0.0) == {"ok": True, "fenster": False, "grund": "keine_anzeige"}
    monkeypatch.setenv("DISPLAY", ":9")
    h.hints = 0
    assert s.bearbeite({"befehl": "fenster", "an": True}, 0.0) == {"ok": True, "fenster": False, "grund": "kein_fenster"}
    assert h.ui_aufrufe is None


def test_fenster_an_muss_bool_sein(tmp_path, monkeypatch):
    monkeypatch.setenv("DISPLAY", ":9")
    h = FakeHost()
    r = Steuerung(h, str(tmp_path), None).bearbeite({"befehl": "fenster", "an": "ja"}, 0.0)
    assert r["ok"] is False and h.ui_aufrufe is None


# measured 2026-11-11: with an unreachable DISPLAY Carla's show_custom_ui does nothing (assertion lines on stderr, no event, returns at once),
# so the host must not answer fenster:true there
@pytest.mark.echte_anzeige
def test_fenster_mit_unerreichbarer_anzeige_sagt_anzeige_unerreichbar_und_ruft_carla_nicht(tmp_path, monkeypatch):
    monkeypatch.setenv("DISPLAY", ":99")
    h = FakeHost()
    s = Steuerung(h, str(tmp_path), None)
    assert s.bearbeite({"befehl": "fenster", "an": True}, 0.0) == {"ok": True, "fenster": False, "grund": "anzeige_unerreichbar"}
    assert h.ui_aufrufe is None
    assert s.bearbeite({"befehl": "fenster", "an": False}, 0.0) == {"ok": True, "fenster": False}   # closing never asks the display


def test_anzeige_erreichbar_ist_schnell_und_falsch_fuer_eine_tote_anzeige(monkeypatch):
    import time, host_control as wirtsteuerung
    monkeypatch.undo()   # the autouse stub off: the real check
    monkeypatch.setenv("DISPLAY", ":99")
    t = time.monotonic()
    assert wirtsteuerung.anzeige_erreichbar() is False
    assert time.monotonic() - t < 0.1
    monkeypatch.delenv("DISPLAY")
    assert wirtsteuerung.anzeige_erreichbar() is False


# ---------------------------------------------------------------- strand 11 task 2.1: `setze` with a start time (a discrete Surge parameter on a beat)
from host_control import SETZE_VORLAUF, SICHERN_NACH  # noqa: E402


def geladener_wert(text, name):
    return dict(klang.werte(klang.xml_aus_patch(klang.carxs_patch(text)), f"^{name}$"))[name]


def test_setze_laedt_erst_bei_ab_und_bereitet_vorher_vor(tmp_path, capsys):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    assert s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 3}, "ab": 101.0, "spur": "s1"}, 100.0) == {"ok": True}
    s.takt(100.0)
    assert h.geladen == [] and not list(tmp_path.glob("setze-*.carxs"))  # nothing prepared before ab - lead
    s.takt(101.0 - SETZE_VORLAUF)
    vorbereitet = list(tmp_path.glob("setze-*.carxs"))
    assert len(vorbereitet) == 1 and 'value="3"' in geladener_wert(vorbereitet[0].read_text(), "a_ws_type")
    assert h.geladen == []  # prepared, not loaded
    s.takt(100.99)
    assert h.geladen == []
    s.takt(101.01)
    assert len(h.geladen) == 1 and 'value="3"' in geladener_wert(h.geladen[0], "a_ws_type")
    assert not list(tmp_path.glob("setze-*.carxs")) and s.setzen == []
    assert "setze start soll 101.000 ist 101.010" in capsys.readouterr().err
    s.takt(102.0)
    assert len(h.geladen) == 1  # once


def test_setze_spaeter_takt_bereitet_vor_und_laedt_in_einem(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 2, "a_filter1_cutoff": -12.5}, "ab": 101.0}, 100.0)
    s.takt(101.5)  # the loop missed the lead window: prepare and load in the same tick
    assert len(h.geladen) == 1
    assert 'value="2"' in geladener_wert(h.geladen[0], "a_ws_type")
    assert 'value="-12.5"' in geladener_wert(h.geladen[0], "a_filter1_cutoff")
    assert s.ist["a_filter1_cutoff"] == -12.5  # a continuous name set by setze is the new start value of a ramp


def test_setze_unbekannter_name_und_ungueltiges_abgewiesen(tmp_path):
    s = Steuerung(FahrHost(), str(tmp_path), None, BEREICHE)
    r = s.bearbeite({"befehl": "setze", "werte": {"a_gibtsnicht": 1}, "ab": 101.0}, 100.0)
    assert r["ok"] is False and "unbekannter Parameter" in r["fehler"] and "a_gibtsnicht" in r["fehler"]
    for falsch in ({"werte": {}}, {"werte": {"a_ws_type": "drei"}}, {"werte": {"a_ws_type": True}},
                   {"werte": {"a_ws_type": 1}, "ab": 98.0}, {"werte": {"a_ws_type": 1}, "ab": 3800.0},
                   {"werte": {"a_ws_type": 1}, "patch_b64": "AAAA"}, {"patch_b64": "kein base64"}, {}):
        r = s.bearbeite({"befehl": "setze", **falsch}, 100.0)
        assert r["ok"] is False, falsch
    assert s.setzen == []
    # negative control: a valid one is taken right after the refusals
    assert s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 1}, "ab": 99.5}, 100.0) == {"ok": True}


def test_setze_halte_verwirft_nur_die_eigene_spur(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 3}, "ab": 101.0, "spur": "a"}, 100.0)
    s.takt(101.0 - SETZE_VORLAUF)  # prepared
    assert s.bearbeite({"befehl": "halte", "spur": "b"}, 100.8) == {"ok": True, "gehalten": 0}
    assert s.bearbeite({"befehl": "halte", "spur": "a"}, 100.8) == {"ok": True, "gehalten": 1}
    s.takt(101.0)
    assert h.geladen == [] and not list(tmp_path.glob("setze-*.carxs"))
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 3}, "ab": 101.5, "spur": "c"}, 101.0)
    assert s.bearbeite({"befehl": "halte"}, 101.0) == {"ok": True, "gehalten": 1}  # without spur: all


def test_setze_laufende_fahrt_ueberlebt_das_neuladen(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    P = BEREICHE["a_filter1_cutoff"]
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "von": -60.0, "bis": 70.0, "dauer": 4.0}, 100.0)
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 3}, "ab": 102.0}, 100.0)
    s.takt(100.0)
    s.takt(102.0 - SETZE_VORLAUF)
    h.parameter.clear()
    s.takt(102.0)
    assert len(h.geladen) == 1
    # after the reload (state from the lead time, cutoff 3.0 in the file) the ramp's value is set again: 50 % of -60..70 = 5.0
    assert h.parameter and h.parameter[-1] == (25, round(klang.normiert(P["punkte"], 5.0), 6))
    assert s.ist["a_filter1_cutoff"] == 5.0


def test_setze_gestoppte_fahrt_wird_nach_dem_neuladen_wieder_gesetzt(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "fahre", "name": "a_filter1_cutoff", "bis": -40.0, "dauer": 0}, 100.0)
    h.parameter.clear()
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 1}, "ab": 101.0}, 100.0)
    s.takt(101.0)
    assert h.parameter == [(25, round(klang.normiert(BEREICHE["a_filter1_cutoff"]["punkte"], -40.0), 6))]


def test_setze_zwei_kurz_hintereinander_bauen_aufeinander_auf(tmp_path):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 3}, "ab": 101.0}, 100.0)
    s.bearbeite({"befehl": "setze", "werte": {"a_filter1_type": 2}, "ab": 101.1}, 100.0)
    for t in (100.75, 100.85, 101.0, 101.1):
        s.takt(t)
    assert len(h.geladen) == 2
    # the second was prepared before the first was loaded: it must still carry the first change (the fake host state never changes)
    assert 'value="3"' in geladener_wert(h.geladen[1], "a_ws_type")
    assert 'value="2"' in geladener_wert(h.geladen[1], "a_filter1_type")


def test_setze_mit_patch_b64_laedt_den_patch(tmp_path):
    h = FahrHost()
    aktiv = tmp_path / "klang-bass.fxp"
    s = Steuerung(h, str(tmp_path), str(aktiv), BEREICHE)
    patch = klang.carxs_patch(INIT)
    neu = klang.patch_mit_xml(patch, klang.setze(klang.xml_aus_patch(patch), {"a_ws_type": "4"}))
    b64 = base64.b64encode(neu).decode()
    assert s.bearbeite({"befehl": "setze", "patch_b64": b64, "ab": 101.0, "spur": "szene-x"}, 100.0) == {"ok": True}
    s.takt(101.0)
    assert klang.carxs_patch(h.geladen[0]) == neu
    s.takt(101.0 + SICHERN_NACH)  # the active sound is saved afterwards, as after a ramp
    assert aktiv.exists()


def test_setze_fehler_im_takt_verwirft_und_der_wirt_lebt(tmp_path, capsys):
    h = FahrHost()
    s = Steuerung(h, str(tmp_path), None, BEREICHE)
    s.bearbeite({"befehl": "setze", "werte": {"a_ws_type": 3}, "ab": 101.0}, 100.0)
    h.laden_ok = False
    s.takt(101.0)  # must not raise: instrument_host.py calls takt unprotected
    assert s.setzen == [] and "setze verworfen" in capsys.readouterr().err


class MakroHost(FahrHost):
    def __init__(self):
        super().__init__()
        self.werte = {760: 0.25}

    def set_parameter_value(self, pid, index, wert):
        super().set_parameter_value(pid, index, wert)
        self.werte[index] = wert

    def get_current_parameter_value(self, pid, index):
        return self.werte[index]


MAKRO_BEREICHE = {f"makro_{i}": {"index": 759 + i, "carla": f"M{i}: -", "punkte": [0.0, 0.25, 0.5, 0.75, 1.0]} for i in range(1, 9)}


def test_makro_ist_and_fahre_without_von_read_the_host_value(tmp_path):
    h = MakroHost()
    s = Steuerung(h, str(tmp_path), None, MAKRO_BEREICHE)
    assert s.bearbeite({"befehl": "ist", "namen": ["makro_1"]}, 100.0) == {"ok": True, "werte": {"makro_1": 0.25}}
    assert s.bearbeite({"befehl": "fahre", "name": "makro_1", "bis": 1.0, "dauer": 4.0}, 100.0) == {"ok": True}
    s.takt(100.0)
    s.takt(102.0)
    assert h.parameter[-1] == (760, 0.625)   # from the host's 0.25 to 1.0, halfway
