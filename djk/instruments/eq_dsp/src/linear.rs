//! Linear-phase engine of the Cypher EQ.
//!
//! Two halves that never wait for each other:
//!
//! - `Entwerfer` (design side, allocates, runs in a design thread): turns the 8 band settings into one FIR kernel
//!   per channel. The magnitude of every band is evaluated on 2049 bins of a 4096-point grid from the very SVF
//!   coefficients the minimum-phase EQ runs (`band::entwirf`), `H_M = H_stereo * H_mid`, `H_S = H_stereo * H_side`,
//!   zero phase, inverse FFT, circular shift, Kaiser window (beta 8), split into 16 partitions of 256 taps whose
//!   spectra (FFT 512, scaled by 1/512) form the `Kern`.
//! - `Falter` (real-time side, allocates nothing): uniformly partitioned overlap-save convolution on M and S,
//!   partition 256, FFT 512. The input is buffered in blocks of 256 before the FFT, which costs 256 samples of
//!   latency whatever the call length is. The kernel is therefore centred on tap 1792, so that the sum is exactly
//!   `LATENZ_LINEAR` = 2048 samples (42.7 ms at 48 kHz). The 4096 tap slots hold 3585 active taps (0..=3584),
//!   symmetric around 1792; the last partition is zero.
//!
//! Handoff: four kernel slots in one pool. The callback owns two (`cur`, `other`), the design side owns one, one
//! sits in a mailbox (an atomic word: slot index plus a dirty bit). Publishing swaps the design slot with the
//! mailbox, taking swaps the callback's spare with the mailbox, so neither side blocks, copies or waits. A kernel
//! that arrives while a block is running is taken at the next 256-sample boundary and cross-faded in over those
//! 256 samples (old and new convolution both run, the input spectra are shared). A newer kernel replaces an
//! older one that was not taken yet.
//!
//! Dynamic bands and the key are ignored (the design reads only freq/gain/q/type/slope/channel). Below about
//! 60 Hz the 11.7 Hz bin spacing limits the accuracy. Non-finite input samples count as 0.

use crate::band::{entwirf, BandEinstellung, Kanal};
use crate::entwurf::{Raster, SvfKoeff};
use crate::{BAENDER, OHNE_UEBERABTASTUNG_AB};
use realfft::num_complex::{Complex32, Complex64};
use realfft::{ComplexToReal, RealFftPlanner, RealToComplex};
use std::cell::UnsafeCell;
use std::f64::consts::PI;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

/// Total delay of a linear stage in base samples (kernel group delay 1792 plus 256 of block buffering).
pub const LATENZ_LINEAR: usize = 2048;
/// Partition length and number of partitions: 16 x 256 = 4096 tap slots.
pub const TEIL: usize = 256;
pub const TEILE: usize = 16;
/// FFT length of the convolution and its number of bins.
pub const FFT_N: usize = 2 * TEIL;
pub const BINS: usize = TEIL + 1;
const ENTWURF_N: usize = TEILE * TEIL;
const ENTWURF_BINS: usize = ENTWURF_N / 2 + 1;
/// Centre tap of the kernel: the block buffering supplies the rest of the 2048.
const MITTE: usize = LATENZ_LINEAR - TEIL;
const KAISER_BETA: f64 = 8.0;
const SCHMUTZIG: u32 = 0x100;
const KEINER: u32 = u32::MAX;

/// Kernel spectra of the M and the S channel: `TEILE` partitions of `BINS` bins each, already scaled by 1/FFT_N.
pub struct Kern {
    m: Box<[Complex32]>,
    s: Box<[Complex32]>,
}

impl Kern {
    /// Unit impulse on the centre tap: a pure delay (all bands off). Allocates.
    pub fn neutral() -> Kern {
        let mut k = Kern { m: vec![Complex32::new(0.0, 0.0); TEILE * BINS].into_boxed_slice(), s: vec![Complex32::new(0.0, 0.0); TEILE * BINS].into_boxed_slice() };
        k.neutral_setzen();
        k
    }

