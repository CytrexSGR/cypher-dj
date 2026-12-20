"""ADR 049: the description of plugin parameters (parameter_description.py) on recorded-shape fixtures, without Carla's Python module, so these run on the CI
runner too. No engine: a fake Carla host answers from tests/data/plugins_beschreibung/*.json.

The fixtures carry the expected rows (`zeilen`); the page-side test (djk/ui/tests/plugin_description.test.mjs) reads the same files, so both sides run on one input.
`PLUGIN_FIXTURE_SCHREIBEN=1 python3 -m pytest ...` rewrites the `zeilen` of every fixture on purpose.
"""
import json
import os
from pathlib import Path

import pytest

import parameter_description as pb

DATEN = Path(__file__).resolve().parent / "data" / "plugins_beschreibung"
NAMEN = sorted(p.stem for p in DATEN.glob("*.json"))


class FakeCarla:
    """A Carla host that answers the parameter calls from a fixture; one plugin, slot 0."""

    def __init__(self, fix):
        self.p = fix["parameter"]
        self.werte = {i: q["ranges"]["def"] for i, q in enumerate(self.p)}
        self.uniqueId, self.hints, self.name = 1, 0, fix["plugin"]["name"]

    def add_plugin(self, *a):
        return True

    def get_plugin_info(self, pid):
        return {"name": self.name, "maker": "m", "label": "uid", "uniqueId": 1, "hints": 0}

    def get_audio_port_count_info(self, pid):
        return {"ins": 2, "outs": 2}

    def get_parameter_count(self, pid):
        return len(self.p)

    def get_parameter_info(self, pid, i):
        return self.p[i]["info"]

    def get_parameter_data(self, pid, i):
        return self.p[i]["data"]

    def get_parameter_ranges(self, pid, i):
        return self.p[i]["ranges"]

    def get_parameter_scalepoint_info(self, pid, i, n):
        return self.p[i]["scalepoints"][n]

    def get_parameter_text(self, pid, i):
        return self.p[i]["text"]

    def set_parameter_value(self, pid, i, v):
        self.werte[i] = v

    def get_current_parameter_value(self, pid, i):
        return self.werte[i]

    def set_active(self, pid, an):
        pass


def laden(name):
    return json.loads((DATEN / f"{name}.json").read_text())


def zeilen(fix):
    return pb.beschreibung(FakeCarla(fix))


@pytest.mark.parametrize("name", NAMEN)
def test_zeilen_stimmen_mit_der_aufzeichnung(name):
    fix = laden(name)
    ist = zeilen(fix)
    if os.environ.get("PLUGIN_FIXTURE_SCHREIBEN"):
        fix["zeilen"] = ist
        (DATEN / f"{name}.json").write_text(json.dumps(fix, indent=1, ensure_ascii=False) + "\n")
    assert ist == laden(name)["zeilen"]


def test_ace_delay_art_je_parameter():
    z = {r["symbol"]: r for r in zeilen(laden("ace-delay"))}
    assert z["inv"]["art"] == "schalter" and z["sync"]["art"] == "schalter" and z["dot"]["art"] == "schalter"
    assert z["div"]["art"] == "liste" and len(z["div"]["stufen"]) == 10
    assert z["div"]["punkte"] == [1, 2, 4, 6, 8, 12, 16, 24, 32, 48]          # ascending by value, not the order of the ttl
    assert z["div"]["stufen"][0].startswith("a - Whole") and z["div"]["stufen"][3].startswith("g - ")
    assert z["time"]["art"] == "stetig" and z["time"]["kurve"] == "log"
    assert z["lpf"]["kurve"] == "log" and "kurve" not in z["feedback"]
    assert z["delaytime"]["typ"] == "ausgang" and z["drywet"]["typ"] == "eingang"


