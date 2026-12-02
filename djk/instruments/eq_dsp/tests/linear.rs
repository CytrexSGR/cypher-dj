//! Linear-phase engine: FIR design from the band settings, partitioned convolution, kernel handoff, real-time cost.
use eq_dsp::linear::{Falter, Kern, LATENZ_LINEAR};
use eq_dsp::*;
use std::alloc::{GlobalAlloc, Layout, System};
use std::f64::consts::PI;

// The counter belongs to the test thread, not to the process (libtest's own thread allocates on the side).
struct Zaehler;
thread_local! {
    static ANFORDERUNGEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
fn zaehle() {
    let _ = ANFORDERUNGEN.try_with(|c| c.set(c.get() + 1));
}
fn angefordert() -> usize {
    ANFORDERUNGEN.with(|c| c.get())
}
unsafe impl GlobalAlloc for Zaehler {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        zaehle();
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        System.dealloc(p, l)
    }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        zaehle();
        System.realloc(p, l, n)
    }
}
#[global_allocator]
static A: Zaehler = Zaehler;

fn band(art: BandArt, f: f64, g: f64, q: f64) -> BandEinstellung {
    BandEinstellung { an: true, art, freq: f, gain_db: g, q, ..Default::default() }
}

fn mit_kanal(mut b: BandEinstellung, k: Kanal) -> BandEinstellung {
    b.kanal = k;
    b
}

/// Linear-phase stage designed for `baender`, kernel already in place (fade finished).
fn stufe(fs: f64, baender: &[BandEinstellung]) -> Falter {
    let mut f = Falter::neu();
    let mut e = f.entwerfer(fs);
    e.entwerfen(baender, false, 0.0);
    f.block(&mut vec![0.0; 1024], &mut vec![0.0; 1024]);
    f
}

/// Impulse response of the left channel of a stage fed a mono impulse at sample 0.
fn impulsantwort(f: &mut Falter, n: usize) -> Vec<f64> {
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    l[0] = 1.0;
    r[0] = 1.0;
    f.block(&mut l, &mut r);
    l.iter().map(|&x| x as f64).collect()
}

/// Impulse response of the minimum-phase EQ.
fn impulsantwort_eq(fs: f64, baender: &[BandEinstellung], n: usize) -> Vec<f64> {
    let mut eq = Eq::neu(fs);
    for (i, b) in baender.iter().enumerate() {
        eq.setze_band(i, *b);
    }
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    l[0] = 1.0;
    r[0] = 1.0;
    eq.verarbeite_stereo(&mut l, &mut r);
    l.iter().map(|&x| x as f64).collect()
}

fn betrag_db(h: &[f64], f: f64, fs: f64) -> f64 {
    let w = 2.0 * PI * f / fs;
    let (mut re, mut im) = (0.0, 0.0);
    for (n, &x) in h.iter().enumerate() {
        re += x * (w * n as f64).cos();
        im -= x * (w * n as f64).sin();
    }
    10.0 * (re * re + im * im).max(1e-30).log10()
}

fn log_raster(n: usize, lo: f64, hi: f64) -> Vec<f64> {
    (0..n).map(|i| lo * (hi / lo).powf(i as f64 / (n - 1) as f64)).collect()
}

fn rauschen(n: usize, saat: u32) -> Vec<f32> {
    let mut s = saat;
    (0..n)
        .map(|_| {
            s = s.wrapping_mul(1664525).wrapping_add(1013904223);
            ((s >> 8) as f32 / (1u32 << 24) as f32 - 0.5) * 0.8
        })
        .collect()
}

#[test]
fn latenz_ist_2048() {
    assert_eq!(LATENZ_LINEAR, 2048);
}

#[test]
fn alle_baender_aus_ist_reine_verzoegerung() {
    for fs in [44100.0, 48000.0, 96000.0] {
        let mut f = stufe(fs, &[]);
        let h = impulsantwort(&mut f, 6000);
        for (n, &x) in h.iter().enumerate() {
            let soll = if n == 2048 { 1.0 } else { 0.0 };
            assert!((x - soll).abs() < 1e-6, "fs {fs} n {n}: {x}");
        }
    }
    // a signal passes bit-close, 2048 samples late, for any call length
    let x = rauschen(5000, 1);
    let mut f = stufe(48000.0, &[]);
    let (mut l, mut r) = (x.clone(), x.clone());
    f.block(&mut l, &mut r);
    for n in 0..5000 {
        let soll = if n >= 2048 { x[n - 2048] } else { 0.0 };
        assert!((l[n] - soll).abs() < 1e-6, "n {n}");
        assert!((r[n] - soll).abs() < 1e-6, "n {n}");
    }
}

