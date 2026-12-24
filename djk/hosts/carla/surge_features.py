"""What BREED for Surge presets knows about a sound, and how two patches are crossed (surge_breed.py). No plugin, no files: numpy on
rendered samples and string work on patch XML.

A sound is judged on one note held for HOLD_S seconds with a short tail after it, the same note for every patch. Surge renders
with random elements, so a sound is several takes and every distance is the median over all pairs of takes. The role (bass, pad,
pluck, keys, lead) is read off the sound; the name of a parent only decides between sustained sounds that measure alike."""
import re
import statistics

import numpy as np

import surge_sound as klang

RATE = 48000
NOTE = 48                      # every parent, known sound and child is measured on this note
HOLD_S, TOTAL_S = 8.0, 10.0
_W, _HOP, _BANDS = 2048, 480, 36
_SEG = ((0, .05), (.05, .2), (.2, .6), (.6, 1.5), (1.5, 4.0), (4.0, HOLD_S), (HOLD_S + .02, HOLD_S + .4), (HOLD_S + .4, TOTAL_S))
FEATURES = _BANDS * (len(_SEG) + 1)
NOISE_MARGIN = 1.0             # dB a sound has to be farther from another than either of them is from itself


def _db(x: float) -> float:
    return float(20 * np.log10(x + 1e-12))


def _melbank() -> np.ndarray:
    mel = lambda f: 2595 * np.log10(1 + f / 700)
    hz = lambda m: 700 * (10 ** (m / 2595) - 1)
    edge = hz(np.linspace(mel(45), mel(15000), _BANDS + 2))
    bins = np.fft.rfftfreq(_W, 1 / RATE)
    bank = np.zeros((_BANDS, len(bins)))
    for k in range(_BANDS):
        rise = (bins - edge[k]) / (edge[k + 1] - edge[k])
        fall = (edge[k + 2] - bins) / (edge[k + 2] - edge[k + 1])
        bank[k] = np.clip(np.minimum(rise, fall), 0, None)
        if bank[k].sum() == 0:                                  # a band narrower than a bin: its nearest bin
            bank[k, np.abs(bins - edge[k + 1]).argmin()] = 1
    return bank


_MB, _WIN = _melbank(), np.hanning(_W)


