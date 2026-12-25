"""The effect panels and the built-in inserts as instances of box schemas (ADR 051).

Every `paneele/fx-*.json` panel is described with JSON only (a machine file `schemas/<graph>.json` and a `schema` on every section); the built-in insert kinds
have one machine each (`schemas/ins-<kind>.json`) whose elements bind to the rows of `docs/interfaces/insert_module.json`. The three new families keep their
colours apart from every other family colour and from the colour the sister session reserved.
"""
import itertools
import json
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parents[2] / "instruments" / "modular_dsp"
REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(HIER))
sys.path.insert(0, str(HIER.parent.parent / "tools"))

import element_audit as ea          # noqa: E402
import element_fields as ef         # noqa: E402
import schema_library as sb      # noqa: E402

FX = sorted(p.stem for p in (HIER / "paneele").glob("fx-*.json"))
NEUE_FAMILIEN = ("dynamics", "pitch", "stereo")


def panel(graph):
    return json.loads((HIER / "paneele" / f"{graph}.json").read_text())


def gebunden(s):
    return [c for c in s["controls"] if isinstance(c.get("bind"), dict) and isinstance(c["bind"].get("param"), str)]


def test_every_effect_panel_is_described_by_a_machine_and_every_section_names_its_schema():
    b = sb.bibliothek()
    assert len(FX) == json.loads((HIER.parents[1] / "tests" / "zaehlstaende.json").read_text())["fx_panels"]
    for g in FX:
        p = panel(g)
        assert g in b.maschinen, g
        assert sorted(b.sektionen(g)) == sorted(s["id"] for s in p["sections"]), g
        for s in p["sections"]:
            assert s.get("schema") == b.box(g, s["id"]).schema.id, (g, s["id"])


def test_every_bound_control_of_every_effect_panel_has_an_element_and_the_description_has_no_finding():
    b = sb.bibliothek()
    for g in FX:
        p = panel(g)
        beschrieben, probleme = ef.beschreibe_generisch(p, g, b)
        assert probleme == [], (g, probleme[:2])
        for s in beschrieben["sections"]:
            for c in gebunden(s):
                assert c.get("role") in ("play", "setup") and len(c.get("note", "")) >= 20, (g, c["id"])
    assert [x for x in ea.audit_generisch() if x["klasse"] == "contradiction"] == []


def test_the_effect_panels_play_roles_are_a_small_numbered_set_with_short_labels():
    """At most eight play knobs (the Launchkey has eight), a prio on every play control, a device label of 12 characters at most and none twice in one panel."""
    b = sb.bibliothek()
    ohne_knopf = []
    for g in FX:
        beschrieben, _ = ef.beschreibe_generisch(panel(g), g, b)
        cs = [c for s in beschrieben["sections"] for c in gebunden(s)]
        spiel = [c for c in cs if c["role"] == "play"]
        knoepfe = [c for c in spiel if c["type"] in ("knob", "fader")]
        assert len(knoepfe) <= 8, g
        assert all(isinstance(c.get("prio"), int) and 1 <= len(c.get("short", "")) <= sb.KURZ_MAX for c in spiel), g
        assert len({c["short"] for c in spiel}) == len(spiel), g
        if not spiel:
            ohne_knopf.append(g)
    assert ohne_knopf == ["fx-bandecho", "fx-filter-regler"], "only a panel without a hand control has no play element"


def test_a_stepped_control_of_an_effect_panel_keeps_its_stage_count_and_a_switch_has_two():
    b = sb.bibliothek()
    for g in FX:
        beschrieben, _ = ef.beschreibe_generisch(panel(g), g, b)
        for s in beschrieben["sections"]:
            for c in gebunden(s):
                if c["type"] == "selector":
                    assert (c["steps"], c["display"]) == (len(c["options"]), "select"), (g, c["id"])
                elif c["type"] == "switch":
                    assert c["steps"] == 2, (g, c["id"])


def test_the_three_new_families_are_far_from_every_other_colour_and_from_the_reserved_one():
    fam = sb.bibliothek().familien()
    for n in NEUE_FAMILIEN:
        assert n in fam, n
        andere = {k: v for k, v in fam.items() if k != n}
        nah = sb.naechste_farben(fam[n]["colour"], andere, 1)[0]
        assert nah[0] >= 51, (n, nah)                      # a third of the scale from every other family colour and shade
        assert sb.abstand(fam[n]["colour"], [127, 51, 127]) >= 51, n
    for a, c in itertools.combinations(NEUE_FAMILIEN, 2):
        assert sb.abstand(fam[a]["colour"], fam[c]["colour"]) >= 51, (a, c)


