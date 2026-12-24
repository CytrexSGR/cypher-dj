//! What the breed program knows about drums (`src/drum_breed.rs`): the measures of one strike on signals with known properties, the
//! notes of each drum graph, and which child of kept drum presets is usable, broken or only a copy.
use baukasten_dsp::drum_breed::*;
use baukasten_dsp::lautheit::{presets, wurzel_crate, Preset};
use baukasten_dsp::uebersetzen::uebersetze_mit_wurzel;
use baukasten_dsp::Programm;

const TAU: f64 = std::f64::consts::TAU;

fn samples(seconds: f64) -> usize { (seconds * SR) as usize }

/// An amplitude that is 30 dB down after `t30` seconds.
fn fall(t: f64, t30: f64) -> f64 { 10f64.powf(-1.5 * t / t30) }

/// A kick as a drum machine makes it: a sine gliding from `from` to `to` Hz (time constant 15 ms), 30 dB down after `t30`.
fn kick(from: f64, to: f64, t30: f64) -> Vec<f64> {
    let mut phase = 0.0;
    (0..samples(1.0)).map(|i| {
        let t = i as f64 / SR;
        phase += TAU * (to + (from - to) * (-t / 0.015).exp()) / SR;
        phase.sin() * fall(t, t30)
    }).collect()
}

fn noise(t30: f64) -> Vec<f64> {
    let mut reg = 0x2545_f491u32;
    (0..samples(1.0)).map(|i| {
        reg ^= reg << 13;
        reg ^= reg >> 17;
        reg ^= reg << 5;
        (reg as f64 / u32::MAX as f64 - 0.5) * fall(i as f64 / SR, t30)
    }).collect()
}

#[test]
fn a_kick_shows_its_body_its_pitch_fall_and_its_length() {
    let h = measure_hit(&kick(200.0, 50.0, 0.2));
    assert!((45.0..60.0).contains(&h.body_hz), "body {} Hz", h.body_hz);
    assert!((14.0..26.0).contains(&h.drop_st), "pitch falls {} semitones", h.drop_st);
    assert!((160.0..240.0).contains(&h.decay_ms), "decay {} ms", h.decay_ms);
    assert!(h.attack_ms < 12.0, "attack {} ms", h.attack_ms);
    assert!(h.noise_db < -15.0 && h.centre_hz < 200.0, "a tone, low: noise {} dB, centre {} Hz", h.noise_db, h.centre_hz);
    assert!(measure_hit(&kick(50.0, 50.0, 0.2)).drop_st.abs() < 1.5, "a steady tone does not fall");
    assert!(measure_hit(&kick(200.0, 50.0, 0.5)).decay_ms > 2.0 * h.decay_ms);
}

#[test]
fn noise_reads_as_noise_and_has_no_body_and_a_slow_start_is_seen() {
    let h = measure_hit(&noise(0.1));
    assert!(h.noise_db > -6.0 && h.centre_hz > 6000.0, "noise {} dB, centre {} Hz", h.noise_db, h.centre_hz);
    assert_eq!(h.body_hz, 0.0, "noise has no low end to follow");
    let slow: Vec<f64> = (0..samples(1.0)).map(|i| { let t = i as f64 / SR; (TAU * 400.0 * t).sin() * (t / 0.08).min(1.0) * fall((t - 0.08).max(0.0), 0.2) }).collect();
    let s = measure_hit(&slow);
    assert!((55.0..95.0).contains(&s.attack_ms), "attack {} ms", s.attack_ms);
    assert!(s.noise_db < -20.0 && s.body_hz > 370.0 && s.body_hz < 430.0, "a tone: noise {} dB, body {} Hz", s.noise_db, s.body_hz);
}

fn graph(path: &str) -> String { std::fs::read_to_string(wurzel_crate().join(path)).unwrap() }

#[test]
fn each_drum_graph_names_its_sounds() {
    let nine = kit_notes(&graph("demos/drums-909.json")).unwrap();
    for n in MAIN_NOTES.iter().chain(&[37, 39, 41, 45, 48, 46, 49, 51]) { assert!(nine.contains(n), "909 without {n}"); }
    assert!([35, 56, 75].iter().all(|n| !nine.contains(n)), "{nine:?}");
    let eight = kit_notes(&graph("demos/drums-808.json")).unwrap();
    assert!([35, 56, 75].iter().all(|n| eight.contains(n)), "{eight:?}");
    assert_eq!(kit_notes(&graph("demos/drum-synth.json")).unwrap(), [36, 37, 38, 39, 41, 42, 46, 49]);
    assert_eq!(kit_notes(&graph("demos/recipes/percussion-tom.json")).unwrap(), [60]);
    assert!(kit_notes("no graph").is_err());
}

/// The kit of a preset of `drums-909`, with `change` as knob values on top.
fn nine(preset: &Preset, change: &[(usize, f32)]) -> Kit {
    let json = graph("demos/drums-909.json");
    let notes = kit_notes(&json).unwrap();
    render_kit(&notes, || {
        let mut p: Programm = uebersetze_mit_wurzel(&json, SR as f32, None).unwrap();
        for (nr, v) in preset.regler.iter().chain(change) { p.setze_regler(*nr, *v); }
        p
    })
}

