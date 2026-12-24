"""Contract test S18 / container core V4: the shared stream, alias and recording tables djk/contract/stroeme.ts.
pytest -q djk/contract/tests/test_streams_table.py -p no:cacheprovider. Runtime < 3 s.

Sources read (D-K18): streams.ts, the generated pult_table.h and pult.ts, and the source pult.json for the recorder codes of the places. No core source file is parsed here: the core
checks its own side against pult_table.h. Mutation probes and negative controls work on copies in tmp_path.

streams.ts takes its tables from the generated pult.ts; the tests read the exported values at run time with node
(erasable TypeScript, type stripping) and pin the exported types with tsc."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parents[1]
WURZEL = HIER.parents[1]   # repo root of this working tree (also inside a worktree)

STROEME_TS = "djk/contract/streams.ts"
TYPES_TS = "djk/contract/tests/data/streams_types.ts"
PULT_H = "djk/core/include/cypherdj/pult_table.h"
PULT_TS = "djk/contract/pult.ts"
QUELLEN = [STROEME_TS, PULT_H, PULT_TS, "djk/contract/pult.json"]

STROM_KANAL_ERWARTET = {1: "erz/1", 2: "erz/2", 3: "erz/3", 5: "erz/5", 6: "erz/6", 7: "erz/7", 9: "erz/9", 10: "erz/10"}


def rec_erwartet() -> dict:
    """The internal recorder inputs expected: the stream buffer codes and the place codes of pult.json rec_codes, by strip name, in table order."""
    src = json.loads((WURZEL / "djk/contract/pult.json").read_text(encoding="utf-8"))
    path = {c["id"]: c["pfad"] for c in src["container"]}
    out = {}
    for r in src["rec_codes"]:
        if r["kind"] == "stream":
            out[f"erz/{r['member']}"] = r["code"]
        elif r["kind"] == "place":
            out[path[r["member"]]] = r["code"]
    # the table lists the streams first, then the places in the order C, D, A, B, E, ... : the order of the source rows
    return out


REC_ERWARTET = rec_erwartet()


def test_rec_codes_of_todays_table_are_pinned():
    """A fixed pin next to the derived expectation: the derivation reads pult.json, so it cannot catch a re-numbering of pult.json itself. For
    today's table the place codes are 21..24 (C, D, A, B), 25..28 (E to H) and 29 (L); re-pinned in P8 when the table grew. It skips on any other
    set of places (the count probe runs on changed tables); the gate allows no skip, so a changed table has to re-record this pin."""
    src = json.loads((WURZEL / "djk/contract/pult.json").read_text(encoding="utf-8"))
    pinned = {"erz/1": 11, "erz/2": 12, "erz/3": 13, "erz/5": 15, "erz/6": 16, "erz/7": 17,
              "pad/1": 21, "pad/2": 22, "deck/1": 23, "deck/2": 24,
              "place/5": 25, "place/6": 26, "place/7": 27, "place/8": 28, "loops/1": 29}
    if {c["pfad"] for c in src["container"]} != {path for path in pinned if not path.startswith("erz/")}:
        pytest.skip("not today's table of places: the pin is re-recorded together with the table")
    assert REC_ERWARTET == pinned


def lies(wurzel: Path, rel: str) -> str:
    return (wurzel / rel).read_text(encoding="utf-8")


def _wert(roh: str):
    roh = roh.strip()
    if roh[0] in "'\"":
        return roh[1:-1]
    return int(roh)


def liste(ts: str, name: str) -> list:
    """`export const NAME = [ ... ]` -> list."""
    m = re.search(r"export const " + re.escape(name) + r"\b[^=]*=\s*\[(.*?)\]", ts, re.S)
    assert m, f"pult.ts: array literal {name} missing"
    out = [_wert(x) for x in re.findall(r"""'[^']*'|"[^"]*"|\d+""", m.group(1))]
    assert out, f"pult.ts: array literal {name} parsed empty"
    return out


