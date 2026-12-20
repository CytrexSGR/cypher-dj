"""A panel described with JSON only (ADR 047, generic path): its sections carry `schema`, the resolver fills the element fields from the library, the auditor
checks it, and the controller preset generated from it follows the rules. The proof panel is `paneele/fx-echo.json`: no Python builder writes it."""
import copy
import json
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import element_audit as ea  # noqa: E402

sys.path.insert(0, str(ea.MODULAR))
sys.path.insert(0, str(ea.WERK))
import build_pages as bs  # noqa: E402
import element_fields as ef  # noqa: E402
import pytest  # noqa: E402
import schema_library as sb  # noqa: E402

GOLDEN = Path(__file__).resolve().parent / "daten" / "element_beschrieben_fx-echo.json"
DATEN = Path(__file__).resolve().parent / "daten"
BEWEGT = ("steps", "display", "role", "prio", "short", "note")


def panel_datei(graph):
    return json.loads((ea.MODULAR / "paneele" / f"{graph}.json").read_text())


def schreibe(ordner, name, d):
    (ordner / f"{name}.json").write_text(json.dumps(d))


E_ = {"label": "{box} x", "kind": "continuous", "note": "A note about x"}


def mini(tmp_path, basis_elemente=None, maschine=None):
    """A library with one base `b` (family colour) and, when `maschine` is given, a machine file named like the graph `g`."""
    schreibe(tmp_path, "b", {"id": "b", "title": "B", "colour": [1, 2, 3], "elements": basis_elemente or {"x": E_, "y": dict(E_, label="Y", kind="stages", display="select")}})
    if maschine is not None:
        schreibe(tmp_path, "g", dict({"machine": "g"}, **maschine))
    return sb.Bibliothek.lade(tmp_path)


def mini_panel(controls, **sektion):
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": "g"}, "title": "G", "sections": [dict({"id": "s", "title": "S", "schema": "g.b", "controls": controls}, **sektion)]}


def knopf(cid, nr, **f):
    return dict({"id": cid, "type": "knob", "label": cid.upper(), "bind": {"param": f"k{nr}"}}, **f)


# ---- the contract ----------------------------------------------------------------------------------------------------------------------------------------
def test_an_element_binds_to_the_control_with_its_id_and_the_resolver_fills_what_the_control_lacks(tmp_path):
    b = mini(tmp_path, maschine={"schemas": {"g.b": {"extends": "b", "box": "Bx", "override": {"x": {"label": "X", "role": "play", "prio": 1, "short": "XX"},
                                                                                          "y": {"label": "Y", "steps": 3}}}},
                                  "boxes": {"s": {"schema": "g.b"}}})
    p, probleme = ef.beschreibe_generisch(mini_panel([knopf("x", 1, format="raw"), {"id": "y", "type": "selector", "label": "Y", "bind": {"param": "k2"}, "options": ["a", "b", "c"]}]), "g", b)
    assert probleme == []
    x, y = p["sections"][0]["controls"]
    assert (x["role"], x["prio"], x["short"], x["note"]) == ("play", 1, "XX", "A note about x") and "steps" not in x
    assert (y["role"], y["steps"], y["display"]) == ("setup", 3, "select") and "prio" not in y
    assert p["sections"][0]["role"] == "play", "the section is a play section when one of its controls is"


def test_what_the_panel_says_itself_stays_and_a_different_value_is_a_finding(tmp_path):
    b = mini(tmp_path, maschine={"schemas": {"g.b": {"extends": "b", "override": {"x": {"label": "X", "role": "play", "prio": 1, "short": "XX"}, "y": {"label": "Y", "steps": 3}}}},
                                  "boxes": {"s": {"schema": "g.b"}}})
    y = {"id": "y", "type": "selector", "label": "Y", "bind": {"param": "k2"}, "options": ["a", "b", "c"]}
    p, probleme = ef.beschreibe_generisch(mini_panel([knopf("x", 1, prio=7, note="mine"), y], role="setup", **{"with": ["other"]}), "g", b)
    assert [(c, i) for c, _s, i, _t in probleme] == [("SCHEMA_FIELD", "x"), ("SCHEMA_FIELD", "x"), ("SCHEMA_FIELD", None), ("SCHEMA_FIELD", None)], \
        "prio 7 and the note differ from the schema; so do the section role (setup beside a play control) and `with` (the machine box has none)"
    x = p["sections"][0]["controls"][0]
    assert x["prio"] == 7 and x["note"] == "mine", "the panel's own value is never overwritten"
    assert p["sections"][0]["role"] == "setup" and p["sections"][0]["with"] == ["other"]


