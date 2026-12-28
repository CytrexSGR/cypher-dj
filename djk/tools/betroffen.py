#!/usr/bin/env python3
"""Helper of alles.sh --betroffen: which suites (and which files of them) a change touches.

    betroffen.py [--gegen REF] [--ziel DIR]

Changed files = the working tree (staged, unstaged, untracked) against REF (default: merge base with origin/main), like fast.py, whose
file selection by name it reuses. Prints one line per decision:
    ESKALATION <reason>        the change can reach every suite: run the whole gate
    SUITE <name>               run this suite as a whole
    DATEIEN <name> <n>         run only n files of this suite; they are listed in DIR/<name>.txt (relative to the suite's folder)
    NICHTS <path>              a changed path no suite covers (reported, runs nothing)
Escalation: CMake files outside djk/core, any file under djk/contract or docs/interfaces that the table VERTRAG does not know (the contract tests
and mock_core are not contract files), lockfiles and manifests of the dependencies, the gate itself (djk/tools/alles*, fast.py, betroffen.py, skips_decke.txt, quarantaene.txt, the page test lists, djk/tools/ci/**,
the CI workflow folder .<host>/workflows/**) and third_party/**. A CMake file or a C/C++ header under djk/core does not escalate: it selects the core suite (core-ruhig follows), the hand and mock_core suites,
every test that starts a program built from djk/core, and the tests of the code outside djk/core that names the header. A known contract file
selects what reads it (table VERTRAG). Exception: a change to a test list (serial.txt, serial_zeiten.txt,
serial_instanz.txt, ruhig.txt of the page or generator tests) that only adds or removes entries runs the test files those entries name, in their new
place; a changed comment line costs nothing; a line that cannot be read as an entry escalates as before. A changed core source (.cpp, .c, a test script) runs the core suite whole, plus every page test that starts
cypherdj-render (found by grep) and the hand suite; a changed .rs or Cargo.toml runs the instruments suite whole; when it is an input of libhall_ffi.a (a .rs under src/ or the Cargo.toml of a
crate that reverb_ffi reaches through its Cargo path dependencies, or the workspace manifest djk/instruments/Cargo.toml) it also selects the
core suite like a core source does (core-ruhig, hand and the cypherdj-render page tests follow), because every core test links that library;
a changed file under djk/start
runs the start-sh suite (and py-start for .py). Node and pytest suites run the test files that are changed, that name the changed source, or that
reach it through their imports (transitively, also across packages: a mock_core change selects the page tests that import it).
A changed path that no suite and no test covers escalates to the whole gate. NICHTS is only for an allow list of proven irrelevant paths
(.gitignore, licences, a deleted test file; documentation and *.md select the tests that name them, and nothing if no test does).
A product source that djk/tools/one_source_check.py scans also selects that check's real-tree test (py-tools); a change to its baselines
djk/tools/one_source/** selects only that test.
A git error, an unknown --gegen ref or a missing merge base with origin/main ends with exit 2 and no plan.
Entry points (all modes): a source that no test names or imports (djk/hand/hand_proj_clips.ts: the hand tests start hand.ts as a program and hand.ts
imports the tool tables) no longer escalates when a source that imports it is named by path in a test (`'hand.ts'`): those tests run. A source that
no importer's test names still escalates.
--schmal (the quick job of a branch only, never the full job on main): for a source under djk/ui/areas/ the page tests are the ones that name it (by
name or by path), the ones that import it directly and the ones that import a source that imports it (two steps), where the assembling modules
(areas/server/areas.ts, server.ts, server_kopf.ts) do not count as a step: every test that starts the server reaches every area through them.
Without --schmal the full import closure runs (about 150 of the 154 serial page tests for any change below areas/proj). A selection that was narrowed
this way prints `SCHMAL <n> files` and the quick job records its green marker as basis=delta, so the full job on main still runs the wide selection.
--auch-dateien FILE (with --auch): the failed test files of the red run this one builds on (lines `suite<TAB>path relative to the suite folder`, written by
sichere_ergebnis.sh); a node or pytest suite named in --auch with at least one such existing file runs those files (plus its own selection) instead of
the whole suite. Prints `AUCHDATEIEN <suite> <n>` for every suite handled that way; the others stay whole suites.
The type check (suite typen, djk/tools/types.mjs) runs when a .ts, .js or .mjs file of djk/ui or djk/hand (a test file only when it is a .ts), a .ts file of djk/cdj or
djk/sendung, djk/ui/tsconfig.json, djk/ui/typen_basis.json or djk/tools/types.mjs changed (typen_datei); the tsconfig and the base select only this suite. The full gate always runs it.
Exit 0; 2 usage or git error.
"""
import argparse
import ast
import fnmatch
import os
import re
import sys
import tomllib
from pathlib import Path

import alles_verteilen
import betroffen_suites
import count_words_check
import one_source_check
import fast as schnell
from betroffen_suites import (EIGENE_PROGRAMME, GUARD_TEST, LOOSE_LIST, MODULAR, TEST_NAME_RX, loose_tests, loose_wahl, modular_datei,  # noqa: F401
                              paneel_datei, panel_tests, waechter_noetig)

DJK = schnell.DJK
REPO = schnell.REPO
# test folder of the node packages -> suite name
NODE_SUITE = {"hand": "hand", "conductor": "conductor", "cues": "cues", "cdj": "cdj", "loops": "loops", "sendung": "sendung", "player_cli": "player_cli",
              "generator": "generator", "contract/mock_core": "mock_core", "tools": "tools-node",
              "net": "net"}
PY_SUITES = {"tools", "workshop", "contract", "carla", "bibliothek", "sound", "starter", "key_energy", "start", "generator",
             "structure_suggestion", "testbench", "ablage", "inhalt", "hand_bruecke", "loops", "quellen", "vorbereitung", "third_party"}
# The settings gate (djk/tools/einstellungen_pruefen.py) reads the registry, the building block registry, its schema and the machine path baseline, and its test compares the generated
# files with the registry; the Pins hook calls it. No test names these paths, so they select that one test file instead of escalating.
EINSTELLUNGEN_PFADE = ("djk/config/einstellungen.json", "djk/config/einstellungen.schema.json", "djk/config/maschinenpfade_bestand.txt",
                       "djk/config/umgebung.env.beispiel", "docs/veroeffentlichung/public/SETTINGS.md", "djk/tools/pins_follow_up.sh", "djk/config/bausteine.json")
