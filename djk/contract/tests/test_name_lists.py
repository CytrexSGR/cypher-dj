"""Vertragstest L3 (Paket 0.3): Namenslisten gegeneinander.
pytest -q djk/contract/tests/test_name_lists.py -p no:cacheprovider. Laufzeit < 2 s.
Mutationsprobe und Negativ-Kontrollen arbeiten auf Kopien in tmp_path, nie im Arbeitsbaum."""
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import names_cache as nc  # noqa: E402
import check_name_lists as pn  # noqa: E402
import pult_table as pult_tabelle  # noqa: E402

WURZEL = pn.HIER.parents[1]   # Repo-Wurzel dieses Arbeitsbaums (auch im Worktree)


@pytest.fixture(scope="module", autouse=True)
def node_cache():
    """One cache for the whole module: most mutations touch files no evaluated module imports, so node runs once per distinct input."""
    pn.NODE_CACHE = {}
    yield pn.NODE_CACHE
    pn.NODE_CACHE = None


@pytest.fixture(scope="module")
def quelldateien():
    """Genau die Dateien, die der Prüfer liest (er führt Buch): eine neue Quelle fehlt so nie in einer Testliste."""
    q = pn.Quelle(WURZEL)
    assert pn.pruefe(q) == []
    assert len(q.gelesen) > 15, q.gelesen
    return sorted(q.gelesen)


@pytest.fixture
def kopie(tmp_path, quelldateien):
    for rel in quelldateien:
        ziel = tmp_path / rel
        ziel.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(WURZEL / rel, ziel)
    return tmp_path


ZWEIFACH = ('{"decay", Rolle::ret_hall_decay, 0.5252f}',)   # controls.cpp builds returns 1..4 and 5..8 in two blocks (container core K6); snd_spur is built once (a loop since 128 tracks)


def mutiere(wurzel: Path, rel: str, alt: str, neu: str) -> None:
    p = wurzel / rel
    t = p.read_text(encoding="utf-8")
    treffer = t.count(alt)
    soll = 2 if alt in ZWEIFACH else 1
    assert treffer == soll, f"Mutation trifft {treffer}x statt {soll}x in {rel}: {alt!r}"   # sonst Mutation wirkungslos
    p.write_text(t.replace(alt, neu), encoding="utf-8")


def test_arbeitsbaum_ist_gruen():
    assert pn.pruefe(pn.Quelle(WURZEL)) == []


def test_negativ_kontrolle_kopie_ohne_aenderung_ist_gruen(kopie):
    assert pn.pruefe(pn.Quelle(kopie)) == []


def test_negativ_kontrolle_harmlose_aenderungen_bleiben_gruen(kopie):
    # Kommentar in names.cpp, Umordnung der Menge in hand.mjs (Set, ungeordnet), Leerraum: kein Befund
    mutiere(kopie, "djk/core/hand/src/names.cpp", "namespace hand {\n", "namespace hand {\n// harmlos\n")
    mutiere(kopie, "djk/contract/mock_core/hand.mjs", "'annehmen', 'verwerfen',", "'verwerfen', 'annehmen',")
    assert pn.pruefe(pn.Quelle(kopie)) == []


HAND_MJS = "djk/contract/mock_core/hand.mjs"
VERTRAG_MJS = "djk/contract/mock_core/contract.mjs"
REGLER_ZEILEN_TS = "djk/contract/controls_lines.ts"   # the one table both TS mirrors (Attrappe, controls_info.ts) expand
NAMEN_CPP = "djk/core/hand/src/names.cpp"
MAPPING_H = "djk/core/hand/include/hand/mapping.h"
MAPPING_CPP = "djk/core/hand/src/mapping.cpp"
HAND_EIN_H = "djk/core/include/cypherdj/hand_in.h"
SERVER_TS = "djk/ui/server.ts"
KURVEN_JS = "djk/ui/public/curves.js"
SOFTCONTROLLER = "djk/config/controller/softcontroller.json"
VIER_TASTEN = "['annehmen', 'verwerfen', 'stopp', 'freigabe']"

MUTATIONEN = [
    # (Datei, alt, neu, erwartete Meldung): je eine Taste, Aktion oder ein Regler fehlt oder ist falsch in einer Quelle
    # ---- Tasten (T01 bis T12)
    (HAND_MJS, "'kiste_laden', ", "", "T08 hand.mjs TASTEN fehlt: kiste_laden"),
    (NAMEN_CPP, '"kiste_laden", ', "", "T05 names.cpp fehlt: kiste_laden"),
    (MAPPING_H, "kiste_laden, ", "", "T06 mapping.h enum fehlt: kiste_laden"),
    ("djk/core/hand/tests/test_names.cpp", '"kiste_laden", ', "", "T07 test_names.cpp fehlt: kiste_laden"),
    ("djk/contract/osc_addresses.ts", "'kiste_laden', ", "", "T04 osc_addresses.ts fehlt: kiste_laden"),
    ("djk/contract/osc_addresses.h", '"kiste_laden", ', "", "T03 osc_addresses.h fehlt: kiste_laden"),
    ("docs/architecture/INTERFACES.md", "`tempo_basis`, `zuruf` (value", "`zuruf` (value",
     "T01 INTERFACES §5.8 fehlt: tempo_basis"),
    ("djk/contract/osc.json", '"zuruf"]', '"zuruf", "achtzehnte"]', "T05 names.cpp fehlt: achtzehnte"),   # die 18. Taste
    (NAMEN_CPP, '"annehmen", "verwerfen",', '"verwerfen", "annehmen",',
     "Tasten-Reihenfolge: T05 names.cpp weicht von osc.json ab"),
    (SERVER_TS, VIER_TASTEN, VIER_TASTEN.replace("]", ", 'bogus']"), "T09 server.ts TASTEN steht ohne Vertrag: bogus"),
    (SERVER_TS, VIER_TASTEN, VIER_TASTEN.replace("]", ", 'autonomie']"),
     "Annahme-Weg: server.ts lässt Encoder-Taste autonomie zu, der Kern lehnt sie ab (hand_in.h)"),
    ("djk/ui/public/stream.js", "['stopp', true], ['freigabe', false]]) {", "['stopp', true]]) {", "Annahme-Weg: server.ts ['annehmen', 'verwerfen', 'stopp', 'freigabe'] != app.js ['annehmen', 'verwerfen', 'stopp']"),
    ("djk/tools/softcontroller/keyboard.h", "{'Z', \"taste/zuruf\", true, 16, 20, Wirkung::druecken, 0},", "",
     "Softcontroller-Tasten: T11 keyboard.h fehlt: zuruf"),
    # ---- Encoder und /test/hand-Tasten kommen aus hand_in.h, nicht aus einer Abschrift
    (HAND_EIN_H, "k == hand::Taste::autonomie ||", "k == hand::Taste::stopp ||",
     "Annahme-Weg: server.ts lässt Encoder-Taste stopp zu, der Kern lehnt sie ab (hand_in.h)"),
    (HAND_EIN_H, "k == hand::Taste::autonomie || ", "", "Encoder=§19.0: T13 hand_in.h Encoder fehlt: autonomie"),
    (HAND_EIN_H, "k == hand::Taste::kiste_wahl)", "k == hand::Taste::kiste_wahl || k == hand::Taste::zuruf)",
     "Encoder=§19.0: T13 hand_in.h Encoder steht ohne Vertrag: zuruf"),
    (HAND_EIN_H, "r[1] == 'u'", "r[1] == 'x'", "Deck-Tasten=curves.js: A07 hand_in.h /test/hand steht ohne Vertrag: cxe"),
    (HAND_EIN_H, "r[1] == 'u'", "r[1] == 'x'", "Aktionen: A07 hand_in.h /test/hand kennt cxe, §7.2 nicht"),
    # ---- Deck-Aktionen (A01 bis A1x)
    (HAND_MJS, "|slip|", "|", "Aktionen=§7.2: A05 hand.mjs DECK_AKTION fehlt: slip"),
    (NAMEN_CPP, '{"slip", DeckAktion::slip}', '{"slipx", DeckAktion::slip}',
     "Aktionen=§7.2: A03 names.cpp fehlt: slip"),
    (MAPPING_H, "nudge, tap, slip, laden\n}", "nudge, tap, laden\n}", "Aktionen=§7.2: A02 mapping.h enum fehlt: slip"),
    (MAPPING_CPP, 'strncmp(a, "roll/", 5)', 'strncmp(a, "rollx/", 6)',
     "Aktionen: mapping.cpp parst Präfix rollx/<x>, §7.2 kennt es nicht"),
    (KURVEN_JS, "const DECK_TASTEN = ['play', 'cue'];", "const DECK_TASTEN = ['play', 'cue', 'bogus'];",
     "Aktionen: A06 curves.js DECK_TASTEN kennt bogus, §7.2 nicht"),
    (SOFTCONTROLLER, '"ziel":"deck/1/nudge"', '"ziel":"deck/1/nudgex"',
     "Mapping A1x softcontroller.json: Ziel deck/<n>/nudgex ist nicht in §7.2"),
    (SOFTCONTROLLER, '"ziel":"deck/1/play"', '"ziel":"deck/5/play"',
     "Mapping softcontroller.json: Ziel deck/5/play: Deck-Nummer außerhalb 1 bis 4"),
    (SOFTCONTROLLER, '"ziel":"deck/1/play"', '"ziel":"deck/x/play"',
     "Mapping softcontroller.json: Ziel deck/x/play: Deck-Nummer außerhalb 1 bis 4"),
    (SOFTCONTROLLER, '"ziel":"deck/1/play"', '"ziel":"deck/1x/play"',
     "Mapping softcontroller.json: Ziel deck/1x/play: Deck-Nummer außerhalb 1 bis 4"),
    # ---- veraltete Ausnahmen: die pfl-Ausnahmen (A03, A05) dürfen nicht blind als genutzt gelten
    ("docs/architecture/INTERFACES.md", "`slip`,\n  `pfl`, `laden`", "`slip`,\n  `laden`",
     "Ausnahme veraltet (tritt nicht mehr auf, streichen): ('A02 mapping.h enum', 'pfl')"),
    (HAND_MJS, "|slip|", "|slip|pfl|", "Ausnahme veraltet (tritt nicht mehr auf, streichen): "
     "('A05 hand.mjs DECK_AKTION', 'pfl')"),
    (NAMEN_CPP, '{"slip", DeckAktion::slip}', '{"slip", DeckAktion::slip}, {"pfl", DeckAktion::slip}',
     "Ausnahme veraltet (tritt nicht mehr auf, streichen): ('A03 names.cpp', 'pfl')"),
    # ---- Regler-Teil (REGLER, ZIELE, PFAD, Regler-Ziele der Mappings)
    (REGLER_ZEILEN_TS, "['master/kleber', r('linear', 0, 1, 0)], ", "",
     "Regler: R04 curves.js ZIELE enthält master/kleber, attrappe REGLER nicht"),
    (REGLER_ZEILEN_TS, "['cue/pegel', ", "['cue/pegelx', ",
     "Regler: attrappe REGLER kennt cue/pegelx, R06 hand_bedienung.PFAD lehnt es ab"),
    (KURVEN_JS, "'xfader', 'master/pegel',", "'xfader', 'master/pegelx',",
     "Regler: R04 curves.js ZIELE enthält master/pegelx, attrappe REGLER nicht"),
    ("djk/ui/hand_operation.ts", "|xseite|pfl|ziel|color\\/art)$", "|xseite|ziel|color\\/art)$",
     "Regler: attrappe REGLER kennt deck/1/pfl, R06 hand_bedienung.PFAD lehnt es ab"),
    (SOFTCONTROLLER, '"ziel":"xfader"', '"ziel":"xfaderx"',
     "Mapping softcontroller.json: Regler-Ziel xfaderx kennt die Attrappe nicht"),
    ("djk/config/controller/pult.json", '"ziel": "modul/practice/key"', '"ziel": "modul/practice/keyx"',
     "Mapping pult.json: Regler-Ziel modul/practice/keyx kennt die Attrappe nicht"),
]