    fn neutral_setzen(&mut self) {
        for v in [&mut self.m, &mut self.s] {
            v.fill(Complex32::new(0.0, 0.0));
            let p = MITTE / TEIL;
            debug_assert_eq!(MITTE % TEIL, 0);
            v[p * BINS..(p + 1) * BINS].fill(Complex32::new(1.0 / FFT_N as f32, 0.0));
        }
    }

    /// Copy without allocating.
    pub fn kopiere_von(&mut self, o: &Kern) {
        self.m.copy_from_slice(&o.m);
        self.s.copy_from_slice(&o.s);
    }
}

struct Pool {
    slots: [UnsafeCell<Kern>; 4],
    /// Mailbox: slot index, plus `SCHMUTZIG` when it holds a kernel the callback has not taken yet.
    post: AtomicU32,
    /// The design side's private slot while no `Entwerfer` exists (`KEINER` while one does).
    produzent: AtomicU32,
}

// The slots are handed over by the atomic protocol above: a slot is touched by exactly one side at a time.
unsafe impl Sync for Pool {}
unsafe impl Send for Pool {}

impl Pool {
    fn neu() -> Pool {
        Pool {
            slots: [UnsafeCell::new(Kern::neutral()), UnsafeCell::new(Kern::neutral()), UnsafeCell::new(Kern::neutral()), UnsafeCell::new(Kern::neutral())],
            post: AtomicU32::new(2),
            produzent: AtomicU32::new(3),
        }
    }
}

#[inline(always)]
fn mac(acc: &mut [Complex32], x: &[Complex32], k: &[Complex32]) {
    for ((a, x), k) in acc.iter_mut().zip(x).zip(k) {
        a.re += x.re * k.re - x.im * k.im;
        a.im += x.re * k.im + x.im * k.re;
    }
}

#[inline(always)]
fn sauber(x: f32) -> f32 {
    if x.is_finite() {
        x
    } else {
        0.0
    }
}

/// Real-time convolver for one stereo stage (M and S).
pub struct Falter {
    pool: Arc<Pool>,
    cur: usize,
    other: usize,
    /// `other` holds a kernel that starts fading in at the next boundary.
    wartend: bool,
    r2c: Arc<dyn RealToComplex<f32>>,
    c2r: Arc<dyn ComplexToReal<f32>>,
    scratch_v: Vec<Complex32>,
    scratch_r: Vec<Complex32>,
    /// Per channel (0 = M, 1 = S): last 256 input samples then the 256 being collected.
    eingang: [Vec<f32>; 2],
    ausgang: [Vec<f32>; 2],
    /// Per channel: input spectra of the last `TEILE` blocks, newest at `kopf`.
    fdl: [Vec<Complex32>; 2],
    kopf: usize,
    pos: usize,
    zeit: Vec<f32>,
    spektrum: Vec<Complex32>,
    alt: Vec<f32>,
}

impl Falter {
    /// Allocates everything the real-time path needs. Starts as a pure delay of `LATENZ_LINEAR` samples.
    pub fn neu() -> Falter {
        let mut p = RealFftPlanner::<f32>::new();
        let r2c = p.plan_fft_forward(FFT_N);
        let c2r = p.plan_fft_inverse(FFT_N);
        let sl = r2c.get_scratch_len().max(c2r.get_scratch_len());
        let z = Complex32::new(0.0, 0.0);
        Falter {
            pool: Arc::new(Pool::neu()),
            cur: 0,
            other: 1,
            wartend: false,
            r2c,
            c2r,
            scratch_v: vec![z; sl],
            scratch_r: vec![z; sl],
            eingang: [vec![0.0; FFT_N], vec![0.0; FFT_N]],
            ausgang: [vec![0.0; TEIL], vec![0.0; TEIL]],
            fdl: [vec![z; TEILE * BINS], vec![z; TEILE * BINS]],
            kopf: 0,
            pos: 0,
            zeit: vec![0.0; FFT_N],
            spektrum: vec![z; BINS],
            alt: vec![0.0; TEIL],
        }
    }

    pub fn latenz(&self) -> usize {
        LATENZ_LINEAR
    }

    /// The design side of this stage for sample rate `fs`; `None` while another `Entwerfer` of it exists.
    pub fn try_entwerfer(&self, fs: f64) -> Option<Entwerfer> {
        let p = self.pool.produzent.swap(KEINER, Ordering::AcqRel);
        if p == KEINER {
            return None;
        }
        Some(Entwerfer::neu(self.pool.clone(), p as usize, fs))
    }