EINSTELLUNGEN_TEST = "djk/tools/tests/test_einstellungen_pruefen.py"
# the pins script is tested by running it in a stub tree; a change to it selects that test next to the settings gate test
PINS_SCRIPT = "djk/tools/pins_follow_up.sh"
PINS_TEST = "djk/tools/tests/test_pins_follow_up.py"
# The one-source fence (djk/tools/one_source_check.py, phase 2 of the week of 2026-12-20): a change to a product source it scans runs its real-tree
# test, so a new count site next to an entity word is seen by the quick run and not only by the whole gate; a change to one of its baselines
# (djk/tools/one_source/**: patterns, sites, tests) runs that test instead of escalating. A changed test file does not select it: the test
# baselines only refuse new hits, and the pre-push hook and the whole gate run the check.
ONE_SOURCE_TEST = "djk/tools/tests/test_one_source_check.py"
ONE_SOURCE_BASELINES = "djk/tools/one_source/"   # also the reason files djk/tools/one_source/reasons/*.txt (the fence reads them)
# The count probe (djk/tools/count_probe.py with its tripwire registry and expectations under djk/tools/count_probe/) and the count-word check
# (djk/tools/count_words_check.py, its baseline under djk/tools/count_words/, and the documents it scans: its DOC_RX) have a test each. No test names
# the data files, so a change to one selects that test instead of escalating; a document of the count-word set selects its test, because a new
# count phrase in prose is seen by the quick run and not only by the whole gate.
COUNT_PROBE_FILE = "djk/tools/count_probe.py"
COUNT_PROBE_DIR = "djk/tools/count_probe/"
COUNT_PROBE_TEST = "djk/tools/tests/test_count_probe.py"
COUNT_WORDS_FILE = "djk/tools/count_words_check.py"
COUNT_WORDS_DIR = "djk/tools/count_words/"
COUNT_WORDS_TEST = "djk/tools/tests/test_count_words_check.py"
# Protected presets (djk/ui/presets/DECISIONS.md): their sound is rendered and compared by a test of the Rust workspace, which no
# name or import search can see. A change of the list (one file per preset) or of a listed preset file runs the suite instruments and
# the page check of the list (graphs, panels and the device register already select that suite or the whole gate).
PROTECTED_LIST = "djk/ui/presets/protected/"
PROTECTED_PAGE_TEST = "djk/ui/tests/presets_protected.test.mjs"
PRESET_FOLDERS = {"baukasten": "modular", "rb338": "rb338"}


def protected_presets(liste=None):
    """Repo-relative preset files that have an entry `<device>/<slug>.json` in the protected list."""
    liste = liste or REPO / PROTECTED_LIST
    return {f"djk/ui/presets/factory/{PRESET_FOLDERS[f.parent.name]}/{f.stem}.preset.json"
            for f in liste.glob("*/*.json") if f.parent.name in PRESET_FOLDERS}


# The settings gate also scans shipped code for environment names and unit names (rules 3 to 7: test_echter_baum_gruen runs it over the real tree), so a
# change to the start scripts or their templates selects that test next to the start-sh suite (they stay selected; only the gate test is added).
EINSTELLUNGEN_QUELLEN = ("djk/start/",)
LOCK_NAMEN = {"package.json", "package-lock.json", "requirements.txt", "Cargo.lock", "pnpm-lock.yaml", "yarn.lock", "pytest.ini", "conftest.py"}
KERN_KOPF = (".h", ".hpp", ".hh", ".inl", ".cmake")
# What the standalone programs take from the core (found by their CMake files and includes): changed path prefix -> suites. link builds core/src/osc.cpp and
# clock.cpp and includes core/include; previewer and fallback include core/include. (The generated osc_addresses.h reaches link through the VERTRAG rows.)
# link's guard kern_ohne_link also reads all of core/src, core/CMakeLists.txt and the page's .ts/.js sources, so those select link too
# (the suite takes ~15 s). Test lists and prose under djk/ui stay out (LINK_SEITE).
KERN_ABNEHMER = (("djk/core/include/", {"link", "previewer", "fallback"}), ("djk/core/src/", {"link"}), ("djk/core/CMakeLists.txt", {"link"}))
LINK_SEITE = ("djk/ui/", (".ts", ".js"))
GATE = ("djk/tools/alles", "djk/tools/quarantaene.txt", "djk/tools/skips_decke.txt", "djk/ui/tests/serial", "djk/ui/tests/ruhig", "djk/generator/tests/ruhig",
        "djk/tools/betroffen", "djk/tools/schnell", "djk/tools/ci/", "third_party/", "djk/third_party/")
# the CI workflow folder of the git host, whatever the host is called (.<host>/workflows/...)
CI_ORDNER_RX = re.compile(r"\.[a-z]+/workflows/")
# test lists that only distribute test files: list -> (folder of the named files, index of the file name in a line split on whitespace)
TEST_LISTEN = {"djk/ui/tests/serial.txt": ("djk/ui/tests", 0), "djk/ui/tests/ruhig.txt": ("djk/ui/tests", 0),
               "djk/ui/tests/serial_zeiten.txt": ("djk/ui/tests", 1), "djk/ui/tests/serial_instanz.txt": ("djk/ui/tests", 1),
               "djk/generator/tests/ruhig.txt": ("djk/generator/tests", 0)}
TEST_DATEI_RX = re.compile(r"^[A-Za-z0-9_.-]+\.test\.(mjs|js|ts)$")
RENDER_RX = re.compile(r"cypherdj-render|CYPHERDJ_RENDER|cypherdj-noten|CYPHERDJ_NOTEN")
# Every program djk/core builds that a test outside djk/core starts (add_executable of the core CMake files, callers found by grep), and the
# environment variables that point to them. A CMake or header change reaches all of them; a .cpp change keeps the narrower RENDER_RX above.
KERN_PROGRAMM_RX = re.compile(r"cypherdj-(kern|render|noten|mitschnitt|setmitschnitt|pruef-ein|stimme|zustand|nulltest|latenz|aufnehmer4|abgriff)"
                              r"|CYPHERDJ_(KERN|RENDER|NOTEN|ABGRIFF)")
# The static library libhall_ffi.a (djk/core/CMakeLists.txt builds `cargo build -p hall_ffi`) is the crate below, plus every crate it reaches through Cargo path dependencies.
HALL_FFI_ROOT = "djk/instruments/reverb_ffi"
INSTRUMENTS_DIR = "djk/instruments"
_hall_ffi_cache = {}


def hall_ffi_crates():
    """Folder names directly under djk/instruments of every crate compiled into libhall_ffi.a: HALL_FFI_ROOT plus everything it reaches, transitively,
    through dependency entries with a `path` in [dependencies] and [target.<cfg>.dependencies] of the Cargo manifests. [dev-dependencies] and
    [build-dependencies] do not count (they are not linked into the static library); entries without `path` are skipped. A missing or unparsable manifest
    raises (OSError, tomllib.TOMLDecodeError) and a path dependency outside djk/instruments raises ValueError: the gate fails loudly, it never selects
    less. Cached per REPO. -> frozenset of folder names."""
    if REPO not in _hall_ffi_cache:
        inst = REPO / INSTRUMENTS_DIR
        todo = [REPO / HALL_FFI_ROOT]
        found = set()
        while todo:
            folder = todo.pop()
            if folder.name in found:
                continue
            found.add(folder.name)
            manifest = folder / "Cargo.toml"
            data = tomllib.loads(manifest.read_text(encoding="utf-8"))
            tables = [data.get("dependencies", {})]
            tables += [t.get("dependencies", {}) for t in data.get("target", {}).values()]
            for table in tables:
                for name, entry in table.items():
                    if not isinstance(entry, dict) or "path" not in entry:
                        continue
                    target = Path(os.path.normpath(folder / entry["path"]))
                    if target.parent != Path(os.path.normpath(inst)):
                        raise ValueError(f"{manifest}: path dependency {name} = {entry['path']!r} is not a folder directly under {INSTRUMENTS_DIR}")
                    todo.append(target)
        _hall_ffi_cache[REPO] = frozenset(found)
    return _hall_ffi_cache[REPO]


