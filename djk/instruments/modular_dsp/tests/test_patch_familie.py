"""Tests for patch_familie.py (the family switch of Mono Synth and, later, Neuro Bass).

    python3 -m pytest djk/instruments/modular_dsp/tests/test_patch_familie.py
"""
import copy
import json
import pathlib
import re
import subprocess
import sys

import pytest

HIER = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import patch_familie as P  # noqa: E402

DEMO = HIER / "demos" / "synth-mono.json"
PANEL = HIER / "paneele" / "synth-mono.json"
_ARTEN_RS = (HIER / "src" / "uebersetzen" / "arten.rs").read_text()
PORTS = {
    m.group(1): (re.findall(r'"(\w+)"', m.group(2)), re.findall(r'"(\w+)"', m.group(3)))
    for m in re.finditer(r'ArtDef \{ art: "(\w+)", ein: &\[(.*?)\], aus: &\[(.*?)\]', _ARTEN_RS, re.S)
}


def lade():
    return json.loads(DEMO.read_text(encoding="utf-8"))


def alt():
    """The graph before the patch: the shipped one with every node of the family removed and the two consumers read their old source again."""
    g = copy.deepcopy(lade())
    for e in g["kanten"]:
        if e["nach"] == "post.x":
            e["von"] = "ftype.aus"
        elif e["nach"] == "summe.c":
            e["von"] = "m_sub.aus"
    g["knoten"] = [k for k in g["knoten"] if not P.ist_neu(k["id"])]
    g["kanten"] = [e for e in g["kanten"] if not P.ist_neu(e["von"].split(".")[0]) and not P.ist_neu(e["nach"].split(".")[0])]
    del g["regler_namen"]["64"]
    return g


def test_marker_und_schalter_sind_da():
    g = lade()
    ids = {k["id"]: k for k in g["knoten"]}
    assert ids[P.MARKER]["art"] == "wahl" and ids[P.MARKER]["n"] == 2
    schalter = ids["k_familie"]
    assert schalter["art"] == "regler" and schalter["nr"] == 64 and schalter["vorgabe"] == 0
    assert g["regler_namen"]["64"] == "Filter family"
    # knob 64 belongs to the family only
    assert {k["id"] for k in g["knoten"] if k["art"] == "regler" and k["nr"] == 64} == {"k_familie"}


def test_filterzweig_alter_zweig_auf_eingang_1_neuer_auf_2():
    g = lade()
    von = {e["nach"]: e["von"] for e in g["kanten"]}
    assert von[f"{P.MARKER}.e1"] == "ftype.aus"                    # the old filter selector, unchanged
    assert von[f"{P.MARKER}.e2"].startswith(P.PRAEFIX)
    assert von[f"{P.MARKER}.wahl"] == "k_familie.aus"
    assert von["post.x"] == f"{P.MARKER}.aus"
    # the old selector feeds nothing else
    assert [e["nach"] for e in g["kanten"] if e["von"] == "ftype.aus"] == [f"{P.MARKER}.e1"]


def test_sub_zweig_alter_zweig_auf_eingang_1():
    g = lade()
    von = {e["nach"]: e["von"] for e in g["kanten"]}
    assert von["familie_sub.e1"] == "m_sub.aus"
    assert von["familie_sub.e2"].startswith(P.PRAEFIX)
    assert von["familie_sub.wahl"] == "k_familie.aus"
    assert von["summe.c"] == "familie_sub.aus"
    assert [e["nach"] for e in g["kanten"] if e["von"] == "m_sub.aus"] == ["familie_sub.e1"]


