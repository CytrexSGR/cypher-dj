#!/usr/bin/env python3
"""Generates what the studio has for every genre, from the one genre source and the catalogue.

    genre_cards.py             write djk/ui/presets/genre_stock.json, the djk-craft references/studio-stock.md and the pointer lines of
                               the genre cards
    genre_cards.py --pruefen   exit 1 when one of them is stale, 2 on a source error (a genre without a sound or a source, a named id,
                               graph or card that does not exist, stock text inside the cards), 0 when everything is current

Source (kept by hand): djk/ui/presets/genres.json (genre -> sound types, where each comes from, which cards, which mix curve).
Read, never copied: vokabular.json (the genre and sound words), kategorien.json (graph suitability, written by eignung_build.py), the factory
presets, the starter kits, mischung_ziele.json (mix curves), hoerbank_phrasen.json (listening tempo) and the djk-craft cards.
Generated: genre_stock.json (read by the page server: presets_suchen {by_role: true}), references/studio-stock.md (the whole file, one
section per genre) and in the card files (references/genres.md and its siblings genres-*.md) the lines that start with "Studio stock
(generated):", nothing else: the cards are hand text and each file stays short enough for one read. Only factory content goes in, so every machine generates the same; the user's own presets, the
installed kits and the listening verdicts are added by the page server when it answers.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SELF = "djk/tools/genre_cards.py"
SOURCE = "djk/ui/presets/genres.json"
STOCK = "djk/ui/presets/genre_stock.json"
VOCABULARY = "djk/ui/presets/vokabular.json"
FACTORY = "djk/ui/presets/factory"
PHRASES = "djk/ui/presets/hoerbank_phrasen.json"
CATALOGUE = "djk/instruments/modular_dsp/kategorien.json"
NO_GRAPH = "djk/instruments/modular_dsp/eignung_ohne_graph.json"
DEVICES = "djk/instruments/modular_dsp/geraete.json"
RECIPES = "djk/instruments/modular_dsp/recipes/RECIPES.md"
MIX = "djk/hand/mischung_ziele.json"
KITS = "djk/starter/kits.json"
# the skills sit under docs/veroeffentlichung/public/ in the work repository and at skills/ in the public export
SKILLS = ("docs/veroeffentlichung/public/skills/djk-craft", "skills/djk-craft")

SHOW_PRESETS = 3
SHOW_GRAPHS = 4
ABLE_GRAPHS = 4
UNTAGGED = 3
CARD_HEAD = re.compile(r"^## ([A-Z]{1,2}\d+):", re.M)
PRESET_ID = re.compile(r"\bwerk:[a-z0-9]+/[a-z0-9-]+")
GRAPH_NAMES = re.compile(r"\bgraphs?\s+((?:`[a-z0-9-]+`(?:,\s*|\s+and\s+|\s+or\s+)?)+)")
QUOTED = re.compile(r"`([a-z0-9]+(?:-[a-z0-9]+)+)`")
STOCK_DOC = "studio-stock.md"
POINTER_HEAD = "Studio stock (generated):"
POINTER = re.compile(rf"\n*^{re.escape(POINTER_HEAD)}[^\n]*$", re.M)
STRAY = re.compile(r"<!-- genre-stock|^#+ Studio stock", re.M)
# the two files of the skill that map a genre to its card by name
MAPPING = ("SKILL.md", "pairings.md")


def skill_folder(root: Path) -> Path:
    for s in SKILLS:
        if (root / s).is_dir():
            return root / s
    raise FileNotFoundError(f"no djk-craft skill folder below {root}")


def read_json(root: Path, rel: str):
    return json.loads((root / rel).read_text(encoding="utf8"))


def factory_presets(root: Path) -> dict[str, dict]:
    """register id -> preset file, for every factory preset"""
    out = {}
    for f in sorted((root / FACTORY).glob("*/*.preset.json")):
        p = json.loads(f.read_text(encoding="utf8"))
        out[f"werk:{p['geraet']}/{f.name[: -len('.preset.json')]}"] = p
    return out


@dataclass
class Sources:
    root: Path
    source: dict
    vocabulary: dict
    catalogue: dict
    no_graph: dict
    presets: dict[str, dict]
    kits: list
    curves: set[str]
    phrases: dict
    cards: dict[str, str]          # card id -> reference file name
    recipes: set[str]
    graphs: set[str]               # every graph name a card may use (instruments and effects)
    card_files: dict[str, str]     # genre card file name (genres.md first) -> text as it is on disk
    skill_texts: dict[str, str]    # file name -> hand text (without the generated lines; the generated stock file is not read)


def is_card_file(name: str) -> bool:
    return name == "genres.md" or (name.startswith("genres-") and name.endswith(".md"))


def hand_text(text: str) -> str:
    return POINTER.sub("", text)


def load(root: Path) -> Sources:
    skill = skill_folder(root)
    files = sorted([*skill.glob("*.md"), *(skill / "references").glob("*.md")])
    texts = {f.name: f.read_text(encoding="utf8") for f in files if f.name != STOCK_DOC}
    cards = {m: name for name, t in texts.items() for m in CARD_HEAD.findall(t)}
    catalogue = read_json(root, CATALOGUE)
    devices = read_json(root, DEVICES) if (root / DEVICES).exists() else []
    graphs = set(catalogue) | {e["name"] for e in devices} | {f.stem for f in (root / Path(CATALOGUE).parent / "demos").glob("*.json")}
    return Sources(
        root=root,
        source=read_json(root, SOURCE),
        vocabulary=read_json(root, VOCABULARY)["inhalt"],
        catalogue=catalogue,
        no_graph=read_json(root, NO_GRAPH),
        presets=factory_presets(root),
        kits=read_json(root, KITS),
        curves=set(read_json(root, MIX)["ziele"]),
        phrases=read_json(root, PHRASES)["genres"],
        cards=cards,
        recipes=set(re.findall(r"^### ([a-z]+\.[a-z_]+):", (root / RECIPES).read_text(encoding="utf8"), re.M)),
        graphs=graphs,
        card_files={n: texts[n] for n in ["genres.md", *sorted(n for n in texts if is_card_file(n) and n != "genres.md")]},
        skill_texts={n: hand_text(t) for n, t in texts.items()},
    )


# ---------------------------------------------------------------- source checks


def source_resolves(q: Sources, ref: str) -> bool:
    if ref.startswith("recipe:"):
        return ref[len("recipe:"):] in q.recipes
    return ref in q.source.get("sources", {}) or ref in q.cards


def check_source(q: Sources) -> list[str]:
    err: list[str] = []
    s = q.source
    voc_genres = q.vocabulary["genre"]
    pairs = [f"{a}.{u}" for a, us in q.vocabulary["familien"]["instrument"].items() for u in us]
    listed = [x for sounds in s.get("roles", {}).values() for x in sounds]
    err += [f"roles: {x} is not an instrument sound of the vocabulary" for x in listed if x not in pairs]
    err += [f"roles: {x} is in no role" for x in pairs if x not in listed]
    err += [f"roles: {x} is in more than one role" for x in set(listed) if listed.count(x) > 1]
    genres = s.get("genres", {})
    err += [f"genre {g} is missing" for g in voc_genres if g not in genres]
    err += [f"genre {g} is not a genre of the vocabulary" for g in genres if g not in voc_genres]
    claimed: dict[str, str] = {}
    for g, e in genres.items():
        extra = set(e) - {"label", "cards", "mix", "sounds", "no_word"}
        if extra:
            err.append(f"{g}: unknown fields {sorted(extra)}")
        if not isinstance(e.get("label"), str) or not e["label"]:
            err.append(f"{g}: label is missing")
        for c in e.get("cards", []):
            if not is_card_file(q.cards.get(c, "")):
                err.append(f"{g}: card {c} is not a card of genres.md or genres-*.md")
            if claimed.setdefault(c, g) != g:
                err.append(f"{g}: card {c} is already claimed by {claimed[c]}")
        mix = e.get("mix") or {}
        if mix.get("target") not in q.curves:
            err.append(f"{g}: mix target {mix.get('target')!r} is no curve of {MIX}")
        if not isinstance(mix.get("own"), bool):
            err.append(f"{g}: mix.own must be true or false")
        sounds = e.get("sounds") or {}
        if not sounds:
            err.append(f"{g}: no sounds, so the genre has no source")
        for sound, v in sounds.items():
            if sound not in listed:
                err.append(f"{g}: {sound} is not an instrument sound of the vocabulary")
            ref = v.get("from")
            if not isinstance(ref, str) or not ref:
                err.append(f"{g}: {sound} has no source (from)")
            elif not source_resolves(q, ref):
                err.append(f"{g}: {sound} names the source {ref!r}, which does not exist")
            a = v.get("archetypes", [])
            if not isinstance(a, list) or any(not isinstance(x, str) or not x for x in a):
                err.append(f"{g}: {sound} archetypes must be a list of names")
            if set(v) - {"from", "archetypes"}:
                err.append(f"{g}: {sound} has unknown fields {sorted(set(v) - {'from', 'archetypes'})}")
    return err + check_graphs(q) + check_texts(q)


def check_graphs(q: Sources) -> list[str]:
    err = [f"{KITS}: kit {k['name']}: graph {k['graph']} does not exist" for k in q.kits if k["graph"] not in q.graphs]
    return err + [f"preset {i}: graph {p['graph']} does not exist" for i, p in q.presets.items() if p.get("graph") and p["graph"] not in q.graphs]


def check_texts(q: Sources) -> list[str]:
    """Every id the hand text names exists, and the genre to card mapping of the skill agrees with the source."""
    err: list[str] = []
    err += [f"{name}: generated stock text inside the cards (it belongs into {STOCK_DOC}): remove it"
            for name, text in q.card_files.items() if STRAY.search(text)]
    heads = [c for t in q.card_files.values() for c in CARD_HEAD.findall(t)]
    err += [f"card {c} is written twice in {' and '.join(q.card_files)}" for c in sorted(set(heads)) if heads.count(c) > 1]
    families = {n.split("-")[0] for n in q.graphs if "-" in n}
    sounds = {i.split("/", 1)[1][len(p["graph"]) + 1:] for i, p in q.presets.items() if p.get("graph") and i.split("/", 1)[1].startswith(p["graph"] + "-")}
    for name, text in q.skill_texts.items():
        err += [f"{name}: preset {i} does not exist" for i in PRESET_ID.findall(text) if i not in q.presets]
        named = {x for x in QUOTED.findall(text) if x.split("-")[0] in families and x not in sounds}   # `dub-shout` is a sound of a device, not a graph
        for run in GRAPH_NAMES.findall(text):
            named |= set(re.findall(r"`([a-z0-9-]+)`", run))
        err += [f"{name}: graph {x} does not exist" for x in sorted(named - q.graphs)]
    labels = {e["label"].lower(): e["cards"] for e in q.source.get("genres", {}).values() if e.get("cards") and e.get("label")}
    sentence = re.compile(rf"(?<![a-z])({'|'.join(map(re.escape, sorted(labels, key=len, reverse=True)))}) is (G\d+)", re.I)
    for name in MAPPING:
        text = q.skill_texts.get(name, "")
        err += [f"{name}: card {c} does not exist" for c in sorted(set(re.findall(r"\bG\d+\b", text))) if c not in q.cards]
        said = [(label.lower(), card) for label, card in sentence.findall(text)]
        for names, card in re.findall(r"^\| ([^|\n]+?) \| (G\d+) \|$", text, re.M):
            said += [(re.sub(r"\s*\([^)]*\)", "", n).strip().lower(), card) for n in names.split(",")]
        err += [f"{name}: {label} is {card}, the source gives it {', '.join(labels[label])}"
                for label, card in said if label in labels and card in q.cards and card not in labels[label]]
    return err


# ---------------------------------------------------------------- the stock


def fit(q: Sources, graph: str | None, device: str, genre: str) -> int:
    """0 strong, 1 usable, 2 no claim; a preset without a graph takes the profile of its device (rb338)"""
    e = q.catalogue.get(graph, {}).get("eignung") if graph else q.no_graph.get(device)
    g = (e or {}).get("genre", {})
    return 0 if genre in g.get("stark", []) else 1 if genre in g.get("brauchbar", []) else 2


def pair_of(p: dict) -> str:
    return f"{p['beschreibung']['art']}.{p['beschreibung']['unterart']}"


def ranked(q: Sources, genre: str, sounds: list[str], ids: list[str]) -> list[str]:
    """Factory presets for a role: per sound ordered by graph fit, then the genre being the preset's first tag, then name; the sounds take turns."""
    def key(i: str):
        p = q.presets[i]
        tags = p["beschreibung"]["genre"]
        return (fit(q, p.get("graph"), p["geraet"], genre), 0 if tags[:1] == [genre] else 1, p["name"].lower(), i)

    queues = [sorted((i for i in ids if pair_of(q.presets[i]) == s), key=key) for s in sounds]
    out: list[str] = []
    for n in range(max((len(x) for x in queues), default=0)):
        out += [x[n] for x in queues if n < len(x)]
    return out


