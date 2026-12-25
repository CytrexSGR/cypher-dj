"""The bass line of a piece of audio that holds the bass (a bass stem): one voice, on the 1/16 grid the tempo gives. No network.

  read(x, bpm, source_bars, ...)     notes [{step, len, midi, vel}] over the whole source, a state and the steps without a clear pitch
  fold_notes(notes, source_bars, n)  several bars laid over each other into 1, 2 or 4, by the rule of the drum pattern
  analyse(x, ...)                    both: {"bass": [...], "bass_state": "ok" | "none" | "unsure"}

Because the grid is known, every sixteenth is asked three questions: does the bass sound there, does a note start there (the level jumps up again, or
the pitch changes), and which pitch is it (YIN over that sixteenth). midi is the pitch that SOUNDS; step and len are sixteenths.

The reader says when it does not know: "none" where there is no bass (silence, or so far below the drums that it is leakage of them), "unsure" where
too many notes have no clear pitch or the line does not repeat often enough to be a pattern of the asked length. In both cases there are no notes.
With only a few unclear notes the others are written and "bass_unclear" counts the ones left out.
Straight sixteenths only: triplets snap to the grid. A note that slides has no pitch of its own and counts as unclear.
"""
import numpy as np
from scipy import ndimage, signal

SR = 48000
DOWN = 6
RATE = SR // DOWN                      # 8 kHz is enough for the fundamentals and keeps the pitch search short
F_MIN, F_MAX = 30.0, 530.0             # B0 to C5: low subs up to the top of an acid line
BAND = (25.0, 1500.0)
QUIET = 1e-3                           # a bass stem whose loud steps stay below this is silent
LEAK = 0.06                            # rms of the bass against the drums below which it is leakage of the drums (about -24 dB)
GATE = 0.18                            # a step sounds from this share of the loud steps
ATTACK = 1.5                           # the level jumps by this factor on a new note
TAIL = 0.45                            # a step under this share of the step before is a release tail, not a new pitch
HELD = 0.35                            # a note goes on while it keeps this share of its start
SLIDE = 0.7                            # semitones between the two halves of a step from which the pitch is sliding
CLEAR = 0.3                            # YIN aperiodicity up to which a pitch counts as heard
YIN_PICK = 0.2
UNSURE_SHARE = 0.35                    # more unclear notes than this: say so instead of writing the rest
KEPT_SHARE = 0.5                       # the pattern must cover this much of what was read


def _prepare(x):
    sos = signal.butter(4, BAND, "bandpass", fs=SR, output="sos")
    return signal.resample_poly(signal.sosfiltfilt(sos, x), 1, DOWN)


def _yin(seg):
    """(frequency, aperiodicity 0..1) of a short piece at RATE; (0, 1) when it is too short."""
    lo, hi = int(RATE / F_MAX), int(np.ceil(RATE / F_MIN))
    hi = min(hi, int(len(seg) * 0.6))
    width = len(seg) - hi - 1
    if hi <= lo + 2 or width < lo:
        return 0.0, 1.0
    head = seg[:width]
    cross = signal.correlate(seg[:width + hi + 1], head, mode="valid", method="fft")
    power = np.concatenate([[0.0], np.cumsum(seg * seg)])
    lags = np.arange(hi + 2)
    diff = np.maximum(0.0, (head @ head) + (power[lags + width] - power[lags]) - 2 * cross[:hi + 2])
    norm = np.ones_like(diff)
    norm[1:] = diff[1:] * lags[1:] / np.maximum(np.cumsum(diff[1:]), 1e-20)
    best = None
    tau = lo
    while tau <= hi:
        if norm[tau] < YIN_PICK:
            while tau < hi and norm[tau + 1] < norm[tau]:
                tau += 1
            best = tau
            break
        tau += 1
    if best is None:
        best = lo + int(np.argmin(norm[lo:hi + 1]))
    a, b, c = norm[best - 1], norm[best], norm[best + 1]
    bend = a - 2 * b + c
    exact = best + (0.5 * (a - c) / bend if bend > 1e-12 else 0.0)
    return RATE / exact, float(min(1.0, max(0.0, b)))


