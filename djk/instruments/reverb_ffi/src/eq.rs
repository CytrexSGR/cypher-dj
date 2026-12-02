//! C ABI around eq_dsp for the djk core (native insert module "eq", 8 bands, stereo in place). Header:
//! djk/core/include/cypherdj/cypher_eq_ffi.h. Same static library as the reverb and the compressor, because two Rust
//! static libraries in one binary collide over the Rust runtime.
//!
//! `cypher_eq_neu` is the only allocator (outside the audio callback); `_block`, `_setze_band`, `_setze_global`,
//! `_leeren` and `_latenz` allocate nothing. A panic never crosses the boundary: in the block it leaves the signal
//! unchanged. Latency is fixed by the sample rate chosen in `neu` (69 samples below 88 kHz, else 0) and does NOT depend
//! on any band setting: the crate always runs the oversampler, so "all bands off" keeps the delay (spec D10).

use eq_dsp::linear::{Entwerfer, Falter, LATENZ_LINEAR};
use eq_dsp::{BandArt, BandEinstellung, DynModus, Dynamik, Eq, Kanal, Steilheit, BAENDER};
use std::panic::{catch_unwind, AssertUnwindSafe};

/// One band over the C boundary. Enums are u8 codes in the order of the crate (art: Glocke, LowShelf, HighShelf, LowCut,
/// HighCut, Kerbe, Bandpass; steilheit: 12, 24, 36, 48 dB; kanal: Stereo, Mid, Side); a code beyond the last is clamped
/// to the last.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct CypherEqBand {
    pub freq: f64,
    pub gain_db: f64,
    pub q: f64,
    pub an: u8,
    pub art: u8,
    pub steilheit: u8,
    pub kanal: u8,
}

impl From<CypherEqBand> for BandEinstellung {
    fn from(c: CypherEqBand) -> Self {
        const ARTEN: [BandArt; 7] = [BandArt::Glocke, BandArt::LowShelf, BandArt::HighShelf, BandArt::LowCut, BandArt::HighCut, BandArt::Kerbe, BandArt::Bandpass];
        const STEIL: [Steilheit; 4] = [Steilheit::Db12, Steilheit::Db24, Steilheit::Db36, Steilheit::Db48];
        const KAN: [Kanal; 3] = [Kanal::Stereo, Kanal::Mid, Kanal::Side];
        BandEinstellung {
            an: c.an != 0,
            art: ARTEN[(c.art as usize).min(ARTEN.len() - 1)],
            freq: c.freq,
            gain_db: c.gain_db,
            q: c.q,
            steilheit: STEIL[(c.steilheit as usize).min(STEIL.len() - 1)],
            kanal: KAN[(c.kanal as usize).min(KAN.len() - 1)],
        }
    }
}

pub struct CypherEq {
    e: Eq,
    #[cfg(feature = "fehlerinjektion")]
    gift: bool,
}

#[no_mangle]
pub extern "C" fn cypher_eq_neu(fs: f64) -> *mut CypherEq {
    if !fs.is_finite() || fs <= 0.0 {
        return std::ptr::null_mut();
    }
    match catch_unwind(|| {
        Box::into_raw(Box::new(CypherEq {
            e: Eq::neu(fs),
            #[cfg(feature = "fehlerinjektion")]
            gift: false,
        }))
    }) {
        Ok(p) => p,
        Err(_) => std::ptr::null_mut(),
    }
}

/// # Safety
/// `h` from `cypher_eq_neu` or null; not used afterwards. A panic while dropping is swallowed (the memory may leak).
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_frei(h: *mut CypherEq) {
    if !h.is_null() {
        let b = Box::from_raw(h);
        let _ = catch_unwind(AssertUnwindSafe(move || {
            #[cfg(feature = "fehlerinjektion")]
            if b.gift {
                panic!("fehlerinjektion");
            }
            drop(b)
        }));
    }
}

