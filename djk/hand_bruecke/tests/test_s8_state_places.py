# What the screen loop reads for a shown machine, SEQ deck or module: when it reads again, and how the envelope of a channel grows.
# A fake of the page server's answers: no device, no network.
import base64

import pytest

import s8_display as s8_anzeige


class Page:
    def __init__(self):
        self.asked, self.answers = [], {}

    def __call__(self, pfad, timeout=0.5, roh=False):
        self.asked.append(pfad)
        answer = self.answers.get(pfad.split("?")[0])
        if answer is None:
            raise OSError("no answer")
        return answer


@pytest.fixture
def stand(monkeypatch):
    page = Page()
    monkeypatch.setattr(s8_anzeige, "holen", page)
    monkeypatch.setattr(s8_anzeige.Stand, "_strom", lambda self: None)   # no event stream
    s = s8_anzeige.Stand(lambda *a: None)
    s.start = lambda fn: fn()
    s.page, s.t = page, 100.0
    s.jetzt = lambda: s.t
    return s


def read(stand, what):
    return [p for p in stand.page.asked if p.startswith(what)]


def test_machines_patterns_and_mutes_of_a_place(stand):
    places = [{"typ": "track"}] * 4 + [{"typ": "seq", "gruppe": "g5"}, {"typ": "strudel", "gruppe": "g1"}]
    stand.page.answers = {"/maschine/stand": {"6": {"typ": "rawline"}}, "/seq/stand": {"5": {"folgen": []}},
                          "/proj/aktuell": {"projekt": {"plaetze": places, "gruppen": [{"id": "g5", "mute": True, "seq": {"schema": 2}},
                                                                                       {"id": "g1", "mute": False}]}}}
    assert stand.machine(6) == {"typ": "rawline"} and stand.machine(1) is None
    assert stand.seq_platz(5) == {"folgen": []}
    assert stand.group_muted(5) is True and stand.group_muted(6) is None


def test_the_levels_of_the_patterns_come_with_the_project(stand):
    stand.page.answers = {"/proj/aktuell": {"projekt": {"spuren": [{"id": "s1", "fader_db": -6.0}, {"id": "s2", "fader_db": 0}]}}}
    assert stand.track_faders() == {"s1": -6.0, "s2": 0}
    assert read(stand, "/proj") == ["/proj/aktuell?noten=zahl"] and stand.group_muted(5) is None


def test_tracks_without_a_note_are_named(stand):
    cell = {"noten": [{"ton": 36, "beat": 0}]}
    tracks = [{"id": "unit", "clips": [], "mzellen": [None, cell]}, {"id": "no-cell", "clips": [], "mzellen": [None, None]},
              {"id": "empty-cell", "clips": [], "mzellen": [{"noten": []}]}, {"id": "pattern", "clips": [{"noten_zahl": 4}]},
              {"id": "new-pattern", "clips": [{"noten_zahl": 0}]}, {"id": "audio", "clips": [{"art": "audio"}]}, {"id": "unknown"}]
    stand.page.answers = {"/proj/aktuell": {"projekt": {"spuren": tracks}}}
    assert stand.silent_tracks() == {"no-cell", "empty-cell", "new-pattern"}
    assert read(stand, "/proj") == ["/proj/aktuell?noten=zahl"], "the same read as the levels and mutes"


def test_they_are_read_again_after_their_events(stand):
    stand.page.answers = {"/maschine/stand": {}, "/seq/stand": {}, "/proj/aktuell": {"projekt": {}}}

    def counts():
        stand.machine(6), stand.seq_platz(5), stand.group_muted(5)
        return [len(read(stand, p)) for p in ("/maschine", "/seq", "/proj")]

    assert counts() == [1, 1, 1] == counts()
    stand.take({"a": "maschine", "f": {"platz": 6, "spur": "s", "werte": {"k1": 0.5}}})
    assert counts() == [1, 1, 1], "a turned knob changes no pattern"
    stand.take({"a": "maschine", "f": {"platz": 6, "lauf": {}}})
    assert counts() == [2, 1, 1]
    stand.take({"a": "seq", "f": {"platz": 5}})
    assert counts() == [2, 2, 2]
    stand.take({"a": "proj", "f": {}})
    assert counts() == [3, 3, 3]


def scope(w, peaks, stride=7, **more):
    data = bytes(b for p in peaks for b in [p] + [9] * (stride - 1))
    return dict({"empty": False, "w": w, "stride": stride, "channels": {"place/7": base64.b64encode(data).decode()}}, **more)


def test_the_envelope_grows_with_every_read(stand):
    stand.page.answers = {"/scope/live": scope(1000, range(1, 4))}
    assert stand.envelope("place/7") == bytes(range(1, 4))
    stand.t += 0.2
    stand.page.answers = {"/scope/live": scope(1015, range(4, 6))}
    assert stand.envelope("place/7") == bytes(range(1, 6))
    assert read(stand, "/scope/live") == ["/scope/live?channels=place/7", "/scope/live?channels=place/7&since=1000"]
    stand.t += 0.2
    stand.page.answers = {"/scope/live": scope(20, [6], restart=True)}
    assert stand.envelope("place/7") == bytes([6])
    stand.t += 0.2
    stand.page.answers = {"/scope/live": scope(9000, [7] * 500, gap=8000)}
    assert stand.envelope("place/7") == bytes([7] * 400), "two seconds at most"


def test_an_old_or_empty_envelope_is_not_drawn(stand):
    stand.page.answers = {"/scope/live": scope(1000, [1])}
    assert stand.envelope("place/7")
    stand.t += 1.5
    stand.page.answers = {}
    assert stand.envelope("place/7") is None, "the server does not answer"
    stand.t += 0.2
    stand.page.answers = {"/scope/live": {"empty": True, "reason": "no_ring"}}
    assert stand.envelope("place/7") is None
