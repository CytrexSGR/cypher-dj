#!/usr/bin/env python3
"""Derives the suitability profile ("eignung") of every instrument graph and writes it into kategorien.json.

    eignung_build.py            rewrite the `eignung` field of every entry of djk/instruments/modular_dsp/kategorien.json
    eignung_build.py --pruefen  exit 1 when the file on disk differs from what the sources derive (a stale file), 2 on a source error

One entry per graph, one source of truth. The profile answers "what is this graph good for": which roles (`arten`, vocabulary arts), which
sub-types it can deliver (`kann`, `art.unterart` pairs), which genres it is strong or usable in (`genre`) and what it is NOT for (`nicht_fuer`).
It is derived, not typed:

  1. the graph name (the 46 recipe graphs are exactly one sub-type each: `bass-reese` is bass.reese),
  2. the category, principle, tags and one-line text of kategorien.json,
  3. the sentences of the device document (docs/presets/devices/GERAET-<graph>.md: "What it is", "What it is for", "Typical uses"),
  4. the factory presets that run on the graph (djk/ui/presets/factory/modular: art, unterart and genre of each one: evidence by existence),
  5. the genre archetypes of the genre source (djk/ui/presets/genres.json: the sounds of a genre that carry `archetypes`) for the
     usable-in-genre axis,
  6. the hand table eignung_hand.json, which wins over everything: corrections, `nicht_fuer` and anything the sentences cannot say.

`quelle` lists which of these sources spoke for the entry (name, text, doc, presets, archetypen, hand). The ear later overrides the rule: a
hand entry with `quelle: ["gemessen"]` (a verdict of the listening bench) beats a derived one.
Instruments that are not a graph (rb338, surge, kits, sampler) are profiled by hand in eignung_ohne_graph.json and only validated here.
Vocabulary words are checked against djk/ui/presets/vokabular.json: a word that is not in it is an error, never silently dropped.
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import os
import re
import sys

HIER = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HIER))
MOD = os.path.join(REPO, "djk", "instruments", "modular_dsp")
KATEGORIEN = os.path.join(MOD, "kategorien.json")
GERAETE = os.path.join(MOD, "geraete.json")
HAND = os.path.join(MOD, "eignung_hand.json")
OHNE_GRAPH = os.path.join(MOD, "eignung_ohne_graph.json")
GENRES = os.path.join(REPO, "djk", "ui", "presets", "genres.json")
VOKABULAR = os.path.join(REPO, "djk", "ui", "presets", "vokabular.json")
WERK = os.path.join(REPO, "djk", "ui", "presets", "factory", "modular")

QUELLEN = ("name", "text", "doc", "presets", "archetypen", "hand", "gemessen")

# category of kategorien.json -> the vocabulary arts a graph of that category plays by default
KATEGORIE_ARTEN = {"bass": ["bass"], "lead": ["lead"], "pad": ["pad"], "keys": ["keys"], "drums": ["drums"], "textur": ["fx"], "sampler": []}
# name prefix of a recipe graph -> vocabulary art (recipe graphs are exactly one sub-type: <art>-<unterart>)
PRAEFIX_ART = {"bass": "bass", "lead": "lead", "pad": "pad", "keys": "keys", "pluck": "pluck", "drums": "drums", "percussion": "percussion", "fx": "fx"}

# words of a sentence -> (art, unterart). Matched inside the arts the graph plays; a word matches whole words only.
WOERTER: list[tuple[str, str, str]] = [
    (r"supersaws?|super saw", "lead", "supersaw"), (r"acid|303", "lead", "acid"), (r"hard[- ]?sync|sync lead|screaming sync", "lead", "sync"),
    (r"\barp\b|arpeggio", "lead", "arp"), (r"mono lead|solo lead", "lead", "mono"), (r"brass|poly lead", "lead", "poly"), (r"\bfm lead", "lead", "fm"),
    (r"\bsub\b|sub bass", "bass", "sub"), (r"reese|neuro", "bass", "reese"), (r"acid|303|squelch", "bass", "acid"), (r"fm bass", "bass", "fm"),
    (r"wobble|dubstep", "bass", "wobble"), (r"rolling", "bass", "rolling"), (r"plucked bass|pluck bass", "bass", "pluck"),
    (r"strings?|string section|ensemble", "pad", "strings"), (r"choir|vowel|vocal", "pad", "choir"), (r"atmosphere|celestial|wash", "pad", "atmosphere"),
    (r"granular|grains?", "pad", "granular"), (r"drone", "pad", "drone"), (r"\bpads?\b|chorus pad|lush", "pad", "analog"),
    (r"piano|grand|upright|harpsichord", "keys", "piano"), (r"electric piano|e-?piano|rhodes|tines?", "keys", "electric_piano"), (r"organ", "keys", "organ"),
    (r"marimba|vibraphone|xylophone|glockenspiel|mallets?", "keys", "mallet"), (r"chords?|house chord", "keys", "chord"), (r"bells?|glocke|metallic", "keys", "bell"),
    (r"\bstabs?\b", "pluck", "stab"), (r"plucks?|plucked|karplus|zupf", "pluck", "synth"), (r"guitar|harp|string pluck", "pluck", "string"),
    (r"xylophone|marimba|mallet", "pluck", "mallet"),
    (r"kick", "drums", "kick"), (r"snare", "drums", "snare"), (r"clap", "drums", "clap"), (r"hi-?hats?|hihat", "drums", "hihat"), (r"cymbals?|crash|ride", "drums", "cymbal"),
    (r"drum kit|drum recipes|kit", "drums", "kit"),
    (r"toms?", "percussion", "tom"), (r"shaker", "percussion", "shaker"), (r"conga", "percussion", "conga"), (r"rim ?shot|rim\b", "percussion", "rim"),
    (r"cowbell|metallic", "percussion", "metallic"),
    (r"risers?", "fx", "riser"), (r"downlifters?", "fx", "downlifter"), (r"impacts?|boom", "fx", "impact"), (r"noise", "fx", "noise"),
    (r"textures?|drone|clouds?", "fx", "texture"),
]
# words of a sentence -> vocabulary genre
GENRE_WOERTER: list[tuple[str, str]] = [
    (r"techno", "techno"), (r"deep house", "deep_house"), (r"tech house", "tech_house"), (r"\bhouse\b", "house"), (r"minimal", "minimal"),
    (r"trance|goa|psytrance", "trance"), (r"progressive", "progressive"), (r"ambient|cinematic|ocean wind", "ambient"),
    (r"\bdnb\b|drum and bass|drum & bass|neuro|jungle", "dnb"), (r"dubstep|wobble", "dubstep"), (r"electro\b", "electro"),
    (r"downtempo|chill", "downtempo"), (r"breaks|breakbeat", "breaks"), (r"hardstyle|hard dance", "hardstyle"), (r"acid|303", "acid"),
    (r"disco|funk", "disco"), (r"garage", "garage"), (r"\bidm\b", "idm"),
    (r"hard[ -]?techno|hard[ -]tech\b", "hard_techno"), (r"schranz", "schranz"), (r"hypnotic", "hypnotic"), (r"\brave\b", "rave"),
    (r"\bdub\b", "dub"), (r"jungle", "jungle"),
    (r"reggae|one[ -]drop|rocksteady|lovers rock", "reggae"), (r"dancehall|ragga", "dancehall"), (r"\bska\b", "ska"),
    (r"(?<!lovers )\brock\b(?![ -]?steady)|heavy metal|\bmetal (band|riff|guitar)", "rock"), (r"\bpop\b", "pop"),
    (r"(?<!nu )(?<!nu-)(?<!nu_)\bjazz\b", "jazz"), (r"\bnu[ _-]?jazz\b", "nu_jazz"),
]
# principle -> pairs the graph is not for even when its category would suggest them ("art.*" = the whole art)
NICHT_FUER_PRINZIP: dict[str, list[str]] = {
    "fm": ["bass.acid", "lead.acid", "bass.reese", "bass.wobble", "lead.supersaw", "pad.strings"],
    "physik": ["lead.*", "pad.*", "bass.*", "fx.*"],
    "sampler": ["bass.acid", "bass.reese", "bass.wobble", "lead.supersaw", "lead.acid", "lead.sync"],
    "drums": ["bass.*", "lead.*", "pad.*", "keys.*", "pluck.*"],
    "granular": ["bass.acid", "bass.sub", "lead.acid", "keys.piano", "pluck.stab"],
}
# per category, the sub-types a graph of that category and of this length of text claims at least (nothing: derived from the sentences)
GRUND_KANN: dict[str, list[str]] = {}


def lade(pfad: str):
    with open(pfad, encoding="utf8") as f:
        return json.load(f)


def vokabular() -> dict:
    v = lade(VOKABULAR)["inhalt"]
    return {"familien": v["familien"]["instrument"], "genre": list(v["genre"])}


def abschnitte_text(pfad: str) -> str:
    """The sentences of a device document that say what the sound is: sections "What it is", "What it is for" and "Typical uses"."""
    try:
        with open(pfad, encoding="utf8") as f:
            t = f.read()
    except OSError:
        return ""
    teile = re.split(r"^## ", t, flags=re.M)
    aus = []
    for s in teile[1:]:
        kopf = s.split("\n", 1)[0].lower()
        if re.match(r"\d*\.?\s*(what it is|typical uses)", kopf):
            aus.append(s.split("\n", 1)[1] if "\n" in s else "")
    text = "\n".join(aus)
    text = re.sub(r"```.*?```", " ", text, flags=re.S)   # signal flow diagrams carry node names, not claims
    return text[:4000]


def praesets_je_graph() -> dict[str, list[dict]]:
    aus: dict[str, list[dict]] = collections.defaultdict(list)
    for f in sorted(glob.glob(os.path.join(WERK, "*.preset.json"))):
        p = lade(f)
        if isinstance(p.get("graph"), str) and isinstance(p.get("beschreibung"), dict):
            aus[p["graph"]].append(p["beschreibung"])
    return aus


def wortpaare(text: str, arten: list[str], voc: dict) -> list[str]:
    t = text.lower()
    paare = []
    for rx, art, un in WOERTER:
        if art in arten and un in voc["familien"][art] and re.search(rf"(?<![a-z]){rx}(?![a-z])", t):
            p = f"{art}.{un}"
            if p not in paare:
                paare.append(p)
    return paare


def genre_woerter(text: str, voc: dict) -> list[str]:
    t = text.lower()
    out = []
    for rx, g in GENRE_WOERTER:
        if g in voc["genre"] and re.search(rx, t) and g not in out:
            out.append(g)
    return out


def rezept_paar(name: str, voc: dict) -> str | None:
    """bass-reese -> bass.reese; keys-electric-piano -> keys.electric_piano; bass-wobble-mod -> bass.wobble. None for a graph that is no recipe."""
    art, _, rest = name.partition("-")
    if art not in PRAEFIX_ART or not rest:
        return None
    for kandidat in (rest.replace("-", "_"), rest.split("-")[0]):
        if kandidat in voc["familien"][PRAEFIX_ART[art]]:
            return f"{PRAEFIX_ART[art]}.{kandidat}"
    return None


def archetyp_genres(paare: list[str], voc: dict) -> dict[str, list[str]]:
    """genre -> the pairs of `paare` that its archetypes need"""
    a = lade(GENRES)["genres"]
    aus: dict[str, list[str]] = {}
    for g, e in a.items():
        treffer = [p for p, v in e["sounds"].items() if v.get("archetypes") and p in paare]
        # one shared pair only counts for a focused graph; a broad graph matches every genre through a generic pair
        if len(treffer) >= 2 or (treffer and len(paare) <= 2):
            aus[g] = treffer
    return aus


def profil(name: str, k: dict, doku: str, praesets: list[dict], hand: dict, voc: dict) -> dict:
    quellen: list[str] = []
    kat_arten = KATEGORIE_ARTEN.get(k["kategorie"], [])
    rp = rezept_paar(name, voc)
    arten: list[str] = list(kat_arten)
    kann: list[str] = []
    text = " ".join([k.get("text", ""), " ".join(k.get("tags", []))])
    if rp:
        quellen.append("name")
        arten = [rp.split(".")[0]]
        kann.append(rp)
    satz = abschnitte_text(doku)
    if satz:
        quellen.append("doc")
    if k.get("text") or k.get("tags"):
        quellen.append("text")
    if not rp:
        # sentences claim sub-types inside the arts of the category (and the arts the presets already show)
        pre_arten = [a for a, _ in collections.Counter(b["art"] for b in praesets).most_common()]
        for a in pre_arten:
            if a not in arten:
                arten.append(a)
        wort = wortpaare(f"{text} {satz}", arten or list(voc["familien"]), voc)
        for p in wort:
            if p not in kann:
                kann.append(p)
    # presets: existence of a described preset on this graph is evidence the graph can do it
    if praesets:
        quellen.append("presets")
        for b in praesets:
            p = f"{b['art']}.{b['unterart']}"
            if p not in kann:
                kann.append(p)
            if b["art"] not in arten:
                arten.append(b["art"])
    # genres
    zaehl = collections.Counter(g for b in praesets for g in b["genre"])
    stark = genre_woerter(f"{text} {satz}", voc)
    for g, n in zaehl.most_common():
        if n >= 2 and n >= 0.25 * len(praesets) and g not in stark:
            stark.append(g)
    brauchbar = [g for g in zaehl if g not in stark]
    ag = archetyp_genres(kann, voc)
    if ag:
        quellen.append("archetypen")
    for g in ag:
        if g not in stark and g not in brauchbar:
            brauchbar.append(g)
    nicht = list(NICHT_FUER_PRINZIP.get(k.get("prinzip", ""), []))
    # the hand table wins
    if hand:
        quellen.append("hand")
        if "arten" in hand:
            arten = list(hand["arten"])
        kann = [p for p in kann if p not in hand.get("ohne_kann", [])] + [p for p in hand.get("kann", []) if p not in kann]
        if "genre_stark" in hand:
            stark = list(hand["genre_stark"])
        brauchbar = [g for g in brauchbar if g not in stark] if "genre_stark" in hand else brauchbar
        brauchbar = brauchbar + [g for g in hand.get("genre_brauchbar", []) if g not in brauchbar and g not in stark]
        brauchbar = [g for g in brauchbar if g not in hand.get("ohne_genre", [])]
        stark = [g for g in stark if g not in hand.get("ohne_genre", [])]
        nicht = [p for p in nicht if p not in hand.get("ohne_nicht_fuer", [])] + [p for p in hand.get("nicht_fuer", []) if p not in nicht]
        for q in hand.get("quelle", []):
            if q not in quellen:
                quellen.append(q)
    # what a graph can do is never also listed as not for it (the more specific claim wins)
    nicht = [p for p in nicht if p not in kann and not any(p.endswith(".*") and kp.startswith(p[:-1]) for kp in kann)]
    # the arts are the projection of the claims: the arts of the category (or the hand table) that have a claim come first, then the others in the order of `kann`
    if kann:
        arten = [a for a in arten if any(p.startswith(a + ".") for p in kann)] + [a for a in dict.fromkeys(p.split(".")[0] for p in kann) if a not in arten]
    quellen = [q for q in QUELLEN if q in quellen]
    return {"arten": arten, "kann": kann, "genre": {"stark": stark, "brauchbar": brauchbar}, "nicht_fuer": nicht, "quelle": quellen}


def pruefe_profil(name: str, e: dict, voc: dict) -> list[str]:
    """Every problem of one profile; used by the builder (source error) and by the test."""
    fehler = []
    arten = e.get("arten")
    if not isinstance(arten, list) or not arten or any(a not in voc["familien"] for a in arten) or len(set(arten)) != len(arten):
        fehler.append(f"{name}: arten must be a non-empty list of distinct vocabulary arts")
        arten = []
    kann = e.get("kann")
    if not isinstance(kann, list) or len(set(kann)) != len(kann):
        fehler.append(f"{name}: kann must be a list without doubles")
        kann = []
    for p in kann:
        art, _, un = str(p).partition(".")
        if art not in voc["familien"] or un not in voc["familien"].get(art, []):
            fehler.append(f"{name}: kann {p!r} is not an art.unterart of the vocabulary")
        elif arten and art not in arten:
            fehler.append(f"{name}: kann {p!r} but art {art!r} is not in arten")
    g = e.get("genre")
    if not isinstance(g, dict) or set(g) != {"stark", "brauchbar"}:
        fehler.append(f"{name}: genre must be {{stark, brauchbar}}")
        g = {"stark": [], "brauchbar": []}
    for feld in ("stark", "brauchbar"):
        for w in g.get(feld, []):
            if w not in voc["genre"]:
                fehler.append(f"{name}: genre {feld} {w!r} is not a vocabulary genre")
    if set(g.get("stark", [])) & set(g.get("brauchbar", [])):
        fehler.append(f"{name}: a genre is both stark and brauchbar")
    for p in e.get("nicht_fuer", []):
        art, _, un = str(p).partition(".")
        if art not in voc["familien"] or (un != "*" and un not in voc["familien"][art]):
            fehler.append(f"{name}: nicht_fuer {p!r} is not an art.unterart or art.* of the vocabulary")
        if p in kann:
            fehler.append(f"{name}: {p!r} is in kann and nicht_fuer")
    if not isinstance(e.get("nicht_fuer"), list):
        fehler.append(f"{name}: nicht_fuer must be a list")
    q = e.get("quelle")
    if not isinstance(q, list) or not q or any(x not in QUELLEN for x in q):
        fehler.append(f"{name}: quelle must be a non-empty list of {', '.join(QUELLEN)}")
    extra = set(e) - {"arten", "kann", "genre", "nicht_fuer", "quelle"}
    if extra:
        fehler.append(f"{name}: unknown fields {sorted(extra)}")
    return fehler


def baue() -> tuple[dict, list[str]]:
    voc = vokabular()
    kat = lade(KATEGORIEN)
    geraete = {e["name"]: e for e in lade(GERAETE)}
    praesets = praesets_je_graph()
    hand = lade(HAND) if os.path.exists(HAND) else {}
    fehler: list[str] = []
    for n in hand:
        if n.startswith("_"):
            continue
        if n not in kat:
            fehler.append(f"eignung_hand.json: {n} is not a graph of kategorien.json")
    for name, e in lade(OHNE_GRAPH).items():
        if not name.startswith("_"):
            fehler += pruefe_profil(name, e, voc)
    for g, e in lade(GENRES)["genres"].items():
        if g not in voc["genre"]:
            fehler.append(f"genres.json: {g!r} is not a vocabulary genre")
        for p in e["sounds"]:
            art, _, un = p.partition(".")
            if un not in voc["familien"].get(art, []):
                fehler.append(f"genres.json: {g}: {p!r} is not an art.unterart of the vocabulary")
    neu = {}
    for name, k in kat.items():
        doku = os.path.join(REPO, geraete.get(name, {}).get("doku", "")) if name in geraete else ""
        e = profil(name, k, doku, praesets.get(name, []), hand.get(name, {}), voc)
        fehler += pruefe_profil(name, e, voc)
        neu[name] = {**{a: b for a, b in k.items() if a != "eignung"}, "eignung": e}
    return neu, fehler


def serialisiere(d: dict) -> str:
    return json.dumps(d, indent=1, ensure_ascii=False) + "\n"


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pruefen", action="store_true", help="fail when kategorien.json is stale")
    a = ap.parse_args(argv)
    neu, fehler = baue()
    if fehler:
        print("\n".join(fehler), file=sys.stderr)
        return 2
    text = serialisiere(neu)
    with open(KATEGORIEN, encoding="utf8") as f:
        alt = f.read()
    if a.pruefen:
        if alt != text:
            print("kategorien.json is stale: run djk/tools/eignung_build.py", file=sys.stderr)
            return 1
        return 0
    if alt != text:
        with open(KATEGORIEN, "w", encoding="utf8") as f:
            f.write(text)
        print(f"kategorien.json: {len(neu)} entries written")
    else:
        print("kategorien.json: up to date")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
