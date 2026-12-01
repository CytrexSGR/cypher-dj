"""pruefe_namenslisten, part: group, routing and return controls (grp/<n>/*, pm/fader, return rows), moved unchanged out of check_name_lists.py.
The main file re-exports every name defined here."""
from __future__ import annotations

import json
import re

from check_name_lists import (  # noqa: E402
    ParserFehler,
    Quelle,
    _db,
    _diff,
    _index,
    _such,
)


# ---------------------------------------------------------------- 1.10 Slice 1: Gruppen-Regler und PM in allen Fundorten (A11)
def routing_regler_listen(q: Quelle) -> tuple[int, dict[str, list[str]]]:
    """grp/<n>/* und pm/fader je Fundort; n = GRP_REGLER_GRUPPEN aus controls.h. Nur im Arbeitsbaum (node)."""
    regler_h = q.lies("djk/core/signalbox/include/cypherdj/signalbox/controls.h")
    n = (int(_such(r"constexpr int GRP_REGLER_GRUPPEN = (\d+);", regler_h, "controls.h").group(1))
         + int(_such(r"constexpr int GRP_REGLER_GRUPPEN_NEU = (\d+);", regler_h, "controls.h").group(1)))   # nested groups task 1: groups 9..16 are the second constant
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    felder = re.findall(r'"grp/%d/([a-z_]+)"', cpp)
    if not felder:
        raise ParserFehler("controls.cpp: kein Pfad grp/%d/…, Parser blind oder Quelle umgebaut")
    if '"pm/fader"' not in cpp:
        raise ParserFehler("controls.cpp: kein Pfad pm/fader, Parser blind oder Quelle umgebaut")
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Kanäle und Regler-Pfade", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    zeilen = re.findall(r"^\| `grp/<n>/([a-z_]+)` \|", teil, re.M)
    if not zeilen or not re.search(r"^\| `pm/fader` \|", teil, re.M):
        raise ParserFehler("INTERFACES §1.5: keine Zeile grp/<n>/… oder pm/fader, Parser blind oder Quelle umgebaut")
    alle = lambda fs: sorted([f"grp/{i}/{f}" for i in range(1, n + 1) for f in fs] + ["pm/fader"])   # noqa: E731
    aus = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const k=await import('file://@@/djk/ui/public/curves.js');"
        "const l=await import('file://@@/djk/conductor/src/controls_info.ts');"
        "const s=(m)=>[...m].filter((p)=>(p.startsWith('grp/')&&!p.includes('/send/'))||p==='pm/fader');"
        "console.log(JSON.stringify({a:s(v.REGLER.keys()),z:s(k.ZIELE),l:s(l.REGLER.keys())}))")
    return n, {"R01 Kern controls.cpp": alle(felder), "R02 INTERFACES §1.5": alle(zeilen),
               "R03 Attrappe REGLER": sorted(aus["a"]), "R04 curves.js ZIELE": sorted(aus["z"]),
               "R05 controls_info.ts": sorted(aus["l"])}


def routing_fader_bereiche(q: Quelle) -> dict[str, tuple[float, float, float]]:
    """(min, max, vorgabe) von pm/fader je Fundort mit Wertebereich (−200..+6, Vorgabe 0). Nur im Arbeitsbaum."""
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    m = _such(r'neu\("pm/fader", -1, Rolle::pm_fader, (-?[\d.]+)f?, (-?[\d.]+)f?, (-?[\d.]+)f?,', cpp, "controls.cpp pm_fader")
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Kanäle und Regler-Pfade", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    z = _such(r"^\| `pm/fader` \| dB \| (\S+) bis (\S+) \| (\S+) \|", teil, "INTERFACES §1.5 pm/fader", re.M)
    aus = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const k=await import('file://@@/djk/ui/public/curves.js');"
        "const l=await import('file://@@/djk/conductor/src/controls_info.ts');"
        "const p='pm/fader',a=v.REGLER.get(p),r=l.REGLER.get(p);"
        "console.log(JSON.stringify({a:[a.min,a.max,a.vorgabe],l:[r.min,r.max,r.vorgabe],"
        "k:[k.wertAusMidi(p,0),k.wertAusMidi(p,1),k.vorgabe(p)]}))")
    return {"R01 Kern controls.cpp": (_db(m.group(1)), _db(m.group(2)), _db(m.group(3))),
            "R02 INTERFACES §1.5": (_db(z.group(1)), _db(z.group(2)), _db(z.group(3))),
            "R03 Attrappe REGLER": tuple(aus["a"]), "R04 curves.js (Griff 0 und 1, Vorgabe)": tuple(aus["k"]),
            "R05 controls_info.ts": tuple(aus["l"])}