# ---- D1 K1 (A11): Spur-Regler in allen Fundorten, Gründe
MUTATIONEN += [
    (KURVEN_JS, "...SPUREN.flatMap((n) => SPUR_ZIELE.map((p) => `spur/${n}/${p}`)),",
     "...SPUREN.flatMap((n) => SPUR_ZIELE.filter((p) => n !== 1 || p !== 'pan').map((p) => `spur/${n}/${p}`)),",
     "Spur-Regler=Kern: R04 curves.js ZIELE fehlt: spur/1/pan"),   # die Mutation aus Spec A11
    (REGLER_ZEILEN_TS, "['solo', SW], ['filter'", "['soli', SW], ['filter'",
     "Spur-Regler=Kern: R03 Attrappe REGLER fehlt: spur/1/solo"),
    ("docs/architecture/INTERFACES.md", "| `spur/<n>/solo` | switch |", "| `spur/<n>/solx` | switch |",
     "Spur-Regler=Kern: R02 INTERFACES §1.5 fehlt: spur/1/solo"),
    ("djk/core/signalbox/src/controls.cpp", '"spur/%d/pan"', '"spur/%d/balance"',
     "Spur-Regler=Kern: R03 Attrappe REGLER steht ohne Vertrag: spur/1/pan"),
    ("djk/ui/hand_operation.ts", "|^spur\\/${numberPattern(1, pultArrTracks)}\\/(fader|pan|mute|solo|filter|", "|^spur\\/${numberPattern(1, pultArrTracks)}\\/(fader|mute|solo|filter|",
     "Spur-Regler: R06 hand_bedienung.PFAD lehnt spur/1/pan ab"),
    ("djk/contract/schemas/defs.schema.json", "|spur/([1-9]|[1-9][0-9]|1[01][0-9]|12[0-8])/(fader|pan|mute|solo|filter|",
     "|spur/([1-9]|[1-9][0-9]|1[01][0-9]|12[0-9])/(fader|pan|mute|solo|filter|", "Spur-Regler: R07 defs.schema.json regler_pfad nimmt spur/129/fader an"),
    (VERTRAG_MJS, "'spur_bereich', 'reserviert',", "'spur_bereich',",
     "Gründe: Attrappe GRUENDE fehlt: reserviert"),
    ("djk/core/src/core_arr.cpp", 'case LaunchGrund::nicht_geladen: ab("nicht_geladen"); return true;', 'case LaunchGrund::nicht_geladen: ab("nicht_geladenx"); return true;',
     "Gründe: Kern-Quelltext vergibt nicht_geladenx, osc.json kennt es nicht"),
    ("djk/contract/osc.json", '"spur_bereich", "reserviert",', '"spur_bereich",',
     "Gründe: Attrappe GRUENDE kennt reserviert, osc.json nicht"),
    ("djk/contract/schemas/defs.schema.json", '"spur_bereich", "reserviert",', '"spur_bereich",',
     "Gründe=osc.json: G05 defs.schema.json grund fehlt: reserviert"),
]

# ---- D1 K1 Slice 10: Hand-Zielart arr/start_stopp
MUTATIONEN += [
    (HAND_MJS, "new Set(['arr/start_stopp'])", "new Set([])", "Zielarten=§7.2: Z04 hand.mjs ARR_ZIELE fehlt: arr/start_stopp"),
    (MAPPING_CPP, 'strcmp(z, "arr/start_stopp")', 'strcmp(z, "arr/startstopp")',
     "Zielarten=§7.2: Z02 mapping.cpp fehlt: arr/start_stopp"),
    (HAND_EIN_H, 'strcmp(p, "arr/start_stopp")', 'strcmp(p, "arr/start")',
     "Zielarten=§7.2: Z03 hand_in.h /test/hand steht ohne Vertrag: arr/start"),
    (MAPPING_H, "taste, arr, seite, steuermakro };", "taste, seite, steuermakro };", "Zielarten: Z05 mapping.h ZielArt kennt arr nicht"),
]


# ---- D1 K1 Review (Spec 6.16): Spur-Fader −200..+6 dB, Vorgabe 0, in allen Fundorten mit Bereich
MUTATIONEN += [
    ("djk/ui/public/curves.js", "spur_fader: { typ: 'fader_db', min: -200, max: 6,",
     "spur_fader: { typ: 'fader_db', min: -200, max: 0,", "Spur-Fader-Bereich=Kern: R04 curves.js"),
    (REGLER_ZEILEN_TS, "const SPUR: Satz = [\n  ['fader', r('db', -200, 6, 0)]", "const SPUR: Satz = [\n  ['fader', r('db', -200, 0, 0)]",
     "Spur-Fader-Bereich=Kern: R03 Attrappe REGLER"),
    ("docs/architecture/INTERFACES.md", "| `spur/<n>/fader` | dB | −200 to +6 |", "| `spur/<n>/fader` | dB | −200 to 0 |",
     "Spur-Fader-Bereich=Kern: R02 INTERFACES §1.5"),
]


# ---- 1.10 Slice 1: Gruppen-Regler und PM in allen Fundorten
MUTATIONEN += [
    (KURVEN_JS, "...GRUPPEN.flatMap((n) => SPUR_REGLER.map((p) => `grp/${n}/${p}`)),",
     "...GRUPPEN.flatMap((n) => SPUR_REGLER.filter((p) => n !== 1 || p !== 'pan').map((p) => `grp/${n}/${p}`)),",
     "Routing-Regler=Kern: R04 curves.js ZIELE fehlt: grp/1/pan"),
    (REGLER_ZEILEN_TS, "['solo', SW], ['cue', SW]]", "['soli', SW], ['cue', SW]]", "Routing-Regler=Kern: R03 Attrappe REGLER fehlt: grp/1/solo"),
    ("docs/architecture/INTERFACES.md", "| `grp/<n>/solo` | switch |", "| `grp/<n>/solx` | switch |",
     "Routing-Regler=Kern: R02 INTERFACES §1.5 fehlt: grp/1/solo"),
    ("djk/core/signalbox/src/controls.cpp", '"grp/%d/pan"', '"grp/%d/balance"',
     "Routing-Regler=Kern: R03 Attrappe REGLER steht ohne Vertrag: grp/1/pan"),
    ("djk/ui/hand_operation.ts", "|^pm\\/fader$|^(spur", "|^(spur", "Routing-Regler: R06 hand_bedienung.PFAD lehnt pm/fader ab"),
    ("djk/contract/schemas/defs.schema.json", "|pm/fader|(spur/", "|pm/fadex|(spur/", "Routing-Regler: R07 defs.schema.json regler_pfad lehnt pm/fader ab"),
    (REGLER_ZEILEN_TS, "yield z('pm/fader', null, r('db', -200, 6, 0));", "yield z('pm/fader', null, r('db', -200, 0, 0));",
     "Routing-Fader-Bereich=Kern: R03 Attrappe REGLER"),
]


