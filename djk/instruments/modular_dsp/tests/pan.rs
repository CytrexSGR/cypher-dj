//! `pan` block (src/pan.rs): pan and width per voice. Block level tests on `pan_breite` (centre pass, hard sides, constant power, width 0 and 2)
//! and graph tests (two voices with different pan land on different sides, the node is a per-voice step with no state).
use baukasten_dsp::pan::pan_breite;
use baukasten_dsp::{uebersetze, ARTEN};

const SR: f32 = 48_000.0;

fn rauschen(n: usize, amp: f32, seed: u32) -> Vec<f32> {
    let mut s: u32 = seed;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

#[test]
fn mitte_reicht_bitgleich_durch() {
    let (a, b) = (rauschen(5000, 0.9, 1), rauschen(5000, 0.9, 2));
    for (l, r) in a.iter().zip(&b) {
        let (ol, or) = pan_breite(*l, *r, 0.0, 1.0);
        assert_eq!((ol.to_bits(), or.to_bits()), (l.to_bits(), r.to_bits()), "pan 0, breite 1 must pass L and R bit-exactly");
    }
}

#[test]
fn hart_links_und_rechts() {
    for v in rauschen(2000, 0.8, 3) {
        let (l, r) = pan_breite(v, v, -1.0, 1.0);
        assert_eq!(r, 0.0, "pan -1 gives R = 0");
        assert!((l - v * 2f32.sqrt()).abs() < 1e-6, "pan -1: L is sqrt2 x on a mono input ({l} vs {v})");
        let (l, r) = pan_breite(v, v, 1.0, 1.0);
        assert_eq!(l, 0.0, "pan 1 gives L = 0");
        assert!((r - v * 2f32.sqrt()).abs() < 1e-6);
    }
}

#[test]
fn mono_behaelt_konstante_leistung() {
    let x = 0.5f32;
    for i in 0..=20 {
        let pan = -1.0 + i as f32 * 0.1;
        let (l, r) = pan_breite(x, x, pan, 1.0);
        let db = 10.0 * ((l * l + r * r) / (2.0 * x * x)).log10();
        assert!(db.abs() < 0.01, "pan {pan}: power off by {db} dB");
    }
}

#[test]
fn breite_null_macht_mono_und_zwei_verdoppelt_die_seite() {
    for (l, r) in rauschen(2000, 0.7, 4).into_iter().zip(rauschen(2000, 0.7, 5)) {
        let (a, b) = pan_breite(l, r, 0.0, 0.0);
        let m = (l + r) / 2.0;
        assert!((a - m).abs() < 1e-6 && (b - m).abs() < 1e-6, "breite 0: L = R = mid");
        let (a, b) = pan_breite(l, r, 0.0, 2.0);
        let s = (l - r) / 2.0;
        assert!(((a - b) - 4.0 * s).abs() < 1e-5 && ((a + b) - 2.0 * m).abs() < 1e-5, "breite 2 doubles S, M stays");
    }
}

#[test]
fn werte_ausserhalb_werden_begrenzt() {
    let rand = pan_breite(0.5, 0.5, 5.0, 1.0);
    assert_eq!(rand, pan_breite(0.5, 0.5, 1.0, 1.0), "pan above 1 acts as 1");
    assert_eq!(pan_breite(0.5, -0.5, 0.0, 9.0), pan_breite(0.5, -0.5, 0.0, 2.0), "breite above 2 acts as 2");
}

fn stimmen_graph(zusatz: &str) -> String {
    // x = gate of each voice (a silent voice adds nothing), pan = vel * 2 - 1 per voice
    format!(r#"{{"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{{"id":"n","art":"note"}},{{"id":"m","art":"mul","b":2}},
        {{"id":"a","art":"add","b":-1}},{{"id":"p","art":"pan"{zusatz}}},
        {{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"n.gate","nach":"p.x"}},{{"von":"n.vel","nach":"m.a"}},
        {{"von":"m.aus","nach":"a.a"}},{{"von":"a.aus","nach":"p.pan"}},{{"von":"p.l","nach":"o.l"}},{{"von":"p.r","nach":"o.r"}}]}}"#)
}

fn mittel(g: &str, noten: &[(u8, f32)]) -> (f32, f32) {
    let mut p = uebersetze(g, SR).unwrap_or_else(|e| panic!("{e}"));
    for (n, v) in noten { p.note_an(*n, *v); }
    let (mut l, mut r) = (0.0f32, 0.0f32);
    for _ in 0..64 { let (a, b) = p.sample_stereo(); l = a; r = b; }
    (l, r)
}

#[test]
fn zwei_stimmen_landen_auf_verschiedenen_seiten() {
    let g = stimmen_graph("");
    let (rl, rr) = mittel(&g, &[(60, 1.0)]);       // pan +1: right only
    let (ll, lr) = mittel(&g, &[(64, 0.0001)]);    // pan -1 (almost): left only, vel 0 would read as no velocity
    assert!(rl == 0.0 && rr > 1.0, "voice with pan +1: L {rl}, R {rr}");
    assert!(ll > 1.0 && lr.abs() < 1e-3, "voice with pan -1: L {ll}, R {lr}");
    let (bl, br) = mittel(&g, &[(60, 1.0), (64, 0.0001)]);
    assert!((bl - ll).abs() < 1e-5 && (br - rr).abs() < 1e-3, "two voices add up per side: L {bl} R {br}");
}

#[test]
fn die_art_steht_am_ende_und_hat_die_ports() {
    let pos = |n: &str| ARTEN.iter().position(|a| a.art == n).unwrap_or_else(|| panic!("{n} is an art"));
    assert!(pos("pan") > pos("takt"));
    let d = &ARTEN[pos("pan")];
    assert_eq!(d.ein, &["x", "l", "r", "pan", "breite"]);
    assert_eq!(d.aus, &["l", "r"]);
    assert_eq!(d.frei, &[("pan", 0.0), ("breite", 1.0)]);
}

#[test]
fn bereiche_werden_geprueft() {
    assert!(uebersetze(&stimmen_graph(r#","pan":1.5"#), SR).is_err(), "pan above 1 is refused");
    assert!(uebersetze(&stimmen_graph(r#","breite":2.5"#), SR).is_err(), "breite above 2 is refused");
    assert!(uebersetze(&stimmen_graph(r#","breite":-0.1"#), SR).is_err(), "breite below 0 is refused");
}