def werte(wurzel: Path) -> dict:
    """The seven exported tables of streams.ts as loaded by node (JSON); the keys of STROM_KANAL and STROM_MIDI_ZIEL become int."""
    skript = (
        f"import * as m from {str(wurzel / STROEME_TS)!r};"
        "console.log(JSON.stringify({STROM_KANAL: m.STROM_KANAL, ALLE_STROEME: m.ALLE_STROEME,"
        " INSTRUMENT_STROEME: m.INSTRUMENT_STROEME, BK_STROEME: m.BK_STROEME, STROM_MIDI_ZIEL: m.STROM_MIDI_ZIEL,"
        " REC_EINGANG: m.REC_EINGANG, INTERNE_EINGAENGE: m.INTERNE_EINGAENGE}))"
    )
    r = subprocess.run(["node", "--input-type=module", "-e", skript], capture_output=True, text=True, timeout=30)
    if r.returncode != 0:
        pytest.fail(f"node could not load streams.ts: {r.stderr}")
    out = json.loads(r.stdout)
    out["STROM_KANAL"] = {int(k): v for k, v in out["STROM_KANAL"].items()}
    out["STROM_MIDI_ZIEL"] = {int(k): v for k, v in out["STROM_MIDI_ZIEL"].items()}
    return out


def pult_zahl(h: str, name: str) -> int:
    m = re.search(r"inline constexpr int " + re.escape(name) + r"\s*=\s*(\d+);", h)
    assert m, f"pult_table.h: constant {name} missing"
    return int(m.group(1))


def pult_pfade(h: str, name: str) -> list:
    m = re.search(r"inline constexpr const char\* " + re.escape(name) + r"\[\d+\]\s*=\s*\{([^}]*)\}", h)
    assert m, f"pult_table.h: array {name} missing"
    out = re.findall(r'"([^"]+)"', m.group(1))
    assert out, f"pult_table.h: array {name} parsed empty"
    return out


def alle_stroeme(wurzel: Path, f: list) -> list:
    """ALLE_STROEME is not a copy: streams.ts imports PULT_ALIAS_STROEME from pult.ts (generated from pult.json alias_stroeme) and aliases it."""
    ts = lies(wurzel, STROEME_TS)
    if not re.search(r"import\s*\{[^}]*\bPULT_ALIAS_STROEME\b[^}]*\}\s*from\s*'\./pult\.ts'", ts) \
            or not re.search(r"export const ALLE_STROEME\s*=\s*PULT_ALIAS_STROEME\b", ts):
        f.append("ALLE_STROEME is a copy: it must be `= PULT_ALIAS_STROEME` imported from ./pult.ts")
    return liste(lies(wurzel, PULT_TS), "PULT_ALIAS_STROEME")


