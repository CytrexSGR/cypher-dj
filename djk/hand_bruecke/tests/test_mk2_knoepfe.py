# Tests of the eight knobs of the MK2 in groove mode (mk2_knoepfe.Drehknoepfe and their use by mk2_box.Box). Pure: a fake netz serves the knob page, no I/O.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import mk2_box as B  # noqa: E402
import mk2_knoepfe as K  # noqa: E402
from nidrv import Event  # noqa: E402


def seite(seiten=3, nr=0, key="live/s1/g", zelle=0, **knoepfe):
    """A page answer of GET /maschine/knoepfe: k0=..., k7=... are the knobs (dicts), the rest free."""
    liste = [None] * 8
    for name, k in knoepfe.items():
        liste[int(name[1:])] = k
    return {"seite": nr, "seiten": seiten, "titel": "FILTER", "track_key": key, "zelle": zelle, "knoepfe": liste}


def knopf(param="k9", wert=0.5, **mehr):
    return {"param": param, "name": "Cutoff", "wert": wert, "text": f"{round(wert * 100)} %", **mehr}


def eintrag(n=16, laufend=None):
    return {"typ": "takt16", "spuren": [{"spur_id": f"s{k}", "name": f"T{k}", "lauf": laufend if k == 1 else None,
                                         "zellen": [{"id": "z", "name": "A", "farbe": 5, "laenge_beats": 4}] + [None] * 15} for k in range(1, n + 1)]}


class Netz:
    """netz, lage and uhr in one: the answer for the wished page is `antwort(key)`; posts are recorded. As the page server does, an answer shows the last
    live value of a knob (`lebt`: what was posted, or what another hand set)."""

    def __init__(self, antwort, e=None):
        self.antwort = antwort
        self.s = {"stand": {"2": e or eintrag()}, "fokus_spur_id": "s1", "projekt": None}
        self.posts, self.wunsch, self.eilig, self.zeit, self.fehler = [], None, False, 0.0, set()
        self.lage = self.uhr = self
        self.lebt = {}

    def knopf_wunsch(self, key, eilig=False):
        self.wunsch, self.eilig = key, eilig

    def sicht(self):
        a = None if self.wunsch is None else self.antwort(self.wunsch)
        if a is not None:
            platz, spur = self.wunsch[:2]
            a = {**a, "knoepfe": [k if k is None else {**k, "wert": self.lebt.get((platz, spur, k["param"]), k["wert"])} for k in a["knoepfe"]]}
        return {**self.s, "knoepfe": None if a is None else (self.wunsch, a, self.zeit)}

    def beat(self, jetzt):
        return None

    def post(self, pfad, body):
        self.posts.append((pfad, body))
        if pfad in self.fehler:
            raise OSError("HTTP 409")
        if pfad == "/maschine/live":
            self.lebt[(body["platz"], body["spur"], body["param"])] = body["wert"]
        return {"ok": True}

    def note(self, *a):
        pass


def box(n):
    b = B.Box(n, lambda *a: None, sender=lambda f: f())
    tick(b, n, 0.0)      # the first round wishes for the page
    tick(b, n, 0.001)    # the second one has it
    return b


def tick(b, n, t):
    n.zeit = t
    b.tick(t)


def taste(b, name, value=True):
    return b.taste(Event("button", name=name, value=value))


def live(n):
    return [p[1] for p in n.posts if p[0] == "/maschine/live"]


def gespeichert(n):
    return [p[1] for p in n.posts if p[0] == "/maschine/knopf"]


def test_the_wished_page_is_that_of_the_selected_track_and_its_shown_pattern():
    n = Netz(lambda key: seite(k0=knopf()))
    b = box(n)
    assert n.wunsch == (2, 1, 1, 0)
    b.gewaehlt = 3
    b.slot = 4
    tick(b, n, 0.1)
    assert n.wunsch == (2, 3, 4, 0)


def test_a_turn_is_relative_to_the_shown_value_and_sends_live():
    n = Netz(lambda key: seite(k0=knopf(wert=0.5)))
    b = box(n)
    b.dreh(0, 1)
    b.dreh(0, 1)
    tick(b, n, 0.05)
    assert live(n) == [{"platz": 2, "spur": 1, "param": "k9", "wert": 0.54, "track_key": "live/s1/g"}]
    assert b.bild_sicht()["knoepfe"]["knoepfe"][0]["wert"] == 0.54      # the picture follows the hand at once
    b.dreh(0, -1)
    tick(b, n, 0.1)
    assert live(n)[-1]["wert"] == 0.52


