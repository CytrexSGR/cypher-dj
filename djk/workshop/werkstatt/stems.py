"""Stems of a range (package 1.13 slice 6, G08; model since 2026-11-06: BS-RoFormer-SW on the GPU, plan
docs/superpowers/plans/2026-11-06-stems-roformer-gpu.md; CPU path since 2026-12-08: htdemucs, four stems).
Source: the .f32 of the decode cache (48 kHz, stereo interleaved, float32 LE).
Range [f0, f1) with 2 s margin on each side, zeros outside the source (D5); 48 -> 44.1 kHz, separator, 44.1 -> 48 kHz, cut to exactly
n = f1 - f0 frames after the margin. Six stems (drums, bass, other, vocals, guitar, piano); guitar and piano are dropped when they are
more than LEER_DB below the input and their signal goes to other (D4). One raw .f32 per placed stem in --aus.
Device (--geraet): auto (default) = BS-RoFormer on the GPU when CUDA is there, else htdemucs on the CPU; gpu = the GPU only (D2: no CUDA ->
keine_gpu, less than GPU_FREI_MB free or out of memory during the run -> gpu_belegt, never a silent CPU run); cpu = htdemucs on the CPU, the
explicit switch (also with a GPU present, e.g. while the GPU is busy). The CPU path places the four required stems only and is slow; it runs
with STEMS_THREADS (2) like the GPU path unless --threads says otherwise, and a range that does not fit the free main memory ends with
zu_wenig_speicher before the model is loaded.
stdout: exactly one JSON line (status ok | fehler); stderr: @@fortschritt lines (stages laden, trennen, schreiben).
Call: python -m werkstatt.stems --quelle Q --f0 F0 --f1 F1 --aus DIR [--geraet auto|gpu|cpu] [--gewichte PATH] [--gewichte-cpu PATH] [--threads N]
      [--trenner modell|roformer|demucs|identitaet|identitaet_cpu|identitaet_vier|gpu_belegt|langsam|taub]
      python -m werkstatt.stems --lage      (one JSON line {status, cuda, frei_mb}, nothing else)"""
import argparse
import json
import os
import signal
import sys
import time
from pathlib import Path

import numpy as np

SR = 48000
SR_MODELL = 44100
RAND = 2 * SR                                                 # D5
STEMS = ("drums", "bass", "other", "vocals", "guitar", "piano")   # order of the placed tracks
PFLICHT = ("drums", "bass", "other", "vocals")               # always placed (deck contract §4.4 knows these four)
LEER_DB = -45.0                                               # D4: an optional stem this far below the input RMS is dropped into other
STUFEN_STEMS = ("laden", "trennen", "schreiben")
IDENTITAET_ANTEILE = (0.05, 0.10, 0.15, 0.20, 0.22, 0.28)     # sum 1, all different so a swapped name shows
STEMS_THREADS = 2   # D18, AK26, 2026-11-04: 4 threads raised the set p99.9 by ~600 us, 2 by 156 us (limit 200), Andreas: "Ok"
GPU_FREI_MB = int(os.environ.get("CYPHERDJ_STEMS_GPU_FREI_MB", "4500"))   # free before the run: context ~250 MB + measured peak 3.4 GB + room
GPU_DECKEL_MB = 4096                                          # torch cap; measured 2026-11-06: 2.9 GB allocated, 3.4 GB reserved (8 min track)
STEMS_DEMUCS = ("drums", "bass", "other", "vocals")           # htdemucs sources, the CPU path (the same names and order as the first four of STEMS)
# --threads 0 (explicit, no core next to it): the cores the mask leaves, up to this. Measured 2026-12-08: speed only (8 threads 11 s, 16 threads 14 s
# per minute of audio); the effect of 8 threads on the real-time core is NOT measured.
CPU_THREADS_MAX = 8
# CPU path, main memory (RSS peak, 2026-12-08, real htdemucs, 2 threads): 30 s range 1.58 GB, 90 s 1.69 GB, so about 1.5 GB + 0.11 GB per minute;
# the estimate rounds up (600 s: 3.6 GB; the identity separator at 600 s measured 3.15 GB; the real model at 600 s is extrapolated, not measured)
SPEICHER_BASIS_MB = 1600
SPEICHER_JE_MINUTE_MB = 200
GERAETE = ("auto", "gpu", "cpu")
GEWICHTE = Path(__file__).resolve().parent.parent / "gewichte" / "BS-Rofo-SW-Fixed.ckpt"
GEWICHTE_CPU = Path(__file__).resolve().parent.parent / "gewichte" / "htdemucs-955717e8.th"
SHA256_GEWICHTE_CPU = "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4"
SHA256_GEWICHTE = "24e7d35ee9c64415673d3fd33e06a67cac2c103c5df6267ba1576459c775916e"
THIRD_PARTY = Path(__file__).resolve().parents[2] / "third_party"

