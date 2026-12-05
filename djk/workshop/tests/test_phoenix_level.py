"""Level of Phoenix files: whatever the level of the source, one held note at the root peaks at the factory level (werkstatt/phoenix/level.py)."""
import json
import math
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from werkstatt.phoenix import fileformat, level as pegel, spiel
from werkstatt.phoenix.cli import main as cli_main

SR = 48000
FABRIK = Path(__file__).resolve().parents[2] / "instruments" / "modular_dsp" / "phoenix"


def auf_pegel(x, db):
    return x * 10 ** (db / 20) / np.abs(x).max()


def quellen():
    t = np.arange(SR * 2) / SR
    saw = sum(np.sin(2 * np.pi * 110 * k * t) / k for k in range(1, 40))
    n = int(0.2 * SR)
    hit = np.zeros(len(t))
    rng = np.random.default_rng(1)
    for b in (0, 0.5, 1.0, 1.5):
        i = int(b * SR)
        tt = np.arange(n) / SR
        hit[i:i + n] += (np.sin(2 * np.pi * (60 + 120 * np.exp(-tt * 40)) * tt) + 0.3 * rng.standard_normal(n)) * np.exp(-tt * 30)
    organ = sum(np.sin(2 * np.pi * 165 * k * t + k) / k for k in range(1, 4))     # three partials: a crest between the sine and the saw
    return {"organ": (auf_pegel(organ, -6.4), 165.0), "sine": (auf_pegel(np.sin(2 * np.pi * 220 * t), -6.0), 220.0), "saw": (auf_pegel(saw, -6.8), 110.0),
            "drums": (auf_pegel(hit, -3.3), None), "quiet": (auf_pegel(saw, -40.0), 110.0)}


def spitze_db(pf):
    return 20 * math.log10(pegel.referenz_spitze(pf))


def lautheit_db(pf):
    return pegel.referenz_lautheit(pf)


def analysiere(tmp_path, x, f0=None, name="q"):
    wav, out = tmp_path / f"{name}.wav", tmp_path / f"{name}.phx"
    sf.write(wav, x.astype(np.float32), SR, subtype="FLOAT")
    assert cli_main(["analyse", str(wav), str(out)] + (["--f0", str(f0)] if f0 else [])) == 0
    return fileformat.read(out), out


def test_the_measure_reads_minus_twenty_lufs_on_the_shared_test_vector():
    """The same vector as the Rust test `der_testvektor_gibt_minus_zwanzig_lufs`: 1 kHz sine, amplitude 0.1, on both channels."""
    x = 0.1 * np.sin(2 * np.pi * 1000.0 * np.arange(2 * SR) / SR)
    assert pegel.lufs(x) == pytest.approx(-20.0, abs=0.05)


@pytest.mark.parametrize("name", ["sine", "organ"])
def test_analyse_puts_a_low_crest_source_on_the_target_loudness(tmp_path, name):
    x, f0 = quellen()[name]
    pf, out = analysiere(tmp_path, x, f0)
    assert lautheit_db(pf) == pytest.approx(pegel.ZIEL_LUFS, abs=0.25)
    assert spitze_db(pf) <= pegel.ZIEL_DB + 0.05
    assert json.loads(out.with_suffix(".json").read_text())["pegel_db"] is not None


def test_two_files_of_different_crest_end_within_half_a_db(tmp_path):
    q = quellen()
    (pf_a, _), (pf_b, _) = analysiere(tmp_path, *q["sine"], name="a"), analysiere(tmp_path, *q["organ"], name="b")
    assert abs(spitze_db(pf_a) - spitze_db(pf_b)) > 0.5, "the two files must differ in crest for the test to mean anything"
    assert abs(lautheit_db(pf_a) - lautheit_db(pf_b)) < 0.5


@pytest.mark.parametrize("name", ["saw", "drums"])
def test_a_spiky_source_is_held_back_by_the_chord_bound_not_raised_to_the_loudness(tmp_path, name):
    pf, _ = analysiere(tmp_path, quellen()[name][0], quellen()[name][1])
    assert spitze_db(pf) == pytest.approx(pegel.ZIEL_DB, abs=0.15)
    assert lautheit_db(pf) < pegel.ZIEL_LUFS - 0.5


def test_normalise_scales_amps_and_noise_together_and_keeps_the_rest():
    pf = fileformat.read(FABRIK / "phoenix-juno.phx")
    neu, gewinn_db = pegel.normalisiere(pf)
    g = 10 ** (gewinn_db / 20)
    assert np.allclose(neu.amp, pf.amp * g, rtol=1e-5) and np.allclose(neu.resid, pf.resid * g, rtol=1e-5)
    assert np.array_equal(neu.freq, pf.freq) and neu.f0_ref == pf.f0_ref and neu.f0_quelle == pf.f0_quelle
    assert lautheit_db(neu) == pytest.approx(pegel.ZIEL_LUFS, abs=0.05) or spitze_db(neu) == pytest.approx(pegel.ZIEL_DB, abs=0.05)


def test_a_silent_file_is_left_alone():
    pf = fileformat.read(FABRIK / "phoenix-a2.phx").copy_with(amp=np.zeros((48, 64)))
    neu, gewinn_db = pegel.normalisiere(pf)
    assert gewinn_db == 0.0 and not neu.amp.any()


def test_the_first_factory_file_is_the_anchor_of_the_target():
    """phoenix-a2 (peak -15.5 dBFS, which puts the chord at the bound) reads 1.6 dB under the target: the shortfall listed for synth-phoenix.
    The other factory files are re-analysed with the new rule at the roll-out; until then they only keep the old peak bound."""
    assert lautheit_db(fileformat.read(FABRIK / "phoenix-a2.phx")) == pytest.approx(pegel.ZIEL_LUFS - 1.6, abs=0.1)
    for datei in sorted(FABRIK.glob("*.phx")):
        assert spitze_db(fileformat.read(datei)) <= pegel.ZIEL_DB + 0.15, datei.name


def test_gain_is_capped_for_a_near_silent_source_and_says_so(tmp_path):
    quiet = fileformat.read(FABRIK / "phoenix-a2.phx")
    quiet = quiet.copy_with(amp=quiet.amp.astype(np.float64) * 1e-5, resid=quiet.resid.astype(np.float64) * 1e-5)   # about -100 dB below the factory level
    assert pegel.begrenzt(quiet)
    neu, gewinn_db = pegel.normalisiere(quiet)
    assert gewinn_db == pytest.approx(pegel.MAX_GEWINN_DB, abs=1e-6)
    assert spitze_db(neu) < pegel.ZIEL_DB - 20.0
    assert not pegel.begrenzt(fileformat.read(FABRIK / "phoenix-juno.phx"))


def test_analyse_reports_whether_the_gain_was_capped(tmp_path):
    x, f0 = quellen()["quiet"]
    wav, out = tmp_path / "q.wav", tmp_path / "q.phx"
    sf.write(wav, x.astype(np.float32), SR, subtype="FLOAT")
    assert cli_main(["analyse", str(wav), str(out), "--f0", str(f0)]) == 0
    assert json.loads(out.with_suffix(".json").read_text())["pegel_begrenzt"] is False
    sf.write(wav, (x * 1e-2).astype(np.float32), SR, subtype="FLOAT")
    assert cli_main(["analyse", str(wav), str(out), "--f0", str(f0)]) == 0
    assert json.loads(out.with_suffix(".json").read_text())["pegel_begrenzt"] is True
