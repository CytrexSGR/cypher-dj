# The lights of the S8: the single-byte reports of the offset probe, the card s8_leds.json, the reports built from levels and the
# levels that follow from the state of the bridge. No device.
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import s8_fx  # noqa: E402
import s8_led  # noqa: E402
import s8_lights  # noqa: E402
from s8_fake import Geraet  # noqa: E402

KARTE_PFAD = Path(__file__).resolve().parents[1] / "s8_leds.json"


def test_einzel_bericht_lights_one_byte():
    b = s8_led.einzel_bericht(0x80, 60, 127)
    assert len(b) == 119
    assert b[0] == 0x80
    assert b[60] == 127
    assert b.count(0) == 117


def test_einzel_bericht_mixer_report_length():
    assert len(s8_led.einzel_bericht(0x82, 44, 255)) == 74


@pytest.mark.parametrize("args", [(0x80, 119, 1), (0x80, 0, 1), (0x83, 1, 1), (0x80, 5, 256)])
def test_einzel_bericht_refuses_bad_arguments(args):
    with pytest.raises(ValueError):
        s8_led.einzel_bericht(*args)


def test_probe_offsets_parses_lists_and_ranges():
    assert s8_led.probe_offsets("58,59,60,65-68") == [58, 59, 60, 65, 66, 67, 68]
    assert s8_led.probe_offsets("44-46,45") == [44, 45, 46]


@pytest.mark.parametrize("text", ["", "9-3"])
def test_probe_offsets_refuses_bad_text(text):
    with pytest.raises(ValueError):
        s8_led.probe_offsets(text)


# -- the card and the reports -------------------------------------------------------------------------------------------

def card(deck=None, mixer=None):
    return {"version": 2, "hell": 127, "gedimmt": 20, "deck": deck or {}, "mixer": mixer or {}}


def test_the_repo_card_is_the_lamp_table_measured_at_the_device():
    k = s8_led.lade_karte(KARTE_PFAD)   # 2026-12-23: every byte lit alone, watched by a camera over the S8
    deck, mixer = k["deck"], k["mixer"]
    assert deck["play"] == [60] and deck["cue"] == [59] and deck["sync"] == [57] and deck["shift"] == [56] and deck["flux"] == [53]
    assert [deck[n][0] for n in ("hotcue", "loop", "freeze", "remix", "deck")] == [45, 47, 49, 51, 54]   # white; blue is one higher
    assert deck["loop_ring"] == [65, 66, 67, 68] and [deck[n] for n in ("fx_select", "back", "capture", "edit")] == [[25], [38], [39], [40]]
    assert [deck[f"fx_{n}"][0] for n in range(1, 5)] == [26, 27, 28, 29] and [deck[f"on_{n}"][0] for n in range(1, 5)] == [41, 42, 43, 44]
    assert [mixer[f"fx_{u}_{c}"][0] for c in "cabd" for u in (1, 2)] == [45, 46, 47, 48, 51, 52, 53, 54]   # 49 and 50 are GLOBAL S and Q
    used = [o for offsets in deck.values() for o in offsets]
    assert len(used) == len(set(used))


@pytest.mark.parametrize("bad", [
    {"version": 1}, {"version": 2}, {"version": 2, "hell": 1, "gedimmt": 1, "deck": {"play": [3]}, "mixer": {}},
    {"version": 2, "hell": 1, "gedimmt": 1, "deck": {"play": [119]}, "mixer": {}},
    {"version": 2, "hell": 1, "gedimmt": 1, "deck": {}, "mixer": {"fx_1_a": [74]}}])
def test_lade_karte_refuses_a_foreign_version_a_missing_key_or_an_offset_outside_the_report(tmp_path, bad):
    p = tmp_path / "k.json"
    p.write_text(json.dumps(bad))
    with pytest.raises(ValueError):
        s8_led.lade_karte(p)


def test_pads_are_set_in_the_deck_colour():
    f = s8_led.deck_report(0x80, {1, 3}, None, {}, card())
    assert len(f) == 119 and f[0] == 0x80
    assert f[1:4] == bytes((0, 190, 220))
    assert f[4:7] == bytes((0, 11, 13))
    assert f[7:10] == bytes((0, 190, 220))


def test_pad_colours_replace_the_deck_colour():
    colours = [(n, 0, 0) for n in range(1, 9)]
    f = s8_led.deck_report(0x81, set(), colours, {}, card())
    assert [f[1 + 3 * p] for p in range(8)] == list(range(1, 9))


def test_buttons_are_bright_dim_or_dark_and_only_where_the_card_names_them():
    k = card({"play": [60], "cue": [59], "sync": [57, 58]})
    f = s8_led.deck_report(0x80, set(), None, {"play": True, "cue": False, "sync": None, "flux": True}, k)
    assert f[60] == 127 and f[59] == 20 and f[57] == f[58] == 0
    assert sum(f[25:]) == 147, "nothing beside the named bytes"
    assert s8_led.deck_report(0x80, set(), None, {"play": True}, None)[25:] == bytes(94)


