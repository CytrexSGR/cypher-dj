#!/usr/bin/env python3
"""Gate for the settings registry (djk/config/einstellungen.json), rules 1 to 6, and the two generators.

    einstellungen_pruefen.py [--wurzel DIR] --pruefen     one line per finding "rule N  file:line  text", exit 1 on any
    einstellungen_pruefen.py [--wurzel DIR] --schreiben   write djk/config/umgebung.env.beispiel and docs/veroeffentlichung/public/SETTINGS.md
    einstellungen_pruefen.py [--wurzel DIR] --fehlende    print the names read by shipped code that have no entry (first fill of the registry)

Rules (spec section 4, decisions D1 to D3 of the plan):
  1  a name read by shipped code has no entry (or no env pattern for a prefix): CYPHERDJ_/DJK_ names anywhere, any other name where a read
     site names it (Python os.environ/getenv, JS process.env, shell ${X:-..}, C++ getenv, Rust env::var), except djk/tools/einstellungen_systemnamen.txt
  2  an env or build entry whose name occurs nowhere in shipped code (stale)
  3  kern.toml / leitstand.toml / werkstatt.toml keys or defaults differ from djk/contract/konfig.schema.json
  4  an absolute machine path in shipped code, except the files of djk/config/maschinenpfade_bestand.txt (which may only shrink)
  5  a generated file is out of date
  7  a name is read by a component (path prefix: start, core -> kern, ui -> seite) that the entry's `leser` does not list
  6  a systemd unit name in shipped code (a cypherdj-* name on a line about units) that matches no pattern of
     djk/config/bausteine.json (or that file is invalid)
"""
import argparse
import fnmatch
import importlib.util
import json
import re
import sys
from pathlib import Path
from typing import NamedTuple

REPO = Path(__file__).resolve().parents[2]
SCHEMA = Path(__file__).resolve().parents[1] / "config" / "einstellungen.schema.json"
REGISTER = "djk/config/einstellungen.json"
BEISPIEL = "djk/config/umgebung.env.beispiel"
DOKU = "docs/veroeffentlichung/public/SETTINGS.md"
KONFIG_SCHEMA = "djk/contract/konfig.schema.json"
BESTAND = "djk/config/maschinenpfade_bestand.txt"
BAUSTEINE = "djk/config/bausteine.json"

TEST_ORDNER = ("tests", "check", "testbench", "tools/ci")
TEST_DATEIEN = ("test_*.py", "*_test.*", "*.test.ts")

# D3: what counts as shipped code for the rules
ENDUNGEN = (".ts", ".mjs", ".js", ".cjs", ".py", ".sh", ".cpp", ".cc", ".c", ".h", ".hpp", ".rs", ".service", ".conf", ".cmake")
SONDERDATEIEN = ("djk/config/ablage.json", "djk/sound/rollen.json")
ERZEUGT = (REGISTER, BEISPIEL, DOKU)

NAME_RE = re.compile(r"(?<![A-Za-z0-9_])(?:CYPHERDJ|DJK)_[A-Z0-9_]+(?![A-Za-z0-9])")
GUARD_ENDEN = ("_H", "_HPP")

# I2: environment reads of any name (not only CYPHERDJ_/DJK_). System and toolchain names live in a file next to the gate (names or globs, `#` comments).
SYSTEMNAMEN = "djk/tools/einstellungen_systemnamen.txt"
_N = r"([A-Z][A-Z0-9_]*)"
_Q = r"""['"]"""
LESE_PY = [re.compile(rf"(?:environ(?:\.get|\.setdefault|\.pop)?\s*[\[(]|getenv\s*\()\s*{_Q}{_N}{_Q}"), re.compile(rf"{_Q}{_N}{_Q}\s+in\s+(?:os\.)?environ\b")]
LESE_JS = [re.compile(rf"\benv(?:\?\.|\.)\s*{_N}\b"), re.compile(rf"\benv\??\.?\[\s*{_Q}{_N}{_Q}\s*\]")]
LESE_JS_DESTRUKT = re.compile(r"\{([^}]*)\}\s*=\s*(?:process\.)?env\b")
LESE_C = [re.compile(rf"\b(?:secure_)?getenv\s*\(\s*{_Q}{_N}{_Q}"), re.compile(rf"\benv::var(?:_os)?\s*\(\s*{_Q}{_N}{_Q}"),
          re.compile(rf"\$ENV\{{{_N}\}}")]
