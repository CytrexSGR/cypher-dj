"""The box schema library (ADR 047): inheritance, errors, every box of the three pattern voices is an instance of a schema, the family colours."""
import itertools
import json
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
import pytest  # noqa: E402
import schema_library as sb  # noqa: E402

BAUER = {"rawline-stimme": bau_rawline, "lowline-stimme": bau_lowline, "takt-stimme": bau_takt}
E_ = {"label": "{box} x", "kind": "continuous", "note": "n"}


def schreibe(ordner, name, d):
    (ordner / f"{name}.json").write_text(json.dumps(d))


def mini(tmp_path, abgeleitet, boxen=None, basis=None):
    schreibe(tmp_path, "b", basis or {"id": "b", "title": "B", "colour": [1, 2, 3], "elements": {"x": E_, "y": dict(E_, label="Y")}})
    schreibe(tmp_path, "m", {"machine": "m", "schemas": abgeleitet, "boxes": boxen or {}})
    return tmp_path


# ---- inheritance ---------------------------------------------------------------------------------------------------------------------------------------
def test_a_derived_schema_overrides_adds_and_hides_without_copying_the_base(tmp_path):
    ordner = mini(tmp_path, {"m.a": {"extends": "b", "prefix": "p_", "box": "Box", "hide": ["y"], "override": {"x": {"role": "play", "prio": 3, "short": "X"}},
                                      "add": {"z": dict(E_, label="Z")}}}, {"s": {"schema": "m.a"}})
    b = sb.Bibliothek.lade(ordner)
    r = b.box("m", "s").schema
    assert list(r.elemente) == ["x", "z"] and r.familie == "b" and r.farbe == [1, 2, 3]
    assert r.elemente["x"]["knob_id"] == "p_x" and r.elemente["x"]["label"] == "Box x" and r.elemente["x"]["prio"] == 3
    assert list(b.schema("b").elemente) == ["x", "y"], "the base is not changed by the derived schema"


def test_an_instance_overrides_prefix_box_word_and_an_element(tmp_path):
    ordner = mini(tmp_path, {"m.a": {"extends": "b"}}, {"one": {"schema": "m.a", "prefix": "o_", "box": "One", "override": {"y": {"label": "Why"}}},
                                                       "two": {"schema": "m.a", "prefix": "t_", "box": "Two", "hide": ["y"]}})
    b = sb.Bibliothek.lade(ordner)
    assert [e["knob_id"] for e in b.box("m", "one").schema.elemente.values()] == ["o_x", "o_y"]
    assert b.box("m", "one").element("o_y")["label"] == "Why" and b.box("m", "one").element("o_x")["label"] == "One x"
    assert list(b.box("m", "two").schema.elemente) == ["x"] and b.box("m", "two").element("t_y") is None


def test_the_family_is_the_nearest_ancestor_with_a_colour(tmp_path):
    ordner = mini(tmp_path, {"m.a": {"extends": "b"}, "m.c": {"extends": "m.a"}, "m.d": {"extends": "m.c", "colour": [9, 9, 9]}})
    b = sb.Bibliothek.lade(ordner)
    assert b.schema("m.c").familie == "b" and b.schema("m.d").familie == "m.d" and b.schema("m.d").farbe == [9, 9, 9]


def test_the_loader_refuses_an_unknown_base_a_missing_override_a_cycle_and_a_double_element(tmp_path):
    with pytest.raises(sb.SchemaFehler, match="unknown base schema 'nope'"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "nope"}}))
    with pytest.raises(sb.SchemaFehler, match="override of missing element 'q'"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "b", "override": {"q": {"role": "setup"}}}}))
    with pytest.raises(sb.SchemaFehler, match="hide of missing element 'q'"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "b", "hide": ["q"]}}))
    with pytest.raises(sb.SchemaFehler, match="already exists"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "b", "add": {"x": E_}}}))
    with pytest.raises(sb.SchemaFehler, match="cycle: m.a -> m.b -> m.a"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "m.b"}, "m.b": {"extends": "m.a"}}))


