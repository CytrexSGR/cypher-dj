"""Microphones, room, spring, echo, compressor and tape. Everything is computed periodically (the loop is a circle),
so the seam is exact: what rings past the end is already at the start."""
import numpy as np
from scipy.signal import butter, sosfilt, resample_poly, lfilter

SR = 48000


def per(x, fn, reps=3):
    """Run a stateful process over the loop repeated reps times and keep the last pass."""
    n = x.shape[-1]
    y = fn(np.concatenate([x] * reps, axis=-1))
    return y[..., -n:]


def pf(x, kind, f, order=2):
    s = butter(order, f, kind, fs=SR, output='sos')
    return per(x, lambda z: sosfilt(s, z, axis=-1))


def cconv(x, h):
    """Circular convolution over the loop length (tails longer than the loop wrap, as they would when it repeats)."""
    n = len(x)
    hh = np.zeros(n)
    for i in range(0, len(h), n):
        seg = h[i:i + n]
        hh[:len(seg)] += seg
    return np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(hh), n)


def biquad_peak(x, f, gain_db, q):
    a = 10 ** (gain_db / 40)
    w = 2 * np.pi * f / SR
    al = np.sin(w) / (2 * q)
    b = np.array([1 + al * a, -2 * np.cos(w), 1 - al * a])
    den = np.array([1 + al / a, -2 * np.cos(w), 1 - al / a])
    return per(x, lambda z: lfilter(b / den[0], den / den[0], z, axis=-1))


def shelf(x, f, gain_db, high=True):
    a = 10 ** (gain_db / 40)
    w = 2 * np.pi * f / SR
    c, s = np.cos(w), np.sin(w)
    al = s / 2 * np.sqrt(2)
    k = 1 if high else -1
    b = np.array([a * ((a + 1) + k * (a - 1) * c + 2 * np.sqrt(a) * al),
                  -2 * k * a * ((a - 1) + k * (a + 1) * c),
                  a * ((a + 1) + k * (a - 1) * c - 2 * np.sqrt(a) * al)])
    den = np.array([(a + 1) - k * (a - 1) * c + 2 * np.sqrt(a) * al,
                    2 * k * ((a - 1) - k * (a + 1) * c),
                    (a + 1) - k * (a - 1) * c - 2 * np.sqrt(a) * al])
    return per(x, lambda z: lfilter(b / den[0], den / den[0], z, axis=-1))


def room_ir(seed, dims=(4.6, 5.8, 2.9), rt60=0.36, src=(2.0, 2.6, 0.8), mics=((1.1, 4.6, 1.6), (3.5, 4.5, 1.7)),
            tail=0.9, damp=6500):
    """Stereo impulse response of a small room: image sources for the early part, decaying noise for the rest.
    Without the direct sound (the close and overhead microphones carry that)."""
    r = np.random.default_rng(seed)
    n = int(min(1.6, rt60 * 2.2) * SR)
    t = np.arange(n) / SR
    out = np.zeros((2, n))
    refl = 0.84
    for c, mic in enumerate(mics):
        early = np.zeros(n)
        direct = np.linalg.norm(np.array(mic) - np.array(src))
        for ix in range(-3, 4):
            for iy in range(-3, 4):
                for iz in range(-2, 3):
                    order = abs(ix) + abs(iy) + abs(iz)
                    if order == 0 or order > 4:
                        continue
                    img = [(i + (i % 2)) * d + (-1) ** (i % 2) * s for i, d, s in zip((ix, iy, iz), dims, src)]
                    dist = np.linalg.norm(np.array(mic) - np.array(img))
                    k = int((dist - direct) / 343 * SR + 0.004 * SR * 0.3 + r.integers(0, 12))
                    if 0 <= k < n:
                        early[k] += refl ** order * direct / dist * (1 if r.random() < 0.85 else -1)
        late = r.standard_normal(n) * np.exp(-t * 6.9 / rt60) * (1 - np.exp(-t / 0.012))
        lo = sosfilt(butter(2, damp * 0.45, 'low', fs=SR, output='sos'), late)
        late = lo + (late - lo) * np.exp(-t * 4 / rt60)        # highs die faster
        late *= tail * 0.05
        h = sosfilt(butter(1, damp, 'low', fs=SR, output='sos'), early) + late
        h = sosfilt(butter(2, 110, 'high', fs=SR, output='sos'), h)
        out[c] = h
    out /= np.sqrt((out ** 2).sum(axis=1)).max()
    return out


def spring_ir(seed, seconds=1.4):
    """Spring reverb: dispersive chirps that repeat and decay."""
    r = np.random.default_rng(seed)
    n = int(seconds * SR)
    h = np.zeros((2, n))
    for c in range(2):
        period = (0.033, 0.0387)[c]
        L = int(0.022 * SR)
        tt = np.arange(L) / SR
        f = 4200 * np.exp(-tt / 0.006) + 250
        chirp = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.hanning(L)
        k, g, seg = int(0.028 * SR), 1.0, chirp.copy()
        while k + len(seg) < n and g > 0.01:
            h[c, k:k + len(seg)] += g * seg * (1 if r.random() < 0.5 else -1)
            seg = np.convolve(seg, [0.55, 0.3, 0.15])[:int(0.06 * SR)]
            k += int(period * SR * r.normal(1, 0.015))
            g *= 0.84
        t = np.arange(n) / SR
        h[c] += r.standard_normal(n) * np.exp(-t * 6.9 / seconds) * 0.02 * (1 - np.exp(-t / 0.03))
        h[c] = sosfilt(butter(2, [280, 3800], 'bandpass', fs=SR, output='sos'), h[c])
    h /= np.sqrt((h ** 2).sum(axis=1)).max()
    return h


