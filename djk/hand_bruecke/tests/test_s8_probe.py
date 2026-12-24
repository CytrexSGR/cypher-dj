# The probe of the S8 (s8_probe.py) against an invented device whose keys, dials and lights sit elsewhere than in the foreign
# table: the answers are replayed as input reports, and the files the probe writes are read back the way the bridge reads them.
# No device, no network, nothing to the studio.
import json
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import s8_map as K  # noqa: E402
import s8_led  # noqa: E402
import s8_probe  # noqa: E402

DEFAULT_KEYS = K.key_map()
DEFAULT_CARD = s8_led.lade_karte(Path(__file__).resolve().parents[1] / "s8_leds.json")
TRUE = dict(DEFAULT_KEYS["keys"])
# the invented device: display keys 1 and 2 of the left screen swapped, SYNC and FLUX swapped on both sides
for a, b in (("left_screen_left_1", "left_screen_left_2"), ("left_sync", "left_flux"), ("right_sync", "right_flux")):
    TRUE[a], TRUE[b] = TRUE[b], TRUE[a]
DIALS = {"right_screen_encoder_1": 9, "right_screen_encoder_2": 13, "right_screen_encoder_3": 11, "right_screen_encoder_4": 15}
TEMPO = (3, 4)
LIT = {25, 26, 30, 38, 41, 45, 47, 49, 51, 53, 54, 56, 57, 59, 60, 61}   # first offsets of the deck lamps that work


class Hand:
    """Answers the probe the way a person at the invented device would: one report per step."""

    def __init__(self, probe, keys=TRUE, silent=(), pause=2.0):
        self.p, self.keys, self.silent, self.pause = probe, keys, set(silent), pause
        self.t = probe.started
        self.tempo = 0
        self.seen = []

    def report(self, *bits, byte3=0):
        r = bytearray(41)
        r[0] = 0x01
        for byte, mask in bits:
            r[byte] |= mask
        r[3] = byte3
        self.p.report(bytes(r), self.t)

    def dial(self, byte, value):
        r = bytearray(109)
        r[0] = 0x02
        r[byte], r[byte + 1] = value & 0xFF, value >> 8
        self.p.report(bytes(r), self.t)

    def step(self):
        s = self.p.step
        self.t += self.pause
        self.seen.append((s.kind, s.name, self.p.lights()))
        if s.kind == "intro" or s.name in self.silent:
            self.t += 30
        elif s.kind == "key":
            self.report(self.keys[s.name])
            self.report()
        elif s.kind == "dial":
            for v in (0, 40, 80, 120):
                self.dial(DIALS[s.name], v)
        elif s.kind == "tempo":
            for _ in range(4):
                self.tempo += 1
                self.report(byte3=self.tempo % 16 << TEMPO[1])
        elif s.kind in ("lamp", "read"):
            lit = s.kind == "read" or (any(offsets[0] in LIT for offsets in s.lamps.values()) if s.report == 0x80 else s.name == "mixer")
            self.report(self.keys["left_pad_1" if lit else "left_pad_2"])
            self.report()
        self.p.tick(self.t)

    def run(self):
        while not self.p.finished:
            self.step()
        return self


def probe():
    return s8_probe.Probe(DEFAULT_KEYS, DEFAULT_CARD, 1000.0)


@pytest.fixture(scope="module")
def answered():
    p = probe()
    hand = Hand(p).run()
    return p, hand


def test_the_key_layout_the_bridge_reads_afterwards_is_the_one_of_the_device(answered, tmp_path):
    p, _ = answered
    p.write(tmp_path, tmp_path / "report.json")
    bits = {name: (byte, mask) for name, byte, mask, _, _ in K.tasten(tmp_path / "s8_keys.json")}
    probed = [n for n in TRUE if n.startswith(("left_", "right_", "xfader_"))]
    assert {n: list(bits[n]) for n in probed} == {n: list(TRUE[n]) for n in probed}
    assert dict(K.encoder(tmp_path / "s8_keys.json"))["right_screen_encoder_2"] == 13
    assert K.tempo(tmp_path / "s8_keys.json") == TEMPO
    assert K.key_map(tmp_path / "s8_keys.json")["probed"]


def test_only_the_lights_he_saw_are_in_the_card(answered, tmp_path):
    p, _ = answered
    p.write(tmp_path, tmp_path / "report.json")
    card = s8_led.lade_karte(tmp_path / "s8_leds.json")
    assert card["deck"]["play"] == [60] and card["deck"]["sync"] == [57, 58] and card["deck"]["loop_ring"] == list(range(61, 69))
    assert [card["deck"][f"fx_{n}"] for n in range(1, 5)] == [[26], [27], [28], [29]]
    assert card["deck"]["screen_left_1"] == [30] and card["deck"]["screen_right_4"] == [37]
    assert "hotcue" in card["deck"] and card["mixer"]["fx_1_a"] == [47] and card["mixer"]["fx_2_d"] == [54]


