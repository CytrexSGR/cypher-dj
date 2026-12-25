# Tests of launchpad_player (the Launchpad as the loop grid: column = track, row = cell) and of its wiring in launchpad.lauf.
# No device and no page server: a fake device collects the SysEx, the player state is injected, posts go into a list.
import copy
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import konsole  # noqa: E402
import launchpad as lp  # noqa: E402
import launchpad_player as P  # noqa: E402
import s8_loopdeck  # noqa: E402
from test_launchpad import FakeGeraet, FakeTakt, stand as seq_stand  # noqa: E402


def lauf(z=None, wartend=None, verwaist=False):
    return {"zelle": z, "wartend": wartend, "verwaist": verwaist, "ab_beat": 0, "versatz_beats": 0, "zuletzt": z}


def spieler(zellen=None, laeufe=None):
    """A player of the stand: zellen {track: {cell: colour}}, laeufe {track: lauf}."""
    tracks = []
    for t in range(1, konsole.PLAYER_TRACKS + 1):
        zs = [None] * konsole.PLAYER_CELLS
        for n, farbe in (zellen or {}).get(t, {}).items():
            zs[n - 1] = {"name": "c", "farbe": farbe}
        tracks.append({"track": t, "zellen": zs, "lauf": (laeufe or {}).get(t) or lauf()})
    return {"group_id": "g", "raster": "takt", "tracks": tracks}


def raster(**k):
    r = P.PlayerRaster()
    r.setze(spieler(**k), [])
    return r


def pad(track, zeile, wert=127):
    return bytes([0x90, 10 * (9 - zeile) + track, wert])


def cc(nr, wert=127):
    return bytes([0xB0, nr, wert])


