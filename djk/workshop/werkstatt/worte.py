"""Region-first word transcript of a (vocal) stem (plan P3-vox, task 1, section 1 and 2).

Why regions: whisper with its own VAD over a whole sung Suno stem finds almost nothing (8, 0, 14, 0, 3 words on 3 to 6 minute stems).
So the stem is cut into voiced regions first (RMS per 50 ms above `schwelle_db`, gaps shorter than `luecke_s` merged), a region longer
than 28 s is split at its deepest 50 ms minimum (the whisper window is 30 s), and every region goes to whisper alone without VAD and
without text conditioning. Word times get the region offset added, so they are seconds of the source file.

Local only: the model is loaded with local_files_only=True. A missing model is `modell_fehlt` and nothing is ever downloaded.
GPU only (like stems): no CUDA -> keine_gpu, less than GPU_FREI_MB free -> gpu_belegt. There is no CPU path.
A word is `zweifel` (doubtful, kept, not dropped) when p < ZWEIFEL_P and its level in the stem is below ZWEIFEL_DB.

stdout: exactly one JSON line {status: 'ok', woerter, zweifel, regionen, sprache, sekunden} or {status: 'fehler', grund, text}.
stderr: @@fortschritt lines (stages laden, regionen, erkennen, schreiben).
Call: python -m werkstatt.worte --quelle WAV --aus JSON [--sprache auto|xx] [--modell large-v3] [--schwelle-db -35] [--luecke-s 0.25]
      [--erkenner whisper|attrappe:<json>]
The attrappe file (tests, no GPU, no model): {"sprache": "en", "sprache_p": 0.97, "regionen": [[{"w": "hi", "s": 0.1, "e": 0.3, "p": 0.9}, ...], ...]}
holds per region (in region order) the words with times relative to the start of the audio handed to whisper (region start minus rand_s)."""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from werkstatt import progress as fortschritt

STUFEN = ("laden", "regionen", "erkennen", "schreiben")
HOP_S = 0.05
RAND_S = 0.15                 # audio before and after a region that whisper gets (the voice starts before the RMS run does)
MAX_REGION_S = 28.0           # whisper window is 30 s
ZWEIFEL_P = 0.70
ZWEIFEL_DB = -23.0
GPU_FREI_MB = int(os.environ.get("CYPHERDJ_WORTE_GPU_FREI_MB", "5000"))
SR_WHISPER = 16000
MODELL_GROESSE = "2.9 GB"


class WorteFehler(Exception):
    def __init__(self, grund, text):
        super().__init__(text)
        self.grund = grund
        self.text = text


def db_rms(x):
    return float(20 * np.log10(np.sqrt(np.mean(np.square(x, dtype=np.float64))) + 1e-9)) if len(x) else -180.0


def hop_pegel(m, sr):
    """RMS per 50 ms hop in dBFS (a trailing partial hop is dropped, as in the reference regionen.py)."""
    h = int(sr * HOP_S)
    n = len(m) // h
    if n == 0:
        return np.zeros(0), h
    blk = m[:n * h].astype(np.float64).reshape(n, h)
    return 20 * np.log10(np.sqrt((blk ** 2).mean(1)) + 1e-9), h


