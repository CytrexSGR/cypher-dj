#!/usr/bin/env python3
"""The optional element description fields of a panel (ADR 046, ADR 047), shared by `build_rawline.py`, `build_lowline.py` and `build_bar.py`.

A control may carry `steps` (stage count of a stepped element: 2 for a switch, the number of options of a selector, the number of stages of a stepped
knob), `display` (`select` or `knob`: how the stepped element is drawn), `role` (`play` or `setup`), `prio` (rank among the play controls, 1 = first),
`short` (a device label of at most 12 characters), `readout` (ADR 048: how a value of the knob is printed outside its housing, `public/value_text.js`; only
a voice whose housing reads differently from the generic panel readout writes it) and `sync` (ADR 048: the param of the switch that turns a `rate` knob into a note division). A section may carry `role`, `with` (ids of the sections it belongs with) and `schema` (the id of
its box schema, ADR 047). Everything is optional and additive: a panel without the fields is valid and reads with the fallback rule (selector = select,
everything else a knob, role setup). The knob numbers, the graph and the value encoding (i / (N - 1) for N stages) never change because of these
fields; the graph file never carries them.

The source of truth for k<n>, range, default and stages stays the Python knob table of the voice. Role, prio, short and `with` come from the box
schema of the section (`schemas/`, `schema_library.py`); the library checks that the schema element agrees with the knob table (label, kind,
display, steps, format, unit) and refuses an element that the schema of its box does not have.
"""
import copy

import schema_library as SB
from schema_library import KURZ_MAX, SchemaFehler  # noqa: F401

STEUER_FELDER = ("steps", "display", "role", "prio", "short", "note", "readout", "sync")
SEKTION_FELDER = ("role", "with", "schema")


def abweichungen(c, stufen, anzeige, el, label=True):
    """What differs between the schema element `el` and the control `c`: label (only when `label`), kind, display, stage count, format and unit. [] when they agree."""
    soll_art = "switch" if c["type"] == "switch" else ("stages" if stufen >= 2 else "continuous")
    fehl = []
    if label and el["label"] != c["label"]:
        fehl.append(f"label {el['label']!r} != {c['label']!r}")
    if el["kind"] != soll_art:
        fehl.append(f"kind {el['kind']} != {soll_art}")
    if soll_art == "stages" and el.get("display") != anzeige:
        fehl.append(f"display {el.get('display')} != {anzeige}")
    if "steps" in el and el["steps"] != (2 if soll_art == "switch" else stufen):
        fehl.append(f"steps {el['steps']} != {stufen}")
    for f in ("format", "unit"):
        if f in el and el[f] != c.get(f):
            fehl.append(f"{f} {el[f]!r} != {c.get(f)!r}")
    return fehl


def pruefe_element(c, nr, stufen, anzeige, el, wo):
    """The schema element `el` must agree with the control `c` that the knob table produced: same label, kind, display, stage count, format and unit."""
    fehl = abweichungen(c, stufen, anzeige, el)
    if fehl:
        raise SchemaFehler(f"{wo} k{nr}: the schema element '{el['key']}' disagrees with the knob table: " + "; ".join(fehl))


def beschreibe(c, nr, stufen, anzeige, el, readout=None, sync=None):
    """The control `c` of knob `nr` with the description fields added at its end (a new dict; `c` stays untouched).
    `stufen` is the stage count of the element (0 = continuous), `anzeige` is `select` or `knob` for a stepped element, `el` the element of the box
    schema that the knob binds (role, prio and short come from it)."""
    c = dict(c)
    if c["type"] == "switch":
        c["steps"] = 2
    elif stufen >= 2:
        assert anzeige in ("select", "knob"), (nr, anzeige)
        c["steps"] = stufen
        c["display"] = anzeige
    c["role"] = el.get("role", "setup")
    if c["role"] == "play" and "prio" in el:     # a play element of a bare schema may lack it: the resolver reports SCHEMA_PRIO
        c["prio"] = el["prio"]
    if "short" in el:
        c["short"] = el["short"]
    if "note" in el:
        c["note"] = el["note"]
    if readout is not None:
        c["readout"] = readout
    if sync is not None:
        c["sync"] = sync
    return c


def beschreibe_sektion(s, box):
    """The section `s` with `role` (`play` when one of its controls is a play control, else `setup`), `with` (when its box belongs with others) and
    `schema` (the id of its box schema), before its controls."""
    spiel = any(c.get("role") == "play" for c in s["controls"])
    neu = {}
    for k, v in s.items():
        if k == "controls":
            neu["role"] = "play" if spiel else "setup"
            if box.mit:
                neu["with"] = list(box.mit)
            neu["schema"] = box.schema.id
        neu[k] = v
    return neu


