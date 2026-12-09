//! `multitap` block: a tapped delay with up to 64 taps, a spread and a taper, as one stereo sum point.
//!
//! One delay line per side (written with the summed input plus the feedback), `taps` read heads on both lines. Tap k (1..N) sits at
//! `laenge * (k/N)^(2^(2*spread))` (spread 0 even, > 0 bunched late, < 0 bunched early), so the last tap is always at `laenge`. Its
//! level is `2^(taper * 4 * (k/N - 0.5))`, normalised so the N levels sum to unity power: the wet signal of a mono impulse has the
//! same energy for 1, 8 or 64 taps. `breite` 1 sends the taps alternately hard left and hard right, 0 puts every tap in the centre
//! (constant power balance of the two lines).
//!
//! Click free by construction: every tap time glides behind two cascaded one-poles of `glatt` ms in total (so a moving `laenge`,
//! `spread` or a changed tap count never jumps a read head, and the speed of a head changes smoothly, not in a step) and is
//! limited to `GLEIT_MAX` samples per sample (a head never moves faster than a quarter of the playback speed, which bounds the pitch
//! bend of the echoes and of the feedback loop), and every tap level follows its target through two cascaded one-poles of
//! `PEGEL_TAU_S` (30 ms each, about 150 ms to 90 %), so changing `taps` fades taps in and out with a smooth start and end. A linear
//! slew has a kink where it starts and ends, and a host that writes the knob once per block of 64 samples makes one such kink per
//! block of a sweep: with the hearing report's click filter (a zero-phase 4th-order high-pass at 3 kHz) the linear 150 ms slew left a
//! sweep of the Taps knob at -73 dBFS (written per sample) and -66 dBFS (per block of 64), against a click limit of -70 dBFS; the
//! two-stage fade leaves it below -95 dBFS for both. A fading tap is switched off when both stages are below `PEGEL_AUS` (a step of -100 dB);
//! a tap whose level and target are both 0 is skipped; its time snaps to the target when it wakes up. After a reset the first call
//! starts every tap at its target (no ramp-in), so the first impulse is heard at full level, and a tap count that stays put keeps its
//! levels bit-exactly.
//!
//! The feedback head reads both lines at `laenge` (where the last tap sits) at unity level and feeds `fb` of it back to the line
//! inputs; `fb` is clamped to 0.95, and everything written to a line is clamped to +-4 with non-finite values as 0 and denormals
//! flushed, as in `leitung.rs`. `Leitung` itself is not used because it writes and reads in one call and a tap needs many reads
//! per write; the read is the same cubic Lagrange (`chorus::lagrange4`), and the delay is read before the write as in `echo.rs`.
//! All buffers and tables are allocated in `neu`; `prozess` does not allocate.
use crate::chorus::lagrange4;

/// most taps
pub const TAPS_MAX: usize = 64;
/// shortest delay of a tap in samples (cubic Lagrange needs at least 2)
const MIN_SAMPLES: f64 = 2.0;
/// shortest `laenge` in ms
pub const LAENGE_MIN_MS: f32 = 10.0;
/// hard upper clamp of `max` in ms
pub const MAX_MS: f32 = 10_000.0;
/// largest feedback
pub const FB_MAX: f32 = 0.95;
/// write clamp of the lines (+12 dBFS), as `leitung::GRENZE`
const GRENZE: f32 = 4.0;
/// below this a written value is 0
const NULL: f32 = 1e-30;
/// time constant of each of the two cascaded one-poles that fade a tap level in and out, in seconds (about 150 ms to 90 %)
const PEGEL_TAU_S: f64 = 0.030;
/// a fading tap whose level is below this in both stages is switched off (-100 dB re the unit-power level of a single tap)
const PEGEL_AUS: f32 = 1e-5;
/// fastest move of a tap time or of the feedback head in samples per sample (0.25: the echoes bend by a quarter at most)
const GLEIT_MAX: f64 = 0.25;

pub struct Multitap {
    buf: [Vec<f32>; 2],
    maske: usize,
    pos: usize,
    je_ms: f64,
    max_samples: f64,
    k_glatt: f64,
    /// pole of each of the two level smoothing stages (time constant `PEGEL_TAU_S`)
    k_pegel: f32,
    /// delay of each tap in samples: first glide stage and the final, speed limited one
    zeit_a: [f64; TAPS_MAX],
    zeit: [f64; TAPS_MAX],
    /// current and target level of each tap (`pegel_a` is the first smoothing stage, `pegel` the second, the one that is heard)
    pegel_a: [f32; TAPS_MAX],
    pegel: [f32; TAPS_MAX],
    ziel: [f32; TAPS_MAX],
    /// target position `(k/N)^p` of each tap, valid for the cached `taps`, `spread`
    lage: [f64; TAPS_MAX],
    /// gain of each tap on the left and right line (fixed by `breite`)
    seite: [(f32, f32); TAPS_MAX],
    /// cache keys of `lage` and `ziel`: tap count (0 = invalid), spread and taper bits
    n_alt: usize,
    spread_alt: u32,
    taper_alt: u32,
    /// delay of the feedback head: first glide stage and the final one
    fb_zeit_a: f64,
    fb_zeit: f64,
    erst: bool,
    spitze: crate::spitze::Spitze,
}