def test_a_bare_schema_reference_is_an_instance_without_overrides(tmp_path):
    b = mini(tmp_path)
    s = mini_panel([knopf("x", 1), {"id": "y", "type": "selector", "label": "Y", "bind": {"param": "k2"}, "options": ["a", "b"]}], schema="b")
    p, probleme = ef.beschreibe_generisch(s, "g", b)
    assert probleme == [], "the labels of a bare schema (`{box} x`) cannot be compared: the box word is open"
    assert p["sections"][0]["controls"][1]["steps"] == 2 and p["sections"][0]["controls"][0]["role"] == "setup"


def test_the_findings_of_a_broken_description(tmp_path):
    b = mini(tmp_path, {"x": dict(E_, role="play"), "y": dict(E_, label="Y", kind="stages", display="select")},
             {"schemas": {"g.b": {"extends": "b", "box": "Bx", "override": {"x": {"label": "X", "prio": 1}, "y": {"label": "Y", "steps": 3}}}},
              "boxes": {"s": {"schema": "g.b"}}})
    # element y missing as control (UNBOUND), a control without element (ELEMENT), y as a knob without labels but 3 stages is a select (DISAGREE)
    p = mini_panel([knopf("x", 1), knopf("zzz", 2)])
    kaputt = {c for c, *_ in ef.beschreibe_generisch(p, "g", b)[1]}
    assert kaputt == {"SCHEMA_ELEMENT", "SCHEMA_UNBOUND"}
    q = mini_panel([knopf("x", 1), {"id": "y", "type": "selector", "label": "Y", "bind": {"param": "k2"}, "options": ["a", "b"]}])   # 2 options, the schema says 3 stages
    assert {c for c, *_ in ef.beschreibe_generisch(q, "g", b)[1]} == {"SCHEMA_DISAGREE"}
    r = mini_panel([knopf("x", 1), {"id": "y", "type": "selector", "label": "Y", "bind": {"param": "k2"}, "options": ["a", "b", "c"]}], schema="g.nope")
    assert [c for c, *_ in ef.beschreibe_generisch(r, "g", b)[1]] == ["SCHEMA_UNKNOWN"]
    t = mini_panel([knopf("x", 1), {"id": "y", "type": "selector", "label": "Y", "bind": {"param": "k2"}, "options": ["a", "b", "c"]}], schema="b")
    assert [c for c, *_ in ef.beschreibe_generisch(t, "g", b)[1]] == ["SCHEMA_MISMATCH"], "the library says g.b for this section"
    # a bare reference to a play element without a priority cannot say its rank
    bare = mini_panel([knopf("x", 1), {"id": "y", "type": "selector", "label": "Y", "bind": {"param": "k2"}, "options": ["a", "b"]}], schema="b")
    nur = sb.Bibliothek.lade(tmp_path)
    assert "SCHEMA_PRIO" in {c for c, *_ in ef.beschreibe_generisch(bare, "other", nur)[1]}


def test_controls_without_a_bind_and_xy_pads_need_no_element(tmp_path):
    b = mini(tmp_path, maschine={"schemas": {"g.b": {"extends": "b", "box": "Bx", "hide": ["y"], "override": {"x": {"label": "X", "role": "play", "prio": 1}}}},
                                  "boxes": {"s": {"schema": "g.b"}}})
    p, probleme = ef.beschreibe_generisch(mini_panel([knopf("x", 1), {"id": "l", "type": "label", "text": "t"}, {"id": "pad", "type": "xy", "label": "P", "bind": {"x": {"param": "k3"}, "y": {"param": "k4"}}}]), "g", b)
    assert probleme == [] and "role" not in p["sections"][0]["controls"][1]


def test_the_resolver_does_not_touch_its_input_and_is_idempotent(tmp_path):
    b = mini(tmp_path, maschine={"schemas": {"g.b": {"extends": "b", "box": "Bx", "hide": ["y"], "override": {"x": {"label": "X", "role": "play", "prio": 1}}}},
                                  "boxes": {"s": {"schema": "g.b"}}})
    roh = mini_panel([knopf("x", 1)])
    vorher = copy.deepcopy(roh)
    p, _ = ef.beschreibe_generisch(roh, "g", b)
    assert roh == vorher
    assert ef.beschreibe_generisch(p, "g", b) == (p, [])


