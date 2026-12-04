//! Delay allpass block (`diffusor.rs`): energy preserved, flat magnitude, finite on hostile input, reset equals fresh.
use baukasten_dsp::diffusor::{Allpass, Kette};

fn antwort(a: &mut Allpass, n: usize) -> Vec<f32> {
    (0..n).map(|i| a.prozess(if i == 0 { 1.0 } else { 0.0 })).collect()
}

#[test]
fn energie_bleibt_erhalten() {
    let mut a = Allpass::neu(64);
    a.setze(37, 0.7);
    let h = antwort(&mut a, 20_000);
    let e: f64 = h.iter().map(|v| (*v as f64).powi(2)).sum();
    assert!((e - 1.0).abs() < 1e-4, "energy {e}");
}

#[test]
fn betrag_ist_flach() {
    let mut a = Allpass::neu(64);
    a.setze(37, 0.7);
    let h = antwort(&mut a, 20_000);
    for f in [0.01f64, 0.03, 0.07, 0.11, 0.17, 0.23, 0.29, 0.37, 0.43, 0.49] {
        let (mut re, mut im) = (0.0f64, 0.0f64);
        for (n, v) in h.iter().enumerate() {
            let w = 2.0 * std::f64::consts::PI * f * n as f64;
            re += *v as f64 * w.cos();
            im -= *v as f64 * w.sin();
        }
        let db = 10.0 * (re * re + im * im).log10();
        assert!(db.abs() < 0.01, "f {f}: {db} dB");
    }
}

#[test]
fn kette_bleibt_endlich() {
    let mut k = Kette::<4>::neu([29, 41, 53, 67], [0.6, 0.6, 0.5, 0.5]);
    for i in 0..5_000 {
        let x = match i % 7 { 0 => f32::NAN, 1 => 1e30, 2 => f32::INFINITY, _ => 0.5 };
        assert!(k.prozess(x).is_finite(), "sample {i}");
    }
    for _ in 0..5_000 { assert!(k.prozess(0.0).is_finite()); }
}

#[test]
fn grenzen_der_einstellung() {
    let mut a = Allpass::neu(16);
    a.setze(0, 5.0);
    let h = antwort(&mut a, 200);
    assert!(h.iter().all(|v| v.is_finite() && v.abs() <= 2.0));
    a.zuruecksetzen();
    a.setze(1000, -5.0);
    assert!(antwort(&mut a, 200).iter().all(|v| v.is_finite()));
}

#[test]
fn zuruecksetzen_gleich_frisch() {
    let mut a = Allpass::neu(64);
    a.setze(37, 0.7);
    for i in 0..1_000 { a.prozess((i as f32 * 0.3).sin()); }
    a.zuruecksetzen();
    let mut f = Allpass::neu(64);
    f.setze(37, 0.7);
    let (x, y) = (antwort(&mut a, 2_000), antwort(&mut f, 2_000));
    assert!(x.iter().zip(&y).all(|(p, q)| p.to_bits() == q.to_bits()));

    let mut k = Kette::<2>::neu([11, 23], [0.5, 0.5]);
    let mut k2 = Kette::<2>::neu([11, 23], [0.5, 0.5]);
    for i in 0..500 { k.prozess((i as f32).sin()); }
    k.zuruecksetzen();
    for i in 0..500 { assert_eq!(k.prozess(if i == 0 { 1.0 } else { 0.0 }).to_bits(), k2.prozess(if i == 0 { 1.0 } else { 0.0 }).to_bits()); }
}
