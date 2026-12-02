"""Takt-Eins der Quelle (INTERFACES §1.1 `erste_eins_quell_beat`, §12.3 Tor `eins`).

Verfahren 1 (beat_this): jede erkannte Downbeat-Zeit im Bereich der Karte wird auf den naechsten
ganzen quell_beat gelegt; die Lage mod 4, die am haeufigsten vorkommt, ist die Mehrheit.
Verfahren 2 (Tief-Band): Energie 30 bis 250 Hz je Lage. Nur noch Messwert, entscheidet nichts (Vorsprung bei
4-auf-den-Boden Rauschen, Median 0,0185 ueber 46 Tracks, ~/messungen/2026-10-11-grid-phase/BERICHT.md M4).

Entscheidung (`entscheide_eins`, seit 2026-12-02 Stimmen statt Vorrangregel, ~/messungen/2026-12-02-downbeat/BERICHT.md):
beat_this legt die Downbeat-Lage je 30-s-Chunk neu fest, bei halbtaktsymmetrischen Loops ist die Mehrheit Zufall
(Bericht 2026-10-11 M3). Drei Signale aus dem Arrangement sind davon unabhaengig und stimmen je einmal ab:
  anfang   der Track wird auf der Eins hoerbar (DJ-Tracks beginnen auf Takt 1)
  einsatz  die Kick setzt nach einer Pause von mindestens 4 Beats auf der Eins wieder ein (Mehrheit der Einsaetze)
  kick     der erste Kick ab Dateianfang
beat_this stimmt mit 1 ab, wenn sein Anteil >= 0,85 ist, sonst mit 1/2. Es gewinnt die Lage mit den meisten Stimmen;
unsicher ist das Ergebnis, wenn ihr Vorsprung vor der zweiten Lage unter SICHER_ABSTAND liegt."""
import numpy as np
from scipy import signal
from scipy.fft import next_fast_len

MEHRHEIT_SCHWELLE = 0.85     # Anteil der Mehrheits-Lage an allen Downbeats im Kartenbereich
KICK_KARTE_MAX_S = 1.0       # Kick-Kriterium nur, wenn die Karte hoechstens 1 s nach dem Dateianfang beginnt
KICK_MAX_BEAT = 16           # und der erste Kick in den ersten 16 Beats einsetzt
ANFANG_SCHWELLE_DB = -30.0   # hoerbar: 10-ms-Energie ueber -30 dB gegen das 95. Perzentil
ANFANG_RASTER_TOL = 0.25     # liegt der erste Klang weiter als 1/4 Beat neben dem Raster, hat `anfang` keine Meinung
EINSATZ_PAUSE = 4            # Beats ohne Kick vor einem Wiedereinsatz
EINSATZ_AN = 0.4             # Kick „an“: Staerke >= 0,4 des 90. Perzentils
SICHER_ABSTAND = 1.5         # Stimmenvorsprung, ab dem die Eins sicher ist
KARTE_ANFANG_BEATS = 64      # Tempo fuer die Zeit vor der Karte: Ausgleichsgerade ueber ihre ersten 64 Eintraege


def eins_beat_this(downbeats, karte):
    """Rueckgabe (eins 0..3 oder None, zaehlung je Lage [4])."""
    d = np.asarray(downbeats, dtype=float)
    d = d[(d >= karte.sekunden[0]) & (d <= karte.sekunden[-1])]
    if len(d) == 0:
        return None, [0, 0, 0, 0]
    lage = np.rint(karte.beat_bei(d)).astype(int) % 4
    zaehl = np.bincount(lage, minlength=4)
    return int(np.argmax(zaehl)), [int(v) for v in zaehl]


