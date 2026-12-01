"""Tests of the kick ranking (werkstatt.kick_rang). Synthetic kicks with a known difference to the reference; the ranking must follow it.
Plan: P3-ref-plan.md section 6, T2. Everything is rendered and ranked once (module scope); several tests read the same result.
Reference: 58 Hz, decay 120 ms. A: same recipe, 10 dB quieter, 30 ms of silence in front (level and position must not count).
B: 65 Hz (+1.9 semitones). C: 58 Hz, decay 400 ms. D: a hat (no kick). E: a broken file (skipped, run goes on)."""
import contextlib
import io
import json

import numpy as np
import pytest

import groove_synth as gs
from werkstatt import kick_rang as kr


def _lauf(argv):
    puffer = io.StringIO()
    with contextlib.redirect_stdout(puffer):
        code = kr.main(argv)
    zeilen = puffer.getvalue().strip().splitlines()
    assert len(zeilen) == 1, "stdout must be exactly one JSON line"
    return code, json.loads(zeilen[0]), len(zeilen[0].encode())


@pytest.fixture(scope="module")
def satz(tmp_path_factory):
    o = tmp_path_factory.mktemp("kick")
    p = {
        "ref": gs.kick_datei(o / "ref.wav"),
        "A": gs.kick_datei(o / "a.wav", pegel_db=-10.0, vorlauf_s=0.030),
        "B": gs.kick_datei(o / "b.wav", f0=65.0),
        "C": gs.kick_datei(o / "c.wav", abkling_s=0.400),
        "D": gs.hat_datei(o / "d.wav"),
    }
    (o / "e.wav").write_bytes(b"this is not a wav file")
    p["E"] = str(o / "e.wav")
    liste = o / "liste.json"
    liste.write_text(json.dumps([p[k] for k in "EDCBA"]))      # deliberately not in the expected order
    beats = gs.beat_liste(16, 124.0)
    stem = gs.schreibe(o / "drums.wav", gs.drums_spur(beats, 16, lambda t: {"kick": [0, 4, 8, 12], "clap": [4, 12]}, f0=58.0))
    return {"p": p, "o": o, "liste": str(liste), "beats": beats, "stem": stem}


@pytest.fixture(scope="module")
def datei(satz):
    o = satz["o"]
    code, kurz, n = _lauf(["--ref-datei", satz["p"]["ref"], "--liste", satz["liste"], "--aus", str(o / "d.json"), "--anzahl", "8"])
    return code, kurz, json.loads((o / "d.json").read_text()), n


@pytest.fixture(scope="module")
def stemlauf(satz):
    o = satz["o"]
    r = gs.raster_datei(o / "r.json", satz["beats"])
    code, kurz, n = _lauf(["--ref-stem", satz["stem"], "--raster", r, "--liste", satz["liste"], "--aus", str(o / "s.json"), "--anzahl", "8"])
    return code, kurz, json.loads((o / "s.json").read_text()), n


def _nach(rang, satz):
    um = {v: k for k, v in satz["p"].items()}
    return {um[e["pfad"]]: e for e in rang}


@pytest.mark.parametrize("quelle", ["datei", "stem"])
def test_rangfolge(quelle, satz, datei, stemlauf):
    """A (same kick, quieter, 30 ms later) is first with almost no distance, the hat is last, B and C lie between.
    Fails on: ranking by level or by position, a score that does not see the pitch or the decay."""
    code, kurz, voll, _ = datei if quelle == "datei" else stemlauf
    assert code == 0 and kurz["status"] == "ok"
    e = _nach(voll["rang"], satz)
    reihe = [k for k in "ABCD" if k in e]
    assert sorted(reihe, key=lambda k: e[k]["punkte"]) == ["A", *sorted("BC", key=lambda k: e[k]["punkte"]), "D"], {k: e[k]["punkte"] for k in e}
    assert e["A"]["punkte"] < 0.5, e["A"]
    assert e["B"]["punkte"] > e["A"]["punkte"] + 1 and e["C"]["punkte"] > e["A"]["punkte"] + 1
    assert e["D"]["punkte"] > max(e["B"]["punkte"], e["C"]["punkte"])


@pytest.mark.parametrize("quelle", ["datei", "stem"])
def test_merkmale(quelle, satz, datei, stemlauf):
    """B: 65 Hz and +1.9 semitones from the reference; the reference itself reads 58 Hz. Fails on a wrong fundamental or a wrong sign."""
    _, kurz, voll, _ = datei if quelle == "datei" else stemlauf
    assert kurz["referenz"]["hz"] == pytest.approx(58, abs=1)
    e = _nach(voll["rang"], satz)
    assert e["B"]["hz"] == pytest.approx(65, abs=1)
    assert e["B"]["abstand_st"] == pytest.approx(1.9, abs=0.2)
    assert e["A"]["abstand_st"] == pytest.approx(0.0, abs=0.2)
    assert e["C"]["abkling_ms"] > 1.4 * e["A"]["abkling_ms"]   # the measurement stops at its cap, so not the full ratio


def test_defekte_datei_wird_uebersprungen(satz, datei):
    """E is named with a reason, the others are ranked, the run does not abort."""
    code, kurz, voll, _ = datei
    assert code == 0 and kurz["gelesen"] == 4 and kurz["uebersprungen"] == 1
    assert [u["pfad"] for u in voll["uebersprungen"]] == [satz["p"]["E"]] and voll["uebersprungen"][0]["grund"]


def test_kurze_antwort(datei):
    """The short answer is short and has the top entries only; the full file has everything."""
    _, kurz, voll, n = datei
    assert n < 3000
    assert len(voll["rang"]) == 4
    kurz2 = [e["pfad"] for e in kurz["rang"]]
    assert kurz2 == [e["pfad"] for e in voll["rang"]][:len(kurz2)]


def test_fehler_ohne_referenz(satz):
    """No reference: a JSON error and exit 2, no traceback."""
    code, kurz, _ = _lauf(["--liste", satz["liste"], "--aus", str(satz["o"] / "x.json")])
    assert code == 2 and kurz["status"] == "fehler" and kurz["grund"]