impl Multitap {
    /// `max_ms` the longest `laenge` (clamped to 10..10000), `glatt_ms` 0 = unsmoothed, `breite` 0..1
    pub fn neu(sr: f32, max_ms: f32, glatt_ms: f32, breite: f32) -> Self {
        let je_ms = sr as f64 / 1000.0;
        let max_ms = if max_ms.is_finite() { max_ms.clamp(LAENGE_MIN_MS, MAX_MS) } else { LAENGE_MIN_MS };
        let max_samples = (max_ms as f64 * je_ms).floor();
        let laenge = (max_samples as usize + 8).next_power_of_two();
        let k_glatt = if glatt_ms > 0.0 { 1.0 - (-1.0 / (glatt_ms as f64 * je_ms)).exp() } else { 1.0 };
        let b = if breite.is_finite() { breite.clamp(0.0, 1.0) as f64 } else { 1.0 };
        let rund = |v: f64| if v.abs() < 1e-7 { 0.0 } else { v as f32 };
        let seite = std::array::from_fn(|k| {
            let p = if k % 2 == 0 { -b } else { b }; // tap 1 (index 0) left
            let w = (p + 1.0) * std::f64::consts::FRAC_PI_4;
            (rund(w.cos()), rund(w.sin()))
        });
        Multitap {
            buf: [vec![0.0; laenge], vec![0.0; laenge]],
            maske: laenge - 1,
            pos: 0,
            je_ms,
            max_samples,
            k_glatt,
            k_pegel: (1.0 - (-1.0 / (PEGEL_TAU_S * sr as f64)).exp()) as f32,
            zeit_a: [0.0; TAPS_MAX],
            zeit: [0.0; TAPS_MAX],
            pegel_a: [0.0; TAPS_MAX],
            pegel: [0.0; TAPS_MAX],
            ziel: [0.0; TAPS_MAX],
            lage: [0.0; TAPS_MAX],
            seite,
            n_alt: 0,
            spread_alt: 0,
            taper_alt: 0,
            fb_zeit_a: 0.0,
            fb_zeit: 0.0,
            erst: true,
            spitze: Default::default(),
        }
    }

    /// One step of the two-stage glide: `a` follows `ziel` (one-pole), `z` follows `a` (one-pole) at most `GLEIT_MAX` per sample
    #[inline]
    fn gleite(&self, a: &mut f64, z: &mut f64, ziel: f64) {
        let k = (2.0 * self.k_glatt).min(1.0);
        *a += k * (ziel - *a);
        *z += (k * (*a - *z)).clamp(-GLEIT_MAX, GLEIT_MAX);
    }

    /// Recomputes tap positions and target levels for `n` taps (called only when `n`, `spread` or `taper` changed)
    fn tabellen(&mut self, n: usize, spread: f32, taper: f32) {
        let p = ((2.0 * spread as f64).exp2()).max(1e-6);
        let a = |k: usize| (taper as f64 * 4.0 * (k as f64 / n as f64 - 0.5)).exp2();
        let norm = (1..=n).map(|k| a(k) * a(k)).sum::<f64>().sqrt();
        for k in 0..TAPS_MAX {
            if k < n {
                let x = (k + 1) as f64 / n as f64;
                self.lage[k] = x.powf(p);
                self.ziel[k] = (a(k + 1) / norm) as f32;
            } else {
                self.ziel[k] = 0.0;
            }
        }
        self.n_alt = n;
        self.spread_alt = spread.to_bits();
        self.taper_alt = taper.to_bits();
    }

    #[inline]
    fn schreibe(x: f32) -> f32 {
        let x = if x.is_finite() { x.clamp(-GRENZE, GRENZE) } else { 0.0 };
        if x.abs() < NULL { 0.0 } else { x }
    }

