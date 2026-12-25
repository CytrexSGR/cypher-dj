# Tests of apc_produktion (the APC20 as the project mixer in PRODUCTION): what each control sends, the LEDs, the track step.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import apc_production as A  # noqa: E402

SP = [{"nr": 3, "id": "s3", "mute": True, "solo": False, "arm": False}, {"nr": 4, "id": "s4", "mute": False, "solo": True, "arm": True}]
LAGE = {"produktion": True, "bank": 0, "laeuft": False, "spalten": SP + [None] * 6, "spuren": [{"id": "s3"}, {"id": "s4"}, {"id": "s9"}]}


def test_faders_go_to_the_track_rows_on_channel_16():
    assert A.uebersetze(bytes([0xB0, 7, 100]), LAGE) == [("kern", bytes([0xBF, 2, A.fader_cc(100)]))], "column 1 = track nr 3"
    assert A.uebersetze(bytes([0xB1, 7, 5]), LAGE) == [("kern", bytes([0xBF, 3, A.fader_cc(5)]))]
    assert A.uebersetze(bytes([0xB2, 7, 5]), LAGE) == [], "a column without a track"
    assert A.uebersetze(bytes([0xB0, 14, 90]), LAGE) == [("kern", bytes([0xBE, 100, A.fader_cc(90)]))], "master fader = pm/fader"


def test_buttons_mute_solo_arm():
    assert A.uebersetze(bytes([0x90, 50, 127]), LAGE) == [("kern", bytes([0x9F, 2, 127]))], "activator = mute of track 3"
    assert A.uebersetze(bytes([0x80, 50, 127]), LAGE) == [("kern", bytes([0x8F, 2, 0]))]
    assert A.uebersetze(bytes([0x91, 49, 127]), LAGE) == [("kern", bytes([0x9E, 3, 127]))], "solo = channel 15 note nr - 1"
    assert A.uebersetze(bytes([0x91, 48, 127]), LAGE) == [("http", "/controller/pult/arm", {"nr": 4})]
    assert A.uebersetze(bytes([0x81, 48, 127]), LAGE) == [], "arm acts on the press only"
    assert A.uebersetze(bytes([0x90, 53, 127]), LAGE) == [], "the clip grid does nothing in PRODUCTION"
    assert A.uebersetze(bytes([0x90, 82, 127]), LAGE) == []


def test_the_cue_level_knob_turns_the_headphone_mix_in_production_too():
    import json
    for data in (bytes([0xB0, 47, 1]), bytes([0xB0, 47, 127])):   # one detent right / left (two's complement), passed on unchanged
        assert A.uebersetze(data, LAGE) == [("kern", data)]
    assert A.uebersetze(bytes([0xB1, 47, 1]), LAGE) == [], "only the knob of channel 1"
    for name in ("pult.json", "apc20.json"):
        d = json.loads((Path(__file__).resolve().parents[2] / "config" / "controller" / name).read_text())
        zeilen = [e for e in d["eintraege"] if e["ziel"] == "cue/mix" and e["nachricht"]["kanal"] == 1 and e["nachricht"]["nr"] == 47]
        assert [(e["art"], e["kodierung"]) for e in zeilen] == [("relativ", "zweierkomplement")], name


def test_start_stop_is_channel_14_note_120():
    assert A._start_stopp() == [("kern", bytes([0x9D, 120, 127])), ("kern", bytes([0x8D, 120, 0]))]


def test_pult_json_maps_all_128_tracks_without_clashes():
    import json
    d = json.loads((Path(__file__).resolve().parents[2] / "config" / "controller" / "pult.json").read_text())
    es = d["eintraege"]
    assert len(es) <= 512
    schluessel = [(e["nachricht"]["typ"], e["nachricht"]["kanal"], e["nachricht"]["nr"]) for e in es]
    assert len(schluessel) == len(set(schluessel)), "no two entries share (typ, kanal, nr)"
    nach = {}
    for e in es:
        nach.setdefault(e["ziel"], []).append((e["nachricht"]["typ"], e["nachricht"]["kanal"], e["nachricht"]["nr"]))
    for nr in range(1, 129):
        assert nach.get(f"spur/{nr}/fader") == [("cc", 16, nr - 1)], nr
        assert nach.get(f"spur/{nr}/mute") == [("note", 16, nr - 1)], nr
        assert nach.get(f"spur/{nr}/solo") == [("note", 15, nr - 1)], nr
    assert nach.get("pm/fader") == [("cc", 15, 100)]
    assert nach.get("arr/start_stopp") == [("note", 14, 120)]


