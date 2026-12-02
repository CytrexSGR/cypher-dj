"""Chord detector of the content model (slice 3, B1): a port of the bench winner `nnls_vorlagen7` of M22 part 2
(messungen/M22-inhalt/m22_akkorde.py; the bench file stays as it is and a test pins both to the same segments).

Chain: Essentia log-frequency spectrum -> NNLS against a Mauch-style note dictionary (scipy; Essentia's own `useNNLS=True` returns zeros in the
shipped build) -> treble and bass chroma -> mean per beat interval -> cosine against 60 templates (maj, min, 7, maj7, min7) + N -> Viterbi
(`P_BLEIB` 0.2, no key prior) -> merged segments. Tuning: the stored `stimmung` cents when given, else Essentia's own estimate (bench: the
source of the tuning does not matter).

Bench numbers (rendered test set, truth beats): majmin WCSR 0.956, sevenths 0.910; workshop-chain beats 0.937 / 0.894; GuitarSet comping
0.766 / 0.695. `konf` is the cosine margin of the chosen template over the best other one (-1..1); from `konf >= 0.0` precision on GuitarSet
comping is 0.87 (69 % of the time kept), on the rendered set about 0.98 (90 % kept).

Needs numpy, scipy and Essentia (the key environment), hence the child in adapter_akkorde.py. Public: `erkenne`.
"""
from __future__ import annotations

import numpy as np

SR = 44100
NOTEN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
GAMMA = 8.0                  # emission sharpness: log-likelihood = GAMMA * cosine
N_SCHWELLE = 0.05            # beat energy below this share of the clip's 90th percentile -> N
P_BLEIB = 0.2                # Viterbi self-transition probability
WOERTERBUCH_S = 0.7          # harmonic decay of the note dictionary (NNLSChroma's spectralShape default)
QUAL7 = {"maj": (0, 4, 7), "min": (0, 3, 7), "7": (0, 4, 7, 10), "maj7": (0, 4, 7, 11), "min7": (0, 3, 7, 10)}


def _es():
    import essentia
    essentia.log.infoActive = False
    essentia.log.warningActive = False
    import essentia.standard as es
    return es


def _logspektrum(x44: np.ndarray):
    """Essentia LogSpectrum frames (hann 16384, hop 2048, frames centred on t = i * 2048 / sr)."""
    es = _es()
    w = es.Windowing(type="hann", normalized=False, size=16384)
    sp = es.Spectrum(size=16384)
    ls = es.LogSpectrum(frameSize=8193, sampleRate=SR)
    L, mt, lt = [], [], []
    for f in es.FrameGenerator(x44, frameSize=16384, hopSize=2048, startFromZero=False):
        s, m, l = ls(sp(w(f)))
        L.append(s)
        mt.append(m)
        lt.append(l)
    return np.array(L, dtype=np.float32), np.array(mt, dtype=np.float32), np.array(lt, dtype=np.float32)


def _verschiebe(L: np.ndarray, cent: float) -> np.ndarray:
    """Shift the log-frequency axis by cent * 3/100 bins (bring a signal that sits `cent` sharp back to 440)."""
    s = cent * 3.0 / 100.0
    k = np.arange(L.shape[1], dtype=float)
    return np.array([np.interp(k + s, k, r, left=0.0, right=0.0) for r in L], dtype=np.float32)


_WOERTERBUCH = None


def _woerterbuch(s: float = WOERTERBUCH_S, sigma: float = 1.0, nharm: int = 12) -> np.ndarray:
    """256 x 84 note dictionary over the tuned log-frequency spectrum: note k (A0 = 0) has its fundamental on bin 3k+3,
    partial h at 36*log2(h) bins above with amplitude s**(h-1), Gaussian of width sigma bins."""
    global _WOERTERBUCH
    if _WOERTERBUCH is None:
        b = np.arange(256, dtype=float)
        D = np.zeros((256, 84))
        for k in range(84):
            for h in range(1, nharm + 1):
                pos = 3 * k + 3 + 36 * np.log2(h)
                if pos < 256 + 3:
                    D[:, k] += s ** (h - 1) * np.exp(-0.5 * ((b - pos) / sigma) ** 2)
        _WOERTERBUCH = D / np.linalg.norm(D, axis=0, keepdims=True)
    return _WOERTERBUCH


def nnls_chroma(L: np.ndarray, mt: np.ndarray, lt: np.ndarray, cent: float | None) -> dict:
    """{"treble": (n,12), "bass": (n,12), "t": (n,)}; chroma index 0 = C. cent None = NNLSChroma's own tuning."""
    from scipy.optimize import nnls
    es = _es()
    if cent is None:
        T = es.NNLSChroma(useNNLS=False)(L, mt[-1].astype(np.float32), lt.astype(np.float32))[0]
    else:
        T = es.NNLSChroma(useNNLS=False)(_verschiebe(L, cent), np.array([1, 0, 0], dtype=np.float32),
                                         np.zeros(len(L), dtype=np.float32))[0]
    T = np.asarray(T, dtype=float)
    T[:, :3] = 0.0                      # below A0: rumble, not a note
    D = _woerterbuch()
    S = np.zeros((len(T), 84))
    for i, b in enumerate(T):
        if b.max() > 0:
            S[i], _ = nnls(D, b, maxiter=400)
    k = np.arange(84)
    w_bass = np.clip(1.0 - k / 36.0, 0.0, None)
    w_treble = np.clip(1.0 - np.abs(k - 42) / 30.0, 0.0, None)
    pc = (k + 9) % 12                   # k % 12 == 0 is A
    bass, treble = np.zeros((len(T), 12)), np.zeros((len(T), 12))
    for j in range(84):
        bass[:, pc[j]] += w_bass[j] * S[:, j]
        treble[:, pc[j]] += w_treble[j] * S[:, j]
    return {"treble": treble, "bass": bass, "t": np.arange(len(T)) * 2048.0 / SR}


