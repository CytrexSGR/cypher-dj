# s8_view.py: what each side of the S8 shows. The eight keys around a screen name the places A..H (left of the screen A to D, right of
# it E to H), DECK the loop player. A side shows one of them; PLAY, CUE, SYNC, LOOP, the touch strip, the faders and the keys under the
# screen stay with the side's deck: A or C left, B or D right, the one chosen last (a key of the side's own letter whose place holds a
# track or nothing). The kind of the shown place (GET /session/stand) decides what the pads and the four screen dials mean. Pure model:
# no drawing, no device, no network.
import konsole

NOTE_DISPLAY = range(40, 40 + len(konsole.PLACE_LETTERS))   # the keys around a screen: places 1..8 in this order
NOTE_HOTCUE, NOTE_REMIX, NOTE_BACK = 14, 17, 48             # back to the deck; held: scenes; back to the deck
NOTE_PFL = 49                                               # pre-listen rows of pult.json: this note on the channel of the place
LETTERS = konsole.PLACE_LETTERS
NO_PROJECT = "no_project"                                   # GET /session/stand answered 409: no live project
# the place colours of the page (style.css, theme.css), by place letter: screens and pad lights
PLACE_COLOUR = {"A": (47, 214, 195), "B": (224, 163, 62), "C": (255, 111, 168), "D": (122, 208, 255),
                "E": (180, 140, 255), "F": (140, 155, 255), "G": (255, 176, 32), "H": (127, 224, 160)}

# the channel strip on the screen dials: (word, row of the strip)
STRIP_DIALS = (("LEVEL", "fader"), ("FILTER", "filter"), ("HALL", "send/2"), ("TRIM", "trim"))
CC_STRIP = 64        # CC 13/64..83: the module places E to H and the loop player's strip, four rows each (pult.json)
CC_HALL_ONLY = 84    # CC 13/84..87: the hall send of A to D; their level, filter and trim sit on the mixer
FULL_STRIPS = konsole.PLACE_STRIPS[konsole.PLAYERS:] + [konsole.LOOP_STRIP]


def order_place(order):
    """Place 1..8 a recording order takes its sound from, None for another source (the master, the loop player)."""
    quelle = str(order.get("quelle"))
    nr = int(quelle[10:]) if quelle.startswith("container/") and quelle[10:].isdigit() else 0
    return nr if 1 <= nr <= len(LETTERS) else None


def side_of(deck):
    """Side 1 (left) or 2 (right) of the S8 that plays deck `deck`: the odd decks left, the even ones right."""
    return 2 - deck % 2


DECKS_OF_SIDE = {s: tuple(d for d in range(1, konsole.PLAYERS + 1) if side_of(d) == s) for s in (1, 2)}
DECK_KINDS = (None, "track", "leer")   # the kinds of a place its side can take as deck (None: no stand says otherwise)
OTHER_PLACE_MODES = ("stream", "track", "empty", "unknown")   # modes of a place that is not the side's deck and has no pads


class Side:
    """One side of the S8: its deck (starts as A or B), the place its screen shows, and whether REMIX, FREEZE or FX SELECT is held."""

    def __init__(self, nr):
        self.nr = nr
        self.deck = nr
        self.place = nr
        self.scenes = False
        self.freeze = False
        self.fx_list = False

    def show(self, place, session=None):
        self.place = place
        if place in DECKS_OF_SIDE[self.nr] and kind_of(session, place) in DECK_KINDS:
            self.deck = place

    def home(self):
        self.place = self.deck


def place_of_key(note):
    """Place 1..8 a key around the screen names, else None."""
    return note - NOTE_DISPLAY.start + 1 if note in NOTE_DISPLAY else None


def kind_of(session, place):
    """The kind of place `place` in the answer of GET /session/stand (track, strudel, seq, loops, stems, maschine, leer), None when
    unknown."""
    try:
        return session["container"][place - 1]["typ"]
    except (TypeError, KeyError, IndexError):
        return None


def mode(side, session, loops):
    """What the side is: "loops", "deck" (its own deck), "seq", "machine", "stream" (strudel, stems, loop player), "track" (the track of
    another place), "empty" or "unknown"."""
    if loops:
        return "loops"
    kind = kind_of(session, side.place)
    own = side.place == side.deck
    if kind is None:
        return "deck" if own else "unknown"
    if kind == "track":
        return "deck" if own else "track"
    return {"leer": "empty", "seq": "seq", "maschine": "machine"}.get(kind, "stream")


def _strip(strip, prefix=""):
    cc = CC_STRIP + len(STRIP_DIALS) * FULL_STRIPS.index(strip)
    return [(prefix + word, f"{strip}/{row}", cc + i) for i, (word, row) in enumerate(STRIP_DIALS)]


def dials(mode_, place):
    """The four screen dials of a side: each None (dead) or (word, row or action, CC on channel 13 or None for the bridge)."""
    if mode_ == "deck":
        return [("LOOP SIZE", "loop", None), ("NUDGE", "nudge", None), ("ZOOM", "zoom", None), ("JUMP", "jump", None)]
    if mode_ == "loops":
        return _strip(konsole.LOOP_STRIP, "L ")
    if mode_ in ("seq", "machine", "stream", "track"):
        if place <= konsole.PLAYERS:  # A to D
            return [None, None, ("HALL", f"{konsole.PLACE_STRIPS[place - 1]}/send/2", CC_HALL_ONLY + place - 1), None]
        return _strip(konsole.PLACE_STRIPS[place - 1])
    return [None] * 4
