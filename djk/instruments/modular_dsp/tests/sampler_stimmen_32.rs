//! Sampler with 32 voices: a graph that asks for 17..=32 voices is translated into a 32-lane program (`Breite::Breit`) and holds
//! 24 sustained notes without stealing one; the 16-lane program of the same graph loses 8 (today's state, written down); a 33rd note at
//! 32 voices steals the oldest held one as before; the voice limits are 16 for `uebersetze_mit_wurzel` and 32 for the wide entry.
#[path = "sampler_helpers/mod.rs"]
mod sampler_hilfe;
use baukasten_dsp::{je_breite, uebersetze_breit_mit_wurzel, uebersetze_mit_wurzel, Breite, Fehler, MAX_STIMMEN_BREIT};
use sampler_hilfe::*;
use std::collections::BTreeSet;

const SR: f32 = 48_000.0;

/// One zone over all keys, root 60, looped over frames 1000..3000 of a 4800 frame sine: it sustains for as long as the key is held.
fn zeile() -> String { "0,4800,60,0,127,1,127,1,0,1000,3000,0".to_string() }

fn graph(stimmen: usize) -> String {
    format!(
        concat!(
            r#"{{"format":"baukasten/2","name":"z","stimmen":{stimmen},"knoten":[{{"id":"n","art":"note"}},"#,
            r#"{{"id":"s","art":"sampler","datei":"p.f32","zonen":[{}]}},{{"id":"o","art":"ausgang"}}],"#,
            r#""kanten":[{{"von":"n.hz","nach":"s.hz"}},{{"von":"n.trig","nach":"s.trig"}},{{"von":"n.gate","nach":"s.gate"}},"#,
            r#"{{"von":"n.vel","nach":"s.vel"}},{{"von":"s.l","nach":"o.l"}},{{"von":"s.r","nach":"o.r"}}]}}"#
        ),
        zeile(),
        stimmen = stimmen
    )
}

fn baue(stimmen: usize) -> Breite {
    let w = wurzel();
    schreibe(&w, "p.f32", &sinus(480.0, 4800, 0.5));
    match uebersetze_breit_mit_wurzel(&graph(stimmen), SR, Some(&w)) {
        Ok(b) => b,
        Err(e) => panic!("{e:?}"),
    }
}

fn voices(b: &Breite) -> usize { je_breite!(b, p => p.stimmen) }

/// Plays the keys at the same sample, no note off, for `frames` frames; returns the left channel.
fn spiele(b: &mut Breite, tasten: std::ops::Range<u8>, frames: usize) -> Vec<f32> {
    for k in tasten {
        je_breite!(mut *b, p => p.note_an(k, 0.8));
    }
    (0..frames).map(|_| je_breite!(mut *b, p => p.sample_stereo()).0).collect()
}

fn spitze(x: &[f32]) -> f32 { x.iter().fold(0.0f32, |m, v| m.max(v.abs())) }

/// Largest difference between the render of all 24 keys together and the sum of the three groups of 8 played alone, relative to the
/// peak of that sum, for a graph of `stimmen` voices.
fn abstand(stimmen: usize) -> f32 {
    let n = 24_000;
    let zusammen = spiele(&mut baue(stimmen), 40..64, n);
    let teile: Vec<Vec<f32>> = [40u8..48, 48..56, 56..64].into_iter().map(|g| spiele(&mut baue(stimmen), g, n)).collect();
    let summe: Vec<f32> = (0..n).map(|i| teile.iter().map(|t| t[i]).sum()).collect();
    let spitze_summe = spitze(&summe);
    assert!(spitze_summe > 0.5, "the reference sounds: {spitze_summe}");
    zusammen.iter().zip(&summe).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max) / spitze_summe
}

#[test]
fn a_32_voice_graph_is_wide_and_a_16_voice_graph_is_narrow() {
    assert!(matches!(baue(32), Breite::Breit(_)));
    assert!(matches!(baue(17), Breite::Breit(_)));
    assert!(matches!(baue(16), Breite::Schmal(_)));
    assert!(matches!(baue(1), Breite::Schmal(_)));
    assert_eq!((voices(&baue(32)), voices(&baue(16))), (32, 16));
    assert_eq!(MAX_STIMMEN_BREIT, 32);
}

#[test]
fn twenty_four_held_notes_all_sound_at_32_voices() {
    let mut b = baue(32);
    spiele(&mut b, 40..64, 24_000);
    let klingen: BTreeSet<u8> = (0..32).map(|v| je_breite!(b, p => p.stimme(v))).filter(|(_, gate)| *gate).map(|(n, _)| n).collect();
    assert_eq!(klingen, (40..64).collect::<BTreeSet<u8>>(), "24 distinct notes with the gate high");
    let d = abstand(32);
    assert!(d < 1e-5, "24 together vs 3 x 8 alone at 32 voices: {d}");
}

#[test]
fn the_16_wide_program_loses_eight_notes_today() {
    let mut b = baue(16);
    spiele(&mut b, 40..64, 24_000);
    let klingen: BTreeSet<u8> = (0..16).map(|v| je_breite!(b, p => p.stimme(v))).filter(|(_, gate)| *gate).map(|(n, _)| n).collect();
    assert_eq!(klingen, (48..64).collect::<BTreeSet<u8>>(), "the oldest 8 are stolen");
    let d = abstand(16);
    println!("16 voices: 24 together differ from the sum of 3 x 8 by {d} of the peak");
    assert!(d > 0.1, "{d}");
}

#[test]
fn the_33rd_note_steals_the_oldest_held_one() {
    let mut b = baue(32);
    spiele(&mut b, 40..72, 4800);
    let vorher: BTreeSet<u8> = (0..32).map(|v| je_breite!(b, p => p.stimme(v)).0).collect();
    assert_eq!(vorher, (40..72).collect::<BTreeSet<u8>>());
    je_breite!(mut b, p => p.note_an(100, 0.8));
    let nachher: BTreeSet<u8> = (0..32).map(|v| je_breite!(b, p => p.stimme(v))).filter(|(_, g)| *g).map(|(n, _)| n).collect();
    assert!(nachher.contains(&100) && !nachher.contains(&40) && nachher.contains(&41), "{nachher:?}");
    assert_eq!(nachher.len(), 32);
}

#[test]
fn the_voice_limits_are_16_and_32() {
    let w = wurzel();
    schreibe(&w, "p.f32", &sinus(480.0, 4800, 0.5));
    assert!(matches!(uebersetze_breit_mit_wurzel(&graph(33), SR, Some(&w)).err(), Some(Fehler::Stimmen(33))));
    assert!(matches!(uebersetze_breit_mit_wurzel(&graph(0), SR, Some(&w)).err(), Some(Fehler::Stimmen(0))));
    assert!(matches!(uebersetze_mit_wurzel(&graph(17), SR, Some(&w)).err(), Some(Fehler::Stimmen(17))));
    assert!(uebersetze_mit_wurzel(&graph(16), SR, Some(&w)).is_ok());
    // a graph that does not parse reports the same error through the wide entry as through the narrow one
    let kaputt = "{";
    assert_eq!(
        format!("{:?}", uebersetze_breit_mit_wurzel(kaputt, SR, None).err()),
        format!("{:?}", uebersetze_mit_wurzel(kaputt, SR, None).err())
    );
}
