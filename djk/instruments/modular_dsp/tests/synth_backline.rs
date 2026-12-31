//! `synth-backline` ("Backline": guitar or bass with its amplifier in one graph, `build_backline.py`): it loads and sounds over the range of
//! both instruments, the velocity plays the palm mute, Gain 0 is clean (two notes through the amp add up), there is no DC, the low end is
//! mono at Width 0 and it goes silent after the last note. The knobs 37 to 42 (Bend, Bend Time, Late Vibrato, Vibrato Delay, Hold
//! Lock, Low Volume) change no sample while Bend, Late Vibrato and the two switches are at 0.
mod render_hilfe;
use render_hilfe::*;
use baukasten_dsp::Programm;

const BACKLINE: &str = include_str!("../demos/synth-backline.json");
// knob numbers: the position in K of build_backline.py
const K_NOISE: usize = 5;
const K_VMUTE: usize = 7;
const K_HOLD: usize = 8;
const K_GAIN: usize = 17;
const K_SAG: usize = 22;
const K_ROOM: usize = 24;
const K_CHORUS: usize = 28;
const K_WIDTH: usize = 29;
const K_VOL: usize = 30;
const K_VIB: usize = 15;
const K_LOW: usize = 36;
const K_BEND: usize = 37;
const K_BEND_TIME: usize = 38;
const K_LATE: usize = 39;
const K_LATE_DELAY: usize = 40;
const K_HOLD_LOCK: usize = 41;
const K_LOW_VOL: usize = 42;

