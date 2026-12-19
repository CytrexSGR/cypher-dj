"""The element auditor: read only, and it finds the known contradictions of the pattern voices (ADR 046)."""
import json
import subprocess
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import element_audit as ea  # noqa: E402


def codes(findings, voice=None):
    return {(x["voice"], x["code"], x["knopf"]) for x in findings if voice in (None, x["voice"])}


def test_the_tables_load_and_the_known_stepped_knobs_are_named():
    t = ea.lade_tabellen()
    assert t["rawline-stimme"][28]["stages"] == 12 and t["rawline-stimme"][17]["stages"] == 49
    assert t["lowline-stimme"][20]["stages"] == 10
    assert t["takt-stimme"][8]["stages"] == 6          # filter type


def test_the_js_table_parses_to_the_python_rows():
    zeilen, optionen = ea.lade_js_tabelle()
    assert len(zeilen) == 63 and zeilen[28]["stages"] == 12
    assert optionen[28][5] == "1/8" and len(optionen[44]) == 8


def test_no_stage_count_contradiction_and_no_select_on_an_encoder_in_the_shipped_files():
    f = ea.audit()
    assert [x for x in f if x["code"] in ("STAGES", "SELECT_ON_ENCODER", "BTN_STUFEN", "BOX_MANY", "JS_TABLE", "JS_OPTIONS", "DEFAULT")] == []


def test_the_auditor_writes_nothing_and_exits_zero_unless_strict(tmp_path):
    r = subprocess.run([sys.executable, str(HIER / "element_audit.py"), "--json"], capture_output=True, text=True, cwd=tmp_path)
    assert r.returncode == 0
    assert isinstance(json.loads(r.stdout), list)
    assert list(tmp_path.iterdir()) == []


# ---- the auditor really finds the contradictions: it is fed panels that carry them -------------------------------------------------------------------------
def panel_ohne_felder(voice):
    sys.path.insert(0, str(ea.MODULAR))
    import element_fields as ef
    return ef.ohne_felder(json.loads((ea.MODULAR / "paneele" / f"{voice}.json").read_text()))


def test_a_panel_without_the_fields_shows_the_known_draw_and_disguise_findings():
    """The first audit (before the fields): RAWLINE Echo time and the Mod shapes are drawn as selects by the housing but are knobs in the panel (DRAW),
    Transpose and Unison voices are stepped knobs the panel cannot say (STEPPED_KNOB)."""
    f = ea.audit(panels={"rawline-stimme": panel_ohne_felder("rawline-stimme")})
    c = codes(f, "RAWLINE")
    assert {("RAWLINE", "DRAW", n) for n in (28, 41, 48)} <= c
    assert {("RAWLINE", "STEPPED_KNOB", n) for n in (17, 21)} <= c
    # the described panel is free of them
    assert not {x for x in codes(ea.audit(), "RAWLINE") if x[1] in ("DRAW", "STEPPED_KNOB", "DISGUISE")}


def test_a_wrong_stage_count_or_a_select_on_an_encoder_is_found():
    import copy
    p = json.loads((ea.MODULAR / "paneele" / "rawline-stimme.json").read_text())
    kaputt = copy.deepcopy(p)
    for s in kaputt["sections"]:
        for c in s["controls"]:
            if c["bind"]["param"] == "k28":
                c["steps"] = 9                                           # the table and the housing say 12
    f = ea.audit(panels={"rawline-stimme": kaputt})
    assert ("RAWLINE", "STAGES", 28) in codes(f)
    # Echo time (k28, a select) on an encoder of a preset, and a button with the wrong stufen
    f = ea.audit(presets={"rawline-stimme": {28: [("lc3", "PLAY", "Enc 3", None)], 41: [("lc3", "PLAY", "Btn 1", 5)]}})
    assert ("RAWLINE", "SELECT_ON_ENCODER", 28) in codes(f)
    assert ("RAWLINE", "BTN_STUFEN", 41) in codes(f)