def pruefe(wurzel: Path) -> list:
    """All findings as strings; empty = green."""
    f = []
    ts = lies(wurzel, STROEME_TS)
    h = lies(wurzel, PULT_H)
    w = werte(wurzel)

    # 0. not a copy: the tables come from the generated pult.ts
    if "from './pult.ts'" not in ts:
        f.append("streams.ts does not import from ./pult.ts")
    for name in ("PULT_ALIAS_STROEME", "pultInstrumentStreams", "pultBkStreams", "pultStreamMidiTarget",
                 "pultRecInputByName", "pultInternalInputs"):
        if name not in ts:
            f.append(f"streams.ts does not name {name} of ./pult.ts")
    for name in ("INSTRUMENT_STROEME", "BK_STROEME", "INTERNE_EINGAENGE", "ALLE_STROEME"):
        if re.search(r"export const " + name + r"\s*=\s*\[", ts):
            f.append(f"{name} is a copy: it must come from ./pult.ts")
    for name in ("STROM_KANAL", "STROM_MIDI_ZIEL", "REC_EINGANG"):
        if re.search(r"export const " + name + r"\s*=\s*\{", ts):
            f.append(f"{name} is a copy: it must come from ./pult.ts")

    container = pult_pfade(h, "PULT_CONTAINER_PFAD")
    source_container = [c["pfad"] for c in json.loads((wurzel / "djk/contract/pult.json").read_text(encoding="utf-8"))["container"]]
    if container != source_container:
        f.append(f"container input code order: PULT_CONTAINER_PFAD {container} differs from the places of pult.json {source_container}")
    n_strom = pult_zahl(h, "PULT_STROEME")

    # 1. STROM_KANAL: alias path of the Strudel track per stream, never a pad entry, never a mixer index rule
    sk = w["STROM_KANAL"]
    if sk != STROM_KANAL_ERWARTET:
        f.append(f"STROM_KANAL differs: {sk} != {STROM_KANAL_ERWARTET}")
    for s, k in sk.items():
        if str(k).startswith("pad/"):
            f.append(f"STROM_KANAL: stream {s} -> {k} is a pad entry")
        if k != f"erz/{s}":
            f.append(f"STROM_KANAL: stream {s} -> {k} is not erz/{s}")
        if not 1 <= s <= n_strom:
            f.append(f"STROM_KANAL: stream {s} is outside 1..{n_strom} (pult_table.h PULT_STROEME)")
    alle = alle_stroeme(wurzel, f)
    if alle != sorted(sk):
        f.append(f"ALLE_STROEME {alle} differs from the keys of STROM_KANAL {sorted(sk)}")
    for refused in (4, 8):
        if refused in alle:
            f.append(f"ALLE_STROEME contains the unused stream {refused}")

    # 2. INSTRUMENT_STROEME, BK_STROEME, STROM_MIDI_ZIEL
    inst = w["INSTRUMENT_STROEME"]
    if inst != [s for s in alle if s != 1]:
        f.append(f"INSTRUMENT_STROEME differs: {inst} (stream 1 is the drum kit and carries no graph)")
    bk = w["BK_STROEME"]
    if bk != [5, 6, 7, 9, 10]:
        f.append(f"BK_STROEME differs: {bk}")
    mz = w["STROM_MIDI_ZIEL"]
    if sorted(mz) != sorted(bk):
        f.append(f"STROM_MIDI_ZIEL keys {sorted(mz)} != BK_STROEME {sorted(bk)}")
    for s, z in mz.items():
        mm = re.fullmatch(r"midi:([1-4]):([1-9]|1[0-6])", str(z))
        if not mm:
            f.append(f"STROM_MIDI_ZIEL[{s}] = {z!r} is not midi:<1..4>:<1..16>")
        if z in ("midi:1:1", "midi:2:1"):
            f.append(f"STROM_MIDI_ZIEL[{s}] = {z} collides with the studio's instrument targets")
    if len(set(mz.values())) != len(mz):
        f.append(f"STROM_MIDI_ZIEL has duplicate targets: {mz}")

    # 3. REC_EINGANG and INTERNE_EINGAENGE
    rec = w["REC_EINGANG"]
    if rec != REC_ERWARTET:
        f.append(f"REC_EINGANG differs: {rec}")
    ie = w["INTERNE_EINGAENGE"]
    if ie != list(rec):
        f.append(f"INTERNE_EINGAENGE differs from the keys of REC_EINGANG: {ie}")
    for k, code in rec.items():
        if k.startswith("erz/"):
            s = int(k[4:])
            if code != 10 + s or s not in sk:
                f.append(f"REC_EINGANG[{k}] = {code} is not a stream buffer code 10 + stream of a known stream")
        elif k in container:
            erwartet = REC_ERWARTET.get(k)   # the place code of pult.json rec_codes (21..24 for C, D, A, B today)
            if code != erwartet:
                f.append(f"REC_EINGANG[{k}] = {code}, container input code should be {erwartet}")
        else:
            f.append(f"REC_EINGANG key {k} is neither erz/<n> nor a container path of pult_table.h")
    if any(c in (14, 18) for c in rec.values()):
        f.append("REC_EINGANG uses a refused code (14 or 18)")
    if sorted(c for c in rec.values() if c >= 21) != sorted(c for k, c in REC_ERWARTET.items() if not k.startswith("erz/")):
        f.append("REC_EINGANG container codes are not exactly the place codes of pult.json")
    return f