/// Band `i` (0..8). An index out of range is ignored. A non-finite freq/gain/q is ignored for an active band (`an != 0`);
/// for a band going off (`an == 0`) the call still switches it off and keeps the old numbers.
/// # Safety
/// `h` valid or null, not concurrent with `cypher_eq_block`.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_setze_band(h: *mut CypherEq, i: u32, b: CypherEqBand) {
    // Switching a band off must always arrive, whatever the other fields hold; only an active band needs finite values.
    if i as usize >= BAENDER || (b.an != 0 && !(b.freq.is_finite() && b.gain_db.is_finite() && b.q.is_finite())) {
        return;
    }
    if let Some(h) = h.as_mut() {
        // A band that is going off keeps its current numbers when the new ones are not finite.
        let _ = catch_unwind(AssertUnwindSafe(|| {
            let mut e: BandEinstellung = b.into();
            if b.an == 0 && !(b.freq.is_finite() && b.gain_db.is_finite() && b.q.is_finite()) {
                let alt = h.e.band(i as usize);
                e.freq = alt.freq;
                e.gain_db = alt.gain_db;
                e.q = alt.q;
            }
            h.e.setze_band(i as usize, e)
        }));
    }
}

/// Dynamics of band `i` (0..8): `modus` 0 off, 1 above threshold, 2 below, 3 above with key, 4 below with key (a code beyond 4
/// is clamped to 4); `schwelle` in dB (detector level), `bereich` in dB (signed range). Out of range `i` or a non-finite
/// number is ignored. Only Bell, Low shelf and High shelf bands act on it.
/// # Safety
/// `h` valid or null, not concurrent with `cypher_eq_block`.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_setze_dyn(h: *mut CypherEq, i: u32, modus: u8, schwelle: f64, bereich: f64) {
    if i as usize >= BAENDER || !(schwelle.is_finite() && bereich.is_finite()) {
        return;
    }
    const MODI: [DynModus; 5] = [DynModus::Aus, DynModus::Ueber, DynModus::Unter, DynModus::UeberSchluessel, DynModus::UnterSchluessel];
    if let Some(h) = h.as_mut() {
        let _ = catch_unwind(AssertUnwindSafe(|| {
            h.e.setze_dyn(i as usize, Dynamik { modus: MODI[(modus as usize).min(MODI.len() - 1)], schwelle_db: schwelle, bereich_db: bereich })
        }));
    }
}

/// Detector attack (0.1..100 ms) and release (5..1000 ms) of the stage; clamped, non-finite ignored.
/// # Safety
/// `h` valid or null, not concurrent with `cypher_eq_block`.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_setze_dyn_zeiten(h: *mut CypherEq, attack_ms: f64, release_ms: f64) {
    if !(attack_ms.is_finite() && release_ms.is_finite()) {
        return;
    }
    if let Some(h) = h.as_mut() {
        let _ = catch_unwind(AssertUnwindSafe(|| h.e.setze_dyn_zeiten(attack_ms, release_ms)));
    }
}

/// Like `cypher_eq_block`, with a key for bands in key mode (3/4). `kl`/`kr` may be null (no key; a null `kr` reuses `kl`);
/// each non-null key must be valid for `n` f32.
/// # Safety
/// `l`, `r` valid for `n` f32 and not overlapping; `kl`, `kr` null or valid for `n` f32 (may alias neither `l` nor `r`).
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_block_schluessel(h: *mut CypherEq, l: *mut f32, r: *mut f32, kl: *const f32, kr: *const f32, n: usize) {
    if l.is_null() || r.is_null() || n == 0 {
        return;
    }
    let (l, r) = (std::slice::from_raw_parts_mut(l, n), std::slice::from_raw_parts_mut(r, n));
    let kl = if kl.is_null() { None } else { Some(std::slice::from_raw_parts(kl, n)) };
    let kr = if kr.is_null() { None } else { Some(std::slice::from_raw_parts(kr, n)) };
    if let Some(h) = h.as_mut() {
        let _ = catch_unwind(AssertUnwindSafe(|| {
            #[cfg(feature = "fehlerinjektion")]
            if h.gift {
                panic!("fehlerinjektion");
            }
            h.e.verarbeite_stereo_mit_schluessel(l, r, kl, kr)
        }));
    }
}

/// Current dynamic gain change of band `i` in dB (0 for null or out of range).
/// # Safety
/// `h` valid or null.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_dyn_db(h: *const CypherEq, i: u32) -> f32 {
    h.as_ref().and_then(|h| catch_unwind(AssertUnwindSafe(|| h.e.dyn_db(i as usize))).ok()).unwrap_or(0.0)
}