def test_the_families_a_panel_meets_are_told_apart_as_far_as_the_scale_allows():
    """Two different families on one effect panel are at least 51 apart in one colour channel (a third of the scale), so neighbouring boxes never look alike on
    the device. The one pair below that, character and output on fx-echo, is the ADR 047 proof panel and is pinned as it was."""
    b = sb.bibliothek()
    fam = b.familien()
    nah = set()
    for g in FX:
        familien = {b.box(g, s).familie for s in b.sektionen(g)}
        for x, y in itertools.combinations(sorted(familien), 2):
            if sb.abstand(fam[x]["colour"], fam[y]["colour"]) < 51:
                nah.add((g, x, y))
    assert nah == {("fx-echo", "character", "output")}, sorted(nah)


def test_the_shipped_effect_machines_cover_every_family_the_table_names():
    b = sb.bibliothek()
    benutzt = {b.box(g, s).familie for g in FX for s in b.sektionen(g)}
    assert benutzt <= set(b.familien())
    assert set(NEUE_FAMILIEN) <= benutzt, "each new family is used by at least one effect panel"


def test_the_element_index_the_page_server_reads_has_every_effect_box():
    el = json.loads((sb.SCHEMAS / "elemente.json").read_text())
    for g in FX:
        assert g in el["machines"], g
        for sid, box in el["machines"][g].items():
            assert box["schema"] and isinstance(box["elements"], list), (g, sid)


def test_a_step_grid_needs_one_stepped_element_in_every_column():
    b = sb.bibliothek()
    p = panel("fx-mangler")
    assert ef.beschreibe_generisch(p, "fx-mangler", b)[1] == []
    lane = next(s for s in p["sections"] if s["id"] == "lanesec")
    assert "stepgrid" in lane
    knoepfe = next(s for s in p["sections"] if s["id"] == "main")
    knoepfe["stepgrid"] = {}   # a section of different elements is no grid
    assert [x[0] for x in ef.beschreibe_generisch(p, "fx-mangler", b)[1]] == ["SCHEMA_DISAGREE"]


# ---- the built-in insert kinds -------------------------------------------------------------------------------------------------------------------------

def insert_zeilen():
    """{kind: [row field, ...]} of every kind of docs/interfaces/insert_module.json that has a row table; the Baukasten stage (graph panels) and the rack are not here."""
    vertrag = json.loads((REPO / "docs" / "interfaces" / "insert_module.json").read_text())
    aus = {}
    for a in vertrag["arten"]:
        if not a.get("tabelle") or a["art"] in ("bk", "rack"):
            continue
        zeilen = [p["name"] for p in a.get("parameter", [])]
        for g in a.get("gruppen", []):
            zeilen += [f"{g['name']}{n}/{p['name']}" for n in range(1, g["anzahl"] + 1) for p in g["parameter"]]
        zeilen += [p["name"] for p in a.get("parameter_nach", [])]
        aus[a["art"]] = zeilen
    return aus


def test_every_row_of_every_insert_kind_is_one_element_of_its_machine():
    b = sb.bibliothek()
    zeilen = insert_zeilen()
    assert sorted(zeilen) == ["bild", "eq", "gate", "host", "komp", "lim", "mb", "saett", "trans", "utility"]
    for art, soll in zeilen.items():
        el = [e["knob_id"] for s in b.sektionen(f"ins-{art}") for e in b.box(f"ins-{art}", s).schema.elemente.values()]
        assert sorted(el) == sorted(soll), (art, sorted(set(el) ^ set(soll)))


def test_insert_boxes_have_a_family_a_note_and_play_knobs_for_the_launchkey():
    b = sb.bibliothek()
    for art in insert_zeilen():
        spielen = []
        for s in b.sektionen(f"ins-{art}"):
            box = b.box(f"ins-{art}", s)
            assert box.schema.familie in b.familien(), (art, s)
            for e in box.schema.elemente.values():
                assert 20 <= len(e["note"]) <= 160 and e["note"][0].isupper(), (art, s, e["knob_id"])
                if e.get("role") == "play":
                    spielen.append(e)
        assert len(spielen) <= 8, (art, "the Launchkey has 8 knobs")
        assert sorted(e["prio"] for e in spielen) == list(range(1, len(spielen) + 1)), art
        assert len({e["short"] for e in spielen}) == len(spielen) and all(len(e["short"]) <= 12 for e in spielen), art


def test_families_meeting_in_one_insert_stage_are_at_least_51_apart():
    b = sb.bibliothek()
    fam = b.familien()
    for art in insert_zeilen():
        f = sorted({b.box(f"ins-{art}", s).schema.familie for s in b.sektionen(f"ins-{art}")})
        for x, y in itertools.combinations(f, 2):
            assert sb.abstand(fam[x]["colour"], fam[y]["colour"]) >= 51, (art, x, y)


def test_insert_band_boxes_of_one_family_are_told_apart_by_shade_not_by_a_new_family():
    b = sb.bibliothek()
    assert [b.box("ins-eq", s).schema.familie for s in b.sektionen("ins-eq")][:8] == ["eq"] * 8
    assert [b.box("ins-mb", s).schema.familie for s in b.sektionen("ins-mb")][1:4] == ["dynamics"] * 3
