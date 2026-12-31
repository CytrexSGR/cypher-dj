//! `synth-brass-player` and `synth-brass-section` (`build_brass_player.py`): horns that behave like players. They load and sound over
//! their range, a held note swells, only hard notes are pulled up from far below, the player seeds differ, the knobs after Octave
//! act (some only with another knob open) and both go silent after the last note.
mod render_hilfe;
use render_hilfe::*;
use baukasten_dsp::Programm;

const PLAYER: &str = include_str!("../demos/synth-brass-player.json");
const SECTION: &str = include_str!("../demos/synth-brass-section.json");
// knob numbers: the position in K_ROWS of build_brass_player.py
const K_CRY: usize = 2;
const K_VIB: usize = 3;
const K_WIDTH: usize = 12;
const K_PLAYER: usize = 15;
const K_VIB_WAIT: usize = 24;

fn horn(graph: &str, knobs: &[(usize, f32)]) -> Programm {
    let mut p = lade(graph).unwrap_or_else(|f| panic!("brass: {f}"));
    p.setze_takt(0.0, 2.0 / SR as f64);
    for (nr, v) in knobs { p.setze_regler(*nr, *v); }
    p
}

/// the notes held together for `halten` seconds, then `ausklang` seconds after the release
fn spiele(p: &mut Programm, noten: &[u8], vel: f32, halten: f32, ausklang: f32) -> (Vec<f32>, Vec<f32>) {
    let (mut l, mut r) = (vec![], vec![]);
    for n in noten { p.note_an(*n, vel); }
    for _ in 0..(halten * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
    for n in noten { p.note_aus(*n); }
    for _ in 0..(ausklang * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
    (l, r)
}

fn rms(x: &[f32]) -> f64 { (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len().max(1) as f64).sqrt() }
fn spitze(x: &[f32]) -> f32 { x.iter().fold(0.0f32, |m, v| m.max(v.abs())) }
fn db(v: f64) -> f64 { 20.0 * v.max(1e-12).log10() }
fn abschnitt(x: &[f32], von: f32, bis: f32) -> &[f32] { &x[(von * SR) as usize..(bis * SR) as usize] }

#[test]
fn both_sound_over_the_range_of_the_horns() {
    for graph in [PLAYER, SECTION] {
        for n in [28u8, 40, 52, 64, 76] {
            let mut p = horn(graph, &[]);
            let (l, r) = spiele(&mut p, &[n], 0.85, 1.5, 0.2);
            assert!(l.iter().chain(&r).all(|v| v.is_finite()), "note {n}: not finite");
            assert!(spitze(&l).max(spitze(&r)) <= 1.0, "note {n}: peak above 1");
            assert!(db(rms(abschnitt(&l, 0.8, 1.4))) > -50.0, "note {n}: {:.1} dB", db(rms(abschnitt(&l, 0.8, 1.4))));
            assert_eq!(p.rettungen, 0, "note {n}");
        }
    }
}

#[test]
fn a_held_note_swells() {
    let l = spiele(&mut horn(PLAYER, &[]), &[60], 0.8, 2.5, 0.0).0;
    let (anfang, spaet) = (db(rms(abschnitt(&l, 0.05, 0.25))), db(rms(abschnitt(&l, 2.0, 2.4))));
    println!("held C4: {anfang:.1} dB after the attack, {spaet:.1} dB two seconds in");
    assert!(spaet > anfang + 3.0, "no swell: {anfang:.1} -> {spaet:.1} dB");
}

#[test]
fn cry_pulls_up_only_the_hard_notes() {
    // what Cry changes in the first 300 ms, against the note itself
    let anteil = |vel: f32| {
        let spur = |cry: f32| spiele(&mut horn(PLAYER, &[(K_CRY, cry)]), &[64], vel, 0.3, 0.0).0;
        let (a, b) = (spur(0.0), spur(1.0));
        let d: Vec<f32> = a.iter().zip(&b).map(|(x, y)| x - y).collect();
        db(rms(&d)) - db(rms(&a))
    };
    let (hart, weich) = (anteil(1.0), anteil(0.5));
    println!("Cry 400 ct changes a hard note by {hart:.1} dB, a soft one by {weich:.1} dB");
    assert!(hart > -6.0, "a hard note is not bent: {hart:.1} dB");
    assert!(hart > weich + 12.0, "soft notes are bent as well: {weich:.1} dB");
}

#[test]
fn every_player_seed_plays_differently() {
    let spur = |seed: f32| spiele(&mut horn(PLAYER, &[(K_PLAYER, seed), (K_WIDTH, 1.0)]), &[60], 0.8, 1.5, 0.0).0;
    let alle: Vec<Vec<f32>> = (0..8).map(|i| spur(i as f32 / 7.0)).collect();
    for a in 0..8 { for b in a + 1..8 { assert!(alle[a] != alle[b], "players {a} and {b} are the same"); } }
}

#[test]
fn every_later_knob_changes_the_sound() {
    // (knob, knobs that have to be open for it)
    let tore = |nr: usize| -> Vec<(usize, f32)> { if nr == K_VIB_WAIT { vec![(K_VIB, 1.0)] } else { vec![] } };
    for graph in [PLAYER, SECTION] {
        for nr in K_PLAYER..=27 {
            let spur = |v: f32| {
                let mut knobs = tore(nr);
                knobs.push((nr, v));
                let mut p = horn(graph, &knobs);
                // two chords of four (the player keeps the last note): Slide and Human act from note to note, and in the section a
                // voice glides only from the note it played before
                spiele(&mut p, &[55, 59, 62, 67], 1.0, 0.8, 0.8);
                spiele(&mut p, &[50, 54, 57, 62], 1.0, 1.5, 0.8)
            };
            assert!(spur(0.0) != spur(1.0), "knob {nr} is dead ({})", if graph == PLAYER { "player" } else { "section" });
        }
    }
}

#[test]
fn they_go_silent_after_the_last_note() {
    for graph in [PLAYER, SECTION] {
        for knobs in [vec![], vec![(16, 1.0), (18, 1.0), (19, 1.0), (22, 1.0), (23, 1.0)]] {
            let mut p = horn(graph, &knobs);
            let (l, r) = spiele(&mut p, &[48, 55, 60], 1.0, 2.0, 8.0);
            let ende = spitze(abschnitt(&l, 9.0, 10.0)).max(spitze(abschnitt(&r, 9.0, 10.0)));
            assert!(ende < 1e-4, "{knobs:?}: still {:.1} dB seven seconds after the release", db(ende as f64));
        }
    }
}
