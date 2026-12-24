# A drum machine or a SEQ deck shown on a side whose deck holds no track: PLAY starts and stops it, CUE and SYNC are dead, the four
# faders are the levels of its units or patterns and the ON keys mute them, the LOOP knob turns the pages. With a track on the deck
# everything stays with the deck. Fake reports, a fake page server, a fake of what the screen loop knows: no device, no network.
import copy

import pytest

import s8_desk
import s8_deckkeys
import s8_fake
import s8_lights
from test_s8_machine import browse, cell, shift_play, track  # noqa: F401  (browse: kept for the pad pages)

SESSION = {"container": [{"buchstabe": b, "typ": t, "name": "acid line" if t == "seq" else ""} for b, t in
                         zip("ABCDEFGH", ("maschine", "maschine", "track", "track", "seq", "maschine", "strudel", "leer"))]}


def lage(*loaded, playing=()):
    """/lage with the four decks: `loaded` hold a track, `playing` run."""
    decks = []
    for n in range(1, 5):
        entry = {"deck": n, "status": 2 if n in playing else 1 if n in loaded else 0}
        if n in loaded or n in playing:
            entry["material_id"] = f"m{n}"
        decks.append(entry)
    return {"decks": decks, "uhr": {"bpm": 120.0}, "taktart": [4, 4], "regler": {}}


def machine(units=("kick",), muster=None, wartend=None, db=0.0, muted=(), filled=(1, 2)):
    return {"typ": "rawline", "fill": 0, "spuren": [track(filled, muster, u) for u in units],
            "lauf": {"muster": muster, "ab_beat": 0, "wartend": wartend},
            "kanal": {str(n): {"fader_db": db, "mute": n in muted} for n in range(1, len(units) + 1)}}


def deck_of_patterns(count=2, muted=()):
    return {"gruppe_id": "g5", "folgen": [{"spur_id": f"s{n}", "name": f"line {n}", "stumm": n in muted}
                                          for n in range(1, count + 1)]}


class Studio:
    """What the screen loop knows from the page server. `page_*` is what the page server itself holds: the same objects (the screen
    loop has read it at once) until page_apart() lets it fall behind."""

    def __init__(self, machines=None, seqs=None, levels=None):
        self.machines, self.seqs, self.levels = dict(machines or {}), dict(seqs or {}), dict(levels or {})
        self.page_machines, self.page_seqs, self.page_levels = self.machines, self.seqs, self.levels
        self.muted, self.transport, self.silent = False, False, set()

    def page_apart(self):
        self.page_machines = copy.deepcopy(self.machines)
        self.page_seqs, self.page_levels = copy.deepcopy(self.seqs), dict(self.levels)

    def read_at(self, what):
        """When the screen loop asked for what it knows: just now, or long ago once it has fallen behind."""
        return float("inf") if self.page_machines is self.machines else float("-inf")

    def silent_tracks(self):
        return self.silent

    def machine(self, nr):
        return self.machines.get(nr)

    def seq_platz(self, nr):
        return self.seqs.get(nr)

    def track_faders(self):
        return self.levels

    def group_muted(self, nr):
        return self.muted

    def projekt_beat(self, bpm):
        return 1.0 if self.transport else None

    def deck_fields(self, deck):
        return None

    def has_stems(self, deck):
        return None

    def open_orders(self):
        return []

    def slip_on(self, deck):
        return False


def desk(machines=None, seqs=None, levels=None, show=None, decks=None):
    """The bridge with an empty lage deck everywhere; side 1 shows A, a machine, unless `show` names a screen key."""
    g = s8_fake.Geraet()
    studio = Studio({1: machine()} if machines is None else machines, seqs, levels)
    g.b.stand.update(session=SESSION, lage=decks or lage(), studio=studio)
    g.studio = studio
    g.server.routes.update({"/maschine/stand": lambda p, b: {str(n): studio.page_machines.get(n) for n in range(1, 9)},
                            "/maschine/start": {"ok": True}, "/maschine/stopp": {"ok": True},
                            "/maschine/kanal": lambda p, b: write_strip(studio, b), "/maschine/fill": {"ok": True},
                            "/seq/befehle": lambda p, b: write_patterns(studio, b), "/proj/aktuell": lambda p, b: project(studio),
                            "/proj/transport": {"ok": True}, "/proj/aendern": {"ok": True}})
    if show:
        g.druecke(show)
    return g


