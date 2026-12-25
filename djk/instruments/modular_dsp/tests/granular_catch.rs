//! The `granular` block as a live catcher: the share of grains that play backwards (`reverse`), and freeze on and off without a step
//! (grains that were started on the running buffer turn at the write head instead of running past it; after a freeze the recording
//! is blended back in, so the stored signal has no jump). Everything through the public JSON API.
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;

/// An effect graph: `e.l` recorded into a granular node `g`, knob 1 = freeze.
fn graph(werte: &str) -> String {
    format!(
        r#"{{"format":"baukasten/2","name":"gr","stimmen":1,"knoten":[{{"id":"e","art":"eingang"}},{{"id":"k","art":"regler","nr":1,"min":0,"max":1,"vorgabe":0}},{{"id":"g","art":"granular","quelle":1{werte}}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"e.l","nach":"g.x"}},{{"von":"k.aus","nach":"g.frieren"}},{{"von":"g.l","nach":"o.l"}},{{"von":"g.r","nach":"o.r"}}]}}"#
    )
}

fn lade(werte: &str) -> Programm { uebersetze(&graph(werte), SR).unwrap_or_else(|e| panic!("{e}")) }

/// Feeds `f(t)` for the samples `von..bis` and returns the left channel.
fn lauf(p: &mut Programm, von: usize, bis: usize, f: &dyn Fn(usize) -> f64) -> Vec<f32> {
    (von..bis).map(|t| {
        let v = f(t) as f32;
        p.setze_eingang(v, v);
        p.sample_stereo().0
    }).collect()
}

fn freeze(p: &mut Programm, an: bool) {
    p.setze_regler(1, if an { 1.0 } else { 0.0 });
}

/// Largest second difference: a step or a jump stands out against a low sine.
fn knick(x: &[f32]) -> f32 {
    x.windows(3).map(|w| (w[2] - 2.0 * w[1] + w[0]).abs()).fold(0.0, f32::max)
}

fn sinus(t: usize) -> f64 { 0.5 * (2.0 * std::f64::consts::PI * 220.0 * t as f64 / SR as f64).sin() }

/// Zero crossings in the first and in the second half of every grain of a sparse cloud.
fn kreuzungen_je_korn(x: &[f32], laenge: usize) -> Vec<(usize, usize)> {
    let mut v = Vec::new();
    let mut i = 0;
    while i + 1 < x.len() {
        if x[i] == 0.0 && x[i + 1] == 0.0 {
            i += 1;
            continue;
        }
        let ende = (i + laenge).min(x.len());
        if ende - i < laenge {
            break;
        }
        let zaehle = |s: &[f32]| s.windows(2).filter(|w| (w[0] < 0.0) != (w[1] < 0.0)).count();
        v.push((zaehle(&x[i..i + laenge / 2]), zaehle(&x[i + laenge / 2..ende])));
        i = ende;
    }
    v
}