def farbe(i, f=1.0):
    return tuple(int(c // 2 * f) for c in s8_loopdeck.PALETTE[i])


def test_press_starts_the_cell_of_column_and_row():
    r = raster(zellen={3: {2: 0}, 8: {8: 1}})
    assert r.druck(pad(3, 2), 0.0) == [("/loopdeck/start", {"track": 3, "zelle": 2})]
    assert r.druck(pad(8, 8), 0.0) == [("/loopdeck/start", {"track": 8, "zelle": 8})]


def test_press_on_the_playing_cell_stops_the_track_and_empty_cells_do_nothing():
    r = raster(zellen={2: {1: 0, 4: 0}}, laeufe={2: lauf(4)})
    assert r.druck(pad(2, 4), 0.0) == [("/loopdeck/stopp", {"track": 2})]
    assert r.druck(pad(2, 1), 0.0) == [("/loopdeck/start", {"track": 2, "zelle": 1})], "another cell launches"
    assert r.druck(pad(2, 3), 0.0) == [] and r.druck(pad(5, 1), 0.0) == []
    assert r.druck(pad(2, 4, 0), 0.0) == [], "release"
    verwaist = raster(zellen={2: {4: 0}}, laeufe={2: lauf(4, verwaist=True)})
    assert verwaist.druck(pad(2, 4), 0.0) == [("/loopdeck/start", {"track": 2, "zelle": 4})], "an orphaned run launches"


def test_right_column_starts_the_scene_on_all_tracks_and_top_row_stops_a_track():
    r = raster()
    assert [r.druck(cc(n), 0.0) for n in (89, 79, 19)] == [[("/loopdeck/szene", {"zeile": z})] for z in (1, 2, 8)]
    assert [r.druck(cc(n), 0.0) for n in (91, 94, 98)] == [[("/loopdeck/stopp", {"track": t})] for t in (1, 4, 8)]
    assert r.druck(cc(91, 0), 0.0) == []


def test_no_live_project_is_dark_and_presses_do_nothing():
    r = P.PlayerRaster()
    r.setze(None, [])
    assert set(r.leds(0.0).values()) == {(0, 0, 0)}
    for d in (pad(1, 1), cc(89), cc(91)):
        assert r.druck(d, 0.0) == []


def test_leds_cover_the_whole_device():
    assert set(raster().leds(0.0)) == set(lp.alle_leds())


def test_colours_filled_dim_playing_full_waiting_blinks_at_2_hz():
    r = raster(zellen={1: {1: 3}, 2: {1: 5}, 3: {1: 7}, 4: {2: 9}},
               laeufe={2: lauf(1), 3: lauf(None, {"zelle": 1}), 4: lauf(2, {"zelle": None})})
    an, aus = r.leds(0.0), r.leds(0.25)
    assert an[81] == farbe(3, s8_loopdeck.DIMM) and aus[81] == an[81]
    assert an[82] == farbe(5) and aus[82] == farbe(5)
    assert an[83] == farbe(7) and aus[83] == farbe(7, s8_loopdeck.DIMM), "pending start blinks"
    assert an[74] == farbe(9) and aus[74] == farbe(9, s8_loopdeck.DIMM), "pending stop blinks"
    assert an[84] == (0, 0, 0)


def test_a_recording_cell_is_red_the_next_free_cells_of_the_track():
    r = raster(zellen={6: {1: 0, 3: 0}})
    r.setze(r.player, [{"track": 6, "zustand": "laeuft"}, {"track": 6, "zustand": "wartet"}, {"track": 7, "zustand": "fertig"}])
    an, aus = r.leds(0.0), r.leds(0.25)
    assert an[76] == P.ROT and aus[76] == P.ROT, "row 2 of track 6 is the first free cell"
    assert an[56] == P.ROT and aus[56] == (0, 0, 0), "the waiting one blinks, in row 4"
    assert an[87] == (0, 0, 0), "a finished order colours nothing"


def test_scene_and_stop_leds():
    r = raster(zellen={1: {2: 0}, 3: {4: 0}}, laeufe={3: lauf(4)})
    l = r.leds(0.0)
    assert l[89] == (0, 0, 0) and l[79] == P.SZENE_BELEGT and l[59] == P.SZENE_SPIELT
    assert l[93] == P.STOPP_AN and l[91] == P.STOPP_AUS


def test_pinned_top_right_key_stops_on_release_and_a_long_press_unpins():
    r = raster()
    r.anheften()
    assert r.leds(0.0)[98] == P.ANGEHEFTET
    assert r.druck(cc(98), 10.0) == [], "nothing yet: it could be the long press"
    assert r.druck(cc(98, 0), 10.2) == [("/loopdeck/stopp", {"track": 8})] and r.angeheftet
    assert r.druck(cc(98), 20.0) == []
    assert r.halten(20.3) is False and r.halten(20.0 + P.HALTEN_S) is True
    assert not r.angeheftet
    assert r.druck(cc(98, 0), 21.0) == [], "no stop after unpinning"


def test_shows_with_the_large_view_or_when_pinned_without_a_machine_in_front():
    r = raster()
    assert not r.zeigt(False, False) and r.zeigt(True, False) and r.zeigt(True, True)
    r.anheften()
    assert r.zeigt(False, False) and not r.zeigt(False, True), "a machine in front keeps its grid"


# -- the loop -----------------------------------------------------------------------------------------------------------------------------
def geraet_bild(g):
    """What the LEDs of the device show: every LED SysEx applied in order."""
    bild = {}
    for m in g.gesendet:
        if m[6] == 0x03:
            d = m[7:-1]
            for k in range(0, len(d), 5):
                bild[d[k + 1]] = tuple(d[k + 2:k + 5])
    return bild


class Studio:
    """The loop of launchpad.lauf with a fake device; `ansicht`, `vorn` and the player are changed by the test."""

    def __init__(self, vorn=lambda: None):
        self.g, self.stop, self.posts, self.sicht, self.gebraucht = FakeGeraet(), threading.Event(), [], None, []
        self.player = spieler(zellen={1: {1: 3}})
        s = seq_stand()
        self.t = threading.Thread(target=lp.lauf, kwargs=dict(
            stop=self.stop, log=lambda *a: None, geraet=self.g, hole=lambda: copy.deepcopy(s), schreibe=lambda *a: None, takt=FakeTakt(),
            bpm=lambda: 120.0, tick=0.005, vorn=vorn, schritte=lambda pfad: None, post=lambda p, k: self.posts.append((p, k)),
            ansicht=lambda: self.sicht, spieler=lambda: self.player, auftraege=lambda: [], gebraucht=self.gebraucht.append))
        self.t.start()

    def warte(self, bedingung):
        for _ in range(400):
            if bedingung():
                return True
            time.sleep(0.005)
        return False

    def ende(self):
        self.stop.set()
        self.t.join(3)


def test_the_large_view_shows_the_player_and_closing_it_restores_the_seq_picture():
    s = Studio()
    try:
        assert s.warte(lambda: any(v != (0, 0, 0) for v in geraet_bild(s.g).values()))
        time.sleep(0.05)
        vorher = geraet_bild(s.g)
        s.sicht = "studio"
        assert s.warte(lambda: geraet_bild(s.g).get(81) == farbe(3, s8_loopdeck.DIMM))
        assert s.gebraucht[-1] is True
        s.g.eingang.append(pad(1, 1))
        assert s.warte(lambda: s.posts)
        assert s.posts == [("/loopdeck/start", {"track": 1, "zelle": 1})]
        s.sicht = "deck"
        assert s.warte(lambda: geraet_bild(s.g) == vorher), {k: (v, geraet_bild(s.g)[k]) for k, v in vorher.items() if geraet_bild(s.g)[k] != v}
        assert s.gebraucht[-1] is False
    finally:
        s.ende()


def test_pin_in_seq_mode_keeps_the_player_and_a_long_press_returns_to_the_seq_picture():
    s = Studio()
    try:
        assert s.warte(lambda: geraet_bild(s.g))
        time.sleep(0.05)
        vorher = geraet_bild(s.g)
        s.g.eingang.append(cc(98))
        assert s.warte(lambda: geraet_bild(s.g).get(81) == farbe(3, s8_loopdeck.DIMM))
        s.g.eingang.append(cc(98, 0))   # release of the pinning press: no stop
        time.sleep(0.05)
        assert s.posts == []
        s.g.eingang.append(cc(98))
        assert s.warte(lambda: geraet_bild(s.g) == vorher)
        assert s.posts == []
    finally:
        s.ende()


def test_a_held_fill_is_released_when_the_player_takes_the_grid():
    v = {"platz": 2, "typ": "rawline", "nr": 1, "muster": 0, "belegt": [True], "fill": False, "modell": "rawline", "wartend": None}
    s = Studio(vorn=lambda: dict(v))
    try:
        assert s.warte(lambda: geraet_bild(s.g).get(93) not in (None, (0, 0, 0)))   # the machine's FILL lamp
        s.g.eingang.append(cc(93))
        assert s.warte(lambda: s.posts)
        s.sicht = "studio"
        assert s.warte(lambda: ("/maschine/fill", {"platz": 2, "an": 0}) in s.posts)
    finally:
        s.ende()


def test_a_grid_pinned_without_a_player_shows_the_pin_and_can_be_left():
    r = P.PlayerRaster()
    r.setze(None, [])
    r.anheften()
    assert r.leds(0.0)[P.PIN] == P.ANGEHEFTET
    assert r.druck(cc(P.PIN), 10.0) == [] and r.druck(cc(P.PIN, 0), 10.1) == [], "a short press stops nothing"
    assert r.angeheftet
    r.druck(cc(P.PIN), 20.0)
    assert r.halten(20.0 + P.HALTEN_S) is True and not r.angeheftet


def test_a_held_fill_is_released_when_another_machine_comes_to_the_front():
    v = {"platz": 2, "typ": "rawline", "nr": 1, "muster": 0, "belegt": [True], "fill": False, "modell": "rawline", "wartend": None}
    s = Studio(vorn=lambda: dict(v))
    try:
        assert s.warte(lambda: geraet_bild(s.g).get(93) not in (None, (0, 0, 0)))
        s.g.eingang.append(cc(93))
        assert s.warte(lambda: s.posts)
        v["platz"] = 3
        assert s.warte(lambda: ("/maschine/fill", {"platz": 2, "an": 0}) in s.posts)
    finally:
        s.ende()
