"""The core's Surge CC table (core/include/cypherdj/surge_cc.h) says the same as surge_cc.json (strand F)."""
import json
import re
from pathlib import Path

HIER = Path(__file__).resolve().parent
KERN = HIER.parents[2] / "core"


def test_kern_tabelle_gleich_json():
    zeilen = json.loads((HIER.parent / "surge_cc.json").read_text())["zeilen"]
    kopf = (KERN / "include/cypherdj/surge_cc.h").read_text()
    inhalt = re.search(r"SURGE_CC\[SURGE_CC_N\]\s*=\s*\{([^}]*)\}", kopf).group(1)
    ccs = [int(x) for x in re.findall(r"\d+", inhalt)]
    assert [z["zeile"] for z in zeilen] == list(range(len(zeilen)))
    assert ccs == [z["cc"] for z in zeilen]
    n = int(re.search(r"SURGE_CC_N\s*=\s*(\d+)", kopf).group(1))
    assert n == len(zeilen)


def test_arr_spuren_bekommen_dieselbe_tabelle():
    """Q2: arr1/arr2 start through the same Steuerung branch as the live hosts, whose constructor maps surge_cc.json (cc_zuordnen)."""
    start = (HIER.parents[2] / "start/djk-instrumente").read_text()
    wirt = (HIER.parent / "instrument_host.py").read_text()
    assert "st = Steuerung(host, arbeit, a.aktiv or None, bereiche)" in wirt
    assert "--arr1" in start and "--aktiv" in start
    steuerung = (HIER.parent / "host_control.py").read_text()
    assert "self.cc_zuordnen()" in steuerung