# ---- the proof: the effect panel fx-echo, described with schema references only -------------------------------------------------------------------------
def test_the_fx_echo_panel_carries_schema_references_and_no_description_field():
    p = panel_datei("fx-echo")
    assert [s["schema"] for s in p["sections"]] == ["fx-echo.time", "fx-echo.feedback", "fx-echo.character", "fx-echo.duck", "fx-echo.out"]
    assert not [(c["id"], f) for s in p["sections"] for c in s["controls"] for f in BEWEGT if f in c], "JSON only: the fields come from the library, not from the file"
    assert not [s["id"] for s in p["sections"] if "role" in s or "with" in s]
    schreiber = [f.name for f in ea.MODULAR.glob("ba*.py") if "paneele" in f.read_text() and "fx-echo" in f.read_text() and f.name != "build_echo.py"]
    assert schreiber == [] and "by hand" in (ea.MODULAR / "build_echo.py").read_text(), "no Python builder writes this panel"


def test_the_described_fx_echo_panel_is_the_golden_file():
    p, probleme = ef.beschreibe_generisch(panel_datei("fx-echo"), "fx-echo")
    assert probleme == []
    text = json.dumps(p, indent=1, ensure_ascii=False) + "\n"
    import os
    if os.environ.get("ELEMENT_GOLDEN_SCHREIBEN") == "1":
        GOLDEN.write_text(text)
    assert GOLDEN.read_text() == text, "rewrite on purpose with ELEMENT_GOLDEN_SCHREIBEN=1"


def test_the_fx_echo_description_says_what_each_element_is():
    p, _ = ef.beschreibe_generisch(panel_datei("fx-echo"), "fx-echo")
    c = {x["id"]: x for s in p["sections"] for x in s["controls"]}
    assert (c["time"]["steps"], c["time"]["display"], c["time"]["role"], c["time"]["prio"]) == (8, "select", "play", 1)
    assert (c["pp"]["steps"], c["pp"]["display"]) == (2, "select")
    assert all(1 <= len(x["note"]) <= 160 for x in c.values())
    assert [x for x in c if "steps" not in c[x]] == ["free", "fb", "drive", "low", "high", "wow", "duckamt", "rel", "mix"]
    assert {s["id"]: s.get("with") for s in p["sections"]}["time"] == ["feedback"]
    assert all(s["role"] == ("play" if any(x.get("role") == "play" for x in s["controls"]) else "setup") for s in p["sections"])


def test_the_auditor_audits_every_panel_with_schemas_and_reports_the_others_as_info():
    f = ea.audit_generisch()
    mit = {x["voice"] for x in f if x["code"] == "SCHEMA_PANEL"}
    assert "fx-echo" in mit and "fx-delay-sync" in mit and "rawline-stimme" not in mit, "the three voices have their own, stricter audit"
    ohne = {x["voice"] for x in f if x["code"] == "NO_SCHEMA"}
    assert "synth-mono" in ohne and "fx-echo" not in ohne and not [g for g in ohne if g.startswith("fx-")], "every effect panel is described (ADR 051)"
    assert all(x["klasse"] == "info" for x in f if x["code"] in ("NO_SCHEMA", "SCHEMA_PANEL"))
    assert [x for x in f if x["klasse"] == "contradiction"] == []


def test_the_auditor_finds_what_is_wrong_in_a_generic_panel():
    p = panel_datei("fx-echo")
    k = copy.deepcopy(p)
    k["sections"][0]["schema"] = "fx-echo.nope"                                        # unknown schema
    k["sections"][1]["controls"][0]["bind"] = {"param": "k3"}
    k["sections"][1]["controls"].append(dict(k["sections"][1]["controls"][0], id="extra"))   # a control the schema does not have
    k["sections"][2]["controls"][1]["options"] = ["Off", "On", "Both"]               # 3 options, the schema says 2 stages
    k["sections"][3]["controls"].pop()                                                  # element rel without control
    del k["sections"][4]["schema"]                                                      # a section with controls and no schema
    codes = {x["code"] for x in ea.audit_generisch(panels={"fx-echo": k}) if x["voice"] == "fx-echo"}
    assert {"SCHEMA_UNKNOWN", "SCHEMA_ELEMENT", "SCHEMA_DISAGREE", "SCHEMA_UNBOUND", "SCHEMA_NONE"} <= codes