#[test]
fn of_the_kept_909_kits_a_copy_is_no_child_and_a_broken_one_is_refused() {
    let factory = presets("drums-909");
    assert!(factory.len() >= 8, "enough parents to breed: {}", factory.len());
    let kits: Vec<Kit> = factory.iter().map(|p| nine(p, &[])).collect();
    let limits = Limits::of(&kits);
    for (k, p) in kits.iter().zip(&factory) { assert_eq!(limits.fault(k), None, "{}", p.name); }
    for i in 1..kits.len() { assert!(distance(&kits[0], &kits[i]) > 0.5 && distance(&kits[0], &kits[i]) == distance(&kits[i], &kits[0])); }
    assert_eq!(distance(&kits[0], &nine(&factory[0], &[])), 0.0, "the same knobs are the same kit");

    // snare level knob at its bottom: the snare is 24 dB down
    let lost = limits.fault(&nine(&factory[0], &[(34, 0.0)])).expect("a lost snare is refused");
    assert!(lost.contains("snare") && lost.contains("level"), "{lost}");
    // kick decay at its longest: outside what the kept kits do
    let long = limits.fault(&nine(&factory[0], &[(2, 1.0)])).expect("an endless kick is refused");
    assert!(long.contains("kick") && long.contains("decay"), "{long}");
}

/// One sound swapped is the same kit, however far that one sound is from what it was: it takes two to make another kit.
#[test]
fn a_kit_with_one_other_sound_is_the_same_kit() {
    let factory = presets("drums-909");
    let kit = nine(&factory[0], &[]);
    let (kick, rim, hat) = (kit.index(36).unwrap(), kit.index(37).unwrap(), kit.index(42).unwrap());
    let mut one = kit.clone();
    one.hits[rim] = kit.hits[hat].clone();
    assert!(distance(&kit, &one) > 1.0 && same_kit(&kit, &one), "one swapped rim: {}", distance(&kit, &one));
    let mut two = one.clone();
    two.hits[kick] = kit.hits[hat].clone();
    assert!(!same_kit(&kit, &two));
    // a graph that is one sound is another kit when that sound is another one
    let single = Kit { notes: vec![60], hits: vec![kit.hits[kick].clone()] };
    assert!(same_kit(&single, &single) && !same_kit(&single, &Kit { notes: vec![60], hits: vec![kit.hits[hat].clone()] }));
}

/// One knob section swapped that moves two sounds is a near copy: it takes two changed sections or three other sounds.
#[test]
fn a_near_copy_needs_two_changed_sections_or_three_other_sounds() {
    let factory = presets("drums-909");
    let kit = nine(&factory[0], &[]);
    let at = |n: u8| kit.index(n).unwrap();
    let hat = kit.hits[at(42)].clone();
    let mut one = kit.clone();
    one.hits[at(37)] = hat.clone();
    let mut two = one.clone();
    two.hits[at(39)] = hat.clone();
    let mut three = two.clone();
    three.hits[at(36)] = hat.clone();
    assert_eq!((other_sounds(&kit, &one), other_sounds(&kit, &two), other_sounds(&kit, &three)), (1, 2, 3));
    assert!(near_copy(&two, &kit, 1), "one section, two sounds");
    assert!(!near_copy(&two, &kit, 2), "two sections");
    assert!(!near_copy(&three, &kit, 1), "three sounds");
    assert!(near_copy(&one, &kit, 3), "one other sound stays a copy, whatever the sections say");
    // a graph that is one sound has no three: it stays as it was
    let single = |h: &Hit| Kit { notes: vec![60], hits: vec![h.clone()] };
    assert!(near_copy(&single(&hat), &single(&hat), 2) && !near_copy(&single(&hat), &single(&kit.hits[at(36)]), 1));
}

/// A graph of one sound has no other sound to be measured against: its level is held to the kept ones in dB of full scale.
#[test]
fn a_graph_of_one_sound_keeps_the_level_of_the_kept_ones() {
    let factory = presets("drums-909");
    let kick = nine(&factory[0], &[]).hits[0].clone();
    let at = |db: f64| Kit { notes: vec![60], hits: vec![Hit { level_db: kick.level_db + db, peak_db: kick.peak_db + db, ..kick.clone() }] };
    let limits = Limits::of(&[at(0.0), at(-1.0), at(1.0)]);
    assert_eq!(limits.fault(&at(0.0)), None);
    assert_eq!(limits.fault(&at(-5.0)), None, "a little quieter than the quietest is within the room");
    for db in [-30.0, 12.0] {
        let fault = limits.fault(&at(db)).unwrap_or_else(|| panic!("{db} dB off is refused"));
        assert!(fault.contains("level"), "{fault}");
    }
}

/// Two sounds of a kit that turn into one are refused, also when each of them alone is within what the kept kits do.
#[test]
fn a_kit_whose_sounds_run_together_is_refused() {
    let factory = presets("drums-909");
    let kits: Vec<Kit> = factory.iter().map(|p| nine(p, &[])).collect();
    let limits = Limits::of(&kits);
    let mut twins = kits[0].clone();
    let (snare, clap) = (twins.index(38).unwrap(), twins.index(39).unwrap());
    twins.hits[clap] = twins.hits[snare].clone();
    let fault = limits.fault(&twins).expect("two equal sounds are refused");
    assert!(fault.contains("snare") && fault.contains("clap"), "{fault}");
}