def ohne_felder(panel):
    """A copy of the panel without any description field: what the generator wrote before ADR 046."""
    p = copy.deepcopy(panel)
    for s in p["sections"]:
        for k in SEKTION_FELDER:
            s.pop(k, None)
        for c in s["controls"]:
            for k in STEUER_FELDER:
                c.pop(k, None)
    return p


def beschreibe_panel(p, maschine, ids, knopf_stufen=None, als_select=(), bib=None, readouts=None, syncs=None):
    """The panel `p` with the description fields on every control and section (a new dict; `p` stays untouched).
    The stage count of a control is read from the panel itself (the options of a selector, the labels of a stepped knob); `knopf_stufen` adds the
    stepped knobs without labels (knob number -> stage count). `als_select` lists the knob numbers whose stepped knob the housing draws as a
    select (a selector is always drawn so). `maschine` names the schema file (`rawline`, `lowline`, `takt`); `ids` is the knob table of the voice
    (knob number -> id) that the schema elements bind through their `knob_id`. `readouts` (knob number -> readout style, ADR 048) is written to the knob
    controls that name one; `syncs` (knob number -> param of its sync switch, ADR 048) is written to the `rate` knobs."""
    bib = bib or SB.bibliothek()
    readouts = readouts or {}
    syncs = syncs or {}
    knopf_stufen = knopf_stufen or {}
    neu = copy.deepcopy(p)
    sektionen = [s["id"] for s in neu["sections"]]
    fremd = sorted(set(bib.sektionen(maschine)) - set(sektionen))
    if fremd:
        raise SchemaFehler(f"{maschine}: the schema file has boxes the panel does not have: {fremd}")
    for i, s in enumerate(neu["sections"]):
        box = bib.box(maschine, s["id"])
        cs = []
        for c in s["controls"]:
            nr = int(c["bind"]["param"][1:])
            if c["type"] == "selector":
                stufen, anzeige = len(c["options"]), "select"
            elif c.get("scale", {}).get("labels"):
                stufen, anzeige = len(c["scale"]["labels"]), ("select" if nr in als_select else "knob")
            else:
                stufen, anzeige = knopf_stufen.get(nr, 0), "knob"
            el = box.element(ids[nr])
            if el is None:
                raise SchemaFehler(f"{maschine}.{s['id']} k{nr} ({ids[nr]}): the box schema '{box.schema.id}' has no such element")
            pruefe_element(c, nr, stufen, anzeige, el, f"{maschine}.{s['id']}")
            cs.append(beschreibe(c, nr, stufen, anzeige, el, readouts.get(nr) if c["type"] == "knob" else None, syncs.get(nr) if c["type"] == "knob" else None))
        s["controls"] = cs
        neu["sections"][i] = beschreibe_sektion(s, box)
    return neu


# ---- the generic path: a panel described with JSON only ---------------------------------------------------------------------------------------------------
def _stufen_und_anzeige(c, el):
    """(stage count, display) of a control as the generic path reads it: a selector holds its options, a switch has 2, a knob with scale labels has as many stages as
    labels (drawn as the element says), a knob without labels has the stages the stepped element says, anything else is continuous (0)."""
    if c["type"] == "selector":
        return len(c.get("options") or []), "select"
    if c["type"] == "switch":
        return 2, "knob"
    labels = (c.get("scale") or {}).get("labels")
    if labels:
        return len(labels), ("select" if el.get("display") == "select" else "knob")
    if el.get("kind") == "stages" and el.get("steps"):
        return el["steps"], el.get("display", "knob")
    return 0, "knob"


