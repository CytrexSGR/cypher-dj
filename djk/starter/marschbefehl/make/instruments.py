"""Synthesised drum kit: every hit is computed (modal membranes and plates plus noise), no recordings.
An instrument's identity (its mode frequencies) is fixed per kit; every hit draws new excitation amplitudes,
phases, contact time and a slight detune, so no two hits are the same."""
import numpy as np
from scipy.signal import butter, sosfilt, lfilter
from scipy.special import jv

SR = 48000
_sos = {}


def sos(kind, f, order=2):
    k = (kind, tuple(np.atleast_1d(f)), order)
    if k not in _sos:
        _sos[k] = butter(order, f, kind, fs=SR, output='sos')
    return _sos[k]


def filt(x, kind, f, order=2):
    return sosfilt(sos(kind, f, order), x)


def modes(n, freqs, amps, taus, phases, bend=0.0, bend_tau=0.015):
    """Sum of decaying partials. bend: relative pitch rise at the strike that relaxes with bend_tau."""
    out = np.zeros(n)
    t = np.arange(n) / SR
    warp = t + bend * bend_tau * (1 - np.exp(-t / bend_tau))
    for f, a, tau, p in zip(freqs, amps, taus, phases):
        if f >= SR * 0.45 or a == 0:
            continue
        m = min(n, int(tau * 8.5 * SR) + 1)
        out[:m] += a * np.exp(-t[:m] / tau) * np.sin(2 * np.pi * f * warp[:m] + p)
    return out


def rise(n, ms):
    t = np.arange(n) / SR
    return 1 - np.exp(-t / (ms / 1000 / 3))


def env_exp(n, attack_ms, tau):
    return rise(n, attack_ms) * np.exp(-np.arange(n) / SR / tau)


# Bessel zeros of an ideal circular membrane: (order m, zero alpha)
MEMBRANE = [(0, 2.405), (1, 3.832), (2, 5.136), (0, 5.520), (3, 6.380), (1, 7.016), (4, 7.588), (2, 8.417),
            (0, 8.654), (5, 8.771), (3, 9.761), (6, 9.936), (1, 10.173), (4, 11.065), (2, 11.620), (0, 11.792)]


def membrane_weights(r, rng, spread):
    """Excitation of each mode for a strike at relative radius r (0 centre, 1 rim)."""
    w = np.array([abs(jv(m, a * r)) / (a / 2.405) ** 0.55 for m, a in MEMBRANE])
    return w * np.exp(rng.normal(0, spread, len(w)))