def hall_ffi_input(rel):
    """True when the repo-relative path is an input of libhall_ffi.a: the workspace manifest djk/instruments/Cargo.toml, the Cargo.toml of a crate of
    hall_ffi_crates(), or a .rs file below that crate's src/ (nested folders too). Everything else under djk/instruments (plugin shells, xtask, crate
    tests/, examples/, demos/, paneele/) is not compiled into the library. Paths outside djk/instruments return False without reading a manifest."""
    prefix = INSTRUMENTS_DIR + "/"
    if not rel.startswith(prefix):
        return False
    parts = rel[len(prefix):].split("/")
    if parts == ["Cargo.toml"]:
        return True
    if len(parts) < 2 or parts[0] not in hall_ffi_crates():
        return False
    return parts[1:] == ["Cargo.toml"] or (parts[1] == "src" and len(parts) > 2 and parts[-1].endswith(".rs"))
# The type check (suite typen: djk/tools/types.mjs, tsc on djk/ui/tsconfig.json against djk/ui/typen_basis.json). It runs when a .ts/.js/.mjs file of djk/ui or djk/hand
# changes, or the tsconfig or the base (those two select only this suite). Test files that are no .ts do not count: tsc does not read a .js or .mjs (allowJs is off), so
# only a .ts test can change its result. djk/cdj and djk/sendung hold the .ts files the page imports (../cdj/source.ts, ../sendung/target.ts), which tsc reads, too.
TYPEN_STEUER = ("djk/ui/tsconfig.json", "djk/ui/typen_basis.json")
TYPEN_ORDNER = ("djk/ui/", "djk/hand/")
TYPEN_NUR_TS = ("djk/cdj/", "djk/sendung/")
TYPEN_BEFEHL = "djk/tools/types.mjs"   # the command itself: its own test runs, and so does the real check
TYPEN_ENDUNG = (".ts", ".js", ".mjs")


def typen_datei(rel):
    """True when a change of this path can change the result of the type check (suite typen)."""
    if rel in TYPEN_STEUER or rel == TYPEN_BEFEHL:
        return True
    if "/node_modules/" in rel or not rel.endswith(TYPEN_ENDUNG):
        return False
    if rel.startswith(TYPEN_NUR_TS):
        return rel.endswith(".ts")
    if not rel.startswith(TYPEN_ORDNER):
        return False
    return rel.endswith(".ts") or "/tests/" not in rel


CODE_ENDUNG = (".ts", ".mjs", ".js", ".cjs", ".py", ".sh", ".cpp", ".c", ".h", ".rs", ".json", ".toml", ".cmake", ".txt")

# Contract files and what reads them. One row per path pattern (fnmatch on the repo-relative path, first match wins):
#   (pattern, suites run whole, generated files the file feeds (treated as changed, too), words the readers name; None = the file's own name)
# How the table was found (2026-11-28): `git grep` of every file name (and of the folder name where tests read a folder by a glob) over djk/,
# counted per package, plus the header of every djk/contract/erzeuge_*.py for its outputs. A reader that names the file is found at plan time by
# vertrag_leser(), so a new reader needs no row; the whole suites here are the readers a name search cannot see (a folder read by a glob, a schema
# loaded by the generic schema loader). Reader counts then: osc.json core 12, contract tests 10, mock_core 8, ui 5, testbench 3;
# defs.schema.json conductor 3, contract tests 2, ui 1, hand 1; cases/noten core 12 (ctest), contract 37; sequences core 66, mock_core 40.
# A path under djk/contract or docs/interfaces that no row matches escalates, as before.
PC, MC = "py-contract", "mock_core"
_INSERT_OUT = ["djk/core/signalbox/src/insert_zeilen.inc", "djk/ui/project/insert_key.ts", "djk/conductor/src/insert_controls.ts",
               "djk/contract/mock_core/insert_controls.mjs", "djk/core/signalbox/include/cypherdj/signalbox/insert_zahlen.h",
               "djk/core/src/arr_ins_bindung.inc", "djk/core/include/cypherdj/ins_param.inc"]
# pult.json feeds its own targets, the generated lines of defs.schema.json and the entity ranges of osc.json (and through it osc_adressen.*)
_PULT_OUT = ["djk/contract/pult.ts", "djk/ui/public/pult.js", "djk/core/include/cypherdj/pult_table.h",
             "djk/core/include/cypherdj/pult_zahlen.h", "djk/contract/pult_table.py", "djk/start/pult.sh",
             "djk/contract/schemas/defs.schema.json", "djk/contract/osc.json", "djk/contract/osc_addresses.h", "djk/contract/osc_addresses.ts"]
_OSC_OUT = ["djk/contract/osc_addresses.h", "djk/contract/osc_addresses.ts"]
_SCHLUESSEL_OUT = ["djk/core/include/cypherdj/schluessel_regeln.inc", "djk/ui/project/key_table.ts"]
_PORTS_OUT = ["djk/contract/ports.ts", "djk/contract/ports.py", "djk/start/ports.sh"]
VERTRAG = [
    ("djk/contract/osc.json", {PC, MC, "link"}, _OSC_OUT, None),
    ("djk/contract/osc_adressen.*", {PC, MC, "link"}, [], None),
    ("djk/contract/pult.json", {PC, MC}, _PULT_OUT, None),
    ("djk/contract/pult.ts", {PC}, [], None),
    ("docs/interfaces/insert_module.json", {PC, MC}, _INSERT_OUT, None),
    ("docs/interfaces/schluessel_regeln.json", {PC}, _SCHLUESSEL_OUT, None),
    ("docs/interfaces/ports.json", {PC}, _PORTS_OUT, None),
    ("docs/interfaces/*.json", {PC}, [], None),
    ("djk/contract/schemas/*.json", {PC}, [], None),
    ("djk/contract/*.schema.json", {PC}, [], None),
    ("djk/contract/cases/noten/*", {PC}, [], ["cases/noten"]),
    ("djk/contract/cases/*", {PC, MC}, [], ["contract/cases", "arr_ki_stopp"]),
    ("djk/contract/demos/*", {PC}, [], None),
    ("djk/contract/sequences/*", {PC, MC}, [], ["sequences"]),
    ("djk/contract/baender.json", {PC, "core-dsp"}, [], None),
    ("djk/contract/mod_ref.json", {PC}, [], None),
    ("djk/contract/warp_referenz*.json", {PC}, [], None),
    ("djk/contract/zell_karte_referenz.json", {PC}, [], None),
    ("djk/contract/generate_osc.py", {PC, "link"}, _OSC_OUT, None),
    ("djk/contract/erzeuge_pult*.py", {PC}, _PULT_OUT, ["generate_pult.py"]),   # the entry point and its erzeuge_pult_<part>.py modules
    ("djk/contract/generate_insert.py", {PC, MC}, _INSERT_OUT, None),
    ("djk/contract/generate_key.py", {PC}, _SCHLUESSEL_OUT, None),
    ("djk/contract/generate_ports.py", {PC}, _PORTS_OUT, None),
    ("djk/contract/generate_bands.py", {PC, "core-dsp"}, ["djk/contract/baender.json"], None),
    ("djk/contract/generate_warp_reference.py", {PC}, ["djk/contract/warp_referenz.json"], None),
    ("djk/contract/*.py", {PC}, [], None),
    ("djk/contract/*.mjs", {PC, MC}, [], None),
    ("djk/contract/*.ts", {PC}, [], None),
]