#[test]
fn betrag_folgt_dem_minimalphasigen_eq() {
    let faelle: Vec<Vec<BandEinstellung>> = vec![
        vec![band(BandArt::Glocke, 1000.0, 6.0, 1.0)],
        vec![band(BandArt::HighShelf, 8000.0, -4.0, 0.707)],
        vec![band(BandArt::Glocke, 1000.0, 6.0, 1.0), band(BandArt::HighShelf, 8000.0, -4.0, 0.707)],
        vec![band(BandArt::Glocke, 3000.0, -9.0, 2.0), band(BandArt::LowShelf, 200.0, 4.0, 0.707), band(BandArt::HighCut, 16000.0, 0.0, 0.707)],
    ];
    for fs in [44100.0, 48000.0] {
        for baender in &faelle {
            let mut f = stufe(fs, baender);
            let fir = impulsantwort(&mut f, 8192);
            let eq = impulsantwort_eq(fs, baender, 16384);
            let mut schlimmst = (0.0f64, 0.0);
            for fr in log_raster(120, 80.0, 20000.0) {
                let d = (betrag_db(&fir, fr, fs) - betrag_db(&eq, fr, fs)).abs();
                if d > schlimmst.0 {
                    schlimmst = (d, fr);
                }
            }
            println!("fs {fs}: {} Baender, groesste Abweichung {:.3} dB bei {:.0} Hz", baender.len(), schlimmst.0, schlimmst.1);
            assert!(schlimmst.0 < 0.3, "fs {fs}: {:.3} dB bei {:.0} Hz", schlimmst.0, schlimmst.1);
        }
    }
}

#[test]
fn negativkontrolle_ohne_entwurf_trifft_die_kurve_nicht() {
    let baender = [band(BandArt::Glocke, 1000.0, 6.0, 1.0)];
    let mut f = stufe(48000.0, &[]);
    let fir = impulsantwort(&mut f, 8192);
    let eq = impulsantwort_eq(48000.0, &baender, 16384);
    let d = (betrag_db(&fir, 1000.0, 48000.0) - betrag_db(&eq, 1000.0, 48000.0)).abs();
    assert!(d > 5.0, "the neutral kernel must miss the +6 dB bell: {d}");
}

#[test]
fn impulsantwort_ist_symmetrisch_um_2048() {
    let baender = [band(BandArt::Glocke, 1000.0, 6.0, 1.0), band(BandArt::HighShelf, 8000.0, -4.0, 0.707)];
    let mut f = stufe(48000.0, &baender);
    let h = impulsantwort(&mut f, 6000);
    let mut g = 0.0f64;
    for m in 1..=2047usize {
        g = g.max((h[2048 + m] - h[2048 - m]).abs());
    }
    println!("groesste Asymmetrie {g:e}");
    assert!(g < 1e-5, "asymmetry {g}");
    // the response is not trivial: the centre tap is not the whole story
    assert!(h[2047].abs() > 1e-3 || h[2049].abs() > 1e-3);
    // nothing before the shifted start or after the 4096 taps (plus the 256 of buffering)
    assert!(h[..100].iter().all(|x| x.abs() < 1e-5));
    assert!(h[2048 + 1792 + 4..].iter().all(|x| x.abs() < 1e-5));
}

#[test]
fn mono_durch_ein_side_band_bleibt_mono() {
    let baender = [mit_kanal(band(BandArt::Glocke, 2000.0, 6.0, 1.0), Kanal::Side)];
    let mut f = stufe(48000.0, &baender);
    let x = rauschen(20000, 7);
    let (mut l, mut r) = (x.clone(), x.clone());
    f.block(&mut l, &mut r);
    let (mut e_l, mut e_d) = (0.0f64, 0.0f64);
    for n in 4096..20000 {
        e_l += (l[n] as f64).powi(2);
        e_d += ((l[n] - r[n]) as f64).powi(2);
    }
    let db = 10.0 * (e_d / e_l).max(1e-300).log10();
    println!("Side-Rest im Mono-Signal: {db:.1} dB");
    assert!(db < -100.0, "{db}");
    // positive control: the same band does act on a side-only signal at 2 kHz
    let mut f = stufe(48000.0, &baender);
    let ton: Vec<f32> = (0..20000).map(|n| (0.5 * (2.0 * PI * 2000.0 * n as f64 / 48000.0).sin()) as f32).collect();
    let (mut l, mut r) = (ton.clone(), ton.iter().map(|x| -x).collect::<Vec<_>>());
    f.block(&mut l, &mut r);
    let rms = |v: &[f32]| (v.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / v.len() as f64).sqrt();
    let gewinn = 20.0 * (rms(&l[8192..]) / rms(&ton[8192..])).log10();
    assert!((gewinn - 6.0).abs() < 0.3, "side gain {gewinn}");
}

