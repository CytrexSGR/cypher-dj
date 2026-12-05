"""Tests for level_setzen.py (the idempotent output-trim script, plan 2026-12-04-instrument-loudness, task 5).

A toy graph in both file styles (one object per line, and pretty-printed) gets a factor set on a named mul node, and trim nodes
inserted in front of the `ausgang` inputs. A second run must change nothing (byte-equal). A last test checks the committed table
against the committed graphs: every named node exists with a constant `b`, and a run changes nothing.

    python3 -m pytest djk/instruments/modular_dsp/tests/test_level_setzen.py
"""
import json
import pathlib
import sys

import pytest

HIER = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import level_setzen as P  # noqa: E402

KNOTEN = [
    {"id": "note", "art": "note"},
    {"id": "osz", "art": "saege"},
    {"id": "pegel", "art": "mul", "b": 0.5},
    {"id": "aus", "art": "ausgang"},
]
KANTEN_MONO = [
    {"von": "note.hz", "nach": "osz.hz"},
    {"von": "osz.aus", "nach": "pegel.a"},
    {"von": "pegel.aus", "nach": "aus.x"},
]
KANTEN_STEREO = [
    {"von": "note.hz", "nach": "osz.hz"},
    {"von": "osz.aus", "nach": "pegel.a"},
    {"von": "pegel.aus", "nach": "aus.l"}, {"von": "pegel.aus", "nach": "aus.r"},
]


def graph(kanten):
    return {"format": "baukasten/2", "name": "spielzeug", "stimmen": 1, "regler_namen": {}, "knoten": KNOTEN, "kanten": kanten}


def zeilenweise(g):
    """one object per line, as most factory graphs are written (two edges may share a line)"""
    def liste(xs):
        return ",\n".join("    " + json.dumps(x) for x in xs)
    kopf = {k: v for k, v in g.items() if k not in ("knoten", "kanten")}
    kopf_text = json.dumps(kopf, indent=2)[:-2]
    return f'{kopf_text},\n  "knoten": [\n{liste(g["knoten"])}\n  ],\n  "kanten": [\n{liste(g["kanten"])}\n  ]\n}}\n'


def schoen(g, einzug):
    return json.dumps(g, indent=einzug, ensure_ascii=False) + "\n"


STILE = {
    "zeilen_mono": lambda: zeilenweise(graph(KANTEN_MONO)),
    "zeilen_stereo": lambda: zeilenweise(graph(KANTEN_STEREO)),
    "schoen1": lambda: schoen(graph(KANTEN_STEREO), 1),
    "schoen6": lambda: schoen(graph(KANTEN_MONO), 6),
}


@pytest.fixture
def ordner(tmp_path):
    for name, bau in STILE.items():
        (tmp_path / f"{name}.json").write_text(bau())
    return tmp_path


def lies(ordner, name):
    return json.loads((ordner / f"{name}.json").read_text())


def knoten(g, id):
    return next(k for k in g["knoten"] if k["id"] == id)


@pytest.mark.parametrize("name", list(STILE))
def test_setzt_b_eines_benannten_knotens(ordner, name):
    vorher = (ordner / f"{name}.json").read_text()
    P.setze({name: {"knoten": ["pegel"], "b": 0.123}}, ordner)
    nachher = (ordner / f"{name}.json").read_text()
    assert knoten(lies(ordner, name), "pegel")["b"] == 0.123
    assert nachher == vorher.replace("0.5", "0.123")  # nothing else moved, formatting kept


@pytest.mark.parametrize("name", list(STILE))
def test_fuegt_pegel_vor_dem_ausgang_ein(ordner, name):
    quelle = {e["nach"]: e["von"] for e in lies(ordner, name)["kanten"] if e["nach"].startswith("aus.")}
    P.setze({name: {"einfuegen": True, "b": 0.3}}, ordner)
    g = lies(ordner, name)
    ids = [k["id"] for k in g["knoten"]]
    assert len(ids) == len(set(ids))
    for nach, von in quelle.items():
        port = nach.split(".")[1]
        neu = f"pegel_aus_{port}"
        assert knoten(g, neu) == {"id": neu, "art": "mul", "b": 0.3}
        assert {"von": von, "nach": f"{neu}.a"} in g["kanten"]
        assert {"von": f"{neu}.aus", "nach": nach} in g["kanten"]
    # the ausgang is fed by the trim nodes only
    assert all(e["von"].startswith("pegel_aus_") for e in g["kanten"] if e["nach"].startswith("aus."))


@pytest.mark.parametrize("name", list(STILE))
def test_zweiter_lauf_aendert_nichts(ordner, name):
    tabelle = {name: {"knoten": ["pegel"], "b": 0.2, "einfuegen": True}}
    P.setze(tabelle, ordner)
    erst = (ordner / f"{name}.json").read_bytes()
    P.setze(tabelle, ordner)
    assert (ordner / f"{name}.json").read_bytes() == erst
    assert len([k for k in lies(ordner, name)["knoten"] if k["id"].startswith("pegel_aus_")]) == len(
        [e for e in lies(ordner, name)["kanten"] if e["nach"].startswith("aus.")]
    )


@pytest.mark.parametrize("name", list(STILE))
def test_neuer_faktor_aendert_nur_die_werte(ordner, name):
    P.setze({name: {"einfuegen": True, "b": 0.3}}, ordner)
    erst = (ordner / f"{name}.json").read_text()
    P.setze({name: {"einfuegen": True, "b": 0.45}}, ordner)
    assert (ordner / f"{name}.json").read_text() == erst.replace('"b": 0.3', '"b": 0.45')


def test_pruefen_meldet_abweichung_ohne_zu_schreiben(ordner):
    vorher = (ordner / "zeilen_mono.json").read_bytes()
    assert P.setze({"zeilen_mono": {"knoten": ["pegel"], "b": 0.9}}, ordner, schreiben=False) == ["zeilen_mono"]
    assert (ordner / "zeilen_mono.json").read_bytes() == vorher
    P.setze({"zeilen_mono": {"knoten": ["pegel"], "b": 0.9}}, ordner)
    assert P.setze({"zeilen_mono": {"knoten": ["pegel"], "b": 0.9}}, ordner, schreiben=False) == []


def test_fehler_bei_unbekanntem_knoten_oder_verdrahtetem_b(ordner):
    with pytest.raises(SystemExit):
        P.setze({"zeilen_mono": {"knoten": ["gibt_es_nicht"], "b": 1.0}}, ordner)
    with pytest.raises(SystemExit):
        P.setze({"zeilen_mono": {"knoten": ["osz"], "b": 1.0}}, ordner)  # not a mul


def test_eingechecktes_ergebnis_ist_der_zustand_der_tabelle():
    tabelle = P.lies_tabelle(HIER / "pegel_tabelle.json")
    assert tabelle, "pegel_tabelle.json is empty"
    assert P.setze(tabelle, HIER / "demos", schreiben=False) == []
    for graph_name, e in tabelle.items():
        g = json.loads((HIER / "demos" / f"{graph_name}.json").read_text())
        ids = {k["id"]: k for k in g["knoten"]}
        for i in e.get("knoten", []):
            assert ids[i]["art"] == "mul" and "b" in ids[i], (graph_name, i)
