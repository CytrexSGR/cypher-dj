"""werkstatt.worte without GPU and without a model: regions on synthetic audio, region-first transcript with the recognizer replaced by
an attrappe file, the doubt rule at its four corners, the refusals (modell_fehlt, keine_gpu, gpu_belegt, paket_fehlt)."""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from werkstatt import worte

HIER = Path(__file__).resolve().parent.parent
SR = 48000


def burst(sekunden, db, f=300.0):
    t = np.arange(int(sekunden * SR)) / SR
    return (np.sin(2 * np.pi * f * t) * 10 ** (db / 20) * np.sqrt(2)).astype(np.float32)   # RMS = db


def stille(sekunden):
    return np.zeros(int(sekunden * SR), np.float32)


def baue(teile):
    return np.concatenate(teile)


def schreibe(tmp_path, x, name="v.wav", sr=SR):
    p = tmp_path / name
    sf.write(p, x, sr)
    return p


def test_regionen_liegen_auf_den_bursts_und_kurze_luecken_werden_verbunden():
    x = baue([stille(1.0), burst(1.0, -12), stille(0.2), burst(0.5, -20),   # gap 0.2 s < 0.25: one region 1.0-2.7
              stille(1.0), burst(0.8, -15), stille(0.5)])                    # gap 1.0 s: a second region 3.7-4.5
    r = worte.finde_regionen(x, SR)
    assert len(r) == 2
    assert abs(r[0][0] - 1.0) <= 0.05 and abs(r[0][1] - 2.7) <= 0.1
    assert abs(r[1][0] - 3.7) <= 0.05 and abs(r[1][1] - 4.5) <= 0.1
    assert r[0][2] == pytest.approx(-12, abs=1.0) and r[1][2] == pytest.approx(-15, abs=1.0)


def test_luecke_ab_0_25_s_trennt():
    x = baue([burst(0.5, -12), stille(0.3), burst(0.5, -12)])
    assert len(worte.finde_regionen(x, SR)) == 2


def test_region_ueber_28_s_wird_an_der_tiefsten_stelle_geteilt():
    # 40 s of speech with one planted dip (-30 dB for 100 ms, still above the -35 threshold, so it stays one run) at 17.0 s
    x = burst(40.0, -10)
    x[int(17.0 * SR):int(17.1 * SR)] *= 10 ** (-20 / 20)
    r = worte.finde_regionen(x, SR)
    assert len(r) == 2
    assert all(b - a <= 28.0 for a, b, _ in r)
    assert abs(r[0][1] - 17.0) <= 0.1 and abs(r[1][0] - r[0][1]) < 1e-6


def test_region_ohne_ausreisser_wird_in_stuecke_bis_28_s_geteilt():
    r = worte.finde_regionen(burst(70.0, -10), SR)
    assert len(r) >= 3 and all(b - a <= 28.0 for a, b, _ in r)
    assert r[0][0] == 0.0 and abs(r[-1][1] - 70.0) <= 0.1
    assert all(abs(r[i][1] - r[i + 1][0]) < 1e-6 for i in range(len(r) - 1))


def test_stille_gibt_keine_regionen():
    assert worte.finde_regionen(stille(3.0), SR) == []


def attrappe(tmp_path, regionen, sprache="en", p=0.97):
    f = tmp_path / "att.json"
    f.write_text(json.dumps({"sprache": sprache, "sprache_p": p, "regionen": regionen}))
    return f"attrappe:{f}"


def lauf(tmp_path, x, regionen, capsys, **kw):
    q = schreibe(tmp_path, x)
    aus = tmp_path / "o" / "worte.json"
    argv = ["--quelle", str(q), "--aus", str(aus), "--erkenner", attrappe(tmp_path, regionen)]
    for k, v in kw.items():
        argv += [f"--{k.replace('_', '-')}", str(v)]
    code = worte.main(argv)
    zeilen = capsys.readouterr().out.strip().splitlines()
    assert len(zeilen) == 1
    return code, json.loads(zeilen[0]), aus


