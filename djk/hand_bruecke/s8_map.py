# s8_map.py: Traktor Kontrol S8 (17cc:1370) controls -> MIDI messages of the bridge.
# Which report bit a key sits on is data: s8_keys.json ({name: [byte, mask]}, byte offsets with the report id at byte 0, the
# low byte of each screen dial, the TEMPO knob's nibble). Its start values come from Encdr's S8 descriptor (foreign), checked on
# the device for right_play, left_pad_5 and a few more (docs/controller/s8-reference.md); the probe (s8_probe.py) rewrites the file with
# what the device answers. Which note a name is stays here.
#
import json
import os

# MIDI layout (mapping channels 1..16; status channel = kanal - 1). Channels 1..8 belong to the APC20, so the S8 uses:
#   9..12  mixer channel A..D      CC 1 gain, 2 eq hi, 3 eq mid, 4 eq low, 5 filter, 7 fader
#                                   notes 1 cue, 2 filter on, 3 fx 1, 4 fx 2
#   13/14  left/right deck section notes 10 play, 11 cue, 12 sync, 13 shift, 14 hotcue, 15 loop, 16 freeze, 17 remix,
#                                   18 flux, 19 deck, 20..27 pads 1..8, 30 fx select, 31..34 fx 1..4, 35..38 on 1..4,
#                                   40..43 screen left 1..4, 44..47 screen right 1..4, 48 back, 49 capture, 50 edit,
#                                   51 browse encoder press, 52 loop encoder press
#                                   CC 20..23 fx dials 1..4, 24..27 remix faders 1..4; left channel also CC 64..87 relative,
#                                   the channel strips the screen encoders turn
#   15     global                  CC 8 crossfader; notes 1 snap, 2 quantize, 3 tempo, 4/5 mic 1/2,
#                                   10..13 deck assign A..D, 20..27 crossfader assign (left/right A..D). The bridge never sends
#                                   these notes: the kern maps the notes of channel 15 to the solo of the arrangement tracks

MIX = {"a": 9, "b": 10, "c": 11, "d": 12}
SEITE = {"left": 13, "right": 14}
GLOBAL = 15
NOTE_SHIFT = 13
KEYS_JSON = os.path.join(os.path.dirname(os.path.abspath(__file__)), "s8_keys.json")

# the keys of a deck section and their notes (the two encoder presses last)
DECK_NOTES = {
    "fx_select": 30, "fx_1": 31, "fx_2": 32, "fx_3": 33, "fx_4": 34, "on_1": 35, "on_2": 36, "on_3": 37, "on_4": 38,
    "screen_left_1": 40, "screen_left_2": 41, "screen_left_3": 42, "screen_left_4": 43,
    "screen_right_1": 44, "screen_right_2": 45, "screen_right_3": 46, "screen_right_4": 47,
    "play": 10, "cue": 11, "sync": 12, "shift": NOTE_SHIFT, "hotcue": 14, "loop": 15, "freeze": 16, "remix": 17, "flux": 18, "deck": 19,
    **{f"pad_{n}": 19 + n for n in range(1, 9)}, "back": 48, "capture": 49, "edit": 50, "browse_press": 51, "loop_press": 52,
}
MIX_NOTES = {"cue": 1, "filter_on": 2, "fx_1": 3, "fx_2": 4}   # the keys of a mixer channel
GLOBAL_NOTES = {
    "snap": 1, "quantize": 2, "tempo": 3, "mic_1": 4, "mic_2": 5,
    **{f"deck_assign_{c}": 10 + i for i, c in enumerate("abcd")},
    **{f"xfader_assign_{side}_{c}": 20 + 2 * i + k for i, c in enumerate("abcd") for k, side in enumerate(("left", "right"))},
}


def key_names():
    """{name: (kanal, note)} of every key of the S8, whatever bit it sits on."""
    names = {f"{seite}_{n}": (kanal, note) for seite, kanal in SEITE.items() for n, note in DECK_NOTES.items()}
    names.update({f"mixer_{n}_{ch}": (kanal, note) for ch, kanal in MIX.items() for n, note in MIX_NOTES.items()})
    names.update({n: (GLOBAL, note) for n, note in GLOBAL_NOTES.items()})
    return names


def key_map(path=None):
    """The data of s8_keys.json: {"version": 1, "probed", "keys": {name: [byte, mask]}, "encoders": {name: byte}, "tempo_knob"}."""
    with open(path or KEYS_JSON, encoding="utf-8") as f:
        data = json.load(f)
    if data.get("version") != 1:
        raise ValueError(f"{path or KEYS_JSON}: unsupported version")
    return data


def tasten(path=None):
    """[(name, byte, mask, kanal, note)] for report 0x01. A name the key map lacks has no bit and never fires."""
    bits = key_map(path)["keys"]
    return [(name, *bits[name], kanal, note) for name, (kanal, note) in key_names().items() if name in bits]


def tempo(path=None):
    """(byte, shift) of the TEMPO knob's 4-bit counter in report 0x01, None while no probe has seen it."""
    knob = key_map(path)["tempo_knob"]
    return (knob["byte"], knob["shift"]) if knob else None


# analog fields of report 0x02: (name, low byte offset, kanal, cc, kind); 16-bit little endian, 0..4095
# kind: "lin" plain 7-bit, "eq" warped so the knob centre lands on 0 dB of the kern's eq curve (linear -26..+6)
def analog():
    a = []
    for i, (seite, kanal) in enumerate((("left", 13), ("right", 14))):
        for k in range(4):
            a.append((f"{seite}_fx_dial_{k + 1}", 43 + 16 * i + 2 * k, kanal, 20 + k, "lin"))
            a.append((f"{seite}_fader_{k + 1}", 17 + 8 * i + 2 * k, kanal, 24 + k, "lin"))
    for j, ch in enumerate("abcd"):
        b = 69 + 10 * j  # gain, hi, mid, low, filter (low c/d at 95/105 by the pattern; Encdr lists single bytes 96/106)
        a.append((f"mixer_gain_{ch}", b, MIX[ch], 1, "lin"))
        a.append((f"mixer_eq_hi_{ch}", b + 2, MIX[ch], 2, "eq"))
        a.append((f"mixer_eq_mid_{ch}", b + 4, MIX[ch], 3, "eq"))
        a.append((f"mixer_eq_low_{ch}", b + 6, MIX[ch], 4, "eq"))
        a.append((f"mixer_filter_{ch}", b + 8, MIX[ch], 5, "lin"))
        a.append((f"mixer_fader_{ch}", 33 + 2 * j, MIX[ch], 7, "lin"))
    a.append(("crossfader", 41, GLOBAL, 8, "lin"))
    return a


# screen encoders: absolute 0..999, wrapping, report 0x02 bytes 1..16; what a turn does follows the screen (s8_sicht.dials)
def encoder(path=None):
    return list(key_map(path)["encoders"].items())


ANALOG_MAX = 4078.0


def zu_7bit(roh, art):
    x = min(max(roh / ANALOG_MAX, 0.0), 1.0)
    if art == "eq":  # kern eq: dB = -26 + 32 * v; knob: left half -26..0 dB, right half 0..+6 dB
        db = -26.0 + 52.0 * x if x <= 0.5 else 12.0 * (x - 0.5)
        x = (db + 26.0) / 32.0
    return int(round(x * 127))
