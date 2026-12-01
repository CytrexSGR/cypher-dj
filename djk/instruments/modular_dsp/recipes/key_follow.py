"""Key follow for the percussion recipes of build_recipes.py (card t_58f96100 point 9).

Knob `nr` "Key follow" 0..1 with start position 0 (`vorgabe`). The factor it puts on a tune frequency is
1 - f + f * note.hz / 261.6256: 1 for every note at f = 0, so the old sound stays bit for bit, and note.hz / middle C at f = 1,
so note 72 is one octave above note 60. `note.hz` is the MIDI note's equal-tempered pitch (A4 = 440 Hz), also when the
instrument is struck like a kit (every `note_an` sets the voice's hz).
"""


def _faktoren(p, nr):
    """(factor, 1 - f); builds the knob and the nodes once per patch."""
    if "kf_faktor" not in p.ids:
        p.knob(nr, "Key follow", 0, 1)
        next(k for k in p.knoten if k["id"] == "k_key_follow")["vorgabe"] = 0
        f = "k_key_follow.aus"
        verhaeltnis = p.mul("note.hz", round(1 / 261.6256, 10), id="kf_verhaeltnis")
        p.add(1, p.mul(f, -1, id="kf_minus"), id="kf_eins_minus")
        p.add("kf_eins_minus.aus", p.mul(f, verhaeltnis, id="kf_anteil"), id="kf_faktor")
    return "kf_faktor.aus", "kf_eins_minus.aus"


def folge(p, nr, basis, id=None):
    """`basis` (a port or a number in Hz) times the Key follow factor."""
    return p.mul(basis, _faktoren(p, nr)[0], id=id)


def folge_hub(p, nr, hub, id):
    """`hub` (a sweep depth in st) times 1 - f. The rim's click sweeps its filter 102 st up from the cutoff into the filter's
    ceiling (the ring sits near 11 kHz whatever the cutoff, see the card's note), so the note cannot move it; Key follow turns
    the sweep down by the same knob, and at f = 1 the filter rings at Cutoff * note.hz / middle C (2.7 kHz at middle C)."""
    return p.mul(hub, _faktoren(p, nr)[1], id=id)