def analyse(left, right) -> dict:
    """The measures of one take of at least TOTAL_S: "timbre" (level independent, dB per mel band and time segment), "health"
    [crest dB, harmonic share, share below 38 Hz, DC, log2 centroid], "role" (envelope and spectrum, see role_of) and "peak_db"."""
    n = int(TOTAL_S * RATE)
    both = np.nan_to_num(np.stack([np.asarray(left[:n], np.float64), np.asarray(right[:n], np.float64)]))
    x, side = (both[0] + both[1]) / 2, (both[0] - both[1]) / 2
    pad = np.concatenate([np.zeros(_W // 2), x, np.zeros(_W // 2)])
    frames = np.lib.stride_tricks.sliding_window_view(pad, _W)[::_HOP] * _WIN
    power = np.abs(np.fft.rfft(frames, axis=1)) ** 2
    bands = power @ _MB.T
    t = np.arange(len(bands)) * _HOP / RATE
    ref = bands.sum(1)[t < 1.0].mean() + 1e-9
    levels = [10 * np.log10(bands[(t >= a) & (t < b)].mean(0) / ref + 1e-5) for a, b in _SEG]
    moves = np.std(10 * np.log10(bands[(t >= .2) & (t < HOLD_S)] / ref + 1e-5), axis=0)
    timbre = np.concatenate([np.concatenate(levels), moves * 1.5])

    f0 = 440 * 2 ** ((NOTE - 69) / 12)
    long = np.abs(np.fft.rfft(x[12000:36000] * np.hanning(24000))) ** 2
    bins = np.fft.rfftfreq(24000, 1 / RATE)
    grid = np.abs(((bins / (f0 / 2)) + .5) % 1 - .5) * (f0 / 2)
    total = long.sum() + 1e-12
    held = x[:int(HOLD_S * RATE)]
    rms = float(np.sqrt((held ** 2).mean()))
    freqs = np.fft.rfftfreq(_W, 1 / RATE)
    early = power[(t >= .05) & (t < 1.5)].mean(0)
    centroid = float((freqs * early).sum() / (early.sum() + 1e-12))
    peak = float(np.abs(both).max())
    health = [float(20 * np.log10((peak + 1e-7) / (rms + 1e-7))), float(long[grid < 4.0].sum() / total), float(long[bins < 38].sum() / total),
              float(abs(x.mean()) / (rms + 1e-9)), float(np.log2(max(centroid, 20)))]

    block = RATE // 100                                          # 10 ms
    env = np.sqrt((x[:len(x) // block * block].reshape(-1, block) ** 2).mean(1))
    top = float(env[:int(HOLD_S * 100)].max()) + 1e-12
    part = lambda a, b: _db(float(np.sqrt((env[int(a * 100):int(b * 100)] ** 2).mean())) / top)
    opening = np.abs(np.fft.rfft(x[:2 * RATE])) ** 2
    low = float(opening[np.fft.rfftfreq(2 * RATE, 1 / RATE) < 100].sum() / (opening.sum() + 1e-12))
    loud_after = np.nonzero(env[int(HOLD_S * 100):] > 0.001)[0]  # -60 dBFS
    role = {"attack_s": float(np.argmax(env >= 0.5 * top) / 100), "held_db": part(.6, 1.0), "mid_db": part(2.0, 3.0), "low_share": low,
            "centroid_hz": centroid, "release_s": float((loud_after[-1] + 1) / 100) if len(loud_after) else 0.0,
            "side_db": float(10 * np.log10(((side ** 2).sum() + 1e-20) / ((x ** 2).sum() + 1e-20)))}
    return {"timbre": timbre, "health": health, "role": role, "peak_db": _db(peak)}


def _pairs(a: list, b: list) -> list:
    return [float(np.sqrt(((x - y) ** 2).mean())) for x in a for y in b]


def distance(a: dict, b: dict) -> float:
    """dB per band between two sounds: the median over all pairs of their takes."""
    return statistics.median(_pairs(a["takes"], b["takes"]))


def noise(a: dict) -> float:
    """How far a sound is from itself: the median over the pairs of its own takes."""
    t = a["takes"]
    d = [p for i in range(len(t)) for p in _pairs([t[i]], t[i + 1:])]
    return statistics.median(d) if d else 0.0


def too_close(a: dict, b: dict, at_least: float) -> bool:
    return distance(a, b) < max(at_least, max(noise(a), noise(b)) + NOISE_MARGIN)


def most_different_first(d) -> list:
    """A listening order from a square distance table: the most different sound first, then always the one farthest from all before it."""
    n = len(d)
    if n < 2:
        return list(range(n))
    order = [max(range(n), key=lambda i: (statistics.median([d[i][j] for j in range(n) if j != i]), -i))]
    while len(order) < n:
        order.append(max((i for i in range(n) if i not in order), key=lambda i: (min(d[i][j] for j in order), -i)))
    return order


def role_of(m: dict, mono: bool, hint) -> tuple:
    """(art, unterart) of the preset vocabulary from the "role" measures of analyse(). mono: the patch plays one voice. hint: the
    role the parent was given, used only where the sound leaves it open: a dark sound at the height of the note (bass or not),
    and a sustained polyphonic one (lead, keys or pad)."""
    sub = {"bass": "sub" if m["centroid_hz"] < 200 else "analog", "pad": "atmosphere", "pluck": "synth", "keys": "chord", "lead": "mono" if mono else "poly"}
    if m["attack_s"] > 0.3:
        role = "pad"
    elif m["low_share"] > 0.35 or (hint == "bass" and m["centroid_hz"] < 400):   # it sounds below the note that was played
        role = "bass"
    elif m["held_db"] < -18:
        role = "pluck"
    elif m["mid_db"] < -12:
        role = "keys"
    elif mono:
        role = "lead"
    elif m["release_s"] > 1.0 and m["attack_s"] > 0.1:
        role = "pad"
    else:
        role = hint if hint in ("pad", "keys") else "lead"
    return role, sub[role]


def word_of(centroid_hz: float, side_db: float) -> str:
    """One measured character word of the vocabulary for the description."""
    if centroid_hz > 1500:
        return "bright"
    if centroid_hz < 500:
        return "dark"
    if side_db > -12:
        return "wide"
    if side_db < -30:
        return "mono"
    return "bright" if centroid_hz >= 900 else "dark"


# --- crossing ----------------------------------------------------------------------------------------------------------------------
_BLOCKS = (("fx", r"fx|volume_FX|[ab]_send"),
           ("source", r"[ab]_(osc|level_|mute_|solo_|route_|fm_|drift|noisecol|octave|pitch)"),
           ("filter", r"[ab]_(filter|f_|f\d|ws_|lowcut|feedback|fb_)"),
           ("env", r"[ab]_(env|vca)"),
           ("mod", r"[ab]_lfo"))
SHAPE = ("filter", "env", "mod")
# a parameter element of a patch, with the modulation routings it carries as children
_PARAM = re.compile(r'<([a-z]\w*) type="[^"]*" value="[^"]*"[^>]*?(?:/>|>.*?</\1>)', re.S)
_PATTERNS = ("stepsequences", "msegs", "formulae")   # what the modulators play; they go with "mod"


def block_of(name: str):
    """The block a parameter belongs to (source, filter, env, mod, fx) or None: what always stays with the first parent."""
    return next((block for block, rx in _BLOCKS if re.match(rx, name)), None)


def cross(a: bytes, b: bytes, take: set) -> bytes:
    """Patch a with the whole blocks named in `take` (of SHAPE and "fx") from patch b: every parameter of such a block with the
    routings on it, and with "mod" also b's step sequences, MSEGs and formulae. Oscillators, mixer, wavetables, scene setup and
    volume stay a's."""
    xa, xb = klang.xml_aus_patch(a), klang.xml_aus_patch(b)
    theirs = {m.group(1): m.group(0) for m in _PARAM.finditer(xb)}
    xml = _PARAM.sub(lambda m: theirs[m.group(1)] if m.group(1) in theirs and block_of(m.group(1)) in take else m.group(0), xa)
    if "mod" in take:
        for tag in _PATTERNS:
            rx = re.compile(rf"<{tag}\s*/>|<{tag}>.*?</{tag}>", re.S)
            q = rx.search(xb)
            if q:
                xml = rx.sub(lambda _: q.group(0), xml, count=1)
    return klang.patch_mit_xml(a, xml)


def is_mono(patch: bytes) -> bool:
    m = re.search(r'<a_polymode [^>]*?value="([^"]*)"', klang.xml_aus_patch(patch))
    return bool(m) and m.group(1) != "0"