def graph_lists(q: Sources, genre: str, sounds: list[str], role: list[str]) -> tuple[dict, list[str]]:
    """The graphs that make one of `sounds`: first the role's own graphs (every claim is a sound of the role), then the broad synths."""
    def order(name: str):
        kann = set(q.catalogue[name]["eignung"]["kann"])
        return (not kann <= set(role), -len(kann & set(sounds)), len(kann), name)

    can = sorted((n for n, k in q.catalogue.items() if set(k["eignung"]["kann"]) & set(sounds)), key=order)
    graphs = {"strong": [n for n in can if fit(q, n, "", genre) == 0], "usable": [n for n in can if fit(q, n, "", genre) == 1]}
    able = [] if graphs["strong"] or graphs["usable"] else can[:ABLE_GRAPHS]
    return graphs, able


def card_section(text: str, card: str) -> str:
    m = re.search(rf"^## {card}:.*?(?=^## |\Z)", text, re.M | re.S)
    return m.group(0) if m else ""


def card_blocks(q: Sources, card: str) -> int:
    return card_section(q.skill_texts[q.cards[card]], card).count("```strudel")


def build_stock(q: Sources) -> dict:
    # by the art of the description, not by the device type: an effect graph is stored as a baukasten instrument preset
    instruments = [i for i, p in q.presets.items() if p["beschreibung"]["art"] in q.vocabulary["familien"]["instrument"]]
    with_preset = {pair_of(q.presets[i]) for i in instruments}
    with_graph = {p for k in q.catalogue.values() for p in k["eignung"]["kann"]}
    out = {}
    for g in q.vocabulary["genre"]:
        e = q.source["genres"][g]
        tagged = [i for i in instruments if g in q.presets[i]["beschreibung"]["genre"]]
        roles = []
        for role, members in q.source["roles"].items():
            sounds = [s for s in e["sounds"] if s in members]
            others = [m for m in members if m not in sounds]
            # everything tagged for the genre shows up in its role: the listed sounds first, then what else is tagged
            presets = ranked(q, g, sounds, tagged) + ranked(q, g, others, tagged)
            if not sounds and not presets:
                continue
            graphs, able = graph_lists(q, g, sounds or members, members)
            untagged = [] if presets else ranked(q, g, sounds, [i for i in instruments if i not in tagged])[:UNTAGGED]
            roles.append({"role": role, "sounds": sounds, "graphs": graphs, "able": able if sounds else [], "presets": presets, "untagged": untagged})
        effects: dict[str, list[str]] = {}
        for i, p in q.presets.items():
            if p["beschreibung"]["art"] in q.vocabulary["familien"]["effekt"] and g in p["beschreibung"]["genre"]:
                effects.setdefault(p["beschreibung"]["art"], []).append(i)
        kits = [{"name": k["name"], "graph": k["graph"], "fit": ("strong", "usable", "none")[fit(q, k["graph"], "", g)]} for k in q.kits]
        phrase = q.phrases.get(g)
        entry = {
            "label": e["label"],
            "cards": e["cards"],
            "patterns": {c: card_blocks(q, c) for c in e["cards"]},
            "phrase_bpm": round(phrase["bpm"]) if phrase else None,
            "mix": e["mix"],
            "kits": kits,
            "roles": roles,
            "effects": {a: sorted(effects[a]) for a in sorted(effects)},
            "judgement": [s for s, v in e["sounds"].items() if v["from"] == "judgement"],
        }
        tagged_sounds = {pair_of(q.presets[i]) for i in tagged}
        entry["no_graph"] = [s for s in e["sounds"] if s not in with_graph]
        entry["no_preset"] = [s for s in e["sounds"] if s not in with_preset]
        entry["untagged_sounds"] = [s for s in e["sounds"] if s in with_preset and s not in tagged_sounds]
        entry["gaps"] = fixed_gaps(entry, len(e["sounds"]))
        out[g] = entry
    return out


