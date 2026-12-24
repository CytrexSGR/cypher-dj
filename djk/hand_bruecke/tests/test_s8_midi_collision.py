# Every message the S8 sends to the core, checked against every row of pult.json: the desk may only hit rows of its own places, the two
# effect units, the colour and duck knobs and the crossfader. Found 2026-12-22: the mixer centre keys and the crossfader switches sent
# notes on the channel whose rows are the solo of the arrangement tracks, and the switches did so by themselves at start.
import json
import re

import pytest

import s8_fake
import s8_map as K
from test_s8_places import SESSION

PULT = json.loads(s8_fake.PULT_JSON.read_text())["eintraege"]
ERLAUBT = re.compile(r"(deck|pad|place|loops)/.+|fx/.+|color/param|duck/tiefe|xfader")
ANSICHTEN = ("deck", "place", "module", "loops")  # own deck, a SEQ place on E, a module on the mixer place D, the loop player


def desk(ansicht):
    """A fake desk that shows `ansicht` on both sides."""
    g = s8_fake.Geraet()
    if ansicht == "loops":
        g.b.stand["ansicht"] = {1: "loops", 2: "loops"}
    else:
        g.b.stand["session"] = SESSION
        for side in g.b.sicht.values():
            side.show({"deck": side.deck, "place": 5, "module": 4}[ansicht])
    return g


def zeilen(midi):
    """The pult.json rows a MIDI message of the bridge hits."""
    art = {0x80: "note", 0x90: "note", 0xB0: "cc"}[midi[0] & 0xF0]
    kanal = (midi[0] & 0x0F) + 1
    return [e for e in PULT if e["nachricht"]["typ"] == art and e["nachricht"]["nr"] == midi[1] and e["nachricht"]["kanal"] in (0, kanal)]


def pruefe(midi, woher):
    for m in midi:
        fremd = [e["ziel"] for e in zeilen(m) if not ERLAUBT.fullmatch(e["ziel"])]
        assert not fremd, f"{woher}: {m.hex(' ')} hits {fremd}"
        assert not (m[0] & 0xF0 in (0x80, 0x90) and (m[0] & 0x0F) + 1 == K.GLOBAL), f"{woher}: {m.hex(' ')} is a note of the global channel"


@pytest.mark.parametrize("ansicht", ANSICHTEN)
def test_no_key_of_the_card_hits_a_foreign_row(ansicht):
    for name, _, _, _, _ in K.tasten():
        for mit_shift in (False, True):
            g = desk(ansicht)
            seite = name.split("_", 1)[0]
            halten = (f"{seite}_shift",) if mit_shift and seite in ("left", "right") else ()
            if mit_shift and not halten:
                halten = ("left_shift", "right_shift")
            g.tasten()
            g.tasten(*halten)
            g.tasten(*halten, name)
            g.tasten(*halten)
            g.tasten()
            pruefe(g.midi, f"{name} in {ansicht}{' with SHIFT' if mit_shift else ''}")


@pytest.mark.parametrize("ansicht", ANSICHTEN)
def test_no_control_of_the_card_hits_a_foreign_row(ansicht):
    for name, _, _, _, _ in K.analog():
        g = desk(ansicht)
        for roh in (0, 2048, 4078, 100):
            g.analog({name: roh})
        pruefe(g.midi, f"{name} in {ansicht}")
    for name, _ in K.encoder():
        g = desk(ansicht)
        for stand in (0, 200, 900, 100):
            g.analog(encoder={name: stand})
        pruefe(g.midi, f"{name} in {ansicht}")


def test_every_crossfader_switch_held_at_start_sends_no_note():
    """The switches are sliding switches: whatever position they are in shows as held keys in the first report."""
    schalter = [n for n, *_ in K.tasten() if n.startswith("xfader_assign_")]
    assert len(schalter) == 2 * len(K.MIX)
    for name in schalter:
        g = s8_fake.Geraet()
        g.tasten(name)
        g.tasten(name)
        g.tasten()
        pruefe(g.midi, f"{name} held at start")
        assert g.midi == [], name


def test_the_recording_of_the_device_replays_without_a_solo():
    """The recording of 2026-11-14 has the switches of two channels held to the left in every report, and one PLAY press on the right."""
    berichte = s8_fake.aufnahme()
    halten = {n for n, b, m, _, _ in K.tasten() if berichte[0][b] & m}
    assert halten == {"xfader_assign_left_a", "xfader_assign_left_c"}
    g = s8_fake.Geraet()
    for r in berichte:
        g.alt1 = g.b.s8_tasten(r, g.alt1)
    pruefe(g.midi, "recording")
    assert g.midi == [bytes([0x9D, 10, 127]), bytes([0x8D, 10, 0])], "only the PLAY press of the right deck"
