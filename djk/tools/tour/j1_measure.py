"""Tour J1: measuring the recording (envelope, onsets, grid offset, marker tone, band levels, beat FX share).

Moved out of `tour.j1`; the functions stay reachable as `j1.<name>`. Shared state and the patched names come from `tour.j1` as `J1`."""
import math
import subprocess

from tour import musik
from tour import j1 as J1


# ---------------------------------------------------------------- measuring the recording

def lade_signal(pfad):
    """The recording as mono float64 samples at 48 kHz."""
    import numpy as np
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(pfad), "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "1", "-ar", str(J1.RATE), "-"], capture_output=True)
    if r.returncode != 0 or not r.stdout:
        raise RuntimeError(f"cannot decode {pfad}: {r.stderr.decode(errors='replace')[-200:]}")
    return np.nan_to_num(np.frombuffer(r.stdout, dtype="<f4").astype("float64"))


def huellkurve(x, lo=40.0, hi=200.0):
    """Envelope of the kick band at 1 kHz (zero phase filters: no delay of its own)."""
    import numpy as np
    from scipy.signal import butter, sosfiltfilt
    y = np.abs(sosfiltfilt(butter(4, [lo, hi], btype="band", fs=J1.RATE, output="sos"), x))
    e = sosfiltfilt(butter(2, 40.0, fs=J1.RATE, output="sos"), y)
    return e[::J1.RATE // 1000]


def einsaetze(huelle):
    import numpy as np
    return np.maximum(0.0, np.diff(huelle, prepend=huelle[0]))


def profil(einsatz, von_s, bis_s, periode_s):
    """Onset strength of the window [von_s, bis_s) folded onto one beat period, in about 1 ms bins (circular, lightly smoothed)."""
    import numpy as np
    n = max(8, int(round(periode_s * 1000)))
    i0, i1 = max(0, int(von_s * 1000)), min(len(einsatz), int(bis_s * 1000))
    if i1 - i0 < 2 * n:
        raise ValueError(f"window {von_s:.1f}..{bis_s:.1f} s is shorter than two beats")
    idx = np.arange(i0, i1)
    phase = (idx % (periode_s * 1000)) / (periode_s * 1000)
    h = np.bincount((phase * n).astype(int) % n, weights=einsatz[i0:i1], minlength=n)
    return (np.roll(h, 1) + 2 * h + np.roll(h, -1)) / 4.0


def spitze_ms(h, periode_s):
    """Phase of a folded profile's main peak in ms: the centre of mass of the stretch around the maximum that stays above half of it.

    The highest bin alone is not stable: a kick's onset curve is flat on top, and in one real recording three neighbouring bins were within 3 %,
    so the maximum jumped by 20 ms between windows of the same mix."""
    import numpy as np
    n = len(h)
    k = int(h.argmax())
    mitte = n // 2
    g = np.roll(h, mitte - k)                      # the maximum sits in the middle, the circle cut at the far side
    schwelle = 0.5 * g[mitte]
    lo = mitte
    while lo > 0 and g[lo - 1] > schwelle:
        lo -= 1
    hi = mitte
    while hi < n - 1 and g[hi + 1] > schwelle:
        hi += 1
    i = np.arange(lo, hi + 1)
    w = g[lo:hi + 1] - schwelle
    schwerpunkt = float((i * w).sum() / w.sum()) if w.sum() > 0 else float(mitte)
    return ((schwerpunkt - mitte + k) % n) * periode_s * 1000 / n


def versatz_ms(ref, x, periode_s):
    """x against ref on the beat circle, in (-period/2, +period/2]."""
    p = periode_s * 1000
    d = (x - ref) % p
    return d - p if d > p / 2 else d


def ton_frequenz(x, f0, von_s, bis_s, spanne=8.0):
    """Frequency of the strongest line within f0 +- spanne Hz in the window, in Hz (Hann window, zero padded, parabolic)."""
    import numpy as np
    seg = x[int(von_s * J1.RATE):int(bis_s * J1.RATE)]
    if len(seg) < J1.RATE:
        raise ValueError("window shorter than 1 s")
    seg = seg * np.hanning(len(seg))
    n = 1 << int(np.ceil(np.log2(len(seg) * 8)))
    sp = np.abs(np.fft.rfft(seg, n))
    f = np.fft.rfftfreq(n, 1.0 / J1.RATE)
    m = (f >= f0 - spanne) & (f <= f0 + spanne)
    k0 = np.flatnonzero(m)
    k = k0[np.argmax(sp[k0])]
    y0, y1, y2 = sp[k - 1], sp[k], sp[k + 1]
    d = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2) if (y0 - 2 * y1 + y2) != 0 else 0.0
    return float((k + d) * J1.RATE / n)


