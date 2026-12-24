"""pruefe_namenslisten, part: mix-tool rows (tool_controls.h), the source selector ranges and the insert controls, moved unchanged out of check_name_lists.py.
The main file re-exports every name defined here."""
from __future__ import annotations

import json
import re

import generate_pult as erzeuge_pult
import name_list_universes as nlu
from check_name_lists import (  # noqa: E402
    ParserFehler,
    Quelle,
    _container_pfade,
    _diff,
    _index,
    _pfad_und_schema,
    _pult,
    pfad_regex,
    _such,
)


# ---------------------------------------------------------------- 1.15 A2: mix-tool controls (345 rows, plan A v2 section 3)
_WZ_KOPF = "djk/core/signalbox/include/cypherdj/signalbox/tool_controls.h"
_WZ_ZAHL = r"(-?[0-9.]+|cdj::PULT_[A-Z_]+)"   # a literal, or a generated count of the table (P2: the ranges of the source selectors follow the source)
_WZ_ZEILE = re.compile(r'^\{WzTool::[a-z]+, "([a-z_/]+)", ' + _WZ_ZAHL + "f?, " + _WZ_ZAHL + "f?, " + _WZ_ZAHL + r'f?, KurvenTyp::(?:schalter|stufen|linear), '
                       r'[0-9]+, (?:true|false), WzKanalart::(quellen|quellen_busse|busse|global)\},$')
_WZ_FILTER_JS = "(p)=>(!p.startsWith('ins/')&&/\\/(gate|util|mb|lim)\\//.test(p))||p.startsWith('spektrum/')"   # ins/lim/... is an insert row, not a mix tool


def wz_zahl(text: str, d: dict) -> float:
    """A number of a row of tool_controls.h or controls.cpp: a literal, or the generated count it names (an unknown name is a ParserFehler)."""
    if text.startswith("cdj::"):
        zaehler = {"cdj::PULT_PLACES": lambda: erzeuge_pult.range_max(d, "places"), "cdj::PULT_MIX_INDEX_N": lambda: len(d["mix_index"])}
        if text not in zaehler:
            raise ParserFehler(f"{_WZ_KOPF}: Zahl {text} ist kein bekannter Zähler des Parsers")
        return float(zaehler[text]())
    return float(text)


def _wz_kopf(q: Quelle) -> dict[str, tuple[float, float, float]]:
    """The 345 paths of the one flat table tool_controls.h -> (min, max, default). One row per line; a line of the block this parser
    cannot read, an empty block or a missing channel array is a ParserFehler, never an empty green."""
    kopf = q.lies(_WZ_KOPF)
    von = _index(kopf, "WERKZEUG_ZEILEN[] = {", _WZ_KOPF)
    bis = _index(kopf, "\n};", _WZ_KOPF, von)
    d = _pult(q)
    kanaele = {}
    for name in ("QUELLEN", "BUSSE"):
        if name == "QUELLEN" and re.search(r"WERKZEUG_QUELLEN\)\[cdj::PULT_PLACES\] = cdj::PULT_CONTAINER_PFAD;", kopf):   # P2: the list is the generated table
            kanaele[name] = list(_container_pfade(d))
            continue
        m = _such(r"WERKZEUG_" + name + r"\[\] = \{([^}]*)\}", kopf, _WZ_KOPF + " " + name)
        kanaele[name] = re.findall(r'"([a-z]+/\d+)"', m.group(1))
        if not kanaele[name]:
            raise ParserFehler(f"{_WZ_KOPF}: WERKZEUG_{name} ohne Kanäle, Parser blind oder Quelle umgebaut")
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    for marke in ("for (const WerkzeugZeile& z : WERKZEUG_ZEILEN)", "WERKZEUG_QUELLEN", "WERKZEUG_BUSSE"):
        if marke not in cpp:
            raise ParserFehler(f"controls.cpp: {marke!r} nicht gefunden, die Tabelle wird nicht (mehr) aus tool_controls.h gebaut")
    aus: dict[str, tuple[float, float, float]] = {}
    zeilen = [z.strip() for z in kopf[von:bis].split("\n")[1:] if z.strip()]
    for zeile in zeilen:
        zeile = re.sub(r"//.*$", "", zeile).strip()
        if not zeile:
            continue
        m = _WZ_ZEILE.match(zeile)
        if not m:
            raise ParserFehler(f"{_WZ_KOPF}: Zeile nicht lesbar: {zeile!r}")
        werte = (wz_zahl(m.group(2), d), wz_zahl(m.group(3), d), wz_zahl(m.group(4), d))
        art = m.group(5)
        ks = {"quellen": kanaele["QUELLEN"], "quellen_busse": kanaele["QUELLEN"] + kanaele["BUSSE"], "busse": kanaele["BUSSE"],
              "global": [""]}[art]
        for k in ks:
            pfad = f"{k}/{m.group(1)}" if k else m.group(1)
            if pfad in aus:
                raise ParserFehler(f"{_WZ_KOPF}: Pfad {pfad} doppelt")
            aus[pfad] = werte
    if not aus:
        raise ParserFehler(f"{_WZ_KOPF}: keine Zeilen gelesen, Parser blind oder Quelle umgebaut")
    return aus