def render_tests():
    """Page test files that start the real cypherdj-render (found by grep, stand-ins left out), with the tests that import a helper that does."""
    ui = schnell.DJK / "ui"
    # only under tests/: the production sources (paths.ts names the program too) are imported by nearly every test and would select all of them
    samen = [p for p in schnell.test_dateien(ui / "tests", "*.mjs") + schnell.test_dateien(ui / "tests", "*.ts")
             if "attrappe" not in p.name and RENDER_RX.search(p.read_text(errors="ignore"))]
    tests = {p for p in samen if schnell.ist_test(p)}
    helfer = [str(p.relative_to(REPO)) for p in samen if not schnell.ist_test(p)]
    if helfer:
        tests |= {t for t in schnell.importeure(helfer) if schnell.wurzel_von(t) == ui}
    return tests


def doku(rel):
    """Prose and documentation: *.md anywhere, and everything under docs/. Tests do read some of them (the public README and features page are
    counted by hand_presets and ui_woerter), so such a path selects the tests that name it, and nothing when no test does."""
    return rel.endswith(".md") or rel.startswith("docs/")


def doku_tests(rel):
    """Node tests of every package whose text names the file: its name together with its folder's name (`docs` + `features.md`)."""
    p = Path(rel)
    return [t for t in schnell.node_tests_aller_pakete()
            if p.name in (txt := t.read_text(errors="ignore")) and (not p.parent.name or p.parent.name in txt)]


def vertrag_datei(rel):
    """True for a file the contract owns: under djk/contract (not its tests, not mock_core, not prose) or the interface files under docs/interfaces."""
    if rel.startswith("docs/interfaces/"):
        return not rel.endswith(".md")
    return (rel.startswith("djk/contract/") and not rel.startswith(("djk/contract/mock_core/", "djk/contract/tests/", "djk/contract/node_modules/"))
            and not schnell.ist_test(Path(rel)) and not rel.endswith(".md"))


def vertrag_zeile(rel):
    """-> (suites, generated files, search words) of the first VERTRAG row that matches the path, or None (unknown contract file: escalate)."""
    for muster, suites, erzeugt, suchen in VERTRAG:
        if fnmatch.fnmatchcase(rel, muster):
            return suites, erzeugt, suchen or [Path(rel).name]
    return None


def kern_eingabe(rel):
    """A CMake file or a header of djk/core: it changes how every core program is built, not what one source says."""
    n = Path(rel).name
    return rel.startswith("djk/core/") and (n == "CMakeLists.txt" or n.endswith(".cmake") or n.endswith(KERN_KOPF))


_korpus = {}
KERN_ENDUNG = CODE_ENDUNG + (".inc", ".in", ".cmake", "CMakeLists.txt")


def code_korpus(kern=False):
    """{path relative to the repo: text} of the code files under djk/ outside djk/core (kern=False) or inside it (kern=True), read once per repo."""
    schluessel = (schnell.REPO, kern)
    if schluessel not in _korpus:
        _korpus.clear()
        pfade = [p for p in schnell.git("ls-files", "--", "djk").splitlines()
                 if p.endswith(KERN_ENDUNG if kern else CODE_ENDUNG) and p.startswith("djk/core/") == kern
                 and "node_modules" not in p and "/ergebnisse/" not in p]
        _korpus[schluessel] = {p: (schnell.REPO / p).read_text(errors="ignore") for p in pfade if (schnell.REPO / p).is_file()}
    return _korpus[schluessel]


def namen_leser(woerter, ausser=(), kern=False):
    """Code files under djk/ (outside djk/core, or inside it with kern=True) whose text names one of the words as a whole name, `ausser` left out."""
    rx = re.compile(r"(?<![A-Za-z0-9_])(?:" + "|".join(re.escape(w) for w in woerter) + r")(?![A-Za-z0-9_])")
    return sorted(p for p, t in code_korpus(kern).items() if p not in ausser and rx.search(t))


def quell_importeure(rels):
    """Repo-relative JS/TS files under djk/ (outside djk/core) that import one of rels, directly or through other files (sources, not only tests)."""
    rueck = {}
    for p in code_korpus():
        if p.endswith(schnell.JS_ENDUNG):
            for k in schnell.direkte_importe(str(schnell.REPO / p)):
                rueck.setdefault(k, set()).add(p)
    stapel = [str(schnell.REPO / r) for r in rels]
    gesehen, gefunden = set(stapel), set()
    while stapel:
        for p in rueck.get(stapel.pop(), ()):
            ap = str(schnell.REPO / p)
            if ap not in gesehen:
                gesehen.add(ap)
                stapel.append(ap)
                gefunden.add(p)
    return sorted(gefunden)


def py_tests_die_nennen(woerter):
    """-> {area folder: set of pytest files} of every test_*.py under djk/ (outside djk/core) whose text names one of the words as a whole name."""
    rx = re.compile(r"(?<![A-Za-z0-9_])(?:" + "|".join(re.escape(w) for w in sorted(woerter)) + r")(?![A-Za-z0-9_])")
    py = {}
    for p, t in code_korpus().items():
        if Path(p).name.startswith("test_") and p.endswith(".py") and rx.search(t):
            b = schnell.bereich(p)
            if b and b[0] == "py":
                py.setdefault(b[1], set()).add(schnell.REPO / p)
    return py


def kern_programm_tests():
    """-> (node, py): tests of every package (not of djk/core) that start a program built from djk/core, with the node tests that import a helper that does."""
    node, py, helfer = {}, {}, []
    for p, t in code_korpus().items():
        if not KERN_PROGRAMM_RX.search(t):
            continue
        pp = Path(p)
        if schnell.ist_test(pp) and p.endswith((".mjs", ".ts", ".js")):
            w = schnell.wurzel_von(schnell.REPO / p)
            if w:
                node.setdefault(w, set()).add(schnell.REPO / p)
        elif schnell.ist_test(pp) and p.endswith(".py"):
            b = schnell.bereich(p)
            if b and b[0] == "py":
                py.setdefault(b[1], set()).add(schnell.REPO / p)
        elif "/tests/" in p and p.endswith((".mjs", ".ts", ".js")):
            helfer.append(p)
    if helfer:
        for t in schnell.importeure(helfer):
            w = schnell.wurzel_von(t)
            if w:
                node.setdefault(w, set()).add(Path(t))
    return node, py


def harmlos(rel, geloescht):
    """True for a changed path that is proven irrelevant for every test (an explicit allow list, nothing is guessed)."""
    n = Path(rel).name
    # .ignore is read by rg, fd and agent search tools only; git, the build and CI do not read it (its own header says so)
    if n in (".gitignore", ".gitattributes", ".ignore") or n.startswith(("LICENSE", "LICENCE", "NOTICE")):
        return True
    return bool(geloescht and schnell.ist_test(Path(rel)))