def test_shift_functions_from_the_cc16_burst():
    assert A.uebersetze(bytes([0xB0, 16, 0]), LAGE) == A._start_stopp(), "play while stopped starts"
    assert A.uebersetze(bytes([0xB0, 16, 0]), {**LAGE, "laeuft": True}) == [], "play while running does nothing"
    assert A.uebersetze(bytes([0xB1, 16, 0]), {**LAGE, "laeuft": True}) == A._start_stopp(), "stop while running stops"
    assert A.uebersetze(bytes([0xB1, 16, 0]), LAGE) == []
    assert A.uebersetze(bytes([0xB0, 17, 0]), LAGE) == [], "only CC 16 of a burst triggers"
    assert A.uebersetze(bytes([0xB4, 16, 0]), LAGE) == [("http", "/controller/pult/bank", {"schritt": -1})]
    assert A.uebersetze(bytes([0xB5, 16, 0]), LAGE) == [("http", "/controller/pult/bank", {"schritt": 1})]
    assert A.uebersetze(bytes([0xB6, 16, 0]), LAGE) == [("fokus", -1)]
    assert A.uebersetze(bytes([0xB7, 16, 0]), LAGE) == [("fokus", 1)]
    assert A.uebersetze(bytes([0xB2, 16, 0]), LAGE) == [], "rec is not used yet"


def test_leds_and_neighbour():
    l = A.leds(LAGE)
    assert l[(0, 50)] == 127 and l[(0, 49)] == 0 and l[(1, 49)] == 127 and l[(1, 48)] == 127
    assert l[(2, 50)] == 0 and l[(0, 53)] == 0 and l[(0, 82)] == 0
    assert A.nachbar(LAGE["spuren"], "s4", 1) == "s9" and A.nachbar(LAGE["spuren"], "s3", -1) is None
    assert A.nachbar(LAGE["spuren"], None, 1) == "s3"


def test_kern_leds_wait_in_production_and_come_back():
    gesendet = []
    p = A.ApcProduktion(lambda *a: None, gesendet.append, lambda b: None, holen=lambda *a: {})
    p.lage = {"produktion": True}
    assert p.vom_kern(bytes([0x90, 57, 1])) is False, "in PRODUCTION a DJ LED waits"
    p.lage = {}
    assert p.vom_kern(bytes([0x91, 57, 0])) is True
    assert p.dj_leds == {(0, 57): bytes([0x90, 57, 1]), (1, 57): bytes([0x91, 57, 0])}


def test_fader_taper_is_the_page_taper():
    import re
    js = (Path(__file__).resolve().parents[2] / "ui" / "public" / "production" / "fader_curve.js").read_text()
    anker = re.search(r"export const ANKER = (\[\[.*?\]\]);", js).group(1)
    assert [tuple(x) for x in __import__("json").loads(anker)] == [tuple(x) for x in A.ANKER], "the bridge reads the fader like the page"
    assert A.fader_cc(0) == 0 and A.fader_cc(3) == 0, "the bottom is off"
    assert A.fader_cc(127) == 127, "the top is +6 dB"
    db = lambda cc: A.DB_MIN + cc / 127 * (A.DB_MAX - A.DB_MIN)
    assert abs(db(A.fader_cc(108)) - A.db_von_pos(108 / 127)) < 0.3, "0 dB sits at 85 % like on the page"
    assert abs(A.db_von_pos(0.5) - (-18)) < 1e-9, "half travel = -18 dB, as the page's fader at half travel"


class Einmal:
    """A stop flag that lets a poll loop run exactly one round."""

    def __init__(self):
        self.n = 0

    def is_set(self):
        self.n += 1
        return self.n > 1

    def wait(self, s):
        pass


