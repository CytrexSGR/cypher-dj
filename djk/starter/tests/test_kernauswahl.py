"""Core selection: roles, ranking by measurement and the pick of a second, different sound (no renders)."""
from __future__ import annotations

from starter import kernauswahl as k


def preset(pid, art, unter, genre, graph="g"):
    return {"id": pid, "slug": pid, "name": pid, "graph": graph, "werte": {}, "stifte": None, "rolle": k.rolle_von({"art": art, "unterart": unter}),
            "beschreibung": {"art": art, "unterart": unter, "genre": genre}}


def klang(pid, f0=None, datei_s=1.0, ok=True, kind="bass"):
    m = {"rms_dbfs": -12.0}
    if f0:
        m["f0_match"] = f0
    return {"kind": kind, "checks": [{"id": "finite", "pass": ok}], "measured": m, "length": {"file_s": datei_s}}


def test_roles_follow_the_matrix_columns():
    assert k.rolle_von({"art": "drums", "unterart": "kit"}) == "drumkit"
    assert k.rolle_von({"art": "drums", "unterart": "kick"}) is None
    assert k.rolle_von({"art": "pluck", "unterart": "synth"}) == "keys"
    assert k.rolle_von({"art": "keys", "unterart": "bell"}) is None
    assert k.rolle_von({"art": "fx", "unterart": "vocal"}) is None
    assert k.rolle_von({"art": "percussion", "unterart": "conga"}) == "perc"


def test_exact_fundamental_beats_octave_fallback_and_a_failed_sound_is_never_chosen():
    p = {x["id"]: x for x in [preset("exact", "bass", "sub", ["techno"]), preset("octave", "bass", "sub", ["techno"]),
                              preset("broken", "bass", "sub", ["techno"]), preset("late", "bass", "acid", ["minimal", "techno"])]}
    je = {"exact": [klang("exact", "exact")], "octave": [klang("octave", "octave")], "broken": [klang("broken", "exact", ok=False)],
          "late": [klang("late", "exact")]}
    wahl = k.waehle(p, je, set(), {})
    ids = [e["id"] for e in wahl["techno"]["bass"]]
    assert ids[0] == "exact" and "broken" not in ids and "octave" not in ids[:1]
    assert wahl["trance"]["bass"] == []  # no preset names a trance genre


def test_second_pick_differs_in_sub_kind_and_long_tails_rank_lower():
    p = {x["id"]: x for x in [preset("a", "fx", "riser", ["house"]), preset("b", "fx", "riser", ["house"]), preset("c", "fx", "impact", ["house"])]}
    je = {"a": [klang("a", kind="fx", datei_s=9.0)], "b": [klang("b", kind="fx", datei_s=9.1)], "c": [klang("c", kind="fx", datei_s=14.0)]}
    wahl = k.waehle(p, je, set(), {})
    ids = [e["id"] for e in wahl["house"]["fx"]]
    assert ids == ["a", "c"]  # b is a second riser, c an impact with a long tail: the sub-kind wins over the tail


def test_kits_use_the_measurement_given_and_skip_unrenderable_ones():
    p = {x["id"]: x for x in [preset("k1", "drums", "kit", ["trance"], "drums-909"), preset("k2", "drums", "kit", ["progressive"], "drums-808"),
                              preset("k3", "drums", "kit", ["trance"], "drums-909")]}
    cache = {("k1", "trance"): {"score": 0.0}, ("k2", "trance"): {"score": 0.0}, ("k3", "trance"): None}
    wahl = k.waehle(p, {}, set(), cache)
    assert [e["id"] for e in wahl["trance"]["drumkit"]] == ["k1", "k2"]