def teile_lange(db, a, b, max_hops):
    """Split the hop range [a, b) at its deepest hop until every piece has at most max_hops (cut hop starts the next piece)."""
    if b - a <= max_hops:
        return [(a, b)]
    rand = min(int(2.0 / HOP_S), (b - a) // 4)
    i = a + rand + int(np.argmin(db[a + rand:b - rand]))
    return teile_lange(db, a, i, max_hops) + teile_lange(db, i, b, max_hops)


def finde_regionen(m, sr, schwelle_db=-35.0, luecke_s=0.25, max_s=MAX_REGION_S):
    """-> [(start_s, ende_s, spitze_db)]: runs above schwelle_db, gaps shorter than luecke_s merged, long runs split at their deepest hop."""
    db, _ = hop_pegel(m, sr)
    n = len(db)
    an = db > schwelle_db
    schau = max(1, int(round(luecke_s / HOP_S)))
    laeufe = []
    i = 0
    while i < n:
        if an[i]:
            j = i
            while j < n and (an[j] or an[j:j + schau].any()):
                j += 1
            laeufe.append((i, j))
            i = j
        else:
            i += 1
    out = []
    for a, b in laeufe:
        for c, d in teile_lange(db, a, b, int(max_s / HOP_S)):
            out.append((round(c * HOP_S, 3), round(d * HOP_S, 3), float(db[c:d].max())))
    return out


def lade_audio(pfad):
    import soundfile as sf
    x, sr = sf.read(str(pfad), dtype="float32", always_2d=True)
    return x.mean(1), sr


def sha256_datei(pfad):
    h = hashlib.sha256()
    with open(pfad, "rb") as f:
        for blk in iter(lambda: f.read(1 << 20), b""):
            h.update(blk)
    return h.hexdigest()


def auf_16k(x, sr):
    if sr == SR_WHISPER:
        return x.astype(np.float32)
    import soxr
    return soxr.resample(x.astype(np.float32), sr, SR_WHISPER).astype(np.float32)


# --- recognizers: erkenne(audio16k, sprache) -> (words [(wort, s, e, p)], sprache, sprache_p); sprache(audio16k) -> (sprache, p) ---
class Attrappe:
    """Recognizer from a JSON file (tests): the words of region k, relative to the audio handed in."""
    def __init__(self, pfad):
        d = json.loads(Path(pfad).read_text())
        self.d = d
        self.k = 0

    def sprache(self, audio):
        return self.d.get("sprache", "en"), float(self.d.get("sprache_p", 1.0))

    def erkenne(self, audio, sprache):
        r = self.d["regionen"][self.k] if self.k < len(self.d["regionen"]) else []
        self.k += 1
        return [(w["w"], float(w["s"]), float(w["e"]), float(w["p"])) for w in r], self.d.get("sprache", "en"), float(self.d.get("sprache_p", 1.0))


class Whisper:
    def __init__(self, modell):
        self.m = modell

    def sprache(self, audio):
        s, p, _ = self.m.detect_language(audio)
        return s, float(p)

    def erkenne(self, audio, sprache):
        segs, info = self.m.transcribe(audio, language=sprache, word_timestamps=True, vad_filter=False, condition_on_previous_text=False)
        woerter = []
        for s in segs:
            for w in (s.words or []):
                t = w.word.strip()
                if t:
                    woerter.append((t, float(w.start), float(w.end), float(w.probability)))
        return woerter, info.language, float(info.language_probability)


def gpu_frei_mb():
    """Free GPU memory in MB by nvidia-smi, None when there is no usable GPU."""
    try:
        r = subprocess.run(["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=20)
        if r.returncode != 0:
            return None
        return min(int(z) for z in r.stdout.split())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def ladefehler(groesse, e):
    """The WorteFehler for an exception of the model load: only a missing model asks for a download; GPU memory, missing libraries and the rest say what happened."""
    text = f"{type(e).__name__}: {e}"
    low = text.lower()
    if "out of memory" in low:
        return WorteFehler("gpu_belegt", f"the GPU ran out of memory while loading the whisper model {groesse}; try again when it is free ({text})")
    if isinstance(e, ImportError) or "library" in low or ".so" in low or "cublas" in low or "cudnn" in low:
        return WorteFehler("paket_fehlt", f"a library of the whisper runtime is missing or cannot be loaded ({text})")
    if "localentrynotfound" in type(e).__name__.lower() or "cached snapshot" in low or "local cache" in low or "local_files_only" in low:
        return WorteFehler("modell_fehlt", f"the whisper model {groesse} is not in the local cache ({MODELL_GROESSE} for large-v3); "
                                           f"a download needs the human's OK: {text}")
    return WorteFehler("laden_fehler", f"the whisper model {groesse} could not be loaded ({text})")


def lade_whisper(groesse):
    """Offline load of faster-whisper on the GPU, fp16. Raises WorteFehler (paket_fehlt, modell_fehlt)."""
    try:
        from faster_whisper import WhisperModel
    except ImportError as e:
        raise WorteFehler("paket_fehlt", f"faster-whisper is not installed in this environment ({e})")
    try:
        return WhisperModel(groesse, device="cuda", compute_type="float16", local_files_only=True)
    except Exception as e:
        raise ladefehler(groesse, e)


def pruefe_gpu(frei_fn=None, frei_mb=None):
    frei_mb = GPU_FREI_MB if frei_mb is None else frei_mb
    frei = (frei_fn or gpu_frei_mb)()
    if frei is None:
        raise WorteFehler("keine_gpu", "no CUDA device: the transcript runs on the GPU only")
    if frei < frei_mb:
        raise WorteFehler("gpu_belegt", f"{frei} MB free on the GPU, {frei_mb} needed")


def zweifel(p, db):
    return bool(p < ZWEIFEL_P and db < ZWEIFEL_DB)


def transkribiere(m, sr, erkenner, sprache, schwelle_db, luecke_s, melde=None):
    """-> (woerter, regionen, sprache, sprache_p). Word and region times are seconds of the source."""
    melde = melde or (lambda *a, **k: None)
    melde("regionen")
    regionen = finde_regionen(m, sr, schwelle_db, luecke_s)
    dauer = len(m) / sr

    def stueck(a, b):
        a0 = max(0.0, a - RAND_S)
        return a0, auf_16k(m[int(a0 * sr):int(min(dauer, b + RAND_S) * sr)], sr)

    sprache_p = None
    if sprache == "auto" and regionen:
        lauteste = max(regionen, key=lambda r: r[2])
        _, audio = stueck(lauteste[0], lauteste[1])
        sprache, sprache_p = erkenner.sprache(audio)
    woerter, reg_out = [], []
    for nr, (a, b, spitze) in enumerate(regionen):
        melde("erkennen", prozent=100.0 * nr / len(regionen), teil=f"{nr + 1}/{len(regionen)}")
        a0, audio = stueck(a, b)
        sp = None if sprache == "auto" else sprache
        ws, lang, lang_p = erkenner.erkenne(audio, sp)
        if sprache_p is None:
            sprache, sprache_p = lang, lang_p
        von = len(woerter)
        for t, s, e, p in ws:
            s0 = round(min(max(a0 + s, 0.0), dauer), 3)
            e0 = round(min(max(a0 + e, s0), dauer), 3)
            db = db_rms(m[int(s0 * sr):int(e0 * sr)])
            woerter.append({"wort": t, "start": s0, "ende": e0, "p": round(p, 3), "db": round(db, 1), "zweifel": zweifel(p, db), "region": nr})
        reg_out.append({"nr": nr, "start": a, "ende": b, "spitze_db": round(spitze, 1), "text": " ".join(w["wort"] for w in woerter[von:]),
                        "von": von, "bis": len(woerter)})
    return woerter, reg_out, sprache, sprache_p


def schreibe_atomar(pfad, doc):
    pfad = Path(pfad)
    pfad.parent.mkdir(parents=True, exist_ok=True)
    tmp = pfad.with_name(f".{pfad.name}.tmp{os.getpid()}")
    try:
        tmp.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
        os.replace(tmp, pfad)
    finally:
        if tmp.exists():
            tmp.unlink()


def lauf(a, modell_lader=None, gpu_frei=None):
    melde = fortschritt.melder(sys.stderr, STUFEN)
    t0 = time.time()
    melde("laden")
    quelle = Path(a.quelle)
    if not quelle.is_file():
        raise WorteFehler("quelle_fehlt", f"no such file: {quelle}")
    if a.erkenner.startswith("attrappe:"):
        erkenner, rechner = Attrappe(a.erkenner[len("attrappe:"):]), "attrappe"
    elif a.erkenner == "whisper":
        pruefe_gpu(gpu_frei)
        erkenner, rechner = Whisper((modell_lader or lade_whisper)(a.modell)), "cuda/float16"
    else:
        raise WorteFehler("argument_ungueltig", f"unknown --erkenner {a.erkenner}")
    try:
        m, sr = lade_audio(quelle)
    except Exception as e:
        raise WorteFehler("quelle_unlesbar", f"{type(e).__name__}: {e}")
    sha = sha256_datei(quelle)
    t1 = time.time()
    woerter, regionen, sprache, sprache_p = transkribiere(m, sr, erkenner, a.sprache, a.schwelle_db, a.luecke_s, melde)
    sek = round(time.time() - t1, 1)
    melde("schreiben")
    doc = {"schema": 1, "art": "worte",
           "quelle": {"pfad": str(quelle.resolve()), "sha256": sha, "dauer_s": round(len(m) / sr, 3), "sr": sr},
           "modell": a.modell, "rechner": rechner, "sprache": sprache, "sprache_p": None if sprache_p is None else round(sprache_p, 3),
           "regel": {"schwelle_db": a.schwelle_db, "luecke_s": a.luecke_s, "rand_s": RAND_S, "zweifel": "p<0.70 und db<-23"},
           "erstellt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "sekunden": sek,
           "woerter": woerter, "regionen": regionen}
    schreibe_atomar(a.aus, doc)
    return {"status": "ok", "woerter": len(woerter), "zweifel": sum(1 for w in woerter if w["zweifel"]), "regionen": len(regionen),
            "sprache": sprache, "sekunden": sek}


def main(argv=None, modell_lader=None, gpu_frei=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--quelle", required=True)
    ap.add_argument("--aus", required=True)
    ap.add_argument("--sprache", default="auto")
    ap.add_argument("--modell", default="large-v3")
    ap.add_argument("--schwelle-db", type=float, default=-35.0)
    ap.add_argument("--luecke-s", type=float, default=0.25)
    ap.add_argument("--erkenner", default="whisper")
    a = ap.parse_args(argv)
    try:
        r = lauf(a, modell_lader, gpu_frei)
        code = 0
    except WorteFehler as e:
        r, code = {"status": "fehler", "grund": e.grund, "text": e.text}, 1
    except Exception as e:   # CUDA out of memory or any other failure: one line, never a traceback on stdout
        grund = "gpu_belegt" if "out of memory" in str(e).lower() else "worte_fehler"
        r, code = {"status": "fehler", "grund": grund, "text": f"{type(e).__name__}: {e}"}, 1
    sys.stdout.write(json.dumps(r, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return code


if __name__ == "__main__":
    sys.exit(main())