def fixed_gaps(entry: dict, sounds: int) -> list[str]:
    """The gaps no preset of the user can close; what is missing among the presets each reader computes over what it sees."""
    out = []
    if not entry["cards"]:
        out.append("no hand-written genre card")
    if not entry["mix"]["own"]:
        out.append(f"no mix curve of its own (nearest: {entry['mix']['target']})")
    if entry["judgement"]:
        out.append(f"{len(entry['judgement'])} of {sounds} sounds rest on own judgement only: {', '.join(entry['judgement'])}")
    return out


def open_points(e: dict) -> list[str]:
    """Factory view of what is missing, for the card section."""
    empty = [r["role"] for r in e["roles"] if not r["presets"]]
    lists = (("roles without a factory preset tagged for it", empty), ("no graph can make", e["no_graph"]), ("no factory preset in any genre", e["no_preset"]),
             ("sounds with factory presets, none of them tagged for this genre", e["untagged_sounds"]))
    return [f"{what}: {', '.join(names)}" for what, names in lists if names] + e["gaps"]


def stock_text(stock: dict, roles: dict) -> str:
    """One line per role and field so that the file stays readable and a diff shows what moved."""
    j = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))
    about = f"GENERATED by {SELF} from {SOURCE}, the graph catalogue, the factory presets and the starter kits. Do not edit; change the source and run the script."
    lines = ["{", f' "_zweck": {j(about)},', f' "roles": {j(roles)},', ' "genres": {']
    for n, (g, e) in enumerate(stock.items()):
        lines.append(f"  {j(g)}: {{")
        for k in ("label", "cards", "patterns", "phrase_bpm", "mix", "kits", "effects", "judgement", "no_graph", "no_preset", "untagged_sounds", "gaps"):
            lines.append(f"   {j(k)}: {j(e[k])},")
        lines.append('   "roles": [')
        lines += [f"    {j(r)}{',' if i < len(e['roles']) - 1 else ''}" for i, r in enumerate(e["roles"])]
        lines.append("   ]")
        lines.append("  }" + ("," if n < len(stock) - 1 else ""))
    lines += [" }", "}", ""]
    return "\n".join(lines)