def moved_level(body, held):
    """`if_fader_db` as the page server judges it: the level is left alone when the strip holds another one by now."""
    return "if_fader_db" in body and abs(held - body["if_fader_db"]) > 0.05


def write_strip(studio, body):
    """POST /maschine/kanal as the page server applies it: at once."""
    strip = studio.page_machines[body["platz"]]["kanal"][str(body["ziel"])]
    fields = {field: body[field] for field in ("fader_db", "mute") if field in body}
    moved = moved_level(body, strip["fader_db"])
    if moved:
        del fields["fader_db"]
    strip.update(fields)
    return {"ok": True, "moved": {"fader_db": strip["fader_db"]}} if moved else {"ok": True}


def write_patterns(studio, body):
    moved = {}
    for command in body["befehle"]:
        for pattern in studio.page_seqs[body["platz"]]["folgen"]:
            if pattern["spur_id"] == command["spur_id"]:
                if "mute" in command:
                    pattern["stumm"] = command["mute"]
                if "fader_db" in command:
                    held = studio.page_levels.get(pattern["spur_id"], 0.0)
                    if moved_level(command, held):
                        moved[pattern["spur_id"]] = {"fader_db": held}
                    else:
                        studio.page_levels[pattern["spur_id"]] = command["fader_db"]
    return {"ok": True, "moved": moved} if moved else {"ok": True}


def project(studio):
    """GET /proj/aktuell?noten=zahl with one SEQ deck on E."""
    tracks = [{"id": p["spur_id"], "mute": p["stumm"], "fader_db": studio.page_levels.get(p["spur_id"], 0.0),
               "clips": [{"noten_zahl": 0 if p["spur_id"] in studio.silent else 4}],
               "ausgang": {"art": "gruppe", "id": "g5"}} for p in (studio.page_seqs.get(5) or {}).get("folgen") or []]
    return {"projekt": {"rev": 3, "plaetze": [{}] * 4 + [{"typ": "seq", "gruppe": "g5"}],
                        "gruppen": [{"id": "g5", "mute": False, "seq": {"schema": 2}}], "spuren": tracks},
            "kern": {"status": 0}}


E, F = "left_screen_right_1", "left_screen_right_2"


def raw(v7):
    return round(v7 * 4078 / 127)


def move(g, n, v7, side="left"):
    """The small fader `n` of a side goes to the 7-bit position `v7`; the first report of a test only says where they stand."""
    if g.alt2 is None:
        g.analog(g.faders)
    g.faders[f"{side}_fader_{n}"] = raw(v7)
    g.analog(g.faders)


def with_faders(g, **at):
    g.faders = {f"left_fader_{n}": raw(v) for n, v in enumerate(at.get("at", (0, 0, 0, 0)), 1)}
    return g


def mixes(g):
    return [(p, b) for p, b in g.server.posts() if p in ("/maschine/kanal", "/seq/befehle")]


def but_shift(g):
    """What went to the core apart from the SHIFT key itself."""
    return [m for m in g.midi if m[1] != 13]


def stem_midi(g):
    return [m for m in g.midi if m[0] & 0xF0 == 0xB0 and 24 <= m[1] <= 31]


# -- the law of the four faders -----------------------------------------------------------------------------------------

def test_the_law_of_a_strip_fader_reaches_every_level_of_a_track():
    assert s8_desk.level_db(127) == 6.0 and s8_desk.level_db(0) == -200.0
    assert all(s8_desk.level_v7(s8_desk.level_db(v)) == v for v in range(128))
    assert s8_desk.level_v7(6.0) == 127 and s8_desk.level_v7(-200.0) == 0


@pytest.mark.parametrize("entry, empty", [({"deck": 1, "status": 0}, True), ({"deck": 1, "status": 1}, False),
                                          ({"deck": 1, "status": 0, "material_id": "m"}, False), (None, False)])
def test_a_deck_is_empty_only_when_the_core_says_so(entry, empty):
    assert s8_desk.deck_empty({"decks": [entry] if entry else []}, 1) is empty
    assert s8_desk.deck_empty(None, 1) is False


