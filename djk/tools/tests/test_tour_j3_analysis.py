"""J3 step j3.analyse (tour/j3_analysis.py) against a small fake hand: project, analysis, kept reference, comparison."""
import os
import sys

import pytest

AUS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(AUS, ".."))
from tour import j3_analysis as A  # noqa: E402
from tour import runner as L  # noqa: E402


class Instanz:
    url, kern_port, env, buchstabe = "http://127.0.0.1:1", 0, {}, "e"


def messung(lufs=-22.4):
    return {"stumm": False, "lautheit": {"lufs_i": lufs, "true_peak_dbtp": -16.3, "crest_db": 8.3}}


class AnalyseHand:
    def __init__(self, flags=()):
        self.flags, self.aufrufe = set(flags), []

    def rufe(self, name, a=None, timeout=120, erwartet=None):
        self.aufrufe.append((name, a))
        if name == "proj_neu":
            return {"ok": True}
        if name == "proj_aendern":
            return {"ok": True}
        if name == "proj_lage":
            return {"projekt": {"tempo_bpm": 120, "spuren": [{"id": "s1"}]}}
        if name == "proj_analyse":
            if "stumm" in self.flags:
                return {"quelle": {"stumm": True, "lautheit": {"lufs_i": None, "true_peak_dbtp": -20.0}}}
            if "vergleich" not in a:
                return {"quelle": messung()}
            diff = 0.0 if "gleich" not in self.flags else 5.0
            r = {"quelle": messung(), "vergleich": messung(-22.4 if "pegel" not in self.flags else -30.0),
                 "abgleich": {"versatz_db": 0, "baender": [{"hz": 100 * i, "diff_db": diff} for i in range(30 if "baender" not in self.flags else 3)],
                              "abweichungen": [{"hz_von": 100, "hz_bis": 400, "diff_db": 5.0}] if "gleich" in self.flags else []}}
            if "ueberdeckung" in self.flags:
                r["ueberdeckung"] = {}
            return r
        if name == "analyse_referenz":
            if a["aktion"] == "merken":
                return {"referenz": {"id": "ref:x"}} if "keine_ref" not in self.flags else {"referenz": {}}
            return {"ok": True}
        return {}


def lauf(tmp_path, flags=()):
    from tour import j3
    hand = AnalyseHand(flags)
    t = L.Tour("j3", Instanz(), tmp_path / "aus", kurz=True)
    z = {"name": "tour-j3-000000", "slug": "tour-j3", "tempo": 120.0}
    t.fuehre(lambda tt: A.analyse(tt, hand, z))
    return next(iter({s["kennung"]: s for s in t.bericht().schritte}.values())), hand


def test_green_keeps_and_deletes_the_reference(tmp_path):
    s, hand = lauf(tmp_path)
    assert s["urteil"] == "OK", (s.get("grund"), s["werte"])
    assert s["kennung"] == "j3.analyse" and s["werte"]["baender"] == 30
    aktionen = [a["aktion"] for n, a in hand.aufrufe if n == "analyse_referenz"]
    assert aktionen == ["merken", "loeschen"] and hand.aufrufe[-1][0] == "proj_transport"


@pytest.mark.parametrize("flags,grund", [
    (("stumm",), "analyse_ohne_zahlen"), (("keine_ref",), "keine_referenz"), (("baender",), "abgleich_ohne_baender"),
    (("pegel",), "referenz_pegel_weicht_ab"), (("gleich",), "abweichung_bei_gleichem_ton"), (("ueberdeckung",), "ueberdeckung_gegen_referenz")])
def test_red_cases(tmp_path, flags, grund):
    s, hand = lauf(tmp_path, flags)
    assert s["urteil"] == "FEHL" and s["grund"] == grund
