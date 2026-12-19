"""The element description fields of the panels of RAWLINE, LOWLINE and TAKT (ADR 046): the builders write them, the source tables stay the source of
truth, the panel without the fields is the panel of before, and the stage counts of the panel, the Python table and the JS table agree."""
import json
import os
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import element_audit as ea  # noqa: E402

sys.path.insert(0, str(ea.MODULAR))
import build_lowline as bau_lowline  # noqa: E402
import build_rawline as bau_rawline  # noqa: E402
import build_bar as bau_takt  # noqa: E402
import element_fields as ef  # noqa: E402

BAUER = {"rawline-stimme": bau_rawline, "lowline-stimme": bau_lowline, "takt-stimme": bau_takt}
GOLDEN = Path(__file__).resolve().parent / "daten"


def panel_datei(voice):
    return json.loads((ea.MODULAR / "paneele" / f"{voice}.json").read_text())


def knoepfe(panel):
    return [c for s in panel["sections"] for c in s["controls"]]


def test_the_committed_panels_are_what_the_builders_write():
    for voice, b in BAUER.items():
        assert (ea.MODULAR / "paneele" / f"{voice}.json").read_text() == json.dumps(b.panel(), indent=1, ensure_ascii=False) + "\n", voice


def test_without_the_fields_the_panel_is_the_panel_of_before():
    """Stripping the fields from the described panel gives the generator output without them, field for field."""
    for voice, b in BAUER.items():
        assert ef.ohne_felder(b.panel()) == b.panel(felder=False), voice
        for c in knoepfe(b.panel(felder=False)):
            assert not set(c) & set(ef.STEUER_FELDER), (voice, c["id"])


def test_only_the_allowed_fields_were_added():
    for voice, b in BAUER.items():
        for c in knoepfe(b.panel()):
            assert {"role"} <= set(c) and (set(c) & set(ef.STEUER_FELDER)) <= set(ef.STEUER_FELDER)
            assert c["role"] in ("play", "setup")
            if "short" in c:
                assert 1 <= len(c["short"]) <= ef.KURZ_MAX and c["role"] == "play"
            if "prio" in c:
                assert c["role"] == "play"
        for s in b.panel()["sections"]:
            assert s["role"] in ("play", "setup")
            assert set(s.get("with", [])) <= {x["id"] for x in b.panel()["sections"]} - {s["id"]}


def test_steps_agree_with_the_python_table_the_js_table_and_the_labels():
    tab = ea.lade_tabellen()
    js, _ = ea.lade_js_tabelle()
    for voice, b in BAUER.items():
        for c in knoepfe(b.panel()):
            nr = int(c["bind"]["param"][1:])
            soll = tab[voice][nr]["stages"]
            if c["type"] == "switch":
                assert c["steps"] == 2, (voice, nr)
                continue
            if "steps" not in c:
                assert not soll, (voice, nr, soll)
                continue
            assert c["steps"] == soll, (voice, nr, c["steps"], soll)
            if voice == "rawline-stimme":
                assert js[nr]["stages"] == c["steps"], (nr, js[nr])
            if c["type"] == "selector":
                assert len(c["options"]) == c["steps"]
            if (c.get("scale") or {}).get("labels"):
                assert len(c["scale"]["labels"]) == c["steps"], (voice, nr)


def test_every_selector_is_drawn_as_a_select_and_the_housing_draw_matches_the_description():
    """display=select exactly where the housing draws a select today (the audit has no DRAW contradiction left)."""
    for voice, b in BAUER.items():
        panel = b.panel()
        js_opt = ea.lade_js_tabelle()[1]
        for el in ea.panel_elemente(panel):
            if el["type"] == "selector":
                assert el["display"] == "select", (voice, el["nr"])
            zeichnet = ea.gehaeuse_zeichnet_select(voice, el, js_opt)
            if zeichnet is not None and el["display"] is not None:
                assert (el["display"] == "select") == zeichnet, (voice, el["nr"])
    for nr in (17, 21):
        c = next(x for x in knoepfe(bau_rawline.panel()) if x["bind"]["param"] == f"k{nr}")
        assert c["display"] == "knob" and c["steps"] in (49, 7)


