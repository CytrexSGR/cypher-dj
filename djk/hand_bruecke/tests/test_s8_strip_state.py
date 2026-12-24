# The touch strip and the PLAY light go by /zustand/deck (10 Hz), not by the older /lage: a running deck is bent, a stopped one is
# scratched. The grip stays with the deck it took hold of. Fake reports, no device, no network.
import pytest

import s8_fake
from test_s8_decks import TRACKS
from test_s8_places import desk


class Studio:
    """What the screen loop hears from the core about the decks."""

    def __init__(self, **status):
        self.status = {int(k[1:]): v for k, v in status.items()}

    def deck_fields(self, deck):
        s = self.status.get(deck)
        return None if s is None else {"deck": deck, "status": s, "basis_bpm": 120.0, "faktor": 1.0}

    def has_stems(self, deck):
        return None


def strip_desk(lage_status, studio=None):
    g = desk(TRACKS)
    g.b.stand["lage"] = {"decks": [{"deck": n, "status": lage_status} for n in (1, 2, 3, 4)], "uhr": {"bpm": 120.0}}
    if studio:
        g.b.stand["studio"] = studio
    return g


def touch(g, pos, side="left"):
    g.tasten(strip={side: pos})


def scrubs(g):
    return [c[1] for c in g.aufrufe if c[0] == "scrub"]


@pytest.mark.parametrize("lage, core, moves", [(1, 2, False), (2, 1, True)])
def test_the_newest_deck_state_decides_between_bend_and_scratch(lage, core, moves):
    """Scratch moves the track by the finger's way at once; a bend of one still report adds nothing."""
    g = strip_desk(lage, Studio(d1=core))
    g.tasten()
    touch(g, 300)
    g.b.strip_griff[1]["t"] -= 1.0      # a second later, so a bend would hardly count the small move
    touch(g, 301)
    assert g.b.strip_griff[1]["art"] == ("scratch" if moves else "bend")


def test_without_an_event_the_state_of_the_page_counts():
    g = strip_desk(2)
    g.tasten()
    touch(g, 300)
    assert g.b.strip_griff[1]["art"] == "bend"


def test_the_grip_stays_with_its_deck_when_the_side_changes_deck():
    g = strip_desk(1)
    g.tasten()
    touch(g, 300)
    g.tasten("left_screen_left_3", strip={"left": 320})
    touch(g, 340)
    touch(g, 0)
    assert [s[0] for s in scrubs(g)] == [1] * len(scrubs(g)) and scrubs(g)[-1][1] == 0, "released on the deck it gripped"


def test_the_play_light_follows_the_newest_state():
    g = strip_desk(1, Studio(d1=2))
    assert g.b.deck_state(1)["status"] == 2
    g.b.stand["studio"] = Studio()
    assert g.b.deck_state(1)["status"] == 1
    assert g.b.deck_state(9) == {}
