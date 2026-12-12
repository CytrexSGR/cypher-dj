//! Jitter / shimmer (appended after klemme): 1/f-correlated slow pitch drift (cents) and amplitude drift (dB) for pads, leads and voices. Each of the two
//! curves is a sum of `OKTAVEN` value-noise bands whose rates fall by a factor of two from band to band (`rate` Hz for the fastest, `rate`
//! / 32 for the slowest). Every band is a smoothstep glide between random targets in -1..1, so each band is bounded and has zero slope at
//! its targets; with equal weight per octave the sum has roughly equal power in every octave, which is a 1/f power spectrum from
//! `rate` / 32 up to about `rate` / 8 (above that the fast bands roll off steeper; measured slope -1.06 in the test): slow wander dominates, small fast flutter rides on it, the way a real instrument or voice sits not quite still.
//! The sum is divided by sqrt(`OKTAVEN`) and clamped to -1..1, so the curve never leaves the depth: `ct` and `db` are hard limits.
//! The pitch and the amplitude curve are independent (own random streams). The seed is `saat` plus the voice number, so the same graph
//! always plays the same and no two voices drift in step. Outputs: `cent` and `dezibel` (the curves times the depths), `ratio` (a
//! frequency factor 2^(cent/1200) to multiply onto a `hz`) and `gain` (a linear factor 10^(dezibel/20) to multiply onto a signal).
//! No allocation, no locks, no panics; a non-finite input counts as its default.

/// number of octave bands of one curve
pub const OKTAVEN: usize = 6;
/// default and limits of `rate` (Hz of the fastest band)
pub const RATE: f32 = 1.0;
pub const MIN_RATE: f32 = 0.01;
pub const MAX_RATE: f32 = 20.0;
/// default and upper limit of the pitch depth in cents
pub const CT: f32 = 8.0;
pub const MAX_CT: f32 = 100.0;
/// default and upper limit of the amplitude depth in dB
pub const DB: f32 = 1.0;
pub const MAX_DB: f32 = 12.0;

/// 1 / sqrt(OKTAVEN): keeps the standard deviation of the sum at about the one of a single band
const NORM: f32 = 0.408_248_3;
/// log2(10) / 20: 10^(db/20) = 2^(db * DB_ZU_LOG2)
const DB_ZU_LOG2: f32 = 0.166_096_4;

#[inline]
fn mische(mut x: u32) -> u32 {
    x = x.wrapping_add(0x9E37_79B9);
    x = (x ^ (x >> 16)).wrapping_mul(0x85EB_CA6B);
    x = (x ^ (x >> 13)).wrapping_mul(0xC2B2_AE35);
    x ^ (x >> 16)
}

/// uniform in -1..1 (exclusive of +1)
#[inline]
fn gleichmaessig(x: u32) -> f32 { (x >> 8) as f32 * (2.0 / 16_777_216.0) - 1.0 }

#[derive(Clone, Copy, Debug)]
struct Band {
    zufall: u32,
    phase: f64,
    von: f32,
    nach: f32,
}

/// one 1/f curve in -1..1
#[derive(Clone, Copy, Debug)]
struct Kurve {
    b: [Band; OKTAVEN],
}

impl Kurve {
    fn neu(basis: u32) -> Self {
        let mut b = [Band { zufall: 0, phase: 0.0, von: 0.0, nach: 0.0 }; OKTAVEN];
        for (k, band) in b.iter_mut().enumerate() {
            let mut z = mische(basis ^ mische((k as u32 + 1).wrapping_mul(0x2545_F491)));
            let mut ziehe = || { z = mische(z); gleichmaessig(z) };
            let (von, nach) = (ziehe(), ziehe());
            let phase = ((ziehe() + 1.0) * 0.5) as f64;
            *band = Band { zufall: z, phase, von, nach };
        }
        Self { b }
    }

