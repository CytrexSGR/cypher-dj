//! Cypher Federtank device (demos/fx-federtank.json), built by `build_federtank.py` around the `feder` block.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts,
//! Decay lengthens the tail, a reset renders like a fresh load, no allocation in the real-time path, and the render fingerprints at
//! three settings (start, 0.2, 0.8).
use baukasten_dsp::{uebersetze, Programm, REGLER};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

mod common;
mod render_hilfe;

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
const GRAPH: &str = include_str!("../demos/fx-federtank.json");
const NAMEN: [&str; 5] = ["Mix", "Decay", "Tension", "Springs", "Damp"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "a creative delay is not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let n: Vec<&str> = p.regler_namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-federtank defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1, the others at the 0.5 fill
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-federtank knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

/// Hearing report E2 (2026-12-04): the default wet level was -18.4 dB against the dry, the other reverbs sit at -11.1 (space), -8.6
/// (fdn) and -3.7 dB (federhall). The tank keeps only about -8 dB of its input power, so the graph sets the block's `nass` make-up
/// gain (2.6, +8.3 dB). Measured as in the report: a pink noise burst of 0.6 s, left and right correlated by 0.5, wet = render minus
/// render at Mix 0, RMS in the burst window. The wanted range is -11.5 .. -8.5 dB at the default Mix.
#[test]
fn nass_gegen_trocken_liegt_im_bereich_der_anderen_hallgeraete() {
    // Kellet's pink filter on three white noises: left = a + b, right = a + c
    let mut s: u32 = 0x2468_ace1;
    let mut weiss = move || { s ^= s << 13; s ^= s >> 17; s ^= s << 5; s as f32 / u32::MAX as f32 * 2.0 - 1.0 };
    let mut rosa = || { let mut b = [0.0f32; 6]; move |w: f32| { b[0] = 0.99886 * b[0] + w * 0.0555179; b[1] = 0.99332 * b[1] + w * 0.0750759;
        b[2] = 0.969 * b[2] + w * 0.153852; b[3] = 0.8665 * b[3] + w * 0.3104856; b[4] = 0.55 * b[4] + w * 0.5329522; b[5] = -0.7616 * b[5] - w * 0.016898;
        b.iter().sum::<f32>() + w * 0.5362 } };
    let (mut pa, mut pb, mut pc) = (rosa(), rosa(), rosa());
    let n = 28_800;
    let eing: Vec<(f32, f32)> = (0..n + 96_000).map(|i| {
        let (a, b, c) = (pa(weiss()), pb(weiss()), pc(weiss()));
        if i < n { (0.07 * (a + b), 0.07 * (a + c)) } else { (0.0, 0.0) }
    }).collect();
    let fahre = |p: &mut Programm| -> Vec<(f32, f32)> {
        let y: Vec<(f32, f32)> = eing.iter().map(|&(l, r)| { p.setze_eingang(l, r); p.sample_stereo() }).collect();
        assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
        y
    };
    let mess = |k: &[(usize, f32)]| {
        let mit = fahre(&mut lade(k));
        let mut k0 = k.to_vec();
        k0.retain(|(n, _)| *n != 1);
        k0.push((1, 0.0));
        let ohne = fahre(&mut lade(&k0));
        let nass: Vec<(f32, f32)> = mit.iter().zip(&ohne).map(|(a, b)| (a.0 - b.0, a.1 - b.1)).collect();
        20.0 * (rms(&nass[..n]) / rms(&ohne[..n])).log10()
    };
    let standard = mess(&[]);
    // the two factory presets (knob positions as in presets/factory/modular/fx-federtank-{kurz,surf}.preset.json)
    let kurz = mess(&[(1, 0.417), (2, 0.301), (3, 0.5), (4, 0.0), (5, 0.431)]);
    let surf = mess(&[(1, 0.571), (2, 0.626), (3, 0.5), (4, 1.0), (5, 0.604)]);
    println!("MESS fx-federtank wet against dry: default {standard:.1} dB, kurz {kurz:.1} dB, surf {surf:.1} dB");
    assert!((-11.5..=-8.5).contains(&standard), "default wet {standard} dB against dry");
    // character kept: kurz stays a touch drier than the default, surf wetter
    assert!(kurz < standard + 1.0 && surf > standard, "kurz {kurz}, surf {surf}, default {standard}");
}

#[test]
fn decay_verlaengert_den_schwanz() {
    let mut x = rauschen(4_800, 0.4);
    x.extend(std::iter::repeat(0.0).take(144_000));
    // Mix 1; Decay knob 0.2 is about 0.6 s, 0.8 about 5 s
    let schwanz = |d: f32| { let mut p = lade(&[(1, 1.0), (2, d)]); rms(&lauf(&mut p, &x)[48_000..96_000]) };
    let (kurz, lang) = (schwanz(0.2), schwanz(0.8));
    println!("MESS fx-federtank tail rms (1 s to 2 s): decay knob 0.2 {kurz:.5}, 0.8 {lang:.5}");
    assert!(lang > kurz * 3.0 + 1e-4, "decay does not lengthen the tail: {lang} vs {kurz}");
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(1usize, 0.7f32), (2, 0.4), (3, 0.8), (4, 1.0)];
    let mut frisch = lade(&einstellung);
    let soll = lauf(&mut frisch, &x);
    let mut benutzt = lade(&einstellung);
    lauf(&mut benutzt, &x);
    benutzt.zuruecksetzen();
    let ist = lauf(&mut benutzt, &x);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "a reset differs from a fresh load");
}

#[test]
fn ohne_allokation() {
    let x = rauschen(96_000, 0.5);
    let vor = anforderungen();
    let mut p = lade(&[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % NAMEN.len(), (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, *v);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    for (name, k) in [("defaults, 2 springs", vec![]), ("3 springs", vec![(4usize, 1.0f32)])] {
        let mut p = lade(&k);
        let a = std::time::Instant::now();
        let mut s = 0.0f32;
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
        println!("MESS cost fx-federtank {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished node (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_pruefen("fx-federtank", GRAPH, &[(None, 0x04f5ae55f5057c79), (Some(0.2), 0x13983e57753c3380), (Some(0.8), 0xe390af67ca86ad5a)]);
}
