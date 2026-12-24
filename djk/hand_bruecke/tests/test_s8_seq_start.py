# SHIFT + PLAY on a SEQ place follows the page's PLAY of a deck (public/seq_field.js deckSpielSchritt): the group is muted or heard,
# on the next bar while the transport runs; the transport is only ever started, never stopped. Bridge with fake reports and a fake
# page server: no device, no network, no core.
import pytest

import s8_fake

SESSION = {"container": [{"buchstabe": b, "typ": t, "name": ""} for b, t in (
    ("A", "track"), ("B", "track"), ("C", "track"), ("D", "track"), ("E", "seq"), ("F", "seq"), ("G", "leer"), ("H", "leer"))]}


def project(own_muted, other_muted, status, rev=7):
    """GET /proj/aktuell?noten=zahl with the SEQ decks of E and F; `status` of the transport: 0 stands, 2 runs. The place of a SEQ
    group is named by the list of places, not by the group (read from a test instance of the page server)."""
    groups = [{"id": "g5", "mute": own_muted, "seq": {"schema": 2}}, {"id": "g6", "mute": other_muted, "seq": {"schema": 2}},
              {"id": "g1", "mute": False}]
    places = [{"typ": "track"}] * 4 + [{"typ": "seq", "gruppe": "g5"}, {"typ": "seq", "gruppe": "g6"}, {"typ": "leer"}, {"typ": "leer"},
                                       {"typ": "loops", "gruppe": "g1"}]
    tracks = [{"id": f"s{g}", "ausgang": {"art": "gruppe", "id": g}} for g in ("g5", "g6")]   # a pattern in each deck
    return {"slug": "live", "projekt": {"rev": rev, "gruppen": groups, "plaetze": places, "spuren": tracks},
            "kern": {"status": status}}


def desk(own_muted=True, other_muted=False, running=False):
    g = s8_fake.Geraet()
    g.b.stand["session"] = SESSION
    g.server.routes.update({"/proj/aktuell": project(own_muted, other_muted, 2 if running else 0), "/proj/aendern": {"rev": 8},
                            "/proj/transport": {"ok": True}})
    g.beat = 2.0 if running else None
    g.druecke("left_screen_right_1")
    return g


def shift_play(g):
    g.tasten("left_shift")
    g.tasten("left_shift", "left_play")
    g.tasten()


def group(gid, mute):
    return {"befehl": "gruppenspur_aendern", "gruppe_id": gid, "mute": mute}


def test_on_a_standing_transport_it_starts_this_deck_alone():
    g = desk(own_muted=True, other_muted=False)
    shift_play(g)
    assert [p for p, _ in g.server.posts()] == ["/proj/aendern", "/proj/transport"]
    assert g.server.posts()[0][1] == {"rev": 7, "label": "S8 SEQ play", "befehle": [group("g5", False), group("g6", True)]}
    assert g.server.posts()[1][1] == {"aktion": "start"}
    assert [m for m in g.midi if m[1] == 10] == [], "the deck gets no PLAY"


def test_a_deck_that_is_not_muted_still_needs_the_transport():
    g = desk(own_muted=False, other_muted=True)
    shift_play(g)
    assert g.server.posts() == [("/proj/transport", {"aktion": "start"})]


def test_on_a_running_transport_it_is_heard_on_the_next_bar():
    g = desk(own_muted=True, running=True)
    shift_play(g)
    assert g.server.posts() == [] and g.b.places.starting(5) is True
    g.later(1.0)
    assert g.server.posts() == [("/proj/aendern", {"rev": 7, "label": "S8 SEQ play", "befehle": [group("g5", False)]})]
    assert g.b.places.starting(5) is None


def test_a_playing_deck_is_muted_on_the_next_bar():
    g = desk(own_muted=False, other_muted=True, running=True)
    shift_play(g)
    assert g.server.posts() == [] and g.b.places.starting(5) is False
    g.later(1.0)
    assert g.server.posts() == [("/proj/aendern", {"rev": 7, "label": "S8 SEQ stop", "befehle": [group("g5", True)]})]


def test_the_change_uses_the_revision_of_the_moment_it_is_sent():
    g = desk(own_muted=True, running=True)
    shift_play(g)
    g.server.routes["/proj/aktuell"] = project(True, False, 2, rev=12)
    g.later(1.0)
    assert g.server.posts()[0][1]["rev"] == 12


def test_a_second_press_before_the_bar_takes_it_back():
    g = desk(own_muted=True, running=True)
    shift_play(g)
    shift_play(g)
    g.later(3.0)
    assert g.server.posts() == [] and g.b.places.starting(5) is None


@pytest.mark.parametrize("own, other, running", [(a, b, c) for a in (True, False) for b in (True, False) for c in (True, False)])
def test_the_transport_is_never_stopped(own, other, running):
    g = desk(own, other, running)
    for _ in range(3):
        shift_play(g)
        g.later(3.0)
    assert all(body == {"aktion": "start"} for path, body in g.server.posts() if path == "/proj/transport")


def test_a_refused_start_is_named():
    g = desk()
    g.server.routes["/proj/transport"] = s8_fake.Refusal(409, fehler="kein_kern")
    shift_play(g)
    assert g.b.places.notice(1) == "E: not started, no answer from the core"