#[test]
fn mid_band_laesst_ein_side_signal_unveraendert() {
    let baender = [mit_kanal(band(BandArt::Glocke, 2000.0, 9.0, 1.0), Kanal::Mid)];
    let mut f = stufe(48000.0, &baender);
    let x = rauschen(12000, 3);
    let (mut l, mut r) = (x.clone(), x.iter().map(|v| -v).collect::<Vec<_>>());
    f.block(&mut l, &mut r);
    for n in 2048..12000 {
        assert!((l[n] - x[n - 2048]).abs() < 2e-6, "n {n}");
        assert!((r[n] + x[n - 2048]).abs() < 2e-6, "n {n}");
    }
}

#[test]
fn ausgabe_ist_unabhaengig_von_der_blocklaenge() {
    let baender = [band(BandArt::Glocke, 1500.0, 7.0, 1.5), band(BandArt::LowCut, 60.0, 0.0, 0.707)];
    let x = rauschen(9000, 11);
    let y = rauschen(9000, 12);
    let referenz = {
        let mut f = stufe(48000.0, &baender);
        let (mut l, mut r) = (x.clone(), y.clone());
        f.block(&mut l, &mut r);
        (l, r)
    };
    for chunk in [1usize, 7, 64, 255, 256, 257, 1000, 1024] {
        let mut f = stufe(48000.0, &baender);
        let (mut l, mut r) = (x.clone(), y.clone());
        let mut p = 0;
        while p < l.len() {
            let e = (p + chunk).min(l.len());
            f.block(&mut l[p..e], &mut r[p..e]);
            p = e;
        }
        assert_eq!(l, referenz.0, "chunk {chunk}");
        assert_eq!(r, referenz.1, "chunk {chunk}");
    }
}

#[test]
fn kernwechsel_blendet_ohne_knacken() {
    let fs = 48000.0;
    let mut f = Falter::neu();
    let mut e = f.entwerfer(fs);
    let laut = [band(BandArt::Glocke, 1000.0, 6.0, 1.0)];
    let leise = [band(BandArt::Glocke, 1000.0, -6.0, 1.0)];
    e.entwerfen(&laut, false, 0.0);
    let ton = |n: usize| (0.5 * (2.0 * PI * 1000.0 * n as f64 / fs).sin()) as f32;
    let n = 24 * 256;
    let mut l: Vec<f32> = (0..n).map(ton).collect();
    let mut r = l.clone();
    // switch to the quiet kernel half way, in the middle of a call
    let halb = 12 * 256 + 100;
    f.block(&mut l[..halb], &mut r[..halb]);
    e.entwerfen(&leise, false, 0.0);
    f.block(&mut l[halb..], &mut r[halb..]);
    let mut schritt = 0.0f32;
    for i in 1..n {
        schritt = schritt.max((l[i] - l[i - 1]).abs());
    }
    // a 1 kHz sine at 0.5 x 2 (+6 dB) steps at most 0.5 * 2.0 * 2*pi*1000/48000 = 0.131 per sample
    println!("groesster Sprung {schritt:.4}");
    assert!(schritt < 0.15, "step {schritt}");
    // at the end the quiet kernel runs: level about -6 dB (0.25 amplitude)
    let rms = |v: &[f32]| (v.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / v.len() as f64).sqrt();
    let pegel = 20.0 * (rms(&l[n - 2048..]) / (0.5 / 2f64.sqrt())).log10();
    assert!((pegel + 6.0).abs() < 0.3, "final level {pegel} dB");
}