LESE_SH = [re.compile(rf"\$\{{{_N}(?::?[-=?+])"), re.compile(rf"\[\[?\s+-[nzv]\s+\"?\$?\{{?{_N}\b"), re.compile(rf"\benv\s+(?:-u\s+)?{_N}=")]
SH_ZUWEISUNG = r"(?:^|[\s;&|({])(?:local\s+|export\s+|readonly\s+|declare\s+(?:-\w+\s+)?|typeset\s+)*@N@=(?!\"?\$\{@N@[:\-=?+])"
SH_SCHLEIFE = r"\bfor\s+@N@\s+in\b|\bread\s+(?:-\w+\s+)*(?:\w+\s+)*@N@\b|\blocal\s+(?:\w+\s+)*@N@\b|\bgetopts\s+\S+\s+@N@\b"

GRUPPEN = ("orte", "bibliothek", "audio", "leistung", "programme", "controller", "sendung", "zugriff", "bausteine", "entwicklung")
GRUPPEN_TITEL = {"orte": "Places", "bibliothek": "Library", "audio": "Audio", "leistung": "Performance", "programme": "Programs",
                 "controller": "Controllers", "sendung": "Broadcast", "zugriff": "Access", "bausteine": "Building blocks",
                 "entwicklung": "Development"}
WIRKUNG_TEXT = {"sofort": "immediately", "neustart_seite": "page restart", "neustart_studio": "studio restart"}
HINWEIS_NAME = ("add an entry to djk/config/einstellungen.json (ADR 045; `einstellungen_pruefen.py --fehlende` lists the names without entry; "
                "a system or toolchain name goes to djk/tools/einstellungen_systemnamen.txt instead)")
HINWEIS_MUSTER = "add an env_muster entry for the prefix to djk/config/einstellungen.json (ADR 045)"
HINWEIS_TOML = "fix the entry in djk/config/einstellungen.json so that it matches djk/contract/konfig.schema.json (ADR 045)"
# I4: the reading component follows from where a name is read (path prefix -> leser of the schema). Only start, kern and seite are derived: they
# decide the restart the page announces. Tools (werkzeug) are called on demand and may read anything. Build files and the DSP tools below
# djk/core are not the studio's kernel.
LESER_PFADE = (("djk/start/", "start"), ("djk/core/", "kern"), ("djk/ui/", "seite"))
LESER_AUSNAHMEN = ("djk/core/dsp/", "djk/core/signalbox/measurement/")
KOPF = "Generated from djk/config/einstellungen.json, do not edit"


class Befund(NamedTuple):
    regel: int
    ort: str
    text: str


class RegisterFehler(ValueError):
    pass


# ---- registry

def abgeleitete_wirkung(e: dict) -> str:
    """Derived rule of spec section 3: readers start/kern -> studio restart, page only -> page restart. Editor entries and systemd
    entries take effect at once; entries only read by tools (CLI, tests) are picked up by the next call."""
    if e["speicher"]["art"] in ("editor", "systemd_enable"):
        return "sofort"
    leser = set(e["leser"])
    if leser & {"start", "kern"}:
        return "neustart_studio"
    if "seite" in leser:
        return "neustart_seite"
    return "sofort"


