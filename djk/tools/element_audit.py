#!/usr/bin/env python3
"""Read-only auditor of the element description of the three pattern voices (RAWLINE, LOWLINE, TAKT).

    python3 djk/tools/element_audit.py                 # prints the findings, writes nothing
    python3 djk/tools/element_audit.py --json          # the findings as JSON (for tests)
    python3 djk/tools/element_audit.py --strict        # exit 1 when there is a finding of class `contradiction`

It reads the places that describe one knob and lists every disagreement between them:

  panel      djk/instruments/modular_dsp/paneele/<graph>.json
  table      the Python knob tables (rawline_vorgaben.KNOEPFE / OPTIONEN, lowline_vorgaben, bau_takt.K)
  js table   djk/ui/public/maschine/rawline_table.js (RW_KNOEPFE) and the option lists of rawline_knoepfe.js (RW_OPTIONEN)
  presets    djk/ui/areas/controller/werk/lc3/<graph>.json and werk/launchkey-mini-mk4/<graph>.json
  schemas    djk/instruments/modular_dsp/schemas/ (ADR 047): the box schema of every section and the elements it has
  installed  <graph folder>/panels/<graph>.json (read only, when the folder exists on this machine)

The SCHEMA check (ADR 047) reports a section without `schema` or with a schema the library does not know (`SCHEMA_NONE`, `SCHEMA_UNKNOWN`), a section whose
`schema` is not the one the library assigns to that box (`SCHEMA_MISMATCH`) and a control whose element the schema of its box does not have
(`SCHEMA_ELEMENT`); all four are contradictions.
Finding classes: `contradiction` (two sources disagree), `disguise` (a named stepped element is drawn as a knob in the panel), `placement` (a stepped
element sits on an encoder or a knob that is not a stepped one sits on a button), `info` (a fact worth knowing, not a fault).
Every other panel in `paneele/` is audited by `audit_generisch`: a panel whose sections carry `schema` is resolved by the generic resolver
(`element_felder.beschreibe_generisch`, ADR 047 generic path) and every disagreement is a contradiction (`SCHEMA_*`); a panel without any schema is an
info (`NO_SCHEMA`, "panels without schemas"), so the move to schemas can be followed panel by panel.
The auditor never writes a file and never talks to a running studio. Names of fields it checks (`steps`, `display`, `role`, `prio`, `short`) are
the optional control fields of ADR 046; a panel without them is read with the fallback rule (selector = select, else knob, role setup).
"""
import json
import math
import os
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MODULAR = REPO / "djk" / "instruments" / "modular_dsp"
MASCHINE = REPO / "djk" / "ui" / "public" / "maschine"
WERK = REPO / "djk" / "ui" / "areas" / "controller" / "werk"
STIMMEN = ("rawline-stimme", "lowline-stimme", "takt-stimme")
BUTTON_MAX = 16          # a button of the Launch Control 3 steps at most 16 positions (`stufen` 2..16)


def lade_tabellen():
    """{graph: {nr: row}} with row = {id, name, stages, options, default_pos, latched}; read from the Python tables."""
    sys.path.insert(0, str(MODULAR))
    import rawline_vorgaben as R
    import lowline_vorgaben as L
    import build_bar as T
    aus = {"rawline-stimme": {}, "lowline-stimme": {}, "takt-stimme": {}}
    for k in R.KNOEPFE:
        nr = k[0]
        aus["rawline-stimme"][nr] = {"id": k[1], "name": k[2], "stages": k[8], "options": R.OPTIONEN.get(nr), "latched": bool(k[7]),
                                     "default_pos": R.vorgabe_pos(k)}
    for k in L.KNOEPFE:
        nr = k[0]
        opt = L.OPTIONEN.get(nr)
        aus["lowline-stimme"][nr] = {"id": k[1], "name": k[2], "stages": len(opt) if opt else 0, "options": opt, "latched": bool(k[7]),
                                     "default_pos": L.vorgabe_pos(k)}
    for k in T.K:
        nr = k[0]
        opt = k[13]
        aus["takt-stimme"][nr] = {"id": k[1], "name": k[2], "stages": len(opt) if opt else (k[14] or 0), "options": opt, "latched": bool(k[11]),
                                  "default_pos": (k[6] / (len(opt) - 1)) if opt else T.vorgabe(k)}
    return aus