def test_globale_zeit_ist_regionsanfang_minus_rand_plus_relativ(tmp_path, capsys):
    x = baue([stille(2.0), burst(1.0, -12), stille(1.0), burst(1.0, -20), stille(0.5)])   # regions 2.0-3.0 and 4.0-5.0
    reg = [[{"w": "Listen", "s": 0.15, "e": 0.45, "p": 0.9}, {"w": "now", "s": 0.5, "e": 0.9, "p": 0.8}],
           [{"w": "again", "s": 0.35, "e": 0.8, "p": 0.95}]]
    code, r, aus = lauf(tmp_path, x, reg, capsys)
    assert code == 0 and r["status"] == "ok" and (r["woerter"], r["regionen"], r["sprache"]) == (3, 2, "en")
    d = json.loads(aus.read_text())
    assert d["schema"] == 1 and d["art"] == "worte" and d["quelle"]["sr"] == SR and len(d["quelle"]["sha256"]) == 64
    w = d["woerter"]
    # region 0 starts near 2.0 s, handed over from 2.0 - 0.15
    assert w[0]["start"] == pytest.approx(2.0 - 0.15 + 0.15, abs=0.06) and w[0]["ende"] == pytest.approx(2.0 - 0.15 + 0.45, abs=0.06)
    assert w[2]["start"] == pytest.approx(4.0 - 0.15 + 0.35, abs=0.06)
    assert [x["region"] for x in w] == [0, 0, 1]
    assert [(g["von"], g["bis"]) for g in d["regionen"]] == [(0, 2), (2, 3)]
    assert d["regionen"][0]["text"] == "Listen now"
    # db is the RMS of the word span in the stem: the burst level
    assert w[0]["db"] == pytest.approx(-12, abs=1.0) and w[2]["db"] == pytest.approx(-20, abs=1.0)
    assert list(aus.parent.iterdir()) == [aus]


@pytest.mark.parametrize("p,db_burst,erwartet", [(0.9, -12, False), (0.9, -30, False), (0.4, -12, False), (0.4, -30, True)])
def test_zweifel_regel_an_allen_vier_ecken(tmp_path, capsys, p, db_burst, erwartet):
    x = baue([stille(0.5), burst(1.0, db_burst), stille(0.5)])
    code, r, aus = lauf(tmp_path, x, [[{"w": "x", "s": 0.2, "e": 0.8, "p": p}]], capsys)
    assert code == 0
    assert json.loads(aus.read_text())["woerter"][0]["zweifel"] is erwartet
    assert r["zweifel"] == (1 if erwartet else 0)


def test_zweifel_grenzen():
    assert worte.zweifel(0.69, -23.1) and not worte.zweifel(0.70, -40) and not worte.zweifel(0.1, -23.0)


def test_sprache_auto_wird_einmal_erkannt_und_festgehalten(tmp_path, capsys):
    x = baue([burst(1.0, -12), stille(1.0), burst(1.0, -12)])
    code, r, aus = lauf(tmp_path, x, [[], []], capsys, sprache="auto")
    d = json.loads(aus.read_text())
    assert (d["sprache"], d["sprache_p"], d["modell"], d["rechner"]) == ("en", 0.97, "large-v3", "attrappe")


def test_eine_andere_samplerate_wird_gelesen(tmp_path, capsys):
    x = baue([stille(0.5), burst(1.0, -12), stille(0.5)])
    import soxr
    q = schreibe(tmp_path, soxr.resample(x, SR, 44100), sr=44100)
    aus = tmp_path / "w.json"
    assert worte.main(["--quelle", str(q), "--aus", str(aus), "--erkenner", attrappe(tmp_path, [[{"w": "a", "s": 0.2, "e": 0.5, "p": 0.9}]])]) == 0
    capsys.readouterr()
    d = json.loads(aus.read_text())
    assert d["quelle"]["sr"] == 44100 and d["quelle"]["dauer_s"] == pytest.approx(2.0, abs=0.01)


def fehler(argv, capsys, **kw):
    code = worte.main(argv, **kw)
    z = capsys.readouterr().out.strip().splitlines()
    assert code == 1 and len(z) == 1
    return json.loads(z[0])


def test_modell_fehlt_ist_eine_zeile_und_nennt_die_groesse(tmp_path, capsys):
    q = schreibe(tmp_path, burst(1.0, -12))

    def lader(groesse):
        raise worte.WorteFehler("modell_fehlt", f"x {worte.MODELL_GROESSE}")
    r = fehler(["--quelle", str(q), "--aus", str(tmp_path / "w.json")], capsys, modell_lader=lader, gpu_frei=lambda: 9000)
    assert r["status"] == "fehler" and r["grund"] == "modell_fehlt" and "2.9 GB" in r["text"]
    assert not (tmp_path / "w.json").exists()