@pytest.fixture
def kopie(tmp_path):
    for rel in QUELLEN:
        ziel = tmp_path / rel
        ziel.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(WURZEL / rel, ziel)
    return tmp_path


def mutiere(wurzel: Path, rel: str, alt: str, neu: str) -> None:
    p = wurzel / rel
    t = p.read_text(encoding="utf-8")
    treffer = t.count(alt)
    assert treffer == 1, f"mutation hits {treffer}x instead of 1x in {rel}: {alt!r}"   # else the mutation is a no-op
    p.write_text(t.replace(alt, neu), encoding="utf-8")


def test_working_tree_is_green():
    assert pruefe(WURZEL) == []


def test_negative_control_unchanged_copy_is_green(kopie):
    assert pruefe(kopie) == []


def test_negative_control_whitespace_and_comment_only_change_stays_green(kopie):
    p = kopie / STROEME_TS
    p.write_text("// harmless comment\n" + p.read_text(encoding="utf-8").replace(", ", ",  "), encoding="utf-8")
    assert pruefe(kopie) == []


def test_strom_kanal_hat_keine_pad_eintraege():
    sk = werte(WURZEL)["STROM_KANAL"]
    assert not [v for v in sk.values() if v.startswith("pad/")]
    assert sorted(sk) == alle_stroeme(WURZEL, [])
    assert all(v == f"erz/{k}" for k, v in sk.items())


def test_rec_eingang_deckt_container_eingaenge_und_strombuffer():
    w = werte(WURZEL)
    rec = w["REC_EINGANG"]
    assert rec == REC_ERWARTET
    assert w["INTERNE_EINGAENGE"] == list(rec)
    container = pult_pfade(lies(WURZEL, PULT_H), "PULT_CONTAINER_PFAD")
    assert all(k in container for k in rec if not k.startswith("erz/"))
    assert sorted(c for c in rec.values() if c >= 21) == sorted(c for k, c in REC_ERWARTET.items() if not k.startswith("erz/"))
    assert 14 not in rec.values() and 18 not in rec.values()