def lade_js_tabelle():
    """({nr: row}, {nr: [option text]}) of the RAWLINE housing: RW_KNOEPFE (rawline_table.js) and RW_OPTIONEN (rawline_knoepfe.js), parsed from the text."""
    zeilen = {}
    for m in re.finditer(r"^\s*\[(\d+),\s*'([a-z0-9_]+)',\s*'([^']*)',\s*([-\d.e]+),\s*([-\d.e]+),\s*(\d),\s*([-\d.e]+),\s*(\d),\s*(\d+)\],?\s*$",
                         (MASCHINE / "rawline_table.js").read_text(), re.M):
        nr, kid, name, lo, hi, log, vorg, rastet, stufen = m.groups()
        zeilen[int(nr)] = {"id": kid, "name": name, "lo": float(lo), "hi": float(hi), "log": int(log), "default": float(vorg),
                           "latched": int(rastet), "stages": int(stufen)}
    text = (MASCHINE / "rawline_knoepfe.js").read_text()
    block = text[text.index("export const RW_OPTIONEN"):]
    block = block[:block.index("};")]
    optionen = {}
    for m in re.finditer(r"^\s*(\d+):\s*\[(.*)\],?\s*$", block, re.M):
        optionen[int(m.group(1))] = re.findall(r"'((?:[^'\\]|\\.)*)'", m.group(2))
    return zeilen, optionen


def nr_von(c):
    p = (c.get("bind") or {}).get("param") if isinstance(c.get("bind"), dict) else None
    return int(p[1:]) if isinstance(p, str) and re.fullmatch(r"k\d+", p) else None


def panel_elemente(panel):
    """[{nr, section, box, type, label, options, labels, default, steps, display, role, prio, short}] in reading order; `box` = position of the section in the layout."""
    folge = [sid for r in (panel.get("layout") or {}).get("rows", []) for sid in r]
    aus = []
    for s in panel["sections"]:
        box = folge.index(s["id"]) if s["id"] in folge else -1
        for c in s["controls"]:
            nr = nr_von(c)
            if nr is None:
                continue
            aus.append({"nr": nr, "section": s["id"], "box": box, "type": c["type"], "label": c.get("label"), "options": c.get("options"),
                        "labels": (c.get("scale") or {}).get("labels"), "default": c.get("default"), "steps": c.get("steps"), "display": c.get("display"),
                        "role": c.get("role"), "prio": c.get("prio"), "short": c.get("short")})
    return aus


def gehaeuse_zeichnet_select(graph, el, js_optionen):
    """What the housing draws for the element today: True = a select (dropdown), False = a knob, None = no hand control.
    RAWLINE: every knob with an entry in RW_OPTIONEN, except the step-led switches k25/k26 (rawline_knoepfe.js, rawline_controls.js);
    LOWLINE: a panel `selector` is a select, a knob with scale labels snaps to its stages but is a knob (lowline_gehaeuse.js);
    TAKT: the generic panel renderer draws a panel `selector` as a select."""
    if graph == "rawline-stimme":
        if el["nr"] in (25, 26):
            return None
        return el["nr"] in js_optionen
    return el["type"] == "selector"


def preset_stellen(graph):
    """{knob: [(preset, program, control name, stufen or None)]} of the Launch Control 3 file and the Launchkey file."""
    aus = {}
    for modell in ("lc3", "launchkey-mini-mk4"):
        pfad = WERK / modell / f"{graph}.json"
        if not pfad.exists():
            continue
        d = json.loads(pfad.read_text())
        for p in d.get("programme", []):
            for e in p["eintraege"]:
                aus.setdefault(e["knopf"], []).append((modell, p["name"], e["regler"], e.get("stufen")))
    return aus


