//! `dichte` block: one-knob three-band compressor with saturation, a stereo sum point (`komp` convention). Input `menge` 0..1; `menge` 0 returns
//! the input bit for bit (spec 2.5).
//!
//! Signal path for `menge` > 0: both channels are split by one LR4 `Kreuz` each (200 Hz / 2.5 kHz, flat sum). Per band one feed-forward
//! compressor with a linked detector (peak of |L| and |R| of the band, one-pole follower with the band's attack and release) and one gain for
//! both channels. Static curve in dB: threshold `-6 - 30 menge`, ratio `1 + 3 menge`, hard knee, gain reduction `(level - threshold) (1 - 1/ratio)`.
//! Automatic make-up: half of the gain reduction the curve gives at a level of -18 dBFS. The band sum then passes a level match (output RMS
//! follows input RMS, 300 ms, clamped +-24 dB, L/R linked: the knob changes the density, not the loudness) and a `tanh` saturation with
//! drive `1 + 3 menge`, scaled to unit gain at an amplitude of 0.3, and a second, slower level match behind it (the saturation takes
//! level from loud signals; the gain is smoothed so that it does not pump).
//!
//! Every number below is a named constant, `// default [D16], not measured at a device`. States are f64 inside `Kreuz`; the envelopes are f32.
//! Leaving or entering `menge` 0 is a 10 ms crossfade between the input and the wet branch (weight `w`, like `dreiband`); the wet branch keeps
//! running while `w` falls. The input trackers (mean squares, peak) run in the bypass as well (a few operations), and the wet followers start
//! from them, so a fade-in does not begin with the make-up of an empty detector. `menge` 0 is bit-exact only while `w` is 0. Never panics,
//! never allocates.
use crate::kreuz::Kreuz;

/// default [D16], not measured at a device: split frequencies in Hz
pub const KANTE1_HZ: f32 = 200.0;
pub const KANTE2_HZ: f32 = 2500.0;
/// default [D16], not measured at a device: attack and release per band (low, mid, high) in seconds
const ATTACK_S: [f32; 3] = [0.010, 0.005, 0.002];
const RELEASE_S: [f32; 3] = [0.150, 0.100, 0.060];
/// default [D16], not measured at a device: threshold `SCHWELLE0_DB - SCHWELLE_SPANNE_DB * menge`
const SCHWELLE0_DB: f32 = -6.0;
const SCHWELLE_SPANNE_DB: f32 = 30.0;
/// default [D16], not measured at a device: ratio `1 + RATIO_SPANNE * menge`, saturation drive `1 + ANTRIEB_SPANNE * menge`
const RATIO_SPANNE: f32 = 3.0;
const ANTRIEB_SPANNE: f32 = 3.0;
/// default [D16], not measured at a device: the make-up is this fraction of the reduction at `MAKEUP_PEGEL_DB`
const MAKEUP_ANTEIL: f32 = 0.5;
const MAKEUP_PEGEL_DB: f32 = -18.0;

/// default [D16], not measured at a device: level match of the compressor stage, RMS followers on input and band sum (stereo linked),
/// time constant in seconds and the gain limit in dB
const ANGLEICH_S: f32 = 0.3;
const ANGLEICH_MAX_DB: f32 = 24.0;
/// the same limit as a linear factor (10^(24/20))
const ANGLEICH_MAX: f32 = 15.848_932;

/// default [D16], not measured at a device: the saturation is level-compensated to unit gain at this amplitude
const AUSGLEICH_REF: f32 = 0.3;
/// default [D16], not measured at a device: second level match behind the saturation: follower time constant, smoothing of its gain, limit
/// (factor 4 = +-12 dB). Slow on purpose: a fast match pumps with drum hits.
const NACH_S: f32 = 0.5;
const NACH_GLATT_S: f32 = 0.15;
const NACH_MAX: f32 = 4.0;
/// default [D16], not measured at a device: crossfade at `menge` 0 in seconds; release of the input peak tracker in seconds
const RAMPE_S: f32 = 0.010;
const SPITZE_REL_S: f32 = 0.100;
/// share of the input peak that seeds a band detector when the wet branch starts
const SAAT_ANTEIL: f32 = 0.5;
/// the silence a sleeping block replays for real before the closed form takes over (the filter histories are at rest after that)
const STILLE_LAUF: u64 = 2400;
/// followers below this are set to 0 (no subnormals)
const FLUSH: f32 = 1e-20;
/// Limit of the input seen by the followers and the wet branch (about +12 dBFS).
const EIN_MAX: f32 = 4.0;

