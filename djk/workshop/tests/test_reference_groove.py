"""Tests of the reference groove analysis (werkstatt.referenz_groove). Synthetic stems with a known groove, the true answer is known;
each test fails on the plausible wrong implementation named in its comment. Plan: P3-ref-plan.md section 6, T1.

Speed: every fixture is rendered once and every analysis runs once per (fixture, beat list, options); several tests read the same result.
The expensive part is the bass pitch (Essentia YIN, about 0.7 s per bar), so only the tests that look at the bass give the analysis a bass
that sounds; all others get a silent bass stem and the analysis skips it."""
import contextlib
import io
import json

import numpy as np
import pytest

import groove_synth as gs
from click_helper import braucht_essentia, braucht_swift_f0
from werkstatt import reference_groove as rg


class _Werk:
    """Renders fixtures and runs the CLI entry point, both cached."""

    def __init__(self, ordner):
        self.ordner = ordner
        self._audio, self._lauf = {}, {}

    def audio(self, name, bauen):
        if name not in self._audio:
            beats, drums, bass = bauen()
            ordner = self.ordner / name
            ordner.mkdir()
            self._audio[name] = (beats, {"drums": gs.schreibe(ordner / "drums.wav", drums),
                                         "bass": gs.schreibe(ordner / "bass.wav", bass) if bass is not None else None})
        return self._audio[name]

    def lauf(self, name, liste=None, extra=(), stems=None, schluessel=""):
        """Analyse fixture `name` with its own beat list or `liste`; returns (exit code, short answer, full file, bytes of the stdout line)."""
        beats = self._audio[name][0] if liste is None else liste
        k = (name, schluessel, tuple(extra))
        if k not in self._lauf:
            ordner = self.ordner / f"{name}-{len(self._lauf)}"
            ordner.mkdir()
            argv = []
            for n, p in (stems or self._audio[name][1]).items():
                if p is not None:
                    argv += ["--stem", f"{n}={p}"]
            voll = ordner / "g.json"
            argv += ["--raster", gs.raster_datei(ordner / "r.json", beats), "--aus", str(voll), *extra]
            puffer = io.StringIO()
            with contextlib.redirect_stdout(puffer):
                code = rg.main(argv)
            zeilen = puffer.getvalue().strip().splitlines()
            assert len(zeilen) == 1, "stdout must be exactly one JSON line"
            self._lauf[k] = (code, json.loads(zeilen[0]), json.loads(voll.read_text()) if voll.exists() else None, len(zeilen[0].encode()))
        return self._lauf[k]


@pytest.fixture(scope="module")
def werk(tmp_path_factory):
    return _Werk(tmp_path_factory.mktemp("groove"))


def _stumm(beats):
    return np.zeros(int((beats[-1] + 1.0) * gs.SR), dtype=np.float32)


def _gruppe(takte, muster, bass=None, **kw):
    def bauen():
        beats = gs.beat_liste(takte)
        return beats, gs.drums_spur(beats, takte, muster, **kw), _stumm(beats) if bass is None else bass(beats)
    return bauen


# the main fixture: four on the floor, 9 bars (the 9th lets test 9 rotate the list)
HAUPT = _gruppe(9, gs.muster_vierviertel)


def test_1_struktur(werk):
    """Bars 1-3 kick + hats, 4-6 bass + other without kick, 7-14 everything: exactly intro / break / drop; window inside the drop."""
    def muster(b):
        if b < 3:
            return {"kick": [0, 4, 8, 12], "hats": [2, 6, 10, 14]}
        return {} if b < 6 else gs.muster_vierviertel(b)

    def bauen():
        beats = gs.beat_liste(14)
        bass = gs.bass_spur(beats, 14, lambda b: [] if b < 3 else [(2, 30, 3), (10, 32, 6)])
        other = gs.fuell_spur(beats, 14, lambda b: 3 <= b < 6)
        werk._extra = gs.schreibe(werk.ordner / "other1.wav", other)
        return beats, gs.drums_spur(beats, 14, muster), bass

    werk.audio("struktur", bauen)
    stems = {**werk._audio["struktur"][1], "other": werk._extra}
    code, kurz, voll, _ = werk.lauf("struktur", extra=("--fenster-takt", "4"), stems=stems)
    assert code == 0 and kurz["status"] == "ok"
    assert [(a["von"], a["bis"], a["art"]) for a in kurz["abschnitte"]] == [(1, 3, "intro"), (4, 6, "break"), (7, 14, "drop")]
    assert "kick" in kurz["abschnitte"][2]["an"].split() and "bass" in kurz["abschnitte"][2]["an"].split()
    assert "kick" not in kurz["abschnitte"][1]["an"].split()
    assert kurz["takte"] == 14 and kurz["abschnitte_weitere"] == 0
    assert 7 <= kurz["fenster"]["von_takt"] and kurz["fenster"]["bis_takt"] <= 14
    assert kurz["tempo_bpm"] == pytest.approx(124.0, abs=0.1)
    assert voll["struktur"]["spalten"] == ["kick", "hats", "drums", "bass", "other", "vocals"]
    assert len(voll["struktur"]["db_je_takt"]["kick"]) == 14