def installierte_panels():
    """{graph: path} of the installed panels (the graph folder of this machine), only those that exist."""
    ordner = Path(os.environ.get("CYPHERDJ_BK_ORDNER") or (Path.home() / "cypherdj" / "werke" / "geraete")) / "panels"
    return {g: ordner / f"{g}.json" for g in STIMMEN if (ordner / f"{g}.json").exists()}


def pruefe_schemata(graph, panel, tab, melde):
    """The SCHEMA check: every section names a schema the library knows for that box, and every control of the section is an element of that schema."""
    sys.path.insert(0, str(MODULAR))
    import schema_library as SB
    bib = SB.bibliothek()
    voice = graph.split("-")[0].upper()
    maschine = graph.split("-")[0]
    for s in panel["sections"]:
        sch = s.get("schema")
        if sch is None:
            melde(voice, "contradiction", "SCHEMA_NONE", None, f"section `{s['id']}` has no `schema`: every box is an instance of a box schema")
            continue
        if sch not in bib.basen:
            melde(voice, "contradiction", "SCHEMA_UNKNOWN", None, f"section `{s['id']}` names the schema `{sch}`, which the library does not have")
            continue
        try:
            box = bib.box(maschine, s["id"])
        except SB.SchemaFehler as x:
            melde(voice, "contradiction", "SCHEMA_NONE", None, f"section `{s['id']}`: {x}")
            continue
        if box.schema.id != sch:
            melde(voice, "contradiction", "SCHEMA_MISMATCH", None, f"section `{s['id']}` says `{sch}`, the library assigns `{box.schema.id}` to this box")
        for c in s["controls"]:
            nr = nr_von(c)
            kid = tab.get(nr, {}).get("id") if nr is not None else None
            if kid is not None and box.element(kid) is None:
                melde(voice, "contradiction", "SCHEMA_ELEMENT", nr, f"k{nr} {tab[nr]['name']}: the schema `{box.schema.id}` of section `{s['id']}` has no element `{kid}`")