# ---------------------------------------------------------------- the stock file and the pointer lines


def some(names: list[str], shown: int) -> str:
    text = ", ".join(f"`{n}`" for n in names[:shown])
    return text + (f" (+{len(names) - shown})" if len(names) > shown else "")


def role_line(r: dict) -> str:
    parts = []
    g = r["graphs"]
    if g["strong"]:
        parts.append(f"graphs strong {some(g['strong'], SHOW_GRAPHS)}")
    if g["usable"]:
        parts.append(f"{'' if g['strong'] else 'graphs '}usable {some(g['usable'], SHOW_GRAPHS)}")
    if not g["strong"] and not g["usable"]:
        parts.append(f"no graph claims the genre, can play it: {some(r['able'], ABLE_GRAPHS)}" if r["able"] else "no graph")
    if r["presets"]:
        parts.append(f"presets {some(r['presets'], SHOW_PRESETS)}")
    elif r["untagged"]:
        parts.append(f"no tagged preset, untagged: {some(r['untagged'], UNTAGGED)}")
    else:
        parts.append("no preset")
    return f"- **{r['role']}** ({', '.join(r['sounds']) or 'not a listed need'}): {'; '.join(parts)}"


def section(genre: str, e: dict, files: dict[str, str]) -> str:
    patterns = [f"`{files[c]}` {c} ({n} block{'s' if n != 1 else ''})" for c, n in e["patterns"].items()]
    if e["phrase_bpm"]:
        patterns.append(f"listening-bench phrases at {e['phrase_bpm']} BPM")
    mix = e["mix"]
    kits = []
    for k in e["kits"]:
        claim = "no genre claim" if k["fit"] == "none" else k["fit"]
        kits.append(f"`{k['name']}` ({k['graph']}, {claim})")
    lines = [
        f"## {e['label']}",
        "",
        f"- Mix target: `mischung {{ziel: \"{mix['target']}\"}}`{'' if mix['own'] else ' (nearest curve, none of its own)'}. Patterns: {', '.join(patterns) or 'none'}.",
        f"- Starter kits: {', '.join(kits)}.",
        *(role_line(r) for r in e["roles"]),
    ]
    if e["effects"]:
        lines.append(f"- Effect presets tagged for it: {', '.join(f'{a} {len(ids)}' for a, ids in e['effects'].items())}.")
    still_open = open_points(e)
    lines += [f"- Open: {'; '.join(still_open) if still_open else 'nothing'}.",
              f"- Your own presets, installed kits and listening verdicts on top: `presets_suchen {{genre: [\"{genre}\"], by_role: true}}`."]
    return "\n".join(lines)


