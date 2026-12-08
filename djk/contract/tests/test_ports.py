"""Port rule: docs/interfaces/ports.json is the one source; the generated readers (TypeScript, Python, Bash) and the C core agree with it.

pytest -q djk/contract/tests/test_ports.py -p no:cacheprovider. Runtime: a few seconds (gcc once, node once, bash once).
The production ports are pinned here by literal numbers, independent of ports.json: a change of the file that moves the live studio fails this test.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parents[1]
WURZEL = HIER.parents[1]
sys.path.insert(0, str(HIER))
import generate_ports as erzeuge_ports  # noqa: E402
import ports  # noqa: E402

VERTRAG = json.loads((WURZEL / "docs" / "interfaces" / "ports.json").read_text(encoding="utf-8"))
DIENSTE = list(VERTRAG["dienste"])
BUCHSTABEN = "abcdefghi"
INSTANZEN = [""] + list(BUCHSTABEN)   # k = 0 to 9

# The live studio. These numbers are the contract with every unit file, tool and habit; they never move.
BETRIEB = {"kern": 47100, "leitstand_abo": 47110, "pruefstand": 47140, "seite_abo": 47150, "erzeuger": 47160, "link": 47175,
           "leitstand_ws": 47200, "seite": 47300, "vorhoerer": 47740}


def tabelle(port_von) -> list[str]:
    """One line per service and instance letter: 'dienst instanz port', the same text from every reader."""
    return [f"{d} {i or '-'} {port_von(d, i)}" for d in DIENSTE for i in INSTANZEN]


def sha(zeilen: list[str]) -> str:
    return hashlib.sha256("\n".join(zeilen).encode()).hexdigest()


# What the code computed before the single source: basis + 1000 * k, k = letter index + 1.
def alt(d: str, i: str) -> int:
    return BETRIEB[d] + 1000 * (BUCHSTABEN.index(i) + 1 if i else 0)


SOLL = tabelle(alt)


def test_production_ports_are_pinned():
    assert {d: VERTRAG["dienste"][d]["basis"] for d in DIENSTE} == BETRIEB
    assert VERTRAG["instanz"]["schritt"] == 1000 and VERTRAG["instanz"]["buchstaben"] == BUCHSTABEN
    assert {d: ports.port(d, 0) for d in DIENSTE} == BETRIEB
    assert ports.seite_url({}) == "http://127.0.0.1:47300"


def test_generated_files_are_current():
    ausgabe = erzeuge_ports_ausgabe()
    for rel, soll in ausgabe.items():
        assert (WURZEL / rel).read_text(encoding="utf-8") == soll, f"{rel} is not current: python3 djk/contract/generate_ports.py"


def erzeuge_ports_ausgabe():
    return erzeuge_ports.erzeuge(VERTRAG)


def test_python_reader():
    assert tabelle(lambda d, i: ports.port(d, ports.instanz_k(i))) == SOLL
    assert ports.instanz_k("j") is None and ports.instanz_k("j", ports.BUCHSTABEN_SEITENTESTS) == 10 and ports.instanz_k("ab") is None
    assert ports.instanz_k(None) is None
    assert ports.seite_url({"CYPHERDJ_INSTANZ": "c"}) == "http://127.0.0.1:50300"
    assert ports.seite_url({"CYPHERDJ_INSTANZ": "c", "CYPHERDJ_SEITE": "http://x:1"}) == "http://x:1"
    with pytest.raises(ValueError):
        ports.seite_url({"CYPHERDJ_INSTANZ": "z"})


@pytest.mark.skipif(shutil.which("node") is None, reason="node missing")
def test_typescript_reader():
    skript = (
        "import * as P from %r;"
        "const d = %s, i = %s; const z = [];"
        "for (const n of d) for (const b of i) z.push(`${n} ${b || '-'} ${P.dienstPort(n, P.instanzK(b))}`);"
        "console.log(JSON.stringify([z, P.instanzK('j'), P.instanzK('j', P.BUCHSTABEN_SEITENTESTS), P.seiteUrl({}),"
        " P.seiteUrl({CYPHERDJ_INSTANZ: 'c'})]));"
    ) % (str(HIER / "ports.ts"), json.dumps(DIENSTE), json.dumps(INSTANZEN))
    aus = subprocess.run(["node", "--input-type=module", "-e", skript], capture_output=True, text=True, check=True, timeout=60).stdout
    z, j, jm, betrieb, c = json.loads(aus)
    assert z == SOLL and j is None and jm == 10 and betrieb == "http://127.0.0.1:47300" and c == "http://127.0.0.1:50300"


@pytest.mark.skipif(shutil.which("bash") is None, reason="bash missing")
def test_bash_reader():
    zeile = "printf '%s %s %s\\n' \"$d\" \"${i:--}\" \"$(orte_port \"$d\" \"$i\")\""
    schleife = "for d in %s; do for i in '' a b c d e f g h i; do %s; done; done" % (" ".join(DIENSTE), zeile)
    ports_sh = HIER.parent / "start" / "ports.sh"
    aus = subprocess.run(["bash", "-c", f". {ports_sh}; {schleife}"], capture_output=True, text=True, check=True, timeout=60).stdout
    assert aus.splitlines() == SOLL
    for aufruf in ("orte_port seite j", "orte_port nichts a", "orte_port seite ab"):
        r = subprocess.run(["bash", "-c", f". {ports_sh}; {aufruf}"], capture_output=True, text=True, timeout=60)
        assert r.returncode == 2 and r.stdout == "", aufruf


@pytest.mark.skipif(shutil.which("gcc") is None, reason="gcc missing")
def test_c_rule_matches_ports_json(tmp_path):
    """cdj_port of instance.h (the C and C++ core and the notbahn) against ports.json for every service and instance."""
    quelle = tmp_path / "p.c"
    quelle.write_text(
        '#include "cypherdj/instance.h"\n'
        "int main(void) {\n"
        f"  static const int basen[] = {{{', '.join(str(e['basis']) for e in VERTRAG['dienste'].values())}}};\n"
        '  static const char* const inst[] = {"", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "ab"};\n'
        "  for (unsigned b = 0; b < sizeof basen / sizeof *basen; b++)\n"
        "    for (unsigned i = 0; i < sizeof inst / sizeof *inst; i++)\n"
        "      printf(\"%d %d %d\\n\", basen[b], cdj_instanz_k(inst[i]), cdj_port(basen[b], inst[i]));\n"
        "  return 0;\n}\n", encoding="utf-8")
    exe = tmp_path / "p"
    subprocess.run(["gcc", "-Wall", "-Werror", "-I", str(WURZEL / "djk/core/include"), str(quelle), "-o", str(exe)], check=True, timeout=120)
    zeilen = [tuple(map(int, z.split())) for z in subprocess.run([str(exe)], capture_output=True, text=True, check=True).stdout.splitlines()]
    soll = []
    for e in VERTRAG["dienste"].values():
        for i in range(12):
            k = i if i <= 9 else -1   # j and "ab" are not instances of the core (a to i only)
            soll.append((e["basis"], k, e["basis"] + 1000 * k))
    assert zeilen == soll
    assert VERTRAG["instanz"]["schritt"] == 1000 and VERTRAG["instanz"]["buchstaben"] == BUCHSTABEN


def lies(rel: str) -> str:
    return (WURZEL / rel).read_text(encoding="utf-8")


def test_c_and_config_defaults_match_ports_json():
    """The base ports that C, C++, TOML and the schema still spell as numbers equal the contract."""
    b = {d: e["basis"] for d, e in VERTRAG["dienste"].items()}
    assert re.search(rf"int udp_port = {b['kern']};", lies("djk/core/include/cypherdj/config.h"))
    assert re.search(rf"^udp_port = {b['kern']}\b", lies("djk/config/kern.toml"), re.M)
    assert re.search(rf"^ws_port = {b['leitstand_ws']}\b", lies("djk/config/leitstand.toml"), re.M)
    assert re.search(rf"^abo_port = {b['leitstand_abo']}\b", lies("djk/config/leitstand.toml"), re.M)
    schema = json.loads(lies("djk/contract/konfig.schema.json"))["$defs"]
    assert schema["kern.toml"]["properties"]["udp_port"]["default"] == b["kern"]
    assert schema["leitstand.toml"]["properties"]["ws_port"]["default"] == b["leitstand_ws"]
    assert schema["leitstand.toml"]["properties"]["abo_port"]["default"] == b["leitstand_abo"]
    assert re.search(rf"int kern_port = {b['kern']}, port = {b['link']},", lies("djk/link/src/main.cpp"))
    assert re.search(rf"--kern-port {b['kern']} --port {b['link']}\b", lies("djk/units/cypherdj-link.service"))
    nb = lies("djk/fallback/src/fallback.c")
    assert f"cdj_port({b['leitstand_abo']}, inst)" in nb and f"cdj_port({b['pruefstand']}, inst)" in nb
    assert f"cdj_port({b['vorhoerer']}, inst)" in lies("djk/previewer/src/previewer.c")


def test_desk_bridge_page_defaults_to_production():
    """Without CYPHERDJ_SEITE and CYPHERDJ_INSTANZ every desk bridge talks to the production page; the variables move it."""
    brueckenordner = WURZEL / "djk" / "hand_bruecke"
    # The public export renames the module (page_url.py -> page_url.py): find it by its suffix, not by a fixed name.
    modul = next(brueckenordner.glob("*_url.py"))
    skript = (
        "import importlib.util as u; s = u.spec_from_file_location('seite_modul', %r); m = u.module_from_spec(s); "
        "s.loader.exec_module(m); print(m.SEITE)" % str(modul)
    )

    def seite(**env):
        e = {k: v for k, v in os.environ.items() if not k.startswith("CYPHERDJ_")}
        e.update(env)
        return subprocess.run([sys.executable, "-I", "-c", skript], capture_output=True, text=True, check=True, env=e).stdout.strip()

    assert seite() == "http://127.0.0.1:47300"
    assert seite(CYPHERDJ_INSTANZ="c") == "http://127.0.0.1:50300"
    assert seite(CYPHERDJ_SEITE="http://127.0.0.1:50300", CYPHERDJ_INSTANZ="a") == "http://127.0.0.1:50300"
    for f in sorted(brueckenordner.glob("*.py")):
        code = [z.split("#")[0] for z in f.read_text(encoding="utf-8").splitlines()]
        assert not [z for z in code if re.search(r"\b47300\b", z)], f"{f.name} spells the page port in code"
