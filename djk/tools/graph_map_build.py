#!/usr/bin/env python3
"""Builds the knob card of an instrument graph: everything needed to write a preset for it without opening the graph.

    graph_map_build.py synth-neuro                 JSON card to stdout
    graph_map_build.py synth-neuro --md            Markdown card to stdout
    graph_map_build.py synth-neuro --out DIR       writes DIR/synth-neuro.json and DIR/synth-neuro.md
    graph_map_build.py --alle --out DIR            every graph that has a graph file and a panel

The card is derived, not typed: the graph file gives every knob its law (the `regler` nodes of a knob number, with range, log flag and
centre value), the panel gives name, group, unit, format, selector options and start value, the factory presets give the ranges a role
(bass, lead, pad, ...) really uses, and the eignung profile of kategorien.json says what the graph is for. Travel is 0..1 as stored in a
preset (`werte.knobN`); the card shows what each travel means in real units. Hand-written prose for single knobs is not part of it.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import statistics
import sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MOD = os.path.join(REPO, "djk", "instruments", "modular_dsp")
FACTORY = os.path.join(REPO, "djk", "ui", "presets", "factory", "modular")
VOKABULAR = os.path.join(REPO, "djk", "ui", "presets", "vokabular.json")
SAMPLES = (0.0, 0.25, 0.5, 0.75, 1.0)
FORMAT_EINHEIT = {"hz": "Hz", "db": "dB", "ms": "ms", "s": "s", "st": "st", "ct": "ct"}   # percent shows a 0..1 fraction as %, no unit


def lade(pfad: str):
    with open(pfad, encoding="utf8") as f:
        return json.load(f)


def graph_pfad(name: str) -> str | None:
    for d in ("demos", os.path.join("demos", "recipes")):
        p = os.path.join(MOD, d, f"{name}.json")
        if os.path.exists(p):
            return p
    return None


def knopf_wert(r: dict, k: float) -> float:
    """The value a regler node gives at travel k (same rule as djk/starter/werkpaket.knopf_wert: centre value `mitte`, linear or log halves)."""
    lo, hi, log = float(r["min"]), float(r["max"]), bool(r.get("log"))

    def teil(von: float, bis: float, t: float) -> float:
        return von * (bis / von) ** t if log else von + (bis - von) * t

    if r.get("mitte") is None:
        return teil(lo, hi, k)
    m = float(r["mitte"])
    if k == 0.5:
        return m
    if k <= 0.0:
        return lo
    if k >= 1.0:
        return hi
    return teil(lo, m, k * 2.0) if k < 0.5 else teil(m, hi, (k - 0.5) * 2.0)


def gesetz(r: dict) -> str:
    kind = "log" if r.get("log") else "linear"
    m = f", centre {r['mitte']:g} at travel 0.5" if r.get("mitte") is not None else ""
    return f"{r['min']:g} .. {r['max']:g} ({kind}{m})"


def runde(x: float) -> float:
    return round(float(x), 5)


def regler_je_nr(graph: dict) -> dict[int, list[dict]]:
    aus: dict[int, list[dict]] = {}
    for k in graph["knoten"]:
        if k.get("art") == "regler":
            aus.setdefault(int(k["nr"]), []).append(k)
    return dict(sorted(aus.items()))


def panel_steuerung(pfad: str) -> dict[int, dict]:
    """knob number -> {control, group, page}; the first control that binds the knob wins."""
    if not os.path.exists(pfad):
        return {}
    p = lade(pfad)
    seiten = {s["id"]: s.get("title", s["id"]) for s in p.get("pages", [])}
    aus: dict[int, dict] = {}
    for s in p.get("sections", []):
        for c in s.get("controls", []):
            b = c.get("bind") or {}
            ziele = [b["param"]] if "param" in b else [v["param"] for v in b.values() if isinstance(v, dict) and "param" in v]
            for z in ziele:
                if isinstance(z, str) and z.startswith("k") and z[1:].isdigit():
                    aus.setdefault(int(z[1:]), {"control": c, "group": s.get("title", s["id"]), "page": seiten.get(s.get("page", ""), s.get("page"))})
    return aus


def wahl_travel(i: int, n: int) -> float:
    return 0.0 if n <= 1 else i / (n - 1)


def knopf_karte(nr: int, knoten: list[dict], namen: dict, steuer: dict | None, start: float) -> dict:
    c = (steuer or {}).get("control", {})
    e = {"nr": nr, "key": f"knob{nr}", "name": namen.get(str(nr), f"knob {nr}"), "group": (steuer or {}).get("group"),
         "panel_label": c.get("label"), "start_travel": runde(start)}
    if c.get("type") == "selector":
        opts = [str(o) for o in c.get("options", [])]
        n = len(opts)
        e.update(kind="selector", options=[{"index": i, "label": o, "travel": runde(wahl_travel(i, n))} for i, o in enumerate(opts)])
        e["start_option"] = opts[min(n - 1, max(0, round(start * (n - 1))))] if opts else None
    else:
        e["kind"] = "switch" if c.get("type") == "switch" else "continuous"
        unit = c.get("unit") or FORMAT_EINHEIT.get(str(c.get("format", "")), "")
        e["unit"] = unit
        if c.get("format") == "percent":
            e["shown_as"] = "percent of the 0..1 value"
        e["nodes"] = [{"id": r["id"], "law": gesetz(r), "min": r["min"], "max": r["max"], "log": bool(r.get("log")),
                       "mitte": r.get("mitte"), "samples": [{"travel": t, "value": runde(knopf_wert(r, t))} for t in SAMPLES],
                       "start_value": runde(knopf_wert(r, start))} for r in knoten]
        if len(knoten) > 1:
            e["note"] = f"{len(knoten)} regler nodes follow this knob; the effective value combines them as the graph wires them, the card lists each node"
    if c.get("wirkt_text"):
        e["only_audible_when"] = c["wirkt_text"]
    if c.get("role") or c.get("note"):
        e["panel_note"] = c.get("note") or c.get("role")
    return e


def start_werte(reglers: dict[int, list[dict]], steuer: dict[int, dict]) -> dict[int, float]:
    """The panel default first (the studio uses it), then the regler node `vorgabe`, 0.5 if none; a selector default is an index."""
    aus = {}
    for nr, knoten in reglers.items():
        c = steuer.get(nr, {}).get("control", {})
        d = c.get("default")
        if c.get("type") == "selector" and isinstance(d, (int, float)) and c.get("options"):
            aus[nr] = wahl_travel(int(d), len(c["options"]))
        elif isinstance(d, (int, float)) and not isinstance(d, bool):
            aus[nr] = float(d)
        else:
            aus[nr] = float(knoten[0].get("vorgabe", 0.5))
    return aus


def werks_presets(name: str) -> list[dict]:
    aus = []
    for f in sorted(os.listdir(FACTORY)):
        if not f.endswith(".preset.json"):
            continue
        p = lade(os.path.join(FACTORY, f))
        if p.get("graph") == name:
            aus.append({"file": f, "slug": f[: -len(".preset.json")], "name": p["name"], "beschreibung": p["beschreibung"], "werte": p["werte"]})
    return aus


def rollen(presets: list[dict], start: dict[int, float], karte: dict[int, dict]) -> dict:
    """Per art: per knob the travel range the factory presets of that art use (min, median, max, how many presets). A preset that does not
    carry a knob uses the start value, so the range is what the sound really ran with."""
    je_art: dict[str, list[dict]] = {}
    for p in presets:
        je_art.setdefault(p["beschreibung"]["art"], []).append(p)
    aus = {}
    for art, liste in sorted(je_art.items()):
        knobs = {}
        for nr in karte:
            werte = [float(p["werte"].get(f"knob{nr}", start[nr])) for p in liste]
            gesetzt = sum(1 for p in liste if f"knob{nr}" in p["werte"])
            knobs[f"knob{nr}"] = {"min": runde(min(werte)), "median": runde(statistics.median(werte)), "max": runde(max(werte)), "set_in": gesetzt}
        aus[art] = {"presets": len(liste), "sub_types": sorted({p["beschreibung"]["unterart"] for p in liste}), "knobs": knobs}
    return aus


def datei_format(name: str, voc: dict, start: dict[int, float]) -> dict:
    fam = {a: u for a, u in voc["inhalt"]["familien"]["instrument"].items()}
    return {
        "path_of_factory_files": "djk/ui/presets/factory/modular/<slug>.preset.json (the baukasten presets of every graph live in this one folder)",
        "register_id": "werk:baukasten/<slug> (factory), nutzer:baukasten/<slug> (user); a draft in the listening bench is entwurf:baukasten/<slug>",
        "required_fields": ["schema (1)", "name (1..64 characters)", 'geraet_typ ("instrument")', 'geraet ("baukasten")', f'graph ("{name}")',
                            "werte (knobN: 0..1; an unknown key is an error)", "beschreibung (exactly art, unterart, charakter, genre, einsatz, energie, text)"],
        "optional_fields": ["tags (max 16)", "notiz (max 500 characters)", "modulation", "stifte"],
        "vocabulary": {"art_unterart": fam, "charakter": voc["inhalt"]["charakter"], "genre": list(voc["inhalt"]["genre"]),
                       "einsatz": voc["inhalt"]["einsatz"], "energie": "integer 1..5"},
        "template": {"schema": 1, "name": "<Name>", "geraet_typ": "instrument", "geraet": "baukasten", "graph": name,
                     "werte": {f"knob{nr}": runde(v) for nr, v in start.items()},
                     "beschreibung": {"art": "<art>", "unterart": "<unterart>", "charakter": ["<word>"], "genre": ["<genre>"], "einsatz": ["<use>"],
                                      "energie": 3, "text": "<one sentence about the sound>"}},
        "validate": "post the draft to the hand tool hoerbank (action entwurf): it checks the vocabulary and the knob keys exactly like a save and renders it for the bench",
    }


def baue_karte(name: str) -> dict:
    pfad = graph_pfad(name)
    if not pfad:
        raise FileNotFoundError(f"no graph file for {name!r} in demos/ or demos/recipes/")
    roh = open(pfad, "rb").read()
    graph = json.loads(roh)
    reglers = regler_je_nr(graph)
    steuer = panel_steuerung(os.path.join(MOD, "paneele", f"{name}.json"))
    start = start_werte(reglers, steuer)
    namen = graph.get("regler_namen", {})
    karte = {nr: knopf_karte(nr, k, namen, steuer.get(nr), start[nr]) for nr, k in reglers.items()}
    presets = werks_presets(name)
    voc = lade(VOKABULAR)
    eignung = lade(os.path.join(MOD, "kategorien.json")).get(name, {}).get("eignung")
    return {
        "meta": {"graph": name, "format": graph.get("format"), "voices": graph.get("stimmen"), "knobs": len(karte), "nodes": len(graph["knoten"]),
                 "edges": len(graph.get("kanten", [])), "graph_file": os.path.relpath(pfad, REPO), "graph_sha256": hashlib.sha256(roh).hexdigest(),
                 "panel": bool(steuer), "factory_presets": len(presets)},
        "how_to_read_travel": "A preset stores each knob as travel 0..1. A regler node turns travel k into a value: linear lo + (hi - lo) k, or lo (hi/lo)^k when "
                              "log; with a centre value `mitte` the two halves each run lo..mitte and mitte..hi, so travel 0.5 is exactly the centre. A selector "
                              "stores option i of n at i / (n - 1). A knob a preset does not carry runs at its start value.",
        "eignung": eignung,
        "start_values": {f"knob{nr}": runde(v) for nr, v in start.items()},
        "knobs": list(karte.values()),
        "roles": rollen(presets, start, karte),
        "factory_presets": [{"slug": p["slug"], "name": p["name"], "art": p["beschreibung"]["art"], "unterart": p["beschreibung"]["unterart"],
                             "genre": p["beschreibung"]["genre"], "energie": p["beschreibung"]["energie"], "text": p["beschreibung"]["text"],
                             "travel": p["werte"]} for p in presets],
        "preset_file": datei_format(name, voc, start),
    }


def als_markdown(k: dict) -> str:
    m = k["meta"]
    z = [f"# Knob card: {m['graph']}", "",
         f"{m['knobs']} knobs, {m['nodes']} nodes, {m['voices']} voice(s), {m['factory_presets']} factory preset(s). Graph `{m['graph_file']}` "
         f"(sha256 {m['graph_sha256'][:12]}).", "", k["how_to_read_travel"], ""]
    e = k.get("eignung")
    if e:
        z += ["## Suitable for", "", f"- can: {', '.join(e['kann'])}", f"- strong in: {', '.join(e['genre']['stark']) or 'none named'}; usable in: {', '.join(e['genre']['brauchbar']) or 'none named'}",
              f"- not for: {', '.join(e['nicht_fuer']) or 'nothing excluded'}", ""]
    z += ["## Knobs", "", "| knob | name | group | start | meaning |", "|---|---|---|---|---|"]
    for b in k["knobs"]:
        if b["kind"] == "selector":
            sinn = "; ".join(f"{o['label']} = {o['travel']}" for o in b["options"])
            start = b.get("start_option")
        else:
            n0 = b["nodes"][0]
            sinn = n0["law"] + (f" ({len(b['nodes'])} nodes)" if len(b["nodes"]) > 1 else "") + (f" {b['unit']}" if b.get("unit") else "")
            start = f"{b['start_travel']} ({n0['start_value']:g})"
        if b.get("only_audible_when"):
            sinn += f". {b['only_audible_when']}"
        z.append(f"| {b['key']} | {b['name']} | {b['group'] or ''} | {start} | {sinn} |")
    if k["roles"]:
        z += ["", "## What the factory presets do per role (travel min / median / max, only knobs that move)", ""]
        for art, r in k["roles"].items():
            z.append(f"### {art} ({r['presets']} presets: {', '.join(r['sub_types'])})")
            z.append("")
            z.append("| knob | min | median | max |")
            z.append("|---|---|---|---|")
            for key, v in r["knobs"].items():
                if v["max"] - v["min"] > 0.02:
                    z.append(f"| {key} | {v['min']} | {v['median']} | {v['max']} |")
            z.append("")
    z += ["## Factory presets", ""] + [f"- `{p['slug']}`: {p['name']} ({p['art']}.{p['unterart']}; {', '.join(p['genre'])}): {p['text']}" for p in k["factory_presets"]]
    pf = k["preset_file"]
    z += ["", "## Preset file", "", f"Id: {pf['register_id']}", "", "Required: " + "; ".join(pf["required_fields"]), "", "```json", json.dumps(pf["template"], indent=1), "```",
          "", pf["validate"]]
    return "\n".join(z) + "\n"


def alle_graphen() -> list[str]:
    aus = []
    for n in lade(os.path.join(MOD, "kategorien.json")):
        if graph_pfad(n) and os.path.exists(os.path.join(MOD, "paneele", f"{n}.json")):
            aus.append(n)
    return aus


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("graph", nargs="?")
    ap.add_argument("--md", action="store_true", help="print Markdown instead of JSON")
    ap.add_argument("--out", help="write <graph>.json and <graph>.md into this folder")
    ap.add_argument("--alle", action="store_true", help="every graph that has a graph file and a panel (needs --out)")
    a = ap.parse_args(argv)
    if a.alle and not a.out or not a.alle and not a.graph:
        ap.error("give a graph, or --alle with --out")
    for n in alle_graphen() if a.alle else [a.graph]:
        try:
            k = baue_karte(n)
        except FileNotFoundError as e:
            print(e, file=sys.stderr)
            return 2
        if a.out:
            os.makedirs(a.out, exist_ok=True)
            with open(os.path.join(a.out, f"{n}.json"), "w", encoding="utf8") as f:
                json.dump(k, f, indent=1, ensure_ascii=False)
                f.write("\n")
            with open(os.path.join(a.out, f"{n}.md"), "w", encoding="utf8") as f:
                f.write(als_markdown(k))
        else:
            print(als_markdown(k) if a.md else json.dumps(k, indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
