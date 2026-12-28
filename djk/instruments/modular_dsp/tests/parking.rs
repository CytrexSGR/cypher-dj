//! Voices at rest leave the computed lanes (`programm/parken.rs`). A program that parks is compared with one that computes every voice:
//! the notes go to the same voices, the sound is the same as far as the catch-up of a rest reproduces it (`ruhe.rs`), and a graph whose
//! voices rest completely between the notes comes out the same to the rounding of the sum.
use baukasten_dsp::programm::Programm;
use baukasten_dsp::uebersetzen::uebersetze;

const SR: f32 = 48_000.0;

fn demo(name: &str) -> String {
    std::fs::read_to_string(format!("{}/demos/{name}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

/// constant tone times envelope: every state of a voice at rest is exact, so nothing may differ but the order of the sum
const EXACT: &str = r#"{"format":"baukasten/2","name":"t","stimmen":6,"knoten":[{"id":"n","art":"note"},{"id":"o","art":"ausgang"},
    {"id":"k","art":"regler","nr":1,"min":0,"max":1,"vorgabe":0.5},{"id":"env","art":"adsr","a":0.002,"d":0.05,"s":0.5,"r":0.03},
    {"id":"p","art":"mul"},{"id":"t","art":"mul","b":0.01},{"id":"v","art":"mul"}],
    "kanten":[{"von":"n.gate","nach":"env.gate"},{"von":"n.trig","nach":"env.trig"},{"von":"n.hz","nach":"t.a"},{"von":"t.aus","nach":"p.a"},
    {"von":"k.aus","nach":"p.b"},{"von":"p.aus","nach":"v.a"},{"von":"env.aus","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]}"#;

struct Heard {
    a: Vec<f32>,
    b: Vec<f32>,
    /// mean number of computed voices of the parking program
    voices: f32,
}

/// Three-note chords every half second, each note a third of it long, with a bass line over them; `turn`: knob 1 moves on the way
fn play(json: &str, seconds: f32, turn: bool) -> Heard {
    let mut all = uebersetze(json, SR).unwrap();
    let mut parks = uebersetze(json, SR).unwrap();
    parks.setze_parken(true);
    let roots = [45u8, 48, 43, 50, 45, 52, 41];
    let mut h = Heard { a: vec![], b: vec![], voices: 0.0 };
    let (beat, total) = (24_000usize, (seconds * SR) as usize);
    let both = |f: &dyn Fn(&mut Programm), all: &mut Programm, parks: &mut Programm| { f(all); f(parks); };
    for i in 0..total {
        let (step, at) = (i / beat, i % beat);
        let r = roots[step % roots.len()];
        if at == 0 {
            both(&|p| for d in [12, 16, 19] { p.note_an(r + d, 0.8) }, &mut all, &mut parks);
        }
        if at == 8_000 {
            both(&|p| for d in [12, 16, 19] { p.note_aus(r + d) }, &mut all, &mut parks);
        }
        if at % 6_000 == 0 {
            both(&|p| p.note_an(r - 12, 0.9), &mut all, &mut parks);
        }
        if at % 6_000 == 2_000 {
            both(&|p| p.note_aus(r - 12), &mut all, &mut parks);
        }
        if turn && at == 11_000 {
            both(&|p| p.setze_regler(1, 0.2 + 0.1 * (step % 7) as f32), &mut all, &mut parks);
        }
        h.a.push(all.sample_stereo().0);
        h.b.push(parks.sample_stereo().0);
        h.voices += parks.gerechnete_stimmen() as f32 / total as f32;
    }
    h
}

fn rms(x: &[f32]) -> f64 { (x.iter().map(|&v| (v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt() }

#[test]
fn a_voice_with_an_exact_rest_changes_nothing_but_the_order_of_the_sum() {
    let h = play(EXACT, 12.0, true);
    let worst = h.a.iter().zip(&h.b).map(|(a, b)| (a - b).abs()).fold(0.0f32, f32::max);
    println!("computed voices {:.2} of 6, largest difference {worst:e}", h.voices);
    assert!(h.voices < 4.5, "{}", h.voices);
    assert!(rms(&h.a) > 0.1);
    assert!(worst < 2e-6 * h.a.iter().fold(1.0f32, |m, v| m.max(v.abs())), "{worst:e}");
}

/// level of every 100 ms of the heavy instruments against the program that computes all voices
#[test]
fn the_heavy_instruments_keep_their_level() {
    std::thread::scope(|s| {
        for name in ["synth-poly", "synth-greif2", "stab", "lowline-stimme"] {
            s.spawn(move || {
                let h = play(&demo(name), 10.0, false);
                let loud = rms(&h.a);
                let (mut worst, mut at) = (0.0f64, 0);
                for (i, (a, b)) in h.a.chunks(4_800).zip(h.b.chunks(4_800)).enumerate() {
                    let (a, b) = (rms(a), rms(b));
                    let db = if a > loud * 0.05 { (20.0 * (b / a).log10()).abs() } else { 0.0 };
                    if db > worst { (worst, at) = (db, i); }
                }
                println!("{name}: computed voices {:.2}, level of 100 ms off by at most {worst:.2} dB (at {:.1} s), rms {loud:.3}", h.voices, at as f32 / 10.0);
                assert!(loud > 0.01, "{name}");
                assert!(worst < 1.5, "{name}: {worst:.2} dB at {at}");
            });
        }
    });
}

/// The knob `Velocity` (the `anfang` map) wakes its steps in every voice when it leaves 0. The voices at rest are needed for that for a
/// moment, not for the whole time a voice waits before it parks: sixteen voices of the supersaw cost a silent graph six times its block.
#[test]
fn a_late_knob_that_leaves_zero_brings_the_parked_voices_back_for_a_moment_only() {
    let json = demo("wavetable-supersaw");
    let g: serde_json::Value = serde_json::from_str(&json).unwrap();
    let nr = g["regler_namen"].as_object().unwrap().iter().find(|(_, n)| *n == "Velocity").unwrap().0.parse().unwrap();
    let mut heard = vec![];
    for park in [false, true] {
        let mut p = uebersetze(&json, SR).unwrap();
        p.setze_parken(park);
        let run = |p: &mut Programm, n: usize| (0..n).map(|_| p.sample_stereo().0).collect::<Vec<_>>();
        p.note_an(48, 0.8);
        run(&mut p, 24_000);
        let before = p.gerechnete_stimmen();
        assert!(!park || before <= 2, "{before} voices computed for one note");
        p.setze_regler(nr, 1.0);
        let mut sound = run(&mut p, 64);
        assert_eq!(p.gerechnete_stimmen(), if park { before } else { 16 }, "after 64 samples");
        // the held note goes on, and a voice that was parked while the knob moved plays with the law
        sound.extend(run(&mut p, 9_536));
        p.note_an(60, 0.3);
        sound.extend(run(&mut p, 24_000));
        heard.push(sound);
    }
    for (i, (a, b)) in heard[0].chunks(4_800).zip(heard[1].chunks(4_800)).enumerate() {
        let db = 20.0 * (rms(b) / rms(a)).log10();
        assert!(rms(a) > 0.01 && db.abs() < 1.0, "{db:.2} dB at {i}");
    }
}

/// Switched off, and for a graph that cannot park, every voice is computed and not a bit changes
#[test]
fn off_is_the_engine_as_it_was() {
    let mut a = uebersetze(EXACT, SR).unwrap();
    let mut b = uebersetze(EXACT, SR).unwrap();
    b.setze_parken(true);
    b.setze_parken(false);
    for i in 0..48_000 {
        if i % 9_000 == 0 { a.note_an(50, 0.7); b.note_an(50, 0.7); }
        if i % 9_000 == 2_000 { a.note_aus(50); b.note_aus(50); }
        assert_eq!(a.sample_stereo(), b.sample_stereo());
    }
    assert_eq!(b.gerechnete_stimmen(), 6);
}

/// A voice that is parked while the whole graph sleeps is caught up twice in a row: first for the time it was parked, then for the
/// sleep. The second time reads the pitch path before any sample was computed; a selector in it (`synth-poly`: octave, glide) must
/// already stand on its position. Compared with a program that only sleeps, note by note.
#[test]
fn a_parked_voice_sleeps_through_a_rest_of_the_whole_graph() {
    let json = demo("synth-poly");
    let (mut rests, mut both) = (uebersetze(&json, SR).unwrap(), uebersetze(&json, SR).unwrap());
    both.setze_parken(true);
    let mut worst = f64::MIN;
    let mut parked = false;
    for (nr, pause) in [1.5f32, 3.4, 4.5, 8.26, 1.0].into_iter().enumerate() {
        let tone = 45 + 7 * (nr % 2) as u8;
        rests.note_an(tone, 0.8);
        both.note_an(tone, 0.8);
        let (mut a, mut d) = (Vec::new(), Vec::new());
        for _ in 0..19_200 {
            let (x, y) = (rests.sample_stereo().0, both.sample_stereo().0);
            a.push(x);
            d.push(x - y);
        }
        worst = worst.max(20.0 * (rms(&d[1_440..]) / rms(&a[1_440..])).log10());
        rests.note_aus(tone);
        both.note_aus(tone);
        let (n, awake) = ((pause * SR) as usize, 3 * SR as usize);
        for _ in 0..n.min(awake) {
            rests.sample_stereo();
            both.sample_stereo();
        }
        parked |= both.gerechnete_stimmen() < 8;
        if n > awake {
            rests.schlaf_vorbei((n - awake) as u64);
            both.schlaf_vorbei((n - awake) as u64);
        }
    }
    println!("difference to the program that only sleeps: {worst:.1} dB");
    assert!(parked);
    // what is left is the 32 bit phase sum of the program that computes on (-30 dB); without the position it was -3 dB
    assert!(worst < -25.0, "{worst:.1} dB");
}