fn backline(knobs: &[(usize, f32)]) -> Programm {
    let mut p = lade(BACKLINE).unwrap_or_else(|f| panic!("synth-backline: {f}"));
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
fn it_sounds_from_the_low_bass_string_to_the_top_of_the_neck() {
    for gain in [0.0, 0.5, 1.0] {
        for n in [28u8, 40, 52, 64, 76, 88] {
            let mut p = backline(&[(K_GAIN, gain)]);
            let (l, r) = spiele(&mut p, &[n], 0.85, 1.0, 0.2);
            assert!(l.iter().chain(&r).all(|v| v.is_finite()), "gain {gain}, note {n}: not finite");
            assert!(spitze(&l).max(spitze(&r)) <= 1.0, "gain {gain}, note {n}: peak above 1");
            assert!(db(rms(abschnitt(&l, 0.0, 0.5))) > -50.0, "gain {gain}, note {n}: {:.1} dB", db(rms(abschnitt(&l, 0.0, 0.5))));
            assert_eq!(p.rettungen, 0, "gain {gain}, note {n}");
        }
    }
}

#[test]
fn with_vel_mute_a_soft_note_is_short_and_an_accent_rings() {
    // how far the level has fallen between the attack and one second later
    let fall = |vel: f32| {
        let mut p = backline(&[(K_VMUTE, 1.0), (K_GAIN, 0.0), (K_SAG, 0.0)]);
        let (l, _) = spiele(&mut p, &[45], vel, 1.5, 0.0);
        db(rms(abschnitt(&l, 0.0, 0.15))) - db(rms(abschnitt(&l, 1.0, 1.2)))
    };
    let (weich, hart) = (fall(0.3), fall(0.95));
    println!("palm mute by velocity: soft note falls {weich:.1} dB in one second, accent {hart:.1} dB");
    assert!(weich > hart + 20.0, "soft {weich:.1} dB, hard {hart:.1} dB");
}

#[test]
fn at_gain_zero_two_notes_add_up_and_with_gain_they_do_not() {
    // a linear path gives chord = note + note; what is left over is what the amp made out of the two
    let rest = |gain: f32| {
        let knobs = [(K_GAIN, gain), (K_NOISE, 0.0), (K_SAG, 0.0), (K_VOL, 0.25)];
        let spur = |noten: &[u8]| spiele(&mut backline(&knobs), noten, 0.8, 1.0, 0.0).0;
        let (a, b, ab) = (spur(&[45]), spur(&[52]), spur(&[45, 52]));
        let d: Vec<f32> = ab.iter().zip(a.iter().zip(&b)).map(|(c, (x, y))| c - x - y).collect();
        db(rms(&d)) - db(rms(&ab))
    };
    let (sauber, verzerrt) = (rest(0.0), rest(0.9));
    println!("what a power chord adds to its two notes: {sauber:.1} dB at Gain 0, {verzerrt:.1} dB at Gain 0.9");
    assert!(sauber < -30.0, "Gain 0 is not clean: {sauber:.1} dB");
    assert!(verzerrt > -12.0, "Gain 0.9 barely distorts: {verzerrt:.1} dB");
}

#[test]
fn there_is_no_dc() {
    for gain in [0.0, 0.5, 1.0] {
        let mut p = backline(&[(K_GAIN, gain)]);
        let (l, r) = spiele(&mut p, &[40, 47], 0.9, 2.0, 1.0);
        for x in [&l, &r] {
            let dc = x.iter().map(|v| *v as f64).sum::<f64>() / x.len() as f64;
            assert!(dc.abs() < 1e-3, "gain {gain}: DC {dc:.5}");
        }
    }
}

/// pitch of `x` near `hz`, in cents above `hz`: the lag of the best normalised autocorrelation, with a parabola through its neighbours
fn cent(x: &[f32], hz: f64) -> f64 {
    let p = SR as f64 / hz;
    let (von, bis) = ((p / 1.3) as usize, (p * 1.3) as usize);
    let n = x.len() - bis - 1;
    let c = |lag: usize| {
        let (mut ab, mut aa, mut bb) = (0.0f64, 0.0f64, 0.0f64);
        for i in 0..n { let (a, b) = (x[i] as f64, x[i + lag] as f64); ab += a * b; aa += a * a; bb += b * b; }
        ab / (aa * bb).sqrt().max(1e-20)
    };
    let werte: Vec<f64> = (von - 1..=bis + 1).map(c).collect();
    let i = (1..werte.len() - 1).max_by(|a, b| werte[*a].total_cmp(&werte[*b])).unwrap();
    let (u, m, o) = (werte[i - 1], werte[i], werte[i + 1]);
    let lag = (von - 1 + i) as f64 + 0.5 * (u - o) / (u - 2.0 * m + o);
    1200.0 * (p / lag).log2()
}
const E4: f64 = 329.628;

#[test]
fn the_new_knobs_change_no_sample_while_they_are_off() {
    let spur = |extra: &[(usize, f32)]| {
        let mut knobs = vec![(K_HOLD, 0.6), (K_CHORUS, 0.0), (K_LOW, 0.5), (K_VOL, 0.3)];
        knobs.extend_from_slice(extra);
        spiele(&mut backline(&knobs), &[40, 52], 1.0, 1.0, 0.5)
    };
    let start = spur(&[]);
    assert!(start == spur(&[(K_BEND, 0.0), (K_LATE, 0.0), (K_HOLD_LOCK, 0.0), (K_LOW_VOL, 0.0)]), "start positions are not neutral");
    assert!(start == spur(&[(K_BEND, 0.0), (K_BEND_TIME, 0.0), (K_LATE, 0.0), (K_LATE_DELAY, 1.0)]), "the two times are heard with depth 0");
}

#[test]
fn bend_pulls_a_hard_note_up_from_below_and_leaves_a_soft_one() {
    let spur = |vel: f32| {
        let knobs = [(K_BEND, 0.75), (K_GAIN, 0.0), (K_SAG, 0.0), (K_NOISE, 0.0), (K_VIB, 0.0)];
        spiele(&mut backline(&knobs), &[64], vel, 2.0, 0.0).0
    };
    let (hart, weich) = (spur(1.0), spur(0.6));
    let (h0, h1) = (cent(abschnitt(&hart, 0.08, 0.14), E4), cent(abschnitt(&hart, 1.5, 1.6), E4));
    let w0 = cent(abschnitt(&weich, 0.08, 0.14), E4);
    println!("Bend 300 ct: hard note at 0.1 s {h0:.0} ct, at 1.5 s {h1:.0} ct; soft note at 0.1 s {w0:.0} ct");
    assert!(h0 < -100.0, "hard note not pulled up: {h0:.0} ct");
    assert!(h1.abs() < 15.0, "hard note does not arrive: {h1:.0} ct");
    assert!(w0.abs() < 15.0, "soft note is bent: {w0:.0} ct");
}

#[test]
fn late_vibrato_comes_in_while_the_note_is_held() {
    let knobs = [(K_LATE, 1.0), (K_LATE_DELAY, 1.0), (K_HOLD, 0.6), (K_HOLD_LOCK, 1.0), (K_GAIN, 0.4), (K_NOISE, 0.0), (K_VIB, 0.0)];
    let l = spiele(&mut backline(&knobs), &[64], 0.7, 4.5, 0.0).0;
    let spanne = |von: f32, bis: f32| {
        let mut werte = vec![];
        let mut t = von;
        while t + 0.04 <= bis { werte.push(cent(abschnitt(&l, t, t + 0.04), E4)); t += 0.02; }
        werte.iter().cloned().fold(f64::MIN, f64::max) - werte.iter().cloned().fold(f64::MAX, f64::min)
    };
    let (frueh, spaet) = (spanne(0.08, 0.4), spanne(3.2, 4.4));
    println!("Late Vibrato 60 ct, Delay 3 s: pitch moves {frueh:.0} ct in the first 0.4 s, {spaet:.0} ct after 3 s");
    assert!(frueh < 30.0, "vibrato is there from the start: {frueh:.0} ct");
    assert!(spaet > 70.0, "no vibrato late in the note: {spaet:.0} ct");
}

#[test]
fn with_hold_lock_the_hold_never_takes_level_away() {
    // Hold against no Hold, 20 ms blocks over the first 1.2 s of a note that follows an earlier one, at several onsets: the free
    // running saw meets the string in any phase, the locked one is reset by the pick
    let schlechtest = |lock: f32| {
        let mut m = 0.0f64;
        for note in [52u8, 64, 76] {
            for i in 0..4 {
                let spur = |hold: f32| {
                    let mut p = backline(&[(K_HOLD, hold), (K_HOLD_LOCK, lock), (K_GAIN, 0.0), (K_SAG, 0.0), (K_NOISE, 0.0)]);
                    spiele(&mut p, &[45], 0.8, 0.5, 0.7 + i as f32 * 0.00137);
                    spiele(&mut p, &[note], 0.8, 1.2, 0.0).0
                };
                let (mit, ohne) = (spur(0.6), spur(0.0));
                for (a, b) in mit.chunks_exact(960).zip(ohne.chunks_exact(960)).skip(1) { m = m.min(db(rms(a)) - db(rms(b))); }
            }
        }
        m
    };
    let (frei, fest) = (schlechtest(0.0), schlechtest(1.0));
    println!("Hold against no Hold, deepest 20 ms block: free saw {frei:.1} dB, Hold Lock {fest:.1} dB");
    assert!(fest > -3.0, "Hold Lock leaves a hole of {fest:.1} dB");
}

#[test]
fn with_low_volume_the_clean_low_follows_volume() {
    // Volume down by 12 dB (travel 0.5 is 0 dB, 0.25 is -12 dB); with Low Volume on, the whole output follows
    let abstand = |schalter: f32| {
        let pegel = |vol: f32| {
            let knobs = [(K_LOW, 0.6), (K_LOW_VOL, schalter), (K_VOL, vol), (K_GAIN, 0.0), (K_SAG, 0.0), (K_NOISE, 0.0)];
            db(rms(&spiele(&mut backline(&knobs), &[33], 0.6, 1.0, 0.0).0))
        };
        pegel(0.4) - pegel(0.15)
    };
    let (aus, an) = (abstand(0.0), abstand(1.0));
    println!("Volume 12 dB down with Clean Low: output falls {aus:.1} dB, with Low Volume {an:.1} dB");
    assert!((an - 12.0).abs() < 0.3, "with Low Volume the output falls {an:.1} dB");
    assert!(aus < 11.0, "without the switch the clean low should not follow: {aus:.1} dB");
}

#[test]
fn at_width_zero_the_low_end_is_mono() {
    // room fully on; side and mid below 160 Hz (two one-pole low-passes in a row). Chorus is measured on its own below: these filters
    // are too shallow to keep its side above 160 Hz out.
    let tief = |x: &[f32]| {
        let k = 1.0 - (-2.0 * std::f32::consts::PI * 160.0 / SR).exp();
        let (mut a, mut b) = (0.0f32, 0.0f32);
        x.iter().map(|v| { a += k * (v - a); b += k * (a - b); b }).collect::<Vec<f32>>()
    };
    let mut p = backline(&[(K_WIDTH, 0.0), (K_ROOM, 1.0)]);
    let (l, r) = spiele(&mut p, &[28, 40], 0.9, 2.0, 0.5);
    let seite: Vec<f32> = l.iter().zip(&r).map(|(a, b)| (a - b) * 0.5).collect();
    let mitte: Vec<f32> = l.iter().zip(&r).map(|(a, b)| (a + b) * 0.5).collect();
    let abstand = db(rms(&tief(&mitte))) - db(rms(&tief(&seite)));
    println!("below 160 Hz the side is {abstand:.1} dB under the mid");
    assert!(abstand > 20.0, "low end not mono: side only {abstand:.1} dB under mid");
}

#[test]
fn the_chorus_leaves_the_low_end_in_the_middle() {
    // energy of side and mid between 25 and 140 Hz, bin by bin (Hann window over the two held seconds)
    let mut p = backline(&[(K_WIDTH, 0.0), (K_CHORUS, 1.0)]);
    let (l, r) = spiele(&mut p, &[28, 40], 0.9, 2.0, 0.0);
    let tief = |x: Vec<f32>| {
        let n = x.len();
        let w: Vec<f64> = x.iter().enumerate().map(|(i, v)| *v as f64 * (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos())).collect();
        (50..=280).map(|bin| {
            let a = std::f64::consts::TAU * (bin as f64 * 0.5) / SR as f64;
            let (mut re, mut im) = (0.0, 0.0);
            for (i, v) in w.iter().enumerate() { let (s, c) = (a * i as f64).sin_cos(); re += v * c; im += v * s; }
            re * re + im * im
        }).sum::<f64>()
    };
    let seite = tief(l.iter().zip(&r).map(|(a, b)| (a - b) * 0.5).collect());
    let mitte = tief(l.iter().zip(&r).map(|(a, b)| (a + b) * 0.5).collect());
    let abstand = 10.0 * (mitte / seite.max(1e-30)).log10();
    println!("Chorus 1: between 25 and 140 Hz the side is {abstand:.1} dB under the mid");
    assert!(abstand > 20.0, "chorus spreads the low end: side only {abstand:.1} dB under mid");
}

#[test]
fn the_solo_graph_is_the_same_graph_with_one_voice() {
    let parse = |s: &str| serde_json::from_str::<serde_json::Value>(s).unwrap();
    let (mut chord, solo) = (parse(BACKLINE), parse(include_str!("../demos/synth-backline-solo.json")));
    assert_eq!(solo["stimmen"], 1);
    chord["stimmen"] = solo["stimmen"].clone();
    chord["name"] = solo["name"].clone();
    assert_eq!(chord, solo, "only name and voice count differ");
}

#[test]
fn it_goes_silent_after_the_last_note() {
    for knobs in [vec![], vec![(K_GAIN, 1.0), (K_HOLD, 1.0), (K_ROOM, 1.0), (K_CHORUS, 1.0)]] {
        let mut p = backline(&knobs);
        let (l, r) = spiele(&mut p, &[40, 47, 52], 0.95, 2.0, 8.0);
        let ende = spitze(abschnitt(&l, 9.0, 10.0)).max(spitze(abschnitt(&r, 9.0, 10.0)));
        assert!(ende < 1e-4, "{knobs:?}: still {:.1} dB seven seconds after the release", db(ende as f64));
    }
}

#[test]
fn every_gated_knob_changes_the_sound_through_its_gate() {
    // the other half of the dead-knob list in beispiele_konvention.rs: (knob, velocity, gate knobs)
    let faelle: [(usize, f32, &[(usize, f32)]); 8] = [
        (K_VMUTE, 0.4, &[]), (27, 0.8, &[(26, 0.8)]), (34, 0.8, &[(33, 1.0)]), (35, 0.8, &[(33, 1.0)]),
        (K_BEND_TIME, 1.0, &[(K_BEND, 1.0)]), (K_LATE_DELAY, 0.8, &[(K_LATE, 1.0)]),
        (K_HOLD_LOCK, 0.8, &[(K_HOLD, 0.8)]), (K_LOW_VOL, 0.8, &[(K_LOW, 0.8), (K_VOL, 0.2)]),
    ];
    for (nr, vel, tor) in faelle {
        let spur = |v: f32| {
            let mut knobs = tor.to_vec();
            knobs.push((nr, v));
            spiele(&mut backline(&knobs), &[45], vel, 1.0, 0.2).0
        };
        assert!(spur(0.0) != spur(1.0), "knob {nr} is dead even with its gate open");
    }
}