def test_neuer_zweig_liest_filterknoepfe_in_reglerstellung_nicht_in_hz():
    """The new filter reads the cutoff as knob travel 0..1 (a regler of knob 1 with the range 0..1) plus the modulation sum, not Hz."""
    g = lade()
    knoten = {k["id"]: k for k in g["knoten"]}
    f = next(k for k in g["knoten"] if k["art"] == "stromsvf")
    assert f["id"].startswith(P.PRAEFIX)
    von = {e["nach"]: e["von"] for e in g["kanten"]}
    assert von[f"{f['id']}.x"] == "pre_g.aus"                         # same input as the old filters
    assert von[f"{f['id']}.reso"] == "lfo2_z_zin3.aus"                # the resonance knob plus its LFO 2 term
    assert f.get("modus", 0) == 0                                     # low-pass
    travel = [k for k in g["knoten"] if k["art"] == "regler" and k["nr"] == 1 and k["id"].startswith(P.PRAEFIX)]
    assert len(travel) == 1 and (travel[0]["min"], travel[0]["max"]) == (0, 1) and "log" not in travel[0]
    assert knoten["k_cutoff"]["max"] == 12000                         # the old Hz knob is untouched


def test_nur_zwei_kanten_aendern_ihren_ursprung_und_kein_alter_knoten_aendert_sich():
    neu, vorher = lade(), alt()
    kn_alt = {k["id"]: k for k in vorher["knoten"]}
    for k in neu["knoten"]:
        if k["id"] in kn_alt:
            assert k == kn_alt[k["id"]], k["id"]
    # the old nodes keep their order
    ids_neu = [k["id"] for k in neu["knoten"] if k["id"] in kn_alt]
    assert ids_neu == [k["id"] for k in vorher["knoten"]]
    # the old edges keep their order and their ends, except the sources of the two consumers
    gleich = [e for e in neu["kanten"] if not P.ist_neu(e["von"].split(".")[0]) and not P.ist_neu(e["nach"].split(".")[0])]
    assert gleich == [e for e in vorher["kanten"] if e["nach"] not in ("post.x", "summe.c")]


def test_knoten_ids_eindeutig_und_ports_existieren():
    g = lade()
    ids = [k["id"] for k in g["knoten"]]
    assert len(ids) == len(set(ids))
    art = {k["id"]: k["art"] for k in g["knoten"]}
    for e in g["kanten"]:
        for seite, tab in (("von", 1), ("nach", 0)):
            knoten, port = e[seite].split(".")
            assert knoten in art, e
            assert port in PORTS[art[knoten]][tab], e


def test_zweiter_lauf_aendert_nichts(tmp_path):
    kopie = tmp_path / "synth-mono.json"
    kopie.write_text(DEMO.read_text(encoding="utf-8"), encoding="utf-8")
    panel = tmp_path / "synth-mono-panel.json"
    panel.write_text(PANEL.read_text(encoding="utf-8"), encoding="utf-8")
    assert P.main(["--graph", "synth-mono", "--datei", str(kopie), "--panel", str(panel)]) == 0
    assert kopie.read_bytes() == DEMO.read_bytes()
    assert panel.read_bytes() == PANEL.read_bytes()


def test_skript_erzeugt_die_ausgelieferte_datei_aus_dem_alten_graphen(tmp_path):
    kopie = tmp_path / "synth-mono.json"
    P.schreibe(kopie, alt())
    panel = tmp_path / "panel.json"
    panel.write_text(_panel_alt(), encoding="utf-8")
    assert P.main(["--graph", "synth-mono", "--datei", str(kopie), "--panel", str(panel)]) == 0
    assert kopie.read_bytes() == DEMO.read_bytes()
    assert panel.read_bytes() == PANEL.read_bytes()
    # and a second run changes nothing
    assert P.main(["--graph", "synth-mono", "--datei", str(kopie), "--panel", str(panel)]) == 0
    assert kopie.read_bytes() == DEMO.read_bytes()


def _panel_alt():
    zeilen = [z for z in PANEL.read_text(encoding="utf-8").split("\n") if '"param": "k64"' not in z]
    return "\n".join(zeilen)


def test_panel_hat_den_schalter_in_der_filtergruppe():
    p = json.loads(PANEL.read_text(encoding="utf-8"))
    filt = next(s for s in p["sections"] if s["id"] == "filter")
    c = next(c for c in filt["controls"] if c["bind"]["param"] == "k64")
    assert c["type"] == "selector" and c["options"] == ["Classic", "Current"] and c["default"] == 0
    assert sum(1 for s in p["sections"] for c in s["controls"] if c.get("bind", {}).get("param") == "k64") == 1