# BS-Rofo-SW-Fixed.yaml (bs-roformer-infer 0.1.5), only the keys BSRoformer accepts
MODELL = dict(dim=256, depth=12, stereo=True, num_stems=6, time_transformer_depth=1, freq_transformer_depth=1, dim_head=64, heads=8,
              attn_dropout=0.1, ff_dropout=0.1, flash_attn=True, dim_freqs_in=1025, stft_n_fft=2048, stft_hop_length=512,
              stft_win_length=2048, stft_normalized=False, mask_estimator_depth=2, multi_stft_resolution_loss_weight=1.0,
              multi_stft_resolutions_window_sizes=(4096, 2048, 1024, 512, 256), multi_stft_hop_size=147, multi_stft_normalized=False)
MODELL_STEMS = ("bass", "drums", "other", "vocals", "guitar", "piano")   # training.instruments, the model's output order
CHUNK = 588800                                                # inference.chunk_size (13.35 s at 44.1 kHz)
UEBERLAPP = 2                                                 # inference.num_overlap


def gewichte_cpu_vorgabe():
    """The htdemucs weights: next to the workshop code, else in the user's workshop (`cypher-dj workshop`)."""
    from .table import ablage  # noqa: F401  (registers the storage table package)
    from ablage import workshop
    return workshop.weights(GEWICHTE_CPU.name, GEWICHTE_CPU)


class GpuFehler(Exception):
    """Ends the run with grund keine_gpu or gpu_belegt; the project stays unchanged."""
    def __init__(self, grund, text):
        super().__init__(text)
        self.grund = grund


def waehle_geraet(torch, wunsch):
    """'cuda' or 'cpu' for the wish auto | gpu | cpu. gpu always stays cuda (pruefe_gpu then ends the run with keine_gpu or gpu_belegt, there
    is no silent fallback); auto takes CUDA when it is there and the CPU otherwise; cpu is the explicit switch."""
    if wunsch == "gpu":
        return "cuda"
    if wunsch == "cpu":
        return "cpu"
    if wunsch == "auto":
        return "cuda" if torch.cuda.is_available() else "cpu"
    raise ValueError(f"geraet: {wunsch}")


def threads_fuer(geraet, wunsch, frei=None):
    """Threads of the run: --threads N when N > 0; both paths keep STEMS_THREADS by default (AK26: the server always has the core running, 4 demucs
    threads broke it even pinned to other cores, only 2 held). --threads 0 on the CPU path is the explicit switch for a machine without a running
    core: the cores the mask leaves (sched_getaffinity), at most CPU_THREADS_MAX."""
    if wunsch:
        return wunsch
    if wunsch is None or geraet != "cpu":
        return STEMS_THREADS
    frei = len(os.sched_getaffinity(0)) if frei is None else frei
    return max(1, min(CPU_THREADS_MAX, frei))


class SpeicherFehler(Exception):
    """Ends the CPU run with grund zu_wenig_speicher before anything is loaded; the project stays unchanged."""
    def __init__(self, text):
        super().__init__(text)
        self.grund = "zu_wenig_speicher"


