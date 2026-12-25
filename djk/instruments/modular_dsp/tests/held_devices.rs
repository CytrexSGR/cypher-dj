//! Knobs that the shared probe of `beispiele_konvention.rs` cannot hear, each swept where it acts: Exit (demos/fx-exit.json) and Punch
//! (demos/fx-punch.json) pass the input until a key is held, Talker (demos/fx-talker.json) reads its second mode at the 0.5 fill, Old Sampler's
//! Width needs two different sides, and Release of Glide Sub needs a key that is let go before the length has run out.
mod clock_fx;

use baukasten_dsp::Programm;
use clock_fx::*;

type Knobs = Vec<(usize, f32)>;

/// Two different sides, broadband, 150 BPM, under the clock; `press` = (beat, knob) goes from 0 to 1 and stays.
fn play(graph: &str, panel: &str, knobs: &[(usize, f32)], press: Option<(f64, usize)>, beats: f64) -> Vec<f32> {
    let mut p = load(graph, panel, knobs);
    let l = loud_master(150.0, beats);
    let r = sine(330.0, l.len(), 0.3);
    let mut clock = Clock::at(0.0, 150.0);
    let mut held = press;
    let mut y = Vec::with_capacity(2 * l.len());
    for (a, b) in l.chunks(BLOCK).zip(r.chunks(BLOCK)) {
        if let Some((at, knob)) = held {
            if clock.beat >= at { p.setze_regler(knob, 1.0); held = None; }
        }
        p.setze_takt(clock.beat, clock.per_sample());
        for (&a, &b) in a.iter().zip(b) {
            p.setze_eingang(a, b);
            let (u, v) = p.sample_stereo();
            y.extend([u, v]);
        }
        clock.beat += a.len() as f64 * clock.per_sample();
    }
    y
}

fn difference_db(a: &[f32], b: &[f32]) -> f64 {
    let power = |x: &mut dyn Iterator<Item = f64>| x.map(|v| v * v).sum::<f64>() + 1e-20;
    10.0 * (power(&mut a.iter().zip(b).map(|(a, b)| f64::from(a - b))) / power(&mut a.iter().map(|&v| f64::from(v)))).log10()
}

/// The largest difference between knob `nr` at 0 and at 1 over the given settings; it has to be far above the last bits.
fn sweep(name: &str, nr: usize, settings: &[Knobs], render: impl Fn(&[(usize, f32)]) -> Vec<f32>) {
    let best = settings.iter().map(|base| {
        let at = |v: f32| { let mut k = base.clone(); k.retain(|e| e.0 != nr); k.push((nr, v)); render(&k) };
        difference_db(&at(0.0), &at(1.0))
    }).fold(f64::NEG_INFINITY, f64::max);
    println!("MESS {name} knob {nr} 0 to 1: difference {best:.1} dB");
    assert!(best > -40.0, "{name}: knob {nr} does nothing ({best:.1} dB)");
}

#[test]
fn exit_every_knob_does_something_while_go_is_held() {
    let (g, p) = (include_str!("../demos/fx-exit.json"), include_str!("../paneele/fx-exit.json"));
    // the four ways one after the other: some knobs belong to one way only
    let ways: Vec<Knobs> = (0..4).map(|w| vec![(1, 0.0), (2, 0.0), (3, w as f32 / 3.0)]).collect();
    for nr in 2..=8 { sweep("fx-exit", nr, &ways, |k| play(g, p, k, Some((1.0, 1)), 16.0)); }
    let still = play(g, p, &[(1, 0.0)], None, 8.0);
    let go = play(g, p, &[(1, 0.0), (2, 0.0)], Some((1.0, 1)), 8.0);
    assert!(difference_db(&still, &go) > -40.0, "Go does nothing");
}

#[test]
fn punch_every_knob_does_something_while_a_key_is_held() {
    let (g, p) = (include_str!("../demos/fx-punch.json"), include_str!("../paneele/fx-punch.json"));
    for (nr, key) in [(1, 9), (2, 9), (3, 15), (4, 15), (5, 14), (6, 9)] {
        sweep("fx-punch", nr, &[vec![(key, 0.0)]], |k| play(g, p, k, Some((1.0, key)), 8.0));
    }
}

#[test]
fn talker_vowels_low_and_air_act_in_their_mode() {
    let (g, p) = (include_str!("../demos/fx-talker.json"), include_str!("../paneele/fx-talker.json"));
    let modes: Vec<Knobs> = [0.0, 1.0].iter().flat_map(|&m| [0.0, 1.0].map(|hand| vec![(3, hand), (4, 0.0), (5, 0.0), (8, 1.0), (10, m)])).collect();
    for nr in [1, 2, 13, 14] { sweep("fx-talker", nr, &modes, |k| play(g, p, k, None, 4.0)); }
}

#[test]
fn old_sampler_width_acts_on_two_different_sides() {
    let (g, p) = (include_str!("../demos/fx-old-sampler.json"), include_str!("../paneele/fx-old-sampler.json"));
    sweep("fx-old-sampler", 7, &[vec![(8, 1.0)]], |k| play(g, p, k, None, 4.0));
}

#[test]
fn glide_sub_release_acts_on_a_key_let_go_early() {
    let (g, p) = (include_str!("../demos/glide-sub.json"), include_str!("../paneele/glide-sub.json"));
    let render = |k: &[(usize, f32)]| {
        let mut p: Programm = load(g, p, k);
        p.note_an(36, 0.9);
        let mut y = Vec::new();
        for i in 0..48_000 {
            if i == 4_800 { p.note_aus(36); }
            let (l, r) = p.sample_stereo();
            y.extend([l, r]);
        }
        y
    };
    sweep("glide-sub", 11, &[vec![(3, 1.0), (9, 0.0)], vec![(3, 1.0), (9, 1.0)]], render);
}