    /// Like `try_entwerfer`; panics when one exists (one producer per stage).
    pub fn entwerfer(&self, fs: f64) -> Entwerfer {
        self.try_entwerfer(fs).expect("one Entwerfer per Falter")
    }

    /// A designed kernel is waiting to be faded in.
    pub fn kern_bereit(&self) -> bool {
        self.wartend || self.pool.post.load(Ordering::Acquire) & SCHMUTZIG != 0
    }

    /// Hand a kernel over directly (copies into the spare slot, no allocation); it fades in at the next 256-sample
    /// boundary and replaces one that was waiting. Always `true`: a fade never spans calls.
    pub fn tausche(&mut self, k: &Kern) -> bool {
        // `other` is owned by this side: a spare or an untaken kernel.
        unsafe { (*self.pool.slots[self.other].get()).kopiere_von(k) };
        self.wartend = true;
        true
    }

    /// A new owner takes the stage: state to zero, the current kernel becomes a unit impulse (a pure delay) and a kernel
    /// the design side mailed for the old owner is dropped. No allocation (the neutral kernel is written in place).
    pub fn neu_beginnen(&mut self) {
        self.leeren();
        // `other` is ours: put it into the mailbox and take whatever was there out, dirty or not. A pending kernel of our own
        // (`wartend`) sits in `other` and is dropped with it.
        let got = self.pool.post.swap(self.other as u32, Ordering::AcqRel);
        self.other = (got & 0xff) as usize;
        self.wartend = false;
        unsafe { (*self.pool.slots[self.cur].get()).neutral_setzen() };
    }

    /// State to zero (kernel and pending kernel kept).
    pub fn leeren(&mut self) {
        for c in 0..2 {
            self.eingang[c].fill(0.0);
            self.ausgang[c].fill(0.0);
            self.fdl[c].fill(Complex32::new(0.0, 0.0));
        }
        self.kopf = 0;
        self.pos = 0;
    }

    /// `l` and `r` in place; any length. Output is delayed by exactly `LATENZ_LINEAR` samples.
    pub fn block(&mut self, l: &mut [f32], r: &mut [f32]) {
        let n = l.len().min(r.len());
        for i in 0..n {
            let (a, b) = (sauber(l[i]), sauber(r[i]));
            self.eingang[0][TEIL + self.pos] = 0.5 * (a + b);
            self.eingang[1][TEIL + self.pos] = 0.5 * (a - b);
            let (ym, ys) = (self.ausgang[0][self.pos], self.ausgang[1][self.pos]);
            l[i] = ym + ys;
            r[i] = ym - ys;
            self.pos += 1;
            if self.pos == TEIL {
                self.teilblock();
                self.pos = 0;
            }
        }
    }

    fn teilblock(&mut self) {
        if !self.wartend {
            let m = self.pool.post.load(Ordering::Acquire);
            if m & SCHMUTZIG != 0 {
                // Put the spare in, take the designed kernel out. The mailbox stays dirty until we clear it here.
                let got = self.pool.post.swap(self.other as u32, Ordering::AcqRel);
                self.other = (got & 0xff) as usize;
                self.wartend = true;
            }
        }
        let blende = self.wartend;
        self.kopf = (self.kopf + TEILE - 1) % TEILE;
        for c in 0..2 {
            self.kanal(c, blende);
        }
        if blende {
            std::mem::swap(&mut self.cur, &mut self.other);
            self.wartend = false;
        }
        for c in 0..2 {
            self.eingang[c].copy_within(TEIL.., 0);
        }
    }

