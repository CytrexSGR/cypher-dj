"""Gate engine for the settings registry (rules 1-6) and the two generators, on small fixture trees built in tmp_path.

Machine paths are assembled from parts so that this file itself passes the export sieve."""
import copy
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import einstellungen_pruefen as ep  # noqa: E402

MASCHINENPFAD = "/mnt/" + "disk2/x"

SCHEMA_KONFIG = {
    "$defs": {
        "kern.toml": {"properties": {"version": {"const": 1}, "start_bpm": {"type": "number", "default": 128.0},
                                     "udp_port": {"type": "integer", "default": 47100}}},
        "leitstand.toml": {"properties": {"version": {"const": 1}, "ws_port": {"type": "integer", "default": 47200}}},
    }
}


def baustein(id_, units, art="schaltbar", **kw):
    b = {"id": id_, "titel": "Block " + id_, "hilfe": "Help for " + id_ + ".", "units": units, "art": art, "braucht": []}
    b.update(kw)
    return b


# the quiet default of fixture trees: the units any fixture file may name are covered, so only the rule 6 tests are about rule 6
BAUSTEINE_BASIS = [baustein("kern", ["cypherdj-kern*"], "fest"), baustein("erzeuger", ["cypherdj-erzeuger[*23]*", "cypherdj-erzeuger"])]


def eintrag(id_, name=None, **kw):
    e = {
        "id": id_, "gruppe": "orte", "titel": "Title " + id_, "hilfe": "Help for " + id_ + ".", "typ": "text", "vorgabe": None,
        "speicher": {"art": "env", "name": name or "CYPHERDJ_" + id_.split(".")[-1].upper()},
        "leser": ["start"], "wirkung": "neustart_studio", "sicht": "nutzer",
    }
    e.update(kw)
    return e


def toml_eintraege():
    return [
        eintrag("leistung.start_bpm", speicher={"art": "toml", "datei": "kern.toml", "schluessel": "start_bpm"}, vorgabe=128.0, typ="zahl",
                leser=["kern"]),
        eintrag("leistung.udp_port", speicher={"art": "toml", "datei": "kern.toml", "schluessel": "udp_port"}, vorgabe=47100, typ="ganzzahl",
                leser=["kern"]),
        eintrag("leistung.ws_port", speicher={"art": "toml", "datei": "leitstand.toml", "schluessel": "ws_port"}, vorgabe=47200,
                typ="ganzzahl", leser=["kern"]),
    ]


def baum(wurzel: Path, dateien: dict, schema=SCHEMA_KONFIG):
    """Write the tree; returns the relative file list (what export.auswahl() would give)."""
    alle = dict(dateien)
    alle["djk/contract/konfig.schema.json"] = json.dumps(schema)
    alle.setdefault("djk/config/bausteine.json", json.dumps(BAUSTEINE_BASIS))
    for rel, inhalt in alle.items():
        p = wurzel / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(inhalt, encoding="utf-8")
    return sorted(alle)


def mit_erzeugten(wurzel: Path, register, dateien: dict):
    """Tree whose generated files are current, so rule 5 is quiet."""
    d = dict(dateien)
    d["djk/config/umgebung.env.beispiel"] = ep.erzeuge_beispiel(register)
    d["docs/veroeffentlichung/public/SETTINGS.md"] = ep.erzeuge_doku(register)
    return baum(wurzel, d)


def regeln(befunde):
    return sorted({b[0] for b in befunde})


def lauf(wurzel, dateien, register, bestand=()):
    return ep.pruefe(wurzel, dateien, register, list(bestand))


R_BASIS = toml_eintraege() + [eintrag("orte.heim", "CYPHERDJ_HEIM")]


def basis(tmp_path, extra=None, register=None):
    reg = R_BASIS if register is None else register
    d = {"djk/start/djk-start": "#!/bin/bash\necho \"$CYPHERDJ_HEIM\"\n"}
    d.update(extra or {})
    return reg, mit_erzeugten(tmp_path, reg, d)


def test_grundbaum_ist_gruen(tmp_path):
    reg, dateien = basis(tmp_path)
    assert lauf(tmp_path, dateien, reg) == []


