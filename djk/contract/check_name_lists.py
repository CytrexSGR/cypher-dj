#!/usr/bin/env python3
"""Vertragstest L3: Namenslisten für Tasten, Deck-Aktionen und Regler-Pfade gegeneinander.
1.10 Slice 1: dazu grp/<n>/* und pm/fader in denselben Fundorten.
S5r: dazu die Graph-Regler <kanal>/bk/<1..64> (Kanalmenge aus controls.cpp, in alle Fundorte getragen).
1.15 A2 (mix tools): dazu die 345 Werkzeug-Regler gate, util, mb, lim, spektrum/kanal (Quelle: tool_controls.h, strikt gelesen;
dazu INTERFACES §1.5, Attrappe REGLER, controls_info.ts mit Bereich und Vorgabe, hand_bedienung.PFAD und defs.schema.json
als Annahme-Menge gegen ein Universum aller Familien mal aller Kanäle; kein curves.js ZIELE, wie beim Kompressor).
D1 K1 (Spec A11): dazu die Spur-Regler spur/<n>/* in allen sieben Fundorten (Kern-Tabelle controls.cpp, §1.5,
Attrappe REGLER, curves.js ZIELE, controls_info.ts, hand_bedienung.PFAD, defs.schema.json regler_pfad) und die Gründe
(§16.2 mit Kern als Vergeber gegen Attrappe GRUENDE, Attrappe GRUENDE gegen osc.json, Grund-Literale im Kern-Quelltext
djk/core/src gegen osc.json). D1 K1 Slice 10: die Hand-Zielarten arr/<aktion> aus §7.2 gegen mapping.cpp, mapping.h
(ZielArt::arr), hand_in.h (/test/hand) und Attrappe hand.mjs ARR_ZIELE.

Quellen der Wahrheit: osc.json (Tasten), INTERFACES.md §7.2 (Deck-Aktionen; keine Maschinenquelle) und die
Regler-Tabelle der Attrappe (contract.mjs REGLER) gegen curves.js ZIELE, hand_bedienung.PFAD und die Mappings.
Both TS mirrors (Attrappe REGLER, controls_info.ts) expand their rows from djk/contract/regler_zeilen.ts. A family that is the same in both
(spur, grp, pm, returns, mix tools) is read once, as R03 Attrappe REGLER; the families that differ on purpose (bk, alias, spur bk, insert rows
from their two generated files) keep both locations.
Jede Liste wird mit eigenem Parser aus der Quelldatei gelesen; ein Parser, der nichts, eine leere Liste, die falsche
Zahl oder ein Token nicht versteht, wirft ParserFehler (nie ein leeres Grün). Fehlende Schlüssel und unlesbare Dateien
sind ebenfalls ParserFehler, nie ein Traceback. Die Encoder-Tasten (test_taste_pfad) und die /test/hand-Deck-Tasten
(deck_taste_pfad) kommen aus den Rümpfen dieser Funktionen in hand_in.h (Kommentare entfernt). Gelesen werden genau
die Ablehnungsbedingung vor `*t = k` und die ist_-Deklarationen samt r-Zugriffen; dort ist jede fremde Form
(strcmp statt Vergleich, Taste:: ohne hand::, r außerhalb der Deklarationen) ParserFehler. Beide Richtungen werden
verglichen: Encoder gegen INTERFACES (Encoder-Werte), Deck-Tasten gegen curves.js DECK_TASTEN. Der Annahme-Weg
(T09/T10) hat ein festes Soll (ANNAHME_SOLL), keine Wildcard.
NICHT geprüft (offen): Ablehnungen oder Tasten in anderer Form außerhalb der gelesenen Stellen von hand_in.h
(eigene if-Zweige oder strcmp in test_taste_pfad vor oder nach der Bedingung, Zugriffe über p statt r in
deck_taste_pfad, Überladungen dieser Funktionen); LED-Namen (§7.4, keine Maschinenquelle); der Abgleich der
Regler-Tabelle der Attrappe mit
stellwerk/regler.cpp (ein eigener Vergleich, hier nicht gelesen); ob hand_in.h die Tasten tatsächlich so verarbeitet,
wie der Rumpf sie ablehnt (nur Namen, kein Verhalten); ANNAHME_SOLL selbst ist hier festgelegt und kennt nur die
Begründung im Kommentar (server.ts:1685-1688), keine Maschinenquelle.
Container core V6: the expected channel sets no longer come from controls.cpp loops but from pult.json (generate_pult.py): four
containers (deck/1, deck/2, pad/1, pad/2), four buses, streams strom/1..16 with their bk rows, the player rows deck/1..4/stem/* and the
sends fx/3, fx/4 and master for bk. KERN_NUR = {"transport"}: the player suffix `transport` is a core row only (not hand-addressable,
not in the mock, not in the schema), so it is left out of every comparison. controls.cpp itself is read for markers only (see
pruefe_regler_marker): lane K builds its table from the generated pult_table.h and the checker demands the tokens, never a green
without them. The ranges of komp/sc, gate/sc and spektrum/kanal
come from name_list_universes.sc_ranges (D-V3) and are checked against the kernel rows, the contract text and the mock.
Aufruf: python3 djk/contract/check_name_lists.py [--wurzel DIR] [--rev GITREV]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

sys.dont_write_bytecode = True
HIER = Path(__file__).resolve().parent
sys.path.insert(0, str(HIER))
if __name__ == "__main__":   # run by path: the moved parts import this module by name, they must get this very module
    sys.modules.setdefault("pruefe_namenslisten", sys.modules[__name__])
import generate_pult as erzeuge_pult  # noqa: E402
import name_list_universes as nlu  # noqa: E402
import names_cache as namen_cache  # noqa: E402
import contract_text as vertragstext  # noqa: E402

# ---- begründete Ausnahmen: (Liste, Name) -> Grund. Jede Ausnahme MUSS einen Befund unterdrücken, den _diff sonst
# gemeldet hätte, sonst meldet der Test sie als veraltet. "*" deckt nur fehlende Namen, nie überzählige.
AUSNAHMEN = {
    ("T11 keyboard.h", "spielart_start"): "OFFEN: Softcontroller hat kein Kürzel; Absicht ungeprüft",
    ("T11 keyboard.h", "kiste_laden"): "OFFEN: Softcontroller hat kein Kürzel; Absicht ungeprüft",
    ("A05 hand.mjs DECK_AKTION", "pfl"): "pfl ist Regler-Pfad deck/<n>/pfl (REGLER), keine Deck-Aktion (mapping.h:38)",
    ("A03 names.cpp", "pfl"): "wie oben: pfl läuft als Regler",
    ("A02 mapping.h enum", "pfl"): "wie oben: der Enum kennt pfl nie, es ist Regler-Pfad deck/<n>/pfl (mapping.h:38)",
}
# Annahme-Weg der Seite: genau diese vier Knöpfe (server.ts:1685-1688), sonst 400 unbekannte_taste. Festes Soll statt
# Wildcard: Schrumpfen bis zur leeren Liste fällt auf.
ANNAHME_SOLL = ["annehmen", "freigabe", "stopp", "verwerfen"]


NODE_CACHE: dict | None = None   # optional node result cache (see names_cache.py); off by default, the tests set a dict


class ParserFehler(Exception):
    pass


class Quelle:
    """Dateien aus einem Verzeichnis oder aus einem Git-Stand (git show), nie schreibend."""

    def __init__(self, wurzel: Path | None = None, rev: str | None = None):
        self.wurzel = Path(wurzel).resolve() if wurzel else HIER.parents[1]
        self.rev = rev
        self._importiert: set[str] = set()
        self.gelesen: set[str] = set()   # alle Quelldateien dieses Laufs (die Tests kopieren genau diese)

    def lies(self, rel: str) -> str:
        self.gelesen.add(rel)
        try:
            if self.rev:
                return subprocess.run(["git", "-C", str(self.wurzel), "show", f"{self.rev}:{rel}"], check=True,
                                      capture_output=True, text=True).stdout
            return (self.wurzel / rel).read_text(encoding="utf-8")
        except (OSError, subprocess.CalledProcessError, UnicodeDecodeError) as fehler:
            raise ParserFehler(f"{rel}: nicht lesbar ({fehler})") from fehler

    def mappings(self) -> list[str]:
        d = "djk/config/controller"
        if self.rev:
            aus = subprocess.run(["git", "-C", str(self.wurzel), "ls-tree", "--name-only", f"{self.rev}:{d}"],
                                 check=True, capture_output=True, text=True).stdout.split()
            return [f"{d}/{n}" for n in aus if n.endswith(".json")]
        return sorted(str(p.relative_to(self.wurzel)) for p in (self.wurzel / d).glob("*.json"))

    def dateien(self, ordner: str, endung: str) -> list[str]:
        """Dateien eines Ordners mit dieser Endung (relativ zur Wurzel); nur im Arbeitsbaum (wie node_json)."""
        return sorted(str(p.relative_to(self.wurzel)) for p in (self.wurzel / ordner).glob("*" + endung))

    def _mit_importen(self, rel: str) -> None:
        """Books `rel` and every file it imports through a relative specifier (transitively), so that the tests copy what node loads."""
        if rel in self._importiert:
            return
        self._importiert.add(rel)
        self.gelesen.add(rel)
        pfad = self.wurzel / rel
        if pfad.suffix not in (".js", ".mjs", ".ts") or not pfad.is_file():
            return
        text = pfad.read_text(encoding="utf-8")
        for spez in re.findall(r"""(?:from|import)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]""", text):
            ziel = Path(os.path.normpath(Path(rel).parent / spez)).as_posix()
            self._mit_importen(ziel)

    def node_json(self, ausdruck: str):
        """Wertet ein ES-Modul-Skript in node aus (nur Lesen). Nur im Arbeitsbaum möglich."""
        if self.rev:
            raise ParserFehler("node-Auswertung nur im Arbeitsbaum")
        for rel in re.findall(r"@@/([^'\"]+)", ausdruck):
            self._mit_importen(rel)
        return namen_cache.node_json(self.wurzel, ausdruck, NODE_CACHE, ParserFehler)


def _strip_cpp(text: str) -> str:
    return re.sub(r"//[^\n]*", "", text)


def _namen(text: str) -> list[str]:
    return [dopp or einf for dopp, einf in re.findall(r'"([^"]+)"|\'([^\']+)\'', text)]


def _such(muster: str, text: str, wo: str, flags: int = 0) -> re.Match:
    treffer = re.search(muster, text, flags)
    if not treffer:
        raise ParserFehler(f"{wo}: Muster nicht gefunden ({muster[:50]}), Parser blind oder Quelle umgebaut")
    return treffer


def pfad_regex(q: Quelle) -> re.Pattern:
    """hand_bedienung.PFAD as a Python regex. The page builds it from pult.json at load time, so node evaluates the module and
    hands over the finished source (JS escapes `/` in it as `\\/`, which Python does not need). Only in the working tree."""
    if getattr(q, "_pfad_regex", None) is None:
        quelle = q.node_json(
            "const h=await import('file://@@/djk/ui/hand_operation.ts');"
            "console.log(JSON.stringify(h.PFAD.source))")
        if not isinstance(quelle, str) or not quelle:
            raise ParserFehler("hand_operation.ts: PFAD hat keinen Quelltext, Parser blind oder Quelle umgebaut")
        q._pfad_regex = re.compile(quelle.replace("\\/", "/"))
    return q._pfad_regex


def _index(text: str, marke: str, wo: str, ab: int = 0) -> int:
    pos = text.find(marke, ab)
    if pos < 0:
        raise ParserFehler(f"{wo}: Marke {marke!r} nicht gefunden, Parser blind oder Quelle umgebaut")
    return pos


# Normalform einer Deck-Aktion: Zahlen im Namen werden zum Platzhalter, wie §7.2 sie schreibt
_PLATZHALTER = [
    (r"^(hotcue|hotcue_setzen)/\d+$", r"\1/<nr>"),
    (r"^(roll|loop)/[\d.]+$", r"\1/<beats>"),
    (r"^sprung/[+-][\d.]+$", "sprung/<+-beats>"),
]


def norm_aktion(aktion: str) -> str:
    for muster, ersatz in _PLATZHALTER:
        aktion = re.sub(muster, ersatz, aktion)
    return aktion


# hand.mjs DECK_AKTION steht als Regex-Quelltext; jede Zahlenklasse wird zu einem Beispielwert, in dieser Reihenfolge
_ZAHLENKLASSEN = [
    (r"\\/\[0-9\.\]\+", "/1.5"),
    (r"\\/\[\+-\]\[0-9\.\]\+", "/+1.5"),
    (r"\\/\[1-8\]", "/1"),
]


def _regex_alternative_zu_aktion(alternative: str) -> str:
    for muster, beispiel in _ZAHLENKLASSEN:
        alternative = re.sub(muster, beispiel, alternative)
    return norm_aktion(alternative.replace("\\/", "/"))


def _rumpf(text: str, kopf: str, wo: str) -> str:
    """Rumpf einer Funktion von der Signatur bis zur schließenden Klammer in Spalte 0 (Quelle ist so formatiert)."""
    start = _index(text, kopf, wo)
    return text[start:_index(text, "\n}", f"{wo} (Ende von {kopf})", start)]


def _encoder_aus_hand_ein(hand_ein: str) -> list[str]:
    """Tasten, die test_taste_pfad (/test/hand taste/<name>) ablehnt: genau die Bedingung des if vor `*t = k`.
    Jede andere Form als `k == hand::Taste::<name>` verbunden mit `||` ist ParserFehler."""
    wo = "hand_in.h test_taste_pfad"
    rumpf = _strip_cpp(_rumpf(hand_ein, "inline bool test_taste_pfad(", wo))
    treffer = re.search(r"if \(([^;]*?)\)\s*return false;\s*\*t = k;", rumpf)
    if not treffer:
        raise ParserFehler(f"{wo}: Ablehnungsbedingung vor '*t = k;' nicht gefunden, Parser blind oder Quelle umgebaut")
    bedingung = " ".join(treffer.group(1).split())
    if not re.fullmatch(r"k == hand::Taste::\w+( \|\| k == hand::Taste::\w+)*", bedingung):
        raise ParserFehler(f"{wo}: Bedingung hat eine unbekannte Form (erlaubt: k == hand::Taste::<name> mit ||): "
                           f"{bedingung}")
    return sorted(set(re.findall(r"hand::Taste::(\w+)", bedingung)))


def _deck_tasten_aus_hand_ein(hand_ein: str) -> list[str]:
    """Deck-Tasten, die deck_taste_pfad (/test/hand deck/<n>/<name>) annimmt: jede `const bool ist_<x> = r[0] == ...
    && r[n] == '\\0';` im Rumpf. Alles andere im Rumpf, was r benutzt, und jede ist_-Variable, die das abschließende
    if nicht verwendet (oder umgekehrt), ist ParserFehler."""
    wo = "hand_in.h deck_taste_pfad"
    rumpf = _strip_cpp(_rumpf(hand_ein, "inline bool deck_taste_pfad(", wo))
    deklarationen = re.findall(r"const bool ist_(\w+) = ([^;]*);", rumpf)
    if not deklarationen:
        raise ParserFehler(f"{wo}: keine ist_-Deklaration gefunden, Parser blind oder Quelle umgebaut")
    tasten = []
    for name, ausdruck in deklarationen:
        if not re.fullmatch(r"(r\[\d\] == '[^'\\]' && )+r\[\d\] == '\\0'", ausdruck.strip()):
            raise ParserFehler(f"{wo}: ist_{name} hat eine unbekannte Form: {ausdruck.strip()}")
        tasten.append("".join(re.findall(r"r\[\d\] == '([^'\\])'", ausdruck)))
    rest = re.sub(r"const bool ist_\w+ = [^;]*;", "", rumpf)
    rest = rest.replace("const char* r = p + 7;", "")
    abnahme = re.search(r"if \((!ist_\w+(?: && !ist_\w+)*)\) return false;", rest)
    if not abnahme:
        raise ParserFehler(f"{wo}: abschließendes 'if (!ist_.. && ..) return false;' nicht gefunden")
    rest = rest.replace(abnahme.group(0), "")
    benutzt = sorted(x[1:].removeprefix("ist_") for x in abnahme.group(1).split(" && "))
    if benutzt != sorted(n for n, _ in deklarationen):
        abweichend = sorted(set(benutzt) ^ {n for n, _ in deklarationen})
        raise ParserFehler(f"{wo}: Deklaration und abschließendes if stimmen nicht überein bei "
                           f"{['ist_' + n for n in abweichend]}")
    if re.search(r"\br\b", rest):
        raise ParserFehler(f"{wo}: r wird außerhalb der ist_-Deklarationen benutzt (neue Taste auf anderem Weg?)")
    return sorted(tasten)


def _encoder_aus_spec(spec: str) -> list[str]:
    """INTERFACES: `taste/<name>` mit den Namen aus §5.8 ohne die Encoder-Werte (`a`, `b`, ...)."""
    treffer = re.search(r"without the\s+encoder values \(([^)]*)\)", spec)
    if not treffer:
        raise ParserFehler("INTERFACES: 'without the encoder values (...)' nicht gefunden, "
                           "Parser blind oder Text umgebaut")
    namen = re.findall(r"`([^`]+)`", treffer.group(1))
    if not namen:
        raise ParserFehler("INTERFACES: Encoder-Werte ohne Namen in Backticks")
    return sorted(namen)


def _mapping_json(q: Quelle, rel: str) -> list[dict]:
    try:
        eintraege = json.loads(q.lies(rel))["eintraege"]
    except (ValueError, KeyError, TypeError) as fehler:
        raise ParserFehler(f"{rel}: kein Mapping mit 'eintraege' ({fehler})") from fehler
    for nr, eintrag in enumerate(eintraege):
        if not isinstance(eintrag, dict) or not isinstance(eintrag.get("ziel"), str):
            raise ParserFehler(f"{rel}: Eintrag {nr} hat kein 'ziel' als Text: {str(eintrag)[:120]}")
    return eintraege


# ---------------------------------------------------------------- Parser: Tasten
def tasten_listen(q: Quelle) -> dict[str, list[str]]:
    listen: dict[str, list[str]] = {}
    try:
        listen["T02 osc.json"] = json.loads(q.lies("djk/contract/osc.json"))["werte"]["taste"]["liste"]
    except (ValueError, KeyError, TypeError) as fehler:
        raise ParserFehler(f"osc.json: werte.taste.liste fehlt oder ist unlesbar ({fehler!r})") from fehler
    listen["T01 INTERFACES §5.8"] = vertragstext.tasten(q.lies("docs/architecture/INTERFACES.md"))
    adressen_h = q.lies("djk/contract/osc_addresses.h")
    listen["T03 osc_addresses.h"] = _namen(
        _such(r"array<std::string_view, \d+> taste\{([^}]*)\}", adressen_h, "osc_addresses.h").group(1))
    adressen_ts = q.lies("djk/contract/osc_addresses.ts")
    listen["T04 osc_addresses.ts"] = _namen(
        _such(r"export const TASTE = \[([^\]]*)\]", adressen_ts, "osc_addresses.ts").group(1))
    namen_cpp = q.lies("djk/core/hand/src/names.cpp")
    listen["T05 names.cpp"] = _namen(
        _such(r"TASTEN_NAMEN\[TASTEN\]\s*=\s*\{([^}]*)\}", namen_cpp, "names.cpp").group(1))
    mapping_h = _strip_cpp(q.lies("djk/core/hand/include/hand/mapping.h"))
    enum_taste = _such(r"enum class Taste : uint8_t \{([^}]*)\}", mapping_h, "mapping.h").group(1)
    listen["T06 mapping.h enum"] = [x.strip() for x in enum_taste.split(",") if x.strip()]
    test_namen = q.lies("djk/core/hand/tests/test_names.cpp")
    listen["T07 test_names.cpp"] = _namen(
        _such(r"const char\* namen\[\] = \{([^}]*)\}", test_namen, "test_names.cpp").group(1))
    hand_mjs = q.lies("djk/contract/mock_core/hand.mjs")
    listen["T08 hand.mjs TASTEN"] = _namen(
        _such(r"const TASTEN = new Set\(\[([^\]]*)\]", hand_mjs, "hand.mjs").group(1))
    server_ts = q.lies("djk/ui/server.ts")
    listen["T09 server.ts TASTEN"] = _namen(_such(r"const TASTEN = \[([^\]]*)\]", server_ts, "server.ts").group(1))
    # the page keys moved from app.js to stream.js (1868940b); the list keeps its name, the other checks refer to it
    strom_js = q.lies("djk/ui/public/stream.js")
    # strand 9: stop and release first switch the page server's brake, so they sit in a second loop of [name, on] pairs
    paare = _such(r"for \(const \[n, an\] of \[((?:\['[a-z_]+', (?:true|false)\],? ?)+)\]\) \{", strom_js, "stream.js").group(1)
    einfach = _namen(_such(r"for \(const n of \[([^\]]*)\]\) \$\(`#t-", strom_js, "stream.js").group(1))
    if not einfach:
        raise ParserFehler("T10 app.js Tasten: the plain key loop in stream.js is empty, parser blind or source rebuilt")
    listen["T10 app.js Tasten"] = einfach + re.findall(r"\['([a-z_]+)'", paare)
    tastatur_h = q.lies("djk/tools/softcontroller/keyboard.h")
    listen["T11 keyboard.h"] = sorted(set(re.findall(r'"taste/([a-z_]+)"', tastatur_h)))
    soft = _mapping_json(q, "djk/config/controller/softcontroller.json")
    listen["T12 softcontroller.json"] = sorted({e["ziel"][6:] for e in soft if e["ziel"].startswith("taste/")})
    hand_ein_h = q.lies("djk/core/include/cypherdj/hand_in.h")
    listen["T13 hand_in.h Encoder"] = _encoder_aus_hand_ein(hand_ein_h)
    listen["T14 INTERFACES Encoder-Werte"] = _encoder_aus_spec(q.lies("docs/architecture/INTERFACES.md"))
    leer = [name for name, liste in listen.items() if not liste]
    if leer:
        raise ParserFehler(f"leere Liste(n) {leer}: Quelle leergeräumt oder Parser blind")
    return listen


# ---------------------------------------------------------------- Parser: Deck-Aktionen
MAPN = {"hotcue": "hotcue/<nr>", "hotcue_setzen": "hotcue_setzen/<nr>", "roll": "roll/<beats>",
        "sprung": "sprung/<+-beats>", "loop_fest": "loop/<beats>"}
# Regler-Pfade unter deck/<n>/, die keine Aktion sind (Kanalzug, Zuweisung, Kompressor)
_KEINE_AKTION = r"^(fader|trim|eq/|kill/|filter|send/|stem/|xseite|ziel|komp/)"
_AKTION_TOKEN = r"[a-z_]+(/<[a-z+\-]+>)?"


def _spec_aktionen(spec: str) -> list[str]:
    """§7.2: die Aktionsliste hinter `deck/<n>/<aktion>`. Ein Token außerhalb des Namensmusters ist ein Fehler."""
    wo = "INTERFACES §7.2"
    start = _index(spec, "- `ziel`: a control path (§1.5)", wo)
    stueck = spec[start:_index(spec, "- `quant`", wo, start)]
    teil = stueck[_index(stueck, "`deck/<n>/<aktion>`", wo):_index(stueck, "`tempo`", wo)]
    tokens = [t.replace("<±beats>", "<+-beats>") for t in re.findall(r"`([^`]+)`", teil)[1:]]
    verworfen = [t for t in tokens if not re.fullmatch(_AKTION_TOKEN, t)]
    if verworfen:
        raise ParserFehler(f"{wo}: Token passt nicht ins Aktionsmuster {_AKTION_TOKEN}: {verworfen}")
    return sorted(tokens)


def aktionen_listen(q: Quelle) -> dict[str, list[str]]:
    listen: dict[str, list[str]] = {}
    listen["A01 INTERFACES §7.2"] = _spec_aktionen(q.lies("docs/architecture/INTERFACES.md"))
    mapping_h = _strip_cpp(q.lies("djk/core/hand/include/hand/mapping.h"))
    enum_aktion = _such(r"enum class DeckAktion : uint8_t \{([^}]*)\}", mapping_h, "mapping.h").group(1)
    listen["A02 mapping.h enum"] = sorted({MAPN.get(x.strip(), x.strip()) for x in enum_aktion.split(",") if x.strip()})
    namen_cpp = q.lies("djk/core/hand/src/names.cpp")
    tabelle = _such(r"AKTIONEN\[\] = \{(.*?)\};", namen_cpp, "names.cpp", re.S).group(1)
    aus_schalter = re.findall(r'case DeckAktion::(\w+): return "', namen_cpp)
    aus_tabelle = re.findall(r'\{"(\w+)", DeckAktion', tabelle)
    listen["A03 names.cpp"] = sorted({MAPN.get(x, x) for x in aus_tabelle} | {MAPN.get(x, x) for x in aus_schalter})
    mapping_cpp = q.lies("djk/core/hand/src/mapping.cpp")
    praefixe = re.findall(r'strncmp\(a, "([a-z_]+)/", \d+\)', mapping_cpp)
    listen["A04 mapping.cpp Präfixe"] = sorted({{**MAPN, "loop": "loop/<beats>"}.get(p, p + "/<x>") for p in praefixe})
    hand_mjs = q.lies("djk/contract/mock_core/hand.mjs")
    alternativen = _such(r"const DECK_AKTION = /\^deck\\/\(\[1-4\]\)\\/\((.*?)\)\$/;", hand_mjs,
                         "hand.mjs DECK_AKTION").group(1)
    listen["A05 hand.mjs DECK_AKTION"] = sorted({_regex_alternative_zu_aktion(a) for a in alternativen.split("|")})
    kurven_js = q.lies("djk/ui/public/curves.js")
    listen["A06 curves.js DECK_TASTEN"] = sorted(
        _namen(_such(r"const DECK_TASTEN = \[([^\]]*)\]", kurven_js, "curves.js").group(1)))
    listen["A07 hand_in.h /test/hand"] = _deck_tasten_aus_hand_ein(q.lies("djk/core/include/cypherdj/hand_in.h"))
    leer = [name for name, liste in listen.items() if not liste]
    if leer:
        raise ParserFehler(f"leere Liste(n) {leer}: Quelle leergeräumt oder Parser blind")
    deck_ziel = re.compile("^" + nlu.player_alternation(_pult(q)) + "/(.+)$")
    for rel in q.mappings():
        ziele = [e["ziel"] for e in _mapping_json(q, rel)]
        aktionen = set()
        for ziel in ziele:
            treffer = deck_ziel.match(ziel)
            if treffer and not re.match(_KEINE_AKTION, treffer.group(1)):
                aktionen.add(norm_aktion(treffer.group(1)))
        listen[f"A1x {Path(rel).name}"] = sorted(aktionen)
    return listen


# ---------------------------------------------------------------- Regeln
def _diff(befunde: list[str], regel: str, soll: list[str], ist: list[str], ort_ist: str,
          ausnahme_von: str | None = None, genutzt: set | None = None) -> None:
    """Meldet Namen, die in soll stehen und in ist fehlen (fehlt) oder umgekehrt (extra), abzüglich begründeter
    Ausnahmen. Als genutzt gilt eine Ausnahme nur, wenn sie hier einen Befund tatsächlich unterdrückt hat."""
    fehlt = set(soll) - set(ist)
    extra = set(ist) - set(soll)
    for art, menge in (("fehlt", fehlt), ("steht ohne Vertrag", extra)):
        for name in sorted(menge):
            schluessel = [(ausnahme_von, name)] + ([(ausnahme_von, "*")] if art == "fehlt" else [])
            getroffen = next((k for k in schluessel if k in AUSNAHMEN), None)
            if getroffen:
                if genutzt is not None:
                    genutzt.add(getroffen)
            else:
                befunde.append(f"{regel}: {ort_ist} {art}: {name}")


def _pruefe_tasten(q: Quelle, befunde: list[str], genutzt: set) -> list[str]:
    tasten = tasten_listen(q)
    vertrag = tasten["T02 osc.json"]
    encoder = tasten["T13 hand_in.h Encoder"]
    if len(vertrag) != len(set(vertrag)) or not vertrag:
        befunde.append("Tasten: osc.json leer oder doppelt")
    for liste in ("T01 INTERFACES §5.8", "T03 osc_addresses.h", "T04 osc_addresses.ts", "T05 names.cpp",
                  "T06 mapping.h enum", "T07 test_names.cpp", "T08 hand.mjs TASTEN"):
        _diff(befunde, "Tasten=osc.json", vertrag, tasten[liste], liste, liste, genutzt)
    for liste in ("T05 names.cpp", "T06 mapping.h enum"):   # Index = Enum-Wert (static_cast<Taste>(i) in names.cpp)
        if tasten[liste] != vertrag:
            befunde.append(f"Tasten-Reihenfolge: {liste} weicht von osc.json ab (Index ist Enum-Wert)")
    _diff(befunde, "Encoder=§19.0", tasten["T14 INTERFACES Encoder-Werte"], encoder, "T13 hand_in.h Encoder")
    for name in encoder:
        if name not in vertrag:
            befunde.append(f"Encoder: hand_in.h lehnt {name} ab, osc.json kennt es nicht")
    # Annahme-Weg: Server und Seite gleich und gleich ANNAHME_SOLL, Teilmenge des Vertrags und von hand.mjs, keine
    # Encoder (Kern lehnt sie ab).
    server, seite = tasten["T09 server.ts TASTEN"], tasten["T10 app.js Tasten"]
    if sorted(server) != sorted(seite):
        befunde.append(f"Annahme-Weg: server.ts {server} != app.js {seite}")
    for liste in ("T09 server.ts TASTEN", "T10 app.js Tasten"):
        for name in sorted(set(tasten[liste]) - set(vertrag)):
            befunde.append(f"Annahme-Weg=osc.json: {liste} steht ohne Vertrag: {name}")
        if sorted(tasten[liste]) != ANNAHME_SOLL:
            befunde.append(f"Annahme-Weg: {liste} {sorted(tasten[liste])} weicht vom Soll {ANNAHME_SOLL} ab")
    for name in server:
        if name in encoder:
            befunde.append(f"Annahme-Weg: server.ts lässt Encoder-Taste {name} zu, der Kern lehnt sie ab (hand_in.h)")
        if name not in tasten["T08 hand.mjs TASTEN"]:
            befunde.append(f"Annahme-Weg: {name} fehlt in hand.mjs")
    # Softcontroller: keyboard.h = Mapping, beide Teilmenge; Lücken nur als begründete Ausnahme
    if tasten["T11 keyboard.h"] != tasten["T12 softcontroller.json"]:
        abweichung = sorted(set(tasten["T11 keyboard.h"]) ^ set(tasten["T12 softcontroller.json"]))
        befunde.append(f"Softcontroller: keyboard.h {abweichung} weicht von softcontroller.json ab")
    softcontroller = "T11 keyboard.h"
    _diff(befunde, "Softcontroller-Tasten", vertrag, tasten[softcontroller], softcontroller, softcontroller, genutzt)
    return vertrag


def _pruefe_aktionen(q: Quelle, befunde: list[str], genutzt: set) -> None:
    listen = aktionen_listen(q)
    spec = listen["A01 INTERFACES §7.2"]
    hand_mjs = listen["A05 hand.mjs DECK_AKTION"]
    praefixe = listen["A04 mapping.cpp Präfixe"]
    if not spec:
        befunde.append("Deck-Aktionen: §7.2 leer")
    # pfl ist in §7.2 eine Aktion, im Kern aber ein Regler-Pfad: A02, A03 und A05 kennen es nur über begründete
    # Ausnahmen
    _diff(befunde, "Aktionen=§7.2", spec, listen["A02 mapping.h enum"], "A02 mapping.h enum", "A02 mapping.h enum",
          genutzt)
    _diff(befunde, "Aktionen=§7.2", spec, listen["A03 names.cpp"], "A03 names.cpp", "A03 names.cpp", genutzt)
    _diff(befunde, "Aktionen=§7.2", spec, hand_mjs, "A05 hand.mjs DECK_AKTION", "A05 hand.mjs DECK_AKTION", genutzt)
    for name in praefixe:
        if name.endswith("/<x>") or name not in spec:
            befunde.append(f"Aktionen: mapping.cpp parst Präfix {name}, §7.2 kennt es nicht")
    for name in spec:
        if "<" in name and name not in praefixe:
            befunde.append(f"Aktionen: §7.2 nennt {name}, mapping.cpp hat keinen Zweig dafür")
    _diff(befunde, "Deck-Tasten=curves.js", listen["A06 curves.js DECK_TASTEN"], listen["A07 hand_in.h /test/hand"],
          "A07 hand_in.h /test/hand")
    for liste in ("A06 curves.js DECK_TASTEN", "A07 hand_in.h /test/hand"):
        for name in listen[liste]:
            if name not in spec:
                befunde.append(f"Aktionen: {liste} kennt {name}, §7.2 nicht")
    for liste, aktionen in listen.items():
        if not liste.startswith("A1x"):
            continue
        # jedes Mapping unter config/controller: nur Aktionen, die §7.2 kennt UND hand.mjs akzeptiert
        for name in aktionen:
            if name not in spec:
                befunde.append(f"Mapping {liste}: Ziel deck/<n>/{name} ist nicht in §7.2")
            elif name not in hand_mjs and name != "pfl":
                befunde.append(
                    f"Mapping {liste}: Ziel deck/<n>/{name} lehnt die Attrappe hand.mjs ab (unbekannter_regler)")


# ---------------------------------------------------------------- container core V6: pult.json as the source of the expected sets
KERN_NUR = {"transport"}   # player suffixes that are core rows only: not hand-addressable, not in the mock, not in the schema
PULT_FAMILIEN_ANFANG = {"bus", "strom", "erz"}   # first path segment of the row families that pult.json describes besides the containers


def familien_anfang(d: dict) -> set:
    """First path segment of every row family that pult.json describes: the fixed ones and the first segment of each container path."""
    return PULT_FAMILIEN_ANFANG | {c["pfad"].split("/", 1)[0] for c in d["container"]}
PULT_REL = "djk/contract/pult.json"


def _pult(q: Quelle) -> dict:
    """pult.json, validated by erzeuge_pult.laden; every fault is a ParserFehler (never a silent empty set). Working tree only."""
    q.lies(PULT_REL)   # book-keeping: the tests copy exactly the files the checker read
    q.lies("djk/contract/pult.ts")   # the Attrappe imports it; registered so that the mutation tests copy it
    try:
        return erzeuge_pult.laden(q.wurzel / PULT_REL)
    except erzeuge_pult.PultFehler as fehler:
        raise ParserFehler(f"{PULT_REL}: {fehler}") from fehler


def pult_pfade(d: dict) -> list[str]:
    """Every expanded control path of the four families (zug, bus, player, strom) without the KERN_NUR rows, in family order."""
    aus = [p for fam in erzeuge_pult.FAMILIEN for p in erzeuge_pult.regler_pfade(d, fam)]
    return [p for p in aus if p.split("/", 2)[-1] not in KERN_NUR]


def kanten_soll(d: dict) -> list[str]:
    """The console topology derived from the name lists alone (independent of the `kanten` section): every container reaches master and each bus
    over its target switch, feeds each send path, and can be pre-listened to cue; every bus reaches master, feeds each send path and cue;
    every send path reaches master."""
    aus = []
    for c in d["container"]:
        aus += [f"{c['id']}>{z}:signal" for z in [d["master"], *d["busse"]]]
        aus += [f"{c['id']}>{f}:send" for f in d["sends"]] + [f"{c['id']}>{d['cue']}:signal"]
    for b in d["busse"]:
        aus += [f"{b}>{d['master']}:signal", f"{b}>{d['cue']}:signal"] + [f"{b}>{f}:send" for f in d["sends"]]
    aus += [f"{f}>{d['master']}:signal" for f in d["sends"]]
    return aus


def _pruefe_kanten(q: Quelle, befunde: list[str]) -> None:
    """pult.json `kanten` (the topology of the graph view) against the name lists: the same edge set, and every carrying row exists."""
    d = _pult(q)
    liste = erzeuge_pult.kanten_liste(d)
    _diff(befunde, "Kanten=Namenslisten", sorted(kanten_soll(d)), sorted(f"{k['von']}>{k['nach']}:{k['art']}" for k in liste),
          "K01 pult.json kanten")
    zeilen = set(pult_pfade(d))
    for k in liste:
        if "zeile" in k and k["zeile"] not in zeilen:
            befunde.append(f"Kanten: {k['von']} -> {k['nach']} names the row {k['zeile']}, which pult.json does not describe")


def ist_alias(d: dict, name: str) -> bool:
    """`erz/<n>/<suffix>` with n in alias_stroeme and suffix in alias_suffixe (`bk/<k>` for k in 1..bk_n): a row of the page server's alias layer
    (`alias: true` in pult.json). The core has no such row, so the Attrappe does not carry it; the pages and the controller maps address it."""
    m = re.fullmatch(r"erz/(\d+)/(.+)", name)
    if not m or int(m.group(1)) not in d["alias_stroeme"]:
        return False
    k = re.fullmatch(r"bk/([1-9]\d*)", m.group(2))
    return (1 <= int(k.group(1)) <= d["bk_n"]) if k else m.group(2) in d["alias_suffixe"]


def alias_zu_strom(d: dict, name: str) -> str:
    """The core row an alias bk row stands for (`erz/<n>/bk/<k>` is `strom/<n>/bk/<k>`); every other name stays."""
    return re.sub(r"^erz/(\d+)/bk/", r"strom/\1/bk/", name) if ist_alias(d, name) else name


def _container_pfade(d: dict) -> list[str]:
    return [c["pfad"] for c in d["container"]]


_KANALZUG_ZIEL = r"^{deck}/(fader|trim|eq|kill|filter|send|stem|xseite|ziel|komp|pfl)"


def _pruefe_mappings(q: Quelle, befunde: list[str], tasten_vertrag: list[str]) -> None:
    """Ziele aller Mappings, die keine Regler sind: taste/<name> im Vertrag, deck/<n> mit n von 1 bis 4."""
    d = _pult(q)
    for rel in q.mappings():
        for eintrag in _mapping_json(q, rel):
            ziel = eintrag["ziel"]
            if ziel.startswith("taste/") and ziel[6:] not in tasten_vertrag:
                befunde.append(f"Mapping {Path(rel).name}: Taste-Ziel {ziel} ist nicht in osc.json")
            if ziel.startswith("deck/") and not re.match("^" + nlu.player_alternation(d) + "/", ziel):
                befunde.append(f"Mapping {Path(rel).name}: Ziel {ziel}: Deck-Nummer außerhalb 1 bis {nlu.player_count(d)}")


def _pruefe_regler(q: Quelle, befunde: list[str]) -> None:
    ausgewertet = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const k=await import('file://@@/djk/ui/public/curves.js');"
        "console.log(JSON.stringify({r:[...v.REGLER.keys()],z:[...k.ZIELE]}))")
    regler, ziele = set(ausgewertet["r"]), set(ausgewertet["z"])
    pfad = pfad_regex(q)
    for name in sorted(regler):
        if not pfad.search(name):
            befunde.append(f"Regler: attrappe REGLER kennt {name}, R06 hand_bedienung.PFAD lehnt es ab")
    d_alias = _pult(q)
    for name in sorted(ziele - regler):
        if ist_alias(d_alias, name):
            continue   # alias row erz/<n>/<suffix>: lives in the page server, not in the core (decision X1), so the Attrappe does not carry it
        if not re.fullmatch(nlu.player_alternation(d_alias) + r"/(play|cue)", name):   # deck keys of all four decks (80c70be7) are not controls
            befunde.append(f"Regler: R04 curves.js ZIELE enthält {name}, attrappe REGLER nicht")
    # container core V6: the Attrappe carries exactly the rows pult.json describes (minus KERN_NUR) in its families; every other family
    # (master, cue, fx, spur, grp, ret, ins, rack, ...) is not described there and is read by the checks below
    familien = familien_anfang(_pult(q))
    soll = pult_pfade(_pult(q)) + [r for r in nlu.chain_rows(_pult(q)) if r.split("/", 1)[0] in familien]   # plus the effect-chain rows
    _diff(befunde, "Regler=pult.json", sorted(soll),
          sorted(r for r in regler if r.split("/", 1)[0] in familien), "R03 Attrappe REGLER")
    arr_ziele = set(re.findall(r"'([a-z_/]+)'", _such(r"const ARR_ZIELE = new Set\(\[(.*?)\]\)",
                                                       q.lies("djk/contract/mock_core/hand.mjs"), "hand.mjs ARR_ZIELE").group(1)))
    practice_key = _such(r"export const PRACTICE_KEY = '(modul/[a-z_/]+)';", q.lies("djk/ui/areas/practice/area.ts"), "practice/area.ts PRACTICE_KEY").group(1)
    for rel in q.mappings():
        for eintrag in _mapping_json(q, rel):
            ziel = eintrag["ziel"]
            if ziel.startswith(("taste/", "deck/")) and not re.match(_KANALZUG_ZIEL.format(deck=nlu.player_alternation(d_alias)), ziel):
                continue   # Tasten und Deck-Aktionen laufen über die Listen oben, nicht über REGLER
            if ziel.startswith("arr/") and ziel in arr_ziele:
                continue   # hand target kind of the arrangement (mock_core/hand.mjs ARR_ZIELE), not a control row
            if ist_alias(d_alias, ziel):
                continue   # alias row of the page server (checked against alias_suffixe), the controller maps address streams through it
            if ziel == practice_key:
                continue   # page target: the core only reports it (/e/seitenziel), the practice room of the page server acts on it
            if ziel != "tempo" and ziel not in regler:
                befunde.append(f"Mapping {Path(rel).name}: Regler-Ziel {ziel} kennt die Attrappe nicht")


# ---------------------------------------------------------------- D1 K1: Spur-Regler in allen Fundorten (A11)
def spur_regler_listen(q: Quelle) -> tuple[int, dict[str, list[str]]]:
    """Spur-Regler je Fundort; n = SPUR_REGLER_SPUREN aus controls.h. Nur im Arbeitsbaum (node)."""
    regler_h = q.lies("djk/core/signalbox/include/cypherdj/signalbox/controls.h")
    n = int(_such(r"constexpr int SPUR_REGLER_SPUREN = (\d+);", regler_h, "controls.h").group(1))
    felder = re.findall(r'"spur/%d/([a-z_]+(?:/[a-z_]+)?)"', q.lies("djk/core/signalbox/src/controls.cpp"))   # KZ1: eq/<band> has one more segment
    cpp_text = q.lies("djk/core/signalbox/src/controls.cpp")
    if '"spur/%d/kill/%s"' in cpp_text:   # container core K7: the three kill rows come from one loop over {tief, mitte, hoch}
        felder += [f"kill/{b}" for b in re.findall(r'\{"(tief|mitte|hoch)", Rolle::spur_kill_', cpp_text)]
    if '"spur/%d/fx/%d"' in cpp_text:   # loop lane strip K1: the three FX assign switches come from one loop over u = 0..2
        felder += [f"fx/{u}" for u in re.findall(r"Rolle::spur_fx_(\d)\b", cpp_text)]
    if not felder:
        raise ParserFehler("controls.cpp: kein Pfad spur/%d/…, Parser blind oder Quelle umgebaut")
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Channels and control paths", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    zeilen = []
    for zelle in re.findall(r"^\| (`spur/<n>/[^|]*?`) \|", teil, re.M):   # KZ1: one row may name several paths: `spur/<n>/eq/tief`, `/eq/mitte`, `/eq/hoch`
        roh = re.findall(r"`([^`]+)`", zelle)
        for p in roh:
            if p.startswith("/"):
                p = "/".join(roh[0].split("/")[:-p.count("/")]) + p
            zeilen.append(p[len("spur/<n>/"):])
    if not zeilen:
        raise ParserFehler("INTERFACES §1.5: keine Zeile spur/<n>/…, Parser blind oder Quelle umgebaut")
    alle = lambda fs: sorted(f"spur/{i}/{f}" for i in range(1, n + 1) for f in fs)   # noqa: E731
    aus = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const k=await import('file://@@/djk/ui/public/curves.js');"
        "const s=(m)=>[...m].filter((p)=>p.startsWith('spur/')&&!p.includes('/send/')&&!p.includes('/bk/'));"
        "console.log(JSON.stringify({a:s(v.REGLER.keys()),z:s(k.ZIELE)}))")
    return n, {"R01 Kern controls.cpp": alle(felder), "R02 INTERFACES §1.5": alle(zeilen),
               "R03 Attrappe REGLER": sorted(aus["a"]), "R04 curves.js ZIELE": sorted(aus["z"])}


def _db(t: str) -> float:
    return float(t.strip().replace("−", "-").replace("+", "").replace("f", "").replace(",", "."))


def spur_fader_bereiche(q: Quelle) -> dict[str, tuple[float, float, float]]:
    """(min, max, vorgabe) von spur/<n>/fader je Fundort mit Wertebereich (D1 Spec 6.16: −200..+6, Vorgabe 0).
    hand_bedienung.PFAD und defs.schema.json regler_pfad tragen nur den Pfad, keinen Bereich. Nur im Arbeitsbaum."""
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    m = _such(r"Rolle::spur_fader, (-?[\d.]+)f?, (-?[\d.]+)f?, (-?[\d.]+)f?,", cpp, "controls.cpp spur_fader")
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Channels and control paths", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    z = _such(r"^\| `spur/<n>/fader` \| dB \| (\S+) (?:bis|to) (\S+) \| (\S+) \|", teil, "INTERFACES §1.5 spur/<n>/fader",
              re.M)
    aus = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const k=await import('file://@@/djk/ui/public/curves.js');"
        "const p='spur/1/fader',a=v.REGLER.get(p);"
        "console.log(JSON.stringify({a:[a.min,a.max,a.vorgabe],k:[k.wertAusMidi(p,0),k.wertAusMidi(p,1),k.vorgabe(p)]}))")
    return {"R01 Kern controls.cpp": (_db(m.group(1)), _db(m.group(2)), _db(m.group(3))),
            "R02 INTERFACES §1.5": (_db(z.group(1)), _db(z.group(2)), _db(z.group(3))),
            "R03 Attrappe REGLER": tuple(aus["a"]), "R04 curves.js (Griff 0 und 1, Vorgabe)": tuple(aus["k"])}


def _pruefe_spur_regler(q: Quelle, befunde: list[str]) -> None:
    for name, ist in (bereiche := spur_fader_bereiche(q)).items():   # D1 Review: Bereich in allen Fundorten wie der Kern
        if any(abs(a - b) > 1e-3 for a, b in zip(ist, bereiche["R01 Kern controls.cpp"])):
            befunde.append(f"Spur-Fader-Bereich=Kern: {name} (min, max, vorgabe) {ist} statt {bereiche['R01 Kern controls.cpp']}")
    n, listen = spur_regler_listen(q)
    soll = listen["R01 Kern controls.cpp"]
    for name, ist in listen.items():
        if name != "R01 Kern controls.cpp":
            _diff(befunde, "Spur-Regler=Kern", soll, ist, name)
    pfad = pfad_regex(q)
    try:
        schema = json.loads(q.lies("djk/contract/schemas/defs.schema.json"))["$defs"]["regler_pfad"]["pattern"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"defs.schema.json: kein $defs.regler_pfad.pattern ({fehler})") from fehler
    for name in soll:
        if not pfad.search(name):
            befunde.append(f"Spur-Regler: R06 hand_bedienung.PFAD lehnt {name} ab")
        if not re.fullmatch(schema, name):
            befunde.append(f"Spur-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    for falsch in (f"spur/{n + 1}/fader", "spur/0/fader", "spur/1/zz"):   # Gegenprobe: kein Muster zu weit
        if pfad.search(falsch):
            befunde.append(f"Spur-Regler: R06 hand_bedienung.PFAD nimmt {falsch} an")
        if re.fullmatch(schema, falsch):
            befunde.append(f"Spur-Regler: R07 defs.schema.json regler_pfad nimmt {falsch} an")


# ---------------------------------------------------------------- S5r: Graph-Regler <kanal>/bk/<1..64> (A11), container core V6
KERN_TEST = "add_test(NAME test_regler_gegen_pult"   # the core test that compares the whole control table with pult.json (container core K9)
KERN_TEST_CMAKE = "djk/core/signalbox/CMakeLists.txt"
ALTE_KANALLISTE = '{"deck/1", "deck/2", "deck/3"'   # the literal channel list of the pre-container table; it must be gone


def pruefe_regler_marker(q: Quelle, befunde: list[str]) -> None:
    """Contract for lane K: controls.cpp builds its channel list from the four containers and the four buses, and the ctest `test_regler_gegen_pult`
    (signalbox/CMakeLists.txt) compares every row of the table with pult.json. The test must be registered and the old literal channel list
    (deck/1, deck/2, deck/3 ...) must be gone. A missing registration is a finding, never a green."""
    cmake = q.lies(KERN_TEST_CMAKE)
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    if KERN_TEST not in cmake:
        befunde.append(f"R01 Kern controls.cpp: the ctest test_regler_gegen_pult is not registered in {KERN_TEST_CMAKE}, nothing compares the core table with pult.json")
    if ALTE_KANALLISTE in cpp:
        befunde.append(f"R01 Kern controls.cpp: still carries the literal channel list {ALTE_KANALLISTE}...}}, must be the four containers and buses")


def _bk_aus_spec(teil: str, d: dict) -> list[str]:
    """The bk rows of INTERFACES section 1.5 -> expanded paths: `<container>/bk/<n>` over the containers named in its own
    "Wer darf" cell, `strom/<n>/bk/<k>`, `fx/<n>/bk/<m>` and `master/bk/<m>` (S14). A row it cannot read is a ParserFehler."""
    z = _such(r"^\| `<container>/bk/<n>` \(n = 1 to (\d+)\) \|.*\| all; only `<container>` = ([^|]*) \|$", teil,
              "INTERFACES §1.5 bk row (<container>/bk/<n>)", re.M)
    container = re.findall(r"(?:deck|pad|place|loops)/[1-9]", z.group(2))
    if not container and "place strips of pult.json" in z.group(2):   # P2: the row names the places by the source, not one by one
        container = list(_container_pfade(d))
    if not container:
        raise ParserFehler("INTERFACES §1.5 bk row: no container in the 'Wer darf' cell, parser blind or source rebuilt")
    zs = _such(r"^\| `strom/<n>/bk/<k>` \(n = 1 to (\d+), k = 1 to (\d+)\) \|", teil, "INTERFACES §1.5 strom bk row", re.M)
    zf = _such(r"^\| `fx/<n>/bk/<m>` \(n = (\d+(?: and \d+)*), m = 1 to (\d+)\) \|", teil, "INTERFACES §1.5 bk-Sendezeile", re.M)   # S14
    zm = _such(r"^\| `master/bk/<m>` \(m = 1 to (\d+)\) \|", teil, "INTERFACES §1.5 bk master row", re.M)
    zk = _such(r"^\| `<slot>/bk/<m>` \(slot `<strip>\.<n>`, n from 2 to the slot count; [^)]*; m = 1 to (\d+)\) \|", teil,
               "INTERFACES §1.5 effect chain bk row", re.M)
    aus = [f"{s}/bk/{m}" for s in erzeuge_pult.chain_extra_slots(d) for m in range(1, int(zk.group(1)) + 1)]
    aus += [f"{k}/bk/{n}" for k in container for n in range(1, int(z.group(1)) + 1)]
    aus += [f"strom/{n}/bk/{k}" for n in range(1, int(zs.group(1)) + 1) for k in range(1, int(zs.group(2)) + 1)]
    aus += [f"fx/{n}/bk/{m}" for n in zf.group(1).split(" and ") for m in range(1, int(zf.group(2)) + 1)]
    aus += [f"master/bk/{m}" for m in range(1, int(zm.group(1)) + 1)]
    return sorted(aus)


def bk_regler_listen(q: Quelle) -> dict[str, list[str]]:
    """bk rows per location, in the ORDER of the table: containers, streams (strom/1..16), the send returns fx/3|4 (S14), master. The
    expected set (R01) is built from pult.json plus the send-return loop of controls.cpp (bk_send_1, which names cdj::PULT_STREAM_SEND_TARGET = pult.json streams.send_targets); controls.cpp itself is
    checked for its markers in pruefe_regler_marker. Working tree only (node)."""
    d = _pult(q)
    cpp = q.lies("djk/core/signalbox/src/controls.cpp")
    if re.search(r"for \(const char\* bk_send_1 : cdj::PULT_STREAM_SEND_TARGET\)", cpp):   # S14: the loop names the generated stream send targets
        senden = list(d["streams"]["send_targets"])
    else:
        ms = _such(r"for \(const char\* bk_send_1 : \{([^}]*)\}\)", cpp, "controls.cpp bk-Sendeschleife")   # S14, old form
        senden = re.findall(r'"(fx/\d+)"', ms.group(1))
    if not senden:
        raise ParserFehler("controls.cpp: keine Send-Returns in der bk-Sendeschleife, Parser blind oder Quelle umgebaut")
    spec = q.lies("docs/architecture/INTERFACES.md")
    teil = spec[_index(spec, "### 1.5 Channels and control paths", "§1.5"):_index(spec, "### 1.6", "§1.5")]
    alle = lambda ks: sorted(f"{k}/bk/{n}" for k in ks for n in range(1, d["bk_n"] + 1))   # noqa: E731
    aus = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const k=await import('file://@@/djk/ui/public/curves.js');"
        "const l=await import('file://@@/djk/conductor/src/controls_info.ts');"
        "const s=(m)=>[...m].filter((p)=>/\\/bk\\/[0-9]+$/.test(p)&&!p.startsWith('spur/'));"
        "console.log(JSON.stringify({a:s(v.REGLER.keys()),z:s(k.ZIELE),l:s(l.REGLER.keys())}))")
    ketten = set(nlu.chain_bk_rows(d))   # effect chains: slots 2..
    soll = sorted({p for p in pult_pfade(d) if "/bk/" in p} | set(alle(senden + ["master"])) | ketten)
    # The pages and the conductor address the streams through the alias rows erz/<n>/bk/<k> (page server, decision X1), and only the alias
    # streams (D-U5). The pages (R04) are compared as the strom row an alias row stands for, against the core rows of the alias streams; the
    # conductor (R05) also lists the global rows strom/<1..16>/bk/<k> and is compared against the whole set.
    nur_alias = sorted(p for p in soll if not (m := re.match(r"strom/(\d+)/bk/", p)) or int(m.group(1)) in d["alias_stroeme"])
    seite = lambda ps: sorted({alias_zu_strom(d, p) for p in ps})   # noqa: E731
    return {"R01 Kern controls.cpp (pult.json + kn_bk_send)": soll, "R02 INTERFACES §1.5": _bk_aus_spec(teil, d),
            "R03 Attrappe REGLER": sorted(aus["a"]), "R04 curves.js ZIELE": seite(aus["z"]),
            "R05 controls_info.ts": seite(aus["l"]), "_alias_soll": nur_alias}


def _pfad_und_schema(q: Quelle) -> tuple[re.Pattern, str]:
    pfad = pfad_regex(q)
    try:
        schema = json.loads(q.lies("djk/contract/schemas/defs.schema.json"))["$defs"]["regler_pfad"]["pattern"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"defs.schema.json: kein $defs.regler_pfad.pattern ({fehler})") from fehler
    return pfad, schema


def _pruefe_bk_regler(q: Quelle, befunde: list[str]) -> None:
    pruefe_regler_marker(q, befunde)
    listen = bk_regler_listen(q)
    soll = listen["R01 Kern controls.cpp (pult.json + kn_bk_send)"]   # the expected set; no location is "the" truth except pult.json
    for name, ist in listen.items():
        if name == "R04 curves.js ZIELE":
            _diff(befunde, "bk-Regler=Kern", listen["_alias_soll"], ist, name)
        elif not name.startswith(("R01", "_")):
            _diff(befunde, "bk-Regler=Kern", soll, ist, name)
    pfad, schema = _pfad_und_schema(q)
    for name in soll:
        if not pfad.search(name):
            befunde.append(f"bk-Regler: R06 hand_bedienung.PFAD lehnt {name} ab")
        if not re.fullmatch(schema, name):
            befunde.append(f"bk-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    # Gegenprobe: kein Muster zu weit. Every channel number of the old strips (deck/1..4, pad/1..3, bus/1..4) that is not in the set, the
    # erz numbers that are no alias (the alias group has its own check), and the stream and count edges must be refused
    d = _pult(q)
    kanaele = {n.rsplit("/bk/", 1)[0] for n in soll}
    assert "master" in kanaele
    unbekannt = [f"{g}/{i}/bk/1" for g, n in nlu.bk_strip_counts(d) for i in range(1, n + 1) if f"{g}/{i}" not in kanaele]
    unbekannt += [f"erz/{i}/bk/1" for i in range(0, d["strom_n"] + 1) if i not in d["alias_stroeme"]]
    strom_falsch = [f"strom/0/bk/1", f"strom/{d['strom_n'] + 1}/bk/1", "strom/1/bk/0", f"strom/1/bk/{d['bk_n'] + 1}", "strom/01/bk/1", "strom/1/bk/01"]
    # S14: only the send returns fx/3 and fx/4 have graph knobs
    fx_falsch = nlu.bk_send_refused(d)
    for falsch in unbekannt + strom_falsch + fx_falsch + nlu.bk_other_refused(d):
        if pfad.search(falsch):
            befunde.append(f"bk-Regler: R06 hand_bedienung.PFAD nimmt {falsch} an")
        if re.fullmatch(schema, falsch):
            befunde.append(f"bk-Regler: R07 defs.schema.json regler_pfad nimmt {falsch} an")


def _pruefe_alias_und_kanal(q: Quelle, befunde: list[str]) -> None:
    """R07 only: the alias group erz/<n>/<suffix> of the schema (n in alias_stroeme, suffix in alias_suffixe) and the channel patterns
    `kanal` and `hoer_kanal`. The page server resolves the alias; PFAD (hand) is not asked about it."""
    d = _pult(q)
    pfad_unused, schema = _pfad_und_schema(q)
    ok = [f"erz/{n}/{s}" for n in d["alias_stroeme"] for s in d["alias_suffixe"] if s != "bk/<k>"]
    ok += [f"erz/{n}/bk/{k}" for n in d["alias_stroeme"] for k in range(1, d["bk_n"] + 1)]
    falsch = [f"erz/{n}/fader" for n in range(0, d["strom_n"] + 1) if n not in d["alias_stroeme"]]
    falsch += [f"erz/{d['alias_stroeme'][0]}/{s}" for s in ("ziel", "xseite", "send/5", "komp/gain", "gate/an", "util/dc", "stem/drums", "bk/0",
                                                            f"bk/{d['bk_n'] + 1}", "fader/x")]
    falsch += ["erz/01/fader", "erz/1/bk/01"]
    for name in ok:
        if not re.fullmatch(schema, name):
            befunde.append(f"Alias-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    for name in falsch:
        if re.fullmatch(schema, name):
            befunde.append(f"Alias-Regler: R07 defs.schema.json regler_pfad nimmt {name} an")
    try:
        defs = json.loads(q.lies("djk/contract/schemas/defs.schema.json"))["$defs"]
        kanal, hoer = defs["kanal"]["pattern"], defs["hoer_kanal"]["pattern"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"defs.schema.json: kein $defs.kanal/hoer_kanal pattern ({fehler})") from fehler
    container = _container_pfade(d)
    for name in container + list(d["busse"]) + [d["master"], d["cue"]]:
        if not re.fullmatch(kanal, name):
            befunde.append(f"Kanal: R07 defs.schema.json kanal lehnt {name} ab")
    for name in nlu.player_paths(d):
        if not re.fullmatch(hoer, name):
            befunde.append(f"Kanal: R07 defs.schema.json hoer_kanal lehnt {name} ab")
    fremd = nlu.kanal_refused(d)
    for name in fremd:
        if re.fullmatch(kanal, name):
            befunde.append(f"Kanal: R07 defs.schema.json kanal nimmt {name} an")
    for name in nlu.hoer_kanal_refused(d) + list(d["busse"]) + [d["master"], d["cue"]]:
        if re.fullmatch(hoer, name):
            befunde.append(f"Kanal: R07 defs.schema.json hoer_kanal nimmt {name} an")


# ---------------------------------------------------------------- controller targets spur/<slot>/bk/<k> (production plan task 8)
def spur_bk_listen(q: Quelle) -> dict[str, list[str]]:
    """spur/<slot>/bk/<k> per location; slots and knobs from controls.h (SPUR_BK_SLOTS, SPUR_BK_KNOEPFE). Only the core, controls_info.ts and the
    schema carry these rows (the mock core and curves.js do not); the Baukasten tracks of a project are not channels. Working tree only (node)."""
    regler_h = q.lies("djk/core/signalbox/include/cypherdj/signalbox/controls.h")
    slots = int(_such(r"constexpr int SPUR_BK_SLOTS = (\d+);", regler_h, "controls.h").group(1))
    knoepfe = int(_such(r"constexpr int SPUR_BK_KNOEPFE = (\d+);", regler_h, "controls.h").group(1))
    if 'std::snprintf(p, sizeof p, "spur/%d/bk/%d", slot, nr)' not in q.lies("djk/core/signalbox/src/controls.cpp"):
        raise ParserFehler("controls.cpp: no spur/%d/bk/%d loop, parser blind or source rebuilt")
    aus = q.node_json(
        "const l=await import('file://@@/djk/conductor/src/controls_info.ts');"
        "console.log(JSON.stringify({l:[...l.REGLER.keys()].filter((p)=>/^spur\\/[0-9]+\\/bk\\//.test(p))}))")
    return {"R01 Kern controls.cpp": sorted(f"spur/{n}/bk/{k}" for n in range(1, slots + 1) for k in range(1, knoepfe + 1)),
            "R05 controls_info.ts": sorted(aus["l"])}


def _pruefe_spur_bk_regler(q: Quelle, befunde: list[str]) -> None:
    listen = spur_bk_listen(q)
    soll = listen["R01 Kern controls.cpp"]
    _diff(befunde, "Spur-bk-Regler=Kern", soll, listen["R05 controls_info.ts"], "R05 controls_info.ts")
    pfad = pfad_regex(q)
    try:
        schema = json.loads(q.lies("djk/contract/schemas/defs.schema.json"))["$defs"]["regler_pfad"]["pattern"]
    except (ValueError, KeyError) as fehler:
        raise ParserFehler(f"defs.schema.json: kein $defs.regler_pfad.pattern ({fehler})") from fehler
    for name in soll:
        if not pfad.search(name):
            befunde.append(f"Spur-bk-Regler: R06 hand_bedienung.PFAD lehnt {name} ab")
        if not re.fullmatch(schema, name):
            befunde.append(f"Spur-bk-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    for falsch in ("spur/0/bk/1", "spur/33/bk/1", "spur/1/bk/0", "spur/1/bk/65", "spur/1/bk/01", "spur/1/bk/1x", "spur/32/bk/65", "spur/033/bk/1"):   # no pattern too wide
        if pfad.search(falsch):
            befunde.append(f"Spur-bk-Regler: R06 hand_bedienung.PFAD nimmt {falsch} an")
        if re.fullmatch(schema, falsch):
            befunde.append(f"Spur-bk-Regler: R07 defs.schema.json regler_pfad nimmt {falsch} an")


# ---- moved parts (re-exported here, the tests and the checker read them through this module)
from check_name_lists_controls import (  # noqa: E402,F401
    routing_regler_listen,
    routing_fader_bereiche,
    _pruefe_routing_regler,
    RET_HALL_FELDER,
    _kern_return_regler,
    return_regler_listen,
    _pruefe_return_regler,
)
from check_name_lists_wz import (  # noqa: E402,F401
    _WZ_KOPF,
    _WZ_ZEILE,
    _WZ_FILTER_JS,
    _wz_kopf,
    _wz_vertrag,
    _wz_node,
    WZ_R01,
    _wz_soll,
    werkzeug_regler_listen,
    _wz_universum,
    _pruefe_werkzeug_regler,
    _sc_zeile,
    _pruefe_sc_bereiche,
    _INS_INC,
    _INS_ZEILE,
    _INS_ART,
    _ins_block,
    _ins_inc,
    _ins_vertrag,
    _ins_node,
    insert_regler_listen,
    _ins_universum,
    _pruefe_insert_regler,
)
from check_name_lists_reasons import (  # noqa: E402,F401
    _KEINE_GRUENDE,
    _GRUND_LITERALE,
    gruende_listen,
    _pruefe_gruende,
    zielart_listen,
    _pruefe_zielarten,
)
from check_name_lists_chain import _pruefe_ketten  # noqa: E402


def pruefe(q: Quelle) -> list[str]:
    """Every red finding."""
    return pruefe_roh(q)


def pruefe_roh(q: Quelle) -> list[str]:
    """Every finding, pending or not."""
    befunde: list[str] = []
    genutzt: set = set()
    tasten_vertrag = _pruefe_tasten(q, befunde, genutzt)
    _pruefe_aktionen(q, befunde, genutzt)
    _pruefe_mappings(q, befunde, tasten_vertrag)
    if q.rev:
        print(f"Hinweis: --rev {q.rev}: Regler-Teil übersprungen, auch Spur-Regler und Gründe (node wertet nur den "
              "Arbeitsbaum aus)", file=sys.stderr)
    else:
        _pruefe_regler(q, befunde)
        _pruefe_spur_regler(q, befunde)   # D1 K1
        _pruefe_routing_regler(q, befunde)   # 1.10 Slice 1
        _pruefe_kanten(q, befunde)   # wave 4: topology of the graph view
        _pruefe_bk_regler(q, befunde)     # S5r, container core V6 (also the controls.cpp markers)
        _pruefe_alias_und_kanal(q, befunde)   # container core V6
        _pruefe_ketten(q, befunde)   # effect chains: the rows of the chain slots
        _pruefe_spur_bk_regler(q, befunde)   # controller targets spur/<slot>/bk/<k>
        _pruefe_werkzeug_regler(q, befunde)   # 1.15 A2
        _pruefe_sc_bereiche(q, befunde)   # D-V3
        _pruefe_return_regler(q, befunde)   # 1.10 Slice 3
        _pruefe_insert_regler(q, befunde)   # 1.10 Slice 4a
        _pruefe_gruende(q, befunde)       # D1 K1
        _pruefe_zielarten(q, befunde)     # D1 K1 Slice 10
    for schluessel in AUSNAHMEN:
        if schluessel not in genutzt:
            befunde.append(f"Ausnahme veraltet (tritt nicht mehr auf, streichen): {schluessel}")
    return befunde


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--wurzel", type=Path)
    parser.add_argument("--rev")
    args = parser.parse_args()
    q = Quelle(args.wurzel, args.rev)
    try:
        fehler = pruefe(q)
    except ParserFehler as problem:
        print(f"PARSERFEHLER: {problem}", file=sys.stderr)
        return 2
    for befund in fehler:
        print("ROT:", befund)
    print("ERGEBNIS:", "ROT" if fehler else "GRÜN", f"({len(fehler)} Befunde, 0 ausstehend)")
    return 1 if fehler else 0


if __name__ == "__main__":
    sys.exit(main())