def audit(panels=None, presets=None):
    """The findings as a list of {voice, klasse, code, knopf, text}, sorted by voice, knob, code.
    `panels` ({graph: panel dict}) and `presets` ({graph: {knob: [(preset, program, control, stufen)]}}) replace what is read from the files (for tests that
    feed the auditor a panel with a known contradiction); the default reads the shipped files."""
    f = []

    def melde(voice, klasse, code, knopf, text):
        f.append({"voice": voice, "klasse": klasse, "code": code, "knopf": knopf, "text": text})

    tabellen = lade_tabellen()
    js_zeilen, js_optionen = lade_js_tabelle()
    for graph in STIMMEN:
        voice = graph.split("-")[0].upper()
        panel = (panels or {}).get(graph) or json.loads((MODULAR / "paneele" / f"{graph}.json").read_text())
        tab = tabellen[graph]
        elemente = panel_elemente(panel)
        el_von = {}
        for el in elemente:
            el_von.setdefault(el["nr"], []).append(el)
        stellen = (presets or {}).get(graph) if presets and graph in presets else preset_stellen(graph)
        # --- every knob number in exactly one box; every panel knob is in the table
        for nr, liste in sorted(el_von.items()):
            if len(liste) > 1:
                melde(voice, "contradiction", "BOX_MANY", nr, f"k{nr} {tab.get(nr, {}).get('name')}: bound {len(liste)} times in the panel ({', '.join(e['section'] for e in liste)})")
            if nr not in tab:
                melde(voice, "contradiction", "NOT_IN_TABLE", nr, f"k{nr}: the panel binds a knob the Python table does not have")
        for nr, t in sorted(tab.items()):
            if nr not in el_von:
                melde(voice, "info", "NO_CONTROL", nr, f"k{nr} {t['name']}: in the table but no panel control (machine knob or step-led)")
        # --- per element
        for nr, liste in sorted(el_von.items()):
            if nr not in tab:
                continue
            el, t = liste[0], tab[nr]
            n_tab = t["stages"]
            n_opt = len(el["options"]) if el["options"] else 0
            n_lab = len(el["labels"]) if el["labels"] else 0
            name = f"k{nr} {t['name']}"
            # (1) stepped knob disguised as a knob: the table names stages (or counts them) and the panel draws a plain knob. With the description fields
            # (`steps`, `display`) the panel says what the element is, so the finding is an info: described.
            beschrieben = el["steps"] is not None and el["display"] is not None
            if el["type"] == "knob" and n_tab and t["options"]:
                melde(voice, "info" if beschrieben else "disguise", "DESCRIBED" if beschrieben else "DISGUISE", nr,
                      f"{name}: {n_tab} named stages in the table, panel type `knob` with {n_lab} scale labels, " + (f"described as display `{el['display']}`, steps {el['steps']}" if beschrieben else "a selector holds at most 8 options"))
            elif el["type"] == "knob" and n_tab:
                melde(voice, "info" if beschrieben else "disguise", "DESCRIBED" if beschrieben else "STEPPED_KNOB", nr,
                      f"{name}: {n_tab} stages in the table, " + (f"described as display `{el['display']}`, steps {el['steps']}" if beschrieben else "a plain knob in the panel without a stage count (panel has no way to say it)"))
            # (2) stage counts
            seen = {"table": n_tab or None, "panel options": n_opt or None, "panel labels": n_lab if (n_lab and n_tab) else None}
            if el["steps"] is not None:
                seen["panel steps"] = el["steps"]
            if graph == "rawline-stimme" and nr in js_zeilen:
                seen["js table"] = js_zeilen[nr]["stages"] or None
                if nr in js_optionen:
                    seen["js options"] = len(js_optionen[nr])
            zahlen = {k: v for k, v in seen.items() if v}
            if len(set(zahlen.values())) > 1:
                melde(voice, "contradiction", "STAGES", nr, f"{name}: stage counts differ: " + ", ".join(f"{k} {v}" for k, v in zahlen.items()))
            if el["type"] == "switch" and n_tab and n_tab != 2:
                melde(voice, "contradiction", "STAGES", nr, f"{name}: a switch has 2 positions, the table says {n_tab}")
            # (3) select against knob drawing
            zeichnet = gehaeuse_zeichnet_select(graph, el, js_optionen)
            if el["display"] is not None:        # the description says how it is drawn: it must agree with the housing
                if zeichnet is not None and (el["display"] == "select") != zeichnet:
                    melde(voice, "contradiction", "DRAW", nr, f"{name}: the housing draws a {'select' if zeichnet else 'knob'}, the panel says display `{el['display']}`")
                zeichnet = el["display"] == "select" if zeichnet is not None else None
            else:
                if zeichnet is True and el["type"] != "selector":
                    melde(voice, "contradiction", "DRAW", nr, f"{name}: the housing draws a select, the panel type is `{el['type']}`" + (f" ({n_lab} labels)" if n_lab else ""))
                if zeichnet is False and el["type"] == "selector":
                    melde(voice, "contradiction", "DRAW", nr, f"{name}: the housing draws a knob, the panel type is `selector`")
            # (4) default
            d = el["default"]
            if d is not None and el["type"] in ("knob", "selector", "switch"):
                soll = round(t["default_pos"] * (n_opt - 1)) if el["type"] == "selector" and n_opt > 1 else (round(t["default_pos"]) if el["type"] == "switch" else t["default_pos"])
                if not math.isclose(d, soll, abs_tol=2e-6):
                    melde(voice, "contradiction", "DEFAULT", nr, f"{name}: panel default {d} but the table gives {soll:g}")
            # (5) placement on the controllers
            for modell, prog, reg, stufen in stellen.get(nr, []):
                taste = reg.startswith("Btn ")
                gestuft = n_tab >= 2 or el["type"] in ("selector", "switch")
                n = n_tab or n_opt or (2 if el["type"] == "switch" else 0)
                if taste and stufen is not None and stufen != n:
                    melde(voice, "contradiction", "BTN_STUFEN", nr, f"{name}: {modell} `{prog}` {reg} has stufen {stufen}, the element has {n} stages")
                if taste and not gestuft:
                    melde(voice, "placement", "BTN_ON_CONTINUOUS", nr, f"{name}: {modell} `{prog}` {reg} is a button but the element is continuous")
                if not taste and gestuft and zeichnet is not False and not (el["type"] == "knob" and n > BUTTON_MAX):
                    melde(voice, "placement", "SELECT_ON_ENCODER", nr, f"{name}: {modell} `{prog}` {reg} is an encoder but the element is a select of {n} stages")
                if not taste and gestuft and (zeichnet is False or n > BUTTON_MAX) and el["type"] == "knob":
                    melde(voice, "info", "STEPPED_ON_ENCODER", nr, f"{name}: {modell} `{prog}` {reg}: a stepped knob of {n} stages on an encoder" + (" (more than 16: only an encoder can detent it)" if n > BUTTON_MAX else " (the housing draws a knob; by the display rule an encoder is allowed)"))
        # --- RAWLINE: the housing table against the Python table
        if graph == "rawline-stimme":
            for nr, t in sorted(tab.items()):
                j = js_zeilen.get(nr)
                if j is None:
                    melde(voice, "contradiction", "JS_TABLE", nr, f"k{nr} {t['name']}: not in RW_KNOEPFE")
                    continue
                for feld, a, b in (("id", t["id"], j["id"]), ("name", t["name"], j["name"]), ("stages", t["stages"], j["stages"]), ("latched", int(t["latched"]), j["latched"])):
                    if a != b:
                        melde(voice, "contradiction", "JS_TABLE", nr, f"k{nr}: {feld} differs, python {a!r}, RW_KNOEPFE {b!r}")
                if t["options"] and js_optionen.get(nr) != list(t["options"]) and nr not in (25, 26):
                    melde(voice, "contradiction", "JS_OPTIONS", nr, f"k{nr} {t['name']}: option names differ, python {t['options']}, RW_OPTIONEN {js_optionen.get(nr)}")
        # --- the box schemas (ADR 047)
        pruefe_schemata(graph, panel, tab, melde)
        # --- the new fields: present and well formed (info when absent)
        mit = [e for e in elemente if any(e[k] is not None for k in ("steps", "display", "role", "prio", "short"))]
        if not mit:
            melde(voice, "info", "NO_FIELDS", None, "the panel carries none of the optional fields steps, display, role, prio, short: read with the fallback rule")
        else:
            melde(voice, "info", "FIELDS", None, f"{len(mit)} of {len(elemente)} panel controls carry optional description fields")
        # --- installed against repo
        inst = installierte_panels().get(graph)
        if inst is not None:
            if inst.read_bytes() != (MODULAR / "paneele" / f"{graph}.json").read_bytes():
                melde(voice, "contradiction", "INSTALLED", None, f"the installed panel {inst} differs from the repo panel")
            else:
                melde(voice, "info", "INSTALLED", None, "the installed panel equals the repo panel")
        else:
            melde(voice, "info", "INSTALLED", None, "no installed panel found on this machine to compare")
    f.sort(key=lambda x: (STIMMEN.index(x["voice"].lower() + "-stimme"), x["knopf"] if x["knopf"] is not None else 0, x["code"]))
    return f