PLAETZE_MUSTER = pult_tabelle.entity_alternation("place")   # the place strips of the schema pattern, from the generated table
# ---- S5r: Graph-Regler <kanal>/bk/<1..64>, nur auf Kanälen mit Graph (deck/1..4, erz/1,2,3,5,6,7, pad/1,2)
MUTATIONEN += [
    (KURVEN_JS, "...BK_KANAELE.flatMap((k) => Array.from({ length: pultBkN }, (_, i) => `${k}/bk/${i + 1}`)),",
     "...BK_KANAELE.filter((k) => !k.startsWith('pad/')).flatMap((k) => Array.from({ length: pultBkN }, (_, i) => `${k}/bk/${i + 1}`)),",
     "bk-Regler=Kern: R04 curves.js ZIELE fehlt: pad/1/bk/1"),
    (REGLER_ZEILEN_TS, "for (const k of BK_KANAL_CONTAINER) for (const n of bis(pultBkN))",
     "for (const k of BK_KANAL_CONTAINER) for (const n of bis(pultBkN - 1))", "bk-Regler=Kern: R03 Attrappe REGLER fehlt: deck/1/bk/64"),
    (REGLER_ZEILEN_TS, "for (const k of BK_KANAL_CONTAINER) for (const n of bis(pultBkN))",
     "for (const k of BK_KANAL_CONTAINER) for (const n of bis(pultBkN - 1))", "bk-Regler=Kern: R05 controls_info.ts fehlt: deck/1/bk/64"),
    ("docs/architecture/INTERFACES.md", "| all; only `<container>` = the place strips of pult.json |", "| all; only `<container>` = deck/1, deck/2, pad/1 |",
     "bk-Regler=Kern: R02 INTERFACES §1.5 fehlt: pad/2/bk/1"),
    ("djk/ui/hand_operation.ts", "|${entityAlternation('alias_stream')}|(?:", "|${entityAlternation('alias_stream')}|erz\\/4|(?:",
     "bk-Regler: R06 hand_bedienung.PFAD nimmt erz/4/bk/1 an"),
    ("djk/ui/hand_operation.ts", "|^(${entityAlternation('place')}|${entityAlternation('alias_stream')}|", "|^(${entityAlternation('alias_stream')}|",
     "bk-Regler: R06 hand_bedienung.PFAD lehnt deck/1/bk/1 ab"),
    # the bk knobs of the place strips and the master share their alternative with the other rows of the effect chains
    ("djk/contract/schemas/defs.schema.json", "|(" + PLAETZE_MUSTER + "|master)((\\\\.[2-4])?/(bk/([1-9]|[1-5][0-9]|6[0-4])|", "|(" + PLAETZE_MUSTER + "|master)((\\\\.[2-4])?/(bk/([1-9]|[1-5][0-9]|6[0-5])|",
     "bk-Regler: R07 defs.schema.json regler_pfad nimmt deck/1/bk/65 an"),
    ("djk/contract/schemas/defs.schema.json", "|(" + PLAETZE_MUSTER + "|master)((\\\\.[2-4])?/(bk/", "|(" + PLAETZE_MUSTER + "|erz/[1-8]|master)((\\\\.[2-4])?/(bk/",
     "bk-Regler: R07 defs.schema.json regler_pfad nimmt erz/4/bk/1 an"),
]


# ---- S14: graph knobs of the send returns fx/3/bk/1..64, fx/4/bk/1..64 (global controls) in all locations
MUTATIONEN += [
    ("djk/contract/schemas/defs.schema.json", "|fx/[34]/bk/", "|fx/x/bk/",
     "bk-Regler: R07 defs.schema.json regler_pfad lehnt fx/3/bk/1 ab"),
    ("djk/contract/schemas/defs.schema.json", "|fx/[34]/bk/", "|fx/[1-4]/bk/",
     "bk-Regler: R07 defs.schema.json regler_pfad nimmt fx/1/bk/1 an"),
    ("djk/ui/hand_operation.ts", "|(?:${pultStreamSendTargets.join('|')})|master)", "|master)",
     "bk-Regler: R06 hand_bedienung.PFAD lehnt fx/3/bk/1 ab"),
    ("djk/ui/hand_operation.ts", "|(?:${pultStreamSendTargets.join('|')})|master)", "|(?:${pultStreamSendTargets.join('|')}|fx\\/1)|master)",
     "bk-Regler: R06 hand_bedienung.PFAD nimmt fx/1/bk/1 an"),
    (KURVEN_JS, "  ...BK_SEND_KANAELE.flatMap((k) => Array.from({ length: pultBkN }, (_, i) => `${k}/bk/${i + 1}`)),", "",
     "bk-Regler=Kern: R04 curves.js ZIELE fehlt: fx/3/bk/1"),
    (REGLER_ZEILEN_TS, "for (const k of BK_SEND_KANAELE) for (const n of bis(pultBkN))",
     "for (const k of BK_SEND_KANAELE) for (const n of bis(pultBkN - 1))", "bk-Regler=Kern: R03 Attrappe REGLER fehlt: fx/3/bk/64"),
    ("docs/architecture/INTERFACES.md", "`fx/<n>/bk/<m>` (n = 3 and 4, m = 1 to 64)", "`fx/<n>/bk/<m>` (n = 3, m = 1 to 64)",
     "bk-Regler=Kern: R02 INTERFACES §1.5 fehlt: fx/4/bk/1"),
    ("djk/core/signalbox/src/controls.cpp", 'for (const char* bk_send_1 : cdj::PULT_STREAM_SEND_TARGET)', 'for (const char* bk_send_1 : {"fx/3"})',
     "bk-Regler=Kern: R02 INTERFACES §1.5 steht ohne Vertrag: fx/4/bk/1"),
]


# ---- 1.10 Slice 3: Sends, Returns und Hall-Regler (204) in allen Fundorten
MUTATIONEN += [
    (KURVEN_JS, "...SPUREN.flatMap((n) => RETURNS.map((r) => `spur/${n}/send/${r}`)),",
     "...SPUREN.filter((n) => n !== 1).flatMap((n) => RETURNS.map((r) => `spur/${n}/send/${r}`)),",
     "Return-Regler=Kern: R04 curves.js ZIELE fehlt: spur/1/send/1"),
    ("djk/contract/schemas/defs.schema.json", "|ret/[1-8]/(fader|pan|mute|solo|hall/", "|ret/[1-8]/(pan|mute|solo|hall/",
     "Return-Regler: R07 defs.schema.json regler_pfad lehnt ret/1/fader ab"),
    ("docs/architecture/INTERFACES.md", "| `ret/<r>/hall/decay` |", "| `ret/<r>/hall/decai` |",
     "Return-Regler=Kern: R02 INTERFACES §1.5 fehlt: ret/1/hall/decay"),
    (REGLER_ZEILEN_TS, "['mute', SW], ['solo', SW], ['hall/an'", "['mutx', SW], ['solo', SW], ['hall/an'",
     "Return-Regler=Kern: R03 Attrappe REGLER fehlt: ret/1/mute"),
    ("djk/ui/hand_operation.ts", "|^ret\\/${numberPattern(1, pultArrReturns)}\\/(fader|pan|mute|solo|hall", "|^ret\\/${numberPattern(1, pultArrReturns + 1)}\\/(fader|pan|mute|solo|hall",
     "Return-Regler: R06 hand_bedienung.PFAD nimmt ret/9/fader an"),
    ("djk/contract/schemas/defs.schema.json", "|(spur/([1-9]|[1-9][0-9]|1[01][0-9]|12[0-8])|grp/([1-9]|1[0-6]))/send/[1-8]|",
     "|(spur/([1-9]|[1-9][0-9]|1[01][0-9]|12[0-8])|grp/([1-9]|1[0-6]))/send/[1-9]|",
     "Return-Regler: R07 defs.schema.json regler_pfad nimmt spur/1/send/9 an"),
    ("djk/core/signalbox/src/controls.cpp", "Rolle::snd_spur, -200, 6, -200,", "Rolle::snd_spur, -200, 6, 0,",
     "Return-Bereich=Kern: R03 Attrappe REGLER spur/1/send/1 (min, max, vorgabe)"),
    ("djk/core/signalbox/src/controls.cpp", '{"decay", Rolle::ret_hall_decay, 0.5252f}', '{"decay", Rolle::ret_hall_decay, 0.6f}',
     "Return-Bereich=Kern: R03 Attrappe REGLER ret/1/hall/decay (min, max, vorgabe)"),
    (REGLER_ZEILEN_TS, "Object.entries({ pre: 0.04,", "Object.entries({ pre: 0.05,",
     "Return-Bereich=Kern: R03 Attrappe REGLER ret/1/hall/pre (min, max, vorgabe)"),
    (KURVEN_JS, "const VORGABE_HALL = { an: 1, pre: 0.04,", "const VORGABE_HALL = { an: 1, pre: 0.05,",
     "Return-Bereich=Kern: R04 curves.js (Griff 0 und 1, Vorgabe) ret/1/hall/pre (min, max, vorgabe)"),
]