def test_2_muster_und_swing_leer(werk):
    """Four on the floor, clap on 2 and 4, off-beat hats. Swing must be null: a median over all 16 steps would invent one."""
    beats, _ = werk.audio("haupt", HAUPT)
    code, kurz, _, _ = werk.lauf("haupt", beats[:33])
    assert code == 0
    m = kurz["drums"]["muster"]
    assert m["kick"] == "x...x...x...x..."
    assert m["clap"] == "....x.......x..."
    assert m["hats"] == "..x...x...x...x."
    assert kurz["swing"] is None and kurz["swing_grund"] == "keine_ungeraden_16tel"
    assert kurz["drums"]["anker"] == "kick"
    assert kurz["eins_hinweis"] is None
    # steps without a hit have no micro timing, steps with one have a number
    assert kurz["drums"]["mikro_ms"]["hats"][0] is None and kurz["drums"]["mikro_ms"]["hats"][2] is not None


@pytest.mark.parametrize("verzoegerung,erwartet", [(0.16, 58.0), (0.0, 50.0)])
def test_3_swing(werk, verzoegerung, erwartet):
    """Hats on every 16th, odd ones delayed by 0.16 step (19.4 ms at 124 BPM = 58 %) or not at all (50 %)."""
    schritt_ms = 60000.0 / 124.0 / 4
    werk.audio(f"swing{verzoegerung}", _gruppe(8, gs.muster_hats16, ungerade_hat_ms=verzoegerung * schritt_ms))
    code, kurz, _, _ = werk.lauf(f"swing{verzoegerung}")
    sw = kurz["swing"]
    assert sw is not None and sw["band"] == "hats" and sw["sicher"] is True
    assert sw["prozent"] == pytest.approx(erwartet, abs=1.0)
    assert sw["ms"] == pytest.approx(verzoegerung * schritt_ms, abs=1.5)
    assert "swing_grund" not in kurz


def test_4a_nullpunkt_raster_verschoben(werk):
    """The beat list sits 7 ms later than the audio: hats micro timing stays, kick offset reads -7 ms (the zero point is the kick)."""
    beats, _ = werk.audio("haupt", HAUPT)
    _, ref, _, _ = werk.lauf("haupt", beats[:33])
    _, kurz, _, _ = werk.lauf("haupt", beats[:33] + 0.007, schluessel="+7ms")
    # the kick onset has its own convention (steepest rise of kick_messer): the shift is read against the unshifted run
    assert kurz["drums"]["kick_versatz_ms"] - ref["drums"]["kick_versatz_ms"] == pytest.approx(-7.0, abs=1.5)
    assert abs(ref["drums"]["kick_versatz_ms"]) <= 3.0
    h0, h1 = ref["drums"]["mikro_ms"]["hats"], kurz["drums"]["mikro_ms"]["hats"]
    for a, b in zip(h0, h1):
        assert (a is None) == (b is None)
        if a is not None:
            assert b == pytest.approx(a, abs=1.5)


def test_4b_nullpunkt_kick_spaet(werk):
    """The kick is 6 ms late against the hats: the hats read -6 ms relative to the kick (compared with the aligned run)."""
    beats, _ = werk.audio("haupt", HAUPT)
    werk.audio("kickspaet", _gruppe(9, gs.muster_vierviertel, versatz_ms={"kick": 6.0}))
    _, ref, _, _ = werk.lauf("haupt", beats[:33])
    _, kurz, _, _ = werk.lauf("kickspaet", werk._audio["kickspaet"][0][:33])
    for a, b in zip(ref["drums"]["mikro_ms"]["hats"], kurz["drums"]["mikro_ms"]["hats"]):
        if a is not None:
            assert b - a == pytest.approx(-6.0, abs=1.5)
    # absolute: aligned hats and kick agree within a few ms (different onset shapes)
    assert all(abs(a) <= 4 for a in ref["drums"]["mikro_ms"]["hats"] if a is not None)


def test_5_kick_grundton(werk):
    """f0 = 55 Hz with a 110 Hz harmonic at -6 dB: the fundamental, not the harmonic and not the sweep start."""
    werk.audio("harm", _gruppe(8, gs.muster_vierviertel, f0=55.0, harm_db=-6.0))
    code, kurz, voll, _ = werk.lauf("harm")
    assert kurz["kick"]["hz"] == pytest.approx(55.0, abs=0.7)
    assert kurz["kick"]["note"] == "A1"
    assert abs(kurz["kick"]["cent"]) <= 25
    assert voll["kick"]["fenster_takte"] == 8


