#!/usr/bin/env python3
"""Gives the instrument graphs that ignored the velocity their answer to it, behind a knob (law: velocity_law.py).

    python3 build_velocity.py            # writes the graphs in STAGES, and the knob on the panels and device documents
    python3 build_velocity.py --check    # exit 1 when a committed file differs from what this script writes

The script keeps every line of a graph as it is, appends the velocity nodes, puts them into the named signal inputs, names
the new last knob `Velocity` and gives the graph its `anfang` map. A second run changes nothing. A gain stands after the
last saturating or compressing stage and before delays and reverbs of a one voice graph (so the range is the whole range
and tails stay), and per voice before the first summing block of a polyphonic graph. Recipes get the same law and knob from
recipes/rezept_basis.py and recipes/build_recipes.py; their panels and documents are written here, so run this script after
build_recipes.py. `pad-jitter` is built from `juno-pad` and gets its knob from build_pad_jitter.py.

At the knob's start value 0 a graph renders bit for bit as without the law (tests/velocity.rs)."""
import json
import re
import sys
from pathlib import Path

import velocity_law as law

HERE = Path(__file__).resolve().parent
DOCS = HERE.parents[2] / "docs" / "presets" / "devices"
GAIN = "gain"


def tone(hz):
    return ("tone", hz)


# graph -> list of (stage, inputs): every named input gets the stage between its source and itself, in this order
STAGES = {
    "lead": [(GAIN, "pegel.a")],
    "hartsync-lead": [(GAIN, "pegel.a")],
    "ms20-goa-lead": [(GAIN, "pegel.a")],
    "diode-acid-bass": [(tone(500), "pegel.a"), (GAIN, "pegel.a")],
    "diode-goa-linie": [(GAIN, "pegel.a")],
    "hartsync-bass": [(tone(500), "pegel.a"), (GAIN, "pegel.a")],
    "ms20-bass": [(tone(500), "pegel.a"), (GAIN, "pegel.a")],
    "juno-pad": [(GAIN, "pegel.a")],
    "juno-pad-dyn": [(GAIN, "pegel.a")],
    "juno-pad-echo": [(GAIN, "pegel.a")],
    "juno-pad-hall": [(GAIN, "pegel.a")],
    "sem-pad": [(GAIN, "pegel.a")],
    "sem-house-akkord": [(GAIN, "pegel.a")],
    "hartsync-pad": [(GAIN, "pegel.a")],
    "formant-neuro-bass": [(tone(600), "pegel.a"), (GAIN, "pegel.a")],
    "mseg-neuro-bass": [(tone(500), "pegel.a"), (GAIN, "pegel.a")],
    "rueckkopplung": [(GAIN, "pegel.a")],
    "bassmusik": [(tone(500), "pegel_aus_x.a"), (GAIN, "pegel_aus_x.a")],
    "wavetable-chor": [(GAIN, "pegel_l.a", "pegel_r.a")],
    "wavetable-reese": [(tone(600), "pegel_l.a", "pegel_r.a"), (GAIN, "pegel_l.a", "pegel_r.a")],
    "wavetable-supersaw": [(GAIN, "pegel_l.a", "pegel_r.a")],
    "bass-wobble-mod": [(tone(600), "hall.l", "hall.r"), (GAIN, "hall.l", "hall.r")],
    "gated-hall-snare": [(tone(2500), "pegel_aus_l.a", "pegel_aus_r.a"), (GAIN, "pegel_aus_l.a", "pegel_aus_r.a")],
    # the string and the comb are linear: the velocity sits on what excites them, so a ringing note keeps its level
    "saite": [(tone(1500), "exc_lp.x"), (GAIN, "exc_lp.x")],
    "kamm-goa-zupf": [(tone(1500), "kamm.x"), (GAIN, "kamm.x")],
    "granular-pad": [(GAIN, "pegel_l.a", "pegel_r.a")],
    "granular-textur": [(GAIN, "pegel_l.a", "pegel_r.a")],
    # the drone's grains also sound from voices that never had a note: the velocity scales what goes into the grain buffer
    "granular-drone": [(GAIN, "korn.x")],
    "falter-demo": [(GAIN, "pegel.a")],
    "sampler-fairlight": [(GAIN, "pl.a", "pr.a")],
    "goa-blubber-lead": [(GAIN, "pegel.a")],
    "roehre-lead": [(GAIN, "pegel.a")],
    "saege-ladder": [(GAIN, "pegel_aus_x.a")],
    # FM graphs that sent the velocity to their operators only: the timbre followed it, the level did not
    "fm-lead": [(GAIN, "pegel.a")],
    "fm-bass": [(tone(500), "pegel.a"), (GAIN, "pegel.a")],
    "fm-epiano": [(GAIN, "pegel.a")],
    "fm-glocke": [(GAIN, "pegel.a")],
    # velocity on the filter only
    "bass-banddrive": [(GAIN, "pegel_aus_l.a", "pegel_aus_r.a")],
    # the click takes the gain a second time: a soft kick is rounder than a hard one
    "kick-synth": [(GAIN, "klick.b"), (GAIN, "pegel_aus_x.a")],
    # both had a velocity on one inner part only, too weak to hear as soft and hard. build_rumble.py and build_dub_siren.py
    # write the graph without the law: run this script after them
    "rumble-kick": [(GAIN, "trim.a")],
    # ahead of the delay send and the spring, so tails keep their level
    "dub-siren": [(GAIN, "voice.a")],
}