# ---- rule 1
def test_regel1_name_ohne_eintrag(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/x.py": "import os\n\nos.environ.get('CYPHERDJ_NEU')\n"})
    b = lauf(tmp_path, dateien, reg)
    assert (1, "djk/x.py:3") in [(x[0], x[1]) for x in b]
    assert regeln(b) == [1]


def test_regel1_muster_deckt(tmp_path):
    reg = R_BASIS + [eintrag("zugriff.hand_frist", speicher={"art": "env_muster", "muster": "DJK_HAND_FRIST_*_MS"})]
    _, dateien = basis(tmp_path, {"djk/x.ts": "const a = process.env.DJK_HAND_FRIST_LADEN_MS;\n"}, reg)
    assert lauf(tmp_path, dateien, reg) == []


def test_regel1_praefix_ohne_muster(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/x.ts": "const p = 'CYPHERDJ_KLANG_' + n;\n"})
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [1] and b[0][1] == "djk/x.ts:1"


def test_regel1_praefix_mit_muster_ok(tmp_path):
    reg = R_BASIS + [eintrag("zugriff.klang", speicher={"art": "env_muster", "muster": "CYPHERDJ_KLANG_*"})]
    _, dateien = basis(tmp_path, {"djk/x.ts": "const p = 'CYPHERDJ_KLANG_' + n;\n"}, reg)
    assert lauf(tmp_path, dateien, reg) == []


def test_regel1_include_guard_frei(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/core/a.h": "#ifndef CYPHERDJ_A_H\n#define CYPHERDJ_A_H\nint x;\n#endif\n"})
    assert lauf(tmp_path, dateien, reg) == []


def test_regel1_define_ohne_ifndef_ist_kein_guard(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/core/a.h": "#define CYPHERDJ_A_H 1\n"})
    assert regeln(lauf(tmp_path, dateien, reg)) == [1]


def test_regel1_testdatei_frei(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/ui/tests/a.py": "X = 'CYPHERDJ_T1'\n", "djk/ui/b.test.ts": "const a = 'CYPHERDJ_T2';\n",
                                    "djk/c/test_c.py": "X = 'CYPHERDJ_T3'\n", "djk/c/d_test.mjs": "const a = 'CYPHERDJ_T4';\n",
                                    "djk/tools/ci/e.sh": "#!/bin/sh\necho $CYPHERDJ_T5\n"})
    assert lauf(tmp_path, dateien, reg) == []


def test_regel1_markdown_und_json_zaehlen_nicht(tmp_path):
    reg, dateien = basis(tmp_path, {"docs/a.md": "CYPHERDJ_DOKU\n", "djk/b.json": "{\"x\": \"CYPHERDJ_JSON\"}\n"})
    assert lauf(tmp_path, dateien, reg) == []


def test_regel1_ablage_json_zaehlt(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/config/ablage.json": "{\"env\": \"CYPHERDJ_ABLAGE\"}\n"})
    assert regeln(lauf(tmp_path, dateien, reg)) == [1]


def test_regel1_datei_ohne_endung_mit_shebang(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/start/tool": "#!/usr/bin/env bash\necho $DJK_SKRIPT\n", "djk/start/notiz": "DJK_NOTIZ\n"})
    b = lauf(tmp_path, dateien, reg)
    assert [(x[0], x[1]) for x in b] == [(1, "djk/start/tool:2")]


def test_ist_test():
    assert ep.ist_test("djk/ui/tests/a.mjs") and ep.ist_test("djk/ui/check/a.mjs") and ep.ist_test("djk/x/testbench/a.py")
    assert ep.ist_test("djk/tools/ci/a.sh") and ep.ist_test("djk/a/test_x.py") and ep.ist_test("djk/a/foo_test.mjs")
    assert ep.ist_test("djk/a/b.test.ts")
    assert not ep.ist_test("djk/ui/http/a.ts") and not ep.ist_test("djk/tools/cia.sh") and not ep.ist_test("djk/contest/a.ts")


# ---- rule 2
def test_regel2_veraltet(tmp_path):
    reg = R_BASIS + [eintrag("orte.alt", "CYPHERDJ_ALT")]
    _, dateien = basis(tmp_path, register=reg)
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [2] and "CYPHERDJ_ALT" in b[0][2]


def test_regel2_neu_wird_uebersprungen(tmp_path):
    reg = R_BASIS + [eintrag("orte.kommt", "CYPHERDJ_KOMMT", neu=True)]
    _, dateien = basis(tmp_path, register=reg)
    assert lauf(tmp_path, dateien, reg) == []


def test_regel2_nur_env_und_bau(tmp_path):
    reg = R_BASIS + [eintrag("bausteine.pult", speicher={"art": "systemd_enable", "unit": "x.service"}),
                     eintrag("orte.ab", speicher={"art": "abgeleitet", "von": "orte.heim"}),
                     eintrag("orte.ed", speicher={"art": "editor", "route": "/quellen"}),
                     eintrag("zugriff.m", speicher={"art": "env_muster", "muster": "DJK_M_*"})]
    _, dateien = basis(tmp_path, register=reg)
    assert lauf(tmp_path, dateien, reg) == []


def test_regel2_bau_name_zaehlt_und_testdatei_nicht(tmp_path):
    reg = R_BASIS + [eintrag("entwicklung.sanitizer", speicher={"art": "bau", "name": "CYPHERDJ_TSAN"}, sicht="intern", gruppe="entwicklung")]
    _, dateien = basis(tmp_path, {"djk/ui/tests/a.mjs": "CYPHERDJ_TSAN\n"}, reg)
    assert regeln(lauf(tmp_path, dateien, reg)) == [2]
    _, dateien = basis(tmp_path, {"djk/core/CMakeLists.txt": "option(CYPHERDJ_TSAN \"x\" OFF)\n"}, reg)
    assert lauf(tmp_path, dateien, reg) == []


# ---- rule 3
def test_regel3_schluessel_fehlt(tmp_path):
    reg = [e for e in R_BASIS if e["id"] != "leistung.udp_port"]
    _, dateien = basis(tmp_path, register=reg)
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [3] and "udp_port" in b[0][2]


def test_regel3_schluessel_nur_in_registry(tmp_path):
    reg = R_BASIS + [eintrag("leistung.zuviel", speicher={"art": "toml", "datei": "kern.toml", "schluessel": "zuviel"}, leser=["kern"])]
    _, dateien = basis(tmp_path, register=reg)
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [3] and "zuviel" in b[0][2]


def test_regel3_vorgabe_anders(tmp_path):
    reg = copy.deepcopy(R_BASIS)
    for e in reg:
        if e["id"] == "leistung.start_bpm":
            e["vorgabe"] = 120
    _, dateien = basis(tmp_path, register=reg)
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [3] and "start_bpm" in b[0][2] and "120" in b[0][2] and "128" in b[0][2]


def test_regel3_vorgabe_ganzzahl_gleich_float(tmp_path):
    reg = copy.deepcopy(R_BASIS)
    for e in reg:
        if e["id"] == "leistung.start_bpm":
            e["vorgabe"] = 128
    _, dateien = basis(tmp_path, register=reg)
    assert lauf(tmp_path, dateien, reg) == []


def test_regel3_schema_fehlt(tmp_path):
    reg, dateien = basis(tmp_path)
    (tmp_path / "djk/contract/konfig.schema.json").unlink()
    assert regeln(lauf(tmp_path, dateien, reg)) == [3]


# ---- rule 1 beyond the CYPHERDJ_/DJK_ prefixes (I2) and the hints (I3)
LESEN = {
    "djk/a.py": "import os\nx = os.environ.get('NEU_PY')\n",
    "djk/b.ts": "const x = process.env.NEU_TS;\n",
    "djk/c.mjs": "const { NEU_DESTRUKT } = process.env;\n",
    "djk/d.cpp": "auto x = getenv(\"NEU_CPP\");\n",
    "djk/e.rs": "let x = std::env::var(\"NEU_RS\");\n",
    "djk/f.sh": "#!/bin/bash\nX=${NEU_SH:-3}\n",
}


@pytest.mark.parametrize("rel,name", [("djk/a.py", "NEU_PY"), ("djk/b.ts", "NEU_TS"), ("djk/c.mjs", "NEU_DESTRUKT"), ("djk/d.cpp", "NEU_CPP"),
                                       ("djk/e.rs", "NEU_RS"), ("djk/f.sh", "NEU_SH")])
def test_regel1_fremder_name_pro_sprache(tmp_path, rel, name):
    reg, dateien = basis(tmp_path, {rel: LESEN[rel]})
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [1] and name in b[0][2] and rel in b[0][1]
    assert "djk/config/einstellungen.json" in b[0][2] and "--fehlende" in b[0][2]   # I3: the message says what to do
    assert name in ep.fehlende_namen(tmp_path, dateien, reg)


def test_regel1_systemname_und_shell_lokale_frei(tmp_path):
    sh = "#!/bin/bash\nHOME_X=1\nZIEL=${ZIEL:-x}\nZIEL=abc\nfor Z in a b; do echo ${Z:-}; done\necho \"${HOME:-/tmp} ${XDG_RUNTIME_DIR:-/run} ${LOKAL:-1}\"\nLOKAL=2\n"
    reg, dateien = basis(tmp_path, {"djk/g.sh": sh, "djk/tools/einstellungen_systemnamen.txt": "# system\nHOME\nXDG_*\n"})
    assert lauf(tmp_path, dateien, reg) == []


def test_regel1_namen_in_kommentar_und_test_frei(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/h.py": "# os.environ.get('NUR_KOMMENTAR')\nx = 1\n", "djk/tests/t.py": "import os\nos.environ.get('NUR_TEST')\n"})
    assert lauf(tmp_path, dateien, reg) == []


# ---- rule 7: the reading component (I4)
def test_regel7_leser_fehlt(tmp_path):
    reg = R_BASIS + [eintrag("orte.seite", "CYPHERDJ_NUR_SEITE", leser=["werkzeug"], wirkung="sofort")]
    _, dateien = basis(tmp_path, {"djk/ui/x.ts": "const a = process.env.CYPHERDJ_NUR_SEITE;\n"}, reg)
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [7] and b[0][1] == "djk/ui/x.ts:1" and "seite" in b[0][2] and "orte.seite" in b[0][2]
    reg2 = copy.deepcopy(reg)
    reg2[-1].update(leser=["werkzeug", "seite"], wirkung="neustart_seite")
    _, dateien2 = basis(tmp_path, {"djk/ui/x.ts": "const a = process.env.CYPHERDJ_NUR_SEITE;\n"}, reg2)
    assert lauf(tmp_path, dateien2, reg2) == []


def test_regel7_mehr_leser_erlaubt_und_prosa_zaehlt_nicht(tmp_path):
    reg = R_BASIS + [eintrag("orte.x", "CYPHERDJ_X", leser=["start", "seite"], wirkung="neustart_studio")]
    _, dateien = basis(tmp_path, {"djk/start/s.py": '"""Doc: CYPHERDJ_X is read elsewhere."""\nimport os\nos.environ.get("CYPHERDJ_X")\n',
                                  "djk/core/c.h": "// CYPHERDJ_X mentioned in prose\n"}, reg)
    assert lauf(tmp_path, dateien, reg) == []


# ---- rule 3 for werkstatt.toml (I2)
SCHEMA_MIT_WERKSTATT = {"$defs": {**SCHEMA_KONFIG["$defs"],
                                  "werkstatt.toml": {"properties": {"version": {"const": 1}, "threads": {"type": "integer", "default": 4}}}}}


def test_regel3_werkstatt_schluessel_fehlt_und_hinweis(tmp_path):
    reg = list(R_BASIS)
    d = {"djk/start/djk-start": "#!/bin/bash\necho \"$CYPHERDJ_HEIM\"\n"}
    dateien = mit_erzeugten(tmp_path, reg, d)
    baum(tmp_path, {}, schema=SCHEMA_MIT_WERKSTATT)
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [3] and "werkstatt.toml key threads" in b[0][2] and "djk/config/einstellungen.json" in b[0][2]
    reg2 = reg + [eintrag("programme.wk_threads", speicher={"art": "toml", "datei": "werkstatt.toml", "schluessel": "threads"}, vorgabe=4,
                          typ="ganzzahl", leser=["werkzeug"], wirkung="sofort", sicht="intern")]
    dateien2 = mit_erzeugten(tmp_path, reg2, d)
    baum(tmp_path, {}, schema=SCHEMA_MIT_WERKSTATT)
    assert lauf(tmp_path, dateien2, reg2) == []


def test_werkstatt_eintrag_darf_sichtbar_sein(tmp_path):
    e = eintrag("programme.wk", speicher={"art": "toml", "datei": "werkstatt.toml", "schluessel": "threads"}, leser=["werkzeug"], wirkung="sofort",
                sicht="experte")
    assert any(x["id"] == "programme.wk" for x in ep.lade_register(schreibe_register(tmp_path, R_BASIS + [e])))


# ---- rule 4
def test_regel4_maschinenpfad(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/x.py": "A = 1\nP = '" + MASCHINENPFAD + "'\n"})
    b = lauf(tmp_path, dateien, reg)
    assert [(x[0], x[1]) for x in b] == [(4, "djk/x.py:2")]


def test_regel4_bestand_frei(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/x.py": "P = '" + MASCHINENPFAD + "'\n"})
    assert lauf(tmp_path, dateien, reg, ["djk/x.py"]) == []


def test_regel4_bestand_ohne_pfad_fehlt(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/x.py": "P = 1\n"})
    b = lauf(tmp_path, dateien, reg, ["djk/x.py"])
    assert regeln(b) == [4] and b[0][1] == "djk/x.py"


def test_regel4_bestand_datei_verschwunden(tmp_path):
    reg, dateien = basis(tmp_path)
    assert regeln(lauf(tmp_path, dateien, reg, ["djk/weg.py"])) == [4]


def test_regel4_testdatei_frei(tmp_path):
    reg, dateien = basis(tmp_path, {"djk/tests/t.py": "P = '" + MASCHINENPFAD + "'\n"})
    assert lauf(tmp_path, dateien, reg) == []


# ---- rule 6
def mit_baustein(tmp_path, extra, bausteine):
    reg = R_BASIS
    d = {"djk/start/djk-start": "#!/bin/bash\necho \"$CYPHERDJ_HEIM\"\n", "djk/config/bausteine.json": json.dumps(bausteine)}
    d.update(extra)
    return reg, mit_erzeugten(tmp_path, reg, d)


def test_regel6_unit_ohne_baustein_rot(tmp_path):
    skript = "#!/bin/bash\nsystemd-run --user --unit=cypherdj-neuling$SFX sleep 1\n"
    reg, dateien = mit_baustein(tmp_path, {"djk/start/djk-stroeme": skript}, BAUSTEINE_BASIS)
    b = [x for x in lauf(tmp_path, dateien, reg) if x.regel == 6]
    assert len(b) == 1
    assert b[0].ort == "djk/start/djk-stroeme:2" and "cypherdj-neuling[*]" in b[0].text


def test_regel6_unit_mit_muster_gruen(tmp_path):
    skript = "#!/bin/bash\nsystemd-run --user --unit=cypherdj-neuling$SFX sleep 1\n"
    bs = BAUSTEINE_BASIS + [baustein("neuling", ["cypherdj-neuling*"])]
    reg, dateien = mit_baustein(tmp_path, {"djk/start/djk-stroeme": skript}, bs)
    assert lauf(tmp_path, dateien, reg) == []


def test_regel6_variablenname_braucht_muster(tmp_path):
    skript = '#!/bin/bash\nU="cypherdj-erzeuger$N$SFX"; systemctl --user stop "$U.service"\n'
    reg, dateien = mit_baustein(tmp_path, {"djk/start/generator.sh": skript}, [baustein("kern", ["cypherdj-kern*"], "fest")])
    assert [x.ort for x in lauf(tmp_path, dateien, reg) if x.regel == 6] == ["djk/start/generator.sh:2"]
    reg, dateien = mit_baustein(tmp_path, {"djk/start/generator.sh": skript}, BAUSTEINE_BASIS)
    assert lauf(tmp_path, dateien, reg) == []


def test_regel6_service_dateiname_und_inhalt(tmp_path):
    reg, dateien = mit_baustein(tmp_path, {"djk/units/cypherdj-pult.service": "[Unit]\nAfter=cypherdj-kern.service\n"}, BAUSTEINE_BASIS)
    gefunden = [x for x in lauf(tmp_path, dateien, reg) if x.regel == 6]
    assert len(gefunden) == 1 and "unit name cypherdj-pult " in gefunden[0].text and gefunden[0].ort == "djk/units/cypherdj-pult.service"


def test_regel6_tests_kommentare_und_pfade_still(tmp_path):
    extra = {"djk/start/djk-start": "#!/bin/bash\n# unit cypherdj-nur-kommentar.service\n",
             "djk/start/tests/t.sh": "#!/bin/bash\nsystemctl stop cypherdj-test.service\n",
             "djk/start/djk-demo": "#!/bin/bash\nBAU=/x; \"$BAU/cypherdj-render\" --unit-test\npfad=/dev/shm/cypherdj-$I/x\n"}
    reg, dateien = mit_baustein(tmp_path, extra, BAUSTEINE_BASIS)
    assert [x for x in lauf(tmp_path, dateien, reg) if x.regel == 6] == []


def regel6(tmp_path, extra, bausteine):
    reg, dateien = mit_baustein(tmp_path, extra, bausteine)
    return [x for x in lauf(tmp_path, dateien, reg) if x.regel == 6]


def test_regel6_units_plus_gleich(tmp_path):
    extra = {"djk/start/djk-start": '#!/bin/bash\nUNITS+=("cypherdj-x$SFX")\n'}
    b = regel6(tmp_path, extra, BAUSTEINE_BASIS)
    assert [x.ort for x in b] == ["djk/start/djk-start:2"]
    assert regel6(tmp_path, extra, BAUSTEINE_BASIS + [baustein("x", ["cypherdj-x[*]"])]) == []


def test_regel6_starte_wort(tmp_path):
    extra = {"djk/start/djk-start": "#!/bin/bash\nstarte cypherdj-y /x\n"}
    assert [x.ort for x in regel6(tmp_path, extra, BAUSTEINE_BASIS)] == ["djk/start/djk-start:2"]
    assert regel6(tmp_path, extra, BAUSTEINE_BASIS + [baustein("y", ["cypherdj-y"])]) == []


def test_regel6_variable_gleich_nach_dem_praefix(tmp_path):
    """A name made of variables alone (djk-stop's loop) is no finding and needs no catch-all pattern in any block; a name with a literal part still is."""
    extra = {"djk/start/djk-stop": '#!/bin/bash\nfor n in a b; do u=cypherdj-$n$SFX.service; done\n'}
    assert regel6(tmp_path, extra, BAUSTEINE_BASIS) == []
    mit_literal = {"djk/start/djk-stop": '#!/bin/bash\nfor n in a b; do u=cypherdj-neu-$n$SFX.service; done\n'}
    assert [x.ort for x in regel6(tmp_path, mit_literal, BAUSTEINE_BASIS)] == ["djk/start/djk-stop:2"]


def test_kern_block_traegt_kein_sammelmuster():
    """The shipped kern block lists no pattern without a literal part after `cypherdj-` (it would be a catch-all that the resolver ignores)."""
    wurzel = Path(__file__).resolve().parents[3]
    for b in json.loads((wurzel / ep.BAUSTEINE).read_text(encoding="utf-8")):
        for m in b["units"]:
            assert m.split("[", 1)[0] != "cypherdj-", (b["id"], m)


def test_regel6_ganzer_code_nicht_nur_eine_dateiliste(tmp_path):
    extra = {"djk/ui/einstellungen/dienst.ts": "const unit = `cypherdj-anwenden${this.sfx()}`;\n"}
    assert [x.ort for x in regel6(tmp_path, extra, BAUSTEINE_BASIS)] == ["djk/ui/einstellungen/dienst.ts:1"]
    assert regel6(tmp_path, extra, BAUSTEINE_BASIS + [baustein("anwenden", ["cypherdj-anwenden[*]"], "bei_bedarf")]) == []


def test_regel6_ausgeschriebenes_glob_ist_kein_name(tmp_path):
    extra = {"djk/ui/x.ts": "await lauf('systemctl', ['list-units', `cypherdj-*-${I}.service`]);\n"}
    assert regel6(tmp_path, extra, BAUSTEINE_BASIS) == []


def test_regel6_muster_sind_genau(tmp_path):
    bs = [baustein("kern", ["cypherdj-kern", "cypherdj-kern[*]", "cypherdj-kern-[a-i*]"], "fest")]
    gut = {"djk/start/djk-start": '#!/bin/bash\nU=cypherdj-kern$SFX; systemctl stop cypherdj-kern.service cypherdj-kern-b.service\n'}
    assert regel6(tmp_path, gut, bs) == []
    schlecht = {"djk/start/djk-start": "#!/bin/bash\nsystemctl stop cypherdj-kern-foo.service\n"}
    assert len(regel6(tmp_path, schlecht, bs)) == 1


def test_regel6_meldung_sagt_was_zu_tun_ist(tmp_path):
    extra = {"djk/start/djk-instrumente": '#!/bin/bash\nU="cypherdj-wirt-$g$SFX"; systemctl stop "$U.service"\n'}
    (b,) = regel6(tmp_path, extra, BAUSTEINE_BASIS)
    assert b.ort == "djk/start/djk-instrumente:2"
    assert "cypherdj-wirt-[*][*]" in b.text and "**" not in b.text
    assert "add a pattern to djk/config/bausteine.json under the block that owns it" in b.text and "[*]" in b.text


def test_regel6_bausteine_fehlt_oder_kaputt(tmp_path):
    reg, dateien = basis(tmp_path)
    (tmp_path / "djk/config/bausteine.json").unlink()
    assert [x.ort for x in lauf(tmp_path, dateien, reg) if x.regel == 6] == ["djk/config/bausteine.json"]


@pytest.mark.parametrize("bs,teil", [
    ([baustein("a", ["x*"], art="dauernd")], "art"),
    ([baustein("a", ["x*"]), baustein("a", ["y*"])], "duplicate"),
    ([baustein("a", ["x*"], braucht=["weg"])], "unknown block"),
    ([baustein("a", ["x*"], art="fest", autostart="orte.heim")], "autostart"),
    ([baustein("a", ["x*"], autostart="gibt.es.nicht")], "autostart"),
    ([baustein("a", [])], "units"),
    ([{"id": "a", "titel": "T", "units": ["x*"], "art": "fest"}], "hilfe"),
])
def test_regel6_bausteine_schema(tmp_path, bs, teil):
    reg, dateien = mit_baustein(tmp_path, {}, bs)
    b = [x for x in lauf(tmp_path, dateien, reg) if x.regel == 6]
    assert b and teil in b[0].text and b[0].ort == "djk/config/bausteine.json"


# ---- rule 5
def test_regel5_veraltet(tmp_path):
    reg, dateien = basis(tmp_path)
    (tmp_path / "djk/config/umgebung.env.beispiel").write_text("old\n", encoding="utf-8")
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [5] and b[0][1] == "djk/config/umgebung.env.beispiel"
    (tmp_path / "djk/config/umgebung.env.beispiel").write_text(ep.erzeuge_beispiel(reg), encoding="utf-8")
    (tmp_path / "docs/veroeffentlichung/public/SETTINGS.md").write_text("old\n", encoding="utf-8")
    b = lauf(tmp_path, dateien, reg)
    assert regeln(b) == [5] and b[0][1] == "docs/veroeffentlichung/public/SETTINGS.md"


def test_regel5_fehlende_datei(tmp_path):
    reg, dateien = basis(tmp_path)
    (tmp_path / "docs/veroeffentlichung/public/SETTINGS.md").unlink()
    assert regeln(lauf(tmp_path, dateien, reg)) == [5]


# ---- registry loader
def schreibe_register(tmp_path, reg):
    p = tmp_path / "einstellungen.json"
    p.write_text(json.dumps(reg), encoding="utf-8")
    return p


def test_register_gueltig(tmp_path):
    assert len(ep.lade_register(schreibe_register(tmp_path, R_BASIS))) == len(R_BASIS)


def test_register_doppelte_id(tmp_path):
    reg = R_BASIS + [eintrag("orte.heim", "CYPHERDJ_ANDERS")]
    with pytest.raises(ep.RegisterFehler, match="orte.heim"):
        ep.lade_register(schreibe_register(tmp_path, reg))


def test_register_doppelter_env_name(tmp_path):
    reg = R_BASIS + [eintrag("orte.zweit", "CYPHERDJ_HEIM")]
    with pytest.raises(ep.RegisterFehler, match="CYPHERDJ_HEIM"):
        ep.lade_register(schreibe_register(tmp_path, reg))


def test_register_wirkung_ohne_grund(tmp_path):
    reg = R_BASIS + [eintrag("orte.x", "CYPHERDJ_X", wirkung="neustart_seite")]   # leser start would derive neustart_studio
    with pytest.raises(ep.RegisterFehler, match="orte.x"):
        ep.lade_register(schreibe_register(tmp_path, reg))


def test_register_wirkung_mit_grund_ok(tmp_path):
    reg = R_BASIS + [eintrag("orte.x", "CYPHERDJ_X", wirkung="neustart_seite", wirkung_grund="read again by the page on every request")]
    assert ep.lade_register(schreibe_register(tmp_path, reg))


@pytest.mark.parametrize("leser,erwartet", [(["seite"], "neustart_seite"), (["start"], "neustart_studio"), (["kern"], "neustart_studio"),
                                            (["seite", "start"], "neustart_studio"), (["werkzeug"], "sofort")])
def test_abgeleitete_wirkung(leser, erwartet):
    assert ep.abgeleitete_wirkung(eintrag("a.b", leser=leser)) == erwartet


def test_register_auswahl_braucht_werte(tmp_path):
    reg = R_BASIS + [eintrag("orte.w", "CYPHERDJ_W", typ="auswahl")]
    with pytest.raises(ep.RegisterFehler, match="orte.w"):
        ep.lade_register(schreibe_register(tmp_path, reg))
    reg[-1]["grenzen"] = {"werte": ["a", "b"]}
    assert ep.lade_register(schreibe_register(tmp_path, reg))


def test_register_schema_verletzt(tmp_path):
    reg = R_BASIS + [eintrag("orte.s", "CYPHERDJ_S", gruppe="nirgends")]
    with pytest.raises(ep.RegisterFehler):
        ep.lade_register(schreibe_register(tmp_path, reg))


# ---- generators
def test_erzeuge_beispiel():
    reg = [eintrag("orte.heim", "CYPHERDJ_HEIM", titel="Home", hilfe="Where work lives.", vorgabe="{HOME}/cypherdj"),
           eintrag("orte.q", "CYPHERDJ_Q", titel="Quote", hilfe="Has quirks.", vorgabe='a"b$c\\d'),
           eintrag("audio.master", "CYPHERDJ_MASTER", gruppe="audio", titel="Output", hilfe="The sink."),
           eintrag("entwicklung.i", "CYPHERDJ_I", gruppe="entwicklung", sicht="intern", titel="Hidden", hilfe="Internal."),
           eintrag("orte.t", speicher={"art": "toml", "datei": "kern.toml", "schluessel": "k"}, titel="Toml", hilfe="Not env.")]
    s = ep.erzeuge_beispiel(reg)
    assert "# Home: Where work lives.\n#CYPHERDJ_HEIM=\"$HOME/cypherdj\"\n" in s
    assert '#CYPHERDJ_Q="a\\"b\\$c\\\\d"\n' in s
    assert "# Output: The sink. (no default)\n#CYPHERDJ_MASTER=\n" in s
    assert 'CYPHERDJ_MASTER=""' not in s and "{HOME}" not in s
    assert "systemd does not expand" in s
    assert "CYPHERDJ_I" not in s and "Toml" not in s
    r2 = [eintrag("orte.k", "CYPHERDJ_K", vorgabe="{KONFIG}/x"), eintrag("orte.h", "CYPHERDJ_H", vorgabe="{HEIM}/werke")]
    s2 = ep.erzeuge_beispiel(r2)
    assert '#CYPHERDJ_K="$HOME/.config/cypherdj/x"\n' in s2 and '#CYPHERDJ_H="${CYPHERDJ_HEIM:-$HOME/cypherdj}/werke"\n' in s2
    assert s.index("CYPHERDJ_HEIM") < s.index("CYPHERDJ_MASTER")   # group order: orte before audio
    assert s.endswith("\n") and ep.erzeuge_beispiel(reg) == s


def test_erzeuge_doku():
    reg = [eintrag("orte.heim", "CYPHERDJ_HEIM", titel="Home", hilfe="A | B.", vorgabe="x", typ="ordner"),
           eintrag("orte.t", speicher={"art": "toml", "datei": "kern.toml", "schluessel": "k"}, titel="Toml key", hilfe="H.", vorgabe=5,
                   typ="ganzzahl", leser=["kern"]),
           eintrag("entwicklung.i", "CYPHERDJ_I", gruppe="entwicklung", sicht="intern", titel="Hidden", hilfe="Internal.")]
    s = ep.erzeuge_doku(reg)
    assert s.splitlines()[0].startswith("#")
    assert "Generated from djk/config/einstellungen.json, do not edit" in s
    assert "| orte.heim | Home | A \\| B. | ordner | `x` | `CYPHERDJ_HEIM` | studio restart |" in s
    assert "kern.toml: k" in s
    assert "Hidden" not in s and "CYPHERDJ_I" not in s
    assert "—" not in s
    assert "1 internal setting" in s and "djk/config/einstellungen.json" in s.split("internal setting")[1]


# ---- CLI
def test_cli_pruefen_und_schreiben(tmp_path, capsys):
    baum(tmp_path, {"djk/start/djk-start": "#!/bin/bash\necho \"$CYPHERDJ_HEIM $CYPHERDJ_FEHLT\"\n",
                    "djk/config/einstellungen.json": json.dumps(R_BASIS)})
    liste = ["djk/start/djk-start", "djk/contract/konfig.schema.json"]
    args = ["--wurzel", str(tmp_path)]
    assert ep.haupt(args + ["--pruefen"], dateien=liste) == 1
    ausgabe = capsys.readouterr().out
    assert "rule 1  djk/start/djk-start:2  " in ausgabe and "rule 5" in ausgabe
    assert ep.haupt(args + ["--fehlende"], dateien=liste) == 0
    assert capsys.readouterr().out.split() == ["CYPHERDJ_FEHLT"]
    (tmp_path / "djk/start/djk-start").write_text("#!/bin/bash\necho \"$CYPHERDJ_HEIM\"\n", encoding="utf-8")
    assert ep.haupt(args + ["--schreiben"], dateien=liste) == 0
    capsys.readouterr()
    assert (tmp_path / "docs/veroeffentlichung/public/SETTINGS.md").is_file()
    assert ep.haupt(args + ["--pruefen"], dateien=liste) == 0
    assert capsys.readouterr().out == ""


def test_cli_ohne_register(tmp_path, capsys):
    baum(tmp_path, {})
    assert ep.haupt(["--wurzel", str(tmp_path), "--pruefen"], dateien=[]) == 1
    assert "registry" in capsys.readouterr().out


def test_echter_baum_gruen():
    """The real tree: no finding of rules 1-5 (the generated files are in step with the registry)."""
    wurzel = Path(__file__).resolve().parents[3]
    liste = ep._dateiliste(wurzel)
    register = ep.lade_register(wurzel / ep.REGISTER)
    bestand_text = (wurzel / ep.BESTAND).read_text(encoding="utf-8")
    bestand = [z.split("#", 1)[0].strip() for z in bestand_text.splitlines() if z.split("#", 1)[0].strip()]
    assert ep.pruefe(wurzel, liste, register, bestand) == []