@braucht_essentia
def test_6_bass(werk):
    """F#1 on step 2 (3 steps, 8 ms late) and G#1 on step 10 (6 steps) in every bar: exact tokens, lengths, offset, pitch to the semitone."""
    werk.audio("bass", lambda: (gs.beat_liste(8), gs.drums_spur(gs.beat_liste(8), 8, lambda b: {"kick": [0, 4, 8, 12]}),
                                gs.bass_spur(gs.beat_liste(8), 8, gs.noten_fis_gis, versatz_ms=8.0)))
    code, kurz, voll, _ = werk.lauf("bass", extra=("--fenster-takt", "4", "--bass-takte", "4"))
    assert code == 0 and kurz["bass"] is not None
    erwartet = "- - F#1 = = - - - - - G#1 = = = = =".split()
    assert len(erwartet) == 16
    assert kurz["bass"]["takte"] == [" ".join(erwartet)] * 4
    noten = voll["bass"]["noten"]
    fis = [n for n in noten if n["name"] == "F#1"]
    gis = [n for n in noten if n["name"] == "G#1"]
    assert len(fis) == 4 and len(gis) == 4
    assert all(n["ton"] == 30 for n in fis) and all(n["ton"] == 32 for n in gis)
    assert all(n["laenge"] == pytest.approx(0.75, abs=0.125) for n in fis)
    assert all(n["laenge"] == pytest.approx(1.5, abs=0.125) for n in gis)
    assert float(np.median([n["versatz_ms"] for n in fis])) == pytest.approx(8.0, abs=3.0)
    assert all(n["beat"] in (0.5, 2.5) for n in noten)
    assert kurz["bass"]["mikro_ms"]["0.5"] == pytest.approx(8.0, abs=3.0)
    assert all(1 <= n["vel"] <= 127 for n in noten)


def test_7_tempodrift(werk):
    """A ramp from 124 to 126 BPM, the audio rendered on that grid: the pattern stays exact (the given beats are used, not one BPM)."""
    def bauen():
        beats = gs.beat_liste(12, bpm=124.0, bpm_ende=126.0)
        return beats, gs.drums_spur(beats, 12, gs.muster_vierviertel), _stumm(beats)

    werk.audio("drift", bauen)
    code, kurz, _, _ = werk.lauf("drift", extra=("--fenster-takt", "12"))
    m = kurz["drums"]["muster"]
    assert (m["kick"], m["clap"], m["hats"]) == ("x...x...x...x...", "....x.......x...", "..x...x...x...x.")
    assert kurz["tempo_bpm"] == pytest.approx(125.0, abs=0.5)