class Snare:
    def __init__(self, seed, f0=196, ring=0.11, wire_tau=0.15, wire_lo=1500, wire_hi=10500, wire=1.0,
                 body=1.0, crack=1.0, shell=1.0):
        r = np.random.default_rng(seed)
        self.f0, self.ring, self.wire_tau, self.wire, self.body, self.crack = f0, ring, wire_tau, wire, body, crack
        self.wire_lo, self.wire_hi = wire_lo, wire_hi
        self.shell_gain = shell
        ratios = np.array([a / 2.405 for _, a in MEMBRANE])
        ratios[1:] *= r.normal(0.985, 0.012, len(ratios) - 1)       # air loading
        self.ratios = ratios
        self.shell = np.array([438, 812, 1190, 1730, 2610]) * r.normal(1, 0.04, 5)
        self.peaks = [r.uniform(2400, 3200), r.uniform(4300, 5600), r.uniform(6800, 8200)]

    def hit(self, v, rng, rim=False, strike=None):
        n = int(0.55 * SR)
        r = strike if strike is not None else float(np.clip(rng.normal(0.36 if v > 0.45 else 0.6, 0.15), 0.05, 0.88))
        f = self.f0 * self.ratios * rng.normal(1, 0.006) * rng.normal(1, 0.003, len(self.ratios))
        fc = 700 + 5200 * v ** 1.6
        amp = membrane_weights(r, rng, 0.32) / (1 + (f / fc) ** 2)
        amp[1:] *= 0.5 if v > 0.4 else 0.2
        tau = self.ring * (f / self.f0) ** -1.0 * (0.75 + 0.3 * v)
        head = modes(n, f, amp, tau, rng.uniform(-0.35, 0.35, len(f)), bend=0.02 + 0.14 * v ** 2)
        head *= rise(n, 1.6 - 1.2 * v)
        # resonant head: couples in a little later and lower in level
        fr = self.f0 * 1.71 * rng.normal(1, 0.003)
        reso = modes(n, [fr, fr * 1.58, fr * 2.11], [0.55, 0.26, 0.12], [0.09, 0.06, 0.038], rng.uniform(0, 6.28, 3))
        reso *= rise(n, 4) * min(1.0, 0.3 + v)
        # snare wires: noise slapped by the bottom head
        noise = rng.standard_normal(n)
        nz = filt(noise, 'bandpass', [self.wire_lo, self.wire_hi], 2)
        for p, g in zip(self.peaks, (0.55, 0.5, 0.25)):
            nz = nz + g * filt(noise, 'bandpass', [p * 0.88, p * 1.14], 1)
        nz = filt(nz, 'lowpass', 2400 + 5000 * v * rng.normal(1, 0.1), 2)
        hits = (rng.random(n) < 1400 / SR) * rng.exponential(1, n)
        grain = lfilter([1.0], [1.0, -np.exp(-1 / (0.0007 * SR))], hits)
        nz = nz * (0.3 + 0.7 * grain / (grain.mean() + 1e-9))
        t = np.arange(n) / SR
        slap = 0.55 + 0.9 * np.maximum(0, np.sin(2 * np.pi * fr * t + rng.uniform(0, 6.28))) ** 2 * np.exp(-t / 0.09) \
            + 0.45 * (1 - np.exp(-t / 0.09))
        tau_w = self.wire_tau * (0.45 + 0.6 * v) * rng.normal(1, 0.2)
        wires = nz * slap * (0.6 * np.exp(-t / (tau_w * 0.5)) + 0.4 * np.exp(-t / (tau_w * 1.3))) * rise(n, 3.5 - 2.3 * v)
        # stick
        ns = int(0.012 * SR)
        stick = np.zeros(n)
        stick[:ns] = filt(rng.standard_normal(ns), 'bandpass', [1400, 4200 + 7000 * v], 1) * env_exp(ns, 0.15, 0.0014 + 0.0008 * (1 - v))
        out = self.body * head * 0.95 + reso * 0.45 + self.wire * wires * (0.45 + 0.18 * v) + self.crack * stick * (0.2 + 0.7 * v)
        if rim:
            fs = self.shell * rng.normal(1, 0.003, 5)
            out += modes(n, fs, np.array([0.24, 0.07, 0.11, 0.12, 0.09]) * np.exp(rng.normal(0, 0.15, 5)),
                         [0.028, 0.02, 0.016, 0.012, 0.008], rng.uniform(-0.3, 0.3, 5)) * rise(n, 0.3) * self.shell_gain
            out[:ns] += 0.9 * stick[:ns]
        return out * (v ** 1.45)

    def sidestick(self, v, rng):
        n = int(0.18 * SR)
        f = np.array([365, 530, 880, 1720, 2450, 3900]) * rng.normal(1, 0.004, 6) * (self.f0 / 200) ** 0.3
        a = 0.45 * np.array([0.35, 1.0, 0.35, 0.3, 0.25, 0.18]) * np.exp(rng.normal(0, 0.18, 6))
        o = modes(n, f, a, [0.022, 0.016, 0.012, 0.008, 0.006, 0.004], rng.uniform(-0.4, 0.4, 6)) * rise(n, 0.35)
        ns = int(0.008 * SR)
        o[:ns] += filt(rng.standard_normal(ns), 'bandpass', [900, 7000], 1) * env_exp(ns, 0.1, 0.0028) * 1.8
        return o * v ** 1.3 * 0.8