def speicher_bedarf_mb(n):
    """Main memory the CPU path needs for a range of n frames (at 48 kHz), in MB: a base plus a share per minute of range."""
    return int(SPEICHER_BASIS_MB + SPEICHER_JE_MINUTE_MB * n / SR / 60)


def _cgroup_pfad():
    try:
        for zeile in Path("/proc/self/cgroup").read_text().splitlines():
            if zeile.startswith("0::"):
                return zeile[3:]
    except OSError:
        pass
    return None


def speicher_frei_mb(cgroup_wurzel=Path("/sys/fs/cgroup"), cgroup_pfad=None, meminfo=Path("/proc/meminfo")):
    """Main memory this process may still use, in MB: MemAvailable, or less when the cgroup (or a parent of it, e.g. a scope started with
    MemoryMax) is limited. CYPHERDJ_STEMS_SPEICHER_FREI_MB overrides it. None when nothing can be read (no check then)."""
    if os.environ.get("CYPHERDJ_STEMS_SPEICHER_FREI_MB"):
        return int(os.environ["CYPHERDJ_STEMS_SPEICHER_FREI_MB"])
    frei = None
    try:
        for zeile in Path(meminfo).read_text().splitlines():
            if zeile.startswith("MemAvailable:"):
                frei = int(zeile.split()[1]) // 1024
    except (OSError, ValueError):
        pass
    pfad = cgroup_pfad if cgroup_pfad is not None else _cgroup_pfad()
    if pfad:
        teile = [t for t in pfad.split("/") if t]
        for k in range(len(teile), -1, -1):
            ordner = Path(cgroup_wurzel).joinpath(*teile[:k])
            try:
                grenze = (ordner / "memory.max").read_text().strip()
                if grenze != "max":
                    rest = (int(grenze) - int((ordner / "memory.current").read_text().strip())) // 2**20
                    frei = rest if frei is None else min(frei, rest)
            except (OSError, ValueError):
                continue
    return frei


def pruefe_speicher(n):
    """The CPU path's main memory check: a range that does not fit ends with zu_wenig_speicher instead of being killed (or freezing a small
    machine) after the separation. Nothing is checked when the free memory cannot be read."""
    frei = speicher_frei_mb()
    bedarf = speicher_bedarf_mb(n)
    if frei is not None and frei < bedarf:
        raise SpeicherFehler(f"{frei} MB of main memory free, {bedarf} MB needed for {n / SR:.0f} s of audio on the CPU; choose a shorter range")


def ausschnitt(quelle, f0, f1, rand=RAND):
    """[f0 - rand, f1 + rand) of the source as float32 (2, n + 2 rand); zeros outside the source."""
    roh = np.memmap(quelle, dtype="<f4", mode="r")
    frames = roh.size // 2
    x = roh[: frames * 2].reshape(frames, 2)
    a, b = f0 - rand, f1 + rand
    aus = np.zeros((b - a, 2), dtype=np.float32)
    lo, hi = max(a, 0), min(b, frames)
    if hi > lo:
        aus[lo - a: hi - a] = x[lo:hi]
    return np.ascontiguousarray(aus.T)


def hinweg(x):
    import torch
    import torchaudio
    return torchaudio.functional.resample(torch.from_numpy(x), SR, SR_MODELL)


def rueckweg(y, n, rand=RAND):
    """(k, 2, m) at 44.1 kHz -> (k, 2, n) at 48 kHz: resample, then exactly n frames after the margin (D5). One stem at a time into one
    float32 array (the peak of a 600 s range was 6.9 GB when the whole array went through the resampler at once)."""
    import torch
    import torchaudio
    aus = np.empty((y.shape[0], 2, n), dtype=np.float32)
    for i in range(y.shape[0]):
        z = torchaudio.functional.resample(y[i].contiguous(), SR_MODELL, SR)
        if z.shape[-1] < rand + n:
            z = torch.nn.functional.pad(z, (0, rand + n - z.shape[-1]))
        aus[i] = z[..., rand: rand + n].numpy()
    return aus


