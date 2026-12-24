"""pruefe_namenslisten, part: the reason literals and the hand target kinds arr/<aktion>, moved unchanged out of check_name_lists.py.
The main file re-exports every name defined here."""
from __future__ import annotations

import json
import re

import contract_text as vertragstext
from check_name_lists import (  # noqa: E402
    ParserFehler,
    Quelle,
    _diff,
    _index,
    _namen,
    _strip_cpp,
    _such,
)


# ---------------------------------------------------------------- D1 K1: Gründe (A11)
# String literals the reason patterns catch that are not reasons: `cypher` is a command source compared inside a quittung call
# (core_commands25.cpp, Kern::einsortieren25: `!std::strcmp(c.quelle, "cypher") ? "nur_hand" : ...`).
_KEINE_GRUENDE = {"cypher"}
_GRUND_LITERALE = [r'quittung\([^;]*?"([a-z_]+)"\s*\)', r'\bab\("([a-z_]+)"\)', r'Abbruch\("([a-z_]+)"',
                   r'\bgrund = "([a-z_]+)"']


def gruende_listen(q: Quelle) -> dict[str, list[str]]:
    listen: dict[str, list[str]] = {}
    try:
        listen["G01 osc.json"] = json.loads(q.lies("djk/contract/osc.json"))["werte"]["gruende"]["liste"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"osc.json: keine Liste werte.gruende ({fehler})") from fehler
    spec = q.lies("docs/architecture/INTERFACES.md")
    unter = spec[_index(spec, "### 16.2", "§16.2"):_index(spec, "### 16.3", "§16.2")]
    kern: set[str] = set()
    for zeile in unter.split("\n"):
        if zeile.startswith("| `"):
            spalten = vertragstext._tabellenspalten(zeile)
            if re.search(r"\b(?:Kern|core)\b", spalten[1]):   # the "from" column: the document is English, a few rows still say Kern
                kern |= set(vertragstext._namen(spalten[0]))
    if not kern:
        raise ParserFehler("INTERFACES §16.2: no row issued by the core, parser blind or source rebuilt")
    listen["G02 §16.2 vom Kern"] = sorted(kern)
    literale: set[str] = set()
    for rel in q.dateien("djk/core/src", ".cpp"):
        text = q.lies(rel)
        for muster in _GRUND_LITERALE:
            literale |= set(re.findall(muster, text))
    if "ki_gestoppt" not in literale or len(literale) < 15:
        raise ParserFehler(f"djk/core/src: nur {len(literale)} Grund-Literale, Parser blind oder Quelle umgebaut")
    literale -= _KEINE_GRUENDE
    listen["G03 Kern-Quelltext"] = sorted(literale)
    try:
        listen["G05 defs.schema.json grund"] = json.loads(q.lies("djk/contract/schemas/defs.schema.json"))["$defs"]["grund"]["enum"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"defs.schema.json: kein $defs.grund.enum ({fehler})") from fehler
    listen["G04 Attrappe GRUENDE"] = sorted(q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "console.log(JSON.stringify([...v.GRUENDE]))"))
    return listen


def _pruefe_gruende(q: Quelle, befunde: list[str]) -> None:
    listen = gruende_listen(q)
    vertrag = set(listen["G01 osc.json"])
    for code in listen["G03 Kern-Quelltext"]:
        if code not in vertrag:
            befunde.append(f"Gründe: Kern-Quelltext vergibt {code}, osc.json kennt es nicht")
    _diff(befunde, "Gründe=osc.json", sorted(vertrag), listen["G05 defs.schema.json grund"], "G05 defs.schema.json grund")
    attrappe = listen["G04 Attrappe GRUENDE"]
    for code in listen["G02 §16.2 vom Kern"]:
        if code not in attrappe:
            befunde.append(f"Gründe: Attrappe GRUENDE fehlt: {code} (§16.2 nennt den Kern als Vergeber)")
    for code in attrappe:
        if code not in vertrag:
            befunde.append(f"Gründe: Attrappe GRUENDE kennt {code}, osc.json nicht")


# ---------------------------------------------------------------- D1 K1: Hand-Zielart arr/<aktion> (A11)
def zielart_listen(q: Quelle) -> dict[str, list[str]]:
    wo = "INTERFACES §7.2"
    spec = q.lies("docs/architecture/INTERFACES.md")
    start = _index(spec, "- `ziel`: a control path (§1.5)", wo)
    stueck = spec[start:_index(spec, "- `quant`", wo, start)]
    listen = {"Z01 INTERFACES §7.2": sorted(set(re.findall(r"`(arr/[a-z_]+)`", stueck)))}
    if not listen["Z01 INTERFACES §7.2"]:
        raise ParserFehler(f"{wo}: keine Zielart arr/<aktion> in der ziel-Zeile, Parser blind oder Quelle umgebaut")
    listen["Z02 mapping.cpp"] = sorted(set(re.findall(r'strcmp\(z, "(arr/[a-z_]+)"\)', q.lies("djk/core/hand/src/mapping.cpp"))))
    listen["Z03 hand_in.h /test/hand"] = sorted(set(re.findall(r'strcmp\(p, "(arr/[a-z_]+)"\)',
                                                              q.lies("djk/core/include/cypherdj/hand_in.h"))))
    listen["Z04 hand.mjs ARR_ZIELE"] = sorted(_namen(_such(r"const ARR_ZIELE = new Set\(\[([^\]]*)\]\)",
                                                          q.lies("djk/contract/mock_core/hand.mjs"), "hand.mjs").group(1)))
    enum = _such(r"enum class ZielArt : uint8_t \{([^}]*)\}", _strip_cpp(q.lies("djk/core/hand/include/hand/mapping.h")),
                 "mapping.h ZielArt").group(1)
    listen["Z05 mapping.h ZielArt"] = [x.strip() for x in enum.split(",") if x.strip()]
    return listen


def _pruefe_zielarten(q: Quelle, befunde: list[str]) -> None:
    listen = zielart_listen(q)
    soll = listen["Z01 INTERFACES §7.2"]
    for name in ("Z02 mapping.cpp", "Z03 hand_in.h /test/hand", "Z04 hand.mjs ARR_ZIELE"):
        _diff(befunde, "Zielarten=§7.2", soll, listen[name], name)
    if "arr" not in listen["Z05 mapping.h ZielArt"]:
        befunde.append("Zielarten: Z05 mapping.h ZielArt kennt arr nicht, §7.2 nennt arr/<aktion>")