def _wz_vertrag(q: Quelle) -> list[str]:
    """The tool rows of INTERFACES section 1.5, expanded over the channel list of their own "Wer darf" cell ('containers' = the four
    containers of pult.json, 'buses' = bus/1..4, '<b>' over 'b = tief, mitte, hoch'). A tool row it cannot read is a ParserFehler."""
    d = _pult(q)
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Channels and control paths", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    aus: list[str] = []
    for zeile in teil.split("\n"):
        if not re.match(r"^\| `(<k>/(gate|util)/|bus/<n>/(mb|lim)/|spektrum/)", zeile):
            continue
        z = [c.strip() for c in zeile.strip().strip("|").split("|")]
        m = re.match(r"^`([^`]+)`(?: \(b = ([a-z]+(?:, [a-z]+)*)\))?$", z[0]) if len(z) == 6 else None
        if not m:
            raise ParserFehler(f"INTERFACES §1.5: Werkzeug-Zeile nicht lesbar: {zeile[:80]!r}")
        pfad, baender, wer = m.group(1), m.group(2), z[5]
        if pfad == "spektrum/kanal":
            aus.append(pfad)
            continue
        ks: list[str] = []
        if "containers" in wer:
            ks += _container_pfade(d)
        if "buses" in wer:
            ks += list(d["busse"])
        if not ks:
            raise ParserFehler(f"INTERFACES §1.5: keine Kanäle in der Zelle 'Wer darf' der Zeile {pfad}: {wer!r}")
        rest = pfad.split("/", 2)[2] if pfad.startswith("bus/<n>/") else pfad[4:]
        if "<b>" in rest and not baender:
            raise ParserFehler(f"INTERFACES §1.5: Zeile {pfad} ohne 'b = tief, mitte, hoch'")
        for k in ks:
            aus += [f"{k}/{rest.replace('<b>', b)}" for b in (baender.split(", ") if baender else [""])] if "<b>" in rest else [f"{k}/{rest}"]
    if not aus:
        raise ParserFehler("INTERFACES §1.5: keine Werkzeug-Zeilen gefunden, Parser blind oder Quelle umgebaut")
    return aus


def _wz_node(q: Quelle) -> dict[str, list[float]]:
    """Tool rows of the Attrappe as path -> [min, max, default]. controls_info.ts expands the same rows from the same module (controls_lines.ts)."""
    return q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        f"const f={_WZ_FILTER_JS};"
        "console.log(JSON.stringify(Object.fromEntries([...v.REGLER.entries()].filter(([p])=>f(p)).map(([p,i])=>[p,[i.min,i.max,i.vorgabe]]))))")


WZ_R01 = "R01 Kern controls.cpp (tool_controls.h)"   # the header table is part of lane K's core table; one label keeps it pending with K