def trenner_identitaet(x, melde, schritte=1, pause=0.0):
    """Test separator (P3): sum = input. The six stems carry different shares (IDENTITAET_ANTEILE) so a swapped name is measurable."""
    for i in range(schritte):
        time.sleep(pause)
        melde("trennen", 100.0 * (i + 1) / schritte)
    import torch
    return x.unsqueeze(0) * torch.tensor(IDENTITAET_ANTEILE, dtype=x.dtype).reshape(len(STEMS), 1, 1)


def _db(x):
    e = float(np.sqrt(np.mean(np.asarray(x, dtype=np.float64) ** 2)))
    return None if e == 0.0 else 20 * np.log10(e)


def falte(s, original, grenze_db=LEER_DB, modell=STEMS, kopie=True):
    """D4: s (k, 2, n), its rows named by `modell` (default: the six of STEMS, in order; a four-stem model passes its four and needs no
    six-row array). An optional stem whose RMS lies more than -grenze_db below the original is added to other and dropped. Returns (placed
    names, their arrays (k, 2, n), dropped [{stem, db}]). The sum over the placed stems equals the sum over all rows. kopie=False works in
    s itself (the caller does not need it afterwards) and returns s itself when nothing was dropped."""
    ref = _db(original)
    s = np.array(s, dtype=np.float32, copy=True) if kopie else s
    weg = []
    for i, name in enumerate(modell):
        if name in PFLICHT:
            continue
        d = _db(s[i])
        rel = None if d is None or ref is None else d - ref
        if rel is None or rel < grenze_db:
            s[modell.index("other")] += s[i]
            weg.append({"stem": name, "db": None if rel is None else round(rel, 1)})
    namen = [n for n in modell if n not in {w["stem"] for w in weg}]
    return namen, (s[[modell.index(n) for n in namen]] if weg else s), weg


def rest_db(stems, original, block=1 << 20):
    """Residual of the stem sum against the original in dB (None for silence). Computed in blocks of frames in float64 (the whole range
    at once needed several GB on top of the stems)."""
    e0 = r0 = 0.0
    for a in range(0, original.shape[-1], block):
        o = original[..., a: a + block].astype(np.float64)
        r = stems[..., a: a + block].astype(np.float64).sum(axis=0) - o
        e0 += float(np.sum(o ** 2))
        r0 += float(np.sum(r ** 2))
    if e0 == 0.0:
        return None
    return round(20 * np.log10(max(float(np.sqrt(r0 / original.size)), 1e-12) / float(np.sqrt(e0 / original.size))), 2)


def trenner_identitaet_cpu(x, melde):
    """Test separator of the CPU path: four stems with the shares of the first four of IDENTITAET_ANTEILE, no weights, no demucs."""
    import torch
    melde("trennen", 100.0)
    return x.unsqueeze(0) * torch.tensor(IDENTITAET_ANTEILE[:4], dtype=x.dtype).reshape(4, 1, 1)


trenner_identitaet_cpu.geraet = "cpu"
trenner_identitaet_cpu.modell = "htdemucs"
trenner_identitaet_cpu.stems = STEMS_DEMUCS


def _modell_trenner(a):
    """The production separator by --geraet: cuda -> BS-RoFormer (six stems), cpu -> htdemucs (four stems)."""
    if a.geraet in ("gpu", "cpu"):                            # no torch import here: _roformer_trenner checks CUDA itself (keine_gpu)
        dev = "cuda" if a.geraet == "gpu" else "cpu"
    else:
        import torch
        dev = waehle_geraet(torch, a.geraet)
    if dev == "cpu":
        pruefe_speicher(a.f1 - a.f0)
    threads = threads_fuer(dev, a.threads)
    return _roformer_trenner(a.gewichte, threads) if dev == "cuda" else _demucs_trenner(a.gewichte_cpu, threads)