def test_the_play_role_is_the_launchkey_knobs_and_for_rawline_the_play_program():
    for voice, b in BAUER.items():
        spiel = {int(c["bind"]["param"][1:]) for c in knoepfe(b.panel()) if c["role"] == "play"}
        launchkey = {e["knopf"] for p in json.loads((ea.WERK / "launchkey-mini-mk4" / f"{voice}.json").read_text())["programme"] for e in p["eintraege"]}
        if voice == "rawline-stimme":
            lc3 = json.loads((ea.WERK / "lc3" / f"{voice}.json").read_text())
            # the encoders and, since the box schemas (ADR 047, decision of 2026-12-19), the two buttons of the PLAY program: Wave (k1) and Filter type (k11)
            play = {e["knopf"] for p in lc3["programme"] if p["name"] == "PLAY" for e in p["eintraege"]}
            assert spiel == launchkey | play, voice
        else:
            assert spiel == launchkey, voice
        # prio counts 1..n over the play controls, the Launchkey knobs first in the order of the preset
        prios = sorted(c["prio"] for c in knoepfe(b.panel()) if c["role"] == "play")
        assert prios == list(range(1, len(prios) + 1)), voice


def test_each_knob_number_sits_in_exactly_one_box_and_once():
    for voice, b in BAUER.items():
        nr = [int(c["bind"]["param"][1:]) for c in knoepfe(b.panel())]
        assert len(nr) == len(set(nr)), voice
        ids = [c["id"] for c in knoepfe(b.panel())]
        assert len(ids) == len(set(ids)), voice
        folge = [sid for r in b.panel()["layout"]["rows"] for sid in r]
        assert sorted(folge) == sorted(s["id"] for s in b.panel()["sections"]), voice


def golden_von(panel):
    return [{"knopf": int(c["bind"]["param"][1:]), "box": s["id"], "type": c["type"], "steps": c.get("steps"), "display": c.get("display"),
             "role": c["role"], "prio": c.get("prio"), "default": c["default"]} for s in panel["sections"] for c in s["controls"]]


def test_golden_stage_counts_order_and_defaults_per_voice():
    """A change of a stage count, of the order or of a default must be written into the golden file on purpose (ELEMENT_GOLDEN_SCHREIBEN=1)."""
    for voice, b in BAUER.items():
        pfad = GOLDEN / f"element_golden_{voice}.json"
        ist = golden_von(b.panel())
        if os.environ.get("ELEMENT_GOLDEN_SCHREIBEN") == "1":
            pfad.write_text(json.dumps(ist, indent=1) + "\n")
        assert json.loads(pfad.read_text()) == ist, voice


def test_the_description_tables_moved_into_the_box_schemas():
    """SPIELEN, KURZ and SEKTION_MIT were once appended twice and silently overrode each other; since ADR 047 role, prio, short and `with` live in the
    schemas (`schemas/*.json`), and no module defines the tables any more."""
    import ast
    for name in ("rawline_vorgaben.py", "lowline_vorgaben.py", "build_bar.py"):
        baum = ast.parse((ea.MODULAR / name).read_text())
        namen = [t.id for n in baum.body if isinstance(n, ast.Assign) for t in n.targets if isinstance(t, ast.Name)]
        for tab in ("SPIELEN", "KURZ", "SEKTION_MIT"):
            assert tab not in namen, (name, tab)


# sha256 of the panel files as they stood before ADR 046 (commit 10bccae1e). A later change of a table or a label that is meant to change the panel moves the
# hash: write the new hash here on purpose, the way a golden file is rewritten.
VOR_BESCHREIBUNG = {"rawline-stimme": "4923421b01d94f9ed70a4cfee0d83c9892a27cbe837d9dd99fa532dede676e8a",
                    "lowline-stimme": "96828689af4402d3e8aae7aeafb34dcb539bbe31dfcafdae1ebd3e4de22bd30e",
                    "takt-stimme": "8964fa0a842d7f51962cd3093c58d448f0b9138b890e567f58a42936ac51adef"}


def test_the_panel_without_the_fields_is_byte_identical_to_the_panel_before_the_description():
    import hashlib
    for voice, b in BAUER.items():
        text = json.dumps(ef.ohne_felder(b.panel()), indent=1, ensure_ascii=False) + "\n"
        assert hashlib.sha256(text.encode()).hexdigest() == VOR_BESCHREIBUNG[voice], voice
