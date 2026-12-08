"""werkstatt.stems without a GPU (2026-12-08): the CPU path with htdemucs (four stems), the device choice
(auto | gpu | cpu), the --lage probe and the thread rule. Stub separators only; the run with the real model is marked `cpu_modell`."""
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from werkstatt import stems
from click_helper import braucht_torch

HIER = Path(__file__).resolve().parent.parent


class _Cuda:
    def __init__(self, da):
        self.da = da

    def is_available(self):
        return self.da


class _Torch:
    def __init__(self, da):
        self.cuda = _Cuda(da)


def test_waehle_geraet_auto_nimmt_die_gpu_wenn_da_sonst_die_cpu():
    assert stems.waehle_geraet(_Torch(True), "auto") == "cuda"
    assert stems.waehle_geraet(_Torch(False), "auto") == "cpu"


def test_waehle_geraet_cpu_ist_ein_ausdruecklicher_schalter_auch_mit_gpu():
    assert stems.waehle_geraet(_Torch(True), "cpu") == "cpu"
    assert stems.waehle_geraet(_Torch(False), "cpu") == "cpu"


def test_waehle_geraet_gpu_bleibt_gpu_die_pruefung_macht_pruefe_gpu():
    """geraet gpu never falls back: it stays cuda, and pruefe_gpu ends the run with keine_gpu or gpu_belegt."""
    assert stems.waehle_geraet(_Torch(True), "gpu") == "cuda"
    assert stems.waehle_geraet(_Torch(False), "gpu") == "cuda"


def test_waehle_geraet_unbekannter_wunsch():
    with pytest.raises(ValueError):
        stems.waehle_geraet(_Torch(True), "tpu")


def test_threads_cpu_bleiben_ohne_ausdruecklichen_schalter_bei_ak26():
    """The server never starts a stem run without the core next to it, and 4 threads broke AK26 (set p99.9 +572 us even pinned to other
    cores, limit +200): the CPU path keeps STEMS_THREADS unless --threads says otherwise. 8 threads are measured for speed only."""
    assert stems.threads_fuer("cuda", 2, frei=16) == 2
    assert stems.threads_fuer("cpu", None, frei=16) == stems.STEMS_THREADS == 2       # the default, whatever the mask would allow
    assert stems.threads_fuer("cpu", None, frei=1) == stems.STEMS_THREADS
    assert stems.threads_fuer("cpu", 5, frei=16) == 5                                  # an explicit --threads N wins


def test_threads_cpu_null_nimmt_die_maske_bis_zum_deckel():
    """--threads 0 is the explicit switch for a machine without a running core: all cores the mask leaves, at most CPU_THREADS_MAX."""
    assert stems.threads_fuer("cpu", 0, frei=16) == stems.CPU_THREADS_MAX
    assert stems.threads_fuer("cpu", 0, frei=3) == 3
    assert stems.threads_fuer("cpu", 0, frei=1) == 1


# --- stub separator for the CPU path: four stems like htdemucs, in its order ---
KONST4 = {"drums": 0.1, "bass": 0.2, "other": 0.3, "vocals": 0.4}


def _stub_demucs(monkeypatch):
    def trenner(gewichte, threads, melde=None):
        import torch

        def trenne(x441, m):
            m("trennen", 100.0)
            n = x441.shape[-1]
            return torch.stack([torch.full((2, n), KONST4[s]) for s in stems.STEMS_DEMUCS])
        trenne.geraet = "cpu"
        trenne.modell = "htdemucs"
        trenne.stems = stems.STEMS_DEMUCS
        return trenne
    monkeypatch.setattr(stems, "_demucs_trenner", trenner)


def _quelle(tmp_path, sekunden=6):
    q = tmp_path / "q.f32"
    (0.01 * np.random.default_rng(4).standard_normal(2 * sekunden * 48000)).astype("<f4").tofile(q)
    return q


