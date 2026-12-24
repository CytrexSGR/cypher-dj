# The encoders right after the S8 is claimed (what the pads do in the other views: test_s8_places.py). Fake reports, no device.
import s8_deckkeys
import s8_fake


def test_encoders_are_ignored_right_after_the_claim():
    g = s8_fake.Geraet()
    clock = [100.0]
    g.b.jetzt = lambda: clock[0]
    g.b.keys.claimed(clock[0])
    enc = {"left_screen_encoder_1": 0, "left_screen_encoder_2": 0}
    g.analog(encoder=enc)
    g.analog(encoder={"left_screen_encoder_1": 400, "left_screen_encoder_2": 500})
    g.tasten(nibble={1: 0x00})
    g.tasten(nibble={1: 0x22})   # browse and loop encoder of the left side
    assert g.aufrufe == [] and not g.b.library.is_open(1)
    clock[0] += s8_deckkeys.QUIET_S + 0.1
    g.analog(encoder={"left_screen_encoder_1": 440, "left_screen_encoder_2": 500})
    g.analog(encoder={"left_screen_encoder_1": 440, "left_screen_encoder_2": 600})
    g.tasten(nibble={1: 0x33})
    assert {c[0] for c in g.aufrufe} == {"loop_groesse", "nudge"} and g.b.library.is_open(1)