    /// Spectrum of the new block into the delay line, then the products with the current (and the pending) kernel.
    fn kanal(&mut self, c: usize, blende: bool) {
        self.zeit.copy_from_slice(&self.eingang[c]);
        let kopf = self.kopf;
        let _ = self.r2c.process_with_scratch(&mut self.zeit, &mut self.fdl[c][kopf * BINS..(kopf + 1) * BINS], &mut self.scratch_v);
        let kern_cur = unsafe { &*self.pool.slots[self.cur].get() };
        let k = if c == 0 { &kern_cur.m } else { &kern_cur.s };
        Self::summe(&self.fdl[c], kopf, k, &mut self.spektrum);
        self.rueck(c);
        if blende {
            // old result is in `alt`, new one replaces `ausgang` below
            self.alt.copy_from_slice(&self.ausgang[c]);
            let kern_neu = unsafe { &*self.pool.slots[self.other].get() };
            let k = if c == 0 { &kern_neu.m } else { &kern_neu.s };
            Self::summe(&self.fdl[c], kopf, k, &mut self.spektrum);
            self.rueck(c);
            for i in 0..TEIL {
                let w = (i + 1) as f32 / TEIL as f32;
                self.ausgang[c][i] = self.alt[i] + w * (self.ausgang[c][i] - self.alt[i]);
            }
        }
    }

    #[inline]
    fn summe(fdl: &[Complex32], kopf: usize, kern: &[Complex32], acc: &mut [Complex32]) {
        acc.fill(Complex32::new(0.0, 0.0));
        for p in 0..TEILE {
            let q = (kopf + p) % TEILE;
            mac(acc, &fdl[q * BINS..(q + 1) * BINS], &kern[p * BINS..(p + 1) * BINS]);
        }
    }

    /// Inverse FFT of `spektrum`, last 256 samples into `ausgang[c]`.
    fn rueck(&mut self, c: usize) {
        self.spektrum[0].im = 0.0;
        self.spektrum[BINS - 1].im = 0.0;
        let _ = self.c2r.process_with_scratch(&mut self.spektrum, &mut self.zeit, &mut self.scratch_r);
        self.ausgang[c].copy_from_slice(&self.zeit[TEIL..]);
    }
}

/// Design side. `Send`; not for the audio thread.
pub struct Entwerfer {
    pool: Arc<Pool>,
    /// Private slot index; handed back to the pool when this is dropped.
    p: usize,
    fs_int: f64,
    fs: f64,
    raster: Raster,
    ifft: Arc<dyn ComplexToReal<f64>>,
    fft: Arc<dyn RealToComplex<f64>>,
    fenster: Vec<f64>,
}

impl Drop for Entwerfer {
    fn drop(&mut self) {
        self.pool.produzent.store(self.p as u32, Ordering::Release);
    }
}

fn bessel_i0(x: f64) -> f64 {
    let (mut summe, mut term) = (1.0, 1.0);
    let q = x * x / 4.0;
    for k in 1..60 {
        term *= q / (k * k) as f64;
        summe += term;
        if term < 1e-18 * summe {
            break;
        }
    }
    summe
}

/// |H| of one SVF section at `t = tan(w/2)` of the internal rate. With `u = t/g`: numerator
/// `m0 (-u^2) + (m0 k + m1) j u + (m0 + m2)` over `(1 - u^2) + j k u` (what `band::als_svf` inverts).
fn betrag_svf(c: &SvfKoeff, t: f64) -> f64 {
    let u = t / c.g;
    let u2 = u * u;
    let (nr, ni) = (c.m0 + c.m2 - c.m0 * u2, (c.m0 * c.k + c.m1) * u);
    let (dr, di) = (1.0 - u2, c.k * u);
    ((nr * nr + ni * ni) / (dr * dr + di * di)).sqrt()
}

impl Entwerfer {
    fn neu(pool: Arc<Pool>, p: usize, fs: f64) -> Entwerfer {
        let fs = if fs.is_finite() && fs > 0.0 { fs } else { 48000.0 };
        let fs_int = if fs < OHNE_UEBERABTASTUNG_AB { 2.0 * fs } else { fs };
        let mut pl = RealFftPlanner::<f64>::new();
        let ifft = pl.plan_fft_inverse(ENTWURF_N);
        let fft = pl.plan_fft_forward(FFT_N);
        let breite = MITTE as f64;
        let i0b = bessel_i0(KAISER_BETA);
        let fenster = (0..=2 * MITTE)
            .map(|n| {
                let x = (n as f64 - breite) / breite;
                bessel_i0(KAISER_BETA * (1.0 - x * x).max(0.0).sqrt()) / i0b
            })
            .collect();
        Entwerfer { pool, p, fs_int, fs, raster: Raster::neu(fs_int), ifft, fft, fenster }
    }