def test_lade_whisper_macht_aus_dem_cachefehler_modell_fehlt(monkeypatch):
    import types
    class Modell:
        def __init__(self, *a, **k):
            assert k["local_files_only"] is True and k["device"] == "cuda"
            raise OSError("Cannot find an appropriate cached snapshot folder")
    monkeypatch.setitem(sys.modules, "faster_whisper", types.SimpleNamespace(WhisperModel=Modell))
    with pytest.raises(worte.WorteFehler) as e:
        worte.lade_whisper("large-v3")
    assert e.value.grund == "modell_fehlt" and "Andreas" in e.value.text and "2.9 GB" in e.value.text


def test_paket_fehlt(monkeypatch):
    monkeypatch.setitem(sys.modules, "faster_whisper", None)
    with pytest.raises(worte.WorteFehler) as e:
        worte.lade_whisper("large-v3")
    assert e.value.grund == "paket_fehlt"


def test_keine_gpu_und_gpu_belegt(tmp_path, capsys):
    q = schreibe(tmp_path, burst(1.0, -12))
    argv = ["--quelle", str(q), "--aus", str(tmp_path / "w.json")]
    assert fehler(argv, capsys, gpu_frei=lambda: None)["grund"] == "keine_gpu"
    r = fehler(argv, capsys, gpu_frei=lambda: 1200)
    assert r["grund"] == "gpu_belegt" and "1200" in r["text"]


def test_quelle_fehlt_und_unlesbar(tmp_path, capsys):
    a = ["--aus", str(tmp_path / "w.json"), "--erkenner", attrappe(tmp_path, [])]
    assert fehler(["--quelle", str(tmp_path / "nein.wav")] + a, capsys)["grund"] == "quelle_fehlt"
    kaputt = tmp_path / "k.wav"
    kaputt.write_bytes(b"kein wav")
    assert fehler(["--quelle", str(kaputt)] + a, capsys)["grund"] == "quelle_unlesbar"


def test_cli_prozess_eine_stdout_zeile_und_fortschritt_auf_stderr(tmp_path):
    q = schreibe(tmp_path, baue([stille(0.5), burst(1.0, -12), stille(0.5)]))
    aus = tmp_path / "w.json"
    p = subprocess.run([sys.executable, "-m", "werkstatt.worte", "--quelle", str(q), "--aus", str(aus),
                        "--erkenner", attrappe(tmp_path, [[{"w": "a", "s": 0.2, "e": 0.5, "p": 0.9}]])],
                       cwd=HIER, capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    assert len(p.stdout.strip().splitlines()) == 1 and json.loads(p.stdout)["status"] == "ok"
    namen = [json.loads(z[len("@@fortschritt "):])["name"] for z in p.stderr.splitlines() if z.startswith("@@fortschritt ")]
    assert [n for n in namen if n != "erkennen"] == ["laden", "regionen", "schreiben"] and "erkennen" in namen


def _lade_mit(monkeypatch, fehler):
    import types
    class Modell:
        def __init__(self, *a, **k):
            raise fehler
    monkeypatch.setitem(sys.modules, "faster_whisper", types.SimpleNamespace(WhisperModel=Modell))
    with pytest.raises(worte.WorteFehler) as e:
        worte.lade_whisper("large-v3")
    return e.value


def test_ladefehler_werden_nach_ursache_benannt(monkeypatch):
    # only a missing model asks for a download; the rest names what happened
    e = _lade_mit(monkeypatch, RuntimeError("CUDA failed with error out of memory"))
    assert e.grund == "gpu_belegt" and "out of memory" in e.text and "download" not in e.text
    e = _lade_mit(monkeypatch, RuntimeError("Library libcublas.so.12 is not found or cannot be loaded"))
    assert e.grund == "paket_fehlt" and "libcublas" in e.text and "download" not in e.text
    e = _lade_mit(monkeypatch, ValueError("unsupported compute type"))
    assert e.grund == "laden_fehler" and "unsupported compute type" in e.text and "download" not in e.text
    class LocalEntryNotFoundError(OSError):
        pass
    e = _lade_mit(monkeypatch, LocalEntryNotFoundError("An error happened while trying to locate the file on the Hub and we cannot find the requested files in the local cache."))
    assert e.grund == "modell_fehlt" and "Andreas" in e.text


def test_ein_wort_endet_nie_vor_seinem_start(tmp_path, capsys):
    x = baue([stille(0.5), burst(1.0, -12), stille(0.5)])
    code, r, aus = lauf(tmp_path, x, [[{"w": "x", "s": 0.6, "e": 0.4, "p": 0.9}]], capsys)
    assert code == 0, r
    w = json.loads(aus.read_text())["woerter"][0]
    assert w["ende"] >= w["start"]