def test_graph_alt_aus_git_stimmt_mit_dem_rueckbau_ueberein():
    """If the commit before the patch is in this checkout's history, the rolled-back graph equals it exactly (nodes and edges as sets)."""
    r = subprocess.run(["git", "-C", str(HIER), "show", f"{P.GRAPH_VOR_PATCH}:djk/instruments/modular_dsp/demos/synth-mono.json"],
                       capture_output=True, text=True)
    if r.returncode != 0:
        pytest.skip("commit before the patch is not in this history")
    vorher = json.loads(r.stdout)
    zurueck = alt()
    assert vorher["knoten"] == zurueck["knoten"]
    assert vorher["regler_namen"] == zurueck["regler_namen"]
    assert sorted(json.dumps(e, sort_keys=True) for e in vorher["kanten"]) == sorted(json.dumps(e, sort_keys=True) for e in zurueck["kanten"])


def test_unbekannter_graph_wird_abgelehnt(capsys):
    with pytest.raises(SystemExit):
        P.main(["--graph", "synth-poly"])


# ---- Neuro Bass (knobs 58 and 59) -------------------------------------------------------------------------------------------------

DEMO_N = HIER / "demos" / "synth-neuro.json"
PANEL_N = HIER / "paneele" / "synth-neuro.json"
GRAPH_NEURO_VOR_PATCH = "0d14d38c0"       # the merge base with main: synth-neuro.json (with knob 57) before this patch


def lade_n():
    return json.loads(DEMO_N.read_text(encoding="utf-8"))


def alt_n():
    """The Neuro graph before the patch: every node of the family removed, the two consumers read their old source again."""
    g = copy.deepcopy(lade_n())
    for e in g["kanten"]:
        if e["nach"] == "vca.a":
            e["von"] = "w_typ.aus"
        elif e["nach"] == "pegel_aus_x.a":
            e["von"] = "sub_l.aus"
    g["knoten"] = [k for k in g["knoten"] if not P.ist_neu(k["id"])]
    g["kanten"] = [e for e in g["kanten"] if not P.ist_neu(e["von"].split(".")[0]) and not P.ist_neu(e["nach"].split(".")[0])]
    del g["regler_namen"]["58"], g["regler_namen"]["59"]
    return g


def test_neuro_marker_und_schalter_sind_da():
    g = lade_n()
    ids = {k["id"]: k for k in g["knoten"]}
    assert ids[P.MARKER]["art"] == "wahl" and ids[P.MARKER]["n"] == 2
    assert ids["k_familie"]["nr"] == 58 and ids["k_familie"]["vorgabe"] == 0
    assert g["regler_namen"]["58"] == "Filter family" and g["regler_namen"]["59"] == "Clamp drive"
    # knob 57 stays the other wave's, and 58, 59 belong to the family only
    assert g["regler_namen"]["57"] == "Sub clean" and ids["sc_k"]["nr"] == 57
    assert {k["id"] for k in g["knoten"] if k["art"] == "regler" and k["nr"] == 58} == {"k_familie"}
    klemme = [k for k in g["knoten"] if k["art"] == "regler" and k["nr"] == 59]
    assert len(klemme) == 1 and klemme[0]["vorgabe"] == 0 and (klemme[0]["min"], klemme[0]["max"]) == (0, 1)


def test_neuro_filterzweig_alter_zweig_auf_eingang_1_neuer_auf_2():
    g = lade_n()
    von = {e["nach"]: e["von"] for e in g["kanten"]}
    assert von[f"{P.MARKER}.e1"] == "w_typ.aus"                    # the old seven-way selector, unchanged
    assert von[f"{P.MARKER}.e2"].startswith(P.PRAEFIX)
    assert von[f"{P.MARKER}.wahl"] == "k_familie.aus"
    assert von["vca.a"] == f"{P.MARKER}.aus"
    assert [e["nach"] for e in g["kanten"] if e["von"] == "w_typ.aus"] == [f"{P.MARKER}.e1"]