/// Signed largest |change| of any band since the last call (negative = cut), then reset. 0 for null.
/// # Safety
/// `h` valid or null, not concurrent with `cypher_eq_block`.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_dyn_max_db(h: *mut CypherEq) -> f32 {
    h.as_mut().and_then(|h| catch_unwind(AssertUnwindSafe(|| h.e.dyn_max_db())).ok()).unwrap_or(0.0)
}

/// Global settings: proportional Q on/off and the output level in dB (the crate clamps to +-24). A non-finite level is ignored.
/// # Safety
/// `h` valid or null.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_setze_global(h: *mut CypherEq, prop_q: u8, ausgang_db: f64) {
    if let Some(h) = h.as_mut() {
        let _ = catch_unwind(AssertUnwindSafe(|| {
            h.e.setze_prop_q(prop_q != 0);
            if ausgang_db.is_finite() {
                h.e.setze_ausgang_db(ausgang_db);
            }
        }));
    }
}

/// State to zero (the core's NaN guard), settings kept, no allocation.
/// # Safety
/// `h` valid or null.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_leeren(h: *mut CypherEq) {
    if let Some(h) = h.as_mut() {
        let _ = catch_unwind(AssertUnwindSafe(|| h.e.reset()));
    }
}

/// Latency in samples (69 at 44.1/48 kHz, 0 from 88 kHz), 0 for null. `neu` returns null for a non-finite or non-positive `fs`.
/// # Safety
/// `h` valid or null.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_latenz(h: *const CypherEq) -> u32 {
    h.as_ref()
        .and_then(|h| {
            catch_unwind(AssertUnwindSafe(|| {
                #[cfg(feature = "fehlerinjektion")]
                if h.gift {
                    panic!("fehlerinjektion");
                }
                h.e.latenz() as u32
            }))
            .ok()
        })
        .unwrap_or(0)
}

/// `n` samples in place. Null handle, null buffers or a panic leave the signal unchanged.
/// # Safety
/// `l`, `r` valid for `n` f32 and not overlapping.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_block(h: *mut CypherEq, l: *mut f32, r: *mut f32, n: usize) {
    if l.is_null() || r.is_null() || n == 0 {
        return;
    }
    let (l, r) = (std::slice::from_raw_parts_mut(l, n), std::slice::from_raw_parts_mut(r, n));
    if let Some(h) = h.as_mut() {
        let _ = catch_unwind(AssertUnwindSafe(|| {
            #[cfg(feature = "fehlerinjektion")]
            if h.gift {
                panic!("fehlerinjektion");
            }
            h.e.verarbeite_stereo(l, r)
        }));
    }
}

/// Test hook (feature `fehlerinjektion` only): the next `cypher_eq_block` panics.
/// # Safety
/// `h` valid or null.
#[cfg(feature = "fehlerinjektion")]
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_vergifte(h: *mut CypherEq) {
    if let Some(h) = h.as_mut() {
        h.gift = true;
    }
}

// ---- Linear-phase stage (eq_dsp::linear): FIR 4096 slots, latency 2048, kernel designed off the audio thread ----------

/// Real-time half of a linear-phase stage (one per stage). `cypher_eq_lin_neu` is its only allocator.
pub struct CypherEqLin {
    f: Falter,
}

/// Design half of a linear-phase stage, for ONE design thread. Allocates in `cypher_eq_lin_entwerfen`, never touches the
/// callback's data except through the lock-free mailbox. Outlives its stage safely (they share the kernel pool).
pub struct CypherEqLinEntwurf {
    e: Entwerfer,
}

/// New linear-phase convolver: a pure delay of `cypher_eq_lin_latenz()` samples until a kernel is designed. Null on failure.
#[no_mangle]
pub extern "C" fn cypher_eq_lin_neu() -> *mut CypherEqLin {
    catch_unwind(|| Box::into_raw(Box::new(CypherEqLin { f: Falter::neu() }))).unwrap_or(std::ptr::null_mut())
}

/// # Safety
/// `h` from `cypher_eq_lin_neu` or null; not used afterwards (a design handle made from it stays valid).
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_lin_frei(h: *mut CypherEqLin) {
    if !h.is_null() {
        let b = Box::from_raw(h);
        let _ = catch_unwind(AssertUnwindSafe(move || drop(b)));
    }
}