def test_the_auditor_cli_lists_the_generic_panels_and_stays_read_only(tmp_path):
    import subprocess
    r = subprocess.run([sys.executable, str(HIER / "element_audit.py"), "--strict"], capture_output=True, text=True, cwd=tmp_path)
    assert r.returncode == 0, r.stdout[-2000:]
    assert "fx-echo" in r.stdout and "without schemas" in r.stdout
    assert list(tmp_path.iterdir()) == []


# ---- the controller preset generated from the described panel -----------------------------------------------------------------------------------------
def test_baue_seiten_follows_the_rules_for_fx_echo():
    """Selects (selectors, switches, `display: select`) on buttons with stufen = steps, boxes whole and never across encoder 8 to 9, panel reading order,
    every hand knob in exactly one program."""
    panel = bs.panel_von("fx-echo")
    assert panel["sections"][0]["controls"][0]["steps"] == 8, "baue_seiten reads the described panel, not the file"
    programme = bs.programme_von(panel, bs.HAND_GESPERRT.get("fx-echo", ()))
    steuer = {int(c["bind"]["param"][1:]): c for s in panel["sections"] for c in s["controls"] if "bind" in c and "param" in c["bind"]}
    abschnitt = {int(c["bind"]["param"][1:]): s["id"] for s in panel["sections"] for c in s["controls"] if "bind" in c and "param" in c["bind"]}
    # selects on buttons
    tasten = {k: n for p in programme for k, n in p["wahl"]}
    assert tasten == {1: 8, 7: 2}, "Time (8 stages) and Ping-pong (2) are buttons with their stage counts"
    dreh = [k for p in programme for k in p["dreh"] if k is not None]
    assert sorted(dreh) == [2, 3, 4, 5, 6, 8, 9, 10, 11] and not set(dreh) & set(tasten)
    # reading order: the layout rows [time feedback character] [duck out], the controls of a box in panel order
    folge = [sid for r in panel["layout"]["rows"] for sid in r]
    soll = [c["bind"]["param"] for sid in folge for s in panel["sections"] if s["id"] == sid for c in s["controls"] if "bind" in c and "param" in c["bind"]]
    ist = [f"k{k}" for p in programme for k in [k for k in p["dreh"] if k is not None] + [k for k, _n in p["wahl"]]]
    assert sorted(ist) == sorted(soll) and len(ist) == len(set(ist))
    enc = [k for p in programme for k in p["dreh"] if k is not None]
    pos = [folge.index(abschnitt[k]) for k in enc]
    assert pos == sorted(pos), "the encoders follow the reading order of the boxes"
    # boxes whole: a box never straddles encoder 8 and 9 and never splits across programs
    for p in programme:
        for sid in folge:
            plaetze = [i for i, k in enumerate(p["dreh"]) if k is not None and abschnitt[k] == sid]
            if plaetze:
                assert plaetze == list(range(plaetze[0], plaetze[0] + len(plaetze))), (p["name"], sid, "contiguous")
                assert plaetze[0] // bs.REIHE == plaetze[-1] // bs.REIHE, (p["name"], sid, "not across encoder 8 to 9")
    in_programmen = [sid for p in programme for sid in {abschnitt[k] for k in p["dreh"] if k is not None}]
    assert len(in_programmen) == len(set(in_programmen)), "a box sits in one program only"


def test_the_generated_files_of_fx_echo_have_the_shape_of_the_other_presets():
    d = bs.dateien_von("fx-echo")["lc3"]
    assert d["graph"] == "fx-echo" and d["programme"][0]["eintraege"] == d["eintraege"]
    assert {e["regler"]: e.get("stufen") for e in d["eintraege"] if e["regler"].startswith("Btn")} == {"Btn 1": 8, "Btn 2": 2}


def test_the_launchkey_knobs_of_fx_echo_come_from_the_roles_of_the_schemas():
    panel = bs.panel_von("fx-echo")
    assert bs.launchkey_knoepfe(panel) == [3, 11, 5, 9], "Feedback (2), Mix (3), High cut (4), Duck (5); Time and Ping-pong are selects, a button's job"
    p = bs.launchkey_preset("fx-echo", panel)
    assert p["programme"][0]["name"] == "PLAY KNOBS"


def test_the_voices_and_every_other_panel_are_read_as_before():
    assert bs.panel_von("synth-mono") == panel_datei("synth-mono")
    for g in ("rawline-stimme", "lowline-stimme", "takt-stimme"):
        assert bs.panel_von(g) == panel_datei(g)