def _wz_soll(d: dict) -> list[str]:
    """The mix-tool paths pult.json describes: gate and util on the containers, util, mb and lim on the buses, plus the global spektrum/kanal."""
    zug = [p for p in erzeuge_pult.regler_pfade(d, "zug") if re.search(r"/(gate|util)/", p)]
    bus = [p for p in erzeuge_pult.regler_pfade(d, "bus") if re.search(r"/(util|mb|lim)/", p)]
    return sorted(zug + bus + ["spektrum/kanal"])


def werkzeug_regler_listen(q: Quelle) -> dict[str, list[str]]:
    """The mix-tool paths per location. WZ_R01 is the header (the table the Stellwerk is built from), R02 the contract text, R03 the
    Attrappe (controls_info.ts has the same rows); R06 (PFAD) and R07 (schema) are acceptance patterns and are tested in _pruefe_werkzeug_regler.
    The expected set is built from pult.json (_wz_soll). Working tree only."""
    return {WZ_R01: sorted(_wz_kopf(q)), "R02 INTERFACES §1.5": sorted(_wz_vertrag(q)), "R03 Attrappe REGLER": sorted(_wz_node(q))}


def _wz_universum(soll: list[str], d: dict) -> list[str]:
    """Every tool suffix on every channel number around the real ones (deck/0..5, erz/0..10, pad/0..3, bus/0..5), the families' unknown
    siblings, and the global row with a suffix: whatever a pattern accepts out of this and is not in the expected set is too wide."""
    suffixe = sorted({p.split("/", 2)[2] for p in soll if p != "spektrum/kanal"})
    fremd = ["gate/zz", "util/zz", "util/gain_db", "mb/zz", "mb/solo", "mb/tief/solo", "mb/zz/ratio", "lim/zz", "lim/vorhalt_ms", "lim/echtspitze"]
    kanaele = nlu.tool_channels(d)
    u = {f"{k}/{x}" for k in kanaele for x in suffixe + fremd}
    u |= {"spektrum", "spektrum/kanal/1", "spektrum/zz", "deck/1/spektrum/kanal", "master/gate/an", "fx/1/util/dc"}
    return sorted(u - set(soll))