const LN10_20: f32 = std::f32::consts::LN_10 / 20.0;

#[inline]
fn flush(v: f32) -> f32 {
    if v.abs() < FLUSH {
        0.0
    } else {
        v
    }
}

#[derive(Clone, Debug)]
struct Band {
    env: f32,
    a_att: f32,
    a_rel: f32,
}

#[derive(Clone)]
pub struct Dichte {
    sr: f32,
    kl: Kreuz,
    kr: Kreuz,
    band: [Band; 3],
    /// the `menge` the coefficients below belong to (the last one above 0)
    menge: f32,
    schwelle_db: f32,
    steigung: f32,
    makeup_db: f32,
    antrieb: f32,
    /// level compensation of the saturation: unit gain at `AUSGLEICH_REF`
    ausgleich: f32,
    /// input trackers, always running: mean square (match time constant), mean square (second match), peak
    p_ein: f32,
    p_ein2: f32,
    spitze_ein: f32,
    /// mean square of the band sum, of the saturated output (second match), smoothed second gain
    p_aus: f32,
    p_sat: f32,
    g2: f64,
    a_angleich: f32,
    a_nach: f32,
    a_glatt: f32,
    a_spitze: f32,
    rampe: f32,
    /// crossfade weight of the wet branch 0..1, and whether the wet branch is running
    w: f32,
    aktiv: bool,
    /// no sample seen since `neu` or a reset: a first `menge` above 0 starts wet at once (no 10 ms of dry in front of the first hit)
    frisch: bool,
    /// the clamped `menge` of the last sample (the sleep replays silence with it)
    m_zuletzt: f32,
}

impl std::fmt::Debug for Dichte {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // `Kreuz` has no `Debug`: show the settings only
        let env: Vec<f32> = self.band.iter().map(|b| b.env).collect();
        f.debug_struct("Dichte")
            .field("menge", &self.menge)
            .field("w", &self.w)
            .field("env", &env)
            .field("p", &[self.p_ein, self.p_ein2, self.p_aus, self.p_sat, self.spitze_ein, self.g2 as f32])
            .finish()
    }
}

fn koeffizient(zeit_s: f32, sr: f32) -> f32 {
    (-1.0 / (zeit_s * sr)).exp()
}

impl Dichte {
    pub fn neu(sr: f32) -> Self {
        let sr = if sr.is_finite() && sr > 1000.0 { sr } else { 48_000.0 };
        let band = std::array::from_fn(|i| Band { env: 0.0, a_att: koeffizient(ATTACK_S[i], sr), a_rel: koeffizient(RELEASE_S[i], sr) });
        Dichte {
            sr,
            kl: Kreuz::default(),
            kr: Kreuz::default(),
            band,
            menge: 0.0,
            schwelle_db: 0.0,
            steigung: 0.0,
            makeup_db: 0.0,
            antrieb: 1.0,
            ausgleich: 1.0,
            p_ein: 0.0,
            p_ein2: 0.0,
            spitze_ein: 0.0,
            p_aus: 0.0,
            p_sat: 0.0,
            g2: 1.0,
            a_angleich: koeffizient(ANGLEICH_S, sr),
            a_nach: koeffizient(NACH_S, sr),
            a_glatt: koeffizient(NACH_GLATT_S, sr),
            a_spitze: koeffizient(SPITZE_REL_S, sr),
            rampe: 1.0 / (RAMPE_S * sr),
            w: 0.0,
            aktiv: false,
            frisch: true,
            m_zuletzt: 0.0,
        }
    }