class Bruecke:
    """The pult bridge with its APC20 side only: fake page server, fake device, fake core port."""

    def __init__(self):
        import threading
        import apc_record
        import apc_session
        import pult_bridge as pult_bruecke
        b = self.b = pult_bruecke.Bruecke.__new__(pult_bruecke.Bruecke)
        self.lage, self.leds = {"produktion": False}, []
        b.lock, b.apc_konsole = threading.Lock(), set()
        b.senden = lambda data: None
        b.apc = A.ApcProduktion(lambda *a: None, self.leds.append, lambda data: None, holen=lambda *a: self.lage)
        b.apc_session = apc_session.ApcSession(lambda *a: None, self.leds.append, ansicht=lambda: b.apc.lage.get("ansicht"))
        b.apc_record = apc_record.ApcRecord(lambda *a: None, self.leds.append)

    def poll(self, lage):
        self.lage = lage
        self.b.apc._abfrage(Einmal())

    def fader(self, column, value):
        self.b.vom_apc20(bytes([0xB0 | column, 7, value]))

    def master(self, value):
        self.b.vom_apc20(bytes([0xB0, 14, value]))

    def told(self):
        """{row: position} told to the core since the last call."""
        rows = {}
        while not self.b.apc.q.empty():
            a = self.b.apc.q.get_nowait()
            assert a[1] == "/controller/stellung"
            rows.update({r["pfad"]: r["wert"] for r in a[2]["stellungen"]})
        return rows


def pos(raw):
    return round(raw / 127, 4)


def pos_spur(raw):
    """The position of a project row: the CC the core gets on its linear entry, not the raw fader value."""
    return round(A.fader_cc(raw) / 127, 4)


def test_leaving_production_tells_the_core_where_the_dj_faders_stand():
    s = Bruecke()
    s.fader(0, 127)
    s.master(100)
    s.poll(LAGE)
    s.told()
    s.fader(0, 0)          # mixes project track 3; the core does not see deck/1/fader move
    s.fader(2, 40)         # a column without a track moves physically too
    s.master(20)
    s.poll(LAGE)
    assert s.told() == {}, "nothing changed what the faders drive"
    s.poll({"produktion": False})
    assert s.told() == {"deck/1/fader": 0.0, "pad/1/fader": pos(40), "master/pegel": pos(20)}
    s.poll({"produktion": False})
    assert s.told() == {}, "once"


def test_a_dj_fader_not_moved_in_production_is_not_told_again():
    s = Bruecke()
    s.fader(0, 127)
    s.poll(LAGE)
    s.poll({"produktion": False})
    assert "deck/1/fader" not in s.told()


def test_entering_production_tells_the_core_where_the_project_faders_stand():
    s = Bruecke()
    s.fader(0, 90)
    s.fader(1, 30)
    s.fader(2, 30)         # no track in column 3
    s.master(100)
    assert s.told() == {}
    s.poll(LAGE)
    assert s.told() == {"spur/3/fader": pos_spur(90), "spur/4/fader": pos_spur(30), "pm/fader": pos_spur(100)}


def test_another_bank_tells_the_core_where_its_faders_stand_at_once():
    import threading
    import time
    s = Bruecke()
    s.fader(0, 90)
    s.poll(LAGE)
    s.told()
    bank = {**LAGE, "bank": 1, "spalten": [{"nr": 9, "id": "s9", "mute": False, "solo": False, "arm": False}] + [None] * 7}
    posted = []

    def holen(pfad, body=None):
        if pfad == "/controller/stellung":
            posted.append(body)
        return bank if pfad == "/controller/pult/bank" else {"ok": True}

    s.b.apc.holen = holen
    threading.Thread(target=s.b.apc._arbeit, daemon=True).start()
    s.b.apc.q.put(("http", "/controller/pult/bank", {"schritt": 1}))
    end = time.monotonic() + 3.0
    while not posted and time.monotonic() < end:
        time.sleep(0.005)
    assert posted == [{"stellungen": [{"pfad": "spur/9/fader", "wert": pos_spur(90)}]}]


def test_a_replugged_apc20_gets_the_lamps_of_production_and_session_again(monkeypatch):
    import hand_link
    monkeypatch.setattr(hand_link, "link", lambda *a: None)
    s = Bruecke()
    s.b.seq = type("Seq", (), {"connect_from": lambda self, *a: None, "connect_to_state": lambda self, *a: "new"})()
    s.b.p_apc_ein, s.b.p_apc_aus, s.b.p_hand = 1, 2, 3
    s.b.apc_pages = type("Pages", (), {"weg": lambda self: None})()
    mute, cell = bytes([0x90, 50, 127]), bytes([0x90, 53, 1])
    s.poll(LAGE)
    s.b.apc_session._zeige([(0, 53, 1)])
    assert mute in s.leds and cell in s.leds
    s.leds.clear()
    s.b.verbinden()        # the cable was pulled and put back: the device is dark
    s.poll(LAGE)
    s.b.apc_session._zeige([(0, 53, 1)])
    assert mute in s.leds, "PRODUCTION lamps again"
    assert cell in s.leds, "SESSION grid again"