def _pruefe_werkzeug_regler(q: Quelle, befunde: list[str]) -> None:
    listen = werkzeug_regler_listen(q)
    soll = _wz_soll(_pult(q))
    for name, ist in listen.items():
        _diff(befunde, "Werkzeug-Regler=Kern", soll, ist, name)
    # range and default in the Attrappe equal the header (within 1e-6: the header writes float literals like 0.1f)
    kopf = _wz_kopf(q)
    zahlen = _wz_node(q)
    for name in sorted(set(kopf) & set(zahlen)):
        ist = zahlen[name]
        if any(abs(x - y) > 1e-6 for x, y in zip(ist, kopf[name])):
            befunde.append(f"Werkzeug-Regler: R03 Attrappe REGLER Bereich oder Vorgabe von {name} ist {ist}, {WZ_R01} sagt {list(kopf[name])}")
    pfad, schema = _pfad_und_schema(q)
    for name in soll:
        if not pfad.search(name):
            befunde.append(f"Werkzeug-Regler: R06 hand_bedienung.PFAD lehnt {name} ab")
        if not re.fullmatch(schema, name):
            befunde.append(f"Werkzeug-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    for falsch in _wz_universum(soll, _pult(q)):   # Gegenprobe: kein Muster zu weit
        if pfad.search(falsch):
            befunde.append(f"Werkzeug-Regler: R06 hand_bedienung.PFAD nimmt {falsch} an")
        if re.fullmatch(schema, falsch):
            befunde.append(f"Werkzeug-Regler: R07 defs.schema.json regler_pfad nimmt {falsch} an")


# ---------------------------------------------------------------- D-V3: the source selectors komp/sc, gate/sc and spektrum/kanal
# the ranges come from name_list_universes.sc_ranges: 0 own signal (spektrum: off), then the places; spektrum: then the buses and the master


def _sc_zeile(zeile: str, ort: str, lo: float, hi: float, befunde: list[str], bereich: dict[str, tuple[int, int]]) -> None:
    slo, shi = bereich[zeile]
    if (lo, hi) != (slo, shi):
        befunde.append(f"sc-Bereich: {ort} {zeile} {lo:g}..{hi:g}, expected {slo:g}..{shi:g} (D-V3)")


def _abgeleitet(zeile: str, ort: str, text: str, befunde: list[str]) -> None:
    """The upper end of a source selector names the generated count (cdj::PULT_*), never a number: a literal equal to today's count passes the value
    check above and would go stale silently when pult.json grows (one source, P2)."""
    if not text.startswith("cdj::PULT_"):
        befunde.append(f"sc-Bereich: {ort} {zeile} upper end {text!r} is a literal, derive it from the generated place table (cdj::PULT_PLACES or cdj::PULT_MIX_INDEX_N)")


def _pruefe_sc_bereiche(q: Quelle, befunde: list[str]) -> None:
    d = _pult(q)
    bereich = nlu.sc_ranges(d)
    k1 = _container_pfade(d)[0]
    kopf = _wz_kopf(q)
    for zeile in ("gate/sc", "spektrum/kanal"):   # the header carries the tool rows
        pfad = zeile if zeile == "spektrum/kanal" else f"{k1}/{zeile}"
        if pfad not in kopf:
            raise ParserFehler(f"tool_controls.h: Zeile {pfad} nicht gelesen, Parser blind oder Quelle umgebaut")
        _sc_zeile(zeile, WZ_R01, kopf[pfad][0], kopf[pfad][1], befunde, bereich)
        zeilen_text = [z for z in q.lies(_WZ_KOPF).split("\n") if f'"{zeile}",' in z]
        mz = re.search(r'"' + re.escape(zeile) + r'", ' + _WZ_ZAHL + r"f?, (" + _WZ_ZAHL + r")f?,", zeilen_text[0]) if len(zeilen_text) == 1 else None
        if not mz:
            raise ParserFehler(f"tool_controls.h: Zeile {zeile} nicht genau einmal lesbar, Parser blind oder Quelle umgebaut")
        _abgeleitet(zeile, WZ_R01, mz.group(2), befunde)
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    zahl = r"(-?\d+|cdj::PULT_[A-Z_]+)"
    m = _such(r"Rolle::komp_sc, " + zahl + ", " + zahl + r", -?\d+, [^;]*stufen\(" + zahl + ", " + zahl + r"\)", cpp, "controls.cpp komp/sc row")
    _sc_zeile("komp/sc", "R01 Kern controls.cpp", wz_zahl(m.group(1), d), wz_zahl(m.group(2), d), befunde, bereich)
    _abgeleitet("komp/sc", "R01 Kern controls.cpp", m.group(2), befunde)
    _abgeleitet("komp/sc", "R01 Kern controls.cpp curve", m.group(4), befunde)
    if (m.group(3), m.group(4)) != (m.group(1), m.group(2)):
        befunde.append(f"sc-Bereich: R01 Kern controls.cpp komp/sc row: range {m.group(1)}..{m.group(2)} but curve stufen({m.group(3)}, {m.group(4)})")
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Channels and control paths", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    for zeile, anfang in (("komp/sc", "| `<k>/komp/sc` |"), ("gate/sc", "| `<k>/gate/sc` |"), ("spektrum/kanal", "| `spektrum/kanal` |")):
        treffer = [z for z in teil.split("\n") if z.startswith(anfang)]
        if len(treffer) != 1:
            raise ParserFehler(f"INTERFACES §1.5: Zeile {anfang!r} {len(treffer)}x gefunden, Parser blind oder Quelle umgebaut")
        zellen = [c.strip() for c in treffer[0].strip().strip("|").split("|")]
        r = re.fullmatch(r"(\d+) (?:bis|to) (\d+|`places`|`strips`)", zellen[2]) if len(zellen) == 6 else None
        if not r:
            raise ParserFehler(f"INTERFACES §1.5: Bereich der Zeile {zeile} nicht lesbar: {treffer[0][:90]!r}")
        # P2: the row may name its upper end by the source (`places`: the place strips; `strips`: places, busses and master as mix_index lists them)
        oben = {"`places`": erzeuge_pult.range_max(d, "places"), "`strips`": len(d["mix_index"])}.get(r.group(2))
        _sc_zeile(zeile, "R02 INTERFACES §1.5", float(r.group(1)), float(r.group(2) if oben is None else oben), befunde, bereich)
    aus = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        f"const z=['{k1}/komp/sc','{k1}/gate/sc','spektrum/kanal'];"
        "console.log(JSON.stringify(z.map((p)=>v.REGLER.get(p)?[v.REGLER.get(p).min,v.REGLER.get(p).max]:null)))")
    for zeile, werte in zip(("komp/sc", "gate/sc", "spektrum/kanal"), aus):
        if werte is None:
            befunde.append(f"sc-Bereich: R03 Attrappe REGLER {zeile} fehlt")
        else:
            _sc_zeile(zeile, "R03 Attrappe REGLER", werte[0], werte[1], befunde, bereich)