/// Design side for stage `h` at sample rate `fs`. Null for a null `h`, a non-finite or non-positive `fs`, or when the stage
/// already has one (free that first).
/// # Safety
/// `h` valid or null.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_lin_entwurf_neu(h: *const CypherEqLin, fs: f64) -> *mut CypherEqLinEntwurf {
    if !fs.is_finite() || fs <= 0.0 {
        return std::ptr::null_mut();
    }
    match h.as_ref() {
        Some(h) => catch_unwind(AssertUnwindSafe(|| match h.f.try_entwerfer(fs) {
            Some(e) => Box::into_raw(Box::new(CypherEqLinEntwurf { e })),
            None => std::ptr::null_mut(),
        }))
        .unwrap_or(std::ptr::null_mut()),
        None => std::ptr::null_mut(),
    }
}

/// # Safety
/// `d` from `cypher_eq_lin_entwurf_neu` or null; not used afterwards.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_lin_entwurf_frei(d: *mut CypherEqLinEntwurf) {
    if !d.is_null() {
        let b = Box::from_raw(d);
        let _ = catch_unwind(AssertUnwindSafe(move || drop(b)));
    }
}

/// Design the kernel for `n` bands (the first 8 count; a band that is off or has a non-finite number is skipped) and hand it
/// to the stage: it fades in at the callback's next 256-sample boundary, a newer one replaces one not taken yet. `prop_q` and
/// `ausgang_db` as in `cypher_eq_setze_global` (a non-finite level counts as 0 dB). Allocates and takes a few milliseconds:
/// design thread only. Returns 1 when published, 0 for a null handle or null `bands` with `n > 0`.
/// # Safety
/// `d` valid or null; `bands` null or valid for `n` bands; one thread per design handle.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_lin_entwerfen(d: *mut CypherEqLinEntwurf, bands: *const CypherEqBand, n: u32, prop_q: u8, ausgang_db: f64) -> u8 {
    let Some(d) = d.as_mut() else { return 0 };
    if bands.is_null() && n > 0 {
        return 0;
    }
    let b: Vec<BandEinstellung> = if n == 0 { Vec::new() } else { std::slice::from_raw_parts(bands, n as usize).iter().map(|&c| c.into()).collect() };
    catch_unwind(AssertUnwindSafe(|| d.e.entwerfen(&b, prop_q != 0, ausgang_db))).map_or(0, |_| 1)
}

/// 1 when a designed kernel is waiting for the callback to take it (0 for null).
/// # Safety
/// `h` valid or null.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_lin_kern_bereit(h: *const CypherEqLin) -> u8 {
    h.as_ref().map_or(0, |h| h.f.kern_bereit() as u8)
}

/// Latency of every linear stage in samples, whatever the sample rate or bands (kernel centre plus block buffering).
#[no_mangle]
pub extern "C" fn cypher_eq_lin_latenz() -> u32 {
    LATENZ_LINEAR as u32
}

/// State to zero (settings and kernels kept), no allocation: the core's NaN guard.
/// # Safety
/// `h` valid or null.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_lin_leeren(h: *mut CypherEqLin) {
    if let Some(h) = h.as_mut() {
        let _ = catch_unwind(AssertUnwindSafe(|| h.f.leeren()));
    }
}

/// A new owner takes the stage: state to zero, the kernel in force becomes a pure delay and a kernel still waiting in the
/// mailbox (designed for the old owner) is dropped. No allocation, no wait. Null is ignored.
/// # Safety
/// `h` valid or null.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_lin_neu_beginnen(h: *mut CypherEqLin) {
    if let Some(h) = h.as_mut() {
        let _ = catch_unwind(AssertUnwindSafe(|| h.f.neu_beginnen()));
    }
}

/// `n` samples in place, any `n`; no allocation, no lock. Non-finite input counts as 0. Null handle or buffers, or a panic,
/// leave the signal unchanged.
/// # Safety
/// `l`, `r` valid for `n` f32 and not overlapping.
#[no_mangle]
pub unsafe extern "C" fn cypher_eq_lin_block(h: *mut CypherEqLin, l: *mut f32, r: *mut f32, n: usize) {
    if l.is_null() || r.is_null() || n == 0 {
        return;
    }
    if let Some(h) = h.as_mut() {
        let (l, r) = (std::slice::from_raw_parts_mut(l, n), std::slice::from_raw_parts_mut(r, n));
        let _ = catch_unwind(AssertUnwindSafe(|| h.f.block(l, r)));
    }
}