def array_lines(lines, key):
    """(first, end) of the one-per-line entries of the array `key`"""
    first = next(i for i, z in enumerate(lines) if z.strip() == f'"{key}": [') + 1
    end = next(i for i in range(first, len(lines)) if lines[i].strip() in ("]", "],"))
    return first, end


def entries(lines):
    return [json.loads(z.strip().rstrip(",")) for z in lines]


def strip(nodes, edges):
    """the graph without its velocity nodes"""
    into = {e["nach"]: e["von"] for e in edges}
    passed = {i["id"]: into.get(f"{i['id']}.a") for i in nodes if re.fullmatch(law.PREFIX + r"(mul|tone)\d+", i["id"])}

    def source(von):
        while von.split(".")[0] in passed:
            von = passed[von.split(".")[0]]
        return von

    def ours(name):
        return name.startswith(law.PREFIX)

    kept = [n for n in nodes if not ours(n["id"])]
    back = [{**e, "von": source(e["von"])} for e in edges if not ours(e["nach"].split(".")[0])]
    return kept, back


def next_knob(nodes):
    """the number after the last knob of a graph without the law"""
    return 1 + max((n["nr"] for n in nodes if n["art"] == "regler"), default=0)


def add_velocity(nodes, edges, stages, top=None):
    """the graph with the velocity law put into the inputs of `stages`; the knob takes the number after the last one"""
    note = next(n["id"] for n in nodes if n["art"] == "note")
    new_nodes, new_edges = law.gain_parts(note, top)
    new_nodes = [law.knob_node(next_knob(nodes))] + new_nodes
    if any(s != GAIN for s, *_ in stages):
        n, e = law.tilt_parts()
        new_nodes, new_edges = new_nodes + n, new_edges + e
    edges = [dict(e) for e in edges]
    count = {GAIN: 0, "tone": 0}
    for stage, *inputs in stages:
        for port in inputs:
            found = [e for e in edges if e["nach"] == port]
            assert len(found) == 1, f"{port}: {len(found)} edges"
            if stage == GAIN:
                count[GAIN] += 1
                n, e, out = law.gain_stage(count[GAIN], found[0]["von"])
            else:
                count["tone"] += 1
                n, e, out = law.tone_stage(count["tone"], found[0]["von"], stage[1])
            new_nodes += n
            new_edges += e
            found[0]["von"] = out
    return nodes + new_nodes, edges + [{"von": a, "nach": b} for a, b in new_edges]


def strip_graph(graph):
    """a graph (as parsed JSON) without the law, its knob and its `anfang` map"""
    nodes, edges = strip(graph["knoten"], graph["kanten"])
    names = {k: v for k, v in graph.get("regler_namen", {}).items() if v != law.KNOB}
    return {**{k: v for k, v in graph.items() if k != "anfang"}, "regler_namen": names, "knoten": nodes, "kanten": edges}


def with_law(graph, stages):
    """(a graph (as parsed JSON) with the law, the knob number)"""
    g = strip_graph(graph)
    nr = next_knob(g["knoten"])
    g["knoten"], g["kanten"] = add_velocity(g["knoten"], g["kanten"], stages, law.TOP.get(g.get("name")))
    g["regler_namen"] = {**g["regler_namen"], str(nr): law.KNOB}
    g["anfang"] = dict(law.ANFANG)
    return g, nr