    /// Design for `baender` (a band that is off or not finite is skipped; at most 8 count) and publish for the
    /// `Falter` to take at its next boundary. `ausgang_db` is the stage's output level (clamped to +-24 dB).
    pub fn entwerfen(&mut self, baender: &[BandEinstellung], prop_q: bool, ausgang_db: f64) {
        let slot: *mut Kern = self.pool.slots[self.p].get();
        // The slot is private to this side until the swap below.
        self.rechne(baender, prop_q, ausgang_db, unsafe { &mut *slot });
        let alt = self.pool.post.swap(self.p as u32 | SCHMUTZIG, Ordering::AcqRel);
        self.p = (alt & 0xff) as usize;
    }

    /// The design itself, into a caller-owned kernel (for `Falter::tausche`).
    pub fn rechne(&mut self, baender: &[BandEinstellung], prop_q: bool, ausgang_db: f64, kern: &mut Kern) {
        let mut hm = vec![1.0f64; ENTWURF_BINS];
        let mut hs = vec![1.0f64; ENTWURF_BINS];
        let ts: Vec<f64> = (0..ENTWURF_BINS)
            .map(|j| {
                let f = j as f64 * self.fs / ENTWURF_N as f64;
                (PI * f / self.fs_int).min(PI / 2.0 - 1e-9).tan()
            })
            .collect();
        let mut keins = true;
        for b in baender.iter().take(BAENDER) {
            if !b.an || !(b.freq.is_finite() && b.gain_db.is_finite() && b.q.is_finite()) {
                continue;
            }
            let (n, k) = entwirf(b.art, b.steilheit, b.freq, b.gain_db, b.q, prop_q, self.fs_int, &self.raster);
            for j in 0..ENTWURF_BINS {
                let mut mag = 1.0;
                for c in k.iter().take(n) {
                    mag *= betrag_svf(c, ts[j]);
                }
                if !mag.is_finite() {
                    continue;
                }
                keins = false;
                match b.kanal {
                    Kanal::Stereo => {
                        hm[j] *= mag;
                        hs[j] *= mag;
                    }
                    Kanal::Mid => hm[j] *= mag,
                    Kanal::Side => hs[j] *= mag,
                }
            }
        }
        let gain = if ausgang_db.is_finite() { 10f64.powf(ausgang_db.clamp(-24.0, 24.0) / 20.0) } else { 1.0 };
        if keins && gain == 1.0 {
            kern.neutral_setzen();
            return;
        }
        self.kern_aus_betrag(&hm, gain, &mut kern.m);
        self.kern_aus_betrag(&hs, gain, &mut kern.s);
    }

    /// Zero-phase magnitude -> centred, windowed taps -> partition spectra.
    fn kern_aus_betrag(&mut self, h: &[f64], gain: f64, aus: &mut [Complex32]) {
        let mut spek: Vec<Complex64> = h.iter().map(|&x| Complex64::new(x * gain, 0.0)).collect();
        spek[0].im = 0.0;
        spek[ENTWURF_BINS - 1].im = 0.0;
        let mut h0 = vec![0.0f64; ENTWURF_N];
        let _ = self.ifft.process(&mut spek, &mut h0);
        let skala = 1.0 / ENTWURF_N as f64;
        let mut taps = vec![0.0f64; ENTWURF_N];
        for (n, w) in self.fenster.iter().enumerate() {
            taps[n] = h0[(n + ENTWURF_N - MITTE) % ENTWURF_N] * skala * w;
        }
        let mut zeit = vec![0.0f64; FFT_N];
        let mut sp = vec![Complex64::new(0.0, 0.0); BINS];
        for p in 0..TEILE {
            zeit[..TEIL].copy_from_slice(&taps[p * TEIL..(p + 1) * TEIL]);
            zeit[TEIL..].fill(0.0);
            let _ = self.fft.process(&mut zeit, &mut sp);
            for (o, s) in aus[p * BINS..(p + 1) * BINS].iter_mut().zip(&sp) {
                *o = Complex32::new((s.re / FFT_N as f64) as f32, (s.im / FFT_N as f64) as f32);
            }
        }
    }
}