def test_neuro_sub_zweig_alter_zweig_auf_eingang_1():
    g = lade_n()
    von = {e["nach"]: e["von"] for e in g["kanten"]}
    assert von["familie_sub.e1"] == "sub_l.aus"
    assert von["familie_sub.e2"].startswith(P.PRAEFIX)
    assert von["familie_sub.wahl"] == "k_familie.aus"
    assert von["pegel_aus_x.a"] == "familie_sub.aus"
    assert [e["nach"] for e in g["kanten"] if e["von"] == "sub_l.aus"] == ["familie_sub.e1"]


def test_neuro_neuer_zweig_liest_den_filtereingang_die_resonanz_und_die_ganze_modulationssumme():
    g = lade_n()
    f = next(k for k in g["knoten"] if k["art"] == "stromsvf")
    assert f["id"].startswith(P.PRAEFIX) and f.get("modus", 0) == 0
    von = {e["nach"]: e["von"] for e in g["kanten"]}
    assert von[f"{f['id']}.x"] == "sat.aus"                           # the input of all seven old filters
    assert von[f"{f['id']}.reso"] == "k_q.aus"                        # the 0..1 resonance knob (nr 9)
    # the cutoff travel: a 0..1 regler of knob 1, the old Hz knob is untouched
    knoten = {k["id"]: k for k in g["knoten"]}
    travel = [k for k in g["knoten"] if k["art"] == "regler" and k["nr"] == 1 and k["id"].startswith(P.PRAEFIX)]
    assert len(travel) == 1 and (travel[0]["min"], travel[0]["max"]) == (0, 1) and "log" not in travel[0]
    assert (knoten["k_pos"]["min"], knoten["k_pos"]["max"], knoten["k_pos"]["log"]) == (70, 7000, 1)
    # the semitone sum that the old cutoff reads (`cut.st`) is also an input of the new cutoff sum
    quellen = {e["von"] for e in g["kanten"] if e["nach"].startswith(P.PRAEFIX + "c_")}
    assert "dr_cut_sum.aus" in quellen


def test_neuro_sub_der_familie_ist_ein_quadrat_auf_dem_doppelten_notenton_unter_der_huelle():
    g = lade_n()
    von = {e["nach"]: e["von"] for e in g["kanten"]}
    quadrat = next(k for k in g["knoten"] if k["art"] == "puls" and k["id"].startswith(P.PRAEFIX))
    verdoppler = von[f"{quadrat['id']}.hz"].split(".")[0]
    knoten = {k["id"]: k for k in g["knoten"]}
    assert knoten[verdoppler]["art"] == "mul" and knoten[verdoppler]["b"] == 2.0
    assert von[f"{verdoppler}.a"] == "tune_hz.aus"                    # the pitch the old sine sub reads
    pumpe = next(k for k in g["knoten"] if k["art"] == "subpumpe")
    assert von[f"{pumpe['id']}.x"] == f"{quadrat['id']}.aus"
    sub_knopf = [k for k in g["knoten"] if k["art"] == "regler" and k["nr"] == 8 and k["id"].startswith(P.PRAEFIX)]
    assert len(sub_knopf) == 1 and (sub_knopf[0]["min"], sub_knopf[0]["max"]) == (0, 1)
    assert von[f"{pumpe['id']}.pegel"] == f"{sub_knopf[0]['id']}.aus"
    # the amp envelope that the old sub reads (`env_t`) shapes the new one as well
    assert any(e["von"] == "env_t.aus" and e["nach"].startswith(P.PRAEFIX) for e in g["kanten"])


def test_neuro_nur_zwei_kanten_aendern_ihren_ursprung_und_kein_alter_knoten_aendert_sich():
    neu, vorher = lade_n(), alt_n()
    kn_alt = {k["id"]: k for k in vorher["knoten"]}
    for k in neu["knoten"]:
        if k["id"] in kn_alt:
            assert k == kn_alt[k["id"]], k["id"]
    assert [k["id"] for k in neu["knoten"] if k["id"] in kn_alt] == [k["id"] for k in vorher["knoten"]]
    gleich = [e for e in neu["kanten"] if not P.ist_neu(e["von"].split(".")[0]) and not P.ist_neu(e["nach"].split(".")[0])]
    assert gleich == [e for e in vorher["kanten"] if e["nach"] not in ("vca.a", "pegel_aus_x.a")]