def beschreibe_generisch(p, graph, bib=None):
    """The panel `p` of graph `graph` with the description fields filled in from the box schemas its sections name: (a new dict, the findings).

    The contract (ADR 047, generic path): a section with `schema` is an instance of that schema (`Bibliothek.instanz`): the `boxes` entry of the machine file named like
    the graph when there is one, else the bare schema. An element binds to the control of the section whose `id` is the element's knob id. For every control with a
    `bind.param` the resolver adds, where the control does not carry the field itself: `steps` and `display` (from the control: options, labels, switch; from the element for a
    stepped knob without labels), `role`, `prio`, `short`, `note`; and to the section `role` (`play` when a control is) and `with`. What the panel says itself is never
    overwritten; a value that differs from the schema is a finding (`SCHEMA_FIELD`). The graph file and the knob numbers are not involved.

    The findings are (code, section id, control id or None, text): SCHEMA_UNKNOWN (the library has no such schema), SCHEMA_MISMATCH (the machine file assigns another
    schema to this section), SCHEMA_NONE (a section with controls but no `schema` in a panel that has them), SCHEMA_ELEMENT (a control the schema has no element for),
    SCHEMA_UNBOUND (an element no control binds: hide it in the instance), SCHEMA_DISAGREE (kind, display, stage count, label, format or unit of the control and the element
    differ), SCHEMA_FIELD (a field of a control, or the `role` or `with` of the section, differs from what the schema and the controls say), SCHEMA_PRIO (a play element of a bare schema has no `prio`)."""
    bib = bib or SB.bibliothek()
    neu = copy.deepcopy(p)
    probleme = []
    mit_schema = any("schema" in s for s in neu.get("sections", []))

    def melde(code, s, c, text):
        probleme.append((code, s["id"], c["id"] if c else None, text))

    for s in neu.get("sections", []):
        gebunden = [c for c in s.get("controls", []) if isinstance(c.get("bind"), dict) and isinstance(c["bind"].get("param"), str)]
        sid = s.get("schema")
        if sid is None:
            if gebunden and mit_schema:
                melde("SCHEMA_NONE", s, None, f"section `{s['id']}` has controls but no `schema`: every box is an instance of a box schema")
            continue
        box = bib.instanz(graph, s["id"], sid)
        if box is None:
            melde("SCHEMA_UNKNOWN", s, None, f"section `{s['id']}` names the schema `{sid}`, which the library does not have")
            continue
        if not box.passt:
            melde("SCHEMA_MISMATCH", s, None, f"section `{s['id']}` says `{sid}`, the library assigns `{box.schema.id}` to this box")
        gesehen = set()
        for i, c in enumerate(gebunden):
            el = box.element(c["id"])
            if el is None:
                melde("SCHEMA_ELEMENT", s, c, f"control `{c['id']}`: the schema `{box.schema.id}` of section `{s['id']}` has no element `{c['id']}`")
                continue
            gesehen.add(c["id"])
            stufen, anzeige = _stufen_und_anzeige(c, el)
            fehl = abweichungen(c, stufen, anzeige, el, label=box.instanz)
            if c["type"] == "selector" and el.get("kind") == "stages" and el.get("display") == "knob":
                fehl.append("a selector is always drawn as a select, the element says display knob")
            if fehl:
                melde("SCHEMA_DISAGREE", s, c, f"control `{c['id']}` and the schema element disagree: " + "; ".join(fehl))
            if el.get("role") == "play" and "prio" not in el:
                melde("SCHEMA_PRIO", s, c, f"element `{c['id']}` of `{box.schema.id}` is a play element without a `prio`: reference it through a derived schema")
            soll = beschreibe(c, 0, stufen, anzeige, el)
            for f in STEUER_FELDER:
                if f in c and f in soll and c[f] != soll[f]:
                    melde("SCHEMA_FIELD", s, c, f"control `{c['id']}`: `{f}` is {c[f]!r}, the schema says {soll[f]!r}")
                elif f not in c and f in soll:
                    c[f] = soll[f]
        for e in box.schema.elemente.values():
            if e["knob_id"] not in gesehen:
                melde("SCHEMA_UNBOUND", s, None, f"the schema `{box.schema.id}` has the element `{e['knob_id']}`, no control of section `{s['id']}` binds it")
        if "stepgrid" in s:   # a click matrix has one set of rows: every column must be the same stepped element
            zeilen = {((box.element(c["id"]) or {}).get("kind"), (box.element(c["id"]) or {}).get("steps")) for c in gebunden}
            if len(zeilen) != 1 or next(iter(zeilen))[0] != "stages":
                melde("SCHEMA_DISAGREE", s, None, f"section `{s['id']}` has a `stepgrid`: every element must be the same stepped element, found {sorted(zeilen, key=str)}")
        rolle = "play" if any(c.get("role") == "play" for c in s["controls"]) else "setup"
        if "role" not in s:
            s["role"] = rolle
        elif s["role"] != rolle:
            melde("SCHEMA_FIELD", s, None, f"section `{s['id']}`: `role` is {s['role']!r}, its controls say {rolle!r} (a section is play when one of its controls is)")
        if box.mit and "with" not in s:
            s["with"] = list(box.mit)
        elif box.instanz and "with" in s and s["with"] != list(box.mit):
            melde("SCHEMA_FIELD", s, None, f"section `{s['id']}`: `with` is {s['with']!r}, the machine file says {list(box.mit)!r}")
    return neu, probleme
