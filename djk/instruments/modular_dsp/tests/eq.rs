//! Baukasten block `eq` (type 63): four band equaliser, one stereo sum point wrapping the channel EQ's band engine.
//! Frequency responses are measured on the block (steady sine, quadrature demodulation over whole seconds) and compared with the
//! analog prototype the channel EQ designs against (`eq_dsp::entwurf::prototyp`), so the test fails if the wrapper picks the wrong
//! type, mixes up parameters or loses accuracy; stability, smoothing and the graph interface are tested on top.
use baukasten_dsp::eq::EqBlock;
use baukasten_dsp::{uebersetze, ARTEN};
use eq_dsp::entwurf::{prototyp, Art};
use std::f64::consts::PI;

const SR: f64 = 48_000.0;
type P = [[f32; 3]; 4];

/// a block with band 0 of type `t` (slope `s`), the others off, and its constant parameters
fn block(t: u8, s: u8, f: f32, g: f32, q: f32, sr: f64) -> (EqBlock, P) {
    let mut p: P = [[1000.0, 0.0, 0.707]; 4];
    p[0] = [f, g, q];
    (EqBlock::neu(sr as f32, [t, 0, 0, 0], [s, 0, 0, 0]), p)
}

/// gain in dB of the block at `f` for a steady sine, left channel; `r` carries the same signal
fn gemessen(e: &mut EqBlock, p: &P, f: f64, sr: f64) -> f64 {
    let n = sr as usize; // one second after one second of settling
    let w = 2.0 * PI * f / sr;
    let (mut ci, mut cq, mut cw) = (0.0, 0.0, 0.0);
    for i in 0..2 * n {
        let x = (w * i as f64).sin() as f32 * 0.25;
        let (y, _) = e.prozess(x, x, p, p);
        if i >= n {
            let k = i - n;
            let win = 0.5 - 0.5 * (2.0 * PI * k as f64 / n as f64).cos();
            let (s, c) = (w * i as f64).sin_cos();
            ci += win * y as f64 * s;
            cq += win * y as f64 * c;
            cw += win;
        }
    }
    20.0 * ((ci * ci + cq * cq).sqrt() * 2.0 / cw / 0.25).log10()
}

const PUNKTE: [f64; 10] = [60.0, 150.0, 400.0, 800.0, 1000.0, 1700.0, 2600.0, 4000.0, 8000.0, 12_000.0];

#[test]
fn frequenzgang_je_typ_gegen_den_analogen_prototyp() {
    // (type code, prototype, f0, gain, q, name)
    let faelle: [(u8, Art, f32, f32, f32, &str); 8] = [
        (1, Art::Glocke, 1000.0, 9.0, 1.4, "bell boost"),
        (1, Art::Glocke, 1000.0, -12.0, 0.9, "bell cut"),
        (2, Art::LowShelf, 400.0, 8.0, 0.707, "low shelf boost"),
        (2, Art::LowShelf, 400.0, -10.0, 0.9, "low shelf cut"),
        (3, Art::HighShelf, 2600.0, 9.0, 0.707, "high shelf boost"),
        (3, Art::HighShelf, 2600.0, -9.0, 0.707, "high shelf cut"),
        (4, Art::Kerbe, 1700.0, 0.0, 2.0, "notch"),
        (5, Art::Hochpass, 400.0, 0.0, 0.707, "high-pass 12 dB"),
    ];
    let mut faelle = faelle.to_vec();
    faelle.push((6, Art::Tiefpass, 4000.0, 0.0, 0.9, "low-pass 12 dB"));
    let mut schlimmster = 0.0f64;
    for (t, art, f0, g, q, name) in faelle {
        let (mut e, p) = block(t, 0, f0, g, q, SR);
        let an = prototyp(art, g as f64, q as f64);
        for f in PUNKTE {
            let soll = an.betrag_db(f / f0 as f64);
            // the notch is a deep null: compare there only down to -40 dB, the measurement floor of a finite window
            let ist = gemessen(&mut e, &p, f, SR);
            let fehler = (ist - soll).abs();
            if soll > -40.0 {
                schlimmster = schlimmster.max(fehler);
                assert!(fehler <= 0.1, "{name} at {f} Hz: measured {ist:.3} dB, analog target {soll:.3} dB (error {fehler:.3})");
            }
        }
    }
    println!("MESS eq frequenzgang: worst error against the analog prototype over 9 settings x 10 points {schlimmster:.4} dB");
}