def test_a_fresh_deck_state_wins_over_the_last_lage():
    assert s8_desk.deck_empty(lage(), 1, {"status": 2, "material_id": "m"}) is False


# -- PLAY ---------------------------------------------------------------------------------------------------------------

def test_play_starts_the_machine_when_the_deck_is_empty():
    g = desk()
    g.druecke("left_play")
    assert g.server.posts() == [("/maschine/start", {"platz": 1, "muster": 1})]
    assert g.midi == [], "the empty deck gets no PLAY"


def test_play_stops_the_machine_that_plays_and_shift_play_does_the_same():
    for press in (lambda g: g.druecke("left_play"), shift_play):
        g = desk({1: machine(muster=2)})
        press(g)
        assert g.server.posts() == [("/maschine/stopp", {"platz": 1})] and but_shift(g) == []


def test_a_second_play_takes_a_waiting_stop_back():
    g = desk({1: machine(muster=2, wartend={"muster": None, "ab_beat": 8})})
    g.druecke("left_play")
    assert g.server.posts() == [("/maschine/start", {"platz": 1, "muster": 2})]


def test_play_cancels_a_start_that_waits():
    g = desk({1: machine(wartend={"muster": 2, "ab_beat": 8})})
    g.druecke("left_play")
    assert g.server.posts() == [("/maschine/stopp", {"platz": 1})]


def test_play_starts_the_seq_deck():
    g = desk(seqs={5: deck_of_patterns()}, show=E)
    g.druecke("left_play")
    assert g.server.posts() == [("/proj/transport", {"aktion": "start"})] and g.midi == []


@pytest.mark.parametrize("decks", [lage(1), lage(playing=(1,)), None])
def test_with_a_track_on_the_deck_play_stays_with_the_deck(decks):
    g = desk({1: machine(), 6: machine(muster=2)}, decks=decks or {"decks": []}, show=F)   # None: /lage knows no deck yet
    g.druecke("left_play")
    assert g.midi[0] == bytes([0x9C, 10, 127]) and g.server.posts() == []


def test_a_track_on_the_other_deck_of_the_side_does_not_count():
    g = desk({6: machine(muster=2)}, decks=lage(3), show=F)
    g.druecke("left_play")
    assert g.server.posts() == [("/maschine/stopp", {"platz": 6})] and g.midi == []


def test_cue_sync_and_loop_do_nothing():
    g = desk({1: machine(muster=2)})
    for key in ("left_cue", "left_sync", "left_loop"):
        g.druecke(key)
    g.tasten("left_shift")
    g.tasten("left_shift", "left_cue")
    g.tasten()
    assert but_shift(g) == [] and g.server.posts() == [] and g.aufrufe == []
    assert not any(g.b.keys.sync.values())
    g.b.keys.sync[1] = True   # set while a track was there: it has nothing to say about a machine
    g.druecke("left_play")
    assert g.server.posts() == [("/maschine/stopp", {"platz": 1})] and but_shift(g) == []


def test_a_cue_held_when_the_deck_runs_empty_still_gets_its_release():
    g = desk(decks=lage(1))
    g.tasten()
    g.tasten("left_cue")
    g.b.stand["lage"] = lage()
    g.tasten()
    assert g.midi == [bytes([0x9C, 11, 127]), bytes([0x8C, 11, 0])]


# -- the faders ---------------------------------------------------------------------------------------------------------

def test_a_fader_sends_nothing_until_it_meets_the_level():
    g = with_faders(desk({1: machine(db=-6.0)}))
    meet = s8_desk.level_v7(-6.0)
    move(g, 1, 30)
    assert mixes(g) == [] and g.midi == [], "not the stem row of the empty deck either"
    move(g, 1, meet)
    first = round(s8_desk.level_db(meet), 2)
    assert mixes(g) == [("/maschine/kanal", {"platz": 1, "ziel": 1, "fader_db": first, "if_fader_db": -6.0})]
    g.later(1.0)
    move(g, 1, 90)
    assert mixes(g)[-1] == ("/maschine/kanal",
                            {"platz": 1, "ziel": 1, "fader_db": round(s8_desk.level_db(90), 2), "if_fader_db": first})
    assert stem_midi(g) == []