def git_zeilen(ref):
    """-> fn(rel) -> list of the added and removed lines of rel against ref (the +/- lines of a zero-context diff)."""
    def zeilen(rel):
        aus = schnell.git("diff", "-U0", "--no-renames", ref, "--", rel)
        return [z[1:] for z in aus.splitlines() if z[:1] in "+-" and not z.startswith(("+++", "---"))]
    return zeilen


def listen_eintraege(rel, zeilen):
    """Test files named by the changed lines of a test list, or None when a changed line is not a plain entry (then the list escalates).
    Comment and blank lines name nothing."""
    ordner, feld = TEST_LISTEN[rel]
    namen = set()
    for z in zeilen:
        kern = z.split("#")[0].split()
        if not kern:
            if z.strip() and not z.lstrip().startswith("#"):
                return None
            continue
        if len(kern) <= feld or not TEST_DATEI_RX.match(kern[feld]):
            return None
        namen.add(f"{ordner}/{kern[feld]}")
    return namen


_namenslisten_cache = {}
NAMENSLISTEN_PRUEFER = "djk/contract/check_name_lists.py"
NAMENSLISTEN_TEILE = "djk/contract/pruefe_namenslisten*.py"   # the checker is split into parts that carry their own string literals
_PFAD_RX = re.compile(r"(?:djk|docs)/[\w./@+-]+")


def namenslisten_quellen():
    """Paths the names checker djk/contract/check_name_lists.py reads by name, taken from its string literals (q.lies("..."), the folders it
    globs, file://@@/ imports): every path inside a literal that starts with djk/ or docs/. A literal without a file ending is a folder (all below
    it counts). Derived, not kept by hand, so a new source in the checker counts at once. The literals of every part
    djk/contract/pruefe_namenslisten*.py count (the checker is split into parts). -> set of paths."""
    if REPO not in _namenslisten_cache:
        quellen = {NAMENSLISTEN_PRUEFER}
        for teil in sorted(REPO.glob(NAMENSLISTEN_TEILE)):
            quellen.add(teil.relative_to(REPO).as_posix())
            try:
                baum = ast.parse(teil.read_text(encoding="utf-8"))
            except (OSError, SyntaxError):
                continue
            for n in ast.walk(baum):
                if isinstance(n, ast.Constant) and isinstance(n.value, str):
                    quellen |= {m.rstrip("/.") for m in _PFAD_RX.findall(n.value)}
        _namenslisten_cache[REPO] = quellen
    return _namenslisten_cache[REPO]


def namenslisten_quelle(rel):
    """True when the names checker reads this path (a file it names, or anything below a folder it names)."""
    return any(rel == q or (not Path(q).suffix and rel.startswith(q + "/")) for q in namenslisten_quellen())


def eskalation(rel):
    """Reason to run the whole gate for this changed path, or None."""
    n = Path(rel).name
    t = rel.split("/")
    if n in LOCK_NAMEN and not (n == "conftest.py" and "tests" in t):
        return f"{rel}: lockfile, manifest or test configuration"
    if (n == "CMakeLists.txt" or n.endswith(".cmake")) and not rel.startswith(("djk/core/",) + EIGENE_PROGRAMME):
        return f"{rel}: CMake"
    if rel.startswith(GATE) or CI_ORDNER_RX.match(rel):
        return f"{rel}: the gate itself"
    if vertrag_datei(rel) and vertrag_zeile(rel) is None:
        return f"{rel}: contract"
    return None


def suite_von(rel):
    """Suite for a changed path that selects a whole suite, or None."""
    t = rel.split("/")
    if len(t) < 3 or t[0] != "djk":
        return None
    if t[1] == "core":
        return "core"
    if t[1] == "instruments" and (rel.endswith((".rs", ".toml")) or (rel.endswith(".json") and "demos" in t[2:-1])):
        return "instruments"
    if t[1] == "start" and not rel.endswith(".md"):
        return "start-sh"
    if f"djk/{t[1]}/" in EIGENE_PROGRAMME and (t[2] in ("src", "tests") or (len(t) == 3 and t[2] == "CMakeLists.txt")):
        return t[1]
    return None


def py_hilfe_suite(rel):
    """Suite that a changed Python helper selects whole, or None. djk/cdj holds Python files (test oracle, descriptor writer, Kaitai dump) that only the
    node tests call, as separate programs, by path: no test imports one, so they select the whole node suite instead of leaving a gap that escalates."""
    return "cdj" if rel.startswith("djk/cdj/") and rel.endswith(".py") else None


def py_area_data(rel):
    """True for a data file of an area whose suite is python (djk/<area>/x.json beside its modules): the modules and tests that name it decide what runs."""
    t = rel.split("/")
    return len(t) >= 3 and t[0] == "djk" and t[1] in PY_SUITES and t[1] != "contract" and rel.endswith((".json", ".toml", ".csv", ".txt")) and (REPO / rel).exists()


def _einstieg_rx(name):
    return re.compile(r"""[/'"`]""" + re.escape(name) + r"""['"`]""")


def einstieg_tests(rel, importeure_fn=None):
    """Node tests that run a source nobody names or imports, through a source that imports it: the tests that name an importer by path with its extension
    (`'hand.ts'`: the hand tests start hand.ts, which imports every tool table). [] when no importer is named like that (the caller escalates)."""
    imp = (importeure_fn or quell_importeure)([rel])
    namen = {Path(p).name for p in imp if "/tests/" not in p and not schnell.ist_test(Path(p))}
    rxs = [_einstieg_rx(n) for n in sorted(namen)]
    if not rxs:
        return []
    return [t for t in schnell.node_tests_aller_pakete() if (txt := t.read_text(errors="ignore")) and any(rx.search(txt) for rx in rxs)]


def starter_tests(rel, basis_fn=schnell.auswahl_voll):
    """Node tests of a test helper program nobody imports because another helper starts it by path (sendung_mock_sender.mjs, named by
    sendung_attrappen.mjs): the tests of the helpers that name it. [] for a file outside a tests folder."""
    if "/tests/" not in rel:
        return []
    leser = [p for p in namen_leser([Path(rel).name], {rel}) if "/tests/" in p]
    node = basis_fn(leser)[0] if leser else {}
    return [t for ts in node.values() for t in ts]


def auswahl_einstieg(dateien, basis_fn=schnell.auswahl_voll, importeure_fn=None):
    """Like schnell.auswahl_voll, but a gap in a node area is closed through the entry points that import the source (einstieg_tests), or for a helper
    program of the tests through the helpers that start it (starter_tests), before it escalates."""
    node, py, kern, luecken = basis_fn(dateien)
    rest = []
    for rel in luecken:
        b = schnell.bereich(rel)
        ts = (einstieg_tests(rel, importeure_fn) or starter_tests(rel, basis_fn)) if b and b[0] == "node" else []
        for t in ts:
            w = schnell.wurzel_von(t)
            if w:
                node.setdefault(w, set()).add(t)
        if not ts:
            rest.append(rel)
    return node, py, kern, rest