#[test]
fn neuerer_kern_wartet_waehrend_einer_blende() {
    let fs = 48000.0;
    let mut f = Falter::neu();
    let mut e = f.entwerfer(fs);
    let a = [band(BandArt::Glocke, 1000.0, 12.0, 1.0)];
    let b = [band(BandArt::Glocke, 1000.0, -12.0, 1.0)];
    let c = [band(BandArt::Glocke, 1000.0, 3.0, 1.0)];
    let ton = |n: usize| (0.25 * (2.0 * PI * 1000.0 * n as f64 / fs).sin()) as f32;
    let mut l: Vec<f32> = (0..16 * 256).map(ton).collect();
    let mut r = l.clone();
    e.entwerfen(&a, false, 0.0);
    assert!(f.kern_bereit());
    f.block(&mut l[..100], &mut r[..100]); // the fade to `a` starts at the first boundary, mid fade now
    // two designs while the fade runs: only the last one counts afterwards
    e.entwerfen(&b, false, 0.0);
    e.entwerfen(&c, false, 0.0);
    f.block(&mut l[100..], &mut r[100..]);
    assert!(!f.kern_bereit());
    let rms = |v: &[f32]| (v.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / v.len() as f64).sqrt();
    let pegel = 20.0 * (rms(&l[l.len() - 1024..]) / (0.25 / 2f64.sqrt())).log10();
    assert!((pegel - 3.0).abs() < 0.3, "final level {pegel} dB");
}

#[test]
fn nan_im_eingang_vergiftet_die_stufe_nicht() {
    let baender = [band(BandArt::Glocke, 1000.0, 6.0, 1.0)];
    let mut f = stufe(48000.0, &baender);
    let mut l = rauschen(2048, 5);
    let mut r = l.clone();
    l[100] = f32::NAN;
    r[200] = f32::INFINITY;
    f.block(&mut l, &mut r);
    let (mut l, mut r) = (rauschen(8192, 6), rauschen(8192, 6));
    f.block(&mut l, &mut r);
    assert!(l.iter().chain(r.iter()).all(|x| x.is_finite()));
}

#[test]
fn entwurf_ist_wiederholbar_und_nicht_endliche_baender_werden_uebergangen() {
    let fs = 48000.0;
    let mut f = Falter::neu();
    let mut e = f.entwerfer(fs);
    let mut schlecht = band(BandArt::Glocke, f64::NAN, 6.0, 1.0);
    schlecht.gain_db = f64::NAN;
    e.entwerfen(&[schlecht, band(BandArt::Glocke, 1000.0, 6.0, 1.0)], false, 0.0);
    f.block(&mut vec![0.0; 1024], &mut vec![0.0; 1024]);
    let h = impulsantwort(&mut f, 6000);
    assert!(h.iter().all(|x| x.is_finite()));
    let mut g = stufe(fs, &[band(BandArt::Glocke, 1000.0, 6.0, 1.0)]);
    let ref_h = impulsantwort(&mut g, 6000);
    for n in 0..6000 {
        assert!((h[n] - ref_h[n]).abs() < 1e-6);
    }
}

#[test]
fn ausgangspegel_geht_in_den_kern() {
    let mut f = Falter::neu();
    let mut e = f.entwerfer(48000.0);
    e.entwerfen(&[], false, 6.0);
    f.block(&mut vec![0.0; 1024], &mut vec![0.0; 1024]);
    let h = impulsantwort(&mut f, 3000);
    assert!((h[2048] - 10f64.powf(6.0 / 20.0)).abs() < 1e-4, "{}", h[2048]);
}

#[test]
fn echtzeitpfad_allokiert_nicht() {
    let mut f = Falter::neu();
    let mut e = f.entwerfer(48000.0);
    let vor = angefordert();
    let mut kern = Kern::neutral();
    assert!(angefordert() > vor, "positive control: building a kernel allocates");
    let baender = [band(BandArt::Glocke, 1000.0, 6.0, 1.0), band(BandArt::HighShelf, 8000.0, -4.0, 0.707)];
    e.rechne(&baender, false, 0.0, &mut kern);
    let (mut l, mut r) = (vec![0.0f32; 256], vec![0.0f32; 256]);
    let start = angefordert();
    for b in 0..400 {
        for i in 0..256 {
            l[i] = (((b * 256 + i) as f32) * 0.03).sin();
            r[i] = l[i] * 0.5;
        }
        if b % 20 == 0 {
            // both handoff paths, one of them mid fade
            f.tausche(&kern);
        }
        f.block(&mut l[..100], &mut r[..100]);
        f.block(&mut l[100..], &mut r[100..]);
    }
    assert_eq!(angefordert() - start, 0, "block/tausche asked for memory");
    // the design side, in its own thread in the core, may allocate; the mailbox take in block must not
    e.entwerfen(&baender, false, 0.0);
    let start = angefordert();
    for _ in 0..4 {
        f.block(&mut l, &mut r);
    }
    assert_eq!(angefordert() - start, 0, "mailbox take allocated");
}