def header(text, nr):
    """the graph file with knob `nr` named and the `anfang` map behind the knob names"""
    text = re.sub(r',\s*"\d+":\s*"' + law.KNOB + r'"(?=\s*\})', "", text)
    text = re.sub(r'\n\s*"anfang": \{[^}]*\},', "", text)
    at = text.index('"regler_namen"')
    close = text.index("}", at)
    text = text[:close] + f', "{nr}": "{law.KNOB}"' + text[close:]
    after = text.index("}", close) + 1
    assert text[after] == ",", "regler_namen must not be the last key"
    return text[: after + 1] + '\n  "anfang": ' + json.dumps(law.ANFANG) + "," + text[after + 1:]


def rewritten(text, name):
    lines = text.split("\n")
    if '"knoten": [' in text and lines[array_lines(lines, "knoten")[0]].strip() == "{":
        # a builder that writes one field per line (bau_modulation.schreibe): the same layout again
        graph, _ = with_law(json.loads(text), STAGES[name])
        return json.dumps(graph, indent=1, ensure_ascii=False) + "\n"
    nf, ne = array_lines(lines, "knoten")
    ef, ee = array_lines(lines, "kanten")
    old_nodes, old_edges = entries(lines[nf:ne]), entries(lines[ef:ee])
    plain_nodes, plain_edges = strip(old_nodes, old_edges)
    nr = next_knob(plain_nodes)
    nodes, edges = add_velocity(plain_nodes, plain_edges, STAGES[name], law.TOP.get(name))

    def block(entries_new, raw, parsed):
        keep = {json.dumps(p, sort_keys=True): z.rstrip().rstrip(",") for p, z in zip(parsed, raw)}
        pad = raw[0][: len(raw[0]) - len(raw[0].lstrip())]
        out = [keep.get(json.dumps(x, sort_keys=True), pad + json.dumps(x)) for x in entries_new]
        return [z + "," for z in out[:-1]] + out[-1:]

    lines[ef:ee] = block(edges, lines[ef:ee], old_edges)
    lines[nf:ne] = block(nodes, lines[nf:ne], old_nodes)
    return header("\n".join(lines), nr)


# ---- the knob on the panel: in the box where level or output sits
NOTE = "Velocity to level: 0 % as before the knob, 100 % soft notes quieter and hard ones a little louder"
HAND = ("knob", "fader", "selector", "switch", "lever", "xy")


def target(sections):
    """the box for the knob: the output box, else the amplifier box, else the first box that draws an envelope, else the last"""
    for sid in ("out", "output", "amp", "aenv", "env", "body", "play"):
        for s in sections:
            if s["id"] == sid:
                return s
    return next((s for s in sections if any(c.get("type") == "huelle" for c in s["controls"])), sections[-1])


def control(section, nr):
    c = {"id": "velocity", "type": "knob", "label": law.KNOB, "bind": {"param": f"k{nr}"}, "format": "percent", "default": 0, "note": NOTE}
    knobs = [x for x in section["controls"] if x.get("type") in HAND]
    if knobs and section.get("cols", 1) > 1 and all(x.get("span") == section.get("cols") for x in knobs):
        c["span"] = section["cols"]
    return c


def anchor(controls):
    """the index after which the knob goes: the last control a hand drives, else the last one that is no text"""
    for kinds in (lambda c: c.get("type") in HAND, lambda c: c.get("type") != "label"):
        hits = [i for i, c in enumerate(controls) if kinds(c)]
        if hits:
            return hits[-1]
    return len(controls) - 1


def panel_add(panel, nr):
    """puts the knob into a panel (as parsed JSON), in place"""
    s = target(panel["sections"])
    s["controls"].insert(anchor(s["controls"]) + 1, control(s, nr))


def panel_remove(panel):
    for s in panel["sections"]:
        s["controls"] = [c for c in s["controls"] if c.get("id") != "velocity" or c.get("label") != law.KNOB]


def spans(text, bracket):
    """[(object, start, end)] of the objects of the JSON array that opens at `bracket`"""
    decoder, at, out = json.JSONDecoder(), bracket + 1, []
    while True:
        while text[at] in " \t\r\n,":
            at += 1
        if text[at] == "]":
            return out
        obj, end = decoder.raw_decode(text, at)
        out.append((obj, at, end))
        at = end