def echo(x, delay_s, feedback, repeats=7, lo=220, hi=4500, drive=1.9):
    """Tape echo on a send: each repeat is band-limited and saturated once more, left and right alternating."""
    d = int(round(delay_s * SR))
    out = np.zeros((2, len(x)))
    s = butter(1, [lo, hi], 'bandpass', fs=SR, output='sos')
    cur = x.copy()
    g = 1.0
    for k in range(1, repeats + 1):
        cur = per(cur, lambda z: sosfilt(s, z))
        cur = np.tanh(cur * drive) / drive
        g *= feedback
        side = k % 2
        low, high = split(cur, 1400)
        out[side] += np.roll(cur, k * d) * g / feedback
        out[1 - side] += (np.roll(low, k * d) + np.roll(high, k * d + 190)) * g / feedback * 0.45
    return out


def compressor(x, thresh_db, ratio, attack_ms, release_ms, sc_hp=50, knee=6.0):
    """Stereo-linked feed-forward compressor. thresh_db is relative to the loop's peak. Returns signal and gain curve."""
    n = x.shape[1]
    peak = np.abs(x).max() + 1e-12
    sc = pf(x, 'high', sc_hp) if sc_hp else x
    lvl = np.abs(sc).max(axis=0) / peak
    lvl3 = np.concatenate([lvl] * 3)
    a = np.exp(-1 / (attack_ms / 1000 * SR))
    r = np.exp(-1 / (release_ms / 1000 * SR))
    env = np.empty_like(lvl3)
    e = 0.0
    for i, v in enumerate(lvl3.tolist()):
        e = a * e + (1 - a) * v if v > e else r * e + (1 - r) * v
        env[i] = e
    db = 20 * np.log10(env[-n:] + 1e-9)
    over = db - thresh_db
    gr = np.where(over <= -knee / 2, 0, np.where(over >= knee / 2, over, (over + knee / 2) ** 2 / (2 * knee)))
    gr = -gr * (1 - 1 / ratio)
    return x * 10 ** (gr / 20), gr


def wow_flutter(x, rng, wow=0.00045, flutter=0.00012):
    """Speed wobble with whole cycles per loop, so the loop still closes."""
    n = x.shape[1]
    t = np.arange(n) / n
    dur = n / SR
    d = np.zeros(n)
    for f, depth in ((0.55, wow), (1.3, wow * 0.4), (6.1, flutter), (9.7, flutter * 0.6)):
        k = max(1, round(f * dur))
        d += depth / (2 * np.pi * k / dur) * np.sin(2 * np.pi * k * t + rng.uniform(0, 6.28))
    pos = (np.arange(n) + d * SR) % n
    xx = np.concatenate([x[:, -2:], x, x[:, :3]], axis=1)
    i = np.floor(pos).astype(int)
    fr = pos - i
    p0, p1, p2, p3 = (xx[:, i + k + 1] for k in range(4))
    return p1 + 0.5 * fr * (p2 - p0 + fr * (2 * p0 - 5 * p1 + 4 * p2 - p3 + fr * (3 * (p1 - p2) + p3 - p0)))


def oversampled(x, fn, up=4):
    n = x.shape[1]
    z = np.concatenate([x, x, x], axis=1)
    y = resample_poly(fn(resample_poly(z, up, 1, axis=1)), 1, up, axis=1)
    return y[:, n:2 * n]


def tape(x, rng, drive=1.6, bias=0.09, head_hz=75, head_db=2.0, top_hz=14500, hiss_db=-66, emph_db=5.0, wow=1.0):
    peak = np.abs(x).max() + 1e-12
    y = x / peak
    y = shelf(y, 3500, emph_db)
    y = oversampled(y, lambda z: (np.tanh(drive * z + bias) - np.tanh(bias)) / np.tanh(drive))
    y = shelf(y, 3500, -emph_db * 0.9)
    y = biquad_peak(y, head_hz, head_db, 1.0)
    y = pf(y, 'low', top_hz, 2)
    y = pf(y, 'high', 30, 2)
    y = wow_flutter(y, rng, 0.00045 * wow, 0.00012 * wow)
    if hiss_db is not None:
        h = rng.standard_normal(y.shape)
        h = pf(pf(h, 'high', 900, 1), 'low', 11000, 2)
        h *= 10 ** (hiss_db / 20) / h.std()
        y = y + h
    return y