def test_shift_turns_fine_and_the_ends_hold_without_writes():
    n = Netz(lambda key: seite(k0=knopf(wert=0.5), k1=knopf("k10", 1.0)))
    b = box(n)
    taste(b, "shift")
    b.dreh(0, 1)
    tick(b, n, 0.05)
    assert live(n)[-1]["wert"] == 0.5025
    taste(b, "shift", False)
    n.posts.clear()
    b.dreh(1, 1)                                   # already at the top
    b.dreh(5, 1)                                   # a free knob
    tick(b, n, 0.1)
    tick(b, n, 1.0)
    assert [p for p in n.posts if p[1].get("param") != "k9"] == []


def test_one_live_write_per_knob_and_round_and_one_stored_write_per_grip():
    n = Netz(lambda key: seite(k0=knopf(wert=0.2)))
    b = box(n)
    for i in range(20):                            # 20 detents within 100 ms
        b.dreh(0, 1)
        tick(b, n, 0.005 * (i + 1))
    assert len(live(n)) <= 5, "at most one per 30 ms"
    assert gespeichert(n) == [], "nothing is stored while the hand turns"
    tick(b, n, 0.3)
    assert live(n)[-1]["wert"] == 0.6 and gespeichert(n) == []
    tick(b, n, 0.6)
    assert gespeichert(n) == [{"platz": 2, "spur": 1, "slot": 1, "param": "k9", "wert": 0.6, "track_key": "live/s1/g"}]
    tick(b, n, 2.0)
    assert len(gespeichert(n)) == 1


def test_after_the_grip_the_knob_follows_page_and_agent_again():
    stand = {"wert": 0.2}
    n = Netz(lambda key: seite(k0=knopf(wert=stand["wert"])))
    b = box(n)
    b.dreh(0, 5)
    tick(b, n, 0.05)
    assert b.bild_sicht()["knoepfe"]["knoepfe"][0]["wert"] == 0.3     # the answer is still the old one
    tick(b, n, 0.6)
    n.lebt[(2, 1, "k9")] = 0.9                                       # the agent moves it
    tick(b, n, 1.5)
    assert b.bild_sicht()["knoepfe"]["knoepfe"][0]["wert"] == 0.9
    b.dreh(0, -1)                                                    # and the next turn starts from there: no jump
    tick(b, n, 1.6)
    assert live(n)[-1]["wert"] == 0.88


def test_a_stepped_knob_latches_one_stage_per_three_detents():
    n = Netz(lambda key: seite(k0=knopf("k8", 0.0, stufen=3)))
    b = box(n)
    b.dreh(0, 1)
    b.dreh(0, 1)
    tick(b, n, 0.05)
    assert live(n) == []
    b.dreh(0, 1)
    tick(b, n, 0.1)
    assert live(n)[-1]["wert"] == 0.5
    for _ in range(3):
        b.dreh(0, 1)
    tick(b, n, 0.15)
    assert live(n)[-1]["wert"] == 1.0
    n.posts.clear()
    for _ in range(6):
        b.dreh(0, 1)                               # the last stage holds
    tick(b, n, 0.2)
    assert live(n) == []
    b.dreh(0, -1)
    b.dreh(0, -1)
    b.dreh(0, -1)
    tick(b, n, 0.25)
    assert live(n)[-1]["wert"] == 0.5


def test_a_knob_with_many_stages_latches_one_per_detent():
    n = Netz(lambda key: seite(k0=knopf("tune", 0.5, stufen=25)))
    b = box(n)
    b.dreh(0, 1)
    tick(b, n, 0.05)
    assert live(n)[-1]["wert"] == 13 / 24


def test_a_refused_live_write_is_not_stored():
    n = Netz(lambda key: seite(k0=knopf()))
    n.fehler.add("/maschine/live")
    b = box(n)
    b.dreh(0, 1)
    tick(b, n, 0.05)
    tick(b, n, 1.0)
    assert gespeichert(n) == []


