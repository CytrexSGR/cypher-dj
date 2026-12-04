//! Shaped noise of one Phoenix voice: the noise part of a partial file by inverse real FFT and overlap-add (the reference
//! `synth_noise` of `werkstatt/phoenix/resynth.py`). Per 512 output samples one spectrum of size 1024 is built: unit
//! magnitude with a pseudo-random phase per bin, times the band std of the current frame mapped per bin through the band
//! edges. The frame is windowed with `sin(pi n / 1024)` (a power-complementary pair at hop 512) and added to the tail of the
//! previous one, so the output variance in a band equals the stored std. Band std is the per-sample std of white noise of the
//! same spectral level, so a band of width W Hz carries `std^2 * W / 24000` of power.
//!
//! Everything is allocated in `neu`; `naechstes` and `zuruecksetzen` never allocate (`process_with_scratch` only) and never
//! block. Non-finite or negative stds count as 0. Deterministic per seed (xorshift32).
use crate::fm::sinus;
use realfft::num_complex::Complex;
use realfft::{ComplexToReal, RealFftPlanner};
use std::sync::Arc;

/// Output hop in samples.
pub const HOP: usize = 512;
/// FFT size.
pub const FFT: usize = 2 * HOP;
/// Spectrum bins of a real FFT of size `FFT`.
const BINS: usize = HOP + 1;
/// Sample rate the band edges refer to.
const SR: f32 = 48_000.0;

type C = Complex<f32>;

/// The inverse transform plan, to be shared by all voices of a block (made once, outside the callback).
pub fn plan() -> Arc<dyn ComplexToReal<f32>> {
    RealFftPlanner::<f32>::new().plan_fft_inverse(FFT)
}

fn xorshift(z: &mut u32) -> u32 {
    let mut x = *z;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *z = x;
    x
}

/// Noise generator of one voice.
pub struct Rauschen {
    plan: Arc<dyn ComplexToReal<f32>>,
    spektrum: Box<[C; BINS]>,
    zeit: Box<[f32; FFT]>,
    fenster: Box<[f32; FFT]>,
    /// Second half of the previous windowed frame, to be added to the next one.
    schwanz: Box<[f32; HOP]>,
    /// The current output hop.
    aus: Box<[f32; HOP]>,
    kratz: Box<[C]>,
    saat: u32,
    zustand: u32,
    /// Next index of `aus` to hand out; `HOP` means the hop is used up.
    lesen: usize,
}

impl Rauschen {
    /// A generator with a plan of its own. Use `neu_geteilt` with `plan()` to share one plan between voices.
    pub fn neu(saat: u32) -> Self { Self::neu_geteilt(plan(), saat) }

    pub fn neu_geteilt(plan: Arc<dyn ComplexToReal<f32>>, saat: u32) -> Self {
        let mut fenster = Box::new([0.0f32; FFT]);
        for (n, w) in fenster.iter_mut().enumerate() {
            *w = (std::f64::consts::PI * n as f64 / FFT as f64).sin() as f32;
        }
        let kratz = vec![C::new(0.0, 0.0); plan.get_scratch_len()].into_boxed_slice();
        let saat = if saat == 0 { 0x9E37_79B9 } else { saat };
        Rauschen {
            plan,
            spektrum: Box::new([C::new(0.0, 0.0); BINS]),
            zeit: Box::new([0.0; FFT]),
            fenster,
            schwanz: Box::new([0.0; HOP]),
            aus: Box::new([0.0; HOP]),
            kratz,
            saat,
            zustand: saat,
            lesen: HOP,
        }
    }

    /// Back to the state after `neu`: same seed, empty tail, so the same bands give the same samples again.
    pub fn zuruecksetzen(&mut self) {
        self.zustand = self.saat;
        self.schwanz.fill(0.0);
        self.aus.fill(0.0);
        self.lesen = HOP;
    }

    /// Build the next output hop from the band stds `baender` (`kanten.len() - 1` values) and the band edges `kanten` in Hz.
    fn naechster_block(&mut self, baender: &[f32], kanten: &[f32]) {
        let n = baender.len().min(kanten.len().saturating_sub(1));
        // magnitude per bin so that the time signal gets the std of the band: std / sqrt(FFT)
        let skala = 1.0 / (FFT as f32).sqrt();
        let bin_hz = SR / FFT as f32;
        let mut band = 0usize;
        self.spektrum[0] = C::new(0.0, 0.0);
        self.spektrum[BINS - 1] = C::new(0.0, 0.0);
        for k in 1..BINS - 1 {
            let hz = k as f32 * bin_hz;
            while band < n && hz >= kanten[band + 1] {
                band += 1;
            }
            let s = if band < n { baender[band] } else { 0.0 };
            let s = if s.is_finite() && s > 0.0 { s } else { 0.0 };
            let p = xorshift(&mut self.zustand);
            let m = s * skala;
            self.spektrum[k] = C::new(m * sinus(p.wrapping_add(1 << 30)), m * sinus(p));
        }
        // the transform consumes its input; a failure (fixed sizes, cannot happen) leaves silence
        if self.plan.process_with_scratch(&mut self.spektrum[..], &mut self.zeit[..], &mut self.kratz).is_err() {
            self.zeit.fill(0.0);
        }
        for i in 0..HOP {
            let a = self.zeit[i] * self.fenster[i];
            self.aus[i] = self.schwanz[i] + if a.is_finite() { a } else { 0.0 };
            let b = self.zeit[HOP + i] * self.fenster[HOP + i];
            self.schwanz[i] = if b.is_finite() { b } else { 0.0 };
        }
        self.lesen = 0;
    }

    /// One noise sample. `baender` and `kanten` are only read when the 512-sample hop is used up; `gain` scales every sample.
    pub fn naechstes(&mut self, baender: &[f32], kanten: &[f32], gain: f32) -> f32 {
        if self.lesen >= HOP {
            self.naechster_block(baender, kanten);
        }
        let v = self.aus[self.lesen];
        self.lesen += 1;
        let g = if gain.is_finite() { gain } else { 0.0 };
        v * g
    }
}