def test_bk_zeile_in_schnittstellen_weg_wirft_parserfehler(kopie):
    mutiere(kopie, "docs/architecture/INTERFACES.md", "| `<container>/bk/<n>` (n = 1 to 64)", "| `<container>/bx/<n>` (n = 1 to 64)")
    with pytest.raises(pn.ParserFehler, match="bk"):
        pn.pruefe(pn.Quelle(kopie))


def test_bk_sendschleife_in_regler_cpp_weg_wirft_parserfehler(kopie):
    mutiere(kopie, "djk/core/signalbox/src/controls.cpp", "for (const char* bk_send_1 : ", "for (const char* bk_send_1x : ")
    with pytest.raises(pn.ParserFehler, match="bk"):
        pn.pruefe(pn.Quelle(kopie))


def test_bk_sendzeile_in_schnittstellen_weg_wirft_parserfehler(kopie):
    mutiere(kopie, "docs/architecture/INTERFACES.md", "| `fx/<n>/bk/<m>` (n = 3 and 4", "| `fx/<n>/bx/<m>` (n = 3 and 4")
    with pytest.raises(pn.ParserFehler, match="bk"):
        pn.pruefe(pn.Quelle(kopie))


def test_spur_fader_bereich_wie_spec_6_16():
    """D1 Spec 6.16 (und §4 Wertebereiche): spur/<n>/fader −200..+6 dB, Vorgabe 0, überall gleich."""
    b = pn.spur_fader_bereiche(pn.Quelle(WURZEL))
    assert b["R01 Kern controls.cpp"] == (-200.0, 6.0, 0.0), b
    for name, ist in b.items():
        assert all(abs(x - y) <= 1e-3 for x, y in zip(ist, (-200.0, 6.0, 0.0))), (name, ist)


# ---- 1.15 A2: the 345 mix-tool controls (gate, util, mb, lim, spektrum/kanal) in all locations. The four "one path dropped" mutations
# (PFAD, schema, Attrappe) come first, each found by name. The Attrappe rows come from controls_lines.ts, the same table as controls_info.ts.
WZ_KOPF = "djk/core/signalbox/include/cypherdj/signalbox/tool_controls.h"
SCHEMA = "djk/contract/schemas/defs.schema.json"
HAND_BED = "djk/ui/hand_operation.ts"
SPEC = "docs/architecture/INTERFACES.md"
MUTATIONEN += [
    (HAND_BED, "attack|hold|release|sc)$", "attack|release|sc)$", "Werkzeug-Regler: R06 hand_bedienung.PFAD lehnt deck/1/gate/hold ab"),
    (SCHEMA, "|tausch|dc)", "|dc)", "Werkzeug-Regler: R07 defs.schema.json regler_pfad lehnt deck/1/util/tausch ab"),
    (REGLER_ZEILEN_TS, "['mb/grenze_tief', 'linear', 20, 20000, 200], ", "", "Werkzeug-Regler=Kern: R03 Attrappe REGLER fehlt: bus/1/mb/grenze_tief"),
    # too many: an extra channel or an extra path in a pattern, an extra row in a list
    (HAND_BED, "|^(${entityAlternation('place')})\\/gate\\/", "|^(${entityAlternation('place')}|erz\\/[1-8])\\/gate\\/",
     "Werkzeug-Regler: R06 hand_bedienung.PFAD nimmt erz/8/gate/an an"),
    (SCHEMA, "bus/[1-4]/lim/(an|decke|abklingen)", "bus/[1-4]/lim/(an|decke|abklingen|zz)", "Werkzeug-Regler: R07 defs.schema.json regler_pfad nimmt bus/1/lim/zz an"),
    (REGLER_ZEILEN_TS, "['lim/an', 'schalter', 0, 1, 0], ", "['lim/an', 'schalter', 0, 1, 0], ['lim/zz', 'linear', 0, 1, 0], ",
     "Werkzeug-Regler=Kern: R03 Attrappe REGLER steht ohne Vertrag: bus/1/lim/zz"),
    # the contract text and the header
    (SPEC, "| `<k>/util/dc` |", "| `<k>/util/dx` |", "Werkzeug-Regler=Kern: R02 INTERFACES §1.5 fehlt: deck/1/util/dc"),
    (SPEC, "| `<k>/gate/hold` | ms | 0 to 2000 | 20 | 10 ms | all; containers only |",
     "| `<k>/gate/hold` | ms | 0 to 2000 | 20 | 10 ms | all; containers and buses |", "Werkzeug-Regler=Kern: R02 INTERFACES §1.5 steht ohne Vertrag: bus/1/gate/hold"),
    (WZ_KOPF, '{WzTool::limiter, "lim/abklingen", 1, 2000, 80, KurvenTyp::linear, 10, false, WzKanalart::busse},\n',
     '{WzTool::limiter, "lim/abklingen", 1, 2000, 80, KurvenTyp::linear, 10, false, WzKanalart::busse},\n'
     '    {WzTool::limiter, "lim/zz", 0, 1, 0, KurvenTyp::linear, 10, false, WzKanalart::busse},\n', "Werkzeug-Regler=Kern: R01 Kern controls.cpp (tool_controls.h) steht ohne Vertrag: bus/1/lim/zz"),
    (WZ_KOPF, '{WzTool::gate, "gate/hold", 0, 2000, 20,', '{WzTool::gate, "gate/hold", 0, 2000, 21,',
     "Werkzeug-Regler: R03 Attrappe REGLER Bereich oder Vorgabe von pad/2/gate/hold"),
    (WZ_KOPF, '(&WERKZEUG_QUELLEN)[cdj::PULT_PLACES] = cdj::PULT_CONTAINER_PFAD;', 'WERKZEUG_QUELLEN[] = {"deck/1", "deck/2", "pad/1", "pad/2", "pad/3"};', "Werkzeug-Regler=Kern: R01 Kern controls.cpp (tool_controls.h) steht ohne Vertrag: pad/3/gate/an"),
]

# ---- 1.10 slice 4a T6 / 4b T12: the insert controls ins/komp|eq|saett/<n>/* (120 + 59 + 4 controls) in all locations. Dropped, too many, wrong range, per location.
INS_INC = "djk/core/signalbox/src/insert_zeilen.inc"
INS_TS = "djk/conductor/src/insert_controls.ts"
INS_MJS = "djk/contract/mock_core/insert_controls.mjs"
# The compressor parameter names come from the one source, so a new parameter changes docs/interfaces/insert_module.json and no line below.
# The checked files spell them in the order of that json (the checker would flag a different order); a pattern tail is "|" + names + ")".
KOMP = [q["name"] for a in __import__("json").loads((WURZEL / "docs" / "interfaces" / "insert_module.json").read_text(encoding="utf-8"))["arten"]
        if a["art"] == "komp" for q in a["parameter"]]