def ton_db(x, f, von_s, bis_s):
    """Level of the sine of frequency f in the window (dB, amplitude of the line)."""
    import numpy as np
    seg = x[int(von_s * J1.RATE):int(bis_s * J1.RATE)]
    if len(seg) < J1.RATE // 2:
        raise ValueError("window shorter than 0.5 s")
    n = np.arange(len(seg))
    fenster = np.hanning(len(seg))
    z = np.sum(seg * fenster * np.exp(-2j * np.pi * f * n / J1.RATE)) * 2.0 / np.sum(fenster)
    return 20 * math.log10(abs(z) + 1e-12)


def ton_band_db(x, f, von_s, bis_s, halb=1.0):
    """Level of the marker around frequency f in the window (dB, amplitude of a line with the same power): the power of the bins within f +- halb Hz.
    A marker that went through the key lock stretcher is not a line: its carrier wanders about +-0.5 Hz and swells, so the coherent line at the nominal
    pitch (`ton_db`) reads 2 to 10 dB low depending on where the window sits. The band power does not care where the energy sits inside the band."""
    import numpy as np
    seg = x[int(von_s * J1.RATE):int(bis_s * J1.RATE)]
    if len(seg) < J1.RATE // 2:
        raise ValueError("window shorter than 0.5 s")
    fenster = np.hanning(len(seg))
    sp = np.fft.rfft(seg * fenster)
    frq = np.fft.rfftfreq(len(seg), 1 / J1.RATE)
    p = np.abs(sp[(frq >= f - halb) & (frq <= f + halb)]) ** 2
    # a sine of amplitude a gives |X|^2 = (a sum(w) / 2)^2 in the bin and spreads over bins by the window's equivalent noise bandwidth (1.5 bins, Hann)
    a2 = 4.0 * p.sum() / 1.5 / np.sum(fenster) ** 2
    return 10 * math.log10(a2 + 1e-24)


PROM_OFFSETS_HZ = (-12, -9, -6, -4, 4, 6, 9, 12)      # probe bands next to the marker: the program floor in the marker's own bin
PROM_BODEN_DB = -90.0                                  # a synthetic signal without any program has no floor: do not read -240 dB as one


def ton_prominenz_db(x, f, von_s, bis_s):
    """How far the marker stands out of the program around it (dB): its band level minus the median of the probe bands beside it.

    The level of a killed marker is not readable below the program floor of its bin, and since the loudness plan of 2026-12-04 that floor sits
    about 20 dB under the marker's level before the swap, so a kill deeper than that shows as no more than that. Prominence does not need the
    floor to be low: a marker that went into the program reads near 0 dB (-6 to +3 in the recordings), one that is there reads 10 to 20."""
    import numpy as np
    nachbarn = [ton_band_db(x, f + o, von_s, bis_s) for o in PROM_OFFSETS_HZ]
    return ton_band_db(x, f, von_s, bis_s) - max(float(np.median(nachbarn)), PROM_BODEN_DB)


