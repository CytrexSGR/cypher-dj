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
    return {"sine": (auf_pegel(np.sin(2 * np.pi * 220 * t), -6.0), 220.0), "saw": (auf_pegel(saw, -6.8), 110.0),
            "drums": (auf_pegel(hit, -3.3), None), "quiet": (auf_pegel(saw, -40.0), 110.0)}


def spitze_db(pf):
    return 20 * math.log10(pegel.referenz_spitze(pf))


@pytest.mark.parametrize("name", ["sine", "saw", "drums", "quiet"])
def test_analyse_levels_every_source_to_the_factory_level(tmp_path, name):
    x, f0 = quellen()[name]
    wav, out = tmp_path / "q.wav", tmp_path / "q.phx"
    sf.write(wav, x.astype(np.float32), SR, subtype="FLOAT")
    assert cli_main(["analyse", str(wav), str(out)] + (["--f0", str(f0)] if f0 else [])) == 0
    pf = fileformat.read(out)
    assert spitze_db(pf) == pytest.approx(pegel.ZIEL_DB, abs=0.15)
    assert json.loads(out.with_suffix(".json").read_text())["pegel_db"] is not None


def test_normalise_scales_amps_and_noise_together_and_keeps_the_rest():
    pf = fileformat.read(FABRIK / "phoenix-juno.phx")
    neu, gewinn_db = pegel.normalisiere(pf)
    g = 10 ** (gewinn_db / 20)
    assert np.allclose(neu.amp, pf.amp * g, rtol=1e-5) and np.allclose(neu.resid, pf.resid * g, rtol=1e-5)
    assert np.array_equal(neu.freq, pf.freq) and neu.f0_ref == pf.f0_ref and neu.f0_quelle == pf.f0_quelle
    assert spitze_db(neu) == pytest.approx(pegel.ZIEL_DB, abs=0.05)


def test_a_silent_file_is_left_alone():
    pf = fileformat.read(FABRIK / "phoenix-a2.phx").copy_with(amp=np.zeros((48, 64)))
    neu, gewinn_db = pegel.normalisiere(pf)
    assert gewinn_db == 0.0 and not neu.amp.any()


def test_every_factory_file_has_the_factory_level():
    for datei in sorted(FABRIK.glob("*.phx")):
        assert spitze_db(fileformat.read(datei)) == pytest.approx(pegel.ZIEL_DB, abs=0.15), datei.name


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