KOMP_AB_KNIE = "|".join(KOMP[KOMP.index("knie"):])          # |knie|attack|...: the tail of hand_bedienung.PFAD
KOMP_AB_MAKEUP = "|".join(KOMP[KOMP.index("makeup"):])      # |makeup|mix|...: the tail of the schema pattern
KOMP_OHNE = lambda ganz, name: "|".join(n for n in ganz.split("|") if n != name)   # noqa: E731
MUTATIONEN += [
    (INS_TS, "    ['schp', 'linear', 0, 300, 0],\n", "", "Insert-Regler=Kern: R05 controls_info.ts fehlt: ins/komp/1/schp"),
    (HAND_BED, f"|{KOMP_AB_KNIE})$", f"|{KOMP_OHNE(KOMP_AB_KNIE, 'knie')})$", "Insert-Regler: R06 hand_bedienung.PFAD lehnt ins/komp/1/knie ab"),
    (SCHEMA, f"|{KOMP_AB_MAKEUP})|ins/eq/", f"|{KOMP_OHNE(KOMP_AB_MAKEUP, 'schp')})|ins/eq/", "Insert-Regler: R07 defs.schema.json regler_pfad lehnt ins/komp/1/schp ab"),
    (INS_MJS, "    ['makeup', 'lin', 0, 24, 0],\n    ['mix', 'lin', 0, 1, 1],\n", "    ['makeup', 'lin', 0, 24, 0],\n",
     "Insert-Regler=Kern: R03 Attrappe REGLER fehlt: ins/komp/1/mix"),
    # too many: a 13th instance in a pattern or in a list, a sibling name
    (HAND_BED, "ins\\/komp\\/([1-9]|[1-9][0-9]|1[0-5][0-9]|160)\\/", "ins\\/komp\\/([1-9]|[1-9][0-9]|1[0-5][0-9]|161)\\/", "Insert-Regler: R06 hand_bedienung.PFAD nimmt ins/komp/161/an an"),
    (SCHEMA, "ins/komp/([1-9]|[1-9][0-9]|1[0-5][0-9]|160)/", "ins/komp/([1-9]|[1-9][0-9]|1[0-5][0-9]|161)/", "Insert-Regler: R07 defs.schema.json regler_pfad nimmt ins/komp/161/an an"),
    (SCHEMA, f"|{KOMP_AB_MAKEUP})|ins/eq/", f"|{KOMP_AB_MAKEUP}|zz)|ins/eq/", "Insert-Regler: R07 defs.schema.json regler_pfad nimmt ins/komp/1/zz an"),
    (SCHEMA, f"|{KOMP_AB_MAKEUP})|ins/eq/", f"|{KOMP_OHNE(KOMP_AB_MAKEUP, 'glue')})|ins/eq/", "Insert-Regler: R07 defs.schema.json regler_pfad lehnt ins/komp/1/glue ab"),   # strand 13 slice 1
    (INS_MJS, "{ praefix: 'ins/komp', instanzen: 160,", "{ praefix: 'ins/komp', instanzen: 161,",   # the 161st compressor exists in the Attrappe only
     "Insert-Regler=Kern: R03 Attrappe REGLER steht ohne Vertrag: ins/komp/161/an"),
    (INS_TS, "{ praefix: 'ins/komp', instanzen: 160,", "{ praefix: 'ins/komp', instanzen: 159,",
     "Insert-Regler=Kern: R05 controls_info.ts fehlt: ins/komp/160/an"),
    # the contract text and the table
    (SPEC, "| `ins/komp/<n>/knie` |", "| `ins/komp/<n>/knx` |", "Insert-Regler=Kern: R02 INTERFACES §1.5 fehlt: ins/komp/1/knie"),
    (SPEC, "(n = 1 to 160; package 1.10 slice 4a", "(n = 1 to 159; package 1.10 slice 4a", "Insert-Regler=Kern: R02 INTERFACES §1.5 fehlt: ins/komp/160/an"),
    (SPEC, "| `ins/komp/<n>/schwelle` | dB | −60 to 0 | −18 |", "| `ins/komp/<n>/schwelle` | dB | −60 to 0 | −17 |",
     "Insert-Regler: R02 INTERFACES §1.5 Bereich oder Vorgabe von ins/komp/1/schwelle"),
    (INS_INC, '{"ratio", Rolle::ins_komp_ratio, 1.0f, 20.0f, 4.0f,', '{"ratio", Rolle::ins_komp_ratio, 1.0f, 21.0f, 4.0f,',
     "Insert-Regler: R03 Attrappe REGLER Bereich oder Vorgabe von ins/komp/1/ratio"),
    (INS_INC, '{"ins/komp", 160, true, 0, 12},', '{"ins/komp", 161, true, 0, 12},',   # the 161st compressor exists in the template table only
     "Insert-Regler=Kern: R03 Attrappe REGLER fehlt: ins/komp/161/an"),
    # slice 4b: the eq (59 rows per instance, the band rows b<m>/...) and the saturator
    (INS_TS, "    ['b8/platz', 'stufe', 0, 2, 0],\n", "", "Insert-Regler=Kern: R05 controls_info.ts fehlt: ins/eq/1/b8/platz"),
    (INS_MJS, "    ['drive', 'lin', 0, 36, 12],\n", "", "Insert-Regler=Kern: R03 Attrappe REGLER fehlt: ins/saett/1/drive"),
    (HAND_BED, "b[1-8]\\/(an|typ|freq|gain|q|steil|platz)", "b[1-7]\\/(an|typ|freq|gain|q|steil|platz)", "Insert-Regler: R06 hand_bedienung.PFAD lehnt ins/eq/1/b8/an ab"),
    (HAND_BED, "ins\\/eq\\/([1-9]|[1-9][0-9]|1[0-5][0-9]|160)\\/", "ins\\/eq\\/([1-9]|[1-9][0-9]|1[0-5][0-9]|161)\\/", "Insert-Regler: R06 hand_bedienung.PFAD nimmt ins/eq/161/an an"),
    (SCHEMA, "ins/saett/([1-9]|[12][0-9]|3[0-2])/(an|drive|out|mix|kurve|decke|knie)", "ins/saett/([1-9]|[12][0-9]|3[0-2])/(an|drive|out|mix|kurve|decke|knie|zz)", "Insert-Regler: R07 defs.schema.json regler_pfad nimmt ins/saett/1/zz an"),
    (SCHEMA, "ins/saett/([1-9]|[12][0-9]|3[0-2])/(an|drive|out|mix|kurve|decke|knie)", "ins/saett/([1-9]|[12][0-9]|3[0-2])/(an|drive|out|mix|kurve|decke)", "Insert-Regler: R07 defs.schema.json regler_pfad lehnt ins/saett/1/knie ab"),   # strand 13 slice 2
    (HAND_BED, "ins\\/saett\\/([1-9]|[12][0-9]|3[0-2])\\/(an|drive|out|mix|kurve|decke|knie)$", "ins\\/saett\\/([1-9]|[12][0-9]|3[0-2])\\/(an|drive|out|mix|kurve|decke)$", "Insert-Regler: R06 hand_bedienung.PFAD lehnt ins/saett/1/knie ab"),   # strand 13 slice 2
    (SCHEMA, "ins/eq/([1-9]|[1-9][0-9]|1[0-5][0-9]|160)/(an|out|propq|b[1-8]/", "ins/eq/([1-9]|[1-9][0-9]|1[0-5][0-9]|160)/(an|out|propq|b[0-8]/", "Insert-Regler: R07 defs.schema.json regler_pfad nimmt ins/eq/1/b0/an an"),
    (SPEC, "| `ins/eq/<n>/b<m>/gain` |", "| `ins/eq/<n>/b<m>/gaen` |", "Insert-Regler=Kern: R02 INTERFACES §1.5 fehlt: ins/eq/1/b1/gain"),
    (SPEC, "| `ins/eq/<n>/b1/freq` | Hz | 10 to 22000 | 30 |", "| `ins/eq/<n>/b1/freq` | Hz | 10 to 22000 | 31 |",
     "Insert-Regler: R02 INTERFACES §1.5 Bereich oder Vorgabe von ins/eq/1/b1/freq"),
]



def _bk_knopfzahl_anpassen(m):
    """The page files curves.js and hand_operation.ts get their knob range 1..64 in a separate change (page paths). A mutation of one of
    their bk lines is written for 64; while such a file still carries the 32 spelling, the 32 spelling is mutated instead, so the
    mutation always hits exactly the text that is there."""
    datei, alt, neu, erwartet = m
    if datei not in (KURVEN_JS, "djk/ui/hand_operation.ts") or "bk" not in alt:
        return m
    text = (WURZEL / datei).read_text(encoding="utf-8")
    if text.count(alt) == 1:
        return m
    alt32 = lambda x: x.replace("length: 64", "length: 32").replace("[1-5][0-9]|6[0-4]", "[12][0-9]|3[0-2]")   # noqa: E731
    return (datei, alt32(alt), alt32(neu), erwartet)


MUTATIONEN = [_bk_knopfzahl_anpassen(m) for m in MUTATIONEN]

MUTATION_IDS = [f"{m[0].split('/')[-1]}:{m[3][:40]}" for m in MUTATIONEN]


@pytest.mark.parametrize("datei,alt,neu,erwartet", MUTATIONEN, ids=MUTATION_IDS)
def test_mutation_wird_rot(kopie, datei, alt, neu, erwartet):
    mutiere(kopie, datei, alt, neu)
    try:
        f = pn.pruefe_roh(pn.Quelle(kopie))   # raw: a finding that the ratchet would print as pending must still show up
    except pn.ParserFehler as e:   # ein blinder Parser zählt auch als rot, ist aber nicht die gemeinte Meldung
        pytest.fail(f"Parser blind statt gezielter Meldung: {e}")
    assert any(erwartet in x for x in f), f"keine Meldung mit {erwartet!r}; gemeldet: {f}"


def test_blinder_parser_wirft_statt_gruen(kopie):
    mutiere(kopie, "djk/contract/mock_core/hand.mjs", "const TASTEN = new Set([", "const TASTEX = new Set([")
    with pytest.raises(pn.ParserFehler, match="hand.mjs"):
        pn.pruefe(pn.Quelle(kopie))


@pytest.mark.parametrize("datei,alt,neu,wort", [
    ("docs/architecture/INTERFACES.md", "`tap`, `slip`,", "`tap`, `sync2`, `slip`,", "sync2"),
    ("docs/architecture/INTERFACES.md", "`tap`, `slip`,", "`tap`, `beatjump/<n2>`, `slip`,", "beatjump"),
    ("docs/architecture/INTERFACES.md", "- `ziel`: a control path (§1.5)", "- `zielx`: a control path (§1.5)",
     "§7.2"),
    ("djk/core/include/cypherdj/hand_in.h", "test_taste_pfad", "test_taste_pfadx", "hand_in.h"),
], ids=["sync2", "beatjump", "marke_weg", "encoder_blind"])
def test_parser_meldet_verworfenes_oder_fehlendes_als_parserfehler(kopie, datei, alt, neu, wort):
    mutiere(kopie, datei, alt, neu)
    with pytest.raises(pn.ParserFehler, match=wort):
        pn.pruefe(pn.Quelle(kopie))