def _lauf(a, melde):
    melde("laden")
    n = a.f1 - a.f0
    x = ausschnitt(a.quelle, a.f0, a.f1)
    if a.trenner == "modell":
        trenne = _modell_trenner(a)
    elif a.trenner == "roformer":
        trenne = _roformer_trenner(a.gewichte, threads_fuer("cuda", a.threads))
    elif a.trenner == "demucs":
        pruefe_speicher(n)
        trenne = _demucs_trenner(a.gewichte_cpu, threads_fuer("cpu", a.threads))
    elif a.trenner == "identitaet":
        trenne = trenner_identitaet
    elif a.trenner == "identitaet_cpu":
        trenne = trenner_identitaet_cpu
    elif a.trenner == "identitaet_vier":                      # test: guitar and piano silent, so D4 drops them (sum stays the input)
        def trenne(x441, m):
            y = trenner_identitaet(x441, m)
            y[2] += y[4] + y[5]
            y[4:] = 0
            return y
    elif a.trenner == "gpu_belegt":                           # test: the refusal of D2 without a GPU
        raise GpuFehler("gpu_belegt", "test separator: 0 MB free on the GPU")
    else:                                                     # langsam, taub: 40 steps of 0.1 s
        if a.trenner == "taub":
            signal.signal(signal.SIGTERM, signal.SIG_IGN)

        def trenne(x441, m):
            return trenner_identitaet(x441, m, schritte=40, pause=0.1)
    melde("trennen", 0.0)
    x441 = hinweg(x)
    frames_modell = int(x441.shape[-1])                       # proof of the intermediate rate: ceil(m * 44100 / 48000)
    y = trenne(x441, melde)
    del x441
    s = rueckweg(y, n)
    del y
    original = x[:, RAND: RAND + n]
    modell_stems = tuple(getattr(trenne, "stems", STEMS))     # a four-stem model: guitar and piano do not exist, not "empty"
    namen, s, weg = falte(s, original, modell=modell_stems, kopie=False)
    melde("schreiben")
    aus = Path(a.aus)
    aus.mkdir(parents=True, exist_ok=True)
    for i, name in enumerate(namen):
        s[i].T.astype("<f4").tofile(aus / f"{name}.f32")
    return {"status": "ok", "frames": n, "stems": namen, "verworfen": weg, "rest_db": rest_db(s, original),
            "frames_modell": frames_modell, "geraet": getattr(trenne, "geraet", "test"), "vram_mb": getattr(trenne, "vram_mb", None),
            "modell": getattr(trenne, "modell", "test")}


def lade_modell(pfad, soll=SHA256_GEWICHTE):
    """Offline: own sha256 check, torch.load(weights_only=True), BSRoformer from the vendored code (djk/third_party/bs_roformer)."""
    import torch
    from werkstatt.weights import sha256
    if sha256(pfad) != soll:
        raise RuntimeError("gewichte_sha")
    if str(THIRD_PARTY) not in sys.path:
        sys.path.insert(0, str(THIRD_PARTY))
    from bs_roformer.bs_roformer import BSRoformer
    modell = BSRoformer(**MODELL)
    sd = torch.load(pfad, map_location="cpu", weights_only=True)
    modell.load_state_dict(sd.get("state_dict", sd) if isinstance(sd, dict) else sd)
    modell.eval()
    return modell


def pruefe_gpu(torch, frei_mb=None):
    """D2: CUDA present and frei_mb free, else GpuFehler. Caps torch at GPU_DECKEL_MB."""
    frei_mb = GPU_FREI_MB if frei_mb is None else frei_mb
    if not torch.cuda.is_available():
        raise GpuFehler("keine_gpu", "no CUDA device: stems run on the GPU only")
    frei, gesamt = torch.cuda.mem_get_info()
    if frei < frei_mb * 2**20:
        raise GpuFehler("gpu_belegt", f"{frei // 2**20} MB free on the GPU, {frei_mb} needed")
    torch.cuda.set_per_process_memory_fraction(min(1.0, GPU_DECKEL_MB * 2**20 / gesamt))


