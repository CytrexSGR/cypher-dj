//! `fdn` block (src/fdn.rs): the open feedback delay network reverb. Block level tests on `FdnBlock` (decay time, freeze, dry
//! pass, width, bounded output) and one graph test (a loop around the whole node translates and stays finite).
use baukasten_dsp::fdn::{FdnBlock, FdnParam};
use baukasten_dsp::{uebersetze, ARTEN};

const SR: f32 = 48_000.0;

fn rauschen(n: usize, amp: f32, seed: u32) -> Vec<f32> {
    let mut s: u32 = seed;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

fn param(mix: f32, decay: f32) -> FdnParam { FdnParam { mix, decay, ..FdnParam::default() } }

/// Schroeder backward integration of the energy of `y`, line fit between -5 and -35 dB, extrapolated to -60 dB (seconds)
fn rt60(y: &[f64]) -> f64 {
    let mut e = vec![0.0f64; y.len()];
    let mut summe = 0.0;
    for i in (0..y.len()).rev() { summe += y[i] * y[i]; e[i] = summe; }
    let db: Vec<f64> = e.iter().map(|v| 10.0 * (v / e[0]).max(1e-30).log10()).collect();
    let (von, bis) = (db.iter().position(|v| *v <= -5.0).unwrap(), db.iter().position(|v| *v <= -35.0).expect("tail never reaches -35 dB"));
    let n = (bis - von + 1) as f64;
    let (mut sx, mut sy, mut sxx, mut sxy) = (0.0, 0.0, 0.0, 0.0);
    for i in von..=bis { let (x, yy) = (i as f64 / SR as f64, db[i]); sx += x; sy += yy; sxx += x * x; sxy += x * yy; }
    let steigung = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    -60.0 / steigung
}

fn impuls_antwort(decay: f32, sekunden: usize) -> Vec<f64> {
    let mut b = FdnBlock::neu(SR, 4.0, false, 1.0);
    let p = FdnParam { mix: 1.0, decay, modul: 0.0, hoch: 20_000.0, tief: 1.0, ..FdnParam::default() };
    (0..sekunden * 48_000).map(|i| { let x = if i == 0 { 1.0 } else { 0.0 }; let (l, r) = b.prozess(x, x, &p); (l as f64) + (r as f64) }).collect()
}

#[test]
fn rt60_folgt_decay() {
    for (decay, sek) in [(1.0f32, 4usize), (4.0, 12)] {
        let t = rt60(&impuls_antwort(decay, sek));
        println!("MESS fdn rt60 decay {decay}: {t:.3} s");
        assert!((t - decay as f64).abs() <= 0.15 * decay as f64, "decay {decay}: measured RT60 {t}");
    }
}

#[test]
fn freeze_haelt_den_schwanz() {
    let mut b = FdnBlock::neu(SR, 4.0, false, 1.0);
    let p = FdnParam { mix: 1.0, decay: 2.0, ..FdnParam::default() };
    let x = rauschen(24_000, 0.5, 7);
    for v in &x { b.prozess(*v, *v, &p); }
    b.freeze = true;
    let fenster = |b: &mut FdnBlock, n: usize| -> f64 {
        (0..n).map(|_| { let (l, r) = b.prozess(0.0, 0.0, &p); (l * l + r * r) as f64 }).sum::<f64>()
    };
    let (erst, _, spaet) = (fenster(&mut b, 48_000), fenster(&mut b, 8 * 48_000), fenster(&mut b, 48_000));
    let db = 10.0 * (spaet / erst).log10();
    println!("MESS fdn freeze: energy change over 9 s {db:+.3} dB");
    assert!(erst > 1e-3, "no tail to hold");
    assert!(db.abs() <= 1.0, "frozen tail drifted by {db} dB");
}

#[test]
fn freeze_schliesst_den_eingang() {
    let mut b = FdnBlock::neu(SR, 4.0, true, 1.0);
    let p = param(1.0, 3.0);
    let spitze = rauschen(20_000, 0.8, 3).iter().map(|v| { let (l, r) = b.prozess(*v, *v, &p); l.abs().max(r.abs()) }).fold(0.0f32, f32::max);
    assert_eq!(spitze, 0.0, "a frozen empty reverb must stay silent");
}

#[test]
fn mix_null_reicht_die_eingabe_bitgleich_durch() {
    let mut b = FdnBlock::neu(SR, 4.0, false, 1.0);
    let p = param(0.0, 3.0);
    let (xl, xr) = (rauschen(30_000, 0.9, 11), rauschen(30_000, 0.9, 13));
    for i in 0..xl.len() {
        let (l, r) = b.prozess(xl[i], xr[i], &p);
        assert_eq!((l.to_bits(), r.to_bits()), (xl[i].to_bits(), xr[i].to_bits()), "sample {i}");
    }
}

fn korrelation(a: &[f32], b: &[f32]) -> f64 {
    let (mut ab, mut aa, mut bb) = (0.0f64, 0.0f64, 0.0f64);
    for (x, y) in a.iter().zip(b) { ab += (*x as f64) * (*y as f64); aa += (*x as f64).powi(2); bb += (*y as f64).powi(2); }
    ab / (aa * bb).sqrt().max(1e-30)
}

#[test]
fn breite_trennt_links_und_rechts() {
    let x = rauschen(48_000, 0.5, 5);
    let lauf = |breite: f32| {
        let mut b = FdnBlock::neu(SR, 4.0, false, breite);
        let p = param(1.0, 2.0);
        let y: Vec<(f32, f32)> = x.iter().map(|v| b.prozess(*v, *v, &p)).collect();
        let (l, r): (Vec<f32>, Vec<f32>) = y[12_000..].iter().copied().unzip();
        (l, r)
    };
    let (l1, r1) = lauf(1.0);
    let c = korrelation(&l1, &r1);
    println!("MESS fdn correlation at width 1: {c:.3}");
    assert!(c < 0.9, "L and R too alike at width 1: {c}");
    assert!(l1.iter().any(|v| v.abs() > 1e-3));
    let (l0, r0) = lauf(0.0);
    assert!(l0.iter().zip(&r0).all(|(a, b)| a.to_bits() == b.to_bits()), "width 0 must be mono");
    assert!(l0.iter().any(|v| v.abs() > 1e-3));
}

#[test]
fn ausgang_bleibt_unter_vier() {
    let mut b = FdnBlock::neu(SR, 4.0, false, 1.0);
    let p = FdnParam { mix: 1.0, decay: 60.0, modul: 1.0, ..FdnParam::default() };
    let x = rauschen(10 * 48_000, 1.0, 17);
    let spitze = x.iter().map(|v| {
        let (l, r) = b.prozess(*v, -*v, &p);
        assert!(l.is_finite() && r.is_finite());
        l.abs().max(r.abs())
    }).fold(0.0f32, f32::max);
    println!("MESS fdn peak with full scale noise at decay 60: {spitze:.3}");
    assert!(spitze <= 4.0, "peak {spitze}");
}

#[test]
fn nicht_endliches_erreicht_keinen_puffer() {
    let mut b = FdnBlock::neu(SR, 4.0, false, 1.0);
    let p = param(1.0, 2.0);
    for v in [f32::NAN, f32::INFINITY, 1e30, -1e30] { let (l, r) = b.prozess(v, v, &p); assert!(l.is_finite() && r.is_finite()); }
    for _ in 0..48_000 { let (l, r) = b.prozess(0.0, 0.0, &p); assert!(l.is_finite() && r.is_finite() && l.abs() <= 4.0 && r.abs() <= 4.0); }
    let bad = FdnParam { mix: f32::NAN, decay: f32::NAN, groesse: f32::INFINITY, hoch: f32::NAN, tief: -1.0, modul: f32::NAN, pre: f32::NAN };
    for _ in 0..1000 { let (l, r) = b.prozess(0.1, 0.1, &bad); assert!(l.is_finite() && r.is_finite()); }
}

#[test]
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(20_000, 0.5, 23);
    let p = FdnParam { mix: 0.6, decay: 3.0, pre: 20.0, ..FdnParam::default() };
    let lauf = |b: &mut FdnBlock| x.iter().map(|v| b.prozess(*v, *v, &p)).map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut b = FdnBlock::neu(SR, 4.0, false, 1.0);
    let erst = lauf(&mut b);
    b.zuruecksetzen();
    assert_eq!(erst, lauf(&mut b));
}