def _pruefe_routing_regler(q: Quelle, befunde: list[str]) -> None:
    for name, ist in (bereiche := routing_fader_bereiche(q)).items():
        if any(abs(a - b) > 1e-3 for a, b in zip(ist, bereiche["R01 Kern controls.cpp"])):
            befunde.append(f"Routing-Fader-Bereich=Kern: {name} (min, max, vorgabe) {ist} statt {bereiche['R01 Kern controls.cpp']}")
    n, listen = routing_regler_listen(q)
    soll = listen["R01 Kern controls.cpp"]
    for name, ist in listen.items():
        if name != "R01 Kern controls.cpp":
            _diff(befunde, "Routing-Regler=Kern", soll, ist, name)
    pfad = re.compile(_such(r"export const PFAD = /(.*)/;", q.lies("djk/ui/hand_operation.ts"),
                            "hand_operation.ts").group(1).replace("\\/", "/"))
    try:
        schema = json.loads(q.lies("djk/contract/schemas/defs.schema.json"))["$defs"]["regler_pfad"]["pattern"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"defs.schema.json: kein $defs.regler_pfad.pattern ({fehler})") from fehler
    for name in soll:
        if not pfad.search(name):
            befunde.append(f"Routing-Regler: R06 hand_bedienung.PFAD lehnt {name} ab")
        if not re.fullmatch(schema, name):
            befunde.append(f"Routing-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    for falsch in (f"grp/{n + 1}/fader", "grp/0/fader", "grp/1/trim", "pm/pan", "pm/fader/x"):   # Gegenprobe: kein Muster zu weit
        if pfad.search(falsch):
            befunde.append(f"Routing-Regler: R06 hand_bedienung.PFAD nimmt {falsch} an")
        if re.fullmatch(schema, falsch):
            befunde.append(f"Routing-Regler: R07 defs.schema.json regler_pfad nimmt {falsch} an")


# ---------------------------------------------------------------- 1.10 Slice 3: Sends, Returns und Hall-Regler in allen Fundorten (A11)
RET_HALL_FELDER = ("an", "pre", "decay", "groesse", "tief", "highcut", "fahne")


def _kern_return_regler(q: Quelle) -> tuple[list[str], dict[str, tuple[float, float, float]]]:
    """Pfade und (min, max, vorgabe) der Send-, Return- und Hall-Regler aus controls.cpp (Quelle der Wahrheit). Nur im Arbeitsbaum."""
    regler_h = q.lies("djk/core/signalbox/include/cypherdj/signalbox/controls.h")
    nr = int(_such(r"constexpr int RET_REGLER_RETURNS = (\d+);", regler_h, "controls.h").group(1))
    ns = int(_such(r"constexpr int SPUR_REGLER_SPUREN = (\d+);", regler_h, "controls.h").group(1))
    ng = (int(_such(r"constexpr int GRP_REGLER_GRUPPEN = (\d+);", regler_h, "controls.h").group(1))
         + int(_such(r"constexpr int GRP_REGLER_GRUPPEN_NEU = (\d+);", regler_h, "controls.h").group(1)))   # nested groups task 1: groups 9..16 are the second constant
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    for muster in ('"spur/%d/send/%d"', '"grp/%d/send/%d"'):
        if muster not in cpp:
            raise ParserFehler(f"controls.cpp: kein Pfad {muster}, Parser blind oder Quelle umgebaut")
    felder = re.findall(r'"ret/%d/([a-z_]+)"', cpp)
    if not felder or "ret/%d/hall/an" not in cpp or "ret/%d/hall/%s" not in cpp:
        raise ParserFehler("controls.cpp: keine ret/%d/…-Pfade, Parser blind oder Quelle umgebaut")
    alle = re.findall(r'\{"([a-z]+)", Rolle::ret_hall_[a-z]+, (-?[\d.]+)f?\}', cpp)
    # two tables: returns 1..4 (old rows) and returns 5..8 (appended by K6), six values each and identical
    if len(alle) != 12 or alle[:6] != alle[6:]:
        raise ParserFehler(f"controls.cpp: {len(alle)} Hall-Werte statt 2x6 gleiche, Parser blind oder Quelle umgebaut")
    hall = [("an", None)] + alle[:6]
    pfade: list[str] = []
    snd = _such(r"Rolle::snd_spur, (-?[\d.]+)f?, (-?[\d.]+)f?, (-?[\d.]+)f?,", cpp, "controls.cpp snd_spur")
    retf = _such(r"Rolle::ret_fader, (-?[\d.]+)f?, (-?[\d.]+)f?, (-?[\d.]+)f?,", cpp, "controls.cpp ret_fader")
    for r in range(1, nr + 1):
        pfade += [f"spur/{n}/send/{r}" for n in range(1, ns + 1)] + [f"grp/{n}/send/{r}" for n in range(1, ng + 1)]
        pfade += [f"ret/{r}/{f}" for f in felder] + [f"ret/{r}/hall/{f}" for f, _ in hall]
    bereich: dict[str, tuple[float, float, float]] = {
        "spur/1/send/1": tuple(_db(snd.group(i)) for i in (1, 2, 3)),
        "ret/1/fader": tuple(_db(retf.group(i)) for i in (1, 2, 3)),
        "ret/1/hall/an": (0.0, 1.0, 1.0),
    }
    for f, v in hall[1:]:
        bereich[f"ret/1/hall/{f}"] = (0.0, 1.0, _db(v))
    return sorted(pfade), bereich


def return_regler_listen(q: Quelle) -> tuple[dict[str, list[str]], dict[str, dict[str, tuple[float, float, float]]]]:
    """Pfade und Wertebereiche je Fundort. Nur im Arbeitsbaum (node)."""
    kern, kbereich = _kern_return_regler(q)
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Kanäle und Regler-Pfade", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    zeilen = re.findall(r"^\| `ret/<r>/([a-z_/]+)`", teil, re.M)
    if not zeilen:
        raise ParserFehler("INTERFACES §1.5: keine Zeile ret/<r>/…, Parser blind oder Quelle umgebaut")
    hat_snd = {w: bool(re.search(rf"^\| `{w}/<n>/send/<r>`", teil, re.M)) for w in ("spur", "grp")}
    if not any(hat_snd.values()):
        raise ParserFehler("INTERFACES §1.5: keine Zeile spur|grp/<n>/send/<r>, Parser blind oder Quelle umgebaut")
    regler_h = q.lies("djk/core/signalbox/include/cypherdj/signalbox/controls.h")
    nr = int(_such(r"constexpr int RET_REGLER_RETURNS = (\d+);", regler_h, "controls.h").group(1))
    spec_pfade = [f"ret/{r}/{f}" for r in range(1, nr + 1) for f in zeilen]
    spec_pfade += [p for p in kern if "/send/" in p and hat_snd[p.split("/")[0]]]
    sbereich: dict[str, tuple[float, float, float]] = {}
    for pfad_spec, key in (("spur/<n>/send/<r>", "spur/1/send/1"), ("ret/<r>/fader", "ret/1/fader")):
        z = _such(rf"^\| `{re.escape(pfad_spec)}`[^|]*\| dB \| (\S+) (?:bis|to) (\S+) \| (\S+) \|", teil,
                  f"INTERFACES §1.5 {pfad_spec}", re.M)
        sbereich[key] = tuple(_db(z.group(i)) for i in (1, 2, 3))
    z = _such(r"^\| `ret/<r>/hall/an`[^|]*\|[^|]*\| (\S+)/(\S+) \| (\S+) \|", teil, "INTERFACES §1.5 ret/<r>/hall/an", re.M)
    sbereich["ret/1/hall/an"] = tuple(_db(z.group(i)) for i in (1, 2, 3))
    for f in RET_HALL_FELDER[1:]:
        z = re.search(rf"^\| `ret/<r>/hall/{f}`[^|]*\|[^|]*\| (\S+) (?:bis|to) (\S+) \| (\S+) \|", teil, re.M)
        if z:   # a missing row is reported as a missing path by the list comparison, not as a blind parser
            sbereich[f"ret/1/hall/{f}"] = tuple(_db(z.group(i)) for i in (1, 2, 3))
    probe = list(kbereich)
    aus = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const k=await import('file://@@/djk/ui/public/curves.js');"
        "const l=await import('file://@@/djk/conductor/src/controls_info.ts');"
        "const s=(m)=>[...m].filter((p)=>/^(spur|grp)\\/[0-9]+\\/send\\/[0-9]+$/.test(p)||p.startsWith('ret/'));"
        f"const ps={json.dumps(probe)};"
        "const b=(m)=>Object.fromEntries(ps.map((p)=>[p,[m.get(p)?.min,m.get(p)?.max,m.get(p)?.vorgabe]]));"
        "const kb=Object.fromEntries(ps.map((p)=>[p,[k.wertAusMidi(p,0),k.wertAusMidi(p,1),k.vorgabe(p)]]));"
        "console.log(JSON.stringify({a:s(v.REGLER.keys()),z:s(k.ZIELE),l:s(l.REGLER.keys()),ab:b(v.REGLER),lb:b(l.REGLER),kb}))")
    listen = {"R01 Kern controls.cpp": kern, "R02 INTERFACES §1.5": sorted(spec_pfade), "R03 Attrappe REGLER": sorted(aus["a"]),
              "R04 curves.js ZIELE": sorted(aus["z"]), "R05 controls_info.ts": sorted(aus["l"])}
    bereiche = {"R01 Kern controls.cpp": kbereich, "R02 INTERFACES §1.5": sbereich,
                "R03 Attrappe REGLER": {p: tuple(w) for p, w in aus["ab"].items()},
                "R04 curves.js (Griff 0 und 1, Vorgabe)": {p: tuple(w) for p, w in aus["kb"].items()},
                "R05 controls_info.ts": {p: tuple(w) for p, w in aus["lb"].items()}}
    return listen, bereiche