def panel_text(text, nr):
    """the panel file with the knob, every other character as it was"""
    panel = json.loads(text)
    bound = [c for s in panel["sections"] for c in s["controls"] if (c.get("bind") or {}).get("param") == f"k{nr}"]
    if bound:
        assert bound[0].get("label") == law.KNOB, f"{panel['geraet']}: k{nr} is taken by {bound[0].get('label')}"
        return text
    sections = spans(text, text.index("[", text.index('"sections"')))
    wanted = target(panel["sections"])
    start = next(a for s, a, _ in sections if s["id"] == wanted["id"])
    controls = spans(text, text.index("[", text.index('"controls"', start)))
    _, a, end = controls[anchor([c for c, _, _ in controls])]
    line = text.rfind("\n", 0, a) + 1
    pad = text[line:a] if not text[line:a].strip() else "      "
    return text[:end] + ",\n" + pad + json.dumps(control(wanted, nr), ensure_ascii=False) + text[end:]


# ---- the device document
def sentence(nr, darker, top=None):
    boost = law.boost_db(top)
    hard = (f"127 about {boost:.0f} dB louder" if boost >= 1.5 else
            f"127 about {boost:.1f} dB louder (its level leaves no more room)" if boost >= 0.25 else
            "127 as loud as velocity 100 (its level leaves no room above)")
    return (f"The knob `{law.KNOB}` (knob {nr}) makes this instrument answer to the velocity: at 100 %, velocity 40 is about 12 dB "
            f"softer than velocity 100 and {hard}{', soft notes are also a little darker' if darker else ''}. At 0 % "
            "it sounds as it did before the knob existed. A freshly placed instrument starts at 100 %, what was saved before stays at 0 %.")


def documented(text, nr, darker, top=None):
    """the device document: the paragraph under its "Play notes" (else "Knobs") heading, the knob in the knob table and in the count"""
    mine = f"The knob `{law.KNOB}` (knob "
    lines = [z for z in text.split("\n")]
    old = next((i for i, z in enumerate(lines) if z.startswith(mine)), None)
    if old is None:
        headings = [(i, z) for i, z in enumerate(lines) if z.startswith("## ")]
        at = next((i for word in ("Play notes", "Knobs") for i, z in headings if word in z), None)
        if at is None:
            return text
        lines[at + 1:at + 1] = ["", sentence(nr, darker, top)]
    else:
        lines[old] = sentence(nr, darker, top)
    head = next((i for i, z in enumerate(lines) if z.startswith("| knob | control | module | range / unit | display |")), None)
    if head is not None and not any(z.startswith(f"| {nr} | {law.KNOB} |") for z in lines):
        end = next((i for i in range(head, len(lines)) if not lines[i].startswith("|")), len(lines))
        lines[end:end] = [f"| {nr} | {law.KNOB} | level | 0 .. 100 % | percent |"]
    return "\n".join(lines).replace(f"{nr - 1} knobs)", f"{nr} knobs)", 1)


def graphs_with_law():
    """[(name, knob number, whether soft notes get darker, ceiling or None)] of every committed graph that carries the law"""
    out = []
    for folder in (HERE / "demos", HERE / "demos" / "recipes"):
        for path in sorted(folder.glob("*.json")):
            g = json.loads(path.read_text(encoding="utf-8"))
            nodes = {n["id"]: n for n in g.get("knoten", [])} if isinstance(g, dict) else {}
            if law.AMOUNT in nodes:
                out.append((path.stem, nodes[law.AMOUNT]["nr"], "vlaw_tilt" in nodes, nodes.get("vlaw_top", {}).get("knie")))
    return out


def main(only=None):
    check = "--check" in sys.argv[1:]
    differs, undocumented = [], []

    def write(path, make):
        text = path.read_text(encoding="utf-8")
        new = make(text)
        if new != text:
            differs.append(path.name)
            if not check:
                path.write_text(new, encoding="utf-8")
        return new

    for name in STAGES:
        if only is None or name in only:
            write(HERE / "demos" / f"{name}.json", lambda t: rewritten(t, name))
    for name, nr, darker, top in graphs_with_law():
        if only is not None and name not in only:
            continue
        write(HERE / "paneele" / f"{name}.json", lambda t: panel_text(t, nr))
        doc = DOCS / f"GERAET-{name}.md"
        if doc.is_file() and f"(knob {nr})" not in write(doc, lambda t: documented(t, nr, darker, top)):
            undocumented.append(doc.name)
    print(f"{len(differs)} files {'differ' if check else 'written'}: {' '.join(differs)}")
    if undocumented:
        print(f"without the velocity paragraph: {', '.join(undocumented)}")
    if only is None:
        sys.exit(1 if check and differs else 0)


if __name__ == "__main__":
    main()