# ---------------------------------------------------------------- 1.10 Slice 4a/4b: insert controls ins/komp|eq|saett|lim/<n>/* (T6, T12)
# Global project-only rows (spec section 3/4): R01 is the generated template table the Stellwerk expands its rows from (insert_zeilen.inc, from
# docs/interfaces/insert_module.json), R02 the contract text, R03 the Attrappe, R05 controls_info.ts; R06 (PFAD) and R07 (schema) are
# acceptance patterns, tested here. No curves.js ZIELE (like the mix tools): the page edits an insert through the project command, not a grip.
_INS_INC = "djk/core/signalbox/src/insert_zeilen.inc"
_INS_ZEILE = re.compile(r'^\{"([a-z0-9_/]+)", (Rolle::[a-z_0-9]+|Rolle\{\}), (-?[0-9.]+)f, (-?[0-9.]+)f, (-?[0-9.]+)f, '
                        r'KurvenTyp::(?:schalter|stufen|linear), [0-9]+, (?:true|false)\},$')   # one template row of INSERT_VORLAGEN
_INS_ART = re.compile(r'^\{"(ins/[a-z]+|rack)", ([0-9]+), (true|false), ([0-9]+), ([0-9]+)\},$')   # one kind row of INSERT_ARTEN
_INS_PFAD = re.compile(r"(?:ins/[a-z]+/[0-9]+/[a-z0-9_/]+|rack/[0-9]+/m[1-4])")


def _ins_block(inc: str, marke: str) -> list[str]:
    """The lines of one `inline constexpr ... NAME[] = { ... };` block, without comment lines and empty lines."""
    von = _index(inc, marke, _INS_INC)
    bis = _index(inc, "\n};", _INS_INC, von)
    return [z for z in (z.strip() for z in inc[von:bis].split("\n")[1:]) if z and not z.startswith("//")]