def audit_generisch(panels=None):
    """The findings for every panel of `paneele/` except the three voices, as {voice (= the graph name), klasse, code, knopf, text}, sorted by graph and code.
    A panel with `schema` in a section gives `SCHEMA_PANEL` (info) and the contradictions of `beschreibe_generisch` (SCHEMA_UNKNOWN, SCHEMA_MISMATCH, SCHEMA_NONE,
    SCHEMA_ELEMENT, SCHEMA_UNBOUND, SCHEMA_DISAGREE, SCHEMA_FIELD, SCHEMA_PRIO); a panel without any `schema` gives `NO_SCHEMA` (info). `panels` ({graph: panel
    dict}) replaces or adds panels (for tests); the default reads the shipped files."""
    sys.path.insert(0, str(MODULAR))
    import element_fields as EF
    import schema_library as SB
    bib = SB.bibliothek()
    alle = {p.stem: json.loads(p.read_text()) for p in sorted((MODULAR / "paneele").glob("*.json"))}
    alle.update(panels or {})
    f = []
    for graph in sorted(alle):
        if graph in STIMMEN:
            continue
        panel = alle[graph]
        if not any("schema" in s for s in panel.get("sections", [])):
            f.append({"voice": graph, "klasse": "info", "code": "NO_SCHEMA", "knopf": None, "text": "no section names a box schema: the panel is not described by the library yet"})
            continue
        _neu, probleme = EF.beschreibe_generisch(panel, graph, bib)
        n = sum(1 for s in panel["sections"] if "schema" in s)
        f.append({"voice": graph, "klasse": "info", "code": "SCHEMA_PANEL", "knopf": None, "text": f"{n} of {len(panel['sections'])} sections are instances of box schemas, {len(probleme)} findings"})
        for code, sektion, cid, text in probleme:
            nr = next((nr_von(c) for s in panel["sections"] if s["id"] == sektion for c in s.get("controls", []) if c.get("id") == cid), None) if cid else None
            f.append({"voice": graph, "klasse": "contradiction", "code": code, "knopf": nr, "text": text})
    f.sort(key=lambda x: (x["voice"], x["knopf"] if x["knopf"] is not None else 0, x["code"]))
    return f