class Kick:
    def __init__(self, seed, f0=56, punch=2.6, ptau=0.022, decay=0.17, click=1.0, knock=1.0, drive=1.3):
        r = np.random.default_rng(seed)
        self.f0, self.punch, self.ptau, self.decay, self.click, self.knock, self.drive = f0, punch, ptau, decay, click, knock, drive
        self.shell = np.array([1.59, 2.14, 2.65, 3.6, 4.9]) * r.normal(1, 0.03, 5)

    def hit(self, v, rng, damp=1.0):
        n = int(0.65 * SR)
        t = np.arange(n) / SR
        f0 = self.f0 * rng.normal(1, 0.004)
        ptau = self.ptau * rng.normal(1, 0.05)
        sweep = f0 * (1 + 0.7 * (self.punch - 1) * (0.45 + 0.55 * v) * np.exp(-t / ptau))
        ph = 2 * np.pi * np.cumsum(sweep) / SR
        fund = 0.52 * np.sin(ph) * np.exp(-t / (self.decay * damp * rng.normal(1, 0.08))) * rise(n, 1.8)
        fs = f0 * self.shell
        skin = modes(n, fs, np.array([0.34, 0.24, 0.16, 0.09, 0.05]) * self.knock * np.exp(rng.normal(0, 0.2, 5)),
                     [0.06, 0.045, 0.03, 0.02, 0.014], rng.uniform(-0.3, 0.3, 5), bend=0.25 * v) * rise(n, 1.0)
        # the shell and the second head: the part of a real kick that sits between 100 and 180 Hz
        body = modes(n, [rng.normal(118, 2) * (f0 / 56) ** 0.4, rng.normal(167, 3) * (f0 / 56) ** 0.4], [0.62, 0.36],
                     [0.07 * damp, 0.045 * damp], rng.uniform(-0.3, 0.3, 2), bend=0.12 * v) * rise(n, 2.5)
        nk = int(0.09 * SR)
        skin_n = np.zeros(n)
        skin_n[:nk] = filt(rng.standard_normal(nk), 'bandpass', [180, 1400], 1) * env_exp(nk, 1.0, 0.014) * 0.35
        nc = int(0.02 * SR)
        beater = np.zeros(n)
        beater[:nc] = filt(rng.standard_normal(nc), 'bandpass', [900, 2500 + 3500 * v], 1) * env_exp(nc, 0.3, 0.0028)
        beater += modes(n, [1150 * rng.normal(1, 0.02), 2300 * rng.normal(1, 0.02)], [0.16, 0.07], [0.006, 0.004], [0, 0.5])
        o = fund + skin * (0.5 + 0.5 * v) + body * (0.6 + 0.4 * v) + skin_n * rng.normal(1, 0.2) + beater * 2.0 * self.click * (0.2 + 0.8 * v)
        o = np.tanh(o * self.drive) / np.tanh(self.drive)
        return o * v ** 1.2


class Tom:
    def __init__(self, seed, f0=110):
        self.f0 = f0
        r = np.random.default_rng(seed)
        self.ratios = np.array([a / 2.405 for _, a in MEMBRANE[:9]]) * r.normal(0.99, 0.01, 9)

    def hit(self, v, rng):
        n = int(0.7 * SR)
        f = self.f0 * self.ratios * rng.normal(1, 0.003)
        amp = membrane_weights(0.3, rng, 0.2)[:9] / (1 + (f / (500 + 2500 * v)) ** 2)
        o = modes(n, f, amp, 0.2 * (f / self.f0) ** -0.9, rng.uniform(-0.3, 0.3, 9), bend=0.06 + 0.16 * v, bend_tau=0.03)
        o *= rise(n, 1.5)
        ns = int(0.01 * SR)
        o[:ns] += filt(rng.standard_normal(ns), 'bandpass', [900, 4000], 1) * env_exp(ns, 0.2, 0.0018) * 0.5 * v
        return o * v ** 1.3


