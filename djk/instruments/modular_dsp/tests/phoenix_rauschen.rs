//! Shaped noise of a Phoenix voice (`phoenix_rauschen`): the band std of the file is met within 1 dB in its band and 30 dB down
//! outside, gain 0 is silent, seeds decorrelate voices, a seed is deterministic, and the real-time path never allocates.
use baukasten_dsp::phoenix_rauschen::{plan, Rauschen};
use realfft::num_complex::Complex;
use realfft::RealFftPlanner;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

struct Zaehler;
thread_local! { static ANFORDERUNGEN: Cell<usize> = const { Cell::new(0) }; }
fn anforderungen() -> usize { ANFORDERUNGEN.with(|c| c.get()) }
unsafe impl GlobalAlloc for Zaehler {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        ANFORDERUNGEN.with(|c| c.set(c.get() + 1));
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        ANFORDERUNGEN.with(|c| c.set(c.get() + 1));
        System.realloc(p, l, n)
    }
}
#[global_allocator]
static A: Zaehler = Zaehler;

const SR: f32 = 48_000.0;
const KANTEN: [f32; 4] = [0.0, 1000.0, 2000.0, 24_000.0];

fn render(r: &mut Rauschen, baender: &[f32], kanten: &[f32], gain: f32, n: usize) -> Vec<f32> {
    (0..n).map(|_| r.naechstes(baender, kanten, gain)).collect()
}

/// Mean power per bin (Hann segments of 4096, hop 2048), normalised so that white noise of std s gives s^2 summed over all bins
/// of the full spectrum; returns the one-sided table for bins 0..=2048 with the pair weight already in.
fn leistung(x: &[f32]) -> Vec<f64> {
    const N: usize = 4096;
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(N);
    let w: Vec<f32> = (0..N).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / N as f32).cos()).collect();
    let wsum: f64 = w.iter().map(|v| (*v as f64).powi(2)).sum();
    let mut acc = vec![0.0f64; N / 2 + 1];
    let mut n_seg = 0;
    let mut start = 1024; // skip the fade-in of the first hop
    while start + N <= x.len() {
        let mut puffer: Vec<f32> = (0..N).map(|i| x[start + i] * w[i]).collect();
        let mut sp = vec![Complex::new(0.0, 0.0); N / 2 + 1];
        fft.process(&mut puffer, &mut sp).unwrap();
        for (k, c) in sp.iter().enumerate() {
            let pair = if k == 0 || k == N / 2 { 1.0 } else { 2.0 };
            acc[k] += pair * c.norm_sqr() as f64 / (N as f64 * wsum);
        }
        n_seg += 1;
        start += N / 2;
    }
    acc.iter().map(|v| v / n_seg as f64).collect()
}

fn bereich(p: &[f64], von: f32, bis: f32) -> (f64, f64) {
    let bin = SR / 4096.0;
    let (a, b) = ((von / bin).ceil() as usize, (bis / bin).floor() as usize);
    let s: f64 = p[a..=b].iter().sum();
    (s, s / (b - a + 1) as f64)
}

fn db(v: f64) -> f64 { 10.0 * v.max(1e-30).log10() }

#[test]
fn ein_band_trifft_den_pegel_und_ist_ausserhalb_leise() {
    let mut r = Rauschen::neu(7);
    let std = 0.1f32;
    let x = render(&mut r, &[0.0, std, 0.0], &KANTEN, 1.0, 96_000);
    assert!(x.iter().all(|v| v.is_finite()));
    let p = leistung(&x);
    // power of the band 1..2 kHz against std^2 * W / 24000
    let (innen, innen_dichte) = bereich(&p, 1000.0, 2000.0);
    let soll = (std as f64).powi(2) * 1000.0 / 24_000.0;
    let abw = db(innen) - db(soll);
    println!("MESS band power {:.3e} expected {soll:.3e} ({abw:+.2} dB)", innen);
    assert!(abw.abs() < 1.0, "band power {abw:+.2} dB from the stored std");
    // away from the edges (the window leaks a little): 100..500 Hz and 3..20 kHz
    for (von, bis) in [(100.0, 500.0), (3000.0, 20_000.0)] {
        let (_, d) = bereich(&p, von, bis);
        let unter = db(innen_dichte) - db(d);
        println!("MESS {von}..{bis} Hz is {unter:.1} dB below the band");
        assert!(unter >= 30.0, "{von}..{bis} Hz only {unter:.1} dB below the band");
    }
}

