# Tests of belegung: the controls the bridge handles in code, published as bruecke.json for the register.
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import assignment as belegung  # noqa: E402


def alt_faengt_ab(kanal, note):
    """Copy of the condition that stood in pult_bruecke.s8_tasten before belegung.faengt_ab."""
    shift = {13: True, 14: True}
    return kanal in shift and (20 <= note <= 27 or note in (15, 40))  # note 19 (DECK) joined with the loops view (C1)


def test_belegung_has_337_entries_with_the_contract_fields():
    b = belegung.belegung()
    assert len(b) == 337
    assert {e["geraet"] for e in b} == {"s8", "apc20", "mk2"}
    assert [sum(1 for e in b if e["geraet"] == g) for g in ("s8", "apc20", "mk2")] == [277, 12, 48]
    assert len({(e["geraet"], e["quelle"]) for e in b}) == len(b)
    for e in b:
        assert set(e) == {"geraet", "quelle", "ziel", "art", "weg"}
        assert e["art"] in ("taste", "absolut", "relativ", "beruehrung")
        assert e["weg"] == "seite"


def test_belegung_targets():
    ziele = {e["ziel"] for e in belegung.belegung()}
    for z in ("deck/1/hotcue/1", "deck/2/hotcue/8", "deck/2/scrub", "deck/1/loop_laenge", "ansicht/1", "fx/3",
              "<kanal>/bk/<seite*8+1>", "<kanal>/bk/<seite*8+8>"):
        assert z in ziele, z
    assert sum(1 for z in ziele if z.startswith("<kanal>/bk/")) == 8


def test_mk2_groovebox_controls_are_registered():
    mk2 = [e for e in belegung.belegung() if e["geraet"] == "mk2"]
    quellen = [e["quelle"] for e in mk2]
    assert [f"pad_{n}" for n in range(1, 17)] == [q for q in quellen if q.startswith("pad_") and q != "pad_mode"]
    for q in ("step", "select", "pad_mode", "step_left", "step_right", "play", "restart", "control"):
        assert q in quellen, q
    assert len(set(quellen)) == len(quellen)
    ziele = {e["quelle"]: e["ziel"] for e in mk2}
    assert ziele["pad_1"] == "groovebox/spur/1" and ziele["pad_16"] == "groovebox/spur/16"
    assert ziele["play"] == "groovebox/start_stopp"


def test_mk2_group_buttons_follow_mk2_plaetze():
    import mk2
    gruppen = [e for e in belegung.belegung() if e["geraet"] == "mk2" and e["quelle"].startswith("group_")]
    assert [e["quelle"] for e in gruppen] == [f"group_{c}" for c in "abcdefgh"]
    assert [e["ziel"] for e in gruppen] == [p[0] for p in mk2.PLAETZE]


def test_faengt_ab_equals_the_old_expression_except_the_later_keys():
    for kanal in range(1, 17):
        for note in range(128):
            erwartet = alt_faengt_ab(kanal, note) or (kanal in (13, 14) and note in (
                12, 14, 16, 17, 18, 19, *range(30, 39), *range(41, 48), 48, 49, 50, 51, 52))   # FX keys, EDIT, encoder presses too
            assert belegung.faengt_ab(kanal, note) == erwartet, (kanal, note)
            mit_shift = erwartet or (kanal in (13, 14) and note == 11)   # SHIFT + CUE is TO START
            assert belegung.faengt_ab(kanal, note, shift=True) == mit_shift, (kanal, note)
            for modus in ("deck", "loops", "stream", "track", "empty", "unknown", "machine", "seq"):
                # SHIFT + PLAY is the shown machine or SEQ deck, and dead on the other views of a place that is not the deck
                platz = mit_shift or (kanal in (13, 14) and note == 10 and modus not in ("deck", "loops"))
                assert belegung.faengt_ab(kanal, note, shift=True, modus=modus) == platz, (kanal, note, modus)
                assert belegung.faengt_ab(kanal, note, modus=modus) == erwartet, (kanal, note, modus)


def test_belegung_lists_the_keys_of_the_deck_of_a_side():
    ziele = {e["ziel"] for e in belegung.belegung()}
    for z in ("deck/1/play_on_bar", "deck/4/play_on_bar", "deck/1/to_start", "deck/3/to_start", "deck/3/hotcue/8", "view/2/zoom",
              "deck/3/stem/bass/mute", "deck/4/scrub", "deck/1/stem/drums/mute",
              "deck/2/stem/vocals/mute", "deck/1/xseite", "deck/2/xseite", "pad/1/xseite", "pad/2/xseite"):
        assert z in ziele, z


def test_belegung_lists_the_loops_view_controls():
    ziele = {e["ziel"] for e in belegung.belegung()}
    for z in ("ansicht/1", "loopplayer/left/mute/1", "loopplayer/right/mute/4", "loopplayer/scene/1", "loopplayer/scene/8",
              "loopplayer/right/laden", "loopplayer/left/slice", "loopplayer/right/slice"):
        assert z in ziele, z
    assert not [z for z in ziele if z.startswith("loopdeck/")], "the loop player is one, not two decks"


def test_belegung_lists_the_keys_that_show_places():
    ziele = {e["ziel"] for e in belegung.belegung()}
    for d in (1, 2):
        for letter in "ABCDEFGH":
            assert f"view/{d}/{letter}" in ziele
    for z in ("view/1/home", "view/2/scenes", "view/1/dial/send/2", "pad/1/pfl", "place/8/pfl"):
        assert z in ziele, z


def test_the_fx_keys_of_a_deck_section_are_the_bridges_and_the_mixer_keys_are_listed():
    for kanal in (13, 14):
        for note in (30, 31, 32, 33, 34):
            assert belegung.faengt_ab(kanal, note) is True
    assert belegung.faengt_ab(9, 3) is False                          # the mixer's own FX keys are handled before this
    ziele = {e["ziel"] for e in belegung.belegung()}
    for z in ("fx/1/wet", "fx/2/beats", "fx/1/param1", "fx/2/an", "view/1/fx_here", "fx/2/one_bar", "fx/1/art",
              "fx/1/kanal/deck/1", "fx/2/kanal/pad/2", "tempo"):
        assert z in ziele, z


def test_belegung_lists_the_layer_buttons():
    b = belegung.belegung()
    ziele = {e["ziel"] for e in b}
    for side in ("left", "right"):
        for n in range(1, 5):
            assert f"loopplayer/{side}/schicht/{n}" in ziele
    e = [e for e in b if e["ziel"] == "loopplayer/right/schicht/3"][0]
    assert e == {"geraet": "s8", "quelle": "right fx button 3, loop player", "ziel": "loopplayer/right/schicht/3", "art": "taste",
                 "weg": "seite"}
    assert len({(e["geraet"], e["quelle"]) for e in b}) == len(b)


def test_schreibe_roundtrip(tmp_path):
    p = tmp_path / "bruecke.json"
    assert belegung.schreibe(p) is True
    d = json.loads(p.read_text())
    assert d["version"] == 1 and d["geraet"] == "bruecke"
    assert len(d["eintraege"]) == 337
    assert not list(tmp_path.glob("*.tmp"))


def test_schreibe_unwritable_folder_returns_false():
    assert belegung.schreibe(Path("/proc/nope/bruecke.json")) is False