#[test]
fn graph_schleife_um_den_knoten_bleibt_endlich() {
    // fdn.l -> tonhoehe -> mul -> leitung -> fdn.x: the loop around the whole node, the way fx-shimmer loops around `hall`
    let json = r#"{"format":"baukasten/2","name":"schleife","stimmen":1,
        "knoten":[{"id":"ein","art":"eingang"},{"id":"f","art":"fdn","decay":4,"mix":1},{"id":"t","art":"tonhoehe","st":7,"mix":1},
                  {"id":"g","art":"mul","b":0.5},{"id":"le","art":"leitung","zeit":1,"max":4},{"id":"aus","art":"ausgang"}],
        "kanten":[{"von":"ein.l","nach":"f.l"},{"von":"ein.r","nach":"f.r"},{"von":"le.aus","nach":"f.x"},
                  {"von":"f.l","nach":"t.x"},{"von":"t.aus","nach":"g.a"},{"von":"g.aus","nach":"le.x"},
                  {"von":"f.l","nach":"aus.l"},{"von":"f.r","nach":"aus.r"}]}"#;
    let mut p = uebersetze(json, SR).unwrap_or_else(|e| panic!("{e}"));
    let x = rauschen(10 * 48_000, 0.8, 29);
    let mut spitze = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let v = if i < 24_000 { *v } else { 0.0 };
        p.setze_eingang(v, v);
        let (l, r) = p.sample_stereo();
        assert!(l.is_finite() && r.is_finite(), "sample {i}");
        spitze = spitze.max(l.abs()).max(r.abs());
    }
    assert_eq!(p.rettungen, 0);
    println!("MESS fdn loop peak {spitze:.3}");
    assert!(spitze <= 4.0);
}

#[test]
fn art_ist_angehaengt_mit_den_ports_der_spec() {
    let a = ARTEN.iter().find(|a| a.art == "fdn").expect("fdn is an art");
    assert_eq!(a.ein, ["x", "l", "r", "mix", "decay", "groesse", "hoch", "tief", "mod", "pre"]);
    assert_eq!(a.aus, ["l", "r"]);
    let soll = [("mix", 0.3), ("decay", 3.0), ("groesse", 1.0), ("hoch", 6000.0), ("tief", 1.0), ("mod", 0.3), ("pre", 10.0),
                ("freeze", 0.0), ("breite", 1.0), ("max_groesse", 4.0)];
    for (n, v) in soll {
        assert_eq!(a.frei.iter().find(|(f, _)| *f == n).map(|(_, w)| *w), Some(v), "default of {n}");
    }
}