def test_it_stays_within_five_minutes_and_asks_every_key_once(answered):
    p, hand = answered
    assert hand.t - p.started <= s8_probe.TOTAL_S
    asked = [name for kind, name, _ in hand.seen if kind == "key"]
    assert len(asked) == len(set(asked))
    for side in ("left", "right"):
        for n in range(1, 5):
            assert f"{side}_screen_left_{n}" in asked and f"{side}_screen_right_{n}" in asked
    for name in ("left_browse_press", "left_loop_press", "left_sync", "left_flux", "left_hotcue", "left_freeze", "left_remix",
                 "left_back", "left_capture", "left_edit", "left_fx_select", "left_fx_1", "left_on_4", "right_sync"):
        assert name in asked, name


def test_the_right_side_is_asked_key_by_key_when_it_does_not_mirror_the_left(tmp_path):
    keys = dict(TRUE)
    keys["right_sync"], keys["right_back"] = TRUE["right_back"], TRUE["right_sync"]
    p = probe()
    hand = Hand(p, keys=keys, pause=1.0).run()
    assert "right_back" in [name for _, name, _ in hand.seen]
    p.write(tmp_path, tmp_path / "report.json")
    bits = {name: [byte, mask] for name, byte, mask, _, _ in K.tasten(tmp_path / "s8_keys.json")}
    assert bits["right_sync"] == keys["right_sync"] and bits["right_back"] == keys["right_back"]


def test_a_step_without_an_answer_keeps_the_table_and_never_leaves_two_names_on_one_bit(tmp_path):
    p = probe()
    Hand(p, silent={"left_flux"}).run()      # SYNC is found on the bit the table calls FLUX
    p.write(tmp_path, tmp_path / "report.json")
    bits = {name: [byte, mask] for name, byte, mask, _, _ in K.tasten(tmp_path / "s8_keys.json")}
    assert bits["left_sync"] == DEFAULT_KEYS["keys"]["left_flux"] and "left_flux" not in bits
    assert bits["left_shift"] == DEFAULT_KEYS["keys"]["left_shift"]
    assert len({tuple(v) for v in bits.values()}) == len(bits)


def test_a_key_already_named_is_not_taken_twice():
    p = probe()
    hand = Hand(p)
    while p.step.name != "left_screen_left_1":
        hand.step()
    hand.step()
    first = p.step.name
    hand.report(TRUE["left_screen_left_1"])   # the key of the step before
    assert p.step.name == first and "already" in p.message


def test_nothing_answered_changes_nothing(tmp_path):
    p = probe()
    t = 1000.0
    while not p.finished:
        t += 1.0
        p.tick(t)
    assert t - 1000.0 <= s8_probe.TOTAL_S + 1
    assert p.write(tmp_path, tmp_path / "report.json") is False and list(tmp_path.glob("*.json")) == []


def test_the_lamps_of_a_step_light_on_the_report_of_their_section(answered):
    _, hand = answered
    by_name = {name: lights for kind, name, lights in hand.seen if kind == "lamp"}
    play = by_name["play"]
    assert play[0x80][60] == 127 and play[0x81][60] == 127 and sum(play[0x80]) == 127 + 0x80 and sum(play[0x82]) == 0x82
    mixer = by_name["mixer"]
    assert mixer[0x82][47] == 127 and sum(mixer[0x80]) == 0x80
    assert all(sum(lights[0x80]) == 0x80 for kind, _, lights in hand.seen if kind == "key")


def test_the_small_words_are_read_from_where_he_stands(answered, tmp_path):
    """Time left and 'vol off' are large; whether the other words are readable from standing only the device can tell."""
    p, _ = answered
    p.write(tmp_path, tmp_path / "report.json")
    said = {s["name"]: s["result"] for s in json.loads((tmp_path / "report.json").read_text())["steps"]}
    assert said["small_words"] == "yes"
    step = next(s for s in s8_probe.steps() if s.kind == "read")
    assert not step.lamps and s8_probe.steps().index(step) < next(i for i, s in enumerate(s8_probe.steps()) if s.kind == "lamp")


def test_the_pads_of_either_side_answer_a_lamp_question():
    p = probe()
    hand = Hand(p)
    while p.step.kind != "lamp":
        hand.step()
    name = p.step.name
    hand.report(TRUE["right_pad_1"])
    assert p.lamps[name] is True and p.step.name != name