/// A rising chirp 200 -> 2000 Hz over 2 s, frozen; then the cloud reads only the stored chirp.
fn chirp_wolke(umkehr: f32) -> Vec<(usize, usize)> {
    let chirp = |t: usize| {
        let s = t as f64 / SR as f64;
        0.5 * (2.0 * std::f64::consts::PI * (200.0 * s + 450.0 * s * s)).sin()
    };
    let mut p = lade(&format!(r#","puffer":2,"groesse":300,"dichte":2,"pos":0.3,"pos_zufall":0.2,"reverse":{umkehr}"#));
    lauf(&mut p, 0, 96_000, &chirp);
    freeze(&mut p, true);
    // the grains started before the freeze are over after their length
    lauf(&mut p, 96_000, 96_000 + 24_000, &chirp);
    let x = lauf(&mut p, 0, 8 * 48_000, &|_| 0.0);
    kreuzungen_je_korn(&x, 14_400)
}

#[test]
fn reverse_share_plays_grains_backwards() {
    let zaehle = |v: &[(usize, usize)]| (v.iter().filter(|(a, b)| b > a).count(), v.iter().filter(|(a, b)| a > b).count(), v.len());
    let (vor, rueck, n) = zaehle(&chirp_wolke(0.0));
    println!("MESS reverse 0: {vor} rising, {rueck} falling of {n} grains");
    assert!(n >= 10 && vor == n, "without reverse every grain rises: {vor}/{n}");
    let (vor, rueck, n) = zaehle(&chirp_wolke(1.0));
    println!("MESS reverse 1: {vor} rising, {rueck} falling of {n} grains");
    assert!(n >= 10 && rueck == n, "with reverse 1 every grain falls: {rueck}/{n}");
    let (vor, rueck, n) = zaehle(&chirp_wolke(0.5));
    println!("MESS reverse 0.5: {vor} rising, {rueck} falling of {n} grains");
    assert!(vor >= n / 5 && rueck >= n / 5, "a share of each: {vor} and {rueck} of {n}");
}

#[test]
fn freezing_the_running_buffer_does_not_step() {
    for (werte, was) in [(r#","puffer":2,"groesse":100,"dichte":20,"pos":0"#, "newest"),
                         (r#","puffer":2,"groesse":150,"dichte":15,"pos":0.02,"tonhoehe":-12"#, "octave down"),
                         (r#","puffer":2,"groesse":100,"dichte":20,"pos":0.03,"pos_zufall":0.03"#, "sprayed")] {
        let mut p = lade(werte);
        // past one turn of the 2 s ring (131072 samples), so that old audio lies beyond the write head, and frozen on a crest of the sine
        // (a quarter period after a zero: at a zero crossing a jump into silence would not show)
        let ende = 144_000 + 55;
        let ruhig = knick(&lauf(&mut p, 0, ende, &sinus)[96_000..]);
        freeze(&mut p, true);
        let am_rand = knick(&lauf(&mut p, ende, ende + 10_000, &sinus));
        println!("MESS freeze ({was}): largest second difference {am_rand:.4}, running {ruhig:.4}");
        assert!(am_rand < 0.04, "{was}: step at the freeze, {am_rand}");
    }
}

/// Frozen on 220 Hz, 440 Hz plays while held, thawed for 120 ms and frozen again: the share of 440 Hz in the second cloud.
fn caught_again(shadow: &str) -> f64 {
    let low = sinus;
    let high = |t: usize| 0.5 * (2.0 * std::f64::consts::PI * 440.0 * t as f64 / SR as f64).sin();
    let mut p = lade(&format!(r#","puffer":2,"groesse":600,"dichte":12,"pos":0{shadow}"#));
    lauf(&mut p, 0, 96_000, &low);
    freeze(&mut p, true);
    lauf(&mut p, 96_000, 144_000, &high);
    freeze(&mut p, false);
    lauf(&mut p, 144_000, 149_760, &high);
    freeze(&mut p, true);
    lauf(&mut p, 149_760, 200_000, &high);
    let x = lauf(&mut p, 0, 96_000, &|_| 0.0);
    let energy = |hz: f64| {
        let (mut re, mut im) = (0.0f64, 0.0f64);
        // blocks, so that the phases of the single grains do not cancel
        x.chunks(4_800).map(|c| {
            (re, im) = (0.0, 0.0);
            for (i, v) in c.iter().enumerate() {
                let w = 2.0 * std::f64::consts::PI * hz * i as f64 / SR as f64;
                re += *v as f64 * w.cos();
                im += *v as f64 * w.sin();
            }
            re * re + im * im
        }).sum::<f64>()
    };
    energy(440.0) / (energy(440.0) + energy(220.0))
}

#[test]
fn a_shadow_ring_lets_the_next_freeze_hold_what_ran_up_to_it() {
    let (without, with) = (caught_again(""), caught_again(r#","shadow":1"#));
    println!("MESS share of the new tone in a second freeze after 120 ms: {:.0} % without, {:.0} % with the shadow ring", 100.0 * without, 100.0 * with);
    assert!(with > 0.95, "with the shadow ring the second freeze holds the new tone: {with}");
    assert!(without < 0.6, "without it the old tone stays: {without}");
}

#[test]
fn with_a_shadow_ring_a_late_freeze_leaves_no_corner() {
    // grains that run at the write head when it stops carry on in the shadow ring instead of turning back: no corner. A turned
    // grain on this sine shows as a second difference of 0.03, the sine itself has 0.0004
    let mut p = lade(r#","puffer":2,"groesse":150,"dichte":20,"pos":0,"shadow":1"#);
    let an = 144_000 + 55;
    lauf(&mut p, 0, an, &sinus);
    freeze(&mut p, true);
    let y = lauf(&mut p, an, an + 10_000, &sinus);
    println!("MESS freeze with a shadow ring: largest second difference {:.4}", knick(&y));
    assert!(knick(&y) < 0.005, "a corner at the freeze: {}", knick(&y));
}

#[test]
fn a_change_of_rings_does_not_step() {
    let mut p = lade(r#","puffer":1,"groesse":300,"dichte":20,"pos":0.1,"shadow":1"#);
    let mut t = 0;
    let mut worst = 0.0f32;
    // freeze and thaw at odd moments, on a sine that runs on
    for (k, len) in [96_055usize, 24_109, 5_760, 30_001, 2_000, 40_000].iter().enumerate() {
        freeze(&mut p, k % 2 == 1);
        let y = lauf(&mut p, t, t + len, &sinus);
        if k > 0 { worst = worst.max(knick(&y)); }
        t += len;
    }
    println!("MESS changing rings: largest second difference {worst:.4}");
    assert!(worst < 0.04, "{worst}");
}

#[test]
fn recording_again_after_a_freeze_leaves_no_step_in_the_buffer() {
    let mut p = lade(r#","puffer":1,"groesse":100,"dichte":20,"pos":0.1"#);
    // frozen on a crest of the sine
    let an = 96_000 + 55;
    lauf(&mut p, 0, an, &sinus);
    freeze(&mut p, true);
    // half a period more than half a second: the input comes back with the opposite phase
    let pause = 24_000 + 109;
    lauf(&mut p, an, an + pause, &sinus);
    freeze(&mut p, false);
    let danach = knick(&lauf(&mut p, an + pause, an + pause + 30_000, &sinus));
    println!("MESS after the freeze: largest second difference {danach:.4}");
    assert!(danach < 0.04, "step where the recording was taken up again, {danach}");
}