def test_a_quick_move_writes_at_most_every_tenth_of_a_second_and_ends_on_the_last_position():
    g = with_faders(desk({1: machine(db=-200.0)}))
    for v in (1, 20, 40, 60):
        move(g, 1, v)
    assert len(mixes(g)) == 1
    g.later(s8_desk.GAP_S)
    assert len(mixes(g)) == 2 and mixes(g)[-1][1]["fader_db"] == round(s8_desk.level_db(60), 2)


def test_a_fader_without_a_unit_does_nothing():
    g = with_faders(desk({1: machine(units=("kick",), db=-200.0)}))
    move(g, 3, 80)
    assert mixes(g) == [] and g.midi == []


def test_the_faders_of_a_seq_deck_are_its_patterns():
    g = with_faders(desk(seqs={5: deck_of_patterns(3)}, levels={"s1": -200.0, "s2": -200.0, "s3": -200.0}, show=E))
    move(g, 2, 60)
    assert mixes(g) == [("/seq/befehle", {"platz": 5, "label": "S8 level", "befehle": [
        {"befehl": "spur_aendern", "spur_id": "s2", "fader_db": round(s8_desk.level_db(60), 2), "if_fader_db": -200.0}]})]


def test_a_pattern_whose_level_is_not_known_yet_is_left_alone():
    g = with_faders(desk(seqs={5: deck_of_patterns(2)}, levels={}, show=E))
    move(g, 1, 60)
    move(g, 1, 127)
    assert mixes(g) == []


UNITS = tuple(f"unit {n}" for n in range(1, 7))


def turn_loop(g, steps):
    g.b.keys.quiet_until = 0.0
    if g.alt1 is None:
        g.tasten()
    now = g.alt1[1] & 15
    g.tasten(nibble={1: (now + steps) % 16})


def test_the_loop_knob_turns_to_the_next_four_and_the_fader_picks_up_anew():
    g = with_faders(desk({1: machine(units=UNITS, db=-200.0)}))
    move(g, 1, 50)
    assert mixes(g)[-1][1]["ziel"] == 1
    turn_loop(g, 1)
    assert g.b.desk.page(1, len(UNITS)) == 1 and g.aufrufe == [], "no loop size of the empty deck"
    g.studio.machines[1]["kanal"]["5"]["fader_db"] = 0.0
    g.later(1.0)
    move(g, 1, 55)
    assert len(mixes(g)) == 1, "unit 5 is elsewhere: nothing jumps"
    move(g, 1, s8_desk.level_v7(0.0))
    assert mixes(g)[-1][1]["ziel"] == 5
    turn_loop(g, 3)
    assert g.b.desk.page(1, len(UNITS)) == 1, "two pages"
    turn_loop(g, -5)
    assert g.b.desk.page(1, len(UNITS)) == 0


def test_another_place_starts_at_the_first_four():
    g = desk({1: machine(units=UNITS), 6: machine(units=UNITS)})
    turn_loop(g, 1)
    g.tasten()
    g.druecke(F)
    assert g.b.desk.page(1, len(UNITS)) == 0


def test_a_track_on_the_deck_gives_the_faders_back_to_its_stems_without_a_jump():
    g = with_faders(desk({1: machine(db=-200.0)}))
    move(g, 1, 40)
    g.aufrufe.clear()
    g.b.stand["lage"] = lage(1)
    move(g, 1, 42)
    told = [row for name, a in g.aufrufe if name == "stellung" for row in a[0]]
    assert ("deck/1/stem/drums", 40) in told, "the core learns where the hand was before it gets the next value"
    assert stem_midi(g) == [bytes([0xBC, 24, 42])]
    assert len(mixes(g)) == 1


def test_showing_another_place_tells_the_core_at_once():
    g = with_faders(desk({6: machine(db=-200.0)}, show=F))
    move(g, 1, 40)
    g.aufrufe.clear()
    g.druecke("left_screen_right_3")   # G, a stream: the faders are stem faders again
    told = [row for name, a in g.aufrufe if name == "stellung" for row in a[0]]
    assert ("deck/1/stem/drums", 40) in told


def test_a_refused_level_is_named_and_not_believed():
    g = with_faders(desk({1: machine(db=-200.0)}))
    g.server.routes["/maschine/kanal"] = s8_fake.Refusal(409, fehler="kein_kern")
    move(g, 1, 40)
    assert g.b.places.notice(1) == "A: not changed, no answer from the core"
    assert g.b.desk.view(1, "machine", g.studio)["slots"][0]["db"] == -200.0


