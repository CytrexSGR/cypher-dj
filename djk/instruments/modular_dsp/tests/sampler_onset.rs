//! A hit starts on the sample of its trigger, whether the voice was idle or still playing: the retrigger used to fade the old
//! pass out first and start the new one `FADE` samples (2 ms) late, so one note began at 0 and the next at +96.
#[path = "sampler_helpers/mod.rs"]
mod sampler_hilfe;
use baukasten_dsp::sampler::{Eingabe, Einstellung, Sampler, FADE};
use baukasten_dsp::uebersetze_mit_wurzel;
use sampler_hilfe::*;

const SR: f32 = 48_000.0;
const GRUND: f32 = 261.6256;
const SCHWELLE: f32 = 0.05;
const KNALL: usize = 40;

/// A short hit (frames 0..KNALL at 0.9) followed by silence, so a hit can be told apart from the tail of an older one.
fn knall(frames: usize) -> Vec<f32> { stereo(frames, |i| if i < KNALL { 0.9 } else { 0.0 }) }

fn e() -> Einstellung { Einstellung { grund: GRUND, scheiben: 1, schleife: false } }

/// First index at or after `ab` where the level passes the threshold, counted from `ab`.
fn onset(o: &[f32], ab: usize) -> Option<usize> { o[ab..].iter().position(|v| v.abs() > SCHWELLE) }

fn lauf(d: &[f32], n: usize, trigger: &[usize]) -> Vec<f32> {
    let mut s = Sampler::default();
    (0..n)
        .map(|i| s.prozess(d, &e(), SR, Eingabe { hz: GRUND, trig: if trigger.contains(&i) { 1.0 } else { 0.0 }, gate: 1.0, scheibe: 0.0, rueck: 0.0 }).0)
        .collect()
}

#[test]
fn a_retrigger_of_a_playing_voice_starts_on_its_trigger_sample() {
    let d = knall(48_000);
    // the first strike of an idle voice is the reference: it starts on sample 0
    assert_eq!(onset(&lauf(&d, 3000, &[0]), 0), Some(0), "idle voice");
    // retriggers at different places of a pass that is still running (the file is long, its tail is silent)
    for t in [200usize, 777, 5000, 20_000, 40_000] {
        let o = lauf(&d, t + 400, &[0, t]);
        assert_eq!(onset(&o, t), Some(0), "retrigger at {t}: late by {:?} samples (FADE = {FADE})", onset(&o, t));
    }
}

#[test]
fn quick_retriggers_inside_the_old_fade_start_on_their_trigger_samples_too() {
    let d = knall(48_000);
    // 50, 10 and 3 samples after each other: every new hit begins while the fade of the one before is not over
    let tr = [0usize, 3000, 3050, 3060, 3063];
    let o = lauf(&d, 3400, &tr);
    for t in &tr[1..] {
        assert!(o[*t].abs() > SCHWELLE, "hit at {t} not sounding on its own sample: {}", o[*t]);
    }
}

#[test]
fn the_voice_reports_playing_until_the_old_tail_has_faded() {
    let d = stereo(48_000, |_| 0.5);
    let mut s = Sampler::default();
    let x = |trig: bool| Eingabe { hz: GRUND, trig: if trig { 1.0 } else { 0.0 }, gate: 1.0, scheibe: 0.0, rueck: 0.0 };
    s.prozess(&d, &e(), SR, x(true));
    for _ in 0..100 { s.prozess(&d, &e(), SR, x(false)); }
    assert!(s.spielt());
    s.prozess(&d, &e(), SR, x(true));
    assert!(s.spielt());
}

#[test]
fn the_block_starts_a_second_note_of_a_busy_voice_on_the_sample_of_the_note() {
    let w = wurzel();
    schreibe(&w, "k.f32", &knall(48_000));
    let mut p = uebersetze_mit_wurzel(&graph("k.f32", "", 1), SR, Some(&w)).unwrap();
    let mut ersten = vec![];
    p.note_an(60, 1.0);
    for _ in 0..2000 { ersten.push(p.sample_stereo().0); }
    assert_eq!(onset(&ersten, 0), Some(0), "idle voice");
    p.note_an(60, 1.0);
    let zweiten: Vec<f32> = (0..2000).map(|_| p.sample_stereo().0).collect();
    assert_eq!(onset(&zweiten, 0), Some(0), "voice still playing: onset late");
}