#[test]
fn entwerfen_in_einem_zweiten_thread_waehrend_gerechnet_wird() {
    let fs = 48000.0;
    let mut f = Falter::neu();
    let mut e = f.entwerfer(fs);
    let t = std::thread::spawn(move || {
        for i in 0..40 {
            let b = [band(BandArt::Glocke, 500.0 + 50.0 * i as f64, (i % 13) as f64 - 6.0, 1.0)];
            e.entwerfen(&b, false, 0.0);
        }
        e.entwerfen(&[band(BandArt::Glocke, 1000.0, 6.0, 1.0)], false, 0.0);
    });
    let mut l = vec![0.0f32; 256];
    let mut r = vec![0.0f32; 256];
    let mut n = 0usize;
    while !t.is_finished() || f.kern_bereit() || n < 64 * 256 {
        for i in 0..256 {
            l[i] = (0.25 * (2.0 * PI * 1000.0 * (n + i) as f64 / fs).sin()) as f32;
            r[i] = l[i];
        }
        f.block(&mut l, &mut r);
        assert!(l.iter().chain(r.iter()).all(|x| x.is_finite() && x.abs() < 2.0));
        n += 256;
    }
    t.join().unwrap();
    // settled on the last design: +6 dB at 1 kHz
    let mut y = vec![0.0f32; 4096];
    let mut z = vec![0.0f32; 4096];
    for i in 0..4096 {
        y[i] = (0.25 * (2.0 * PI * 1000.0 * (n + i) as f64 / fs).sin()) as f32;
        z[i] = y[i];
    }
    f.block(&mut y, &mut z);
    let rms = |v: &[f32]| (v.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / v.len() as f64).sqrt();
    let pegel = 20.0 * (rms(&y[2048..]) / (0.25 / 2f64.sqrt())).log10();
    assert!((pegel - 6.0).abs() < 0.3, "{pegel}");
}

#[test]
fn echtzeitkosten_je_stufe() {
    let baender = [
        band(BandArt::Glocke, 1000.0, 6.0, 1.0),
        band(BandArt::HighShelf, 8000.0, -4.0, 0.707),
        mit_kanal(band(BandArt::Glocke, 3000.0, 3.0, 1.0), Kanal::Side),
    ];
    let mut f = stufe(48000.0, &baender);
    let mut e = f.entwerfer(48000.0);
    let x = rauschen(256, 9);
    let (mut l, mut r) = (x.clone(), x.clone());
    let zeit = |f: &mut Falter, l: &mut Vec<f32>, r: &mut Vec<f32>, runden: usize| {
        let mut alle = Vec::new();
        for _ in 0..runden {
            l.copy_from_slice(&x);
            r.copy_from_slice(&x);
            let t = std::time::Instant::now();
            f.block(l, r);
            alle.push(t.elapsed().as_secs_f64() * 1e6);
        }
        alle.sort_by(|a, b| a.partial_cmp(b).unwrap());
        (alle[0], alle[alle.len() / 2])
    };
    let (ruhig, median) = zeit(&mut f, &mut l, &mut r, 400);
    // a block that includes a kernel fade (two convolutions)
    let mut blende = f64::MAX;
    for i in 0..200 {
        e.entwerfen(&[band(BandArt::Glocke, 1000.0, 6.0 - (i % 2) as f64, 1.0)], false, 0.0);
        l.copy_from_slice(&x);
        r.copy_from_slice(&x);
        let t = std::time::Instant::now();
        f.block(&mut l, &mut r);
        blende = blende.min(t.elapsed().as_secs_f64() * 1e6);
        f.block(&mut l, &mut r);
    }
    println!("Echtzeitkosten je Stufe und Block 256: {ruhig:.1} us (Median {median:.1}), mit Blende {blende:.1} us");
    assert!(ruhig < 150.0, "{ruhig} us");
    assert!(blende < 250.0, "{blende} us");
}