def ordner_leser(rels, tests_fn=None):
    """{node package folder: tests} for node tests that read a whole source folder (readdirSync) the changed files live in. Such a test names the folder
    through one of its files (`'project/storage.ts'`, path.dirname of it: the export renames folders), so neither an import nor the changed file's own name
    reaches it. 2026-12-01: a new file with long lines in djk/ui/project/ passed its quick run, and the line-length test in project_fix.test.mjs turned
    main red. A test counts when it calls readdirSync and names `'<folder>/<file>'` of a file in the same folder (the changed one or a sibling) as a string of
    its own: an import ('../project/ablage.ts') does not count, the import scan already covers it."""
    ordner = {}
    for rel in rels:
        p = REPO / rel
        b = schnell.bereich(rel)
        if not b or b[0] != "node" or "/tests/" in rel or not p.parent.is_dir():
            continue
        ordner.setdefault(p.parent, set())
    aus = {}
    if not ordner:
        return aus
    for d in ordner:
        namen = {f"{d.name}/{f.name}" for f in d.iterdir() if f.is_file()}
        ordner[d] = [re.compile(r"""['"`]""" + re.escape(n) + r"""['"`]""") for n in sorted(namen)]
    for t in (tests_fn or schnell.node_tests_aller_pakete)():
        txt = t.read_text(errors="ignore")
        if "readdirSync" not in txt:
            continue
        if any(rx.search(txt) for rxs in ordner.values() for rx in rxs):
            w = schnell.wurzel_von(t)
            if w:
                aus.setdefault(w, set()).add(t)
    return aus


SCHMAL_WURZEL = ("djk/ui/areas/", "djk/ui/project/", "djk/ui/http/")
# modules that only assemble the areas: every test that starts the server imports them, so they are no step of the narrow import chain
SCHMAL_NABEN = ("djk/ui/areas/server/areas.ts", "djk/ui/server.ts", "djk/ui/server_kopf.ts")
SCHMAL_TIEFE = 2
# a changed source with this many direct importers (project/model.ts: every command and view reads the project model) keeps the wide selection
SCHMAL_WEIT_AB = 300
_rueck = {}
schmal_notiz = []     # (rel, narrow count, wide count) of the last auswahl_schmal call


def import_rueck():
    """{file: set of files that import it directly} over the code files under djk/ (outside djk/core), tests included, read once per repo."""
    if schnell.REPO not in _rueck:
        _rueck.clear()
        r = {}
        for p in code_korpus():
            if p.endswith(schnell.JS_ENDUNG):
                for k in schnell.direkte_importe(str(schnell.REPO / p)):
                    r.setdefault(k, set()).add(str(schnell.REPO / p))
        _rueck[schnell.REPO] = r
    return _rueck[schnell.REPO]


def schmal_tests(rel, rueck=None, tiefe=SCHMAL_TIEFE, naben=SCHMAL_NABEN):
    """Page tests the narrow selection runs for a changed source below djk/ui/areas/, project/ or http/: named (word, path or file name of the source), importing it directly,
    or importing a source that imports it (`tiefe` steps, the assembling modules `naben` are no step). Set of absolute paths."""
    rueck = import_rueck() if rueck is None else rueck
    start = str(schnell.REPO / rel)
    gesehen, front = {start}, {start}
    nabenpfade = {str(schnell.REPO / n) for n in naben}
    for _ in range(tiefe):
        neu = set()
        for x in front:
            for p in rueck.get(x, ()):
                if p not in gesehen and p not in nabenpfade:
                    gesehen.add(p)
                    neu.add(p)
        front = neu
    tests = {Path(p) for p in gesehen if schnell.ist_test(Path(p)) and p != start}
    ui = schnell.DJK / "ui"
    stamm = Path(rel).name.split(".")[0]
    alle = schnell.test_dateien(ui, "*.test.mjs") + schnell.test_dateien(ui, "*.test.ts")
    tests |= set(schnell.nennt(alle, stamm)) if len(stamm) >= 4 else set()
    tests |= set(schnell.nennt_pfad(alle, stamm))
    tests |= {t for t in alle if t.name.split(".")[0] in (stamm, "test_" + stamm)}
    return tests


def auswahl_schmal(dateien, basis_fn=auswahl_einstieg):
    """auswahl_einstieg, but a non-hub source below areas/, project/ or http/ gets the narrow page test set (schmal_tests) when it is not empty."""
    schmal_notiz.clear()
    rueck = import_rueck()
    weit = {k for k, v in rueck.items() if len(v) >= SCHMAL_WEIT_AB}
    eigene = [r for r in dateien if r.startswith(SCHMAL_WURZEL) and r.endswith(schnell.JS_ENDUNG) and not schnell.ist_test(Path(r))
              and (schnell.REPO / r).is_file() and str(schnell.REPO / r) not in weit]
    node, py, kern, luecken = basis_fn([r for r in dateien if r not in eigene])
    for rel in eigene:
        eng = schmal_tests(rel)
        breit = {t for ts in basis_fn([rel])[0].values() for t in ts}
        if not eng:
            n2, p2, k2, l2 = basis_fn([rel])      # nothing close: the wide rule decides (or escalates)
            for w, ts in n2.items():
                node.setdefault(w, set()).update(ts)
            luecken += l2
            continue
        for t in eng:
            node.setdefault(schnell.wurzel_von(t) or schnell.DJK / "ui", set()).add(t)
        if len(eng) < len(breit):
            schmal_notiz.append((rel, len(eng), len(breit)))
    return node, py, kern, luecken


def suite_ordner(suite):
    """Folder of a node or pytest suite (None for the others): where the test file paths of --auch-dateien are relative to."""
    if suite in ("ui-seite", "ui-ruhig") or suite.startswith("ui-seriell-"):
        return DJK / "ui"
    for ordner, name in NODE_SUITE.items():
        if name == suite:
            return DJK / ordner
    if suite.startswith("py-"):
        return DJK / {"py-carla": "hosts/carla", "py-modular_dsp": "instruments/modular_dsp", "py-loose": "."}.get(suite, suite[3:])
    return None


def lies_auch_dateien(pfad, suites):
    """-> {suite: set of paths relative to the suite folder}: the failed test files of the red run (lines `suite<TAB>path`) for the suites named in `suites`.
    A suite with a file that does not exist (any more) or is no test file of its kind is left out completely: it runs whole."""
    roh = {}
    try:
        zeilen = Path(pfad).read_text().splitlines()
    except OSError:
        return {}
    for z in zeilen:
        teile = z.split("\t")
        if len(teile) == 2 and teile[0] in suites:
            roh.setdefault(teile[0], set()).add(teile[1])
    aus = {}
    for s, fs in roh.items():
        w = suite_ordner(s)
        if w is None:
            continue
        py = s.startswith("py-")
        ok = all(not f.startswith("/") and ".." not in f.split("/") and (w / f).is_file()
                 and (Path(f).name.startswith("test_") and f.endswith(".py") if py else TEST_DATEI_RX.match(Path(f).name) is not None) for f in fs)
        if ok:
            aus[s] = fs
    return aus


