# s8_deckkeys.py: the S8 keys that act on the deck of a side, as a pure model. Which note PLAY sends (SYNC: start on the
# downbeat), stem mute and solo over the stem fader rows, the release that a press still owes, the quiet time of the encoders
# after the device is claimed, and the crossfader side a front switch asks for. No device, no network.
import konsole
import s8_map as K
from s8_view import side_of

NOTE_PLAY, NOTE_CUE, NOTE_SYNC, NOTE_LOOP = 10, 11, 12, 15
NOTE_PLAY_ON_BAR = 62                    # pult.json: the same play row with quant "takt"
SECOND_DECK = {NOTE_PLAY: 60, NOTE_CUE: 61, NOTE_PLAY_ON_BAR: 63}   # the same rows of the second deck of a side (C, D)
NOTES_UNDER_SCREEN = range(35, 39)       # the four keys under a screen, one per stem
NOTE_FREEZE, NOTE_FLUX, NOTE_CAPTURE = 16, 18, 49   # held: roll and jump pads; slip; record the shown place
NOTE_EDIT, NOTE_BROWSE_PRESS, NOTE_LOOP_PRESS = 50, 51, 52   # library: pre-listen, load; the loop encoder press is LOOP
NOTE_FX_SELECT = 30                      # held: the pads are the effect list; FX 1..4 are notes 31..34 (s8_loopdeck.FX_NOTEN)
# the pads while FREEZE is held: (word, "roll" with its length in beats, or "jump" by beats), and their colour
HOLD_PADS = (("ROLL 1/4", "roll", 0.25), ("ROLL 1/2", "roll", 0.5), ("ROLL 1", "roll", 1), ("ROLL 2", "roll", 2),
             ("JUMP -16", "jump", -16), ("JUMP -4", "jump", -4), ("JUMP +4", "jump", 4), ("JUMP +16", "jump", 16))
HOLD_COLOUR = {"roll": (60, 200, 255), "jump": (200, 120, 255)}
STEMS = ("drums", "bass", "other", "vocals")
CC_STEM = 24                             # CC of the first stem fader on a deck section (channel 13 left, 14 right)
LIFT = 8                                 # a mute from the bottom of a fader lifts it here first: the core drops an unchanged position
UNKNOWN = 127                            # a stem fader that has not reported yet counts as full
SILENT_DB = -90.0                        # a stem the core holds at or below this is silent
QUIET_S = 2.0                            # encoder steps right after the claim are settling values (measured: both decks moved)
WAIT_SLACK_S = 1.0                       # a start on the downbeat that has not come a bar and this long later was not taken
XFADER_A, XFADER_THRU, XFADER_B = 0, 1, 2
MIXER_STRIPS = dict(zip(K.MIX, konsole.PLACE_STRIPS))   # mixer channel letter -> strip path, in console order
DECKS = range(1, konsole.PLAYERS + 1)