    #[inline]
    fn prozess(&mut self, rate: f64, sr: f64) -> f32 {
        let mut summe = 0.0f32;
        let mut schritt = rate / sr; // halves from band to band; f64 because the slowest band at 0.0003 Hz would stall an f32 sum
        for band in self.b.iter_mut() {
            band.phase += schritt;
            if band.phase >= 1.0 {
                band.phase -= band.phase.floor();
                band.von = band.nach;
                band.zufall = mische(band.zufall);
                band.nach = gleichmaessig(band.zufall);
            }
            let t = band.phase as f32;
            summe += band.von + (band.nach - band.von) * (t * t * (3.0 - 2.0 * t));
            schritt *= 0.5;
        }
        (summe * NORM).clamp(-1.0, 1.0)
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Jitter {
    ton: Kurve,
    laut: Kurve,
}

impl Jitter {
    pub fn neu(stimme: usize, saat: u32) -> Self {
        let basis = mische(saat ^ mische((stimme as u32).wrapping_mul(0x27D4_EB2F).wrapping_add(0x1656_67B1)));
        Self { ton: Kurve::neu(basis ^ 0x7E57_1111), laut: Kurve::neu(basis ^ 0xA3F0_2222) }
    }

    /// One sample: (`cent`, `dezibel`, `ratio`, `gain`). `rate` in Hz (0.01..20), `ct` 0..100 cents, `db` 0..12 dB; each is clamped,
    /// a non-finite value counts as its default.
    #[inline]
    pub fn prozess(&mut self, rate: f32, ct: f32, db: f32, sr: f32) -> (f32, f32, f32, f32) {
        let rate = if rate.is_finite() { rate.clamp(MIN_RATE, MAX_RATE) } else { RATE } as f64;
        let ct = if ct.is_finite() { ct.clamp(0.0, MAX_CT) } else { CT };
        let db = if db.is_finite() { db.clamp(0.0, MAX_DB) } else { DB };
        let cent = self.ton.prozess(rate, sr as f64) * ct;
        let dezibel = self.laut.prozess(rate, sr as f64) * db;
        (cent, dezibel, (cent * (1.0 / 1200.0)).exp2(), (dezibel * DB_ZU_LOG2).exp2())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SR: f32 = 48_000.0;

    fn lauf(stimme: usize, saat: u32, rate: f32, ct: f32, db: f32, n: usize) -> Vec<(f32, f32, f32, f32)> {
        let mut j = Jitter::neu(stimme, saat);
        (0..n).map(|_| j.prozess(rate, ct, db, SR)).collect()
    }

    /// Power spectrum by Welch averaging: Hann windows of `len` samples, hop len/2, real FFT.
    fn welch(x: &[f32], len: usize) -> Vec<f64> {
        let mut plan = realfft::RealFftPlanner::<f32>::new();
        let fft = plan.plan_fft_forward(len);
        let fenster: Vec<f32> = (0..len).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / len as f32).cos()).collect();
        let mut summe = vec![0.0f64; len / 2 + 1];
        let mut zahl = 0usize;
        let mut start = 0;
        while start + len <= x.len() {
            let mittel = x[start..start + len].iter().sum::<f32>() / len as f32;
            let mut ein: Vec<f32> = (0..len).map(|i| (x[start + i] - mittel) * fenster[i]).collect();
            let mut aus = fft.make_output_vec();
            fft.process(&mut ein, &mut aus).unwrap();
            for (s, c) in summe.iter_mut().zip(&aus) { *s += (c.re * c.re + c.im * c.im) as f64; }
            zahl += 1;
            start += len / 2;
        }
        summe.iter().map(|s| s / zahl as f64).collect()
    }

    /// Least-squares slope of log10 power against log10 frequency over the bins in f_lo..f_hi (Hz); the points are spread evenly in log
    /// frequency (one bin per fraction of an octave) so the dense high bins do not outweigh the sparse low ones.
    fn steigung(p: &[f64], bin_hz: f64, f_lo: f64, f_hi: f64) -> f64 {
        let (mut xs, mut ys) = (Vec::new(), Vec::new());
        let mut f = f_lo;
        while f < f_hi {
            let (a, b) = ((f / bin_hz).round() as usize, ((f * 1.1) / bin_hz).round() as usize);
            let b = b.max(a + 1);
            let m = p[a..b].iter().sum::<f64>() / (b - a) as f64;
            xs.push(((f * 1.05).log10()) as f64);
            ys.push(m.log10());
            f *= 1.1;
        }
        let n = xs.len() as f64;
        let (mx, my) = (xs.iter().sum::<f64>() / n, ys.iter().sum::<f64>() / n);
        xs.iter().zip(&ys).map(|(x, y)| (x - mx) * (y - my)).sum::<f64>() / xs.iter().map(|x| (x - mx) * (x - mx)).sum::<f64>()
    }

    #[test]
    fn spectrum_slope_is_about_one_over_f() {
        // rate 16 Hz: bands at 16, 8, 4, 2, 1, 0.5 Hz. The 1/f part of the spectrum runs from the slowest band (0.5 Hz) up to about rate / 8
        // (2 Hz); above that the smoothstep roll-off of the fast bands makes it steeper, below it flattens. Measured there, on both curves,
        // eight seeds, 2^21 samples (44 s at 48 kHz) decimated by 16 so the low bins resolve. One run scatters (about -0.7 .. -1.6), the mean
        // of sixteen must sit near -1.
        let n = 1 << 21;
        let mut steigungen = Vec::new();
        for saat in 1u32..=8 {
            let l = lauf(0, saat, 16.0, 100.0, 12.0, n);
            for kurve in [l.iter().map(|t| t.0).collect::<Vec<f32>>(), l.iter().map(|t| t.1).collect::<Vec<f32>>()] {
                let dez: Vec<f32> = kurve.chunks(16).map(|c| c.iter().sum::<f32>() / 16.0).collect();
                let len = 1 << 14;
                let p = welch(&dez, len);
                let s = steigung(&p, (SR as f64 / 16.0) / len as f64, 0.5, 2.0);
                assert!((-1.9..=-0.4).contains(&s), "seed {saat}: log-log slope {s:.2}, expected about -1");
                steigungen.push(s);
            }
        }
        let mittel = steigungen.iter().sum::<f64>() / steigungen.len() as f64;
        assert!((-1.3..=-0.8).contains(&mittel), "mean log-log slope {mittel:.2}, expected about -1");
    }

    #[test]
    fn white_control_has_a_flat_slope() {
        // positive control for the slope measurement: white noise through the same estimator must read about 0, not -1
        let mut z = 12345u32;
        let x: Vec<f32> = (0..(1 << 17)).map(|_| { z = mische(z); gleichmaessig(z) }).collect();
        let p = welch(&x, 1 << 12);
        let s = steigung(&p, SR as f64 / (1 << 12) as f64, 500.0, 5000.0);
        assert!(s.abs() < 0.3, "white noise slope {s:.2}");
    }

    #[test]
    fn curves_stay_inside_the_depth() {
        let l = lauf(2, 7, 20.0, 50.0, 6.0, 400_000);
        let (mut max_ct, mut max_db) = (0.0f32, 0.0f32);
        for &(c, d, r, g) in &l {
            assert!(c.is_finite() && d.is_finite() && r.is_finite() && g.is_finite());
            max_ct = max_ct.max(c.abs());
            max_db = max_db.max(d.abs());
            assert!((r - (c / 1200.0).exp2()).abs() < 1e-6 && (g - 10f32.powf(d / 20.0)).abs() < 1e-5 * g.max(1.0));
        }
        assert!(max_ct <= 50.0 && max_db <= 6.0, "peaks {max_ct} ct, {max_db} dB");
        assert!(max_ct > 10.0 && max_db > 1.2, "the curves must actually move: {max_ct} ct, {max_db} dB");
    }

    #[test]
    fn depth_zero_is_silent_and_factors_are_one() {
        for (c, d, r, g) in lauf(0, 1, 5.0, 0.0, 0.0, 10_000) {
            assert!(c == 0.0 && d == 0.0 && r == 1.0 && g == 1.0);
        }
    }

    #[test]
    fn deterministic_per_seed_and_voices_differ() {
        let a = lauf(3, 7, 3.0, 20.0, 3.0, 50_000);
        let b = lauf(3, 7, 3.0, 20.0, 3.0, 50_000);
        assert!(a.iter().zip(&b).all(|(x, y)| x.0.to_bits() == y.0.to_bits() && x.1.to_bits() == y.1.to_bits()), "same seed, same curve");
        let c = lauf(3, 8, 3.0, 20.0, 3.0, 50_000);
        let v = lauf(4, 7, 3.0, 20.0, 3.0, 50_000);
        assert!(a.iter().zip(&c).any(|(x, y)| x.0 != y.0), "another seed, another curve");
        assert!(a.iter().zip(&v).any(|(x, y)| x.0 != y.0), "another voice, another curve");
        // independence: correlation coefficient over a long fast run, so the slow bands also change many times
        let l = lauf(0, 7, 20.0, 1.0, 1.0, 4_000_000);
        let (mx, my) = (l.iter().map(|t| t.0 as f64).sum::<f64>() / l.len() as f64, l.iter().map(|t| t.1 as f64).sum::<f64>() / l.len() as f64);
        let (mut sxy, mut sxx, mut syy) = (0.0f64, 0.0f64, 0.0f64);
        for t in &l { let (x, y) = (t.0 as f64 - mx, t.1 as f64 - my); sxy += x * y; sxx += x * x; syy += y * y; }
        let r = sxy / (sxx * syy).sqrt();
        assert!(r.abs() < 0.25, "pitch and amplitude curves should be independent, correlation {r}");
    }

    #[test]
    fn hostile_inputs_stay_finite_and_clamped() {
        let mut j = Jitter::neu(0, 0);
        for &(r, c, d) in &[(f32::NAN, f32::NAN, f32::NAN), (f32::INFINITY, 1e30, 1e30), (-5.0, -5.0, -5.0), (0.0, 0.0, 0.0)] {
            for _ in 0..2000 {
                let (ce, db, ra, ga) = j.prozess(r, c, d, SR);
                assert!(ce.is_finite() && db.is_finite() && ra.is_finite() && ga.is_finite());
                assert!(ce.abs() <= MAX_CT && db.abs() <= MAX_DB);
            }
        }
    }
}
