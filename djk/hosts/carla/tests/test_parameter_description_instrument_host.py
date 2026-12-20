"""ADR 049: the host commands `beschreibung` and `texte` and the position mapping of an LV2 enumeration and a logarithmic parameter in EffektSteuerung.
wirtsteuerung imports carla_backend, so this file skips as a module where Carla 2.5 is not installed (the CI runner); the description itself is tested
in test_parameter_description.py, which runs everywhere.
"""
import pytest

from test_parameter_description import FakeCarla, laden
from host_control import EffektSteuerung


def steuerung(name, fmt="lv2"):
    fix = laden(name)
    host = FakeCarla(fix)
    st = EffektSteuerung(host, fmt, fix["plugin"]["pfad"], "", lambda: 0, None, None)
    assert st.bearbeite({"befehl": "lade"}, 0.0)["ok"]
    return host, st


def test_wirt_beschreibung_und_texte():
    host, st = steuerung("ace-delay")
    r = st.bearbeite({"befehl": "beschreibung"}, 0.0)
    assert r["ok"] and r["parameter"] == laden("ace-delay")["zeilen"]
    t = st.bearbeite({"befehl": "texte", "indizes": [2, 3]}, 0.0)
    assert t == {"ok": True, "texte": {"2": "160", "3": "4"}}
    assert st.bearbeite({"befehl": "texte", "indizes": ["x"]}, 0.0)["ok"] is False


def test_wirt_ohne_flag_bleibt_alles_wie_vorher():
    """A stored position (lane, modulator, learned knob, agent call) has no `abbildung` flag: LV2 maps linearly over min..max exactly as before this description."""
    host, st = steuerung("ace-delay")
    sym = {q["info"]["symbol"]: i for i, q in enumerate(host.p)}
    lo_hi = {k: (host.p[i]["ranges"]["min"], host.p[i]["ranges"]["max"]) for k, i in sym.items()}
    st.bearbeite({"befehl": "params_setzen", "werte": {str(sym["div"]): 0.5, str(sym["time"]): 0.5, str(sym["drywet"]): 0.5}}, 0.0)
    for k in ("div", "time", "drywet"):
        lo, hi = lo_hi[k]
        assert host.werte[sym[k]] == pytest.approx(lo + 0.5 * (hi - lo)), k   # Time 0.5 is 4000.5 ms, Divisor 0.5 is 24.5: not 89 ms, not a scale point
    w = st.bearbeite({"befehl": "params"}, 0.0)["werte"]
    assert w[str(sym["time"])] == pytest.approx(0.5) and w[str(sym["div"])] == pytest.approx(0.5)
    assert not st.abbildung_da   # nothing was described for it


def test_wirt_lv2_liste_und_log_mit_flag_werden_abgebildet():
    host, st = steuerung("ace-delay")
    sym = {q["info"]["symbol"]: i for i, q in enumerate(host.p)}
    st.bearbeite({"befehl": "params_setzen", "abbildung": 1, "werte": {str(sym["div"]): 3 / 9, str(sym["time"]): 0.5}}, 0.0)
    assert host.werte[sym["div"]] == 6                                   # stage 3 of 10 in value order
    assert host.werte[sym["time"]] == pytest.approx(89.44, abs=0.01)
    w = st.bearbeite({"befehl": "params", "abbildung": 1}, 0.0)["werte"]
    assert w[str(sym["div"])] == pytest.approx(3 / 9) and w[str(sym["time"])] == pytest.approx(0.5)
    st.bearbeite({"befehl": "params_setzen", "abbildung": 1, "werte": {str(sym["drywet"]): 0.5}}, 0.0)
    assert host.werte[sym["drywet"]] == pytest.approx(50.0)               # a plain parameter stays linear over min..max
    # the same stored value read without the flag is the older position of the same sound
    lo, hi = host.p[sym["time"]]["ranges"]["min"], host.p[sym["time"]]["ranges"]["max"]
    assert st.bearbeite({"befehl": "params"}, 0.0)["werte"][str(sym["time"])] == pytest.approx((89.44 - lo) / (hi - lo), abs=1e-4)


def test_wirt_vst3_ohne_flag_unveraendert_normiert_mit_flag_nach_beschreibung():
    host, st = steuerung("vst3-synthetisch", fmt="vst3")
    st.bearbeite({"befehl": "params_setzen", "werte": {"3": 0.4, "1": 0.4}}, 0.0)
    assert host.werte[3] == 0.4 and host.werte[1] == 0.4   # the position goes to Carla unchanged, as before
    st.bearbeite({"befehl": "params_setzen", "abbildung": 1, "werte": {"3": 2 / 3}}, 0.0)
    assert host.werte[3] == 2                              # "Filter Type" has 4 stages 0..3: stage 2 of 4 is the integer 2, not the fraction 0.667
    st.bearbeite({"befehl": "params_setzen", "abbildung": 1, "werte": {"1": 0.4}}, 0.0)
    assert host.werte[1] == 0.4                            # a continuous VST3 parameter keeps the position (Carla's normalised value)
    assert st.bearbeite({"befehl": "beschreibung"}, 0.0)["parameter"] == laden("vst3-synthetisch")["zeilen"]