def stock_doc(stock: dict, files: dict[str, str]) -> str:
    """references/studio-stock.md, a generated file as a whole."""
    head = ["# Studio stock per genre", "",
            f"Generated by {SELF} from {SOURCE}: do not edit. One section per genre, named after it: graphs and factory presets per role,",
            "kits, mix target and what is missing. How the genre is played is in its cards (the file is named with each); a genre without",
            "a card takes the groove of the nearest card."]
    return "\n".join(head + [x for g, e in stock.items() for x in ("", section(g, e, files))]) + "\n"


def pointer(label: str) -> str:
    return f'{POINTER_HEAD} section "{label}" of `{STOCK_DOC}` (graphs, presets, kits, mix target, gaps).'


def with_pointer(part: str, line: str | None) -> str:
    """One part of the cards (the text before the first heading, or one section) with exactly `line` as its generated line, or none.
    A right line stays where it stands; anything else that starts like a generated line is taken out and `line` goes to the end."""
    if [z for z in part.splitlines() if z.startswith(POINTER_HEAD)] == ([line] if line else []):
        return part
    part = POINTER.sub("", part)
    if not line:
        return part
    body = part.rstrip("\n")
    return f"{body}\n\n{line}{part[len(body):]}"


def render_cards(text: str, stock: dict, main_file: bool = True) -> str:
    """The pointer lines are the only generated text of the cards: one in every card of a genre, and before the first card of genres.md
    (`main_file`) one that names the genres without a card. No other line is touched."""
    wanted = {c: pointer(e["label"]) for e in stock.values() for c in e["cards"]}
    without = ", ".join(f'"{e["label"]}"' for e in stock.values() if not e["cards"]) if main_file else ""
    nocard = (f"{POINTER_HEAD} no card yet for {without}: take the groove from the nearest card and the sounds from their sections of "
              f"`{STOCK_DOC}`.") if without else None
    parts = re.split(r"(?m)^(?=## )", text)
    for n, part in enumerate(parts):
        m = CARD_HEAD.match(part)
        parts[n] = with_pointer(part, wanted.get(m.group(1)) if m else nocard if n == 0 else None)
    return "".join(parts)


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pruefen", action="store_true", help="fail when a generated file is stale")
    ap.add_argument("--root", type=Path, default=REPO, help="repository root (default: the one of this script)")
    a = ap.parse_args(argv)
    try:
        q = load(a.root)
        errors = check_source(q)
    except (OSError, ValueError, KeyError) as x:
        errors = [f"cannot read the sources: {type(x).__name__}: {x}"]
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 2
    stock = build_stock(q)
    refs = skill_folder(a.root) / "references"
    wanted = {a.root / STOCK: stock_text(stock, q.source["roles"]), refs / STOCK_DOC: stock_doc(stock, q.cards),
              **{refs / n: render_cards(text, stock, n == "genres.md") for n, text in q.card_files.items()}}
    stale = [p for p, text in wanted.items() if not p.exists() or p.read_text(encoding="utf8") != text]
    if a.pruefen:
        if stale:
            print(f"stale: {', '.join(p.relative_to(a.root).as_posix() for p in stale)}: run python3 {SELF}", file=sys.stderr)
            return 1
        return 0
    for p in stale:
        p.write_text(wanted[p], encoding="utf8")
    print(f"genre stock: {len(stock)} genres, {len(stale)} file(s) written")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