def eins_tiefband(x, sr, karte, lo=30.0, hi=250.0):
    """Rueckgabe (eins 0..3, vorsprung, energie je Lage [4]); vorsprung = (erste - zweite) / erste."""
    sos = signal.butter(4, [lo, hi], "bandpass", fs=sr, output="sos")
    y = signal.sosfiltfilt(sos, np.asarray(x, dtype=float))
    kum = np.concatenate([[0.0], np.cumsum(y * y)])
    q = np.arange(0, int(np.floor(karte.beats[-1] - 0.25)) + 1)
    a = np.clip(np.rint(karte.sekunde_bei(q) * sr).astype(int), 0, len(y))
    b = np.clip(np.rint(karte.sekunde_bei(q + 0.25) * sr).astype(int), 0, len(y))
    e = (kum[b] - kum[a]) / np.maximum(1, b - a)
    energie = np.array([e[q % 4 == k].mean() if np.any(q % 4 == k) else 0.0 for k in range(4)])
    folge = np.sort(energie)
    vorsprung = float((folge[-1] - folge[-2]) / folge[-1]) if folge[-1] > 0 else 0.0
    return int(np.argmax(energie)), round(vorsprung, 3), [float(v) for v in energie]


def eins_anteil(zaehlung):
    """Anteil der staerksten Lage an allen Stimmen (0.0 ohne Stimmen)."""
    z = [int(v) for v in zaehlung]
    return max(z) / sum(z) if sum(z) > 0 else 0.0


def _vor_karte(karte):
    """(steigung beats/s, achse) der Ausgleichsgeraden ueber die ersten KARTE_ANFANG_BEATS Eintraege. Die Karte selbst
    rechnet vor ihrem Anfang mit dem Tempo ihres ersten Abschnitts weiter (ein Schlag), das driftet ueber lange Intros."""
    n = min(len(karte.sekunden), KARTE_ANFANG_BEATS)
    return np.polyfit(karte.sekunden[:n], karte.beats[:n], 1)


def beat_ab_anfang(karte, t):
    """quell_beat zur Sekunde t; vor der Karte ueber `_vor_karte`, sonst wie karte.beat_bei."""
    t = np.asarray(t, dtype=float)
    m, c = _vor_karte(karte)
    return np.where(t < karte.sekunden[0], m * t + c, karte.beat_bei(t))


def sekunde_ab_anfang(karte, q):
    q = np.asarray(q, dtype=float)
    m, c = _vor_karte(karte)
    return np.where(q < karte.beats[0], (q - c) / m, karte.sekunde_bei(q))


def kick_reihe(x, sr, karte, ab_anfang=True):
    """(q, staerke): je ganzem quell_beat die Tief-Huellkurve (40 bis 120 Hz, Hilbert, 30 Hz geglaettet), Maximum im
    Fenster [-20 ms, +60 ms] um den Schlag. ab_anfang: vom ersten ganzen Beat nach Dateianfang, sonst ab Kartenbeat 0.
    Detektor aus ~/messungen/2026-10-11-grid-phase/skripte/erstkick.py."""
    x = np.asarray(x, dtype=float)
    y = signal.sosfiltfilt(signal.butter(4, [40, 120], "bandpass", fs=sr, output="sos"), x)
    env = signal.sosfiltfilt(signal.butter(2, 30, fs=sr, output="sos"), np.abs(signal.hilbert(y, N=next_fast_len(len(y)))[:len(y)]))
    q0 = min(0, int(np.ceil(float(beat_ab_anfang(karte, 0.0))))) if ab_anfang else 0
    q = np.arange(q0, int(np.floor(karte.beats[-1])))
    t = sekunde_ab_anfang(karte, q)
    a = np.clip(np.rint((t - 0.02) * sr).astype(int), 0, len(env))
    b = np.clip(np.rint((t + 0.06) * sr).astype(int), 0, len(env))
    return q, np.array([env[i:j].max() if j > i else 0.0 for i, j in zip(a, b)])


def _kickstaerke(x, sr, karte):
    return kick_reihe(x, sr, karte, ab_anfang=False)[1]