def test_the_loader_refuses_a_bad_element_a_bad_box_and_a_double_knob(tmp_path):
    with pytest.raises(sb.SchemaFehler, match="unknown field"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "b", "override": {"x": {"colur": 1}}}}))
    bib = sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "b"}}, {"s": {"schema": "m.a", "box": "B"}}))
    with pytest.raises(sb.SchemaFehler, match="has no schema"):
        bib.box("m", "t")
    with pytest.raises(sb.SchemaFehler, match="needs a prio"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "b", "box": "B", "override": {"x": {"role": "play"}}}}, {"s": {"schema": "m.a"}}))
    with pytest.raises(sb.SchemaFehler, match="same knob id"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "b", "override": {"y": {"suffix": "x"}}}}, {"s": {"schema": "m.a"}}))
    with pytest.raises(sb.SchemaFehler, match="musical note"):
        sb.Bibliothek.lade(mini(tmp_path, {"m.a": {"extends": "b"}}, basis={"id": "b", "colour": [1, 1, 1], "elements": {"x": {"label": "X", "kind": "continuous"}}}))


# ---- the shipped library --------------------------------------------------------------------------------------------------------------------------------
def test_the_shipped_library_loads_and_its_index_is_current():
    b = sb.bibliothek()
    assert (sb.SCHEMAS / "index.json").read_text() == sb.index_text(b), "run `python3 schema_library.py --index`"
    assert sorted(b.maschinen) == ["fx-echo", "lowline", "rawline", "takt"]


def test_every_section_of_every_panel_is_an_instance_of_a_schema_and_every_element_has_a_template():
    b = sb.bibliothek()
    for voice, bau in BAUER.items():
        panel = bau.panel()
        assert sorted(b.sektionen(voice.split("-")[0])) == sorted(s["id"] for s in panel["sections"]), voice
        tab = ea.lade_tabellen()[voice]
        for s in panel["sections"]:
            assert s["schema"] == b.box(voice.split("-")[0], s["id"]).schema.id, (voice, s["id"])
            box = b.box(voice.split("-")[0], s["id"])
            for c in s["controls"]:
                nr = int(c["bind"]["param"][1:])
                assert box.element(tab[nr]["id"]) is not None, (voice, s["id"], nr)
        gebunden = {tab[int(c["bind"]["param"][1:])]["id"] for s in panel["sections"] for c in s["controls"]}
        for s in panel["sections"]:
            box = b.box(voice.split("-")[0], s["id"])
            assert {e["knob_id"] for e in box.schema.elemente.values()} <= gebunden, (voice, s["id"], "a schema element that no control binds")


def test_the_auditor_has_no_schema_finding_for_the_shipped_panels():
    assert [x for x in ea.audit() if x["code"].startswith("SCHEMA_")] == []


def test_the_auditor_finds_a_section_without_schema_an_unknown_schema_and_an_element_not_in_the_schema():
    panel = bau_rawline.panel()
    kaputt = json.loads(json.dumps(panel))
    del kaputt["sections"][0]["schema"]                       # filter: no schema
    kaputt["sections"][1]["schema"] = "rawline.nope"          # huelle: unknown
    kaputt["sections"][3]["schema"] = "rawline.filter"        # ton: the library says rawline.tone
    kaputt["sections"][2]["controls"].append(dict(kaputt["sections"][4]["controls"][0], id="c99"))   # output gets the echo time
    codes = {(x["code"], x["knopf"]) for x in ea.audit(panels={"rawline-stimme": kaputt}) if x["voice"] == "RAWLINE" and x["code"].startswith("SCHEMA_")}
    assert {c for c, _ in codes} == {"SCHEMA_NONE", "SCHEMA_UNKNOWN", "SCHEMA_MISMATCH", "SCHEMA_ELEMENT"}, codes
    assert ("SCHEMA_ELEMENT", 28) in codes