def lade_register(pfad: Path, schema: Path = SCHEMA) -> list:
    import jsonschema
    register = json.loads(Path(pfad).read_text(encoding="utf-8"))
    validator = jsonschema.Draft202012Validator(json.loads(Path(schema).read_text(encoding="utf-8")))
    probleme = [f"schema {'/'.join(str(x) for x in f.absolute_path) or '.'}: {f.message}" for f in validator.iter_errors(register)]
    if probleme:
        raise RegisterFehler("; ".join(probleme[:10]))
    ids, namen, orte = set(), {}, {}
    for e in register:
        i = e["id"]
        if i in ids:
            probleme.append(f"duplicate id {i}")
        ids.add(i)
        s = e["speicher"]
        n = s.get("name") if s["art"] in ("env", "bau") else None
        if n:
            if n in namen:
                probleme.append(f"duplicate name {n} ({namen[n]} and {i})")
            namen[n] = i
        if s["art"] == "toml":
            k = (s["datei"], s["schluessel"])
            if k in orte:
                probleme.append(f"duplicate toml key {k[0]}:{k[1]} ({orte[k]} and {i})")
            orte[k] = i
        if e["typ"] == "auswahl" and not e.get("grenzen", {}).get("werte"):
            probleme.append(f"{i}: type auswahl needs grenzen.werte")
        if e["wirkung"] != abgeleitete_wirkung(e) and not e.get("wirkung_grund"):
            probleme.append(f"{i}: wirkung {e['wirkung']} differs from the derived {abgeleitete_wirkung(e)} and has no wirkung_grund")
    if probleme:
        raise RegisterFehler("; ".join(probleme))
    return register


# ---- shipped code

def ist_test(pfad: str) -> bool:
    p = "/" + pfad
    if any(f"/{o}/" in p for o in TEST_ORDNER):
        return True
    name = pfad.rsplit("/", 1)[-1]
    return any(fnmatch.fnmatch(name, m) for m in TEST_DATEIEN)


def _shebang(datei: Path) -> bool:
    try:
        with open(datei, "rb") as f:
            return f.read(2) == b"#!"
    except OSError:
        return False


def geliefert(wurzel: Path, dateien: list) -> list:
    """D3 filter: the files of the list that count as shipped code."""
    aus = []
    for rel in dateien:
        name = rel.rsplit("/", 1)[-1]
        if rel in ERZEUGT:
            continue
        if rel in SONDERDATEIEN or name == "CMakeLists.txt" or rel.endswith(ENDUNGEN) or ("." not in name and _shebang(Path(wurzel) / rel)):
            aus.append(rel)
    return aus


def _lies(wurzel: Path, rel: str):
    try:
        return (Path(wurzel) / rel).read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None


def _vorkommen(text: str) -> list:
    """[(line number, token)] without include guards (D2: #ifndef X directly followed by #define X, X ends in _H or _HPP)."""
    zeilen = text.splitlines()
    guards = set()
    for i, z in enumerate(zeilen[:-1]):
        m = re.match(r"\s*#\s*ifndef\s+(\S+)\s*$", z)
        if m and m.group(1).endswith(GUARD_ENDEN) and re.match(rf"\s*#\s*define\s+{re.escape(m.group(1))}\b", zeilen[i + 1]):
            guards.add(m.group(1))
    return [(nr, t) for nr, z in enumerate(zeilen, 1) for t in NAME_RE.findall(z) if t not in guards]


def _sprache(rel: str, text: str) -> str:
    if rel.endswith(".py"):
        return "py"
    if rel.endswith((".ts", ".mjs", ".js", ".cjs")):
        return "js"
    if rel.endswith((".cpp", ".cc", ".c", ".h", ".hpp", ".rs", ".cmake")) or rel.rsplit("/", 1)[-1] == "CMakeLists.txt":
        return "c"
    if rel.endswith(".sh"):
        return "sh"
    kopf = text.split("\n", 1)[0]
    if kopf.startswith("#!"):
        return "py" if "python" in kopf else "js" if "node" in kopf else "sh"
    return ""


def lade_systemnamen(wurzel: Path) -> list:
    text = _lies(wurzel, SYSTEMNAMEN) or ""
    return [z.split("#", 1)[0].strip() for z in text.splitlines() if z.split("#", 1)[0].strip()]