def test_lsp_compressor_meter_und_listen():
    z = {r["symbol"]: r for r in zeilen(laden("lsp-compressor-stereo"))}
    assert z["cm"]["art"] == "liste" and z["cm"]["punkte"] == [0, 1, 2]           # three compression modes
    assert z["sscs"]["art"] == "liste" and len(z["sscs"]["stufen"]) == 6
    meter = [s for s, r in z.items() if r["typ"] == "ausgang"]
    assert len(meter) == 14 and "olm_l" in meter and "out_latency" in meter
    assert z["shpf"]["kurve"] == "log" and "kurve" not in z["g_in"]   # a log hint with min 0 stays linear


def test_vst3_und_clap_form():
    v = {r["index"]: r for r in zeilen(laden("vst3-synthetisch"))}
    assert v[0]["art"] == "schalter" and v[3]["art"] == "ganzzahl" and v[3]["schritte"] == 4
    assert v[6]["hints"] == ["integer", "automatable", "read_only"] and v[7]["typ"] == "ausgang"
    assert v[1]["gruppe"] == "Filter" and v[4]["gruppe"] == "Amp"
    c = {r["symbol"]: r for r in zeilen(laden("clap-synthetisch")) if "symbol" in r}
    assert c["wave"]["art"] == "liste" and c["wave"]["stufen"] == ["Saw", "Square", "Triangle", "Sine"]
    assert c["cutoff"]["kurve"] == "log" and c["cutoff"]["gruppe"] == "Osc/Filter"
    assert c["drive"]["art"] == "schalter" and c["steps"]["schritte"] == 32


def test_ein_scalepoint_ohne_hint_ist_stetig():
    fix = laden("ace-delay")
    q = next(x for x in fix["parameter"] if x["info"]["symbol"] == "div")
    q["data"]["hints"] &= ~pb.HINTS[5][0]
    q["data"]["hints"] &= ~0x2
    assert next(r for r in zeilen(fix) if r["symbol"] == "div")["art"] == "stetig"


def test_abbildung_liste_ist_bijektiv_und_nicht_fortlaufend():
    z = next(r for r in zeilen(laden("ace-delay")) if r["symbol"] == "div")
    abb = pb.abbildung_von(z, 1.0, 48.0)
    werte = [pb.aus_position(abb, 1.0, 48.0, i / 9) for i in range(10)]
    assert werte == [1, 2, 4, 6, 8, 12, 16, 24, 32, 48]
    assert [pb.nach_position(abb, 1.0, 48.0, v) for v in werte] == pytest.approx([i / 9 for i in range(10)])
    assert pb.aus_position(abb, 1.0, 48.0, 0.0) == 1 and pb.aus_position(abb, 1.0, 48.0, 1.0) == 48


def test_abbildung_log_trifft_die_enden_und_die_mitte():
    abb = ("log",)
    assert pb.aus_position(abb, 1.0, 8000.0, 0.0) == pytest.approx(1.0)
    assert pb.aus_position(abb, 1.0, 8000.0, 1.0) == pytest.approx(8000.0)
    assert pb.aus_position(abb, 1.0, 8000.0, 0.5) == pytest.approx(89.44, abs=0.01)   # the geometric middle, not 4000
    for x in (0.0, 0.2, 0.5, 0.9, 1.0):
        assert pb.nach_position(abb, 1.0, 8000.0, pb.aus_position(abb, 1.0, 8000.0, x)) == pytest.approx(x)


def test_ohne_abbildung_bleibt_alles_linear():
    assert pb.aus_position(None, -20.0, 20.0, 0.25) == -10.0 and pb.nach_position(None, -20.0, 20.0, -10.0) == 0.25
    assert pb.abbildung_von({"art": "stetig"}, 0.0, 1.0) is None
    assert pb.abbildung_von({"art": "stetig", "kurve": "log"}, 0.0, 1.0) is None   # a log curve needs min > 0


def test_ganzzahl_trifft_jede_stufe_exakt():
    abb = ("ganzzahl",)
    for n in range(2, 129):   # no step lands next to its integer (a plugin that truncates would otherwise take the one below)
        for i in range(n):
            assert pb.aus_position(abb, 0.0, float(n - 1), i / (n - 1)) == i
    assert pb.aus_position(abb, 5.0, 8.0, 1 / 3) == 6 and pb.nach_position(abb, 5.0, 8.0, 6.0) == pytest.approx(1 / 3)