def ui_einordnung(ui_shards=None):
    """-> (quiet page files, {serial page file: shard letter}) as the lists of djk/ui/tests say today."""
    shards = ui_shards or alles_verteilen.SHARD_BUCHSTABEN
    ruhig_ui = alles_verteilen.lies_ruhig(schnell.DJK / "ui/tests/ruhig.txt")
    serial = alles_verteilen.ohne_ruhig(alles_verteilen.lies_serial(schnell.DJK / "ui/tests/serial.txt"), schnell.DJK / "ui/tests/ruhig.txt")
    verteilung = alles_verteilen.verteile(serial, alles_verteilen.lies_zeiten(schnell.DJK / "ui/tests/serial_zeiten.txt"), shards,
                                          alles_verteilen.lies_fest(schnell.DJK / "ui/tests/serial_instanz.txt"), alles_verteilen.VORLAST)
    return ruhig_ui, {f: s for s, fs in verteilung.items() for f in fs}


def ui_suite_von(f, ruhig_ui, shard_von):
    """The page suite a test file (name below ui/tests) belongs to: quiet stage, a serial shard, or the parallel page suite."""
    return "ui-ruhig" if f in ruhig_ui else f"ui-seriell-{shard_von[f]}" if f in shard_von else "ui-seite"


def ui_auch_neu_einordnen(auch):
    """The failed files of the red run come with the suite they failed in; the lists may have moved the file since (CI 245: reference_groove_route.test.mjs
    failed in the parallel page suite, then went onto serial.txt, and the rerun put it back into ui-seite beside the others: instance h taken twice). The page
    files are classified again by today's lists. -> {suite: files}."""
    ruhig_ui, shard_von = ui_einordnung()
    neu = {}
    for s, fs in auch.items():
        if s == "ui-seite" or s == "ui-ruhig" or s.startswith("ui-seriell-"):
            for r in fs:
                f = r[len("tests/"):] if r.startswith("tests/") else None
                neu.setdefault(ui_suite_von(f, ruhig_ui, shard_von), set()).add(r)
        else:
            neu.setdefault(s, set()).update(fs)
    return neu


