//! Cypher reverse delay device (demos/fx-rueckwaerts.json), built by `build_rueckwaerts.py` around the `rueckwaerts` block.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, Mix 0 passes
//! the input bit-exactly, the wet signal is the input played backward (an impulse comes back as a reversed swell), no allocation in the
//! real-time path (knob sweep and a reset mid-run), reset renders like fresh, and the stored render fingerprints at three settings (start,
//! all knobs 0.2, all knobs 0.8) guard against drift of the node's sound.
use baukasten_dsp::{uebersetze, Programm, REGLER};

mod common;
mod render_hilfe;

mod alloc_counter;
use alloc_counter::echtzeitpfad_ohne_allokation;
mod signals;
use signals::{rauschen_seed as rauschen, rms, run_two_channel as lauf};

const SR: f32 = 48_000.0;
const RUECK: &str = include_str!("../demos/fx-rueckwaerts.json");
const NAMEN: [&str; 3] = ["Time", "Feedback", "Mix"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(RUECK, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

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
    echtzeitpfad_ohne_allokation(&rauschen(96_000, 0.5, 51), || lade(&[]), 3, |v| -v * 0.5);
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