def _steps(y, step_s, total, shift_s, cyclic):
    """Per sixteenth: level, whether the level jumps up there, pitch as MIDI float (nan where not heard)."""
    margin = RATE                                        # one second around, so the first and last step see their neighbours
    around = np.pad(y, (margin, margin), mode="wrap" if cyclic else "constant")
    envelopes = {}

    def envelope(width):
        """The peak level over `width` samples: one period of the note keeps its own wave out of it, a short gap between two notes stays."""
        if width not in envelopes:
            envelopes[width] = ndimage.maximum_filter1d(np.abs(around), width)
        return envelopes[width]

    usual = int(0.017 * RATE)

    def part(k, a, b):
        i = margin + int(round(((k + a) * step_s + shift_s) * RATE))
        j = margin + int(round(((k + b) * step_s + shift_s) * RATE))
        return max(0, i), min(len(around), max(i + 1, j))

    level, attack, pitch = np.zeros(total), np.zeros(total, bool), np.full(total, np.nan)
    for k in range(total):
        i, j = part(k, 0.15, 0.85)
        level[k] = envelope(usual)[i:j].max() if j > i else 0.0
    ref = float(np.percentile(level, 95)) if total else 0.0
    width = np.full(total, usual)

    def heard(k, a, b):
        i, j = part(k, a, b)
        f, aperiodic = _yin(around[i:j])
        return (f, 69 + 12 * np.log2(f / 440.0)) if f > 0 and aperiodic <= CLEAR else (f, np.nan)

    for k in range(total):
        if level[k] < GATE * ref:
            continue
        f, midi = heard(k, 0.12, 1.0)
        if f > 0:
            width[k] = max(int(0.008 * RATE), int(round(1.08 * RATE / f)))
        early, late = heard(k, 0.08, 0.55)[1], heard(k, 0.45, 1.0)[1]
        if not abs(late - early) > SLIDE:                 # a slide has no pitch of its own: better none than one in between
            pitch[k] = midi
    for k in range(total):
        env = envelope(int(max(width[k], width[k - 1])))
        i, j = part(k, -0.25, 0.55)
        seg = env[i:j]
        rise = (seg >= ATTACK * np.minimum.accumulate(seg)) & (seg >= GATE * ref)    # upwards only: a falling tail is no new note
        attack[k] = bool(rise[part(k, -0.15, 0.55)[0] - i:].any())
    return level, attack, pitch, ref


def _tuning(pitch):
    """Semitones the material lies beside concert pitch (-0.5..0.5); 0 when the pitches do not agree on one."""
    heard = pitch[~np.isnan(pitch)]
    if not len(heard):
        return 0.0
    mean = np.mean(np.exp(2j * np.pi * heard))
    return float(np.angle(mean) / (2 * np.pi)) if abs(mean) > 0.7 else 0.0