def test_the_generated_files_are_current():
    assert (sb.SCHEMAS / "elemente.json").read_text() == sb.elemente_text(sb.bibliothek()), "run `python3 schema_library.py --index`"
    assert (sb.SCHEMAS / "index.json").read_text() == sb.index_text(sb.bibliothek())


# ---- review findings ---------------------------------------------------------------------------------------------------------------------------------------
def test_python_and_the_page_server_describe_a_contradicting_panel_alike():
    """The page server (panel_generisch.test.mjs) expects the same: the machine file wins over a section that names another schema, an unknown schema is left alone."""
    golden = json.loads(GOLDEN.read_text())
    q = panel_datei("fx-echo")
    q["sections"][0]["schema"] = "fx-echo.out"
    q["sections"][1]["schema"] = "fx-echo.nope"
    r, f = ef.beschreibe_generisch(q, "fx-echo")
    assert r["sections"][0] == dict(golden["sections"][0], schema="fx-echo.out")
    assert r["sections"][1] == q["sections"][1]
    assert {x[0] for x in f} >= {"SCHEMA_MISMATCH", "SCHEMA_UNKNOWN"}


def test_a_synthetic_panel_with_labels_a_fader_a_lever_and_an_own_short_is_the_second_golden_file():
    """Scale labels (a knob drawn as select), a fader, a lever, an own `short`, a bare instance of a derived schema: Python gives the golden file, no finding;
    the page server gives the same (panel_generisch.test.mjs)."""
    r, f = ef.beschreibe_generisch(json.loads((DATEN / "panel_synthetisch.json").read_text()), "synth-x")
    assert f == []
    assert r == json.loads((DATEN / "element_beschrieben_synthetisch.json").read_text())
    cs = {c["id"]: c for s in r["sections"] for c in s["controls"]}
    assert (cs["time"]["steps"], cs["time"]["display"]) == (8, "select") and "steps" not in cs["free"] and "steps" not in cs["fb"]
    assert cs["wow"]["short"] == "OWN WOW" and cs["fb"]["role"] == "play"


def test_a_section_role_or_with_that_contradicts_the_machine_file_is_a_finding():
    p = panel_datei("fx-echo")
    p["sections"][0]["role"] = "setup"      # a control of Time is play
    p["sections"][2]["with"] = ["bogus"]
    codes = [(c, s) for c, s, _i, _t in ef.beschreibe_generisch(p, "fx-echo")[1]]
    assert codes.count(("SCHEMA_FIELD", "time")) == 1 and ("SCHEMA_FIELD", "character") in codes
    q = panel_datei("fx-echo")
    q["sections"][0]["controls"][0]["role"] = "setup"       # a section is play when one of its controls is: here none is, so `role: play` contradicts
    q["sections"][0]["controls"][1]["role"] = "setup"
    q["sections"][0]["role"] = "play"
    assert ("SCHEMA_FIELD", "time") in [(c, s) for c, s, _i, _t in ef.beschreibe_generisch(q, "fx-echo")[1]]
    assert ef.beschreibe_generisch(panel_datei("fx-echo"), "fx-echo")[1] == []


def test_the_presets_generated_from_fx_echo_are_pinned():
    """baue_seiten does not write a file for an effect (a file in werk/ would reach the live page); this golden file is what pins its output instead, so a change of a
    schema value (a prio, a role) or of the panel shows here, and `build_pages.py --pruefe` generates the same in memory and reports a description with findings."""
    golden = json.loads((DATEN / "baue_seiten_fx-echo.json").read_text())
    assert bs.dateien_von("fx-echo")["lc3"] == golden["lc3"]
    assert json.loads(bs.launchkey_text("fx-echo")) == golden["launchkey"]
    assert "fx-echo" in bs.generische_effekte() and "synth-mono" not in bs.generische_effekte()
    assert bs.pruefe_generische(bs.generische_effekte()) == 0


def test_pruefe_reports_a_json_only_effect_panel_whose_description_has_findings(monkeypatch, capsys):
    kaputt = panel_datei("fx-echo")
    kaputt["sections"][1]["controls"][0]["bind"] = {"param": "k3"}
    kaputt["sections"][1]["controls"].append(dict(kaputt["sections"][1]["controls"][0], id="extra"))   # a control the schema has no element for
    orig = json.load
    monkeypatch.setattr(bs.json, "load", lambda f: kaputt if str(getattr(f, "name", "")).endswith("fx-echo.json") and "paneele" in str(f.name) else orig(f))
    assert bs.pruefe_generische(["fx-echo"]) == 1
    assert "fx-echo" in capsys.readouterr().out