def test_kanal_von_strom_und_zurueck():
    skript = (
        f"import {{kanalVonStrom, stromVonKanal, istBkStrom}} from {str(WURZEL / STROEME_TS)!r};"
        "console.log(JSON.stringify([kanalVonStrom(9), kanalVonStrom(4), stromVonKanal('erz/10'),"
        "stromVonKanal('pad/1'), stromVonKanal('erz/4'), istBkStrom(9), istBkStrom(3)]))"
    )
    r = subprocess.run(["node", "--input-type=module", "-e", skript], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == '["erz/9",null,10,null,null,true,false]'


def test_alle_stroeme_gleich_alias_stroeme_der_pult_json():
    """Runtime parity (container core V review I4): the stream list the page server reads equals pult.json alias_stroeme."""
    import json
    soll = json.loads((WURZEL / "djk/contract/pult.json").read_text(encoding="utf-8"))["alias_stroeme"]
    skript = f"import {{ALLE_STROEME}} from {str(WURZEL / STROEME_TS)!r}; console.log(JSON.stringify([...ALLE_STROEME]))"
    r = subprocess.run(["node", "--input-type=module", "-e", skript], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout) == soll


def _container_literal() -> str:
    """The generated container path list as it stands in pult_table.h, braces included (the anchor of two mutations)."""
    m = re.search(r"PULT_CONTAINER_PFAD\[\d+\] = (\{[^}]*\})", lies(WURZEL, PULT_H))
    assert m, "pult_table.h: PULT_CONTAINER_PFAD missing"
    return m.group(1)


def _last_rec_entry() -> tuple:
    """The last entry of pultRecInputByName in pult.ts as (`"<key>": <code>} as const`, the same with the code plus one)."""
    m = re.search(r'("[^"]+": )(\d+)(\} as const;)', re.search(r"export const pultRecInputByName = \{[^;]*;", lies(WURZEL, PULT_TS)).group(0))
    return f"{m.group(1)}{m.group(2)}}} as const", f"{m.group(1)}{int(m.group(2)) + 1}}} as const"


_CONTAINER = _container_literal()
_REC_ALT, _REC_NEU = _last_rec_entry()
_SWAPPED = re.sub(r'^\{("[^"]+"), ("[^"]+")', r"{\2, \1", _CONTAINER)

MUTATIONEN = [
    (PULT_TS, "pultBkStreams = [5, 6, 7, 9, 10]", "pultBkStreams = [5, 6, 7, 9]", "BK_STROEME differs"),
    (PULT_TS, '"erz/6": 16, "erz/7"', '"erz/6": 14, "erz/7"', "REC_EINGANG"),
    (PULT_TS, _REC_ALT, _REC_NEU, "REC_EINGANG"),
    (PULT_TS, '"10": "midi:4:2"', '"10": "midi:4:1"', "duplicate targets"),
    (PULT_TS, "PULT_ALIAS_STROEME = [1, 2, 3, 5, 6, 7, 9, 10]", "PULT_ALIAS_STROEME = [1, 2, 3, 5, 6, 7, 9]", "STROM_KANAL differs"),
    (STROEME_TS, "export const ALLE_STROEME = PULT_ALIAS_STROEME;", "export const ALLE_STROEME = [1, 2, 3, 5, 6, 7, 9, 10] as const;",
     "is a copy"),
    (STROEME_TS, "export const BK_STROEME = pultBkStreams;", "export const BK_STROEME = [5, 6, 7, 9, 10] as const;",
     "BK_STROEME is a copy"),
    (PULT_H, _CONTAINER, _CONTAINER.replace('"pad/2"', '"pad/3"'), "pad/2"),
    (PULT_H, _CONTAINER, _SWAPPED, "container input code"),
    (PULT_H, "PULT_STROEME = 16", "PULT_STROEME = 8", "outside 1..8"),
]


@pytest.mark.parametrize("rel,alt,neu,meldung", MUTATIONEN, ids=[f"{i}-{m[3][:30]}" for i, m in enumerate(MUTATIONEN)])
def test_mutation_turns_red(kopie, rel, alt, neu, meldung):
    mutiere(kopie, rel, alt, neu)
    gefunden = pruefe(kopie)
    assert any(meldung in x for x in gefunden), gefunden


def finde_tsc(wurzel: Path):
    umgebung = os.environ.get("CYPHERDJ_TSC")
    kandidaten = [Path(umgebung)] if umgebung else []
    kandidaten += [wurzel / "djk/conductor/node_modules/typescript/bin/tsc", wurzel / "djk/contract/node_modules/typescript/bin/tsc"]
    return next((k for k in kandidaten if k.is_file()), None)


def tsc_lauf(tsc: Path, datei: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["node", str(tsc), "--noEmit", "--strict", "--target", "ES2022", "--lib", "ES2022", "--module", "ESNext",
         "--moduleResolution", "Bundler", "--allowImportingTsExtensions", "--erasableSyntaxOnly", "--verbatimModuleSyntax",
         "--skipLibCheck", str(datei)],
        capture_output=True, text=True, timeout=120)


def test_types_stay_pinned(tmp_path):
    """The tables keep the exact types of the old literals (tsc --strict on the pin fixture); a changed value turns it red."""
    tsc = finde_tsc(WURZEL)
    if tsc is None:
        pytest.skip("no tsc in this tree")
    r = tsc_lauf(tsc, WURZEL / TYPES_TS)
    assert r.returncode == 0, r.stdout + r.stderr
    for rel in (STROEME_TS, PULT_TS, TYPES_TS):
        ziel = tmp_path / rel
        ziel.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(WURZEL / rel, ziel)
    mutiere(tmp_path, PULT_TS, '"10": "midi:4:2"', '"10": "midi:4:3"')
    r2 = tsc_lauf(tsc, tmp_path / TYPES_TS)
    assert r2.returncode != 0, "the type pin did not notice a changed MIDI target"
