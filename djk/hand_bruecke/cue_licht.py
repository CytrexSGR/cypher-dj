# cue_licht.py: the CUE keys of the mixers show which channel is on the headphones. State: the rows <strip>/pfl of /lage (present while on).
# S8: the four mixer CUE lights are not in the LED reports, they go out as feature report 0xF4, command 0x26, one bit per channel A to D
# (Encdr docs/hardware/ni_kontrol_s8.md). APC20: the Solo/Cue light of column n is note 49 on channel n.
import konsole
import s8_map as K

F4, F4_CUE, F4_LAENGE = 0xF4, 0x26, 32   # report id, command, bytes after the id
S8_ZUEGE = konsole.PLACE_STRIPS[:len(K.MIX)]   # the S8 mixer is the first places, A to D
APC_CUE = 49


def an(regler, strip):
    return (regler.get(f"{strip}/pfl") or 0) >= 0.5


def s8_maske(regler):
    return sum(1 << i for i, strip in enumerate(S8_ZUEGE) if an(regler, strip))


def s8_daten(maske):
    return bytes([F4_CUE, maske]) + bytes(F4_LAENGE - 2)


def apc_nachrichten(regler):
    """The Solo/Cue light of every APC20 column."""
    return [bytes([0x90 | i, APC_CUE, 127 if an(regler, strip) else 0]) for i, strip in enumerate(konsole.PLACE_STRIPS[:8])]
