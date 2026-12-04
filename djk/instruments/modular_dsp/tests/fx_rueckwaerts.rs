//! Cypher reverse delay device (demos/fx-rueckwaerts.json), built by `build_rueckwaerts.py` around the `rueckwaerts` block.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, Mix 0 passes
//! the input bit-exactly, the wet signal is the input played backward (an impulse comes back as a reversed swell), no allocation in the
//! real-time path (knob sweep and a reset mid-run), reset renders like fresh, and the stored render fingerprints at three settings (start,
//! all knobs 0.2, all knobs 0.8) guard against drift of the node's sound.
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
const RUECK: &str = include_str!("../demos/fx-rueckwaerts.json");
const NAMEN: [&str; 3] = ["Time", "Feedback", "Mix"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(RUECK, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn rauschen(n: usize, amp: f32, seed: u32) -> Vec<f32> {
    let mut s: u32 = seed;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

fn lauf(p: &mut Programm, l: &[f32], r: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = l.iter().zip(r).map(|(&a, &b)| { p.setze_eingang(a, b); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0);
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let n: Vec<&str> = p.regler_namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let (l, r) = (rauschen(100_000, 0.5, 11), rauschen(100_000, 0.5, 12));
    let y = lauf(&mut lade(&[]), &l, &r);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-rueckwaerts defaults: rms {db:.1} dB");
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    // every knob acts: knob 0 against 1, the others at the 0.5 fill (Time 500 ms, Feedback 0.3, Mix 0.5)
    for nr in 1..=NAMEN.len() {
        let (a, b) = (lauf(&mut lade(&[(nr, 0.0)]), &l, &r), lauf(&mut lade(&[(nr, 1.0)]), &l, &r));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-rueckwaerts knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} is dead");
    }
}

#[test]
fn mix_null_reicht_bitgleich_durch() {
    let (l, r) = (rauschen(60_000, 0.7, 21), rauschen(60_000, 0.7, 22));
    let y = lauf(&mut lade(&[(3, 0.0)]), &l, &r);
    assert!(y.iter().zip(l.iter().zip(&r)).all(|((a, b), (x, z))| a.to_bits() == x.to_bits() && b.to_bits() == z.to_bits()),
            "Mix 0 must pass the input bit-exactly");
}

#[test]
fn impuls_kommt_als_rueckwaertiger_schwell() {
    // Time knob 0 = 20 ms segments (960 samples), Mix 1, Feedback 0: a click at sample 100 returns mirrored inside its segment, rising nowhere
    // before the click and only after the segment that holds it is complete
    let (mut l, mut r) = (vec![0.0f32; 4_000], vec![0.0f32; 4_000]);
    l[100] = 1.0;
    r[100] = 1.0;
    let y = lauf(&mut lade(&[(1, 0.0), (2, 0.0), (3, 1.0)]), &l, &r);
    assert!(y[..100].iter().all(|(a, b)| *a == 0.0 && *b == 0.0), "nothing before the click");
    let spitze = y.iter().enumerate().skip(101).fold((0usize, 0.0f32), |m, (i, v)| if v.0.abs() > m.1 { (i, v.0.abs()) } else { m });
    println!("MESS impulse at 100 returns with its largest value {:.3} at sample {}", spitze.1, spitze.0);
    assert!(spitze.1 > 0.5 && spitze.0 > 101, "the click must come back later");
    assert!(y.iter().all(|(a, b)| a == b), "left and right carry the same mono click");
}

fn ohne_allokation() {
    let x = rauschen(96_000, 0.5, 51);
    let vor = anforderungen();
    let mut p = lade(&[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % 3, (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, -*v * 0.5);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

#[test]
fn rueckwaerts_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let (l, r) = (rauschen(60_000, 0.5, 61), rauschen(60_000, 0.5, 62));
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(1, 0.3), (2, 0.8), (3, 0.9)]);
    let erst = bits(lauf(&mut p, &l, &r));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &l, &r)), "a reset must render like a fresh graph");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished node (`PIN fx-rueckwaerts ...` lines); guards later drift, not the first version
    render_hilfe::pin_pruefen("fx-rueckwaerts", RUECK, &[(None, 0xa19ac5cdbc1d4ae9), (Some(0.2), 0x4ef930d75afe9c99), (Some(0.8), 0xdc54ea38dfa21f5d)]);
}