def _ins_inc(q: Quelle) -> dict[str, tuple[float, float, float]]:
    """The rows of the generated table insert_zeilen.inc -> (min, max, default): the template rows are expanded here the way controls.cpp does
    (kind in file order, instance 1..N, the kind's templates), independent of the generator. A line this parser cannot read, a template block
    that does not join up with the kind rows, a duplicate or an empty block is a ParserFehler, never an empty green. controls.cpp must still
    build the table from it."""
    inc = q.lies(_INS_INC)
    vorlagen_text = _ins_block(inc, "INSERT_VORLAGEN[] = {")
    arten_text = _ins_block(inc, "INSERT_ARTEN[] = {")
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    for marke in ('#include "insert_zeilen.inc"', "INSERT_ARTEN", "if (!a.tabelle) continue;"):
        if marke not in cpp:
            raise ParserFehler(f"controls.cpp: {marke!r} nicht gefunden, die Tabelle wird nicht (mehr) aus insert_zeilen.inc gebaut")
    vorlagen = []
    for zeile in vorlagen_text:
        m = _INS_ZEILE.match(zeile)
        if not m:
            raise ParserFehler(f"{_INS_INC}: Zeile nicht lesbar: {zeile!r}")
        vorlagen.append((m.group(1), (float(m.group(3)), float(m.group(4)), float(m.group(5)))))
    aus: dict[str, tuple[float, float, float]] = {}
    erwartet = 0
    for zeile in arten_text:
        m = _INS_ART.match(zeile)
        if not m:
            raise ParserFehler(f"{_INS_INC}: Zeile nicht lesbar: {zeile!r}")
        praefix, instanzen, tabelle, erste, zahl = m.group(1), int(m.group(2)), m.group(3) == "true", int(m.group(4)), int(m.group(5))
        if erste != erwartet or erste + zahl > len(vorlagen):
            raise ParserFehler(f"{_INS_INC}: die Art {praefix} beginnt bei Vorlage {erste}, erwartet {erwartet} von {len(vorlagen)}")
        erwartet = erste + zahl
        for n in range(1, instanzen + 1):
            for suffix, werte in vorlagen[erste:erste + zahl] if tabelle else ():
                pfad = f"{praefix}/{n}/{suffix}"
                if not _INS_PFAD.fullmatch(pfad):
                    raise ParserFehler(f"{_INS_INC}: Zeile nicht lesbar: Pfad {pfad}")
                if pfad in aus:
                    raise ParserFehler(f"{_INS_INC}: Pfad {pfad} doppelt")
                aus[pfad] = werte
    if erwartet != len(vorlagen):
        raise ParserFehler(f"{_INS_INC}: {len(vorlagen) - erwartet} Vorlagen gehoeren zu keiner Art")
    if not aus:
        raise ParserFehler(f"{_INS_INC}: keine Zeilen gelesen, Parser blind oder Quelle umgebaut")
    return aus