def fenster(torch, laenge, blende):
    w = torch.ones(laenge)
    w[:blende] = torch.linspace(0, 1, blende)
    w[-blende:] = torch.linspace(1, 0, blende)
    return w


def ueberlapp_addieren(modell, mix, melde, torch, dev, chunk=CHUNK, ueberlapp=UEBERLAPP):
    """demix_track of bs-roformer-infer 0.1.5 (utils.py:61-150) with one change (D3): result and counter live on the CPU and only one
    chunk at a time goes to the GPU. Measured 2026-11-06: VRAM flat at 3.3-3.6 GB instead of 4.5-9.0 GB, output bit-equal."""
    nn = torch.nn
    schritt = chunk // ueberlapp
    blende = chunk // 10
    rand = chunk - schritt
    gepolstert = mix.shape[1] > 2 * rand and rand > 0
    if gepolstert:
        mix = nn.functional.pad(mix, (rand, rand), mode="reflect")
    w0 = fenster(torch, chunk, blende)
    ergebnis = torch.zeros((len(MODELL_STEMS),) + tuple(mix.shape), dtype=torch.float32)
    zaehler = torch.zeros_like(ergebnis)
    gesamt = mix.shape[1]
    i = 0
    with torch.autocast("cuda"), torch.no_grad():
        while i < gesamt:
            teil = mix[:, i:i + chunk]
            laenge = teil.shape[-1]
            if laenge < chunk:
                if laenge > chunk // 2 + 1:
                    teil = nn.functional.pad(teil, (0, chunk - laenge), mode="reflect")
                else:
                    teil = nn.functional.pad(teil, (0, chunk - laenge, 0, 0), mode="constant", value=0)
            y = modell(teil.to(dev).unsqueeze(0))[0].float().cpu()
            w = w0.clone()
            if i == 0:
                w[:blende] = 1
            elif i + chunk >= gesamt:
                w[-blende:] = 1
            ergebnis[..., i:i + laenge] += y[..., :laenge] * w[:laenge]
            zaehler[..., i:i + laenge] += w[:laenge]
            i += schritt
            melde("trennen", 100.0 * min(i, gesamt) / gesamt)
    q = torch.nan_to_num(ergebnis / zaehler, nan=0.0)
    return q[..., rand:-rand] if gepolstert else q


def _roformer_trenner(gewichte, threads):
    import torch
    torch.set_num_threads(threads)
    pruefe_gpu(torch)
    modell = lade_modell(gewichte).to("cuda")

    def trenne(x441, melde):
        try:
            y = ueberlapp_addieren(modell, x441, melde, torch, "cuda")
        except torch.cuda.OutOfMemoryError as ex:
            raise GpuFehler("gpu_belegt", "the GPU ran out of memory during the separation") from ex
        trenne.vram_mb = round(torch.cuda.max_memory_reserved() / 2**20)
        return torch.stack([y[MODELL_STEMS.index(s)] for s in STEMS])
    trenne.geraet = "cuda"
    trenne.modell = "bs-roformer-sw"
    trenne.vram_mb = None
    return trenne


class _TqdmMelder:
    """Stand-in for the module tqdm in demucs.apply (apply.py: tqdm.tqdm(futures, ...)). The futures compute lazily on result()
    (DummyPoolExecutor): after the yield the piece is done, then it is reported."""
    def __init__(self, melde):
        self.melde = melde

    def tqdm(self, folge, **_):
        folge = list(folge)
        for i, x in enumerate(folge):
            yield x
            self.melde("trennen", 100.0 * (i + 1) / len(folge))