#[test]
fn steile_schnitte_sind_butterworth() {
    // 24 dB/oct at q = 0.7071 is a 4th order Butterworth: |H|^2 = 1 / (1 + (f0/f)^8) high-pass, 1 / (1 + (f/f0)^8) low-pass
    for (t, s, f0) in [(5u8, 1u8, 300.0f32), (6, 1, 5000.0), (5, 3, 200.0), (6, 3, 3000.0)] {
        let (mut e, p) = block(t, s, f0, 0.0, 0.70710678, SR);
        let ord = 2.0 * (s as f64 + 1.0);
        for f in PUNKTE {
            let x = if t == 5 { f0 as f64 / f } else { f / f0 as f64 };
            let soll = -10.0 * (1.0 + x.powf(2.0 * ord)).log10();
            if soll < -60.0 { continue; }
            let ist = gemessen(&mut e, &p, f, SR);
            assert!((ist - soll).abs() <= 0.1, "type {t} slope {s} f0 {f0} at {f} Hz: {ist:.3} dB against {soll:.3} dB");
        }
    }
}

#[test]
fn aus_ist_durchlass_und_ohne_latenz() {
    let (mut e, p) = block(0, 0, 1000.0, 12.0, 1.0, SR);
    for i in 0..4800 {
        let x = ((i * 7919) % 2000) as f32 / 1000.0 - 1.0;
        let (l, r) = e.prozess(x, -x, &p, &p);
        assert!(l == x && r == -x, "an off band must be a bit-exact wire, sample {i}: {l} {r}");
    }
    // zero latency: an impulse through an active bell shows at sample 0
    let (mut e, p) = block(1, 0, 1000.0, 6.0, 1.0, SR);
    let (y0, _) = e.prozess(1.0, 1.0, &p, &p);
    assert!(y0 > 0.5, "impulse must appear in the same sample, got {y0}");
}

/// Small pseudo random source for the stress tests.
struct Zufall(u32);
impl Zufall {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as f32 / u32::MAX as f32
    }
}