def _pruefe_return_regler(q: Quelle, befunde: list[str]) -> None:
    listen, bereiche = return_regler_listen(q)
    soll = listen["R01 Kern controls.cpp"]
    for name, ist in listen.items():
        if name != "R01 Kern controls.cpp":
            _diff(befunde, "Return-Regler=Kern", soll, ist, name)
    kern_b = bereiche["R01 Kern controls.cpp"]
    for name, bs in bereiche.items():
        for pfad, wert in bs.items():
            erwartet = kern_b[pfad]
            if name.startswith("R04") and erwartet[0] == -200.0 and erwartet[1] == 6.0:
                erwartet = (-200.0, 6.0, erwartet[2])   # the grip travel of a dB control starts silent
            if any(w is None or abs(w - e) > 1e-3 for w, e in zip(wert, erwartet)):
                befunde.append(f"Return-Bereich=Kern: {name} {pfad} (min, max, vorgabe) {wert} statt {erwartet}")
    pfad_re = re.compile(_such(r"export const PFAD = /(.*)/;", q.lies("djk/ui/hand_operation.ts"),
                               "hand_operation.ts").group(1).replace("\\/", "/"))
    try:
        schema = json.loads(q.lies("djk/contract/schemas/defs.schema.json"))["$defs"]["regler_pfad"]["pattern"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"defs.schema.json: kein $defs.regler_pfad.pattern ({fehler})") from fehler
    for name in soll:
        if not pfad_re.search(name):
            befunde.append(f"Return-Regler: R06 hand_bedienung.PFAD lehnt {name} ab")
        if not re.fullmatch(schema, name):
            befunde.append(f"Return-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    for falsch in ("spur/129/send/1", "spur/1/send/9", "spur/1/send/0", "grp/17/send/1", "ret/9/fader", "ret/0/fader", "ret/1/hall/mix",
                   "ret/1/send/1", "ret/1/trim"):   # Gegenprobe: kein Muster zu weit
        if pfad_re.search(falsch):
            befunde.append(f"Return-Regler: R06 hand_bedienung.PFAD nimmt {falsch} an")
        if re.fullmatch(schema, falsch):
            befunde.append(f"Return-Regler: R07 defs.schema.json regler_pfad nimmt {falsch} an")