def test_every_screen_of_the_probe_is_clean(monkeypatch, tmp_path):
    pytest.importorskip("PIL")
    from PIL import Image
    from s8_picture import assert_clean, spy_texts
    p = probe()
    hand = Hand(p)
    n = 0
    while True:
        for disp in (0, 1):
            seen = spy_texts(monkeypatch)
            img = s8_probe.draw(p, disp, hand.t)
            assert img.shape == (272, 480, 3)
            assert_clean(seen, f"step {n} screen {disp}")
            monkeypatch.undo()
            Image.fromarray(img).save(tmp_path / f"probe-{n:02d}-{disp}.png")
        if p.finished:
            break
        hand.step()
        n += 1
    assert n > 40


def test_the_runner_claims_the_device_shows_the_steps_and_writes_nothing_to_the_studio(monkeypatch, tmp_path):
    sent, shown = [], []

    class Transport:
        def __init__(self, *a, **k):
            pass

        def close(self):
            pass

        def bulk_out(self, data, **k):
            shown.append(len(data))

    class Usb:
        def __init__(self, t, log):
            pass

        def senden(self, data):
            sent.append(bytes(data))

        def berichte(self, stop):
            key = TRUE["xfader_assign_left_a"]
            r = bytearray(41)
            r[0], r[key[0]] = 0x01, key[1]
            time.sleep(0.15)
            yield bytes(r)
            while not stop.is_set():
                time.sleep(0.01)

    import urllib.request
    monkeypatch.setattr(urllib.request, "urlopen", lambda *a, **k: pytest.fail("the probe asked the page server"))
    monkeypatch.setattr(s8_probe.nidrv, "find_ni", lambda pid: {"name": "1-1", "path": "/dev/null"})
    monkeypatch.setattr(s8_probe.nidrv, "UsbfsTransport", Transport)
    monkeypatch.setattr(s8_probe.s8_usb, "S8Usb", Usb)
    monkeypatch.setattr(s8_probe.s8_anzeige, "open_display", lambda dev: Transport())
    monkeypatch.setattr(s8_probe, "INTRO_S", 0.05)
    monkeypatch.setattr(s8_probe, "TOTAL_S", 1.0)
    monkeypatch.setattr(s8_probe, "DONE_S", 0.05)
    assert s8_probe.run(lambda *a: None, tmp_path, tmp_path / "report.json") == 0
    assert sent[0] == bytes([0xF3, 0x01]) and shown
    assert sum(sent[-3]) + sum(sent[-2]) + sum(sent[-1]) == 0x80 + 0x81 + 0x82, "all lights off at the end"
    report = json.loads((tmp_path / "report.json").read_text())
    assert [s for s in report["steps"] if s["name"] == "xfader_assign_left_a"][0]["result"] != "no answer"
    assert (tmp_path / "s8_keys.json").exists()


def test_every_key_prompt_reads_as_one_sentence():
    texts = [s.text for s in s8_probe.steps() if s.kind == "key"]
    assert "push the BROWSE knob down" in texts and "press SYNC" in texts
    assert not [t for t in texts if t.startswith("press push")]
    assert "press key 1 from the left, below the faders" in texts
    right = [s for s in s8_probe.steps() if s.kind == "key" and s.area == "right" and not s.arrow]
    assert right and all(s.text.startswith("on the RIGHT side, ") for s in right), "the left key would be ignored"


def test_a_test_instance_does_not_start_the_probe(monkeypatch):
    import pult_bridge as pult_bruecke
    started = []
    monkeypatch.setattr(s8_probe, "run", lambda *a: started.append(a) or 0)
    monkeypatch.setattr(sys, "argv", ["pult_bridge.py", "--probe-s8"])
    monkeypatch.setenv("CYPHERDJ_INSTANZ", "s")
    monkeypatch.delenv("CYPHERDJ_ECHTE_GERAETE", raising=False)
    with pytest.raises(SystemExit) as ended:
        pult_bruecke.main()
    assert ended.value.code == 3 and not started


def test_without_the_device_or_with_the_bridge_holding_it_the_probe_says_so(monkeypatch, tmp_path):
    said = []
    monkeypatch.setattr(s8_probe.nidrv, "find_ni", lambda pid: None)
    assert s8_probe.run(lambda *a: said.append(a), tmp_path, tmp_path / "r.json") == 2 and said
    monkeypatch.setattr(s8_probe.nidrv, "find_ni", lambda pid: {"name": "1-1", "path": "/dev/null"})

    def busy(*a, **k):
        raise OSError(16, "Device or resource busy")

    monkeypatch.setattr(s8_probe.nidrv, "UsbfsTransport", busy)
    said.clear()
    assert s8_probe.run(lambda *a: said.append(" ".join(map(str, a))), tmp_path, tmp_path / "r.json") == 2
    assert "cypherdj-pult" in said[-1]
