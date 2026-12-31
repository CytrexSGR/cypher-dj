//! `drums-loft` (`build_drums_loft.py`): the recorded drum kit. Its sample pack is built on the user's machine and not stored, so these
//! tests play the graph against the generated stand-in: what they check is the graph (zones, notes, knobs), not the sound of the kit.
mod render_hilfe;
use render_hilfe::*;
use baukasten_dsp::Programm;
use baukasten_dsp::proben::LOFT_DATEI;

const KIT: &str = include_str!("../demos/drums-loft.json");
const NOTEN: [u8; 16] = [36, 37, 38, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 53];
const K_SNARE_DRAG: usize = 14;

fn kit(knobs: &[(usize, f32)]) -> Programm {
    let mut p = lade(KIT).unwrap_or_else(|f| panic!("drums-loft: {f}"));
    p.setze_takt(0.0, 2.0 / SR as f64);
    for (nr, v) in knobs { p.setze_regler(*nr, *v); }
    p
}

/// every note of the kit once, 100 ms apart, then a tail
fn spiele(p: &mut Programm, vel: f32) -> (Vec<f32>, Vec<f32>) {
    let (mut l, mut r) = (vec![], vec![]);
    for n in NOTEN {
        p.note_an(n, vel);
        for _ in 0..4_800 { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
        p.note_aus(n);
    }
    for _ in 0..(2.0 * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
    (l, r)
}

#[test]
fn the_pack_of_the_manifest_is_the_pack_the_graph_reads() {
    let manifest: serde_json::Value = serde_json::from_str(include_str!("../drums-loft/packs.json")).unwrap();
    assert_eq!(manifest["drums-loft"]["frames"].as_u64(), Some(LOFT_DATEI.1 as u64));
    let graph: serde_json::Value = serde_json::from_str(KIT).unwrap();
    let dateien: Vec<&str> = graph["knoten"].as_array().unwrap().iter().filter_map(|k| k["datei"].as_str()).collect();
    assert!(!dateien.is_empty() && dateien.iter().all(|d| *d == LOFT_DATEI.0), "{dateien:?}");
}

#[test]
fn every_note_of_the_kit_sounds() {
    for n in NOTEN {
        let mut p = kit(&[]);
        p.note_an(n, 0.9);
        let x: Vec<f32> = (0..12_000).map(|_| p.sample_stereo().0).collect();
        assert!(x.iter().all(|v| v.is_finite()), "note {n}: not finite");
        assert!(x.iter().any(|v| v.abs() > 1e-3), "note {n} is silent");
        assert_eq!(p.rettungen, 0, "note {n}");
    }
}

#[test]
fn every_knob_changes_the_sound() {
    for nr in 1..=K_SNARE_DRAG {
        let (a, b) = (spiele(&mut kit(&[(nr, 0.0)]), 0.9), spiele(&mut kit(&[(nr, 1.0)]), 0.9));
        assert!(a != b, "knob {nr} is dead");
    }
}

#[test]
fn it_goes_silent_after_the_last_hit() {
    let mut p = kit(&[]);
    spiele(&mut p, 1.0);
    for _ in 0..(20.0 * SR) as usize { p.sample_stereo(); }
    let rest: Vec<f32> = (0..4_800).map(|_| p.sample_stereo().0).collect();
    assert!(rest.iter().all(|v| v.abs() < 1e-4), "still sounding twenty seconds after the last hit");
}