def test_8_groesse_und_vertrag(werk):
    """64 bars with a change every 2 bars: the short answer stays under 4096 bytes with 24 sections; missing bass = stem_fehlt; silent drums do not crash."""
    def muster(b):
        return {"kick": [0, 4, 8, 12], "hats": [2, 6, 10, 14]} if (b // 2) % 2 == 0 else {}

    def bauen():
        beats = gs.beat_liste(64)
        return beats, gs.drums_spur(beats, 64, muster), gs.bass_spur(beats, 64, lambda b: [(2, 30, 3), (10, 32, 6)] if (b // 2) % 2 == 0 else [])

    werk.audio("gross", bauen)
    code, kurz, voll, groesse = werk.lauf("gross", extra=("--fenster-takt", "8", "--bass-takte", "8"))
    assert code == 0 and groesse <= 4096, groesse
    assert len(kurz["abschnitte"]) == 24
    assert len(kurz["bass"]["takte"]) == 8
    assert kurz["abschnitte_weitere"] == len(voll["abschnitte"]) - 24 > 0

    code, kurz, _, _ = werk.lauf("gross", stems={"drums": werk._audio["gross"][1]["drums"]}, schluessel="ohne-bass")
    assert code == 2 and kurz["status"] == "fehler" and kurz["grund"] == "stem_fehlt"

    werk.audio("kurz", _gruppe(6, muster))
    code, kurz, _, _ = werk.lauf("kurz")
    assert code == 2 and kurz["grund"] == "raster_kurz"

    werk.audio("stumm", _gruppe(8, lambda b: {}))
    code, kurz, _, _ = werk.lauf("stumm")
    assert code == 0 and kurz["kick"] is None and kurz["swing"] is None and kurz["swing_grund"] == "keine_treffer"
    assert kurz["drums"]["anker"] == "raster" and kurz["drums"]["muster"]["kick"] == "." * 16
    assert kurz["bass"] is None and kurz["bass_grund"] == "still"


def test_9_eins_verdacht(werk):
    """The beat list rotated by one beat puts the clap on steps 0/8: eins_verdacht; the right list gives null."""
    beats, _ = werk.audio("haupt", HAUPT)
    _, richtig, _, _ = werk.lauf("haupt", beats[:33])
    _, gedreht, _, _ = werk.lauf("haupt", beats[1:34], schluessel="gedreht")
    assert richtig["eins_hinweis"] is None
    assert gedreht["eins_hinweis"] == "eins_verdacht"
    assert gedreht["drums"]["muster"]["clap"] == "x.......x......."


# ---- melody role (version 2): melodie.noten from the first of other / vocals / piano that carries a line ----
MELODIE = [(0, 57, 3), (3, 60, 1), (6, 64, 2), (10, 62, 3), (13, 60, 2)]       # (16th, MIDI, length in 16ths), the same in every bar


def _ton(midi, dauer_s):
    f = 440.0 * 2 ** ((midi - 69) / 12.0)
    t = np.arange(int(round(dauer_s * gs.SR))) / gs.SR
    y = np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t)
    return 0.4 * y * np.minimum(1.0, t / 0.004) * np.minimum(1.0, (dauer_s - t) / 0.01)


def _melodie_spur(beats, takte, noten=MELODIE):
    x = np.zeros(int((beats[-1] + 1.0) * gs.SR), dtype=np.float64)
    for b in range(takte):
        for s, midi, lg in noten:
            t0 = gs.schritt_zeit(beats, b, s)
            gs._addiere(x, _ton(midi, gs.schritt_zeit(beats, b, s + lg) - t0 - 0.01), t0)
    return x.astype(np.float32)


def _melodie_lauf(werk, name, **spuren):
    """Analyse the 9-bar main fixture with silent bass and the given melody stems (name -> samples); returns (code, short answer, full file)."""
    beats, pfade = werk.audio("haupt", HAUPT)
    stems = dict(pfade)
    for k, x in spuren.items():
        stems[k] = gs.schreibe(werk.ordner / f"{name}-{k}.wav", x)
    code, kurz, voll, _ = werk.lauf("haupt", beats[:33], stems=stems, schluessel=name)
    return code, kurz, voll


@braucht_swift_f0
def test_10_melodie_aus_other(werk):
    """A one-voice line in `other` (and a pad that must not matter in `vocals`): exact 16th, pitch, length of every note, stem named, version 2."""
    beats, _ = werk.audio("haupt", HAUPT)
    code, kurz, voll = _melodie_lauf(werk, "mel-other", other=_melodie_spur(beats, 9), vocals=_melodie_spur(beats, 9, [(0, 70, 4)]))
    assert code == 0 and kurz["version"] == 2
    assert kurz["melodie"]["stem"] == "other" and "melodie_grund" not in kurz
    noten = voll["melodie"]["noten"]
    assert voll["melodie"]["stem"] == "other"
    bars = sorted({n["takt"] for n in noten})
    assert len(bars) >= 8
    for t in bars[1:-1]:
        mine = sorted((n for n in noten if n["takt"] == t), key=lambda n: n["beat"])
        assert [(n["beat"], n["ton"]) for n in mine] == [(s / 4.0, m) for s, m, _ in MELODIE], f"bar {t}: {mine}"
        assert [n["laenge"] for n in mine] == pytest.approx([lg / 4.0 for _, _, lg in MELODIE], abs=0.25)
        assert all(abs(n["versatz_ms"]) <= 25 and 1 <= n["vel"] <= 127 for n in mine), [(n["versatz_ms"], n["vel"]) for n in mine]
    assert len(kurz["melodie"]["takte"]) >= 1 and kurz["melodie"]["noten_zahl"] == len(noten)


@braucht_swift_f0
def test_11_melodie_rueckfall_und_fehlen(werk):
    """other silent -> vocals; only piano -> piano; a stem with no pitched line -> keine_melodie; no melody stem at all -> stem_fehlt."""
    beats, _ = werk.audio("haupt", HAUPT)
    still = np.zeros(int((beats[-1] + 1.0) * gs.SR), dtype=np.float32)
    _, kurz, voll = _melodie_lauf(werk, "mel-vocals", other=still, vocals=_melodie_spur(beats, 9))
    assert kurz["melodie"]["stem"] == "vocals" and voll["melodie"]["noten"]
    _, kurz, _ = _melodie_lauf(werk, "mel-piano", piano=_melodie_spur(beats, 9))
    assert kurz["melodie"]["stem"] == "piano"
    rng = np.random.default_rng(3)
    _, kurz, voll = _melodie_lauf(werk, "mel-rausch", other=(0.05 * rng.standard_normal(len(still))).astype(np.float32))
    assert kurz["melodie"] is None and kurz["melodie_grund"] == "keine_melodie" and voll["melodie"] is None
    code, kurz, voll, _ = werk.lauf("haupt", beats[:33])
    assert kurz["melodie"] is None and kurz["melodie_grund"] == "stem_fehlt"