def plane(dateien, ui_shards=None, auswahl_fn=auswahl_einstieg, zeilen_fn=None, ref=None):
    """-> (eskalation, suites, dateien, nichts). eskalation: list of reasons; suites: set; dateien: {suite: set of paths relative to the suite folder}.
    zeilen_fn(rel) gives the changed lines of a test list (see git_zeilen); without it a changed test list escalates.
    ref: the base of the change, which says which test files are new (waechter_noetig)."""
    if zeilen_fn:
        neu = []
        for rel in dateien:
            namen = listen_eintraege(rel, zeilen_fn(rel)) if rel in TEST_LISTEN else None
            if namen is None:
                neu.append(rel)
            else:
                # a removed entry whose file is gone names nothing to run
                neu.extend(n for n in sorted(namen) if (REPO / n).exists())
        dateien = sorted(set(neu))
    gruende = [g for g in (eskalation(r) for r in dateien) if g]
    if gruende:
        return gruende, set(), {}, []
    suites, nichts = set(), []
    if any(typen_datei(r) for r in dateien):
        suites.add("typen")
        dateien = [r for r in dateien if r not in TYPEN_STEUER]   # the tsconfig and the base are no source a test names: they select only the type check
    # known contract files are judged by the table VERTRAG, not by the generic path rules below
    vertrag = [r for r in dateien if vertrag_datei(r)]
    alle_pfade = set(dateien)
    dateien = [r for r in dateien if r not in vertrag]
    abgeleitet, worte, extra_node, extra_py = [], [], {}, {}
    if waechter_noetig(sorted(alle_pfade), ref):
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / GUARD_TEST)
    if alle_pfade & protected_presets() or any(r.startswith(PROTECTED_LIST) for r in alle_pfade):
        suites.add("instruments")
        extra_node.setdefault(schnell.DJK / "ui", set()).add(REPO / PROTECTED_PAGE_TEST)
        # an entry is named like its preset: a search for that name would pull in unrelated page tests
        dateien = [r for r in dateien if not r.startswith(PROTECTED_LIST)]
    for rel in vertrag:
        sz, erzeugt, suchen = vertrag_zeile(rel)
        suites |= sz
        abgeleitet += erzeugt
        worte += suchen + [Path(e).name for e in erzeugt]
        if rel.endswith(schnell.JS_ENDUNG):
            for t in schnell.importeure([rel]):
                extra_node.setdefault(schnell.wurzel_von(t), set()).add(t)
    for rel in [r for r in dateien if py_hilfe_suite(r)]:
        suites.add(py_hilfe_suite(rel))
        dateien.remove(rel)
    kern_ein = [r for r in dateien if kern_eingabe(r)]
    if kern_ein:
        suites |= {"core", "hand", MC}
        node_k, py_k = kern_programm_tests()
        for w, ts in node_k.items():
            extra_node.setdefault(w, set()).update(ts)
        for w, ts in py_k.items():
            extra_py.setdefault(w, set()).update(ts)
        # what outside the core names a changed core file (a header, a pin list, a .cpp): a python test reads core files by name, too
        worte += [Path(r).name for r in dateien if r.startswith("djk/core/")]
    if worte:
        abgeleitet += namen_leser(worte, alle_pfade)
        if namen_leser(worte, alle_pfade, kern=True):
            suites.add("core")      # a core source, test script or CMake file names it (ctest reads contract files by path)
    for rel in [r for r in dateien if r in EINSTELLUNGEN_PFADE]:
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / EINSTELLUNGEN_TEST)
        if rel == PINS_SCRIPT:
            extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / PINS_TEST)
        dateien.remove(rel)
    if any(r.startswith(EINSTELLUNGEN_QUELLEN) and not r.endswith(".md") and (REPO / r).exists() for r in dateien):
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / EINSTELLUNGEN_TEST)
    for rel in [r for r in dateien if r.startswith(ONE_SOURCE_BASELINES)]:
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / ONE_SOURCE_TEST)
        dateien.remove(rel)
    if any(one_source_check.in_scope(r) for r in alle_pfade):
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / ONE_SOURCE_TEST)
    for rel in [r for r in dateien if r.startswith(COUNT_PROBE_DIR)]:
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / COUNT_PROBE_TEST)
        dateien.remove(rel)
    if COUNT_PROBE_FILE in alle_pfade:
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / COUNT_PROBE_TEST)
    for rel in [r for r in dateien if r.startswith(COUNT_WORDS_DIR)]:
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / COUNT_WORDS_TEST)
        dateien.remove(rel)
    zaehlwort_dokumente = {r for r in alle_pfade if count_words_check.DOC_RX.fullmatch(r)}
    if COUNT_WORDS_FILE in alle_pfade or zaehlwort_dokumente:
        extra_py.setdefault(schnell.DJK / "tools", set()).add(REPO / COUNT_WORDS_TEST)
    doku_node = {}
    for rel in list(dateien):
        if doku(rel):
            ts = doku_tests(rel)
            for t in ts:
                doku_node.setdefault(schnell.wurzel_von(t), set()).add(t)
            if not ts and rel not in zaehlwort_dokumente:
                nichts.append(rel)
            dateien = [d for d in dateien if d != rel]
    # modular_dsp tests run whole (under a minute): its builders, its data, and the factory presets they write. A data file or a preset that no test
    # names still escalates as before (the whole gate runs the suite, too); check.py selects the suite and the panel tests for it directly.
    if any(modular_datei(r) for r in alle_pfade):
        suites.add("py-modular_dsp")
    if any(loose_wahl(r) for r in alle_pfade):
        suites.add("py-loose")
    if any(paneel_datei(r) for r in alle_pfade):
        extra_node.setdefault(schnell.DJK / "ui", set()).update(panel_tests())
    if LOOSE_LIST in dateien:
        dateien.remove(LOOSE_LIST)
    for rel in dateien:
        s = suite_von(rel)
        if s:
            suites.add(s)
            if hall_ffi_input(rel):
                suites.add("core")    # every core test links libhall_ffi.a through cypherdj_kernbib; core-ruhig follows in alles.sh
            if rel.startswith(("djk/core/hand/", "djk/core/signalbox/")):
                suites.add("core-hand")   # the standalone hand build (cmake -S djk/core/hand) compiles both folders on its own
            if rel.startswith("djk/core/dsp/"):
                suites.add("core-dsp")    # the DSP tests exist only in the standalone build (cmake -S djk/core/dsp): the core suite never runs them
            if rel.startswith("djk/start/") and rel.endswith(".py"):
                suites.add("py-start")
        elif schnell.bereich(rel) is None:
            if harmlos(rel, not (REPO / rel).exists()):
                nichts.append(rel)
            else:
                # only the gate's own data folder and the data files of an area with python tests (hand_bruecke/s8_leds.json); config and core inputs keep escalating
                leser = namen_leser([Path(rel).name], alle_pfade) if rel.startswith("djk/tests/") or py_area_data(rel) else []
                if leser:
                    abgeleitet += leser     # a data file no area owns: the code that names it decides which tests run
                else:
                    gruende.append(f"{rel}: no suite covers this path")
    node, py, kern, luecken = auswahl_fn(dateien)
    for rel in luecken:
        if not harmlos(rel, not (REPO / rel).exists()) and not (rel.startswith(MODULAR) and rel.endswith(".py")):
            gruende.append(f"{rel}: no test names it or imports it")
    if gruende:
        return gruende, set(), {}, []
    for w, ts in doku_node.items():
        node.setdefault(w, set()).update(ts)
    for w, ts in ordner_leser(dateien).items():
        node.setdefault(w, set()).update(ts)
    if abgeleitet:
        # files a contract or core-build change reaches (generated files, readers by name): their tests run; one that no test names is no reason to escalate
        node2, py2, kern2, _ = auswahl_fn(sorted(set(abgeleitet)))
        for w, ts in node2.items():
            node.setdefault(w, set()).update(ts)
        for w, ts in py2.items():
            py.setdefault(w, set()).update(ts)
        kern = set(kern) | set(kern2)
    if abgeleitet:
        # a python test names a page source (the starter demo test names ui/project/model.ts): the sources that import a derived file count, too
        for w, ts in py_tests_die_nennen({Path(r).name for r in abgeleitet} | {Path(r).name for r in quell_importeure(abgeleitet)}).items():
            py.setdefault(w, set()).update(ts)
    for w, ts in extra_node.items():
        node.setdefault(w, set()).update(ts)
    for w, ts in extra_py.items():
        py.setdefault(w, set()).update(ts)
    if kern or "core" in suites:
        suites.add("core")
        suites.add("hand")
        ui = schnell.DJK / "ui"
        node.setdefault(ui, set()).update(render_tests())
    if any(namenslisten_quelle(r) for r in alle_pfade):
        # the names checker reads these by name, with no import edge: its ctest (core) and its python test (py-contract) turn red with them
        suites |= {"core", PC}
    for prefix, sz in KERN_ABNEHMER:
        if any(r.startswith(prefix) for r in alle_pfade):
            suites |= sz
    if any(r.startswith(LINK_SEITE[0]) and r.endswith(LINK_SEITE[1]) and "/node_modules/" not in r for r in alle_pfade):
        suites.add("link")
    datei = {}
    ruhig_ui, shard_von = ui_einordnung(ui_shards)
    ruhig_gen = alles_verteilen.lies_ruhig(schnell.DJK / "generator/tests/ruhig.txt")
    for wurzel, ts in node.items():
        rel_w = str(wurzel.relative_to(DJK))
        for t in ts:
            r = str(t.relative_to(wurzel))
            if rel_w == "ui":
                f = r[len("tests/"):] if r.startswith("tests/") else None
                name = ui_suite_von(f, ruhig_ui, shard_von)
            elif rel_w == "generator" and r.startswith("tests/") and r[len("tests/"):] in ruhig_gen:
                name = "generator-ruhig"
            elif rel_w in NODE_SUITE:
                name = NODE_SUITE[rel_w]
            else:
                nichts.append(str(t.relative_to(REPO)))
                continue
            datei.setdefault(name, set()).add(r)
    for wurzel, ts in py.items():
        rel_w = str(wurzel.relative_to(DJK))
        name = "py-carla" if rel_w == "hosts/carla" else f"py-{rel_w}"
        if rel_w not in PY_SUITES and name != "py-carla":
            nichts.extend(str(t.relative_to(REPO)) for t in ts)
            continue
        for t in ts:
            datei.setdefault(name, set()).add(str(t.relative_to(wurzel)))
    for s in list(datei):
        if s in suites:
            del datei[s]
    return [], suites, datei, sorted(set(nichts))


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--gegen", default=None)
    ap.add_argument("--ziel", default=None)
    ap.add_argument("--schmal", action="store_true")
    ap.add_argument("--auch", default="")
    ap.add_argument("--auch-dateien", default=None)
    a = ap.parse_args(argv)
    ref = schnell.basis(a.gegen)
    dateien = schnell.geaendert(ref)
    gruende, suites, datei, nichts = plane(dateien, zeilen_fn=git_zeilen(ref), auswahl_fn=auswahl_schmal if a.schmal else auswahl_einstieg, ref=ref)
    if gruende:
        print("ESKALATION " + "; ".join(gruende[:3]) + (f" (+{len(gruende) - 3} more)" if len(gruende) > 3 else ""))
        return 0
    auch = {}
    leer = []
    if a.auch_dateien:
        roh = lies_auch_dateien(a.auch_dateien, set(a.auch.split(",")))
        auch = {s: fs for s, fs in ui_auch_neu_einordnen(roh).items() if s not in suites}
        for s, fs in auch.items():
            datei.setdefault(s, set()).update(fs)
        # a suite of the red run whose files all moved to other suites runs nothing of its own (alles.sh runs a --auch suite whole unless an AUCHDATEIEN line names it)
        leer = sorted(s for s in roh if s not in suites and s not in auch)
    for s in sorted(suites):
        print(f"SUITE {s}")
    for s in sorted(datei):
        print(f"DATEIEN {s} {len(datei[s])}")
        if a.ziel:
            Path(a.ziel).mkdir(parents=True, exist_ok=True)
            Path(a.ziel, f"{s}.txt").write_text("".join(f + "\n" for f in sorted(datei[s])))
    for s in sorted(auch):
        print(f"AUCHDATEIEN {s} {len(auch[s])}")
    for s in leer:
        print(f"AUCHDATEIEN {s} 0")
    if a.schmal and schmal_notiz:
        print(f"SCHMAL {len(schmal_notiz)} files: " + ", ".join(f"{Path(r).name} {e}/{b}" for r, e, b in schmal_notiz[:6]))
    for n in nichts:
        print(f"NICHTS {n}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