def sampler_grit(x, rate=32000, bits=12, mix=1.0):
    """The old sampler a break went through: lower rate and word length."""
    n = x.shape[1]
    from fractions import Fraction
    fr = Fraction(rate, SR)
    peak = np.abs(x).max() + 1e-12
    z = np.concatenate([x, x, x], axis=1) / peak
    d = resample_poly(z, fr.numerator, fr.denominator, axis=1)
    q = 2 ** (bits - 1)
    d = np.round(d * q) / q
    u = resample_poly(d, fr.denominator, fr.numerator, axis=1)[:, n:2 * n] * peak
    return mix * u + (1 - mix) * x


def mono_bass(x, f=140):
    """The stereo difference is removed below f and faded in up to 1.4 f, on the loop's own spectrum (circular)."""
    mid, side = (x[0] + x[1]) / 2, (x[0] - x[1]) / 2
    spec = np.fft.rfft(side)
    fr = np.fft.rfftfreq(len(side), 1 / SR)
    spec *= 0.5 - 0.5 * np.cos(np.pi * np.clip((fr - f) / (0.4 * f), 0, 1))
    side = np.fft.irfft(spec, len(side))
    return np.stack([mid + side, mid - side])


def split(x, f):
    """Circular linear-phase crossover: (low, high) with low + high == x. Flat below 0.75 f, gone above 1.5 f."""
    n = x.shape[-1]
    spec = np.fft.rfft(x, axis=-1)
    fr = np.fft.rfftfreq(n, 1 / SR)
    w = 0.5 + 0.5 * np.cos(np.pi * np.clip((fr - 0.75 * f) / (0.75 * f), 0, 1))
    lo = np.fft.irfft(spec * w, n, axis=-1)
    return lo, x - lo


def coherent(st, f):
    """Stereo signal from two decorrelated sources (two room microphones): below f both channels carry the first one."""
    lo, hi = split(st, f)
    return np.stack([lo[0] + hi[0], lo[0] + hi[1]])


def side_shape(x, mid_width=0.6, high_width=0.75, f_mono=140, f_high=1600):
    """Width per frequency, the mono sum stays untouched: none below f_mono, mid_width in the body of the drums,
    high_width for the cymbals."""
    mid, side = (x[0] + x[1]) / 2, (x[0] - x[1]) / 2
    spec = np.fft.rfft(side)
    fr = np.fft.rfftfreq(len(side), 1 / SR)
    ramp = lambda a, b: 0.5 - 0.5 * np.cos(np.pi * np.clip((fr - a) / (b - a), 0, 1))
    g = ramp(f_mono, 1.4 * f_mono) * (mid_width + (high_width - mid_width) * ramp(f_high, 1.6 * f_high))
    side = np.fft.irfft(spec * g, len(side))
    return np.stack([mid + side, mid - side])


# BS.1770 loudness of a short loop (K weighting, 400 ms blocks, absolute and relative gate)
def lufs(x):
    z = np.concatenate([x, x, x], axis=1)
    z = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585], z, axis=1)
    z = lfilter([1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621], z, axis=1)[:, x.shape[1]:]
    b, h = int(0.4 * SR), int(0.1 * SR)
    p = np.array([(z[:, i:i + b] ** 2).mean(axis=1).sum() for i in range(0, z.shape[1] - b + 1, h)])
    l = -0.691 + 10 * np.log10(p + 1e-12)
    g = p[l > -70]
    rel = -0.691 + 10 * np.log10(g.mean()) - 10
    g = p[(l > -70) & (l > rel)]
    return -0.691 + 10 * np.log10(g.mean())


def limit(y, ceil, look_ms=2.0, release_ms=55):
    """Look-ahead peak limiter over the looped signal."""
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    n = y.shape[1]
    z = np.concatenate([y, y, y], axis=1)
    need = np.minimum(1.0, ceil / (np.abs(z).max(axis=0) + 1e-12))
    w = max(3, int(look_ms / 1000 * SR))
    held = minimum_filter1d(need, 2 * w + 1)
    r = np.exp(-1 / (release_ms / 1000 * SR))
    g = held.tolist()
    e = 1.0
    for i, v in enumerate(g):
        e = v if v < e else r * e + (1 - r) * v
        g[i] = e
    g = uniform_filter1d(np.array(g), w)
    return (z * g)[:, n:2 * n]


def finish(x, target_lufs, peak_db=-3.0, width=None):
    """Limiter plus a gentle soft knee, driven as far as the common loudness needs; sample peak exactly at peak_db."""
    ceil = 10 ** (peak_db / 20)
    x = x / (np.abs(x).max() + 1e-12)

    def run(g):
        y = limit(x * g, 1.12)

        def sc(z, k=0.7):
            a = np.abs(z)
            return np.where(a <= k, z, np.sign(z) * (k + (1 - k) * np.tanh((a - k) / (1 - k))))
        y = oversampled(y, sc)
        y = side_shape(y, **(width or {}))
        return y * (ceil / np.abs(y).max())
    lo, hi = 0.5, 14.0
    for _ in range(14):
        g = np.sqrt(lo * hi)
        y = run(g)
        if lufs(y) < target_lufs:
            lo = g
        else:
            hi = g
    return y, g