def test_a_grip_is_stored_where_it_began_even_after_another_track_is_selected():
    n = Netz(lambda key: seite(k0=knopf()))
    b = box(n)
    b.dreh(0, 1)
    b.gewaehlt = 5
    tick(b, n, 0.05)
    tick(b, n, 0.6)
    assert gespeichert(n) == [{"platz": 2, "spur": 1, "slot": 1, "param": "k9", "wert": 0.52, "track_key": "live/s1/g"}]


def test_keys_above_the_displays_pick_the_page_bright_shown_dim_present_dark_none():
    n = Netz(lambda key: seite(seiten=3, nr=min(key[3], 2), k0=knopf()))
    b = box(n)
    leds = b.knopf_leds()
    assert [leds[f"top_{k}"] for k in range(1, 9)] == [127, 16, 16, 0, 0, 0, 0, 0]
    assert taste(b, "top_3") is True
    tick(b, n, 0.1)
    tick(b, n, 0.12)
    assert n.wunsch == (2, 1, 1, 2)
    assert [b.knopf_leds()[f"top_{k}"] for k in range(1, 9)] == [16, 16, 127, 0, 0, 0, 0, 0]
    assert taste(b, "top_6") is True               # there is no such page: nothing changes
    tick(b, n, 0.2)
    assert n.wunsch == (2, 1, 1, 2)


def test_a_track_with_fewer_pages_shows_its_last_one_and_the_wish_comes_back():
    seiten = {1: 6, 2: 1}
    n = Netz(lambda key: seite(seiten=seiten[key[1]], nr=min(key[3], seiten[key[1]] - 1), k0=knopf()))
    b = box(n)
    taste(b, "top_4")
    b.gewaehlt = 2
    tick(b, n, 0.1)
    tick(b, n, 0.12)
    assert [b.knopf_leds()[f"top_{k}"] for k in range(1, 9)] == [127] + [0] * 7
    b.gewaehlt = 1
    tick(b, n, 0.2)
    tick(b, n, 0.22)
    assert b.knopf_leds()["top_4"] == 127


def test_the_page_keys_stay_lit_while_the_next_page_is_on_its_way():
    n = Netz(lambda key: seite(seiten=3, nr=key[3], k0=knopf()) if key[3] == 0 else None)   # the other pages have not answered yet
    b = box(n)
    taste(b, "top_2")
    tick(b, n, 0.1)
    assert [b.knopf_leds()[f"top_{k}"] for k in range(1, 9)] == [16, 127, 16, 0, 0, 0, 0, 0]
    assert b.bild_sicht()["knoepfe"] is None                        # no names of the page before
    b.dreh(0, 1)
    tick(b, n, 0.2)
    assert n.posts == []                                            # and nothing to turn
    taste(b, "top_3")                                               # a second press is taken
    tick(b, n, 0.3)
    assert n.wunsch == (2, 1, 1, 2)


def test_the_desk_keeps_its_knobs_and_keys():
    n = Netz(lambda key: seite(k0=knopf()))
    b = box(n)
    taste(b, "control")
    assert b.dreh(0, 1) is False
    assert "top_1" not in b.knopf_leds() and taste(b, "top_2") is False
    tick(b, n, 1.0)
    assert n.posts == []


def test_no_data_yet_or_no_place_turns_nothing():
    n = Netz(lambda key: None)
    b = box(n)
    b.dreh(0, 1)
    n2 = Netz(lambda key: seite(k0=knopf()))
    n2.s = {"stand": {}, "fokus_spur_id": None, "projekt": None}
    b2 = box(n2)
    b2.dreh(0, 1)
    tick(b, n, 1.0)
    tick(b2, n2, 1.0)
    assert n.posts == [] and n2.posts == []
    assert b2.knopf_leds()["top_1"] == 0


def test_closing_stores_the_grip_that_has_not_rested():
    n = Netz(lambda key: seite(k0=knopf()))
    b = box(n)
    b.dreh(0, 1)
    b.schliessen()
    assert gespeichert(n) == [{"platz": 2, "spur": 1, "slot": 1, "param": "k9", "wert": 0.52, "track_key": "live/s1/g"}]