    fn setze(&mut self, m: f32) {
        let schwelle = SCHWELLE0_DB - SCHWELLE_SPANNE_DB * m;
        let steigung = 1.0 - 1.0 / (1.0 + RATIO_SPANNE * m);
        self.schwelle_db = schwelle;
        self.steigung = steigung;
        self.makeup_db = MAKEUP_ANTEIL * (MAKEUP_PEGEL_DB - schwelle).max(0.0) * steigung;
        self.antrieb = 1.0 + ANTRIEB_SPANNE * m;
        self.ausgleich = AUSGLEICH_REF / (self.antrieb * AUSGLEICH_REF).tanh();
        self.menge = m;
    }

    /// The wet branch starts: the filters from rest, the followers from the input trackers (gain 1 at the matches).
    fn starte(&mut self) {
        self.kl = Kreuz::default();
        self.kr = Kreuz::default();
        for b in &mut self.band {
            b.env = SAAT_ANTEIL * self.spitze_ein;
        }
        self.p_aus = self.p_ein;
        self.p_sat = self.p_ein2;
        self.g2 = 1.0;
        self.aktiv = true;
    }

    /// One sample: (`l`, `r`) from the summed inputs and `menge`.
    #[inline]
    pub fn schritt(&mut self, l: f32, r: f32, menge: f32) -> (f32, f32) {
        let fin = |v: f32| if v.is_finite() { v } else { 0.0 };
        let (l, r) = (fin(l), fin(r));
        // the followers and the wet branch see the input limited to about +12 dBFS: one wild sample must not hold the level up
        let (lw, rw) = (l.clamp(-EIN_MAX, EIN_MAX), r.clamp(-EIN_MAX, EIN_MAX));
        let m = if menge.is_finite() { menge.clamp(0.0, 1.0) } else { 0.0 };
        self.m_zuletzt = m;
        if self.frisch {
            self.frisch = false;
            if m > 0.0 {
                self.w = 1.0;
            }
        }
        let ziel = if m > 0.0 { 1.0 } else { 0.0 };
        if ziel > self.w {
            self.w = (self.w + self.rampe).min(1.0);
        } else if ziel < self.w {
            self.w = (self.w - self.rampe).max(0.0);
        }
        let bypass = self.w == 0.0 && m <= 0.0;
        if !bypass && !self.aktiv {
            // seeded from the trackers of the samples before this one
            self.starte();
        }
        // input trackers (also in the bypass)
        let ms = 0.5 * (lw * lw + rw * rw);
        self.p_ein = flush(self.p_ein * self.a_angleich + (1.0 - self.a_angleich) * ms);
        self.p_ein2 = flush(self.p_ein2 * self.a_nach + (1.0 - self.a_nach) * ms);
        let sp = lw.abs().max(rw.abs());
        self.spitze_ein = flush(if sp > self.spitze_ein { sp } else { self.spitze_ein * self.a_spitze });
        if bypass {
            self.aktiv = false;
            return (l, r);
        }
        if m > 0.0 && m != self.menge {
            self.setze(m);
        }
        let (l_lo, l_mi, l_hi) = self.kl.prozess(lw, KANTE1_HZ, KANTE2_HZ, 3, self.sr);
        let (r_lo, r_mi, r_hi) = self.kr.prozess(rw, KANTE1_HZ, KANTE2_HZ, 3, self.sr);
        let paare = [(l_lo, r_lo), (l_mi, r_mi), (l_hi, r_hi)];
        let (mut sl, mut sr_) = (0.0f32, 0.0f32);
        for (b, (bl, br)) in self.band.iter_mut().zip(paare) {
            let spitze = bl.abs().max(br.abs());
            let a = if spitze > b.env { b.a_att } else { b.a_rel };
            b.env = flush(a * b.env + (1.0 - a) * spitze);
            let pegel_db = if b.env > 1e-9 { b.env.ln() / LN10_20 } else { -180.0 };
            let weg_db = (pegel_db - self.schwelle_db).max(0.0) * self.steigung;
            let g = ((self.makeup_db - weg_db) * LN10_20).exp();
            sl += bl * g;
            sr_ += br * g;
        }
        // level match of the compressor stage: the band sum follows the input RMS, so the compression changes the density, not the loudness
        let k = self.a_angleich;
        self.p_aus = flush(k * self.p_aus + (1.0 - k) * 0.5 * (sl * sl + sr_ * sr_));
        let g = if self.p_aus > 1e-18 { ((self.p_ein + 1e-18) / self.p_aus).sqrt().clamp(1.0 / ANGLEICH_MAX, ANGLEICH_MAX) } else { 1.0 };
        let (d, c) = (self.antrieb, self.ausgleich);
        let (ul, ur) = ((d * sl * g).tanh() * c, (d * sr_ * g).tanh() * c);
        // second match: the saturation takes level from loud signals; slow followers and a smoothed gain keep it from pumping
        self.p_sat = flush(self.a_nach * self.p_sat + (1.0 - self.a_nach) * 0.5 * (ul * ul + ur * ur));
        let ziel2 = if self.p_sat > 1e-18 { ((self.p_ein2 + 1e-18) / self.p_sat).sqrt().clamp(1.0 / NACH_MAX, NACH_MAX) } else { 1.0 };
        // the smoother state is f64: in f32 it stalled short of its target, and a snap to the target undid the smoothing
        let a = self.a_glatt as f64;
        self.g2 = a * self.g2 + (1.0 - a) * ziel2 as f64;
        if (self.g2 - ziel2 as f64).abs() < 1e-9 {
            self.g2 = ziel2 as f64;
        }
        let g2 = self.g2 as f32;
        let (nl, nr) = (ul * g2, ur * g2);
        if !(nl.is_finite() && nr.is_finite()) {
            self.zuruecksetzen();
            return (l, r);
        }
        if self.w >= 1.0 {
            (nl, nr)
        } else {
            ((1.0 - self.w) * l + self.w * nl, (1.0 - self.w) * r + self.w * nr)
        }
    }

