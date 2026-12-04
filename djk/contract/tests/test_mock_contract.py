"""B1-Regressionsschutz: der bestehende Node-Test der Attrappe (Adresstabellen gegen osc.json) im pytest-Lauf.
Eigene Datei, weil er node und den Arbeitsbaum braucht und mit dem Namenslisten-Prüfer nichts teilt."""
import subprocess
from pathlib import Path

VERTRAG = Path(__file__).resolve().parents[1]


def test_attrappe_adressen_gegen_osc_json():
    r = subprocess.run(["node", "--test", "mock_core/tests/contract.test.mjs"], cwd=VERTRAG,
                       capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stdout[-800:]


def test_attrappe_maschinenspur():
    """Groove machines task 0: the stand-in core knows machine tracks of the playback file (fixture maschine_strom_beispiel.json)."""
    r = subprocess.run(["node", "--test", "mock_core/tests/arr_machine.test.mjs", "mock_core/tests/arr_zelle.test.mjs"], cwd=VERTRAG,
                       capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stdout[-800:]


# --- the shared fixture maschine_strom_beispiel.json against the stream rules of INTERFACES §4.11 (C1) ---
LISTE_MAX, STROM_MAX, REGLER_JE, SCHLEIFE_MAX, ZELLEN = 2048, 16384, 16, 64, 16


def _liste_fehler(liste, p, geraet):
    """First rule a list of events breaks, or None."""
    if len(liste) > LISTE_MAX:
        return "liste_ueber_max"
    letzt = None
    for e in liste:
        beat, ton, vel, art = e[:4]
        if art not in (0, 1, 2) or not 0 <= ton <= 127:
            return "ereignis"
        if art == 1 and not (1 <= vel <= 127 and 0 <= beat < p):
            return "note_an"
        if art == 0 and not (vel == 0 and 0 <= beat <= p):
            return "note_aus"
        if art == 2 and not (vel == 0 and 0 < beat <= p):
            return "spaet_aus"
        if len(e) == 5:
            if art != 1 or geraet != "bk" or not 1 <= len(e[4]) <= REGLER_JE:
                return "regler_dreier"
            if any(not (0 <= k <= 63 and rel in (0, 1)) for k, _w, rel in e[4]):
                return "regler_dreier"
        if letzt is not None and (beat, art) < letzt:
            return "unsortiert"
        letzt = (beat, art)
    return None


def _spur_fehler(spur):
    """The reason the core loader would refuse this track fragment (`zellen_ungueltig`), or None."""
    if "mzellen" not in spur:
        return None
    if spur.get("art") != "intern" or spur.get("geraet") not in ("rb338", "bk"):
        return "maschine_auf_host"
    if not isinstance(spur.get("id"), str) or not 1 <= len(spur["id"]) <= 32 or spur.get("maschine") not in (1, 2, 3, 4):
        return "id_oder_maschine"
    mz = spur["mzellen"]
    if not 1 <= len(mz) <= ZELLEN:
        return "zellen_zahl"
    for s in mz:
        if s is None:
            continue
        p = s["pass_beats"]
        if not 0.125 <= p <= 256 or len(s.get("regler", [])) > 64 or not 1 <= len(s["schleife"]) <= SCHLEIFE_MAX:
            return "strom_kopf"
        summe = 0
        for pa in [s["einlauf"]] + s["schleife"]:
            for variante in ("n", "f", "l"):
                if variante in pa:
                    f = _liste_fehler(pa[variante], p, spur["geraet"])
                    if f:
                        return f
                    summe += len(pa[variante])
        if summe > STROM_MAX:
            return "strom_ueber_max"
    return None


def test_maschinen_beispiel_stimmt_mit_vertrag():
    import json
    j = json.loads((VERTRAG / "maschine_strom_beispiel.json").read_text(encoding="utf-8"))
    assert j["format"] == "cypherdj-arr/4"
    maschinen = [s for s in j["spuren"] if "mzellen" in s]
    assert [m["id"] for m in maschinen] == ["m1", "m2"]
    assert [m["geraet"] for m in maschinen] == ["rb338", "bk"]
    for m in maschinen:
        assert _spur_fehler(m) is None, (m["id"], _spur_fehler(m))
    m1 = maschinen[0]["mzellen"]
    assert len(m1) == 3 and m1[1] is None
    a, b = m1[0], m1[2]
    ons = [e for e in a["einlauf"]["n"] if e[3] == 1]
    assert len(ons) == 16 and a["pass_beats"] == 4 and any(e[3] == 2 and e[0] == 4 for e in a["einlauf"]["n"])
    assert len(b["schleife"]) == 4 and "f" in b["schleife"][1] and "l" in b["schleife"][1]
    c = maschinen[1]["mzellen"][0]
    assert sum(1 for pa in [c["einlauf"]] + c["schleife"] for v in pa.values() for e in v if len(e) == 5) == 1
    namen = [f["name"] for f in j["faelle"]]
    assert namen == ["liste_ueber_2048", "strom_ueber_16384", "beat_ausserhalb", "liste_unsortiert", "vel_0_auf_note_an",
                     "regler_dreier_auf_rb338", "maschine_auf_host_spur", "siebzehn_eintraege"]
    for f in j["faelle"]:
        assert f["grund"] == "zellen_ungueltig"
        assert _spur_fehler(f["spur"]) is not None, f["name"]
