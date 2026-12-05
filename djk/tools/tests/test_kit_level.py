"""kit_level.py: the read-only level report of the installed kits (pattern LUFS, peak per sound, verdict strings)."""
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

HERE = Path(__file__).resolve().parent
CLI = HERE.parent / "kit_level.py"
SR = 48000
sys.path.insert(0, str(HERE.parent))
import kit_level as kp  # noqa: E402


def sinus(amp, frames, freq=1000.0):
    t = np.arange(frames) / SR
    return (amp * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def schreibe_kit(ordner: Path, name, klaenge: dict, schema=1, extra=None):
    """klaenge: {"bd:0": mono float32 array}; the sound is written on both channels (interleaved f32le, the core's format)."""
    ordner.mkdir(parents=True)
    liste = []
    for i, (n, x) in enumerate(klaenge.items()):
        datei = f"s{i}.f32"
        np.repeat(x[:, None], 2, axis=1).astype(np.float32).tofile(ordner / datei)
        e = {"note": 36 + i, "name": n, "datei": datei, "frames": int(len(x))}
        e.update((extra or {}).get(n, {}))
        liste.append(e)
    (ordner / "kit.json").write_text(json.dumps({"schema": schema, "name": name, "klaenge": liste}))


EIN_ACHTEL = SR // 4   # 12000 frames: 250 whole periods of 1 kHz, so repeated copies join into one continuous sine
STILL = np.zeros(EIN_ACHTEL, dtype=np.float32)
VEL = 100 / 127


# ---- the meter ----------------------------------------------------------------------------------

def test_meter_test_vector_is_minus_20_lufs():
    x = sinus(0.1, 2 * SR)
    assert abs(kp.lufs_fenster(x, x) + 20.0) < 0.05


def test_meter_coefficients_equal_the_general_formula_of_sound_lautheit():
    """Second source: djk/sound/loudness.py derives the same two biquads from the analogue prototype."""
    spec = importlib.util.spec_from_file_location("sound_lautheit", HERE.parent.parent / "sound" / "loudness.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    (b1, a1), (b2, a2) = m._k_filter(SR)
    assert np.allclose(b1, kp.K_SHELF[0], atol=1e-6) and np.allclose(a1[1:], kp.K_SHELF[1], atol=1e-6)
    assert np.allclose(b2, kp.K_HOCH[0], atol=1e-6) and np.allclose(a2[1:], kp.K_HOCH[1], atol=1e-6)


def test_peak_of_a_sound_is_the_sample_peak_of_both_channels():
    x = np.zeros((10, 2), dtype=np.float32)
    x[3, 1] = -0.5
    assert abs(kp.spitze_db(x) - (-6.0206)) < 1e-3
    assert kp.spitze_db(np.zeros((4, 2), dtype=np.float32)) == pytest.approx(-240.0)


# ---- the fixed pattern ----------------------------------------------------------------------------

def muster_lufs_von(tmp_path, bd, sd, hh):
    schreibe_kit(tmp_path / "k", "k", {"bd:0": bd, "sd:0": sd, "hh:0": hh})
    return kp.messe_kit(tmp_path / "k", "t")["muster"]["lufs"]


def test_hat_on_every_eighth_is_a_continuous_sine(tmp_path):
    """16 hats of 0.25 s join into one 1 kHz sine of amplitude 0.1 at velocity 100: exactly the -20 LUFS vector."""
    hat = sinus(0.1 / VEL, EIN_ACHTEL)
    assert muster_lufs_von(tmp_path, STILL, STILL, hat) == pytest.approx(-20.0, abs=0.15)


def test_kick_plays_eight_times_and_snare_four_times(tmp_path):
    """Half of the eighths carry the kick, a quarter the snare: half and a quarter of the power of the continuous sine."""
    s = sinus(0.1 / VEL, EIN_ACHTEL)
    assert muster_lufs_von(tmp_path, s, STILL, STILL) == pytest.approx(-20.0 - 3.0103, abs=0.2)
    shutil_rm(tmp_path / "k")
    assert muster_lufs_von(tmp_path, STILL, s, STILL) == pytest.approx(-20.0 - 6.0206, abs=0.25)


def shutil_rm(p):
    import shutil
    shutil.rmtree(p)


def test_scaling_every_sound_by_two_moves_the_pattern_by_6_dB(tmp_path):
    a, b, c = sinus(0.05, 20000, 100.0), sinus(0.04, 9000, 200.0), sinus(0.02, 5000, 5000.0)
    l1 = muster_lufs_von(tmp_path, a, b, c)
    shutil_rm(tmp_path / "k")
    l2 = muster_lufs_von(tmp_path, a * 2, b * 2, c * 2)
    assert l2 - l1 == pytest.approx(6.0206, abs=1e-3)


def test_pattern_peak_and_distance_to_target(tmp_path):
    hat = sinus(0.2 / VEL, EIN_ACHTEL)   # a continuous sine of amplitude 0.2: -14 LUFS, peak -14 dBFS
    schreibe_kit(tmp_path / "k", "k", {"bd:0": STILL, "sd:0": STILL, "hh:0": hat})
    m = kp.messe_kit(tmp_path / "k", "t")["muster"]
    assert m["abstand_db"] == pytest.approx(m["lufs"] + 21.4, abs=1e-6)
    assert m["abstand_db"] == pytest.approx(7.4, abs=0.15)
    assert m["spitze_db"] == pytest.approx(-13.98, abs=0.1)
    assert m["rollen"] == {"bd": "bd:0", "sd": "sd:0", "hh": "hh:0"}
    assert m["im_fenster"] is False


def test_role_falls_back_to_the_lowest_variant(tmp_path):
    s = sinus(0.1, 3000)
    schreibe_kit(tmp_path / "k", "k", {"bd:2": s, "bd:1": s, "sd:3": s, "hh:5": s})
    assert kp.messe_kit(tmp_path / "k", "t")["muster"]["rollen"] == {"bd": "bd:1", "sd": "sd:3", "hh": "hh:5"}


def test_kit_without_the_three_roles_has_no_pattern_and_names_the_missing(tmp_path):
    schreibe_kit(tmp_path / "k", "k", {"bd:0": sinus(0.3, 3000), "tom:0": sinus(0.1, 3000)})
    r = kp.messe_kit(tmp_path / "k", "t")
    assert r["muster"] is None
    assert r["muster_grund"] == "missing roles: sd, hh"
    assert r["klaenge"] == 2


# ---- per sound ------------------------------------------------------------------------------------

def test_peak_per_sound_loudest_quietest_and_spread(tmp_path):
    schreibe_kit(tmp_path / "k", "k", {"bd:0": sinus(0.5, 4000), "hh:0": sinus(0.05, 4000), "tom:0": sinus(1.2, 4000)})
    r = kp.messe_kit(tmp_path / "k", "t")
    je = {k["name"]: k["spitze_db"] for k in r["spitze_je_klang"]}
    assert je["bd:0"] == pytest.approx(-6.02, abs=0.05) and je["hh:0"] == pytest.approx(-26.02, abs=0.05)
    assert r["lautester"]["name"] == "tom:0" and r["leisester"]["name"] == "hh:0"
    assert r["spannweite_db"] == pytest.approx(je["tom:0"] - je["hh:0"], abs=1e-6)
    assert r["ueber_null"] == 1


# ---- verdict strings: numbers only ----------------------------------------------------------------

def test_verdict_names_distance_to_target_and_roles(tmp_path):
    bd, sd, hh = sinus(0.5, 12000), sinus(0.4, 12000), sinus(0.05, 12000)
    schreibe_kit(tmp_path / "k", "k", {"bd:0": bd, "sd:0": sd, "hh:0": hh})
    r = kp.messe_kit(tmp_path / "k", "t")
    u = r["urteil"]
    d = r["muster"]["abstand_db"]
    assert d > 1.5
    assert f"{d:.1f} dB above the target" in u
    assert "hat 20.0 dB under the kick" in u
    assert "snare 1.9 dB under the kick" in u


def test_verdict_inside_window_and_under_target():
    assert kp.satz_ziel(0.4) == "0.4 dB above the target, inside the 1.5 dB window"
    assert kp.satz_ziel(-1.5) == "1.5 dB under the target, inside the 1.5 dB window"
    assert kp.satz_ziel(-9.2) == "9.2 dB under the target"
    assert kp.satz_ziel(9.2) == "9.2 dB above the target"


def test_verdict_of_a_kit_without_pattern_states_the_peak_spread(tmp_path):
    schreibe_kit(tmp_path / "k", "k", {"ka": sinus(0.5, 4000), "kb": sinus(0.05, 4000)})
    u = kp.messe_kit(tmp_path / "k", "t")["urteil"]
    assert "no pattern (missing roles: bd, sd, hh)" in u
    assert "peaks span 20.0 dB (loudest ka -6.0, quietest kb -26.0)" in u


def test_verdict_counts_sounds_over_full_scale(tmp_path):
    schreibe_kit(tmp_path / "k", "k", {"ka": sinus(1.5, 4000), "kb": sinus(0.5, 4000)})
    assert "1 sound over 0 dBFS (highest +3.5)" in kp.messe_kit(tmp_path / "k", "t")["urteil"]


def test_silent_sound_is_named_and_does_not_make_the_spread(tmp_path):
    schreibe_kit(tmp_path / "k", "k", {"ka": sinus(0.5, 4000), "kb": sinus(0.05, 4000), "kc": np.zeros(4000, dtype=np.float32)})
    r = kp.messe_kit(tmp_path / "k", "t")
    assert r["stumm"] == ["kc"] and r["leisester"]["name"] == "kb" and r["spannweite_db"] == pytest.approx(20.0, abs=0.01)
    assert "1 silent sound (kc)" in r["urteil"] and "peaks span 20.0 dB" in r["urteil"]


# ---- bad kits and the core's format ----------------------------------------------------------------

def test_kit_with_wrong_file_size_reports_an_error_and_does_not_stop_the_run(tmp_path):
    schreibe_kit(tmp_path / "kits" / "gut", "gut", {"bd:0": sinus(0.1, 3000)})
    schreibe_kit(tmp_path / "kits" / "kaputt", "kaputt", {"bd:0": sinus(0.1, 3000)})
    with open(tmp_path / "kits" / "kaputt" / "s0.f32", "ab") as f:
        f.write(b"\0" * 4)
    b = kp.bericht([("t", tmp_path / "kits")])
    d = {k["kit"]: k for k in b["kits"]}
    assert "frames" in d["kaputt"]["fehler"] and "spitze_je_klang" not in d["kaputt"]
    assert "fehler" not in d["gut"]


def test_non_finite_sample_is_an_error(tmp_path):
    x = sinus(0.1, 3000)
    x[5] = np.nan
    schreibe_kit(tmp_path / "k", "k", {"bd:0": x})
    assert "NaN" in kp.messe_kit(tmp_path / "k", "t")["fehler"]


def test_schema_2_parameters_of_pattern_sounds_are_named_as_not_applied(tmp_path):
    s = sinus(0.1, 3000)
    schreibe_kit(tmp_path / "k", "k", {"bd:0": s, "sd:0": s, "hh:0": s}, schema=2, extra={"hh:0": {"halbton": 3}})
    r = kp.messe_kit(tmp_path / "k", "t")
    assert r["hinweise"] == ["pattern sounds carry schema 2 parameters that the report does not apply: hh:0"]


# ---- the report and the table ----------------------------------------------------------------------

def test_bericht_lists_folders_without_kit_json_never(tmp_path):
    schreibe_kit(tmp_path / "kits" / "b", "b", {"bd:0": sinus(0.1, 3000)})
    schreibe_kit(tmp_path / "kits" / "a", "a", {"bd:0": sinus(0.1, 3000)})
    (tmp_path / "kits" / "leer").mkdir()
    (tmp_path / "kits" / "datei.txt").write_text("x")
    b = kp.bericht([("repo", tmp_path / "kits")])
    assert [k["kit"] for k in b["kits"]] == ["a", "b"]
    assert b["ziel_lufs"] == -21.4 and b["fenster_db"] == 1.5
    assert "BS.1770" in b["meter"] and "velocity 100" in b["muster"]


def test_table_has_one_row_per_kit_and_the_verdict(tmp_path):
    bd, sd, hh = sinus(0.5, 12000), sinus(0.4, 12000), sinus(0.05, 12000)
    schreibe_kit(tmp_path / "kits" / "voll", "voll", {"bd:0": bd, "sd:0": sd, "hh:0": hh})
    schreibe_kit(tmp_path / "kits" / "solo", "solo", {"ka": bd})
    t = kp.tabelle(kp.bericht([("repo", tmp_path / "kits")]))
    zeilen = t.splitlines()
    assert zeilen[0].split()[:3] == ["kit", "source", "sounds"]
    assert any(z.startswith("solo") and " - " in z for z in zeilen)
    assert any(z.startswith("voll") and "hat 20.0 dB under the kick" in z for z in zeilen)
    assert "per sound" not in t
    assert "per sound" in kp.tabelle(kp.bericht([("repo", tmp_path / "kits")]), klaenge=True)


# ---- read only, command line -----------------------------------------------------------------------

def schnappschuss(wurzel: Path):
    return sorted((str(p.relative_to(wurzel)), p.stat().st_mtime_ns, p.stat().st_size) for p in wurzel.rglob("*"))


def run(args, **kw):
    return subprocess.run([sys.executable, str(CLI), *map(str, args)], capture_output=True, text=True, **kw)


def test_cli_json_and_the_kit_folder_stays_untouched(tmp_path):
    schreibe_kit(tmp_path / "kits" / "k", "k", {"bd:0": sinus(0.1, 3000), "sd:0": sinus(0.1, 3000), "hh:0": sinus(0.1, 3000)})
    vorher = schnappschuss(tmp_path / "kits")
    r = run(["--kits", tmp_path / "kits", "--json"])
    assert r.returncode == 0, r.stderr
    j = json.loads(r.stdout)
    assert j["kits"][0]["kit"] == "k" and j["kits"][0]["muster"]["lufs"] < 0
    assert schnappschuss(tmp_path / "kits") == vorher


def test_cli_table_is_the_default_and_aus_writes_the_json(tmp_path):
    schreibe_kit(tmp_path / "kits" / "k", "k", {"bd:0": sinus(0.1, 3000)})
    aus = tmp_path / "aus" / "bericht.json"
    r = run(["--kits", tmp_path / "kits", "--aus", aus])
    assert r.returncode == 0, r.stderr
    assert r.stdout.startswith("kit ")
    assert json.loads(aus.read_text())["kits"][0]["kit"] == "k"


def test_cli_refuses_to_write_the_report_into_a_scanned_kit_folder(tmp_path):
    schreibe_kit(tmp_path / "kits" / "k", "k", {"bd:0": sinus(0.1, 3000)})
    r = run(["--kits", tmp_path / "kits", "--aus", tmp_path / "kits" / "k" / "bericht.json"])
    assert r.returncode == 2 and "kit folder" in r.stderr
    assert not (tmp_path / "kits" / "k" / "bericht.json").exists()


def test_cli_missing_folder_is_reported_not_a_crash(tmp_path):
    r = run(["--kits", tmp_path / "nichts", "--json"])
    assert r.returncode == 2 and "not a folder" in r.stderr


def test_default_folders_are_the_repo_test_kits_and_the_studio_folder(tmp_path):
    ordner = kp.standard_ordner({"CYPHERDJ_KIT_ORDNER": str(tmp_path)}, home=Path("/nonexistent"))
    assert [q for q, _ in ordner] == ["repo", "studio"]
    assert ordner[1][1] == tmp_path
    assert ordner[0][1].parts[-5:] == ("djk", "core", "tests", "data", "kits")


# ---- the kit level key gain_db (wave 28 K1) -------------------------------------------------------------

KEIN = object()


def kit_mit_pegel(tmp_path, name, gain_db):
    s = sinus(0.1, 3000)
    schreibe_kit(tmp_path / name, name, {"bd:0": s, "sd:0": s, "hh:0": s})
    if gain_db is not KEIN:
        j = json.loads((tmp_path / name / "kit.json").read_text())
        j["gain_db"] = gain_db
        (tmp_path / name / "kit.json").write_text(json.dumps(j))
    return kp.messe_kit(tmp_path / name, "t")


def test_kit_gain_db_moves_pattern_and_peaks_like_the_core_loader(tmp_path):
    ohne = kit_mit_pegel(tmp_path, "a", KEIN)
    mit = kit_mit_pegel(tmp_path, "b", -6.0206)
    assert mit["gain_db"] == pytest.approx(-6.0206)
    assert mit["muster"]["lufs"] - ohne["muster"]["lufs"] == pytest.approx(-6.0206, abs=2e-3)
    assert mit["muster"]["spitze_db"] - ohne["muster"]["spitze_db"] == pytest.approx(-6.0206, abs=2e-3)
    assert mit["lautester"]["spitze_db"] - ohne["lautester"]["spitze_db"] == pytest.approx(-6.0206, abs=2e-3)
    assert "kit gain -6.0 dB applied" in mit["urteil"]


def test_kit_without_the_key_or_with_zero_is_unchanged_and_names_no_gain(tmp_path):
    ohne, null = kit_mit_pegel(tmp_path, "a", KEIN), kit_mit_pegel(tmp_path, "b", 0)
    assert ohne["muster"]["lufs"] == null["muster"]["lufs"] and ohne["spitze_je_klang"] == null["spitze_je_klang"]
    assert "gain_db" not in ohne and "gain" not in ohne["urteil"]
    assert "gain" not in null["urteil"]


@pytest.mark.parametrize("wert", [-24.5, 12.5, "3", None, True, [1]])
def test_kit_gain_db_outside_the_core_range_is_an_error_not_a_clamp(tmp_path, wert):
    r = kit_mit_pegel(tmp_path, "c", wert)
    assert "gain_db" in r["fehler"]


def test_table_shows_the_applied_gain(tmp_path):
    kit_mit_pegel(tmp_path, "b", -4.5)
    t = kp.tabelle(kp.bericht([("t", tmp_path)]))
    assert "kit gain -4.5 dB applied" in t