    /// The device slept `n` samples of silence: the first `STILLE_LAUF` samples run for real (the filter histories are at rest after that),
    /// the followers and envelopes decay in closed form for the rest and the second gain settles on its target. Same state as running
    /// the silence, in O(1).
    pub fn nach_schlaf(&mut self, n: u64) {
        self.nach(n, STILLE_LAUF);
    }

    /// The voice rest of an instrument: the filters are already at rest after the hold, only the closed form (see `dreiband::nach_ruhe`).
    pub(crate) fn nach_ruhe(&mut self, n: u64) {
        self.nach(n, 0);
    }

    fn nach(&mut self, n: u64, lauf_max: u64) {
        if self.frisch {
            return;
        }
        let lauf = if self.aktiv { n.min(lauf_max) } else { 0 };
        let m = self.m_zuletzt;
        for _ in 0..lauf {
            self.schritt(0.0, 0.0, m);
        }
        let rest = (n - lauf) as f64;
        if rest <= 0.0 {
            return;
        }
        let zerfall = |a: f32| (a as f64).powf(rest) as f32;
        let (z_ang, z_nach, z_spitze) = (zerfall(self.a_angleich), zerfall(self.a_nach), zerfall(self.a_spitze));
        self.p_ein = flush(self.p_ein * z_ang);
        self.p_ein2 = flush(self.p_ein2 * z_nach);
        self.spitze_ein = flush(self.spitze_ein * z_spitze);
        if self.aktiv {
            self.p_aus = flush(self.p_aus * z_ang);
            self.p_sat = flush(self.p_sat * z_nach);
            for b in &mut self.band {
                b.env = flush(b.env * zerfall(b.a_rel));
            }
            let ziel2 = if self.p_sat > 1e-18 { ((self.p_ein2 + 1e-18) / self.p_sat).sqrt().clamp(1.0 / NACH_MAX, NACH_MAX) } else { 1.0 };
            let ziel2 = ziel2 as f64;
            self.g2 = ziel2 + (self.g2 - ziel2) * (self.a_glatt as f64).powf(rest);
            if (self.g2 - ziel2).abs() < 1e-9 {
                self.g2 = ziel2;
            }
        }
    }