def text_von(findings):
    reihenfolge = ("contradiction", "disguise", "placement", "info")
    z = ["Element description audit (read only): panel, Python tables, RW_KNOEPFE, controller presets, box schemas", ""]
    for voice in ("RAWLINE", "LOWLINE", "TAKT"):
        liste = [x for x in findings if x["voice"] == voice]
        z.append(f"== {voice}: " + ", ".join(f"{sum(1 for x in liste if x['klasse'] == k)} {k}" for k in reihenfolge))
        for klasse in reihenfolge:
            for x in [x for x in liste if x["klasse"] == klasse]:
                z.append(f"  [{klasse}] {x['code']}: {x['text']}")
        z.append("")
    generisch = [x for x in findings if x["voice"] not in ("RAWLINE", "LOWLINE", "TAKT")]
    if generisch:
        mit = sorted({x["voice"] for x in generisch if x["code"] == "SCHEMA_PANEL"})
        ohne = sorted({x["voice"] for x in generisch if x["code"] == "NO_SCHEMA"})
        z.append(f"== generic panels (box schemas): {len(mit)} with schemas, {len(ohne)} panels without schemas (info, names in --json)")
        for g in mit:
            liste = [x for x in generisch if x["voice"] == g]
            z.append(f"  {g}: " + next(x["text"] for x in liste if x["code"] == "SCHEMA_PANEL"))
            for x in liste:
                if x["klasse"] != "info":
                    z.append(f"    [{x['klasse']}] {x['code']}: {x['text']}")
        z.append("")
    z.append("== total: " + ", ".join(f"{sum(1 for x in findings if x['klasse'] == k)} {k}" for k in reihenfolge))
    return "\n".join(z) + "\n"


def main(argv):
    findings = audit() + audit_generisch()
    if "--json" in argv:
        print(json.dumps(findings, indent=1))
    else:
        sys.stdout.write(text_von(findings))
    if "--strict" in argv and any(x["klasse"] == "contradiction" for x in findings):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