SERVER_TS_ALT = "const TASTEN = ['annehmen', 'verwerfen', 'stopp', 'freigabe'];"
APP_JS = "djk/ui/public/stream.js"   # the page keys moved from app.js to stream.js (1868940b); the checker list keeps the name T10 app.js Tasten
APP_JS_ALT = "for (const n of ['annehmen', 'verwerfen']) $(`#t-"
APP_JS_PAARE = "for (const [n, an] of [['stopp', true], ['freigabe', false]]) {"   # strand 9: stop and release switch the brake first
DECK_PFAD = "inline bool deck_taste_pfad(const char* p, int* deck, bool* play) {"
IST_CUE = "  const bool ist_cue = r[0] == 'c' && r[1] == 'u' && r[2] == 'e' && r[3] == '\\0';\n"

# Jede Mutation: Datei, alt, neu, Wort, das die ParserFehler-Meldung nennen muss. Der Parser darf nichts verwerfen.
PARSERFEHLER = [
    (HAND_EIN_H, DECK_PFAD, DECK_PFAD.replace("deck_taste_pfad", "deck_taste_pfadx"), "deck_taste_pfad"),
    (HAND_EIN_H, DECK_PFAD, DECK_PFAD.replace("deck_taste_pfad", "irgendwas"), "deck_taste_pfad"),
    (HAND_EIN_H, "if (!ist_play && !ist_cue) return false;",
     "if (!ist_play && !ist_cue && std::strcmp(r, \"bogus\") != 0) return false;", "deck_taste_pfad"),
    (HAND_EIN_H, "if (!ist_play && !ist_cue) return false;", "if (!ist_play) return false;", "ist_cue"),
    (HAND_EIN_H, "k == hand::Taste::kiste_wahl)", "k == hand::Taste::kiste_wahl || k == Taste::stopp)", "test_taste_pfad"),
    (HAND_EIN_H, "k == hand::Taste::kiste_wahl)", "k == hand::Taste::kiste_wahl || std::strcmp(p, \"x\") == 0)",
     "test_taste_pfad"),
    (HAND_EIN_H, "test_taste_pfad", "test_taste_pfadx", "test_taste_pfad"),
    (SERVER_TS, SERVER_TS_ALT, "const TASTEN = [];", "server.ts"),
    (APP_JS, APP_JS_ALT, APP_JS_ALT.replace("['annehmen', 'verwerfen']", "[]"), "app.js"),
    (APP_JS, APP_JS_PAARE, APP_JS_PAARE.replace("const [n, an]", "const [m, an]"), "stream.js"),   # the empty-list finding names the list (T10 app.js Tasten), not the file
    (KURVEN_JS, "const DECK_TASTEN = ['play', 'cue'];", "const DECK_TASTEN = [];", "curves.js"),
    (SOFTCONTROLLER, '"ziel":"deck/1/play"', '"zielx":"deck/1/play"', "ziel"),
    ("djk/contract/osc.json", '"abschnitt": "5.8", "liste"', '"abschnitt": "5.8", "listex"', "osc.json"),
    (KURVEN_JS, "const DECK_TASTEN = ['play', 'cue'];", "console.log('Lärm vor dem JSON');\nconst DECK_TASTEN = ['play', 'cue'];",
     "node"),
]


PARSERFEHLER += [
    (WZ_KOPF, "WERKZEUG_ZEILEN[] = {", "WERKZEUG_ZEILENX[] = {", "tool_controls.h"),
    (WZ_KOPF, '{WzTool::gate, "gate/hold", 0, 2000, 20, KurvenTyp::linear, 10, false, WzKanalart::quellen},',
     '{WzTool::gate, "gate/hold", 0, 2000, 20, KurvenTyp::linear, 10, false, WzKanalart::quellen, 99},', "Zeile nicht lesbar"),
    (WZ_KOPF, '{WzTool::gate, "gate/hold", 0, 2000, 20, KurvenTyp::linear, 10, false, WzKanalart::quellen},',
     '{WzTool::gate, "gate/release", 1, 5000, 100, KurvenTyp::linear, 10, false, WzKanalart::quellen},', "doppelt"),
    (WZ_KOPF, "WERKZEUG_BUSSE[] = {", "WERKZEUG_BUSSEX[] = {", "BUSSE"),
    ("djk/core/signalbox/src/controls.cpp", "for (const WerkzeugZeile& z : WERKZEUG_ZEILEN)", "for (const WerkzeugZeile& z : ANDERE_ZEILEN)", "controls.cpp"),
    (SPEC, "| `<k>/util/balance` | balance (−1 left, +1 right) | −1 to +1 | 0 | 10 ms | all; containers and buses |",
     "| `<k>/util/balance` | balance | −1 to +1 | 0 | 10 ms |", "Werkzeug-Zeile nicht lesbar"),
    (SPEC, "| `bus/<n>/mb/<b>/ratio` (b = tief, mitte, hoch) |", "| `bus/<n>/mb/<b>/ratio` |", "ohne 'b = tief, mitte, hoch'"),
]


PARSERFEHLER += [   # 1.10 slice 4a T6: the insert reader never turns a rebuilt source into an empty green
    (INS_INC, "INSERT_VORLAGEN[] = {", "INSERT_VORLAGENX[] = {", "insert_zeilen.inc"),
    (INS_INC, "INSERT_ARTEN[] = {", "INSERT_ARTENX[] = {", "insert_zeilen.inc"),
    (INS_INC, '{"mix", Rolle::ins_komp_mix, 0.0f, 1.0f, 1.0f, KurvenTyp::linear, 10, false},',
     '{"mix", Rolle::ins_komp_mix, 0.0f, 1.0f, 1.0f, KurvenTyp::linear, 10, false, 99},', "Zeile nicht lesbar"),
    (INS_INC, '{"mix", Rolle::ins_komp_mix, 0.0f, 1.0f, 1.0f, KurvenTyp::linear, 10, false},',
     '{"ratio", Rolle::ins_komp_ratio, 1.0f, 20.0f, 4.0f, KurvenTyp::linear, 10, false},', "doppelt"),
    (INS_INC, '{"ins/komp", 160, true, 0, 12},', '{"ins/komp", 160, true, 1, 11},', "beginnt bei Vorlage 1"),   # a gap in the template ranges
    ("djk/core/signalbox/src/controls.cpp", '#include "insert_zeilen.inc"', '#include "andere_zeilen.inc"', "controls.cpp"),
    # the table loop skips the kinds without rows
    ("djk/core/signalbox/src/controls.cpp",
     "    if (!a.tabelle) continue;\n",
     "    if (!a.zahl) continue;\n",
     "controls.cpp"),
    (SPEC, "| `ins/komp/<n>/mix` | 0 (dry) to 1 (wet) | 0 to 1 | 1 | 10 ms | all |", "| `ins/komp/<n>/mix` | 0 to 1 | 1 |", "Insert-Zeile nicht lesbar"),
    (SPEC, "`ins/komp/<n>/*` (n = 1 to 160;", "`ins/komp/<n>/*` (n = twelve;", "INTERFACES"),
]


@pytest.mark.parametrize("datei,alt,neu,wort", PARSERFEHLER, ids=[f"{p[0].split('/')[-1]}:{i}" for i, p in enumerate(PARSERFEHLER)])
def test_umgebaute_quelle_wirft_parserfehler_statt_gruen(kopie, datei, alt, neu, wort):
    mutiere(kopie, datei, alt, neu)
    with pytest.raises(pn.ParserFehler, match=wort):
        pn.pruefe(pn.Quelle(kopie))


def test_fremde_funktion_mit_ist_praefix_zaehlt_nicht_als_deck_taste(kopie):
    # Negativ-Kontrolle zu den Parsern: ein ist_zz in einer ANDEREN Funktion ist keine Deck-Taste und kein Befund
    mutiere(kopie, HAND_EIN_H, DECK_PFAD, "inline bool andere() { const bool ist_zz = r[0] == 'z'; return ist_zz; }\n" + DECK_PFAD)
    assert pn.pruefe(pn.Quelle(kopie)) == []


def test_deck_taste_cue_weg_wird_beidseitig_gemeldet(kopie):
    mutiere(kopie, HAND_EIN_H, IST_CUE, "")
    mutiere(kopie, HAND_EIN_H, "if (!ist_play && !ist_cue) return false;", "if (!ist_play) return false;")
    assert "Deck-Tasten=curves.js: A07 hand_in.h /test/hand fehlt: cue" in pn.pruefe(pn.Quelle(kopie))


@pytest.mark.parametrize("ersatz,seite", [("['verwerfen', 'stopp', 'freigabe']", "['verwerfen']"),
                                           ("['annehmen', 'verwerfen', 'stopp', 'freigabe', 'bogus']", "['annehmen', 'verwerfen', 'bogus']")])