def lade_modell_cpu(pfad, soll=SHA256_GEWICHTE_CPU):
    """htdemucs offline: own sha256 check, torch.load, demucs.states.load_model(package), BagOfModels([m]) like get_model('htdemucs')."""
    import torch
    from demucs.apply import BagOfModels
    from demucs.states import load_model
    from werkstatt.weights import sha256
    if sha256(pfad) != soll:
        raise RuntimeError("gewichte_sha")
    paket = torch.load(pfad, map_location="cpu", weights_only=False)   # the demucs package holds the model class and its kwargs
    modell = BagOfModels([load_model(paket)])
    modell.eval()
    return modell


def _demucs_trenner(gewichte, threads):
    """The CPU path: htdemucs (four stems), split into pieces with 25 % overlap, no shifts; progress per piece."""
    import torch
    import demucs.apply as da
    torch.set_num_threads(threads)
    modell = lade_modell_cpu(gewichte)

    def trenne(x441, melde):
        da.tqdm = _TqdmMelder(melde)
        with torch.no_grad():
            y = da.apply_model(modell, x441[None], shifts=0, split=True, overlap=0.25, progress=True, device="cpu", num_workers=0)[0]
        namen = list(modell.sources)
        return torch.stack([y[namen.index(s)] for s in STEMS_DEMUCS]).cpu()
    trenne.geraet = "cpu"
    trenne.modell = "htdemucs"
    trenne.stems = STEMS_DEMUCS
    return trenne


def _ergebnis(erg):
    sys.stdout.write(json.dumps(erg, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def lage():
    """What the server needs to know once: is there a CUDA device and how much memory is free on it."""
    import torch
    if not torch.cuda.is_available():
        return {"status": "ok", "cuda": False, "frei_mb": None}
    frei, _ = torch.cuda.mem_get_info()
    return {"status": "ok", "cuda": True, "frei_mb": int(frei // 2**20)}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--lage", action="store_true")
    ap.add_argument("--quelle")
    ap.add_argument("--f0", type=int)
    ap.add_argument("--f1", type=int)
    ap.add_argument("--aus")
    ap.add_argument("--geraet", choices=GERAETE, default="auto")
    ap.add_argument("--gewichte", default=str(GEWICHTE))
    ap.add_argument("--gewichte-cpu", dest="gewichte_cpu", default=str(gewichte_cpu_vorgabe()))
    ap.add_argument("--threads", type=int, default=None, help="default STEMS_THREADS (2); 0 = CPU path only: the cores of the mask, up to 8")
    ap.add_argument("--trenner", choices=("modell", "roformer", "demucs", "identitaet", "identitaet_cpu", "identitaet_vier", "gpu_belegt",
                                          "langsam", "taub"), default="modell")
    a = ap.parse_args(argv)
    if a.lage:
        sys.stdout.flush()
        echt = os.dup(1)
        os.dup2(2, 1)
        try:
            erg = lage()
        finally:
            sys.stdout.flush()
            os.dup2(echt, 1)
            os.close(echt)
        _ergebnis(erg)
        return 0
    if None in (a.quelle, a.f0, a.f1, a.aus):
        ap.error("--quelle, --f0, --f1 and --aus are required")
    if a.f1 <= a.f0:
        _ergebnis({"status": "fehler", "grund": "argument", "text": "f1 must be greater than f0"})
        return 2
    from werkstatt.progress import melder
    melde = melder(stufen=STUFEN_STEMS)
    sys.stdout.flush()
    echt = os.dup(1)                                          # stdout belongs to the result line alone (pattern single.py:66-74)
    os.dup2(2, 1)
    try:
        erg = _lauf(a, melde)
    except (GpuFehler, SpeicherFehler) as ex:
        erg = {"status": "fehler", "grund": ex.grund, "text": str(ex)}
    except Exception as ex:                                   # noqa: BLE001 - every error becomes the result line
        erg = {"status": "fehler", "grund": str(ex)[:200] or type(ex).__name__}
    finally:
        sys.stdout.flush()
        os.dup2(echt, 1)
        os.close(echt)
    _ergebnis(erg)
    return 0 if erg["status"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
