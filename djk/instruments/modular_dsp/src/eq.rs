//! `eq` block: a four band equaliser as one stereo sum point, wrapping the channel EQ's band engine (`eq_dsp::band::Band`).
//!
//! Reuse, not a copy: the coefficient design (analog RBJ prototype, matched least-squares biquad, SVF realisation), the
//! parameter smoothing (15 ms one-pole on log frequency, gain in dB and log Q, coefficients re-designed every 16 samples and
//! ramped in between), the cross-fade when a band is switched on or off or changes type, and the 12..48 dB/oct high and low
//! cut cascades all come from `eq_dsp`. This file only adds the block shell: four bands, input sanitising and the NaN guard.
//!
//! Sum point like `komp` and `limiter`: the result is `sum(x + l)` left and `sum(x + r)` right through the same four bands,
//! written into voice 0. The channel EQ needs a left and a right state per band, so one node serves both sides with shared
//! coefficients; a per-voice mono variant would need two nodes with duplicated knobs for every stereo device.
//!
//! Zero latency: the channel EQ runs its bands at twice the sample rate behind a half-band oversampler (latency); this block
//! runs the bands at the host rate and has no oversampler, so the curve is matched less closely near Nyquist (see the
//! tests: within 0.1 dB of the analog prototype at 10 points between 60 Hz and 12 kHz at 48 kHz; measured to 20 kHz the
//! worst deviation is 0.08 dB, because the design is matched to the analog curve, not just pre-warped). No allocation after
//! construction.
//!
//! Band types (`t1`..`t4`): 0 off, 1 bell, 2 low shelf, 3 high shelf, 4 notch, 5 high-pass, 6 low-pass. `s1`..`s4` is the cut
//! slope for types 5 and 6 (0 = 12, 1 = 24, 2 = 36, 3 = 48 dB/oct). `f` Hz, `g` dB (bell and shelves), `q`.

use eq_dsp::band::{Band, BandEinstellung, BandArt, Kanal, Steilheit, FREQ_MIN, GAIN_MAX, Q_MAX, Q_MIN};

pub const BAENDER: usize = 4;
/// Highest band frequency in the graph format (the channel EQ's own limit); the block clamps it to 0.45 * sr as well.
pub const FREQ_OBEN: f32 = 22_000.0;

/// Names of the per band inputs, band 1..4: `f<n>`, `g<n>`, `q<n>`.
pub const EIN: [&str; 3 + 3 * BAENDER] = ["x", "l", "r", "f1", "g1", "q1", "f2", "g2", "q2", "f3", "g3", "q3", "f4", "g4", "q4"];

/// Defaults of the optional values in the order of `EIN` after `x`, `l`, `r`, then the non-input values `t<n>`, `s<n>`.
pub const FREI: [(&str, f32); 5 * BAENDER] = [
    ("t1", 0.0), ("f1", 100.0), ("g1", 0.0), ("q1", 0.707), ("s1", 0.0),
    ("t2", 0.0), ("f2", 500.0), ("g2", 0.0), ("q2", 0.707), ("s2", 0.0),
    ("t3", 0.0), ("f3", 2500.0), ("g3", 0.0), ("q3", 0.707), ("s3", 0.0),
    ("t4", 0.0), ("f4", 8000.0), ("g4", 0.0), ("q4", 0.707), ("s4", 0.0),
];

/// Band type code to the channel EQ's type; 0 (off) has none.
fn art(t: u8) -> Option<BandArt> {
    match t {
        1 => Some(BandArt::Glocke),
        2 => Some(BandArt::LowShelf),
        3 => Some(BandArt::HighShelf),
        4 => Some(BandArt::Kerbe),
        5 => Some(BandArt::LowCut),
        6 => Some(BandArt::HighCut),
        _ => None,
    }
}

fn steilheit(s: u8) -> Steilheit {
    match s {
        0 => Steilheit::Db12,
        1 => Steilheit::Db24,
        2 => Steilheit::Db36,
        _ => Steilheit::Db48,
    }
}

pub struct EqBlock {
    baender: Vec<Band>,
    /// type and slope per band (fixed by the graph)
    t: [u8; BAENDER],
    s: [u8; BAENDER],
    /// the last `[freq, gain, q]` handed to each band; NaN until the first call so the first call always sets
    zuletzt: [[f32; 3]; BAENDER],
    sr: f32,
}

impl EqBlock {
    pub fn neu(sr: f32, t: [u8; BAENDER], s: [u8; BAENDER]) -> Self {
        EqBlock { baender: (0..BAENDER).map(|_| Band::neu(sr as f64)).collect(), t, s, zuletzt: [[f32::NAN; 3]; BAENDER], sr }
    }

    /// Back to the translated start: every band is rebuilt in place (`Band` holds no heap data, so this does not allocate; it also
    /// drops the smoothed parameters, which `Band::reset` keeps) and the next call sets every band again, jumping to its value.
    pub fn zuruecksetzen(&mut self) {
        for b in self.baender.iter_mut() {
            *b = Band::neu(self.sr as f64);
        }
        self.zuletzt = [[f32::NAN; 3]; BAENDER];
    }

    /// `n` samples of a graph at rest were skipped (`Band::skip`).
    pub fn skip(&mut self, n: usize) {
        for b in self.baender.iter_mut() {
            b.skip(n);
        }
    }

    /// A band still rings, also where the output does not show it (`Band::rings`).
    pub fn rings(&self) -> bool {
        self.baender.iter().any(Band::rings)
    }

    /// One stereo sample. `p[i]` = `[freq, gain_db, q]` of band `i`; a non-finite entry reads `vorgabe[i]`. Non-finite input
    /// resets the bands and returns silence.
    #[inline]
    pub fn prozess(&mut self, l: f32, r: f32, p: &[[f32; 3]; BAENDER], vorgabe: &[[f32; 3]; BAENDER]) -> (f32, f32) {
        if !(l.is_finite() && r.is_finite()) {
            self.zuruecksetzen();
            return (0.0, 0.0);
        }
        let oben = FREQ_OBEN.min(0.45 * self.sr);
        for i in 0..BAENDER {
            let w = |k: usize| if p[i][k].is_finite() { p[i][k] } else { vorgabe[i][k] };
            let neu = [
                w(0).clamp(FREQ_MIN as f32, oben),
                w(1).clamp(-(GAIN_MAX as f32), GAIN_MAX as f32),
                w(2).clamp(Q_MIN as f32, Q_MAX as f32),
            ];
            if neu != self.zuletzt[i] {
                self.zuletzt[i] = neu;
                self.baender[i].setze(
                    BandEinstellung {
                        an: self.t[i] != 0,
                        art: art(self.t[i]).unwrap_or(BandArt::Glocke),
                        freq: neu[0] as f64,
                        gain_db: neu[1] as f64,
                        q: neu[2] as f64,
                        steilheit: steilheit(self.s[i]),
                        kanal: Kanal::Stereo,
                    },
                    false,
                );
            }
        }
        let (mut yl, mut yr) = (l as f64, r as f64);
        for b in self.baender.iter_mut() {
            (yl, yr) = b.verarbeite(yl, yr, true);
        }
        if yl.is_finite() && yr.is_finite() {
            (yl as f32, yr as f32)
        } else {
            self.zuruecksetzen();
            (0.0, 0.0)
        }
    }
}