def _schlagintervalle(beats_s, dauer: float) -> np.ndarray:
    """Beat times as interval edges: clipped to [0, dauer), one extra edge after the last beat (median period)."""
    b = np.sort(np.asarray([z for z in beats_s if 0.0 <= z < dauer], dtype=float))
    if len(b) < 2:
        raise ValueError("fewer than two usable beats")
    b = np.append(b, min(b[-1] + float(np.median(np.diff(b))), dauer))
    return b[b > b[0] - 1e-9] if b[-1] > b[-2] else b[:-1]


def _pro_intervall(ch: np.ndarray, t: np.ndarray, kanten: np.ndarray) -> np.ndarray:
    out = np.zeros((len(kanten) - 1, ch.shape[1]))
    for i in range(len(kanten) - 1):
        m = (t >= kanten[i]) & (t < kanten[i + 1])
        out[i] = ch[m].mean(0) if m.any() else ch[int(np.argmin(np.abs(t - 0.5 * (kanten[i] + kanten[i + 1]))))]
    return out


def vorlagen(qual: dict) -> tuple[list[str], np.ndarray, list[tuple[int, str]]]:
    namen, M, info = [], [], []
    for q, iv in qual.items():
        for r in range(12):
            v = np.zeros(12)
            v[[(r + i) % 12 for i in iv]] = 1.0
            M.append(v / np.linalg.norm(v))
            namen.append(f"{NOTEN[r]}:{q}")
            info.append((r, q))
    return namen, np.array(M), info


def viterbi(log_emis: np.ndarray, p_bleib: float) -> np.ndarray:
    n, S = log_emis.shape
    lstay, lmove = np.log(p_bleib), np.log((1.0 - p_bleib) / (S - 1))
    delta = log_emis[0] - np.log(S)
    zurueck = np.zeros((n, S), dtype=int)
    for i in range(1, n):
        beste = int(np.argmax(delta))
        wechsel = delta[beste] + lmove
        bleib = delta + lstay
        nimm = bleib >= wechsel
        zurueck[i] = np.where(nimm, np.arange(S), beste)
        delta = np.where(nimm, bleib, wechsel) + log_emis[i]
    pfad = np.zeros(n, dtype=int)
    pfad[-1] = int(np.argmax(delta))
    for i in range(n - 1, 0, -1):
        pfad[i - 1] = zurueck[i, pfad[i]]
    return pfad


def _verschmelze(segs: list[dict]) -> list[dict]:
    """Merge adjacent segments with the same label (`konf`: duration-weighted mean; `bass` of the first one stays)."""
    out: list[dict] = []
    for z in sorted(segs, key=lambda z: z["s"]):
        if out and out[-1]["label"] == z["label"] and abs(out[-1]["e"] - z["s"]) < 1e-9:
            a, b = out[-1], z
            la, lb = a["e"] - a["s"], b["e"] - b["s"]
            a["konf"] = (a["konf"] * la + b["konf"] * lb) / (la + lb)
            a["e"] = b["e"]
        else:
            out.append(dict(z))
    return out


def _segmente(kanten: np.ndarray, dauer: float, labels, konf, bass) -> list[dict]:
    segs = [{"s": float(kanten[i]), "e": float(kanten[i + 1]), "label": labels[i], "konf": float(konf[i]), "bass": bass[i]}
            for i in range(len(labels))]
    segs[0]["s"] = 0.0
    segs[-1]["e"] = float(dauer)
    return _verschmelze(segs)


def erkenne(x44: np.ndarray, beats_s, cent: float | None) -> list[dict]:
    """Chord segments `[{"s", "e", "label" (Harte), "bass" (pitch name or None), "konf"}]` covering 0..duration of `x44` (mono float32,
    44.1 kHz). `beats_s`: beat times in seconds (at least two inside the clip, else ValueError). `cent`: tuning in cents from 440 Hz
    (sharp positive) or None for Essentia's own estimate. `N` segments have bass None and konf 0.0."""
    x44 = np.ascontiguousarray(x44, dtype=np.float32)
    dauer = len(x44) / SR
    L, mt, lt = _logspektrum(x44)
    c = nnls_chroma(L, mt, lt, cent)
    kanten = _schlagintervalle(beats_s, dauer)
    tr = _pro_intervall(c["treble"], c["t"], kanten)
    ba = _pro_intervall(c["bass"], c["t"], kanten)
    namen, M, info = vorlagen(QUAL7)
    energie = tr.sum(1)
    leise = energie < N_SCHWELLE * max(np.percentile(energie, 90), 1e-12)
    nrm = np.linalg.norm(tr, axis=1, keepdims=True)
    cos = (tr / np.maximum(nrm, 1e-12)) @ M.T                   # (beats, templates)
    emis = np.hstack([GAMMA * cos, np.where(leise, GAMMA, 0.0)[:, None]])
    emis[leise, :len(namen)] = 0.0
    pfad = viterbi(emis, P_BLEIB)
    labels, konf, bass = [], [], []
    for i, s in enumerate(pfad):
        if s == len(namen):
            labels.append("N")
            konf.append(0.0)
            bass.append(None)
            continue
        labels.append(namen[s])
        andere = np.delete(cos[i], s)
        konf.append(float(cos[i, s] - andere.max()))
        r, q = info[s]
        ton = {(r + iv) % 12 for iv in QUAL7[q]}
        bp = int(np.argmax(ba[i]))
        bass.append(NOTEN[bp] if bp in ton else NOTEN[r])
    return _segmente(kanten, dauer, labels, konf, bass)