def halb_anteil(einsatz, von_s, bis_s, periode_s):
    """How much of the onset strength lies half a beat after the strongest phase, relative to the strongest phase (0 = nothing, 1 = as strong)."""
    import numpy as np
    h = profil(einsatz, von_s, bis_s, periode_s)
    n = len(h)
    k = int(h.argmax())
    br = max(2, n // 32)

    def masse(mitte):
        return float(sum(h[(mitte + j) % n] for j in range(-br, br + 1)))
    return masse((k + n // 2) % n) / max(masse(k), 1e-12)


def erster_einsatz_s(einsatz):
    """First time the kick band gets going (a quarter of the strongest onset of the first ten seconds)."""
    import numpy as np
    k = einsatz[:10000]
    hit = np.flatnonzero(k > 0.25 * k.max())
    return float(hit[0]) / 1000.0 if len(hit) else 0.0


class Zeitplan:
    """Clock beats to seconds in the recording: deck 1 starts at `a_beat` and its first kick is the first one the recording hears."""

    def __init__(self, z, einsatz):
        self.tempo = z.tempo
        self.periode = 60.0 / z.tempo
        self.a = z.a_beat
        self.anker = erster_einsatz_s(einsatz)

    def s(self, beat):
        return self.anker + (beat - self.a) * self.periode


def _signal(z):
    if z.signal is None:
        assert z.aufnahme and z.aufnahme.get("datei"), "no recording to measure"
        z.signal = lade_signal(z.aufnahme["datei"])
    return z.signal


def _gebraucht(z, *namen):
    fehlt = [n for n in namen if getattr(z, n) is None]
    assert not fehlt, "the steps before did not record: " + ", ".join(fehlt)


KICK_BAND_GITTER = (100.0, 400.0)     # the band the grid is read in: the kick's punch, above the bass notes (see messe_gitter)


def messe_gitter(x, z):
    """Kick offsets of deck 2 against deck 1's grid, in ms: {'ueberlappung': .., 'allein': ..} plus the phases.

    The grid is read in 100 to 400 Hz, not in the 40 to 200 Hz of the other steps. Since the recordings of 2026-12-05 (the demo
    was rebalanced by commit d0c8cf71c on 2026-12-04, probable cause, not isolated) the bass content of track two rises about as fast as its kick:
    in 40 to 200 Hz the folded profile of deck 2 playing alone has two peaks
    (about 313 and 338 ms against 318 for deck 1) and the higher one wins, which read +19.3 ms on the recording of 2026-12-05 21:03. In 100 to 400 Hz,
    on the same recording, deck 2 reads -1.1 ms (both playing) and +0.2 ms (alone); on the recording of 2026-11-24 -2.7 and -1.0 ms."""
    einsatz = einsaetze(huellkurve(x, *KICK_BAND_GITTER))
    plan = Zeitplan(z, einsatz)
    p = plan.periode
    ref = spitze_ms(profil(einsatz, plan.s(z.a_beat + 4), plan.s(z.b_beat - 2), p), p)       # deck 1 alone
    ue = spitze_ms(profil(einsatz, plan.s(z.swap_beat_ende + 5), plan.s(z.rampe_beat + J1.UEBERGANG_TAKTE * 4 - 4), p), p)   # both play, deck 2 owns the lows
    al = spitze_ms(profil(einsatz, plan.s(z.ende_beat + 8), plan.s(z.fx_an_beat), p), p)   # deck 1 is gone
    return {"referenz_ms": round(ref, 2), "ueberlappung_ms": round(versatz_ms(ref, ue, p), 2), "allein_ms": round(versatz_ms(ref, al, p), 2),
            "anker_s": round(plan.anker, 3)}


def messe_ton(x, z, name):
    """Pitch of the marker tone of the file `name` in the stretch where deck 2 plays alone and clean, in cents against the rendered one."""
    einsatz = einsaetze(huellkurve(x))
    plan = Zeitplan(z, einsatz)
    soll = musik.marker(name)
    f = ton_frequenz(x, soll, plan.s(z.ende_beat + 8), plan.s(z.fx_an_beat))
    return f, 1200.0 * math.log2(f / soll)


def _marker_hz(z, name):
    """Where a marker sits in the mix: at its rendered pitch with key lock, shifted by the playback factor without it."""
    faktor = 1.0 if J1.KEYLOCK else z.tempo / dict((n, t) for n, t, *_ in musik.TRACKS)[name]
    return musik.marker(name) * faktor


def messe_bass(x, z, namen):
    """Marker levels of deck 1 and deck 2 before and after the bass swap, minus what the faders did in between.

    The level before is the median of 6-beat windows over the 16 beats before the swap, each moved to the swap's fader position: the
    marker sits among program content near 100 Hz, and one window can land on a cancellation (one run read 11 dB too low)."""
    import numpy as np
    plan = Zeitplan(z, einsaetze(huellkurve(x)))
    je_beat = abs(J1.LEISE_DB) / (J1.UEBERGANG_TAKTE * 4)             # each fader moves this far per beat (deck 1 down, deck 2 up)
    breite = 6
    nach = (plan.s(z.swap_beat_ende + 5), plan.s(z.swap_beat_ende + 12))
    fader = je_beat * ((z.swap_beat_ende + 8.5) - z.swap_beat)
    out = {"fader_db": round(fader, 1)}
    for nr, (name, richtung) in enumerate(zip(namen, (-1, 1)), start=1):          # the fader moves deck 1 down and deck 2 up
        f = _marker_hz(z, name)
        vor_je_fenster = [ton_band_db(x, f, plan.s(b), plan.s(b + breite)) - richtung * je_beat * (b + breite / 2 - z.swap_beat)
                          for b in np.arange(z.swap_beat - 16, z.swap_beat - breite + 0.01, 1.0)]
        # Deck 1's marker is there before the swap and follows its fader: the median. Deck 2's is killed, what the windows read is a floor of the other
        # deck's program, and that follows deck 1's fader down (10 to 14 dB over these windows in the recordings), not deck 2's fader up, which is what the
        # compensation adds. The compensated floor is highest in the early windows, so the best bound on the killed marker is a low quartile.
        vor = float(np.percentile(vor_je_fenster, 50 if richtung < 0 else 25))
        danach = ton_band_db(x, f, *nach)
        prom_vor = float(np.median([ton_prominenz_db(x, f, plan.s(b), plan.s(b + breite))
                                    for b in np.arange(z.swap_beat - 16, z.swap_beat - breite + 0.01, 1.0)]))
        prom_nach = ton_prominenz_db(x, f, *nach)
        out[f"deck{nr}_prom_vor_db"] = round(prom_vor, 1)
        out[f"deck{nr}_prom_nach_db"] = round(prom_nach, 1)
        out[f"deck{nr}_prom_wechsel_db"] = round(prom_vor - prom_nach if nr == 1 else prom_nach - prom_vor, 1)
        erwartet = vor + richtung * fader                       # what the fader alone would leave
        out[f"deck{nr}_vor_db"] = round(vor, 1)
        out[f"deck{nr}_nach_db"] = round(danach, 1)
        out["deck1_abfall_db" if nr == 1 else "deck2_anstieg_db"] = round(erwartet - danach if nr == 1 else danach - erwartet, 1)
    return out


def messe_fx(x, z):
    einsatz = einsaetze(huellkurve(x))
    plan = Zeitplan(z, einsatz)
    p = plan.periode
    vor = halb_anteil(einsatz, plan.s(z.ende_beat + 8), plan.s(z.fx_an_beat), p)
    an = halb_anteil(einsatz, plan.s(z.fx_an_beat + 2), plan.s(z.fx_aus_beat), p)
    nach = halb_anteil(einsatz, plan.s(z.fx_aus_beat + 6), plan.s(z.stopp_beat - 1), p)
    return {"vor": round(vor, 3), "an": round(an, 3), "nach": round(nach, 3)}
