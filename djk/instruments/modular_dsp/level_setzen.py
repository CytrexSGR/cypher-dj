#!/usr/bin/env python3
"""Sets the fixed output trim of the factory synth graphs that have no regenerating builder (loudness rule, plan 2026-12-04).

    python3 level_setzen.py             # applies pegel_tabelle.json to demos/<graph>.json
    python3 level_setzen.py --pruefen   # changes nothing, exits 1 when a graph differs from the table

`pegel_tabelle.json` maps a graph to `{"knoten": [ids], "b": factor, "einfuegen": bool}`:
  * `knoten`: mul nodes of the graph whose constant `b` is set to the factor (an existing trim node, the last gain before `ausgang`).
  * `einfuegen`: a mul node `pegel_aus_<port>` with `b` = factor is put in front of every input of the `ausgang` node (`l`, `r`, `x`).
    A graph that already has the node only gets its `b` set, so a second run changes nothing. The trim sits after every stage of the
    graph (filters, saturators, effects), so it moves the level and nothing else.
The factors come from `cargo run --release -p baukasten_dsp --example lautheit_tabelle -- --trim GRAPH...` (see docs/presets/LAUTHEIT.md);
`b` is the absolute value of the node, the tool's factor times the node's current `b` (1.0 for an inserted node).
The file's formatting is kept: one-object-per-line graphs are edited as text, pretty-printed graphs are written back with their indent.
"""
import json
import pathlib
import re
import sys

HIER = pathlib.Path(__file__).resolve().parent
VORSILBE = "pegel_aus_"


def lies_tabelle(pfad):
    t = json.loads(pathlib.Path(pfad).read_text(encoding="utf-8"))
    return {k: v for k, v in t.items() if not k.startswith("_")}


def wert(b):
    """six significant digits: a trim keeps its precision whatever its size"""
    return float(f"{float(b):.6g}")


def zahl(b):
    return json.dumps(wert(b))


def fehler(graph, text):
    sys.exit(f"pegel_setzen: {graph}: {text}")


def plan(graph, g, e):
    """-> (ids whose b is set, ausgang node id, ports that still need a trim node)"""
    knoten = {k["id"]: k for k in g["knoten"]}
    setzen = list(e.get("knoten", []))
    for i in setzen:
        if i not in knoten:
            fehler(graph, f"no node {i}")
        if knoten[i]["art"] != "mul" or "b" not in knoten[i]:
            fehler(graph, f"node {i} is not a mul with a constant b")
    aus = [k["id"] for k in g["knoten"] if k["art"] == "ausgang"]
    if e.get("einfuegen") and len(aus) != 1:
        fehler(graph, "needs exactly one ausgang node")
    neu, alle = [], []
    if e.get("einfuegen"):
        pre = aus[0] + "."
        ports = [k["nach"][len(pre):] for k in g["kanten"] if k["nach"].startswith(pre)]
        if not ports:
            fehler(graph, "ausgang has no input")
        for p in ports:
            alle.append(VORSILBE + p)
            if not any(k["nach"] == pre + p and k["von"] == f"{VORSILBE}{p}.aus" for k in g["kanten"]):
                neu.append(p)
    return setzen + alle, (aus[0] if aus else None), neu


def knoten_text(i, b):
    return f'{{"id": "{i}", "art": "mul", "b": {zahl(b)}}}'


def einzug_vor(text, pos):
    anfang = text.rfind("\n", 0, pos) + 1
    return re.match(r"[ \t]*", text[anfang:]).group(0)


def als_text(graph, text, g, e):
    ids, aus, neu = plan(graph, g, e)
    b = e["b"]
    for p in neu:
        m = re.search(r'\{"id": "%s", "art": "ausgang"[^{}]*\}' % re.escape(aus), text)
        if not m:
            fehler(graph, "ausgang node is not on one line")
        ein = einzug_vor(text, m.start())
        text = text[:m.start()] + knoten_text(VORSILBE + p, b) + ",\n" + ein + text[m.start():]
        m = re.search(r'\{"von": "([^"]+)", "nach": "%s\.%s"([^{}]*)\}' % (re.escape(aus), p), text)
        if not m:
            fehler(graph, f"edge into {aus}.{p} is not on one line")
        ein = einzug_vor(text, m.start())
        ersatz = (f'{{"von": "{m.group(1)}", "nach": "{VORSILBE}{p}.a"{m.group(2)}}},\n{ein}'
                  f'{{"von": "{VORSILBE}{p}.aus", "nach": "{aus}.{p}"}}')
        text = text[:m.start()] + ersatz + text[m.end():]
    for i in ids:
        m = re.search(r'(\{"id": "%s", "art": "mul"[^{}]*?"b": )(-?[0-9.eE+-]+)' % re.escape(i), text)
        if not m:
            fehler(graph, f"node {i} is not a mul with a constant b on one line")
        text = text[:m.start(2)] + zahl(b) + text[m.end(2):]
    return text


def als_dict(graph, g, e):
    ids, aus, neu = plan(graph, g, e)
    for p in neu:
        at = next(n for n, k in enumerate(g["knoten"]) if k["id"] == aus)
        g["knoten"].insert(at, {"id": VORSILBE + p, "art": "mul", "b": wert(e["b"])})
        at = next(n for n, k in enumerate(g["kanten"]) if k["nach"] == f"{aus}.{p}")
        alt = g["kanten"][at]
        g["kanten"][at] = {**alt, "nach": f"{VORSILBE}{p}.a"}
        g["kanten"].insert(at + 1, {"von": f"{VORSILBE}{p}.aus", "nach": f"{aus}.{p}"})
    for k in g["knoten"]:
        if k["id"] in ids:
            k["b"] = wert(e["b"])
    return g


def einzug_von(text, g):
    """the indent a pretty-printed file was written with, or None when json.dumps does not reproduce the file"""
    for ein in (1, 2, 4, 6):
        if json.dumps(g, indent=ein, ensure_ascii=False) + "\n" == text:
            return ein
    return None


def setze(tabelle, ordner, schreiben=True):
    """Applies the table to `ordner/<graph>.json`; returns the graphs that changed (or would change when `schreiben` is False)."""
    ordner = pathlib.Path(ordner)
    geaendert = []
    for graph, e in tabelle.items():
        pfad = ordner / f"{graph}.json"
        if not pfad.exists():
            fehler(graph, f"no file {pfad}")
        text = pfad.read_text(encoding="utf-8")
        g = json.loads(text)
        ein = einzug_von(text, g)
        if ein is None:
            neu = als_text(graph, text, g, e)
        else:
            neu = json.dumps(als_dict(graph, g, e), indent=ein, ensure_ascii=False) + "\n"
        json.loads(neu)
        if neu != text:
            geaendert.append(graph)
            if schreiben:
                pfad.write_text(neu, encoding="utf-8")
    return geaendert


def main(argv):
    pruefen = "--pruefen" in argv
    geaendert = setze(lies_tabelle(HIER / "pegel_tabelle.json"), HIER / "demos", schreiben=not pruefen)
    for g in geaendert:
        print(("differs: " if pruefen else "changed: ") + g)
    if not geaendert:
        print("nothing to change")
    return 1 if (pruefen and geaendert) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