# -- ON -----------------------------------------------------------------------------------------------------------------

def test_on_mutes_the_unit_and_a_second_press_opens_it():
    g = desk({1: machine(units=("kick", "hat"))})
    g.druecke("left_on_2")
    g.later(1.0)
    g.druecke("left_on_2")
    assert mixes(g) == [("/maschine/kanal", {"platz": 1, "ziel": 2, "mute": True}),
                        ("/maschine/kanal", {"platz": 1, "ziel": 2, "mute": False})]
    assert g.midi == [] and not g.b.keys.muted, "no stem of the empty deck is muted"


def test_on_mutes_a_pattern_at_once_and_drops_the_change_that_waited_for_the_bar():
    g = desk(seqs={5: deck_of_patterns(2)}, show=E)
    g.b.places.waiting[5, "s1"] = {"mute": True, "due": 99.0, "side": 1}
    g.druecke("left_on_1")
    assert mixes(g) == [("/seq/befehle", {"platz": 5, "label": "S8 mute", "befehle": [
        {"befehl": "spur_aendern", "spur_id": "s1", "mute": True}]})]
    assert not g.b.places.waiting


def test_on_without_a_unit_and_on_an_empty_deck_elsewhere_sends_nothing():
    g = desk({1: machine()})
    g.druecke("left_on_3")
    g.druecke("left_screen_right_3")   # G, a stream: the deck is empty, there is no stem to mute
    g.druecke("left_on_1")
    assert g.midi == [] and mixes(g) == []


# -- the lamps ----------------------------------------------------------------------------------------------------------

def lamps(g, side=1):
    return s8_lights.key_levels(g.b, side)


@pytest.mark.parametrize("entry, play", [(machine(), False), (machine(muster=1), True), (machine(filled=()), None)])
def test_play_is_bright_when_it_runs_dim_when_it_can_start_and_dark_when_there_is_nothing(entry, play):
    assert lamps(desk({1: entry}))["play"] is play


def test_play_blinks_while_the_machine_waits_for_the_one(monkeypatch):
    g = desk({1: machine(wartend={"muster": 1, "ab_beat": 8})})
    seen = []
    for now in (100.0, 100.25):
        monkeypatch.setattr(s8_lights.time, "time", lambda now=now: now)
        seen.append(lamps(g)["play"])
    assert seen == [True, False]


def test_cue_sync_and_loop_are_dark_and_on_shows_the_mutes():
    g = desk({1: machine(units=("kick", "hat"), muted=(2,))})
    g.b.keys.sync[1] = True
    levels = lamps(g)
    assert (levels["cue"], levels["sync"], levels["loop"], levels["loop_ring"]) == (None, None, None, None)
    assert [levels[f"on_{n}"] for n in range(1, 5)] == [True, False, None, None], "lit = it sounds"
    assert lamps(desk({1: machine(units=UNITS)}))["loop_ring"] is False, "the LOOP knob turns pages: dim"


def test_the_seq_play_lamp_follows_the_group_and_the_transport():
    g = desk(seqs={5: deck_of_patterns()}, show=E)
    assert lamps(g)["play"] is False
    g.studio.transport = True
    assert lamps(g)["play"] is True
    g.studio.muted = True
    assert lamps(g)["play"] is False


def test_an_empty_deck_that_shows_nothing_to_play_is_dark():
    g = desk(show="left_screen_right_4")   # H, empty
    levels = lamps(g)
    assert (levels["play"], levels["cue"], levels["loop"]) == (None, None, None)
    assert [levels[f"on_{n}"] for n in range(1, 5)] == [None] * 4


def test_with_a_track_the_lamps_are_the_decks():
    g = desk({1: machine(muster=1)}, decks=lage(1))
    levels = lamps(g)
    assert (levels["play"], levels["cue"], levels["sync"]) == (False, False, False)
    assert [levels[f"on_{n}"] for n in range(1, 5)] == [True] * 4, "every stem sounds"


def test_the_stem_keys_of_a_deck_are_as_before():
    assert s8_deckkeys.NOTES_UNDER_SCREEN == range(35, 39)