@braucht_torch
def test_cpu_lauf_legt_vier_stems_und_nennt_geraet_und_modell(monkeypatch, tmp_path, capsys):
    _stub_demucs(monkeypatch)
    q = _quelle(tmp_path)
    rc = stems.main(["--quelle", str(q), "--f0", "48000", "--f1", "240000", "--aus", str(tmp_path / "o"), "--geraet", "cpu"])
    j = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert rc == 0 and j["status"] == "ok", j
    assert j["stems"] == ["drums", "bass", "other", "vocals"] and j["verworfen"] == []
    assert j["geraet"] == "cpu" and j["modell"] == "htdemucs"
    assert sorted(p.name for p in (tmp_path / "o").iterdir()) == ["bass.f32", "drums.f32", "other.f32", "vocals.f32"]
    for s, k in KONST4.items():                                                      # a swapped name would show here
        d = np.fromfile(tmp_path / "o" / f"{s}.f32", dtype="<f4")
        assert abs(float(d[len(d) // 4: 3 * len(d) // 4].mean()) - k) < 0.01, s


@braucht_torch
def test_auto_ohne_cuda_laeuft_auf_der_cpu(monkeypatch, tmp_path, capsys):
    import torch
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    _stub_demucs(monkeypatch)

    def keine_gpu(*a, **k):
        raise AssertionError("the GPU separator was started without CUDA")
    monkeypatch.setattr(stems, "_roformer_trenner", keine_gpu)
    rc = stems.main(["--quelle", str(_quelle(tmp_path)), "--f0", "48000", "--f1", "240000", "--aus", str(tmp_path / "o")])
    j = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert rc == 0 and j["geraet"] == "cpu" and j["stems"] == ["drums", "bass", "other", "vocals"], j


@braucht_torch
def test_gpu_ohne_cuda_endet_mit_keine_gpu_und_ohne_dateien(monkeypatch, tmp_path, capsys):
    import torch
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    _stub_demucs(monkeypatch)                                 # must stay unused: geraet gpu never falls back to the CPU
    rc = stems.main(["--quelle", str(_quelle(tmp_path)), "--f0", "48000", "--f1", "240000", "--aus", str(tmp_path / "o"), "--geraet", "gpu"])
    j = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert rc == 1 and j["status"] == "fehler" and j["grund"] == "keine_gpu" and not (tmp_path / "o").exists(), j


@braucht_torch
def test_cpu_testtrenner_meldet_cpu_und_vier_stems(tmp_path):
    """identitaet_cpu: the process-level stand-in for the CPU path (no weights, no demucs): four stems, geraet cpu, nothing dropped."""
    env = {k: v for k, v in os.environ.items() if k != "CUDA_VISIBLE_DEVICES"}
    r = subprocess.run([sys.executable, "-m", "werkstatt.stems", "--quelle", str(_quelle(tmp_path)), "--f0", "48000", "--f1", "240000",
                        "--aus", str(tmp_path / "o"), "--trenner", "identitaet_cpu", "--geraet", "cpu"],
                       cwd=HIER, env=env, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr
    j = json.loads(r.stdout.strip().splitlines()[-1])
    assert j["stems"] == ["drums", "bass", "other", "vocals"] and j["verworfen"] == [] and j["geraet"] == "cpu", j


@braucht_torch
def test_lage_ohne_cuda(tmp_path):
    """--lage prints one JSON line {cuda, frei_mb} and runs nothing else: the server asks once whether a GPU exists."""
    env = {**os.environ, "CUDA_VISIBLE_DEVICES": ""}
    r = subprocess.run([sys.executable, "-m", "werkstatt.stems", "--lage"], cwd=HIER, env=env, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr
    j = json.loads(r.stdout.strip().splitlines()[-1])
    assert j == {"status": "ok", "cuda": False, "frei_mb": None}, j


def test_gewichte_fuer_die_cpu_sind_festgenagelt():
    from werkstatt import weights_stems_cpu as g
    assert g.SHA256 == "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4"
    assert g.GROESSE == 84141911
    assert g.URL.endswith("/hybrid_transformer/955717e8-8726e21a.th")
    assert g.ZIEL.name == "htdemucs-955717e8.th"
    assert stems.SHA256_GEWICHTE_CPU == g.SHA256


def test_gewichte_cpu_falsche_sha_bleibt_teil_und_kein_ziel(tmp_path):
    from werkstatt import weights_stems_cpu as g
    von = tmp_path / "x.th"; von.write_bytes(b"not the weights")
    ziel = tmp_path / "gewichte" / "htdemucs-955717e8.th"
    assert g.uebernimm(von, ziel, g.SHA256) == 2
    assert not ziel.exists() and ziel.with_suffix(".teil").exists()


# --- the real model on the CPU (`pytest -m cpu_modell`): needs the htdemucs weights, missing ones are a FAILURE ---
@pytest.mark.cpu_modell
def test_echte_cpu_trennung_vier_stems_summe_nahe_am_eingang():
    import torch
    assert stems.GEWICHTE_CPU.is_file(), f"missing {stems.GEWICHTE_CPU}: python -m werkstatt.weights_stems_cpu --von <file>"
    rng = np.random.default_rng(1)
    x = torch.from_numpy((0.1 * rng.standard_normal((2, 8 * 44100))).astype(np.float32))
    trenne = stems._demucs_trenner(stems.GEWICHTE_CPU, 4)
    gemeldet = []
    y = trenne(x, lambda n, p=None, t=None: gemeldet.append(p))
    assert tuple(y.shape) == (4, 2, 8 * 44100) and trenne.geraet == "cpu" and trenne.stems == stems.STEMS_DEMUCS
    assert gemeldet[-1] == 100.0
    rest = float(20 * torch.log10((y.sum(0) - x).pow(2).mean().sqrt() / x.pow(2).mean().sqrt()))
    assert rest < -10, rest


# --- memory: the post-processing works stem by stem, a four-stem model needs no six-row array, and a run that does not fit is refused ---
@braucht_torch
def test_rueckweg_stemweise_gleich_dem_ganzen_feld():
    import torch
    import torchaudio
    rng = np.random.default_rng(7)
    y = torch.from_numpy(rng.standard_normal((4, 2, 44100 + 900)).astype(np.float32))
    n, rand = 30000, 2000
    z = torchaudio.functional.resample(y.contiguous(), stems.SR_MODELL, stems.SR)[..., rand: rand + n].numpy()
    assert np.array_equal(stems.rueckweg(y, n, rand), z)


def test_falte_mit_vier_zeilen_gleicht_dem_sechszeiligen_feld():
    rng = np.random.default_rng(3)
    vier = rng.standard_normal((4, 2, 2000)).astype(np.float32) * 0.1
    sechs = np.zeros((6, 2, 2000), dtype=np.float32)
    sechs[:4] = vier
    original = vier.sum(axis=0)
    n6, s6, w6 = stems.falte(sechs, original)
    n4, s4, w4 = stems.falte(vier, original, modell=stems.STEMS_DEMUCS)
    assert n4 == n6 == list(stems.PFLICHT) and np.array_equal(s4, s6)
    assert [w["stem"] for w in w6] == ["guitar", "piano"] and w4 == []                # absent rows are not "dropped"


def test_falte_ohne_kopie_arbeitet_im_feld_und_mit_kopie_nicht():
    s = np.full((4, 2, 100), 0.1, dtype=np.float32)
    original = s.sum(axis=0)
    stems.falte(s, original, modell=stems.STEMS_DEMUCS)
    assert np.all(s == np.float32(0.1))
    namen, aus, _ = stems.falte(s, original, modell=stems.STEMS_DEMUCS, kopie=False)
    assert aus is s and namen == list(stems.PFLICHT)                                   # nothing dropped: no copy at all


def test_rest_db_blockweise_gleicht_dem_ganzen():
    rng = np.random.default_rng(5)
    o = rng.standard_normal((2, 50001)).astype(np.float32) * 0.2
    s = np.stack([o * 0.3, o * 0.3, o * 0.2, o * 0.15]) + rng.standard_normal((4, 2, 50001)).astype(np.float32) * 1e-3
    ganz = float(20 * np.log10(np.sqrt(np.mean((s.astype(np.float64).sum(axis=0) - o.astype(np.float64)) ** 2))
                               / np.sqrt(np.mean(o.astype(np.float64) ** 2))))
    assert stems.rest_db(s, o, block=4096) == round(ganz, 2)
    assert stems.rest_db(s, np.zeros_like(o), block=4096) is None


def test_speicher_bedarf_waechst_mit_der_laenge():
    assert stems.speicher_bedarf_mb(60 * stems.SR) < stems.speicher_bedarf_mb(600 * stems.SR)
    assert stems.speicher_bedarf_mb(600 * stems.SR) <= 4096                            # a 10 minute range fits the 4 GB the tests allow


def test_pruefe_speicher_verweigert_mit_klarem_grund(monkeypatch):
    monkeypatch.setenv("CYPHERDJ_STEMS_SPEICHER_FREI_MB", "500")
    with pytest.raises(stems.SpeicherFehler) as e:
        stems.pruefe_speicher(600 * stems.SR)
    assert e.value.grund == "zu_wenig_speicher" and "500" in str(e.value) and str(stems.speicher_bedarf_mb(600 * stems.SR)) in str(e.value)
    monkeypatch.setenv("CYPHERDJ_STEMS_SPEICHER_FREI_MB", "100000")
    stems.pruefe_speicher(600 * stems.SR)                                              # enough: no error


def test_speicher_frei_liest_cgroup_grenze_und_meminfo(tmp_path, monkeypatch):
    monkeypatch.delenv("CYPHERDJ_STEMS_SPEICHER_FREI_MB", raising=False)
    wurzel = tmp_path / "cg"
    (wurzel / "a" / "b").mkdir(parents=True)
    (wurzel / "a" / "memory.max").write_text(str(3000 * 2**20) + "\n")
    (wurzel / "a" / "memory.current").write_text(str(1000 * 2**20) + "\n")
    (wurzel / "a" / "b" / "memory.max").write_text("max\n")
    (wurzel / "a" / "b" / "memory.current").write_text("0\n")
    meminfo = tmp_path / "meminfo"
    meminfo.write_text("MemTotal: 99999999 kB\nMemAvailable: %d kB\n" % (9000 * 1024))
    assert stems.speicher_frei_mb(cgroup_wurzel=wurzel, cgroup_pfad="/a/b", meminfo=meminfo) == 2000     # the tighter parent limit wins
    assert stems.speicher_frei_mb(cgroup_wurzel=tmp_path / "nein", cgroup_pfad="/x", meminfo=meminfo) == 9000
    assert stems.speicher_frei_mb(cgroup_wurzel=tmp_path / "nein", cgroup_pfad="/x", meminfo=tmp_path / "nichts") is None


@braucht_torch
def test_cpu_lauf_ohne_genug_speicher_endet_mit_grund_und_ohne_dateien(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("CYPHERDJ_STEMS_SPEICHER_FREI_MB", "10")

    def nie(*a, **k):
        raise AssertionError("the model was loaded although the memory check failed")
    monkeypatch.setattr(stems, "_demucs_trenner", nie)
    rc = stems.main(["--quelle", str(_quelle(tmp_path)), "--f0", "48000", "--f1", "240000", "--aus", str(tmp_path / "o"), "--geraet", "cpu"])
    j = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert rc == 1 and j["status"] == "fehler" and j["grund"] == "zu_wenig_speicher" and not (tmp_path / "o").exists(), j
    assert "10 MB" in j["text"], j


@braucht_torch
def test_gpu_lauf_prueft_den_arbeitsspeicher_nicht(monkeypatch, tmp_path, capsys):
    """The estimate is the CPU path's: the GPU path keeps its own check (GPU memory) and is not refused for main memory."""
    monkeypatch.setenv("CYPHERDJ_STEMS_SPEICHER_FREI_MB", "10")
    rc = stems.main(["--quelle", str(_quelle(tmp_path)), "--f0", "48000", "--f1", "240000", "--aus", str(tmp_path / "o"), "--trenner", "identitaet"])
    j = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert rc == 0 and j["status"] == "ok", j