def test_the_wish_is_urgent_while_a_knob_turns():
    n = Netz(lambda key: seite(k0=knopf()))
    b = box(n)
    assert n.eilig is False
    b.dreh(0, 1)
    tick(b, n, 0.05)
    assert n.eilig is True
    tick(b, n, 2.0)
    assert n.eilig is False


def test_steps_are_small_enough_for_a_hand():
    assert K.FEIN < K.GROB <= 0.02


def test_while_another_pattern_waits_the_knobs_stay_on_the_one_that_sounds():
    n = Netz(lambda key: seite(zelle=1, k0=knopf()), e=eintrag(laufend={"muster": 1, "ab_beat": 0, "wartend": {"muster": 2, "ab_beat": 16}}))
    b = box(n)
    assert n.wunsch == (2, 1, 1, 0)
    n.s["stand"]["2"]["spuren"][0]["lauf"] = {"muster": 2, "ab_beat": 16, "wartend": None}
    tick(b, n, 0.1)
    assert n.wunsch == (2, 1, 2, 0)                  # it started: the knobs follow
    n.s["stand"]["2"]["spuren"][0]["lauf"] = {"muster": None, "ab_beat": 0, "wartend": {"muster": 3, "ab_beat": 32}}
    tick(b, n, 0.2)
    assert n.wunsch == (2, 1, 3, 0)                  # silent: the one that will play


def test_a_grip_ends_when_the_machine_behind_it_is_replaced():
    stand = {"key": "live/s1/takt-stimme", "wert": 0.2}
    n = Netz(lambda key: seite(key=stand["key"], k0=knopf(wert=stand["wert"])))
    b = box(n)
    b.dreh(0, 1)
    tick(b, n, 0.05)
    assert live(n)[-1]["track_key"] == "live/s1/takt-stimme"
    stand.update(key="live/s17/drums-909", wert=0.7)  # another track: same place, track number, knob name
    n.lebt.clear()
    tick(b, n, 0.1)
    assert b.bild_sicht()["knoepfe"]["knoepfe"][0]["wert"] == 0.7
    tick(b, n, 1.0)
    assert gespeichert(n) == [], "the old grip is not stored into the new machine"
    b.dreh(0, 1)
    tick(b, n, 1.1)
    assert live(n)[-1] == {"platz": 2, "spur": 1, "param": "k9", "wert": 0.72, "track_key": "live/s17/drums-909"}


def test_a_turn_right_after_the_replacement_starts_from_the_new_value():
    stand = {"key": "live/s1/a", "wert": 0.2}
    n = Netz(lambda key: seite(key=stand["key"], k0=knopf(wert=stand["wert"])))
    b = box(n)
    b.dreh(0, 1)
    stand.update(key="live/s9/b", wert=0.7)
    n.lebt.clear()
    b.dreh(0, 1)                                      # before the next round of the box
    tick(b, n, 0.05)
    assert live(n) == [{"platz": 2, "spur": 1, "param": "k9", "wert": 0.72, "track_key": "live/s9/b"}]


def test_a_value_another_hand_set_wins_over_the_resting_grip():
    n = Netz(lambda key: seite(k0=knopf()))
    b = box(n)
    b.dreh(0, 1)
    tick(b, n, 0.03)
    assert live(n)[-1]["wert"] == 0.52
    n.lebt[(2, 1, "k9")] = 0.2                        # the agent, 0.2 s after the last detent
    tick(b, n, 0.2)
    assert b.bild_sicht()["knoepfe"]["knoepfe"][0]["wert"] == 0.2
    tick(b, n, 1.0)
    assert gespeichert(n) == [], "the grip is not stored over it"
    b.dreh(0, 1)
    tick(b, n, 1.1)
    assert live(n)[-1]["wert"] == 0.22                # no jump back


def test_the_values_of_another_pattern_do_not_end_a_grip():
    zelle = {"spielt": 1}
    n = Netz(lambda key: seite(zelle=zelle["spielt"], k0=knopf()))
    b = box(n)
    b.dreh(0, 1)
    tick(b, n, 0.03)
    zelle["spielt"] = 2                               # pattern 2 started and brought its kit; the box has not seen it in the stand yet
    n.lebt[(2, 1, "k9")] = 0.8
    tick(b, n, 0.2)
    tick(b, n, 0.6)
    assert [(p["slot"], p["wert"]) for p in gespeichert(n)] == [(1, 0.52)]
