//! Level match: the `komp` block with `match` 1. The signal (the sum of `x`, `l`, `r`) is turned so that its short-term level
//! follows the level of the key (`kl`, `kr`), used here as the reference. Both levels are mean squares of the two channels with
//! a one-pole window (`window` ms for the signal, `ref_window` ms for the reference); `ref_hold` above 0 lets the reference
//! keep its loudest moment and fall with that time constant, so the tail of a hit is judged against the hit. The gain is
//! `min(boost, margin * sqrt(reference / signal))`, smoothed over `GAIN_MS`. `boost` 0 dB only ever turns down.
//!
//! **Modes** (input `mode`, rounded): 0 off (the gain goes to 1), 1 follow (the reference follows the key), 2 catch (the
//! reference is held as it was, the gain keeps adapting: a frozen cloud is matched to what ran when it was caught), 3 stand
//! (the gain is held: the fade-out of a released cloud stays as it was).
//!
//! No allocation, no state that decays into subnormals.

/// time constant of the gain in ms (no steps when the mode changes)
const GAIN_MS: f64 = 10.0;
/// mean squares below this count as silence
const SILENT: f64 = 1e-12;

#[derive(Clone, Copy, Debug)]
pub struct Settings {
    /// dB the signal may stand above the reference
    pub margin_db: f32,
    pub window_ms: f32,
    pub ref_window_ms: f32,
    /// 0 = the reference is the plain windowed level
    pub ref_hold_ms: f32,
    /// largest gain in dB
    pub boost_db: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct LevelMatch {
    margin2: f64,
    boost: f64,
    k_signal: f64,
    k_reference: f64,
    /// fall of the held mean square per sample (0 = no hold)
    fall: f64,
    k_gain: f64,
    signal: f64,
    reference: f64,
    held: f64,
    gain: f64,
}

/// one-pole coefficient for a time constant in ms
fn coefficient(ms: f64, sr: f64) -> f64 { 1.0 - (-1000.0 / (ms.max(0.01) * sr)).exp() }

/// mean square of a stereo sample; a non-finite or absurd value counts as silence / is limited
#[inline]
fn square(l: f32, r: f32) -> f64 {
    let s = |v: f32| if v.is_finite() { (v as f64).clamp(-16.0, 16.0) } else { 0.0 };
    0.5 * (s(l) * s(l) + s(r) * s(r))
}

#[inline]
fn floor(v: f64) -> f64 { if v < 1e-30 { 0.0 } else { v } }

impl LevelMatch {
    pub fn new(e: &Settings, sr: f32) -> Self {
        let sr = sr as f64;
        // the hold is named for the amplitude: the mean square falls twice as fast
        let fall = if e.ref_hold_ms > 0.0 { (-2000.0 / (e.ref_hold_ms as f64 * sr)).exp() } else { 0.0 };
        LevelMatch {
            margin2: 10f64.powf(e.margin_db as f64 / 10.0),
            boost: 10f64.powf(e.boost_db as f64 / 20.0),
            k_signal: coefficient(e.window_ms as f64, sr),
            k_reference: coefficient(e.ref_window_ms as f64, sr),
            fall,
            k_gain: coefficient(GAIN_MS, sr),
            signal: 0.0,
            reference: 0.0,
            held: 0.0,
            gain: 1.0,
        }
    }

    /// One sample: the signal `(l, r)`, the reference `(kl, kr)` and the mode. Returns the matched signal.
    #[inline]
    pub fn process(&mut self, l: f32, r: f32, kl: f32, kr: f32, mode: f32) -> (f32, f32) {
        let mode = if mode.is_finite() { mode.round().clamp(0.0, 3.0) as u8 } else { 1 };
        self.signal = floor(self.signal + self.k_signal * (square(l, r) - self.signal));
        if mode != 2 {
            self.reference = floor(self.reference + self.k_reference * (square(kl, kr) - self.reference));
            self.held = floor(self.reference.max(self.held * self.fall));
        }
        let target = match mode {
            0 => 1.0,
            3 => self.gain,
            _ if self.signal < SILENT => self.gain,
            _ => (self.margin2 * self.held / self.signal).sqrt().min(self.boost),
        };
        self.gain += self.k_gain * (target - self.gain);
        if self.gain < 1e-15 {
            self.gain = 0.0;
        }
        let g = self.gain as f32;
        (if l.is_finite() { l * g } else { 0.0 }, if r.is_finite() { r * g } else { 0.0 })
    }

    pub fn reset(&mut self) {
        self.signal = 0.0;
        self.reference = 0.0;
        self.held = 0.0;
        self.gain = 1.0;
    }

    /// The device slept `n` samples of silence: the levels fall on by their own laws, the gain stays.
    pub fn after_silence(&mut self, n: u64) {
        let n = n as f64;
        self.signal = floor(self.signal * (1.0 - self.k_signal).powf(n));
        self.reference = floor(self.reference * (1.0 - self.k_reference).powf(n));
        self.held = floor(self.held * self.fall.powf(n));
    }
}