def test_annahme_weg_hat_festes_soll(kopie, ersatz, seite):
    mutiere(kopie, SERVER_TS, SERVER_TS_ALT, f"const TASTEN = {ersatz};")
    mutiere(kopie, APP_JS, APP_JS_ALT, APP_JS_ALT.replace("['annehmen', 'verwerfen']", seite))
    f = pn.pruefe(pn.Quelle(kopie))
    assert any("Annahme-Weg: T09 server.ts TASTEN" in x and "weicht vom Soll" in x for x in f), f
    assert any("Annahme-Weg: T10 app.js Tasten" in x and "weicht vom Soll" in x for x in f), f


def test_taste_ziel_in_zweitem_mapping_wird_geprueft(kopie):
    d = kopie / "djk/config/controller"
    t = (d / "softcontroller.json").read_text(encoding="utf-8")
    (d / "zweit.json").write_text(t.replace('"taste/zuruf"', '"taste/zurufx"'), encoding="utf-8")
    f = pn.pruefe_roh(pn.Quelle(kopie))
    assert any("zweit.json" in x and "taste/zurufx" in x for x in f), f


def test_node_fehler_wird_mit_stderr_gemeldet(kopie):
    (kopie / "djk/contract/mock_core/contract.mjs").write_text("export const REGLER = ;\n", encoding="utf-8")
    with pytest.raises(pn.ParserFehler, match="SyntaxError"):
        pn.pruefe(pn.Quelle(kopie))