def test_neuro_knoten_ids_eindeutig_und_ports_existieren():
    g = lade_n()
    ids = [k["id"] for k in g["knoten"]]
    assert len(ids) == len(set(ids))
    art = {k["id"]: k["art"] for k in g["knoten"]}
    for e in g["kanten"]:
        for seite, tab in (("von", 1), ("nach", 0)):
            knoten, port = e[seite].split(".")
            assert knoten in art, e
            assert port in PORTS[art[knoten]][tab], e


def test_neuro_zweiter_lauf_aendert_nichts(tmp_path):
    kopie, panel = tmp_path / "synth-neuro.json", tmp_path / "panel.json"
    kopie.write_text(DEMO_N.read_text(encoding="utf-8"), encoding="utf-8")
    panel.write_text(PANEL_N.read_text(encoding="utf-8"), encoding="utf-8")
    assert P.main(["--graph", "synth-neuro", "--datei", str(kopie), "--panel", str(panel)]) == 0
    assert kopie.read_bytes() == DEMO_N.read_bytes()
    assert panel.read_bytes() == PANEL_N.read_bytes()


def _panel_alt_n():
    """The panel before the patch: the family selector line and the two lines of the clamp knob cut out."""
    zeilen, aus = [], 0
    for z in PANEL_N.read_text(encoding="utf-8").split("\n"):
        if '"param": "k58"' in z:
            continue
        if '"param": "k59"' in z:
            aus = 1                          # the knob spans two lines: the second one starts with "wirkt"
            continue
        if aus and z.lstrip().startswith('"wirkt"'):
            aus = 0
            continue
        zeilen.append(z)
    return "\n".join(zeilen)


def test_neuro_skript_erzeugt_die_ausgelieferte_datei_aus_dem_alten_graphen(tmp_path):
    kopie, panel = tmp_path / "synth-neuro.json", tmp_path / "panel.json"
    P.schreibe(kopie, alt_n())
    panel.write_text(_panel_alt_n(), encoding="utf-8")
    assert P.main(["--graph", "synth-neuro", "--datei", str(kopie), "--panel", str(panel)]) == 0
    assert kopie.read_bytes() == DEMO_N.read_bytes()
    assert panel.read_bytes() == PANEL_N.read_bytes()
    assert P.main(["--graph", "synth-neuro", "--datei", str(kopie), "--panel", str(panel)]) == 0
    assert kopie.read_bytes() == DEMO_N.read_bytes()


def test_neuro_panel_hat_den_schalter_und_den_klemmenregler_in_der_filtergruppe():
    p = json.loads(PANEL_N.read_text(encoding="utf-8"))
    filt = next(s for s in p["sections"] if s["id"] == "filter")
    fam = next(c for c in filt["controls"] if c["bind"].get("param") == "k58")
    assert fam["type"] == "selector" and fam["options"] == ["Classic", "Current"] and fam["default"] == 0
    klemme = next(c for c in filt["controls"] if c["bind"].get("param") == "k59")
    assert klemme["type"] == "knob" and klemme["default"] == 0
    for nr in (58, 59):
        assert sum(1 for s in p["sections"] for c in s["controls"] if c.get("bind", {}).get("param") == f"k{nr}") == 1


def test_neuro_graph_alt_aus_git_stimmt_mit_dem_rueckbau_ueberein():
    r = subprocess.run(["git", "-C", str(HIER), "show", f"{GRAPH_NEURO_VOR_PATCH}:djk/instruments/modular_dsp/demos/synth-neuro.json"],
                       capture_output=True, text=True)
    if r.returncode != 0:
        pytest.skip("commit before the patch is not in this history")
    vorher = json.loads(r.stdout)
    zurueck = alt_n()
    assert vorher["knoten"] == zurueck["knoten"]
    assert vorher["regler_namen"] == zurueck["regler_namen"]
    assert sorted(json.dumps(e, sort_keys=True) for e in vorher["kanten"]) == sorted(json.dumps(e, sort_keys=True) for e in zurueck["kanten"])