def _ins_vertrag(q: Quelle) -> dict[str, tuple[float, float, float]]:
    """The rows `ins/komp/<n>/<name>` of INTERFACES section 1.5 expanded over n = 1 to N (N read from the sentence under the table)
    -> (min, max, default). A row it cannot read is a ParserFehler."""
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Channels and control paths", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    n = {art: int(_such(r"`ins/" + art + r"/<n>/\*` \(n = 1 to (\d+);", teil, f"INTERFACES §1.5 ins/{art}/<n>/*").group(1))
         for art in ("komp", "eq", "saett", "lim", "host", "utility", "bk", "gate", "mb", "trans", "bild")}
    racks = int(_such(r"`rack/<k>/m<n>` \(k = 1 to (\d+);", teil, "INTERFACES §1.5 rack/<k>/m<n>").group(1))
    aus: dict[str, tuple[float, float, float]] = {}
    for zeile in teil.split("\n"):
        if zeile.startswith("| `rack/"):   # slice 4c: the macro rows rack/<k>/m<n>, k = 1..racks, n = 1..4
            z = [c.strip() for c in zeile.strip().strip("|").split("|")]
            if len(z) != 6 or z[0] != "`rack/<k>/m<n>`":
                raise ParserFehler(f"INTERFACES §1.5: Rack-Zeile nicht lesbar: {zeile[:80]!r}")
            b = re.fullmatch(r"(\S+) to (\S+)", z[2].replace("−", "-"))
            if not b:
                raise ParserFehler(f"INTERFACES §1.5: Bereich der Rack-Zeile nicht lesbar: {z[2]!r}")
            for k in range(1, racks + 1):
                for i in range(1, 5):
                    if f"rack/{k}/m{i}" in aus:
                        raise ParserFehler(f"INTERFACES §1.5: Rack-Zeile rack/{k}/m{i} doppelt")
                    aus[f"rack/{k}/m{i}"] = (float(b.group(1)), float(b.group(2)), float(z[3]))
            continue
        if not zeile.startswith("| `ins/"):
            continue
        z = [c.strip() for c in zeile.strip().strip("|").split("|")]
        m = re.match(r"^`ins/(komp|eq|saett|lim|host|utility|bk|gate|mb|trans|bild)/<n>/((?:[bdu](?:<m>|[1-8])/)?[a-z0-9_]+)`$", z[0]) if len(z) == 6 else None
        if not m:
            raise ParserFehler(f"INTERFACES §1.5: Insert-Zeile nicht lesbar: {zeile[:80]!r}")
        b = re.fullmatch(r"(?:(\S+) to (\S+)|0/1)", z[2].replace("−", "-"))
        if not b:
            raise ParserFehler(f"INTERFACES §1.5: Bereich der Zeile {m.group(1)} nicht lesbar: {z[2]!r}")
        lo, hi = (float(b.group(1)), float(b.group(2))) if b.group(1) else (0.0, 1.0)
        werte = (lo, hi, float(z[3].replace("−", "-")))
        namen = [m.group(2).replace("<m>", str(b)) for b in range(1, 4 if m.group(1) == "mb" else 9)] if "<m>" in m.group(2) else [m.group(2)]   # b<m>: the 8 EQ bands, the 3 multiband bands; d<m> (strand 5 slice 2): the dynamic rows of the 8 EQ bands; u<m> (strand 13 slice 4): the upward rows of the 3 multiband bands
        for i in range(1, n[m.group(1)] + 1):
            for name in namen:
                if f"ins/{m.group(1)}/{i}/{name}" in aus:
                    raise ParserFehler(f"INTERFACES §1.5: Insert-Zeile ins/{m.group(1)}/{i}/{name} doppelt")
                aus[f"ins/{m.group(1)}/{i}/{name}"] = werte
    if not aus:
        raise ParserFehler("INTERFACES §1.5: keine Insert-Zeilen gefunden, Parser blind oder Quelle umgebaut")
    return aus


def _ins_node(q: Quelle) -> dict[str, dict[str, list[float]]]:
    """Insert rows of the Attrappe (a) and of controls_info.ts (l) as path -> [min, max, default]. Working tree only. Both modules build the rows from the
    generated lists insert_controls.mjs / insert_controls.ts; they are registered as read so that the mutation test copies them."""
    q.lies("djk/contract/mock_core/insert_controls.mjs")
    q.lies("djk/conductor/src/insert_controls.ts")
    return q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const l=await import('file://@@/djk/conductor/src/controls_info.ts');"
        "const s=(m)=>Object.fromEntries([...m.entries()].filter(([p])=>p.startsWith('ins/')||p.startsWith('rack/'))"
        ".map(([p,i])=>[p,[i.min,i.max,i.vorgabe]]));"
        "console.log(JSON.stringify({a:s(v.REGLER),l:s(l.REGLER)}))")


def insert_regler_listen(q: Quelle) -> dict[str, dict[str, tuple[float, float, float]]]:
    """Path -> (min, max, default) of the insert controls per location (R01 Kern, R02 contract text, R03 Attrappe, R05 controls_info.ts)."""
    aus = _ins_node(q)
    return {"R01 Kern insert_zeilen.inc": _ins_inc(q), "R02 INTERFACES §1.5": _ins_vertrag(q),
            "R03 Attrappe REGLER": {p: tuple(w) for p, w in aus["a"].items()},
            "R05 controls_info.ts": {p: tuple(w) for p, w in aus["l"].items()}}


def _ins_universum(kern: dict[str, tuple[float, float, float]]) -> list[str]:
    """What a pattern must refuse: instance numbers just outside, sibling names, a suffix, a kind that has no table rows, the
    rack family just outside its numbers."""
    u: set[str] = set()
    for art in ("komp", "eq", "saett", "lim", "host", "utility", "bk", "gate", "mb", "trans", "bild"):
        namen = sorted({p.split("/", 3)[3] for p in kern if p.split("/")[1] == art})
        n = max(int(p.split("/")[2]) for p in kern if p.split("/")[1] == art)
        u |= {f"ins/{art}/{i}/{x}" for i in (0, n + 1) for x in namen}
        u |= {f"ins/{art}/1/{x}" for x in ("zz", "an/x", "sc2", "schwelle/x", "")}
        u |= {f"ins/{art}/1", f"ins/{art}", f"ins/{art}/01/an"}
    u |= {f"ins/eq/1/b{b}/{x}" for b in (0, 9) for x in ("an", "freq")}   # band numbers just outside
    u |= {f"ins/eq/1/d{b}/{x}" for b in (0, 9) for x in ("dyn", "bereich")} | {"ins/eq/1/d1", "ins/eq/1/d1/zz", "ins/eq/1/d1/an", "ins/eq/1/b1/dyn", "ins/eq/1/d1/dyn_attack", "ins/mb/1/d1/dyn"}   # strand 5 slice 2: the dynamic EQ rows
    u |= {f"ins/mb/1/b{b}/{x}" for b in (0, 4) for x in ("schwelle", "umgehen")} | {"ins/mb/1/b1", "ins/mb/1/b1/zz", "ins/gate/1/b1/an", "ins/gate/1/sc", "ins/mb/1/sc"}
    u |= {f"ins/mb/1/u{b}/{x}" for b in (0, 4) for x in ("schwelle", "bereich")} | {"ins/mb/1/u1", "ins/mb/1/u1/zz", "ins/mb/1/u1/knie", "ins/mb/1/b1/bereich", "ins/eq/1/u1/schwelle", "ins/mb/1/sc/x"}   # strand 13 slice 4: the upward rows
    u |= {"ins/eq/1/b1", "ins/eq/1/b1/zz", "ins/eq/1/b11/an", "ins/saett/1/b1/an", "ins/trans/1/b1/an", "ins/bild/1/b1/breite", "ins/bild/1/breite", "ins/trans/1/sc", "ins/komp/1/b1/an", "ins/rack/1/an", "komp/1/an"}
    # the rack macro family: instance numbers and macro numbers just outside, a sibling name, a suffix
    u |= {"rack/0/m1", "rack/13/m1", "rack/01/m1", "rack/1/m0", "rack/1/m5", "rack/1/m11", "rack/1/m1/x", "rack/1/m", "rack/1", "rack", "rack/1/zz", "rack/1/m1x"}
    return sorted(u - set(kern))


def _pruefe_insert_regler(q: Quelle, befunde: list[str]) -> None:
    listen = insert_regler_listen(q)
    kern = listen["R01 Kern insert_zeilen.inc"]
    for name, ist in listen.items():
        if name != "R01 Kern insert_zeilen.inc":
            _diff(befunde, "Insert-Regler=Kern", sorted(kern), sorted(ist), name)
            for p in sorted(set(kern) & set(ist)):
                if any(abs(a - b) > 1e-6 for a, b in zip(ist[p], kern[p])):
                    befunde.append(f"Insert-Regler: {name} Bereich oder Vorgabe von {p} ist {list(ist[p])}, insert_zeilen.inc sagt {list(kern[p])}")
    pfad = pfad_regex(q)
    try:
        schema = json.loads(q.lies("djk/contract/schemas/defs.schema.json"))["$defs"]["regler_pfad"]["pattern"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"defs.schema.json: kein $defs.regler_pfad.pattern ({fehler})") from fehler
    for name in sorted(kern):
        if not pfad.search(name):
            befunde.append(f"Insert-Regler: R06 hand_bedienung.PFAD lehnt {name} ab")
        if not re.fullmatch(schema, name):
            befunde.append(f"Insert-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    for falsch in _ins_universum(kern):   # Gegenprobe: kein Muster zu weit
        if pfad.search(falsch):
            befunde.append(f"Insert-Regler: R06 hand_bedienung.PFAD nimmt {falsch} an")
        if re.fullmatch(schema, falsch):
            befunde.append(f"Insert-Regler: R07 defs.schema.json regler_pfad nimmt {falsch} an")