#[test]
fn stabil_an_allen_ecken() {
    let mut z = Zufall(0x2545_f491);
    let mut fehler = Vec::new();
    let mut spitze = 0.0f32;
    for sr in [44_100.0, 48_000.0, 96_000.0] {
        for t in 1..=6u8 {
            for s in [0u8, 3] {
                for f in [10.0f32, 20.0, 100.0, 1000.0, 10_000.0, 20_000.0, 22_000.0] {
                    for g in [-24.0f32, 0.0, 24.0] {
                        for q in [0.1f32, 0.707, 18.0] {
                            let (mut e, p) = block(t, s, f, g, q, sr);
                            for i in 0..4000 {
                                let x = z.next() * 2.0 - 1.0;
                                let (l, r) = e.prozess(x, x * 0.5, &p, &p);
                                spitze = spitze.max(l.abs()).max(r.abs());
                                if !(l.is_finite() && r.is_finite()) || l.abs() > 500.0 {
                                    fehler.push(format!("sr {sr} t {t} s {s} f {f} g {g} q {q} sample {i}: {l} {r}"));
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    println!("MESS eq stabil: largest output sample over all corners with unit noise {spitze:.2}");
    assert!(fehler.is_empty(), "{} corners failed, first: {:?}", fehler.len(), fehler.first());
}

#[test]
fn stabil_unter_wilder_modulation() {
    let mut z = Zufall(12345);
    for sr in [44_100.0f64, 48_000.0] {
        let mut e = EqBlock::neu(sr as f32, [1, 2, 3, 5], [0, 0, 0, 3]);
        let vorgabe: P = [[1000.0, 0.0, 0.707]; 4];
        let mut spitze = 0.0f32;
        for i in 0..(10 * sr as usize) {
            let mut p: P = vorgabe;
            for b in p.iter_mut() {
                // every parameter jumps to a random corner value every few samples, sometimes non-finite
                if i % 7 == 0 {
                    *b = [10.0 * 2200.0f32.powf(z.next()), (z.next() * 2.0 - 1.0) * 30.0, 0.05 * 400.0f32.powf(z.next())];
                    if z.next() < 0.02 { b[(z.next() * 3.0) as usize % 3] = f32::NAN; }
                } else {
                    *b = [f32::NAN; 3];
                }
            }
            // after the first call a stale p is fine: the block keeps the last finite value per call through `vorgabe`
            let x = z.next() * 2.0 - 1.0;
            let (l, r) = e.prozess(x, x, &p, &vorgabe);
            assert!(l.is_finite() && r.is_finite(), "sr {sr}: sample {i} not finite");
            spitze = spitze.max(l.abs()).max(r.abs());
        }
        println!("MESS eq modulation: sr {sr}, peak {spitze:.2} over 10 s of random jumps");
        assert!(spitze < 2000.0, "sr {sr}: peak {spitze}");
    }
}

#[test]
fn nan_im_eingang_ist_stille_und_der_block_erholt_sich() {
    let (mut e, p) = block(1, 0, 1000.0, 12.0, 2.0, SR);
    for i in 0..1000 { e.prozess((i as f32 * 0.1).sin(), 0.0, &p, &p); }
    assert_eq!(e.prozess(f32::NAN, 0.0, &p, &p), (0.0, 0.0));
    assert_eq!(e.prozess(0.0, f32::INFINITY, &p, &p), (0.0, 0.0));
    let mut spitze = 0.0f32;
    for i in 0..2000 {
        let (l, _) = e.prozess((i as f32 * 0.1).sin(), 0.0, &p, &p);
        assert!(l.is_finite());
        spitze = spitze.max(l.abs());
    }
    assert!(spitze > 0.5, "the block must pass signal again after a NaN, peak {spitze}");
}

#[test]
fn gain_sprung_klickt_nicht() {
    // A sine through one band; the gain jumps in one sample, at the sine's peak. The reference for "no smoothing" is the hard
    // switch: output of a block that always ran at the old gain up to the jump, then of one that always ran at the new gain
    // (what a coefficient swap without state mismatch gives). The smoothed block must step less than the louder steady sine
    // itself (no click) and clearly less than the hard switch (the test has teeth).
    for (t, f_sig, f0, name) in [(1u8, 1000.0f64, 1000.0f32, "bell"), (2, 60.0, 120.0, "low shelf on 60 Hz"), (3, 1000.0, 500.0, "high shelf on 1 kHz")] {
        for (g_von, g_nach) in [(0.0f32, 18.0f32), (-18.0, 12.0)] {
            let w = 2.0 * PI * f_sig / SR;
            let periode = (SR / f_sig) as usize;
            let i0 = 24_000 + periode / 4; // a sine peak (24000 is a multiple of every period used here)
            let sig = |i: usize| (w * i as f64).sin() as f32 * 0.25;
            let (mut e, mut p) = block(t, 0, f0, g_von, 1.0, SR);
            let (mut ea, pa) = block(t, 0, f0, g_von, 1.0, SR);
            let (mut eb, pb) = block(t, 0, f0, g_nach, 1.0, SR);
            let mut y = Vec::new();
            let (mut ya, mut yb) = (Vec::new(), Vec::new());
            for i in 0..i0 + 24_000 {
                if i == i0 { p[0][1] = g_nach; }
                y.push(e.prozess(sig(i), sig(i), &p, &p).0);
                ya.push(ea.prozess(sig(i), sig(i), &pa, &pa).0);
                yb.push(eb.prozess(sig(i), sig(i), &pb, &pb).0);
            }
            let steil = |v: &[f32]| v.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
            let grenze = steil(&ya[i0 - 4800..i0]).max(steil(&yb[yb.len() - 4800..]));
            let hart = (yb[i0] - ya[i0 - 1]).abs();
            let sprung = steil(&y[i0 - 1..i0 + 2000]);
            println!("MESS eq sprung {name} {g_von}->{g_nach} dB: smoothed largest step {sprung:.4}, steady sine bound {grenze:.4}, hard switch step {hart:.4}");
            assert!(sprung <= 1.1 * grenze, "{name} {g_von}->{g_nach}: step {sprung} exceeds the steady sine's own {grenze}: a click");
            assert!(hart > 1.5 * grenze, "{name}: the hard switch reference ({hart}) must be a click, or the test is blind");
        }
    }
}

fn effekt(knoten: &str, kanten: &str) -> Result<baukasten_dsp::Programm, String> {
    let g = format!(r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"e","art":"eingang"}}{knoten},{{"id":"o","art":"ausgang"}}],"kanten":[{kanten}]}}"#);
    uebersetze(&g, SR as f32).map_err(|e| format!("{e:?} {e}"))
}

const KANTEN: &str = r#"{"von":"e.l","nach":"q.l"},{"von":"e.r","nach":"q.r"},{"von":"q.l","nach":"o.l"},{"von":"q.r","nach":"o.r"}"#;

#[test]
fn art_im_graphen() {
    assert_eq!(ARTEN.iter().position(|a| a.art == "eq"), Some(63), "eq is type 63 and must not move");
    let p = effekt(r#",{"id":"q","art":"eq","t1":1,"f1":1000,"g1":12,"q1":2,"t3":3,"f3":6000,"g3":-6}"#, KANTEN).unwrap();
    assert_eq!(p.latenz(), 0, "the eq block has no latency");
    // all bands off: a wire
    let mut p = effekt(r#",{"id":"q","art":"eq"}"#, KANTEN).unwrap();
    for i in 0..200 {
        let x = (i as f32 * 0.05).sin();
        p.setze_eingang(x, -x);
        assert_eq!(p.sample_stereo(), (x, -x));
    }
    for (kn, wort) in [
        (r#"{"id":"q","art":"eq","t1":7}"#, "t1"),
        (r#"{"id":"q","art":"eq","t2":1.5}"#, "t1..t4"),
        (r#"{"id":"q","art":"eq","s3":4}"#, "s1..s4"),
        (r#"{"id":"q","art":"eq","f2":5}"#, "f1..f4"),
        (r#"{"id":"q","art":"eq","g4":30}"#, "g1..g4"),
        (r#"{"id":"q","art":"eq","q1":0}"#, "q1..q4"),
    ] {
        let e = match effekt(&format!(",{kn}"), KANTEN) { Err(e) => e, Ok(_) => panic!("{kn} must be refused") };
        assert!(e.contains("t1") || e.contains(wort), "message must name the field {wort}: {e}");
    }
}

#[test]
fn frequenz_und_gain_sind_modulierbar() {
    // an LFO on the bell gain of a 1 kHz tone: the output level must swing
    let kn = r#",{"id":"q","art":"eq","t1":1,"f1":1000,"q1":1.5},{"id":"l","art":"lfo","rate":4},{"id":"m","art":"mul","b":12}"#;
    let kanten = r#"{"von":"e.l","nach":"q.l"},{"von":"e.r","nach":"q.r"},{"von":"l.aus","nach":"m.a"},{"von":"m.aus","nach":"q.g1"},{"von":"q.l","nach":"o.l"},{"von":"q.r","nach":"o.r"}"#;
    let mut p = effekt(kn, kanten).unwrap();
    let (mut lo, mut hi) = (f32::MAX, 0.0f32);
    let mut spitze = 0.0f32;
    for i in 0..(2 * 48_000) {
        let x = (2.0 * PI * 1000.0 * i as f64 / SR).sin() as f32 * 0.25;
        p.setze_eingang(x, x);
        let y = p.sample_stereo().0.abs();
        assert!(y.is_finite());
        spitze = spitze.max(y);
        if i % 480 == 479 {
            // peak of every 10 ms window (ten sine periods)
            if i > 20_000 { lo = lo.min(spitze); hi = hi.max(spitze); }
            spitze = 0.0;
        }
    }
    let swing = 20.0 * (hi / lo).log10();
    println!("MESS eq modulation gain: window peaks {lo:.3} .. {hi:.3}, swing {swing:.1} dB for an LFO of +-12 dB");
    assert!(swing > 12.0, "the LFO on g1 must swing the level, swing {swing:.1} dB");
}