def test_the_builder_refuses_an_element_that_disagrees_with_the_knob_table():
    panel = bau_lowline._panel()
    panel["sections"][1]["controls"][0]["label"] = "Cut"      # the filter schema says Cutoff
    with pytest.raises(sb.SchemaFehler, match="disagrees with the knob table"):
        ef.beschreibe_panel(panel, "lowline", {n: z[1] for n, z in bau_lowline.V.KNOEPFE_NR.items()})
    panel = bau_lowline._panel()
    panel["sections"][1]["controls"].append(dict(panel["sections"][0]["controls"][0], id="c1"))   # k7 wave in the filter box
    with pytest.raises(sb.SchemaFehler, match="has no such element"):
        ef.beschreibe_panel(panel, "lowline", {n: z[1] for n, z in bau_lowline.V.KNOEPFE_NR.items()})


def test_prio_runs_1_to_n_over_the_play_elements_of_a_machine_and_a_short_label_is_a_play_label():
    b = sb.bibliothek()
    for m in b.maschinen:
        prios, kurz = [], []
        for s in b.sektionen(m):
            for e in b.box(m, s).schema.elemente.values():
                if e.get("role") == "play":
                    prios.append(e["prio"])
                    if "short" in e:
                        kurz.append(e["short"])
                else:
                    assert "prio" not in e and "short" not in e
        assert sorted(prios) == list(range(1, len(prios) + 1)), m
        assert len(set(kurz)) == len(kurz) and all(len(k) <= sb.KURZ_MAX for k in kurz), m


def test_decisions_of_2026_12_19_play_wave_and_filter_type_on_rawline_and_display_knobs_on_lowline_mod():
    b = sb.bibliothek()
    assert b.box("rawline", "ton").element("wave")["role"] == "play" and b.box("rawline", "filter").element("filter_type")["role"] == "play"
    panel = {c["bind"]["param"]: c for s in bau_lowline.panel()["sections"] for c in s["controls"]}
    assert panel["k20"]["display"] == "knob" and panel["k21"]["display"] == "knob"        # Mod shape and Mod division stay on the encoders
    assert b.box("lowline", "mod").element("mod_shape")["display"] == "knob" and b.box("rawline", "mod1").element("mod1_shape")["display"] == "select"


def test_the_notes_say_something_musical():
    b = sb.bibliothek()
    for sid in b.basen:
        for e in b.schema(sid).elemente.values():
            assert len(e["note"]) >= 20 and e["note"][0].isupper(), (sid, e["key"])


# ---- colours -------------------------------------------------------------------------------------------------------------------------------------------
def abstand(a, b):
    return max(abs(x - y) for x, y in zip(a, b))


def test_every_family_has_one_fixed_colour_and_the_colours_are_far_apart():
    fam = sb.bibliothek().familien()
    assert len(fam) == 17
    for f in fam.values():
        assert len(f["colour"]) == 3 and all(0 <= c <= 127 for c in f["colour"])
    for (a, fa), (c, fc) in itertools.combinations(fam.items(), 2):
        assert fa["colour"] != fc["colour"], (a, c)
    # the shades of one family stay clear of every other family colour as well
    alle = [(f"{n}#{i}", sb.farbe_schattiert(f["colour"], i)) for n, f in fam.items() for i in range(len(sb.SHADES))]
    for (a, ca), (c, cc) in itertools.combinations(alle, 2):
        assert ca != cc or a.split("#")[0] == c.split("#")[0], (a, c)


def test_families_that_meet_in_one_controller_program_are_told_apart():
    """The programs of the Launch Control 3: every pair of different families in one program is at least 51 apart in one colour channel (a 3rd of the
    scale), so two neighbouring boxes never look alike on the device."""
    b = sb.bibliothek()
    fam = b.familien()
    for voice, bau in BAUER.items():
        m = voice.split("-")[0]
        sek_von = {int(c["bind"]["param"][1:]): s["id"] for s in bau.panel()["sections"] for c in s["controls"]}
        lc3 = json.loads((ea.WERK / "lc3" / f"{voice}.json").read_text())
        for p in lc3["programme"]:
            fams = {b.box(m, sek_von[e["knopf"]]).familie for e in p["eintraege"] if e["knopf"] in sek_von}
            for x, y in itertools.combinations(sorted(fams), 2):
                assert abstand(fam[x]["colour"], fam[y]["colour"]) >= 51, (voice, p["name"], x, y)