#[test]
fn weisses_rauschen_hat_die_std_der_datei() {
    let mut r = Rauschen::neu(11);
    let x = render(&mut r, &[0.2], &[0.0, 24_000.0], 1.0, 96_000);
    let v: f64 = x[2048..].iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / (x.len() - 2048) as f64;
    println!("MESS white std {:.4}", v.sqrt());
    assert!((v.sqrt() - 0.2).abs() < 0.2 * 0.1, "std {} instead of 0.2", v.sqrt());
}

#[test]
fn gain_null_ist_still_und_gain_skaliert() {
    let mut r = Rauschen::neu(3);
    let x = render(&mut r, &[0.1], &[0.0, 24_000.0], 0.0, 4096);
    assert!(x.iter().all(|v| *v == 0.0));
    let mut a = Rauschen::neu(3);
    let mut b = Rauschen::neu(3);
    let (xa, xb) = (render(&mut a, &[0.1], &[0.0, 24_000.0], 1.0, 4096), render(&mut b, &[0.1], &[0.0, 24_000.0], 2.0, 4096));
    assert!(xa.iter().zip(&xb).all(|(p, q)| (2.0 * p - q).abs() < 1e-7));
    let mut c = Rauschen::neu(3);
    assert!(render(&mut c, &[0.1], &[0.0, 24_000.0], f32::NAN, 1024).iter().all(|v| *v == 0.0), "non-finite gain is silence");
}

#[test]
fn zwei_stimmen_mit_anderer_saat_sind_unkorreliert() {
    let (mut a, mut b) = (Rauschen::neu(1), Rauschen::neu(2));
    let bd = [0.1f32];
    let kt = [0.0f32, 24_000.0];
    let (x, y) = (render(&mut a, &bd, &kt, 1.0, 96_000), render(&mut b, &bd, &kt, 1.0, 96_000));
    let (xy, xx, yy) = x.iter().zip(&y).fold((0.0f64, 0.0f64, 0.0f64), |(s, p, q), (u, v)| {
        (s + (*u as f64) * (*v as f64), p + (*u as f64).powi(2), q + (*v as f64).powi(2))
    });
    let korr = xy / (xx * yy).sqrt();
    println!("MESS correlation {korr:.5}");
    assert!(korr.abs() < 0.02, "correlation {korr}");
}

#[test]
fn eine_saat_ist_bitgleich_und_zuruecksetzen_wiederholt() {
    let bd = [0.0f32, 0.1, 0.05];
    let (mut a, mut b) = (Rauschen::neu(42), Rauschen::neu_geteilt(plan(), 42));
    let (xa, xb) = (render(&mut a, &bd, &KANTEN, 1.0, 5000), render(&mut b, &bd, &KANTEN, 1.0, 5000));
    assert_eq!(xa, xb);
    a.zuruecksetzen();
    assert_eq!(render(&mut a, &bd, &KANTEN, 1.0, 5000), xa);
}

#[test]
fn unbrauchbare_staerken_kommen_nicht_in_den_zustand() {
    let mut r = Rauschen::neu(5);
    let bd = [f32::NAN, -1.0, f32::INFINITY];
    let x = render(&mut r, &bd, &KANTEN, 1.0, 4096);
    assert!(x.iter().all(|v| *v == 0.0), "bad band stds count as 0");
    // the state is healthy afterwards
    let y = render(&mut r, &[0.1], &[0.0, 24_000.0], 1.0, 4096);
    assert!(y.iter().all(|v| v.is_finite()) && y.iter().any(|v| *v != 0.0));
    // fewer stds than edges, and an empty edge list, do not read out of range
    let z = render(&mut r, &[0.1], &KANTEN, 1.0, 1024);
    assert!(z.iter().all(|v| v.is_finite()));
    assert!(render(&mut r, &[], &[], 1.0, 1024).iter().all(|v| v.is_finite()));
}

#[test]
fn ohne_allokation() {
    let vor = anforderungen();
    let mut r = Rauschen::neu(9);
    assert!(anforderungen() > vor, "positive control: construction must allocate");
    let bd = [0.0f32, 0.1, 0.05];
    let start = anforderungen();
    let mut summe = 0.0f32;
    for i in 0..96_000u32 {
        let g = (i % 100) as f32 / 50.0;
        let b = [0.01 * (i % 7) as f32, 0.1, 0.05 + bd[1]];
        summe += r.naechstes(&b, &KANTEN, g);
        if i == 50_000 { r.zuruecksetzen(); }
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}