class Cymbal:
    """Plate: modes spread evenly over frequency (as on a real plate, so it reads as shimmer and not as a chord),
    summed once per decay band in a few variants; every stroke mixes two variants per band with its own weights,
    then adds the stick contact on top."""
    BANDS, VARIANTS = 10, 5
    N = 3 * SR

    def __init__(self, seed, count, lo, hi, tau_lo, tau_hi, noise=0.5, noise_tau=0.1, hp=300, bells=(),
                 stick=0.5, centre=6500, width=1.3):
        r = np.random.default_rng(seed)
        self.noise, self.noise_tau, self.hp, self.bells, self.stick, self.centre = noise, noise_tau, hp, bells, stick, centre
        nl = count // 5
        f = np.concatenate([np.exp(r.uniform(np.log(lo), np.log(2500), nl)), r.uniform(1800, hi, count - nl)])
        a = (np.exp(-0.5 * (np.log2(f / centre) / width) ** 2) + 0.1) * r.rayleigh(1, count)
        a /= np.sqrt(np.sum(a ** 2))
        edges = np.geomspace(lo * 0.99, hi * 1.01, self.BANDS + 1)
        self.fc = np.sqrt(edges[:-1] * edges[1:])
        x = np.log(self.fc / lo) / np.log(hi / lo)
        self.tau = tau_lo * (tau_hi / tau_lo) ** x
        self.table = np.zeros((self.BANDS, self.VARIANTS, self.N), dtype=np.float32)
        for b in range(self.BANDS):
            sel = (f >= edges[b]) & (f < edges[b + 1])
            if not sel.any():
                continue
            k = np.round(f[sel] * self.N / SR).astype(int)
            for v in range(self.VARIANTS):
                spec = np.zeros(self.N // 2 + 1, dtype=complex)
                np.add.at(spec, k, a[sel] * np.exp(r.normal(0, 0.5, sel.sum())) * np.exp(1j * r.uniform(0, 6.283, sel.sum())))
                self.table[b, v] = np.fft.irfft(spec, self.N) * self.N / 2

    def hit(self, v, rng, length=None, decay=1.0, bell=0.0, edge=0.0):
        longest = float(self.tau.max()) * decay
        n = int(min(length or 2.6, longest * 6 + 0.02) * SR)
        t = np.arange(n) / SR
        o = np.zeros(n)
        start = int(rng.integers(0, self.N - n))
        tip = rng.normal(0, 0.45)                # stick angle and place change from stroke to stroke
        for b in range(self.BANDS):
            i, j = rng.choice(self.VARIANTS, 2, replace=False)
            w = rng.uniform(0, np.pi / 2)
            bright = (self.fc[b] / self.centre) ** (0.6 * (v - 0.6) + 0.35 * (edge + tip)) * np.exp(rng.normal(0, 0.3))
            # energy moves upward after the strike: the high bands bloom a little later
            bloom = 0.0003 + 0.004 * min(1, self.fc[b] / 12000) * v
            env = np.exp(-t / (self.tau[b] * decay)) * (1 - np.exp(-t / bloom))
            seg = self.table[b, i, start:start + n] * np.cos(w) + self.table[b, j, start:start + n] * np.sin(w)
            o += seg * env * bright
        o *= 0.6
        nz = filt(rng.standard_normal(n), 'highpass', min(7000, self.centre * 0.7), 2)
        nz = filt(nz, 'lowpass', 8000 + 6000 * v, 1)
        o += nz * np.exp(-t / (self.noise_tau * decay * (0.6 + 0.6 * v))) * (1 - np.exp(-t / 0.0004)) * self.noise * 0.3
        # stick on metal: a short tick and a few damped mid modes, so every stroke is heard on top of the wash
        ns = min(n, int(0.02 * SR))
        tick = filt(rng.standard_normal(ns), 'bandpass', [2200, 7500], 1) * env_exp(ns, 0.1, 0.0009)
        tick += modes(ns, self.centre * np.array([0.42, 0.63, 0.88]) * rng.normal(1, 0.03, 3), [0.3, 0.22, 0.16],
                      [0.0035, 0.0028, 0.002], rng.uniform(-0.3, 0.3, 3))
        o[:ns] += tick * self.stick * (0.35 + v)
        for bf, ba, bt in self.bells:
            k = 1.0 + 3.0 * bell
            o += modes(n, [bf * rng.normal(1, 0.0015)], [ba * k * np.exp(rng.normal(0, 0.2))], [bt * decay], [rng.uniform(0, 1)])
        o = filt(filt(o, 'highpass', self.hp, 2), 'lowpass', 10500, 1)
        fade = min(n, int(0.05 * SR))
        o[-fade:] *= np.linspace(1, 0, fade)
        return o * v ** 1.35


def hat(seed, tone=1.0, noise=0.8):
    return Cymbal(seed, 900, 420 * tone, 14000, 0.3, 0.14, noise=noise * 0.4, noise_tau=0.06, hp=520 * tone,
                  stick=0.9, centre=5600 * tone, width=1.15)


def ride(seed, tone=1.0, bell=0.14, length=1.0):
    r = np.random.default_rng(seed + 9)
    bells = [(f * tone * r.normal(1, 0.03), a * bell * 0.2, t * length * 0.6) for f, a, t in
             ((622, 0.5, 1.1), (1046, 0.4, 0.9), (1710, 0.5, 0.7), (2890, 0.45, 0.55), (4180, 0.3, 0.4))]
    return Cymbal(seed, 1100, 330 * tone, 13500, 0.75 * length, 0.22 * length, noise=0.3, noise_tau=0.14,
                  hp=340, bells=bells, stick=1.2, centre=4800 * tone, width=1.35)


def crash(seed, tone=1.0):
    return Cymbal(seed, 1300, 280 * tone, 14000, 0.8, 0.28, noise=1.0, noise_tau=0.28, hp=380, stick=0.4,
                  centre=5200 * tone, width=1.5)