def erster_kick(x, sr, karte, tore=True, reihe=None):
    """Erster Kick im Kartenbereich. Rueckgabe {anwendbar, beat, lage, grund}; beat/lage None, wenn nicht anwendbar.
    Kick = Staerke >= 0,5 und die drei Folgebeats >= 0,4 des 90. Perzentils. Anwendbar nur, wenn die Karte hoechstens
    KICK_KARTE_MAX_S nach dem Dateianfang beginnt und der Kick in den ersten KICK_MAX_BEAT Beats einsetzt (sonst ist der
    Anfang ein Intro und die DJ-Konvention „erster Kick = Eins“ sagt nichts)."""
    nein = lambda g: {"anwendbar": False, "beat": None, "lage": None, "grund": g}
    if tore and float(karte.sekunden[0]) > KICK_KARTE_MAX_S:
        return nein(f"Karte beginnt erst bei {float(karte.sekunden[0]):.2f} s (Grenze {KICK_KARTE_MAX_S:g} s)")
    q, ks = reihe if reihe is not None and not tore else kick_reihe(x, sr, karte, ab_anfang=not tore)
    if len(ks) < 4 or not np.isfinite(ks).all() or np.percentile(ks, 90) <= 0:
        return nein("kein Tief-Signal im Kartenbereich")
    r = ks / np.percentile(ks, 90)
    i = next((i for i in range(len(r) - 3) if r[i] >= 0.5 and (r[i + 1:i + 4] >= 0.4).all()), None)
    if i is None:
        return nein("kein Kick gefunden")
    erster = int(q[i])
    if tore and erster >= KICK_MAX_BEAT:
        return nein(f"erster Kick erst bei Beat {erster} (Grenze {KICK_MAX_BEAT})")
    return {"anwendbar": True, "beat": erster, "lage": erster % 4, "grund": f"erster Kick bei Beat {erster}"}


def erstes_signal(x, sr, karte):
    """Wo der Track hoerbar wird. Rueckgabe {anwendbar, beat, lage, grund}: erste 10-ms-Energie ueber
    ANFANG_SCHWELLE_DB gegen das 95. Perzentil, auf den naechsten ganzen Beat gelegt; liegt sie weiter als
    ANFANG_RASTER_TOL daneben (Auftakt, Rauschen, Einblendung), hat das Verfahren keine Meinung."""
    nein = lambda g: {"anwendbar": False, "beat": None, "lage": None, "grund": g}
    x = np.asarray(x, dtype=float)
    hop = max(1, int(round(sr / 100)))
    n = len(x) // hop
    if n < 10:
        return nein("Signal zu kurz")
    e = (x[:n * hop].reshape(n, hop) ** 2).mean(axis=1)
    ref = np.percentile(e, 95)
    if ref <= 0:
        return nein("stumm")
    laut = np.nonzero(10 * np.log10(e / ref + 1e-12) > ANFANG_SCHWELLE_DB)[0]
    if len(laut) == 0:
        return nein("nichts hoerbar")
    t = laut[0] * hop / sr
    qf = float(beat_ab_anfang(karte, t))
    q = int(np.rint(qf))
    if abs(qf - q) > ANFANG_RASTER_TOL:
        return nein(f"erster Klang bei {t:.2f} s liegt {abs(qf - q):.2f} Beat neben dem Raster")
    return {"anwendbar": True, "beat": q, "lage": q % 4, "grund": f"hoerbar ab {t:.2f} s = Beat {q}"}