def read(x, bpm, source_bars, anchor_ms=0.0, cyclic=True, against=None):
    """(notes over the source, state, steps where a note starts that has no clear pitch). anchor_ms: how far the beats lie beside the grid (from
    the drum pattern). against: the drums of the same range, to tell their leakage from a bass."""
    x = np.asarray(x, np.float64)
    total = int(round(source_bars * 16))
    if total < 1 or len(x) < SR // 10 or float(np.max(np.abs(x))) < QUIET:
        return [], "none", []
    if against is not None and np.sqrt(np.mean(x * x)) < LEAK * np.sqrt(np.mean(np.square(np.asarray(against, np.float64)))):
        return [], "none", []
    step_s = 15.0 / bpm
    level, attack, pitch, ref = _steps(_prepare(x), step_s, total, anchor_ms / 1000.0, cyclic)
    if ref < QUIET:
        return [], "none", []
    tuned = pitch - _tuning(pitch)
    semis = np.full(total, -1)
    semis[~np.isnan(tuned)] = np.round(tuned[~np.isnan(tuned)]).astype(int)
    spans, open_ = [], None                              # [first step, end step, level of the first, pitches heard]
    for k in range(total):
        if level[k] < GATE * ref:
            open_ = None
            continue
        held = [p for p in open_[3] if p >= 0] if open_ else []
        changed = bool(held) and semis[k] >= 0 and semis[k] != held[-1] and level[k] >= TAIL * level[k - 1]
        if open_ is None or attack[k] or changed:
            open_ = [k, k + 1, level[k], [semis[k]]]
            spans.append(open_)
        elif level[k] >= HELD * open_[2]:
            open_[1] = k + 1
            open_[3].append(semis[k])
        else:
            open_ = None
    top = max((s[2] for s in spans), default=0.0)
    spans = [s for s in spans if s[2] >= HELD * top or any(p >= 0 for p in s[3])]     # a quiet rest of a note is not a note
    if not spans:
        return [], "none", []
    notes, unclear = [], []
    for first, end, lvl, heard in spans:
        heard = [int(p) for p in heard if p >= 0]
        if not heard:
            unclear.append(first)
            continue
        values, counts = np.unique(heard, return_counts=True)
        midi = heard[0] if counts.max() == 1 else int(values[np.argmax(counts)])
        notes.append({"step": first, "len": end - first, "midi": midi, "vel": int(max(1, min(127, round(127 * np.sqrt(lvl / top)))))})
    if len(unclear) > UNSURE_SHARE * len(spans):
        return [], "unsure", unclear
    return notes, "ok" if notes else "none", unclear


def fold_notes(notes, source_bars, bars):
    """The notes of `source_bars` bars laid into `bars`: a note stays when the same pitch starts on that step in at least half of the repetitions
    (the rule of the drum pattern). One voice: a note ends where the next one starts."""
    bars = min(bars, max(1, int(round(source_bars))))
    total = max(16, int(round(source_bars * 16)))
    cycle = bars * 16
    slots = {}
    for n in notes:
        slots.setdefault(n["step"] % cycle, []).append(n)
    out = []
    for step, found in sorted(slots.items()):
        pitches = [n["midi"] for n in found]
        midi = max(pitches, key=pitches.count)
        same = [n for n in found if n["midi"] == midi]
        if len(same) * 2 < len(range(step, total, cycle)):
            continue
        out.append({"step": step, "len": int(round(float(np.median([n["len"] for n in same])))), "midi": midi,
                    "vel": int(round(float(np.median([n["vel"] for n in same]))))})
    for i, n in enumerate(out):
        nxt = out[i + 1]["step"] if i + 1 < len(out) else cycle + out[0]["step"]
        n["len"] = max(1, min(n["len"], nxt - n["step"], cycle - n["step"]))
    return out


def analyse(x, bpm, source_bars, bars, anchor_ms=0.0, cyclic=True, against=None):
    if source_bars < 1:                                  # a loop shorter than a bar repeats until the bar is full
        times = int(round(1 / source_bars))
        x, against, source_bars = np.tile(x, times), None if against is None else np.tile(against, times), 1
    notes, state, unclear = read(x, bpm, source_bars, anchor_ms=anchor_ms, cyclic=cyclic, against=against)
    if state != "ok":
        return {"bass": [], "bass_state": state}
    out = fold_notes(notes, source_bars, bars)
    cycle = min(bars, max(1, int(round(source_bars)))) * 16
    kept = {(n["step"], n["midi"]) for n in out}
    if sum((n["step"] % cycle, n["midi"]) in kept for n in notes) < KEPT_SHARE * len(notes):
        return {"bass": [], "bass_state": "unsure"}
    left_out = {s % cycle for s in unclear} - {n["step"] for n in out}           # said, not hidden: the pattern is missing these
    return {"bass": out, "bass_state": "ok", **({"bass_unclear": len(left_out)} if left_out else {})}
