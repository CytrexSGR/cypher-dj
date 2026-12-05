//! The lane width of the engine is a const generic (`Programm<N>`, `Schritt<N>`), 16 by default. With N = 16 every expression is the
//! one of the 16-wide engine; a program of at most 16 voices must sound the same bit for bit when it runs 32 lanes wide.
//!
//! (a) the default step is the 16-wide step (its absolute size is pinned by `takt_leicht_gleich.rs`, the 32-wide one is printed);
//! (b) every demo and recipe graph renders 1 s with the same notes bit-identically at 16 and at 32 lanes;
//! (c) the 2-voice steal graph of `stimmen.rs` steals the oldest note at 32 lanes as it does at 16.
mod render_hilfe;
use baukasten_dsp::programm::Schritt;
use baukasten_dsp::uebersetzen::uebersetze_breite;
use baukasten_dsp::Programm;
use render_hilfe::{graphen, wurzel, SR};
use std::mem::size_of;

#[test]
fn der_schritt_hat_seine_alte_groesse() {
    assert_eq!(size_of::<Schritt>(), size_of::<Schritt<16>>(), "the default lane width is 16");
    println!("size_of::<Schritt<16>>() = {}, size_of::<Schritt<32>>() = {}", size_of::<Schritt<16>>(), size_of::<Schritt<32>>());
}

/// 1 s at 48 kHz, interleaved stereo: notes 48 and 55 on, 48 off at 0.5 s; an effect graph gets a sine as its input.
fn spiele<const N: usize>(p: &mut Programm<N>) -> Vec<f32> {
    p.setze_takt(0.0, 2.0 / SR as f64);
    let ganz = SR as usize;
    let mut aus = Vec::with_capacity(2 * ganz);
    p.note_an(48, 0.8);
    p.note_an(55, 0.8);
    for i in 0..ganz {
        if i == ganz / 2 {
            p.note_aus(48);
        }
        if p.hat_eingang() {
            let x = (i as f32 * 0.05).sin() * 0.5;
            p.setze_eingang(x, x);
        }
        let (l, r) = p.sample_stereo();
        aus.push(l);
        aus.push(r);
    }
    aus
}

#[test]
fn jeder_graph_klingt_bei_16_und_32_bahnen_gleich() {
    let w = wurzel();
    let (mut geprueft, mut nicht_geladen) = (0usize, Vec::new());
    for (name, json) in graphen() {
        let schmal = uebersetze_breite::<16>(&json, SR, Some(&w));
        let breit = uebersetze_breite::<32>(&json, SR, Some(&w));
        let (mut schmal, mut breit) = match (schmal, breit) {
            (Ok(a), Ok(b)) => (a, b),
            (Err(a), Err(b)) => {
                nicht_geladen.push(format!("{name}: {a} / {b}"));
                continue;
            }
            (a, b) => panic!("{name}: loads at one width only: 16 {:?}, 32 {:?}", a.err(), b.err()),
        };
        assert!(schmal.stimmen <= 16, "{name}: {} voices", schmal.stimmen);
        assert_eq!(schmal.stimmen, breit.stimmen, "{name}");
        let (a, b) = (spiele(&mut schmal), spiele(&mut breit));
        assert_eq!(a.len(), b.len());
        if let Some(i) = (0..a.len()).find(|&i| a[i].to_bits() != b[i].to_bits()) {
            panic!("{name}: sample {i} differs, 16 lanes {:e} vs 32 lanes {:e}", a[i], b[i]);
        }
        assert_eq!(schmal.rettungen, breit.rettungen, "{name}");
        geprueft += 1;
    }
    assert!(nicht_geladen.is_empty(), "graphs that do not load: {nicht_geladen:?}");
    assert!(geprueft >= 100, "only {geprueft} graphs were compared");
    println!("{geprueft} graphs bit-identical at 16 and 32 lanes");
}

fn stehlgraph(stimmen: usize) -> String {
    format!(
        r#"{{"format":"baukasten/1","name":"t","stimmen":{stimmen},"knoten":[{{"id":"n","art":"note"}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"n.gate","nach":"o.x"}}]}}"#
    )
}

#[test]
fn zwei_stimmen_klauen_bei_32_bahnen_wie_bei_16() {
    let j = stehlgraph(2);
    let mut a = uebersetze_breite::<16>(&j, SR, None).unwrap();
    let mut b = uebersetze_breite::<32>(&j, SR, None).unwrap();
    for p in [&mut a as &mut dyn Steal, &mut b] {
        p.an(40);
        p.an(41);
        p.an(42); // both voices hold: the oldest (40, voice 0) is stolen
    }
    for v in 0..2 {
        assert_eq!(a.stimme(v), b.stimme(v), "voice {v}");
    }
    assert_eq!(b.stimme(0), (42, true));
    assert_eq!(b.stimme(1), (41, true));
    assert_eq!(b.sample(), 2.0);
}

/// Both widths behind one call, so the steal sequence is written once.
trait Steal {
    fn an(&mut self, note: u8);
}
impl<const N: usize> Steal for Programm<N> {
    fn an(&mut self, note: u8) {
        self.note_an(note, 1.0);
    }
}

#[test]
fn ein_graph_mit_mehr_als_16_stimmen_laeuft_nur_breit() {
    let j = stehlgraph(24);
    assert!(uebersetze_breite::<16>(&j, SR, None).is_err(), "17..=32 voices need the wide program");
    let mut p = uebersetze_breite::<32>(&j, SR, None).unwrap();
    for n in 40..64u8 {
        p.note_an(n, 1.0);
    }
    assert_eq!(p.sample(), 24.0, "24 held notes, none stolen");
    assert!(uebersetze_breite::<32>(&stehlgraph(33), SR, None).is_err(), "33 voices are refused");
}