def test_relative_wurzel_funktioniert():
    r = subprocess.run([sys.executable, str(HIER / "check_name_lists.py"), "--wurzel", "."], cwd=WURZEL,
                       capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stdout[-400:] + r.stderr[-400:]


def test_rev_meldet_uebersprungenen_regler_teil(capsys):
    pn.pruefe(pn.Quelle(WURZEL, "HEAD"))
    assert "Regler-Teil übersprungen" in capsys.readouterr().err


def test_wildcard_ausnahme_ohne_treffer_ist_veraltet(kopie, monkeypatch):
    monkeypatch.setitem(pn.AUSNAHMEN, ("T07 test_names.cpp", "*"), "erfunden")
    assert any("Ausnahme veraltet" in x and "T07" in x for x in pn.pruefe(pn.Quelle(kopie)))


def test_veraltete_ausnahme_wird_gemeldet(kopie, monkeypatch):
    monkeypatch.setitem(pn.AUSNAHMEN, ("T11 keyboard.h", "zuruf"), "erfunden")
    assert any("Ausnahme veraltet" in x and "zuruf" in x for x in pn.pruefe(pn.Quelle(kopie)))


# ---- container core V6: expected sets from pult.json, the controls.cpp contract
import json  # noqa: E402
import re  # noqa: E402

import generate_pult as ep  # noqa: E402

REGLER_CPP = "djk/core/signalbox/src/controls.cpp"
PULT_JSON = "djk/contract/pult.json"
R02 = "R02 INTERFACES §1.5"
R03 = "R03 Attrappe REGLER"


def _pult():
    return ep.laden(WURZEL / PULT_JSON)


def _pult_pfade(d, ohne_transport=True):
    aus = [p for fam in ep.FAMILIEN for p in ep.regler_pfade(d, fam)]
    return [p for p in aus if not (ohne_transport and p.endswith("/transport"))]


def _erwartet_bk(d):
    aus = {p for p in _pult_pfade(d) if "/bk/" in p}
    aus |= {f"{k}/bk/{n}" for k in ("fx/3", "fx/4", "master") for n in range(1, d["bk_n"] + 1)}
    aus |= {f"{k}/bk/{n}" for k in ep.chain_extra_slots(d) for n in range(1, d["bk_n"] + 1)}   # effect chains: slots 2..
    return sorted(aus)


def _erwartet_werkzeug(d):
    zug = [p for p in ep.regler_pfade(d, "zug") if re.search(r"/(gate|util)/", p)]
    bus = [p for p in ep.regler_pfade(d, "bus") if re.search(r"/(util|mb|lim)/", p)]
    return sorted(zug + bus + ["spektrum/kanal"])


def _schema_muster():
    return json.loads((WURZEL / SCHEMA).read_text(encoding="utf-8"))["$defs"]["regler_pfad"]["pattern"]


def test_container_regler_in_allen_fundorten():
    d = _pult()
    q = pn.Quelle(WURZEL)
    bk, wz = pn.bk_regler_listen(q), pn.werkzeug_regler_listen(q)
    for ort in (R02, R03):
        assert bk[ort] == _erwartet_bk(d), (ort, "bk")
        assert wz[ort] == _erwartet_werkzeug(d), (ort, "werkzeug")
    schema = _schema_muster()
    abgelehnt = [p for p in _pult_pfade(d) if not re.fullmatch(schema, p)]
    assert abgelehnt == [], abgelehnt[:10]
    for falsch in ("deck/3/fader", "deck/4/bk/1", "erz/4/send/1", "strom/17/bk/1", "strom/1/bk/65", "pad/3/fader", "bus/1/bk/1",
                   "master/bk/65", "deck/1/transport", "deck/5/stem/drums"):
        assert not re.fullmatch(schema, falsch), falsch


def test_strom_bk_zeilen(kopie):
    strom = {f"strom/{n}/bk/{k}" for n in range(1, 17) for k in range(1, 65)}
    bk = pn.bk_regler_listen(pn.Quelle(WURZEL))
    for ort in (R02, R03):
        assert strom <= set(bk[ort]), ort
    mutiere(kopie, SPEC, "| `strom/<n>/bk/<k>` (n = 1 to 16, k = 1 to 64) |", "| `strom/<n>/bk/<k>` (n = 1 to 15, k = 1 to 64) |")
    f = pn.pruefe_roh(pn.Quelle(kopie))
    assert f"bk-Regler=Kern: {R02} fehlt: strom/16/bk/1" in f


SC_ZEILEN = [   # (file, text of the landed row, row with the old wide range, row name)
    (WZ_KOPF, '"gate/sc", 0, cdj::PULT_PLACES, 0,', '"gate/sc", 0, 14, 0,', "gate/sc"),
    (WZ_KOPF, '"spektrum/kanal", 0, cdj::PULT_MIX_INDEX_N, 0,', '"spektrum/kanal", 0, 19, 0,', "spektrum/kanal"),
    (REGLER_CPP, "komp_sc, 0, cdj::PULT_PLACES, 0, 0, false, false, true, true, stufen(0, cdj::PULT_PLACES)", "komp_sc, 0, 14, 0, 0, false, false, true, true, stufen(0, 14)",
     "komp/sc"),
    (REGLER_ZEILEN_TS, "'komp/sc': r('stufe', 0, pultPlaces, 0)", "'komp/sc': r('stufe', 0, 14, 0)", "komp/sc"),
    (REGLER_ZEILEN_TS, "['gate/sc', 'stufe', 0, pultPlaces, 0]", "['gate/sc', 'stufe', 0, 14, 0]", "gate/sc"),
    (REGLER_ZEILEN_TS, "z('spektrum/kanal', null, r('stufe', 0, pultMixIndexListe.length, 0))", "z('spektrum/kanal', null, r('stufe', 0, 19, 0))", "spektrum/kanal"),
]


def test_sc_bereiche(kopie):
    # sc ends at the place count and spektrum/kanal at the mix index count (D-V3); put the copy in that state first: no sc finding, then widen one row at a time
    for datei, gelandet, alt, _ in SC_ZEILEN:
        if alt in (kopie / datei).read_text(encoding="utf-8"):   # the sources have landed already; only a row that is still wide is landed here
            mutiere(kopie, datei, alt, gelandet)
    assert [x for x in pn.pruefe_roh(pn.Quelle(kopie)) if "sc-Bereich" in x] == []
    for datei, gelandet, alt, name in SC_ZEILEN:
        mutiere(kopie, datei, gelandet, alt)
        f = [x for x in pn.pruefe_roh(pn.Quelle(kopie)) if "sc-Bereich" in x and name in x and "is a literal" not in x]   # the literal guard has its own test
        soll_hi = f"0..{len(pult_tabelle.MIX_INDEX) if name == 'spektrum/kanal' else pult_tabelle.PLACES}"
        ist_hi = "0..19" if name == "spektrum/kanal" else "0..14"
        assert f and all(ist_hi in x and soll_hi in x for x in f), (name, f[:2])
        mutiere(kopie, datei, alt, gelandet)


LITERAL_ZEILEN = [   # (file, derived text, the same row with today's value as a literal, row name): the value stays right, only the derivation is lost
    (WZ_KOPF, '"gate/sc", 0, cdj::PULT_PLACES, 0,', '"gate/sc", 0, 9, 0,', "gate/sc"),
    (WZ_KOPF, '"spektrum/kanal", 0, cdj::PULT_MIX_INDEX_N, 0,', '"spektrum/kanal", 0, 14, 0,', "spektrum/kanal"),
    (REGLER_CPP, "komp_sc, 0, cdj::PULT_PLACES, 0, 0, false, false, true, true, stufen(0, cdj::PULT_PLACES)", "komp_sc, 0, 9, 0, 0, false, false, true, true, stufen(0, 9)", "komp/sc"),
]


@pytest.mark.parametrize("datei,gelandet,literal,name", LITERAL_ZEILEN, ids=[z[3] for z in LITERAL_ZEILEN])
def test_sc_bereich_als_literal_ist_rot(kopie, datei, gelandet, literal, name):
    # the one-source guard: today's value as a literal keeps the value check green, so the derivation itself is checked
    assert [x for x in pn.pruefe_roh(pn.Quelle(kopie)) if "sc-Bereich" in x] == []
    mutiere(kopie, datei, gelandet, literal)
    f = [x for x in pn.pruefe_roh(pn.Quelle(kopie)) if "sc-Bereich" in x and name in x]
    assert f and all("is a literal" in x for x in f), (name, f)


@pytest.mark.parametrize("datei,alt,neu,erwartet", [
    (SPEC, "| `<k>/util/dc` |", "| `<k>/util/dx` |", f"Werkzeug-Regler=Kern: {R02} fehlt: deck/1/util/dc"),
    (REGLER_ZEILEN_TS, "['mb/grenze_tief', 'linear', 20, 20000, 200], ", "", f"Werkzeug-Regler=Kern: {R03} fehlt: bus/1/mb/grenze_tief"),
    (SCHEMA, "|tausch|dc)", "|dc)", "Werkzeug-Regler: R07 defs.schema.json regler_pfad lehnt deck/1/util/tausch ab"),
], ids=["spec", "mock", "schema"])
def test_v_fundorte_sind_strikt_rot(kopie, datei, alt, neu, erwartet):
    mutiere(kopie, datei, alt, neu)
    assert erwartet in pn.pruefe(pn.Quelle(kopie))


def test_regler_cpp_marker_regel(kopie):
    # landed form: the core test is registered and the old literal channel list is gone -> no finding
    f: list[str] = []
    pn.pruefe_regler_marker(pn.Quelle(kopie), f)
    assert f == [], f
    # the registration of test_regler_gegen_pult removed -> one finding
    mutiere(kopie, "djk/core/signalbox/CMakeLists.txt", "add_test(NAME test_regler_gegen_pult", "add_test(NAME test_regler_anders")
    f = []
    pn.pruefe_regler_marker(pn.Quelle(kopie), f)
    assert len(f) == 1 and "test_regler_gegen_pult is not registered" in f[0], f
    # the old literal channel list back in controls.cpp -> a finding
    p = kopie / REGLER_CPP
    p.write_text(p.read_text(encoding="utf-8") + '\nconst char* alt[] = {"deck/1", "deck/2", "deck/3"};\n', encoding="utf-8")
    f = []
    pn.pruefe_regler_marker(pn.Quelle(kopie), f)
    assert any("still carries the literal channel list" in x for x in f), f




def test_schema_kanal_muster():
    d = _pult()
    kanaele = (json.loads((WURZEL / SCHEMA).read_text(encoding="utf-8")))["$defs"]
    container = [c["pfad"] for c in d["container"]]
    for p in container + list(d["busse"]) + ["master", "cue"]:
        assert re.fullmatch(kanaele["kanal"]["pattern"], p), p
    for p in ("deck/3", "deck/4", "erz/1", "erz/8", "pad/3", "bus/5", "fx/3"):
        assert not re.fullmatch(kanaele["kanal"]["pattern"], p), p
    for p in ("deck/1", "deck/2", "deck/3", "deck/4"):
        assert re.fullmatch(kanaele["hoer_kanal"]["pattern"], p), p
    for p in ("deck/5", "deck/0", "pad/3", "erz/1", "pad/3", "bus/1", "master", "cue"):
        assert not re.fullmatch(kanaele["hoer_kanal"]["pattern"], p), p


def test_schema_alias_gruppe():
    d = _pult()
    schema = _schema_muster()
    for n in d["alias_stroeme"]:
        for s in d["alias_suffixe"]:
            for p in ([f"erz/{n}/bk/{k}" for k in range(1, d["bk_n"] + 1)] if s == "bk/<k>" else [f"erz/{n}/{s}"]):
                assert re.fullmatch(schema, p), p
    for falsch in ("erz/4/fader", "erz/8/fader", "erz/11/fader", "erz/0/fader", "erz/1/ziel", "erz/1/xseite", "erz/1/gate/an", "erz/1/send/5", "erz/1/komp/gain",
                   "erz/1/bk/65", "erz/1/bk/0", "erz/01/fader"):
        assert not re.fullmatch(schema, falsch), falsch


ALIAS_SUFFIXE_VOLL = ["fader", "trim", "pfl", "eq/tief", "eq/mitte", "eq/hoch", "kill/tief", "kill/mitte", "kill/hoch", "filter", "color/art",
                      "komp/an", "komp/schwelle", "komp/ratio", "komp/attack", "komp/release", "komp/makeup", "komp/mix", "komp/sc",
                      "pan", "mute", "solo", "send/1", "send/2", "send/3", "send/4", "fx/1", "fx/2", "fx/3", "bk/<k>"]


def test_alias_suffixe_sind_der_volle_streifensatz():
    """Container core V review I1: the alias strip set is the full one (F9 D-M6); refusals such as kein_modul_send are lane M's, not the schema's."""
    d = _pult()
    assert d["alias_suffixe"] == ALIAS_SUFFIXE_VOLL
    schema = _schema_muster()
    for n in d["alias_stroeme"]:
        for s in ALIAS_SUFFIXE_VOLL:
            if s != "bk/<k>":
                assert re.fullmatch(schema, f"erz/{n}/{s}"), (n, s)


def test_attrappe_regler_gleich_pult(kopie):
    mutiere(kopie, REGLER_ZEILEN_TS, "'komp/mix': r('linear', 0, 1, 1), ", "")
    f = pn.pruefe_roh(pn.Quelle(kopie))
    assert f"Regler=pult.json: {R03} fehlt: deck/1/komp/mix" in f


# ---- node result cache (NODE_CACHE): the key must follow exactly the files an expression imports

class _NodeZaehler:
    """Counts node subprocess calls and records the cache key of every expression."""

    def __init__(self, monkeypatch):
        self.aufrufe = 0
        self.schluessel: list[str | None] = []
        echt_run = subprocess.run
        echt_key = nc.schluessel

        def run(cmd, *a, **k):
            if cmd and cmd[0] == "node" and "--input-type=module" in cmd:
                self.aufrufe += 1
            return echt_run(cmd, *a, **k)

        def key(wurzel, ausdruck):
            s = echt_key(wurzel, ausdruck)
            self.schluessel.append(s)
            return s

        monkeypatch.setattr(pn.subprocess, "run", run)
        monkeypatch.setattr(nc, "schluessel", key)


def test_cache_mutation_in_transitiv_importierter_datei_aendert_schluessel(kopie, monkeypatch):
    monkeypatch.setattr(pn, "NODE_CACHE", {})   # own empty cache, the module cache comes back afterwards
    z = _NodeZaehler(monkeypatch)
    assert pn.pruefe_roh(pn.Quelle(kopie)) == []
    erste, n0 = list(z.schluessel), z.aufrufe
    assert n0 > 0 and all(erste)
    z.schluessel.clear()
    # INS_MJS is imported by contract.mjs only through insert_controls.mjs: a transitive import of every expression that names contract.mjs
    mutiere(kopie, INS_MJS, "    ['makeup', 'lin', 0, 24, 0],\n    ['mix', 'lin', 0, 1, 1],\n", "    ['makeup', 'lin', 0, 24, 0],\n")
    f = pn.pruefe_roh(pn.Quelle(kopie))
    assert any("Insert-Regler=Kern: R03 Attrappe REGLER fehlt: ins/komp/1/mix" in x for x in f), f
    assert z.aufrufe > n0, "node did not run again although a transitively imported file changed"
    assert z.schluessel != erste and len(set(z.schluessel) - set(erste)) >= 1


def test_cache_mutation_in_namen_cpp_aendert_keinen_schluessel(kopie, monkeypatch):
    monkeypatch.setattr(pn, "NODE_CACHE", {})   # own empty cache, the module cache comes back afterwards
    z = _NodeZaehler(monkeypatch)
    assert pn.pruefe_roh(pn.Quelle(kopie)) == []
    erste, n0 = list(z.schluessel), z.aufrufe
    assert len(erste) == 15 and all(erste), erste   # 14 module evaluations (one of the effect chains) plus the one of hand_bedienung.PFAD
    z.schluessel.clear()
    mutiere(kopie, NAMEN_CPP, '"kiste_laden", ', "")
    f = pn.pruefe_roh(pn.Quelle(kopie))
    assert any("T05 names.cpp fehlt: kiste_laden" in x for x in f), f
    assert z.schluessel == erste, "a .cpp mutation changed a node cache key"
    assert z.aufrufe == n0, "node ran again for a mutation no evaluated module imports"


def test_cache_cacht_nie_dateilesende_ausdruecke():
    assert nc.NICHT_CACHEN.search("import fs from 'node:fs'; fs.readFileSync(x)")
    assert nc.NICHT_CACHEN.search("import d from './a.json' with { type: 'json' }")
    assert not nc.NICHT_CACHEN.search("import { REGLER } from '@@/djk/contract/mock_core/contract.mjs'")