def kick_wiedereinsaetze(x, sr, karte, reihe=None):
    """Wo die Kick nach mindestens EINSATZ_PAUSE Beats Pause wieder einsetzt und 4 Beats haelt. Rueckgabe
    {anwendbar, lage, anteil, stimmen [4], beats, grund}; lage = Mehrheit der Einsatz-Beats mod 4."""
    q, ks = reihe if reihe is not None else kick_reihe(x, sr, karte, ab_anfang=True)
    nein = lambda g: {"anwendbar": False, "lage": None, "anteil": 0.0, "stimmen": [0, 0, 0, 0], "beats": [], "grund": g}
    if len(ks) < 16 or not np.isfinite(ks).all() or np.percentile(ks, 90) <= 0:
        return nein("kein Tief-Signal")
    an = ks / np.percentile(ks, 90) >= EINSATZ_AN
    beats, pause = [], 0
    for i, a in enumerate(an):
        if a:
            if pause >= EINSATZ_PAUSE and i + 3 < len(an) and an[i:i + 4].all():
                beats.append(int(q[i]))
            pause = 0
        else:
            pause += 1
    if not beats:
        return nein("kein Wiedereinsatz nach einer Pause")
    stimmen = np.bincount(np.asarray(beats) % 4, minlength=4)
    lage = int(np.argmax(stimmen))
    anteil = round(float(stimmen[lage] / stimmen.sum()), 3)
    return {"anwendbar": True, "lage": lage, "anteil": anteil, "stimmen": [int(v) for v in stimmen], "beats": beats,
            "grund": f"{len(beats)} Wiedereinsaetze, {int(stimmen[lage])} auf Lage {lage}"}


def entscheide_eins(mehrheit, zaehlung, kick, anfang=None, einsatz=None):
    """Takt-Eins aus Stimmen. kick/anfang/einsatz: Ergebnisse von erster_kick/erstes_signal/kick_wiedereinsaetze
    (je eine Stimme, wenn anwendbar); beat_this-Mehrheit 1 Stimme ab Anteil MEHRHEIT_SCHWELLE, sonst 1/2.
    Rueckgabe {eins 0..3, anteil, kick_lage, anfang_lage, einsatz_lage, stimmen [4], abstand,
    quelle 'mehrheit'|'einsatz'|'anfang'|'kick'|'keine', unsicher, grund}. Gleichstand: einsatz vor anfang vor kick vor
    Mehrheit (Trefferquote im Pruefstand 2026-12-02)."""
    anteil = round(eins_anteil(zaehlung), 3)
    lage = lambda z: z["lage"] if z and z.get("anwendbar") else None
    zeugen = [("einsatz", lage(einsatz)), ("anfang", lage(anfang)), ("kick", lage(kick))]
    z = np.zeros(4)
    for _, l in zeugen:
        if l is not None:
            z[l] += 1.0
    if mehrheit is not None:
        z[int(mehrheit)] += 1.0 if anteil >= MEHRHEIT_SCHWELLE else 0.5
    e = {"anteil": anteil, "kick_lage": lage(kick), "anfang_lage": lage(anfang), "einsatz_lage": lage(einsatz),
         "stimmen": [float(v) for v in z]}
    if z.sum() == 0:
        return {**e, "eins": 0, "abstand": 0.0, "quelle": "keine", "unsicher": True, "grund": "keine Stimme"}
    oben = z.max()
    kandidaten = [k for k in range(4) if z[k] == oben]
    reihenfolge = [l for _, l in zeugen if l is not None] + ([int(mehrheit)] if mehrheit is not None else [])
    eins = next(l for l in reihenfolge if l in kandidaten)
    abstand = float(oben - np.sort(z)[-2])
    if mehrheit is not None and int(mehrheit) == eins and anteil >= MEHRHEIT_SCHWELLE:
        quelle = "mehrheit"
    else:
        quelle = next((n for n, l in zeugen if l == eins), "mehrheit")
    unsicher = abstand < SICHER_ABSTAND
    teile = [f"{n} {l}" for n, l in zeugen if l is not None] + ([f"beat_this {mehrheit} ({anteil:.2f})"] if mehrheit is not None else [])
    return {**e, "eins": int(eins), "abstand": abstand, "quelle": quelle, "unsicher": unsicher,
            "grund": f"Stimmen {'/'.join(f'{v:g}' for v in z)} aus " + ", ".join(teile) + (f"; Vorsprung {abstand:g} < {SICHER_ABSTAND:g}" if unsicher else "")}