def stem_row(deck, n):
    """(channel, CC) of the pult.json row of stem `n` (1..4) of a deck: the section of its side, the second deck of a side four
    CCs higher."""
    return 12 + side_of(deck), CC_STEM + len(STEMS) * ((deck - 1) // 2) + n - 1


class DeskKeys:
    """State the deck keys keep. A stem fader is physical, one per side and stem; a mute belongs to the deck it was made on."""

    def __init__(self):
        self.sync = {d: False for d in DECKS}   # deck -> PLAY starts on the downbeat
        self.shift = {1: False, 2: False}       # side -> SHIFT is held (the screen labels follow it)
        self.position = {}                      # (side, stem 1..4) -> last 7-bit position the fader reported
        self.muted = set()                      # (deck, stem) of the muted stems
        self.confirmed = set()                  # muted stems the core has since reported silent
        self.adopted = set()                    # stems whose state at the start of the bridge is settled
        self.loaded = {}                        # deck -> material last seen on it
        self.held = {}                          # key name -> the MIDI release its press still owes
        self.waiting = {}                       # deck -> time until which a start sent for the downbeat is awaited
        self.quiet_until = 0.0                  # encoders are ignored before this time

    def claimed(self, now):
        """The device came (back)."""
        self.quiet_until = now + QUIET_S

    def deck_note(self, deck, note):
        """The note of the pult.json row for PLAY or CUE (`note` as the S8 sends it) on `deck`; PLAY with SYNC on: on the downbeat."""
        if note == NOTE_PLAY and self.sync.get(deck):
            note = NOTE_PLAY_ON_BAR
        return SECOND_DECK.get(note, note) if (deck - 1) // 2 else note

    def play_pressed(self, deck, status, lage, now):
        """PLAY went out for `deck`, whose status the core reports as `status`. With SYNC on a standing deck starts on the next
        downbeat, at most one bar of the clock in `lage` (of /lage) away. A press on a waiting deck takes the start back, as the
        core does."""
        bpm = float(((lage or {}).get("uhr") or {}).get("bpm") or 0) or 120.0
        bar_s = ((lage or {}).get("taktart") or [4, 4])[0] * 60.0 / bpm
        if self.waiting.pop(deck, 0.0) <= now and self.sync.get(deck) and status == 1:
            self.waiting[deck] = now + bar_s + WAIT_SLACK_S

    def waits(self, deck, status, now):
        """Whether a start of `deck` still waits for its downbeat. It ends when the deck runs or the time is up."""
        until = self.waiting.get(deck)
        if until is None:
            return False
        if status >= 2 or now >= until:
            self.waiting.pop(deck, None)
            return False
        return True

    def fader(self, deck, n, v7):
        """The fader of stem `n` under the side of `deck` reported its position. True while that stem of the deck is muted: the
        move is then held back."""
        self.position[side_of(deck), n] = v7
        return (deck, n) in self.muted

    def is_muted(self, deck, n):
        return (deck, n) in self.muted

    def _drop(self, row):
        self.muted.discard(row)
        self.confirmed.discard(row)

    def set_mute(self, deck, n, on):
        """The MIDI messages that mute or unmute stem `n` of a deck; none when it is so already. Mute: the position, then the
        bottom. Unmute: the bottom, then the position, which the core takes as a move from the bottom to where the fader stands."""
        if ((deck, n) in self.muted) == on:
            return []
        at = self.position.get((side_of(deck), n), UNKNOWN)
        if on:
            self.muted.add((deck, n))
            values = (max(at, LIFT), 0)
        else:
            self._drop((deck, n))
            values = (0, at)
        channel, cc = stem_row(deck, n)
        return [bytes([0xB0 | (channel - 1), cc, v]) for v in values]

    def toggle_mute(self, deck, n):
        return self.set_mute(deck, n, not self.is_muted(deck, n))

    def solo(self, deck, n):
        """Only stem `n` sounds; when it already is the only one, all come back."""
        others = [m for m in range(1, len(STEMS) + 1) if m != n]
        alone = not self.is_muted(deck, n) and all(self.is_muted(deck, m) for m in others)
        messages = self.set_mute(deck, n, False)
        for m in others:
            messages += self.set_mute(deck, m, not alone)
        return messages

    def follow(self, values, loaded):
        """Keep the marks true to the studio. `values`: {(deck, stem): dB the core holds} of the rows that have been reported, None
        before the first picture of the event stream; `loaded`: {deck: material id}. Another track drops the marks of its deck (the
        core opens all stems on a load), and so does a stem the core reports audible again after it was silent. Once per stem, at
        the start: a stem held silent whose fader is up was muted before the bridge started, so it is marked. A page server that has
        just started again knows no track and no row: that drops nothing."""
        for deck, material in loaded.items():
            if not material:
                continue
            if self.loaded.get(deck, material) != material:
                self.waiting.pop(deck, None)   # a load drops the deck's waiting actions in the core
                for n in range(1, len(STEMS) + 1):
                    self._drop((deck, n))
            self.loaded[deck] = material
        if values is None:
            return
        for row in [r for r in list(self.muted) if r in values]:   # a copy: the input thread may change the set
            if values[row] <= SILENT_DB:
                self.confirmed.add(row)
            elif row in self.confirmed:
                self._drop(row)
        for row in ((d, n) for d in DECKS for n in range(1, len(STEMS) + 1)):
            at = self.position.get((side_of(row[0]), row[1]))
            if row not in self.adopted and at is not None:
                self.adopted.add(row)
                if values.get(row, 0.0) <= SILENT_DB and at > LIFT:
                    self.muted.add(row)
                    self.confirmed.add(row)


_SWITCH_BITS = {(side, letter): (byte, mask) for name, byte, mask, _, _ in K.tasten() for side in ("left", "right")
                for letter in MIXER_STRIPS if name == f"xfader_assign_{side}_{letter}"}


def _switch(report, letter):
    """Where the crossfader switch of a channel stands: A, THRU, B, or None when both its bits are set."""
    left, right = (bool(report[byte] & mask) for byte, mask in (_SWITCH_BITS["left", letter], _SWITCH_BITS["right", letter]))
    if left and right:
        return None
    return XFADER_A if left else XFADER_B if right else XFADER_THRU


def switch_moves(before, now):
    """[(strip, crossfader side)] for the switches that moved between two input reports."""
    out = []
    for letter, strip in MIXER_STRIPS.items():
        side = _switch(now, letter)
        if side is not None and side != _switch(before, letter):
            out.append((strip, side))
    return out