def test_boxes_in_one_controller_program_never_look_alike_shades_included():
    """The shade of a box is the rank among its family in the panel (varianten). In every Launch Control 3 program of the three voices every pair of
    boxes, also two of one family, differs by at least 32 in one channel of the colour the LED shows (the darkest shade of a family sits 32 under the
    half shade at best: the least the factors 0.5 and 0.25 give)."""
    b = sb.bibliothek()
    fam = b.familien()
    for voice, bau in BAUER.items():
        m = voice.split("-")[0]
        sektionen = [s["id"] for s in bau.panel()["sections"]]
        var = b.varianten(m, sektionen)
        sek_von = {int(c["bind"]["param"][1:]): s["id"] for s in bau.panel()["sections"] for c in s["controls"]}
        lc3 = json.loads((ea.WERK / "lc3" / f"{voice}.json").read_text())
        for p in lc3["programme"]:
            sek = {sek_von[e["knopf"]] for e in p["eintraege"] if e["knopf"] in sek_von}
            farben = {s: sb.farbe_schattiert(fam[b.box(m, s).familie]["colour"], var[s]) for s in sek}
            for x, y in itertools.combinations(sorted(sek), 2):
                assert abstand(farben[x], farben[y]) >= 32, (voice, p["name"], x, y, farben[x], farben[y])


def test_shade_ranks_follow_the_panel_order_per_family():
    b = sb.bibliothek()
    sek = [s["id"] for s in bau_rawline.panel()["sections"]]
    var = b.varianten("rawline", sek)
    assert sorted(set(var.values()))[0] == 0 and all(v < len(sb.SHADES) for v in var.values()), "no family has more boxes than shades in the shipped voices"
    for f in {b.box("rawline", s).familie for s in sek}:
        mit = [s for s in sek if b.box("rawline", s).familie == f]
        assert [var[s] for s in mit] == list(range(len(mit))), f
    assert var["mod1"] == 0 and var["mod2"] == 1


def test_the_shade_rule_darkens_the_second_and_third_box_of_a_family():
    assert sb.SHADES == (1.0, 0.5, 0.25)
    assert sb.farbe_schattiert([127, 0, 51], 0) == [127, 0, 51]
    assert sb.farbe_schattiert([127, 0, 51], 1) == [64, 0, 26]
    assert sb.farbe_schattiert([127, 0, 51], 2) == [32, 0, 13]
    assert sb.farbe_schattiert([127, 0, 51], 7) == [32, 0, 13], "a fourth box takes the darkest shade"


def test_the_page_server_shades_like_the_python_loader():
    """One palette, one rule: areas/learn/box_farbe.ts (what GET /lernen sends) gives the same colours as farbe_schattiert for every family and shade."""
    import json
    import shutil
    import subprocess
    if shutil.which("node") is None:
        pytest.skip("no node")
    ui = Path(__file__).resolve().parents[2] / "ui"
    js = ("import { schattiert, schemaIndex } from './areas/learn/box_farbe.ts';"
          "const i = schemaIndex(); const aus = {};"
          "for (const [f, d] of Object.entries(i.families)) aus[f] = i.shades.map((_, v) => schattiert(d.colour, v, i.shades));"
          "console.log(JSON.stringify({ shades: i.shades, farben: aus }));")
    r = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ui, capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    d = json.loads(r.stdout)
    bib = sb.bibliothek()
    assert d["shades"] == list(sb.SHADES)
    for fam, colour in bib.familien().items():
        rgb = colour["colour"] if isinstance(colour, dict) else colour
        for v in range(len(sb.SHADES)):
            assert d["farben"][fam][v] == list(sb.farbe_schattiert(rgb, v)), (fam, v)


def test_every_control_of_the_described_panels_carries_the_note_of_its_schema_element():
    """The note is how an agent learns what an element does musically: it travels with the panel (GET /graphen/panel, the hand tool `graphen`)."""
    for voice, bau in BAUER.items():
        for s in bau.panel()["sections"]:
            for c in s["controls"]:
                assert isinstance(c.get("note"), str) and 20 <= len(c["note"]) <= 160, (voice, c["id"])
        assert all("note" not in c for s in bau.panel(felder=False)["sections"] for c in s["controls"]), voice