def env_lesungen(rel: str, text: str) -> list:
    """[(line number, name)] of every environment variable the file reads, per language (any name; the caller removes system names)."""
    sprache = _sprache(rel, text)
    zeilen = text.splitlines()
    aus = []
    muster = {"py": LESE_PY, "js": LESE_JS, "c": LESE_C, "sh": LESE_SH}.get(sprache, [])
    for nr, z in enumerate(zeilen, 1):
        if sprache in ("py", "sh") and z.lstrip().startswith("#"):
            continue
        if sprache in ("js", "c") and z.lstrip().startswith(("//", "*", "/*")):
            continue
        for rx in muster:
            aus += [(nr, m) for m in rx.findall(z)]
        if sprache == "js":
            for blk in LESE_JS_DESTRUKT.findall(z):
                aus += [(nr, n.split(":")[0].split("=")[0].strip()) for n in blk.split(",") if re.fullmatch(r"[A-Z][A-Z0-9_]*", n.split(":")[0].split("=")[0].strip())]
    if sprache == "sh":
        lokal = {n for _, n in aus if re.search(SH_ZUWEISUNG.replace("@N@", n), text, re.M) or re.search(SH_SCHLEIFE.replace("@N@", n), text)}
        aus = [(nr, n) for nr, n in aus if n not in lokal]
    return aus


def _system(name: str, system: list) -> bool:
    return any(fnmatch.fnmatchcase(name, m) for m in system)


def ohne_kommentare(rel: str, text: str) -> str:
    """The text with comment lines, docstrings and block comments blanked (same line numbers): a name in prose is no read."""
    sprache = _sprache(rel, text)
    leer = lambda m: re.sub(r"[^\n]", "", m.group(0))
    if sprache == "py":
        text = re.sub(r'("""|\'\'\').*?\1', leer, text, flags=re.S)
    if sprache in ("js", "c"):
        text = re.sub(r"/\*.*?\*/", leer, text, flags=re.S)
    marker = ("//", "*") if sprache in ("js", "c") else ("#",)
    return "\n".join("" if z.lstrip().startswith(marker) else z for z in text.split("\n"))


def abgeleiteter_leser(rel: str):
    if rel.endswith((".cmake",)) or rel.rsplit("/", 1)[-1] == "CMakeLists.txt" or rel.startswith(LESER_AUSNAHMEN):
        return None
    for prefix, leser in LESER_PFADE:
        if rel.startswith(prefix):
            return leser
    return None


def _namen_und_muster(register: list):
    namen, muster = set(), []
    for e in register:
        s = e["speicher"]
        if s["art"] in ("env", "bau"):
            namen.add(s["name"])
        elif s["art"] == "env_muster":
            muster.append(s["muster"])
    return namen, muster


def _gedeckt(token: str, namen: set, muster: list) -> bool:
    if token.endswith("_"):   # a prefix: needs a pattern that starts with it
        return any(m.startswith(token) or fnmatch.fnmatchcase(token, m) for m in muster)
    return token in namen or any(fnmatch.fnmatchcase(token, m) for m in muster)


def _lesungen_datei(rel: str, text: str, system: list) -> list:
    """[(line, token)] of one shipped file: CYPHERDJ_/DJK_ tokens anywhere, other names where an environment read site names them."""
    gefunden = {(nr, t) for nr, t in _vorkommen(text)}
    gefunden |= {(nr, n) for nr, n in env_lesungen(rel, text) if not _system(n, system)}
    return sorted(gefunden)


def fehlende_namen(wurzel: Path, dateien: list, register: list) -> list:
    namen, muster = _namen_und_muster(register)
    system = lade_systemnamen(wurzel)
    gefunden = set()
    for rel in geliefert(wurzel, dateien):
        if ist_test(rel):
            continue
        for _, t in _lesungen_datei(rel, _lies(wurzel, rel) or "", system):
            if not _gedeckt(t, namen, muster):
                gefunden.add(t)
    return sorted(gefunden)


