//! Grain Cloud while it is played: a freeze holds what was pressed on, at the level of what was running, and a new press during
//! the fade catches the new moment. Reverse Smear keeps the running track where it is.
mod dj_material;
use dj_material::*;

const GRAPH: &str = include_str!("../demos/fx-grain-cloud.json");
const PANEL: &str = include_str!("../paneele/fx-grain-cloud.json");

const FREEZE: usize = 1;
const MIX: usize = 2;
const PITCH: usize = 6;
const SMEAR: usize = 12;

const SEMITONES: [f64; 8] = [-24.0, -12.0, -5.0, 0.0, 7.0, 12.0, 19.0, 24.0];

fn all() -> Vec<Setting> { settings("fx-grain-cloud", PANEL) }

fn open(setting: &[(usize, f32)], more: &[(usize, f32)]) -> baukasten_dsp::Programm {
    let mut knobs = panel_start(PANEL);
    knobs.extend_from_slice(setting);
    load(GRAPH, &knobs, more)
}

/// Runs `x` and presses and releases Freeze at the given samples.
fn press(setting: &[(usize, f32)], more: &[(usize, f32)], x: &[f32], presses: &[(usize, usize)]) -> Vec<(f32, f32)> {
    let mut p = open(setting, more);
    let mut next = 0;
    x.iter().enumerate().map(|(t, v)| {
        if next < presses.len() {
            if t == presses[next].0 { p.setze_regler(FREEZE, 1.0); }
            if t == presses[next].1 { p.setze_regler(FREEZE, 0.0); next += 1; }
        }
        p.setze_eingang(*v, *v);
        p.sample_stereo()
    }).collect()
}