def test_the_mixer_report_has_its_own_offsets():
    f = s8_led.mixer_report({"fx_1_a": True, "fx_2_a": False}, card(mixer={"fx_1_a": [47], "fx_2_a": [48]}))
    assert len(f) == 74 and f[0] == 0x82 and f[47] == 127 and f[48] == 20 and sum(f[1:]) == 147


# -- levels from the state of the bridge --------------------------------------------------------------------------------

SESSION = {"container": [{"typ": t} for t in ("track", "track", "track", "track", "seq", "maschine", "stems", "leer")]}


def desk():
    g = Geraet()
    g.b.stand["session"] = SESSION
    g.b.stand["lage"] = {"decks": [{"deck": 1, "status": 2, "loop": None}, {"deck": 2, "status": 1, "loop": {"laenge": 4}}]}
    g.fx_state = ({1: dict(s8_fx.DEFAULT), 2: dict(s8_fx.DEFAULT, an=1)}, {1: {"deck/1"}, 2: {"deck/2"}})
    return g


def test_play_cue_and_loop_follow_the_deck_of_the_side():
    g = desk()
    left, right = s8_lights.key_levels(g.b, 1), s8_lights.key_levels(g.b, 2)
    assert (left["play"], right["play"]) == (True, False)
    assert (left["loop"], left["loop_ring"], right["loop"], right["loop_ring"]) == (False, False, True, True)
    assert left["cue"] is False


def test_a_unit_on_an_empty_place_keeps_its_key_dim():
    g = desk()
    g.fx_state = ({1: dict(s8_fx.DEFAULT, an=1), 2: dict(s8_fx.DEFAULT, an=1)}, {1: {"place/8"}, 2: {"master"}})
    assert s8_lights.key_levels(g.b, 1)["fx_1"] is False and s8_lights.key_levels(g.b, 2)["fx_1"] is True


def test_the_play_light_blinks_while_the_start_waits_for_the_one(monkeypatch):
    g = desk()
    g.b.keys.waiting[2] = g.b.jetzt() + 10
    seen = []
    for now in (100.0, 100.25):
        monkeypatch.setattr(s8_lights.time, "time", lambda now=now: now)
        seen.append(s8_lights.key_levels(g.b, 2)["play"])
    assert seen == [True, False]


def test_sync_shift_flux_and_the_held_keys():
    g = desk()
    g.b.keys.sync[1] = True
    g.b.keys.shift[1] = True
    levels = s8_lights.key_levels(g.b, 1)
    assert levels["sync"] is True and levels["shift"] is True and levels["flux"] is False and levels["remix"] is False
    g.tasten()
    g.tasten("left_remix")
    g.tasten("left_remix", "left_fx_select")
    levels = s8_lights.key_levels(g.b, 1)
    assert levels["remix"] is True and levels["fx_select"] is True


def test_the_screen_keys_show_the_shown_place():
    g = desk()
    g.druecke("left_screen_right_2")   # F
    levels = s8_lights.key_levels(g.b, 1)
    assert levels["screen_right_2"] is True and levels["screen_left_1"] is False
    assert levels["hotcue"] is True and levels["back"] is True, "they lead back to the deck"
    g.druecke("left_back")
    levels = s8_lights.key_levels(g.b, 1)
    assert levels["screen_left_1"] is True and levels["back"] is None and levels["hotcue"] is False


def test_the_fx_keys_show_the_unit_and_in_the_loop_player_the_layer():
    g = desk()
    left, right = s8_lights.key_levels(g.b, 1), s8_lights.key_levels(g.b, 2)
    assert (left["fx_1"], left["fx_2"], left["fx_3"], left["fx_4"]) == (False, True, False, False), "the fourth: the held throw"
    assert (right["fx_1"], right["fx_3"]) == (True, None), "a unit that is on has no 1 BAR"
    g.druecke("left_deck")
    layers = s8_lights.key_levels(g.b, 1)
    assert [layers[f"fx_{n}"] for n in range(1, 5)] == [True, False, False, False] and layers["deck"] is True


def test_the_on_keys_are_lit_for_the_stems_that_sound():
    g = desk()
    g.b.keys.set_mute(1, 2, True)
    levels = s8_lights.key_levels(g.b, 1)
    assert [levels[f"on_{n}"] for n in range(1, 5)] == [True, False, True, True], "dim: muted, a press brings it back"


def test_without_a_state_of_the_units_the_fx_keys_are_dark():
    g = desk()
    g.fx_state = None
    levels = s8_lights.key_levels(g.b, 1)
    assert [levels[f"fx_{n}"] for n in range(1, 5)] == [None] * 3 + [False], "the throw key needs no FX unit"
    assert s8_lights.mixer_levels(g.b) == {}


def test_the_mixer_fx_keys_show_which_channel_a_unit_takes():
    levels = s8_lights.mixer_levels(desk().b)
    assert levels["fx_1_a"] is True and levels["fx_2_a"] is False and levels["fx_2_b"] is True and levels["fx_1_d"] is False