    pub fn zuruecksetzen(&mut self) {
        self.kl = Kreuz::default();
        self.kr = Kreuz::default();
        for b in &mut self.band {
            b.env = 0.0;
        }
        self.p_ein = 0.0;
        self.p_ein2 = 0.0;
        self.spitze_ein = 0.0;
        self.p_aus = 0.0;
        self.p_sat = 0.0;
        self.g2 = 1.0;
        self.w = 0.0;
        self.aktiv = false;
        self.frisch = true;
        self.m_zuletzt = 0.0;
        self.menge = 0.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f32 = 48_000.0;

    /// Kick at 120 BPM (60 Hz, 120 ms decay) over a quiet two-tone pad.
    fn kick_ueber_pad(i: usize) -> f32 {
        let t = i as f32 / SR;
        let ts = t % 0.5;
        let kick = 0.8 * (-ts / 0.04).exp() * (std::f32::consts::TAU * 60.0 * ts).sin();
        let pad = 0.03 * (std::f32::consts::TAU * 220.0 * t).sin() + 0.02 * (std::f32::consts::TAU * 330.0 * t).sin();
        kick + pad
    }

    /// The second gain follows its target smoothly: within any 100 ms window it moves by at most 1 dB (the snap used to
    /// make it follow the target sample by sample, 1.3 to 2.4 dB of pumping).
    #[test]
    fn zweite_verstaerkung_pumpt_nicht() {
        let mut d = Dichte::neu(SR);
        let fenster = (0.1 * SR) as usize;
        let (mut lo, mut hi) = (f64::MAX, f64::MIN);
        let mut schlimmste = 0.0f64;
        for i in 0..(8.0 * SR) as usize {
            let x = kick_ueber_pad(i);
            d.schritt(x, x, 1.0);
            if i as f32 > 2.0 * SR {
                let g = 20.0 * (d.g2 as f64).log10();
                lo = lo.min(g);
                hi = hi.max(g);
                if (i + 1) % fenster == 0 {
                    schlimmste = schlimmste.max(hi - lo);
                    (lo, hi) = (f64::MAX, f64::MIN);
                }
            }
        }
        assert!(schlimmste <= 1.0, "gain moves {schlimmste:.2} dB within 100 ms");
    }

    /// A state value that decays below `FLUSH` goes to exactly zero (without the flush it stays subnormal and slows the CPU).
    #[test]
    fn folger_fallen_auf_exakt_null() {
        let mut d = Dichte::neu(SR);
        for i in 0..4800 {
            let x = 0.3 * (i as f32 * 0.05).sin();
            d.schritt(x, x, 1.0);
        }
        for _ in 0..(40.0 * SR) as usize {
            d.schritt(0.0, 0.0, 1.0);
        }
        assert_eq!(d.p_ein.to_bits(), 0, "p_ein {:e}", d.p_ein);
        assert_eq!(d.p_ein2.to_bits(), 0, "p_ein2 {:e}", d.p_ein2);
        assert_eq!(d.p_aus.to_bits(), 0, "p_aus {:e}", d.p_aus);
        assert_eq!(d.p_sat.to_bits(), 0, "p_sat {:e}", d.p_sat);
    }

    /// One huge sample must not hold the level up for seconds or push a follower to infinity.
    #[test]
    fn ausreisser_haelt_den_pegel_nicht_hoch() {
        for ausreisser in [1e3f32, 1e20] {
            let lauf = |mit: bool| {
                let mut d = Dichte::neu(SR);
                let mut aus = Vec::new();
                for i in 0..(4.0 * SR) as usize {
                    let mut x = 0.2 * (i as f32 * 0.07).sin() + 0.1 * (i as f32 * 0.31).sin();
                    if mit && i == (1.0 * SR) as usize {
                        x = ausreisser;
                    }
                    let (l, _) = d.schritt(x, x, 1.0);
                    aus.push(l);
                }
                aus
            };
            let (a, b) = (lauf(true), lauf(false));
            let fenster = (0.5 * SR) as usize;
            let von = (2.5 * SR) as usize; // 1.5 s after the outlier
            let rms = |x: &[f32]| (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt();
            let diff = 20.0 * (rms(&a[von..von + fenster]) / rms(&b[von..von + fenster])).log10();
            assert!(diff.abs() <= 1.0, "outlier {ausreisser:e}: {diff:.2} dB off");
        }
    }
}