#[test]
fn a_freeze_at_any_moment_keeps_the_level() {
    let bpm = 132.0;
    let bar = (4.0 * 60.0 / bpm * SR as f64) as usize;
    let mut dice = Dice(0x51AB_4D2F);
    let mut presses = Vec::new();
    let mut at = 2 * bar;
    for _ in 0..20 {
        let on = at + (dice.roll() * bar as f64) as usize;
        presses.push((on, on + 76_800));
        at = on + 76_800 + 76_800;
    }
    let n = presses.last().unwrap().1 + 48_000;
    let mut bad = Vec::new();
    for (material, x) in [("track", track(bpm, n)), ("percussion", percussion(bpm, n))] {
        for (name, setting) in all() {
            let y = press(&setting, &[], &x, &presses);
            let dry = dual(&x);
            let mut off: Vec<f64> = presses.iter().map(|&(on, end)| db(rms(&y[on + 9_600..end])) - db(rms(&dry[on - bar..on]))).collect();
            off.sort_by(f64::total_cmp);
            let outside = off.iter().filter(|d| d.abs() > 3.0).count();
            let median = off[off.len() / 2];
            println!("MESS fx-grain-cloud freeze on the {material}, {name}: held against running median {median:+.1} dB [{:+.1} .. {:+.1}], {outside}/20 outside 3 dB, peak {:.2}",
                     off[0], off[19], peak(&y));
            // on the sparse channel a press can fall where only a hat is, and a preset that rolls the highs off holds little of it
            let allowed = if material == "track" { 1 } else { 5 };
            if outside > allowed || median.abs() > 2.5 || peak(&y) > 1.0 { bad.push(format!("{name} {material} median {median:+.1} outside {outside} peak {:.2}", peak(&y))); }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

#[test]
fn a_press_on_a_stab_holds_the_stab() {
    let bpm = 132.0;
    let n = 8 * 48_000;
    let x = stabs(bpm, n, 0.12);
    let onset = stab_onset(bpm, 3);
    let own = db(rms(&dual(&x)[onset..onset + 4_320]));
    // what runs: the channel over the two beats before the press
    let running = db(rms(&dual(&x)[onset - 43_636..onset]));
    let mut bad = Vec::new();
    for delay in [0usize, 1_440, 7_200] {
        for (name, setting) in all() {
            let on = onset + delay;
            // mix at its end: only the cloud is left, and the channel falls silent half a second after the press
            let mut x = x.clone();
            x[on + 24_000..].iter_mut().for_each(|v| *v = 0.0);
            let y = press(&setting, &[(MIX, 1.0), (SMEAR, 0.0)], &x, &[(on, n)]);
            let held = db(rms(&y[on + 24_000..on + 120_000]));
            println!("MESS fx-grain-cloud pressed {} ms after the stab, {name}: cloud {:+.1} dB against the channel, {:+.1} dB against the stab",
                     delay / 48, held - running, held - own);
            if held - running < -5.0 { bad.push(format!("{name} +{} ms {:+.1}", delay / 48, held - running)); }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

#[test]
fn a_press_on_the_beat_holds_the_hit() {
    // silence, then one burst exactly at the press: nothing before it can stand in
    let n = 5 * 48_000;
    let on = 2 * 48_000;
    let mut x = vec![0.0f32; n];
    x[..48_000].copy_from_slice(&sine(220.0, 48_000, 0.3));
    x[on..on + 7_200].copy_from_slice(&sine(880.0, 7_200, 0.4));
    let mut bad = Vec::new();
    for (name, setting) in all() {
        let y = press(&setting, &[(MIX, 1.0), (SMEAR, 0.0), (PITCH, 3.0 / 7.0)], &x, &[(on, n)]);
        let burst = db(0.4 / 2f64.sqrt());
        let held = db(rms(&y[on + 24_000..on + 96_000])) - burst;
        println!("MESS fx-grain-cloud pressed on the hit, {name}: cloud {held:+.1} dB against the hit");
        if held < -18.0 { bad.push(format!("{name} {held:+.1}")); }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// Energy around `hz` in the mono sum.
fn around(y: &[(f32, f32)], hz: f64) -> f64 { band_energy(y, hz * 0.97, hz * 1.03) }

#[test]
fn a_new_press_during_the_fade_catches_the_new_moment() {
    let n = 7 * 48_000;
    let mut x = sine(392.0, n, 0.25);
    x[96_000..].copy_from_slice(&sine(587.33, n - 96_000, 0.25));
    let mut bad = Vec::new();
    // 0.3 s after the release the new note has run for 0.42 s when the recording stops: a grain of 0.8 s still begins in the old one
    for (gap, least) in [(0.3f64, 0.7), (1.0, 0.9)] {
        for (name, setting) in all() {
            let again = 96_000 + (gap * SR as f64) as usize;
            let y = press(&setting, &[(MIX, 1.0), (SMEAR, 0.0)], &x, &[(91_200, 96_000), (again, n)]);
            let mut full = panel_start(PANEL);
            full.extend_from_slice(&setting);
            let step = (full.iter().rev().find(|k| k.0 == PITCH).unwrap().1 * 7.0).round() as usize;
            let ratio = (SEMITONES[step] / 12.0).exp2();
            let part = &y[again + 96_000..again + 163_200];
            let (old, new) = (around(part, 392.0 * ratio), around(part, 587.33 * ratio));
            let share = new / (old + new);
            println!("MESS fx-grain-cloud pressed again {gap} s after the release, {name}: share of the new note {:.0} %", 100.0 * share);
            if share < least { bad.push(format!("{name} after {gap} s: {:.0} %", 100.0 * share)); }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

#[test]
fn pressing_and_releasing_in_quick_turns_does_not_tick() {
    let n = 8 * 48_000;
    let x = mix(&[sine(220.0, n, 0.12), sine(277.18, n, 0.12), sine(329.63, n, 0.12)]);
    let presses: Vec<(usize, usize)> = (0..9).map(|k| (96_000 + k * 30_433, 96_000 + k * 30_433 + 15_216)).collect();
    let y = press(&[], &[(MIX, 1.0)], &x, &presses);
    let top = db(high_peak(&y, 48_000) as f64);
    println!("MESS fx-grain-cloud freeze in quick turns: above 6 kHz {top:.1} dBFS");
    assert!(top < -60.0, "{top:.1} dBFS");
}

#[test]
fn reverse_smear_keeps_the_running_track() {
    let x = track(132.0, 8 * 48_000);
    let setting = all().into_iter().find(|s| s.0 == "reverse-smear").unwrap().1;
    let y = run(&mut open(&setting, &[]), &x);
    let change = loudness(&y[96_000..]) - loudness(&dual(&x)[96_000..]);
    println!("MESS fx-grain-cloud Reverse Smear on the running track: {change:+.1} dB loudness, peak {:.2}", peak(&y));
    assert!(change > -1.5 && change < 2.0, "{change:+.1}");
}