def _export_sieb():
    spec = importlib.util.spec_from_file_location("veroeffentlichung_export", REPO / "docs/veroeffentlichung/export.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return dict(mod.SIEB_RE)["pfad"]


def _gleich(a, b) -> bool:
    if a in (None, "") and b in (None, ""):   # the schema writes "no value" as an empty string, the registry as null
        return True
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    return a == b


def _regel3(wurzel: Path, register: list) -> list:
    text = _lies(wurzel, KONFIG_SCHEMA)
    if text is None:
        return [Befund(3, KONFIG_SCHEMA, "schema file missing")]
    defs = json.loads(text)["$defs"]
    aus = []
    for datei in ("kern.toml", "leitstand.toml", "werkstatt.toml"):
        props = {k: v for k, v in defs.get(datei, {}).get("properties", {}).items() if k != "version"}
        reg = {e["speicher"]["schluessel"]: e for e in register if e["speicher"]["art"] == "toml" and e["speicher"]["datei"] == datei}
        for k, v in props.items():
            if k not in reg:
                aus.append(Befund(3, KONFIG_SCHEMA, f"{datei} key {k} has no registry entry: add an entry with storage toml/{datei} and the schema default to djk/config/einstellungen.json (ADR 045)"))
            elif not _gleich(reg[k]["vorgabe"], v.get("default")):
                aus.append(Befund(3, KONFIG_SCHEMA, f"{datei} key {k}: registry default {reg[k]['vorgabe']!r} differs from schema default "
                                                    f"{v.get('default')!r}: {HINWEIS_TOML}"))
        for k, e in reg.items():
            if k not in props:
                aus.append(Befund(3, REGISTER, f"{datei} key {k} ({e['id']}) is not in the schema: remove the entry or add the key to djk/contract/konfig.schema.json"))
    return aus


# ---- building blocks and rule 6 (spec sections 4 and 8)

BAUSTEIN_ARTEN = ("schaltbar", "fest", "bei_bedarf")
BAUSTEIN_FELDER = {"id", "titel", "hilfe", "units", "art", "braucht", "fehlt_grund", "autostart", "hinweis"}
# Shipped code in general is scanned (every file of the shipped set, tests excluded); a line counts when it talks about a unit. The unit files and
# templates are about units on every line, and their file and folder names are unit names.
EINHEIT_DATEIORDNER = ("djk/units/", "djk/start/templates/")
_INTERP = r"(?:\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\{[^}]*\}|<[a-z]+>)"
EINHEIT_RE = re.compile(r"(?<![A-Za-z0-9_/.\-])cypherdj-(?:[A-Za-z0-9_*\-]|" + _INTERP + r")*")
EINHEIT_KONTEXT = re.compile(r"\.service|\.slice|--unit|\bunit\s*=|[Ee]inheit|systemctl|journalctl|systemd-run|\bU\w*=|\bUNITS\b|\bstarte\b|aktiv")
KOMMENTAR = ("#", "//", "*", "/*")


def lade_bausteine(wurzel: Path, register: list) -> list:
    """The building block registry; raises RegisterFehler with every problem found."""
    try:
        roh = json.loads((Path(wurzel) / BAUSTEINE).read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise RegisterFehler("file missing")
    except ValueError as e:
        raise RegisterFehler(f"not valid JSON: {e}")
    if not isinstance(roh, list):
        raise RegisterFehler("top level must be a list of blocks")
    ids = [b.get("id") for b in roh if isinstance(b, dict)]
    einstellungen = {e["id"] for e in register}
    probleme = []
    for i, b in enumerate(roh):
        if not isinstance(b, dict):
            probleme.append(f"entry {i} is not an object")
            continue
        n = b.get("id", f"#{i}")
        for k in ("id", "titel", "hilfe", "units", "art", "braucht"):
            if k not in b:
                probleme.append(f"{n}: field {k} missing")
        for k in sorted(set(b) - BAUSTEIN_FELDER):
            probleme.append(f"{n}: unknown field {k}")
        for k in ("id", "titel", "hilfe"):
            if k in b and not (isinstance(b[k], str) and b[k].strip()):
                probleme.append(f"{n}: {k} must be a non-empty string")
        if ids.count(b.get("id")) > 1 and ids.index(b.get("id")) == i:
            probleme.append(f"{n}: duplicate id")
        if b.get("art") not in BAUSTEIN_ARTEN:
            probleme.append(f"{n}: art must be one of {', '.join(BAUSTEIN_ARTEN)}")
        u = b.get("units")
        if not (isinstance(u, list) and u and all(isinstance(x, str) and x.startswith("cypherdj-") for x in u)):
            probleme.append(f"{n}: units must be a non-empty list of cypherdj-* patterns")
        for x in b.get("braucht", []) if isinstance(b.get("braucht", []), list) else []:
            if x not in ids:
                probleme.append(f"{n}: braucht names an unknown block {x}")
        if "autostart" in b:
            if b.get("art") != "schaltbar":
                probleme.append(f"{n}: autostart only for art schaltbar")
            if b["autostart"] not in einstellungen:
                probleme.append(f"{n}: autostart names an unknown setting {b['autostart']}")
    if probleme:
        raise RegisterFehler("; ".join(probleme))
    return roh


def _einheit_namen(rel: str, text: str) -> list:
    """(line, name) of every unit name in one shipped file. A name built from shell, template or format variables keeps a `*` for each
    variable part (even when the variable follows `cypherdj-` directly). A glob written out (`cypherdj-*-<i>.service` in a systemctl call)
    names no unit and is skipped."""
    aus = []
    alles = rel.startswith(EINHEIT_DATEIORDNER)
    for teil in (rel.split("/") if alles else []):                          # the file or folder name of a unit file is a unit name
        m = EINHEIT_RE.match(teil)
        if m and not m.group(0).startswith("cypherdj-*"):
            aus.append((0, m.group(0)))
    for nr, z in enumerate(text.splitlines(), 1):
        if z.lstrip().startswith(KOMMENTAR) or not (alles or EINHEIT_KONTEXT.search(z)):
            continue
        for m in EINHEIT_RE.finditer(z):
            if not m.group(0).startswith("cypherdj-*"):
                aus.append((nr, re.sub(_INTERP, "*", m.group(0))))
    # a name built from variables alone (`cypherdj-$n$SFX`, djk-stop's loop over every studio unit) says nothing about which block owns it: it needs no
    # pattern (the names that loop covers are matched by the patterns of their own blocks), and no block carries a catch-all for it
    return [(nr, n) for nr, n in aus if n != "cypherdj-" and not re.fullmatch(r"cypherdj-\*+", n)]


def _regel6(wurzel: Path, code: list, inhalt: dict, register: list) -> list:
    try:
        bausteine = lade_bausteine(wurzel, register)
    except RegisterFehler as e:
        return [Befund(6, BAUSTEINE, str(e))]
    muster = [m for b in bausteine for m in b["units"]]
    befunde = []
    for rel in code:
        for nr, name in _einheit_namen(rel, inhalt[rel] or ""):
            if not any(fnmatch.fnmatchcase(name, m) for m in muster):
                gezeigt = name.replace("*", "[*]")
                befunde.append(Befund(6, f"{rel}:{nr}" if nr else rel, f"unit name {gezeigt} matches no pattern of {BAUSTEINE}: add a pattern "
                                      f"to djk/config/bausteine.json under the block that owns it (every variable part of the name becomes [*])"))
    return befunde


def pruefe(wurzel, dateien: list, register: list, bestand_liste: list) -> list:
    wurzel = Path(wurzel)
    code = [r for r in geliefert(wurzel, dateien) if not ist_test(r)]
    inhalt = {r: _lies(wurzel, r) for r in code}
    namen, muster = _namen_und_muster(register)
    system = lade_systemnamen(wurzel)
    eintrag_von = {e["speicher"]["name"]: e for e in register if e["speicher"]["art"] == "env"}
    befunde, gesehen, gelesen = [], set(), {}
    for rel in code:                                                    # rule 1, the occurrences for rule 2, the reading places for rule 7
        for nr, t in _lesungen_datei(rel, inhalt[rel] or "", system):
            gesehen.add(t)
            if not _gedeckt(t, namen, muster):
                what = f"prefix without env_muster entry: {HINWEIS_MUSTER}" if t.endswith("_") else f"no registry entry: {HINWEIS_NAME}"
                befunde.append(Befund(1, f"{rel}:{nr}", f"{t}: {what}"))
    for rel in code:
        if not abgeleiteter_leser(rel):
            continue
        for nr, t in _lesungen_datei(rel, ohne_kommentare(rel, inhalt[rel] or ""), system):
            if t in eintrag_von:
                gelesen.setdefault((t, abgeleiteter_leser(rel)), f"{rel}:{nr}")
    for e in register:                                                  # rule 2
        s = e["speicher"]
        if s["art"] in ("env", "bau") and not e.get("neu") and s["name"] not in gesehen:
            rx = re.compile(rf"(?<![A-Za-z0-9_]){re.escape(s['name'])}(?![A-Za-z0-9_])")   # a name that no read site names (not CYPHERDJ_/DJK_): any mention counts
            if not any(rx.search(inhalt[r] or "") for r in code):
                befunde.append(Befund(2, REGISTER, f"{s['name']} ({e['id']}) occurs in no shipped file (stale)"))
    for (name, leser), ort in sorted(gelesen.items()):                  # rule 7
        e = eintrag_von[name]
        if leser not in e["leser"] and not e.get("neu"):
            befunde.append(Befund(7, ort, f"{name} is read here by the {leser} side but entry {e['id']} lists leser {e['leser']}: add {leser} to leser "
                                          f"(and set wirkung to the derived value) in djk/config/einstellungen.json"))
    befunde += _regel3(wurzel, register)                                # rule 3
    pfad = _export_sieb()                                               # rule 4
    mit_pfad = {}
    for rel in code:
        for nr, z in enumerate((inhalt[rel] or "").splitlines(), 1):
            if pfad.search(z):
                mit_pfad.setdefault(rel, nr)
    bestand = set(bestand_liste)
    for rel, nr in sorted(mit_pfad.items()):
        if rel not in bestand:
            befunde.append(Befund(4, f"{rel}:{nr}", "absolute machine path"))
    for rel in sorted(bestand - set(mit_pfad)):
        befunde.append(Befund(4, rel, "listed in maschinenpfade_bestand.txt but has no machine path any more: remove it from the list"))
    befunde += _regel6(wurzel, code, inhalt, register)                  # rule 6
    for rel, soll in ((BEISPIEL, erzeuge_beispiel(register)), (DOKU, erzeuge_doku(register))):   # rule 5
        ist = _lies(wurzel, rel)
        if ist != soll:
            befunde.append(Befund(5, rel, "generated file " + ("missing" if ist is None else "out of date") + ": run einstellungen_pruefen.py --schreiben"))
    return befunde


# ---- generators

def _zeile(text: str) -> str:
    return " ".join(str(text).split())


PLATZHALTER = {"{HOME}": "$HOME", "{KONFIG}": "$HOME/.config/cypherdj", "{HEIM}": "${CYPHERDJ_HEIM:-$HOME/cypherdj}"}


def _env_wert(v) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "1" if v else "0"
    teile = re.split(r"(\{HOME\}|\{KONFIG\}|\{HEIM\})", str(v))
    aus = []
    for t in teile:
        if t in PLATZHALTER:
            aus.append(PLATZHALTER[t])    # shell expression, deliberately not escaped: the line works when uncommented in bash
            continue
        for c in ('\\', '"', '$', '`'):
            t = t.replace(c, "\\" + c)
        aus.append(t)
    return "".join(aus)


def _nach_gruppen(register: list, nur):
    return [(g, [e for e in register if e["gruppe"] == g and nur(e)]) for g in GRUPPEN]


def erzeuge_beispiel(register: list) -> str:
    aus = ["# cypher-dj: settings you can put in umgebung.env. Generated from djk/config/einstellungen.json, do not edit.",
           "# Copy to ~/.config/cypherdj/umgebung.env and uncomment the lines you need.",
           "# djk-start and the web interface unit load this file (shell: set -a; . FILE; set +a / systemd: EnvironmentFile=-).",
           "# Every line is commented out on purpose. Without a line the built-in default applies.",
           "# Put values with spaces in \"...\". $HOME works in the shell, but systemd does not expand it: the settings page writes resolved absolute paths."]
    for g, eintraege in _nach_gruppen(register, lambda e: e["speicher"]["art"] == "env" and e["sicht"] != "intern"):
        if not eintraege:
            continue
        aus += ["", f"# ---- {GRUPPEN_TITEL[g]}"]
        for e in eintraege:
            if e["vorgabe"] is None:
                aus += ["", f"# {_zeile(e['titel'])}: {_zeile(e['hilfe'])} (no default)", f"#{e['speicher']['name']}="]
            else:
                aus += ["", f"# {_zeile(e['titel'])}: {_zeile(e['hilfe'])}", f"#{e['speicher']['name']}=\"{_env_wert(e['vorgabe'])}\""]
    return "\n".join(aus) + "\n"


def _zelle(text) -> str:
    return _zeile(text).replace("|", "\\|")


def _gespeichert(s: dict) -> str:
    art = s["art"]
    if art == "env":
        return f"`{s['name']}`"
    if art == "env_muster":
        return f"`{s['muster']}`"
    if art == "toml":
        return f"{s['datei']}: {s['schluessel']}"
    if art == "editor":
        return f"editor {s['route']}"
    if art == "abgeleitet":
        return f"derived from {s['von']}"
    if art == "systemd_enable":
        return f"unit {s['unit']}"
    return f"build option `{s['name']}`"


def erzeuge_doku(register: list) -> str:
    aus = ["# Settings", "", KOPF + ".", ""]
    for g, eintraege in _nach_gruppen(register, lambda e: e["sicht"] != "intern"):
        if not eintraege:
            continue
        aus += [f"## {GRUPPEN_TITEL[g]}", "", "| id | title | help | type | default | stored in | takes effect |", "|---|---|---|---|---|---|---|"]
        for e in eintraege:
            vorgabe = "unset" if e["vorgabe"] is None else "`" + _zelle(e["vorgabe"]) + "`"
            aus.append(f"| {e['id']} | {_zelle(e['titel'])} | {_zelle(e['hilfe'])} | {e['typ']} | {vorgabe} | {_zelle(_gespeichert(e['speicher']))} "
                       f"| {WIRKUNG_TEXT[e['wirkung']]} |")
        aus.append("")
    n = sum(1 for e in register if e["sicht"] == "intern")
    aus += ["## Internal settings", "",
            f"{n} internal setting{'' if n == 1 else 's'} (test, build and diagnosis switches) are not listed here; "
            "see djk/config/einstellungen.json.", ""]
    return "\n".join(aus)


# ---- CLI

def _dateiliste(wurzel: Path) -> list:
    spec = importlib.util.spec_from_file_location("veroeffentlichung_export_w", wurzel / "docs/veroeffentlichung/export.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.auswahl()


def haupt(argv=None, dateien=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--wurzel", type=Path, default=REPO)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--pruefen", action="store_true")
    g.add_argument("--schreiben", action="store_true")
    g.add_argument("--fehlende", action="store_true")
    a = ap.parse_args(argv)
    wurzel = a.wurzel.resolve()
    try:
        register = lade_register(wurzel / REGISTER)
    except FileNotFoundError:
        print(f"rule 0  {REGISTER}  registry file missing")
        return 1
    except RegisterFehler as e:
        print(f"rule 0  {REGISTER}  {e}")
        return 1
    if a.schreiben:
        for rel, text in ((BEISPIEL, erzeuge_beispiel(register)), (DOKU, erzeuge_doku(register))):
            (wurzel / rel).parent.mkdir(parents=True, exist_ok=True)
            (wurzel / rel).write_text(text, encoding="utf-8")
        return 0
    liste = dateien if dateien is not None else _dateiliste(wurzel)
    if a.fehlende:
        for n in fehlende_namen(wurzel, liste, register):
            print(n)
        return 0
    bestand_text = _lies(wurzel, BESTAND) or ""
    bestand = [z.split("#", 1)[0].strip() for z in bestand_text.splitlines() if z.split("#", 1)[0].strip()]
    befunde = pruefe(wurzel, liste, register, bestand)
    for b in befunde:
        print(f"rule {b.regel}  {b.ort}  {b.text}")
    return 1 if befunde else 0


if __name__ == "__main__":
    sys.exit(haupt())