    /// One sample: (left, right) = dry + mix * wet. `taps` is rounded to 1..64, `laenge` in ms (10..max), `spread` and `taper` -1..1,
    /// `fb` 0..0.95, `mix` 0..1; non-finite values count as the neutral one (1 tap, `max`, 0, 0, 0, 0).
    #[inline]
    #[allow(clippy::too_many_arguments)]
    pub fn prozess(&mut self, l: f32, r: f32, taps: f32, laenge_ms: f32, spread: f32, taper: f32, fb: f32, mix: f32) -> (f32, f32) {
        let (l, r) = (if l.is_finite() { l } else { 0.0 }, if r.is_finite() { r } else { 0.0 });
        let n = if taps.is_nan() { 1 } else { (taps.round() as isize).clamp(1, TAPS_MAX as isize) as usize };
        let laenge_s = if laenge_ms.is_nan() { self.max_samples } else { (laenge_ms.clamp(LAENGE_MIN_MS, MAX_MS) as f64 * self.je_ms).min(self.max_samples) };
        let laenge_s = laenge_s.max(MIN_SAMPLES);
        let clamp1 = |v: f32| if v.is_nan() { 0.0 } else { v.clamp(-1.0, 1.0) };
        let (spread, taper) = (clamp1(spread), clamp1(taper));
        let fb = if fb.is_nan() { 0.0 } else { fb.clamp(0.0, FB_MAX) };
        let mix = if mix.is_nan() { 0.0 } else { mix.clamp(0.0, 1.0) };
        if n != self.n_alt || spread.to_bits() != self.spread_alt || taper.to_bits() != self.taper_alt {
            self.tabellen(n, spread, taper);
        }
        let erst = self.erst;
        if erst {
            self.fb_zeit = laenge_s;
            self.fb_zeit_a = laenge_s;
            self.pegel_a = self.ziel;
            self.pegel = self.ziel;
            self.erst = false;
        }
        let (mut wl, mut wr) = (0.0f32, 0.0f32);
        for k in 0..TAPS_MAX {
            let ziel = self.ziel[k];
            if self.pegel[k] == 0.0 && ziel == 0.0 {
                continue;
            }
            let t = (laenge_s * self.lage[k]).clamp(MIN_SAMPLES, self.max_samples);
            // a fresh tap, or the very first sample, starts at its target; a running one glides
            if erst || self.pegel[k] == 0.0 {
                self.zeit[k] = t;
                self.zeit_a[k] = t;
            } else {
                let (mut a, mut z) = (self.zeit_a[k], self.zeit[k]);
                self.gleite(&mut a, &mut z, t);
                (self.zeit_a[k], self.zeit[k]) = (a, z);
            }
            self.pegel_a[k] += self.k_pegel * (ziel - self.pegel_a[k]);
            self.pegel[k] += self.k_pegel * (self.pegel_a[k] - self.pegel[k]);
            if ziel == 0.0 && self.pegel_a[k] < PEGEL_AUS && self.pegel[k] < PEGEL_AUS {
                (self.pegel_a[k], self.pegel[k]) = (0.0, 0.0);
            }
            let (gl, gr) = self.seite[k];
            let v = self.zeit[k].clamp(MIN_SAMPLES, self.max_samples) - 1.0; // w[n - T] lies T - 1 before the last written w[n - 1]
            if gl != 0.0 {
                wl += self.pegel[k] * gl * lagrange4(&self.buf[0], self.maske, self.pos, v);
            }
            if gr != 0.0 {
                wr += self.pegel[k] * gr * lagrange4(&self.buf[1], self.maske, self.pos, v);
            }
        }
        let (mut a, mut z) = (self.fb_zeit_a, self.fb_zeit);
        self.gleite(&mut a, &mut z, laenge_s);
        (self.fb_zeit_a, self.fb_zeit) = (a, z);
        let v = self.fb_zeit.clamp(MIN_SAMPLES, self.max_samples) - 1.0;
        let (fl, fr) = (lagrange4(&self.buf[0], self.maske, self.pos, v), lagrange4(&self.buf[1], self.maske, self.pos, v));
        self.pos = (self.pos + 1) & self.maske;
        let (wl_, wr_) = (Self::schreibe(l + fb * fl), Self::schreibe(r + fb * fr));
        self.spitze.merke(wl_);
        self.spitze.merke(wr_);
        self.buf[0][self.pos] = wl_;
        self.buf[1][self.pos] = wr_;
        (l + mix * wl, r + mix * wr)
    }

    /// After a sleep: tap times, levels and the feedback head start at their targets (no glide from the values of before the sleep)
    pub fn nach_schlaf(&mut self) {
        self.erst = true;
    }

    pub fn zuruecksetzen(&mut self) {
        self.buf.iter_mut().for_each(|b| b.iter_mut().for_each(|v| *v = 0.0));
        self.pos = 0;
        self.zeit_a = [0.0; TAPS_MAX];
        self.zeit = [0.0; TAPS_MAX];
        self.pegel_a = [0.0; TAPS_MAX];
        self.pegel = [0.0; TAPS_MAX];
        self.ziel = [0.0; TAPS_MAX];
        self.lage = [0.0; TAPS_MAX];
        self.n_alt = 0;
        self.spread_alt = 0;
        self.taper_alt = 0;
        self.fb_zeit_a = 0.0;
        self.fb_zeit = 0.0;
        self.erst = true;
    }
}

impl crate::spitze::Gedaechtnis for Multitap {
    fn spitze_nehmen(&mut self) -> f32 { self.spitze.nehmen() }
    fn spitze_zaehle(&mut self, ja: bool) { self.spitze.zaehle(ja) }
    fn spitze_schalte(&mut self, an: bool) { self.spitze.schalte(an) }
}
