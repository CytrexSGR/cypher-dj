//! Voice Box device (demos/fx-voice-box.json), built by `build_voice_box.py`: a voice in, a part of the track out (natural voice, consonant
//! path, vocoder on an internal carrier, pitch shadow, dirt, band, tempo echo with a throw lever, hall, pump, level, ceiling).
//! Pins: loads as a stereo effect with the sixteen knob names and at most 64 samples of latency (what a loop player track takes), the graph's
//! start values are the panel defaults, every knob acts, silence stays silence and the tail ends, the voice never passes the ceiling, the lever
//! at rest throws nothing and held it throws, the bottom is mono and free of DC, no allocation, a reset renders like a fresh load.
use baukasten_dsp::{uebersetze, Programm};

mod alloc_counter;
use alloc_counter::echtzeitpfad_ohne_allokation;
mod signals;
use signals::{pink_rms_015, rauschen, rms, run_dual_mono as lauf, run_two_channel, spitze};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-voice-box.json");
const PANEL: &str = include_str!("../paneele/fx-voice-box.json");
const NAMEN: [&str; 16] = ["Robot", "Root", "Shadow", "Dirt", "Echo", "Space", "Pump", "Level", "Throw", "Consonants", "Shadow note",
                           "Echo time", "Feedback", "Band", "Width", "Chord"];
const BPM: f64 = 170.0;
/// -8 dBFS, the limiter's ceiling, plus a hair for its rounding
const DECKE: f32 = 0.3990;

const ECHO: usize = 5;
const SPACE: usize = 6;
const PUMP: usize = 7;
const THROW: usize = 9;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_takt(0.0, BPM / 60.0 / SR as f64);
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// A stand-in for a voice without any recording: a 120 Hz pulse train through two moving resonances, in syllables of a quarter second.
fn stimme(sekunden: f32, amp: f32) -> Vec<f32> {
    let n = (sekunden * SR) as usize;
    let (mut y1, mut y2, mut z1, mut z2) = (0.0f32, 0.0, 0.0, 0.0);
    let mut phase = 0.0f32;
    let mut aus: Vec<f32> = (0..n).map(|i| {
        let t = i as f32 / SR;
        phase = (phase + (120.0 + 8.0 * (t * 31.0).sin()) / SR) % 1.0;
        let x = 1.0 - 2.0 * phase;
        let silbe = (t * 4.0) as usize;
        let (f1, f2) = [(700.0f32, 1200.0f32), (300.0, 2300.0), (500.0, 900.0), (650.0, 1700.0)][silbe % 4];
        let res = |f: f32, x: f32, a: &mut f32, b: &mut f32| {
            let r = 0.97f32;
            let y = x + 2.0 * r * (std::f32::consts::TAU * f / SR).cos() * *a - r * r * *b;
            *b = *a;
            *a = y;
            y
        };
        let v = res(f1, x, &mut y1, &mut y2) + 0.6 * res(f2, x, &mut z1, &mut z2);
        v * (std::f32::consts::PI * ((t * 4.0) % 1.0)).sin().powf(0.6)
    }).collect();
    let m = aus.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    aus.iter_mut().for_each(|v| *v *= amp / m);
    aus
}

#[test]
fn a_stereo_effect_with_sixteen_knobs_and_a_short_latency() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert!(p.latenz() <= 64, "latency {}: too long for a loop player track", p.latenz());
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    assert_eq!(paare.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
}

#[test]
fn the_start_values_are_the_panel_defaults() {
    let start = uebersetze(GRAPH, SR).unwrap().regler_vorgaben();
    let panel: serde_json::Value = serde_json::from_str(PANEL).unwrap();
    let mut gesehen = 0;
    for s in panel["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let Some(nr) = c["bind"]["param"].as_str().and_then(|p| p.strip_prefix('k')).and_then(|n| n.parse::<usize>().ok()) else { continue };
            // a selector's default is the number of its option: it pushes number / (options - 1)
            let d = match c["options"].as_array() {
                Some(o) => c["default"].as_f64().unwrap_or(0.0) / (o.len() - 1) as f64,
                None => c["default"].as_f64().unwrap_or(0.5),
            };
            assert!((d - start[nr - 1] as f64).abs() < 1e-4, "{}: panel default {d}, graph start {}", c["id"], start[nr - 1]);
            gesehen += 1;
        }
    }
    assert_eq!(gesehen, NAMEN.len(), "every knob has one control");
}

#[test]
fn every_knob_acts() {
    let x = stimme(3.0, 0.3);
    for nr in 1..=NAMEN.len() {
        // the knobs that act through another one get that one up; the lever acts from its rest (0.5) down to the end
        let dazu: &[(usize, f32)] = match nr { 2 | 16 => &[(1, 1.0)], 11 => &[(3, 1.0)], 12 | 13 => &[(ECHO, 0.8)], _ => &[] };
        let probe = |v: f32| {
            let mut k = dazu.to_vec();
            k.push((nr, v));
            lauf(&mut lade(&k), &x)
        };
        let (a, b) = (probe(if nr == THROW { 0.5 } else { 0.0 }), probe(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-voice-box knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.005, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
}

#[test]
fn silence_stays_silence_and_the_tail_ends() {
    let alles: Vec<(usize, f32)> = vec![(1, 0.7), (3, 1.0), (ECHO, 1.0), (SPACE, 1.0), (PUMP, 0.5), (13, 1.0), (THROW, 1.0)];
    let still = lauf(&mut lade(&alles), &vec![0.0; 96_000]);
    assert!(spitze(&still) < 1e-6, "silence in gives {}", spitze(&still));
    // two seconds of voice, the lever let go, then silence: 30 s later nothing is left
    let mut p = lade(&[(ECHO, 1.0), (SPACE, 1.0), (13, 1.0)]);
    let mut x = stimme(2.0, 0.5);
    x.resize(32 * 48_000, 0.0);
    let y = lauf(&mut p, &x);
    let rest = spitze(&y[31 * 48_000..]);
    println!("MESS fx-voice-box tail after 29 s of silence: peak {rest:.2e}");
    assert!(rest < 1e-4, "the tail does not end: {rest}");
}

#[test]
fn the_voice_never_passes_the_ceiling() {
    let auf: Vec<(usize, f32)> = vec![(3, 1.0), (4, 1.0), (ECHO, 1.0), (SPACE, 1.0), (8, 1.0), (THROW, 1.0), (13, 1.0), (15, 1.0), (10, 1.0), (16, 1.0)];
    for (name, x) in [("loud voice", stimme(6.0, 1.0)), ("loud noise", rauschen(288_000, 1.0))] {
        for robot in [0.0f32, 0.5, 1.0] {
            let mut k = auf.clone();
            k.push((1, robot));
            let y = lauf(&mut lade(&k), &x);
            assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()), "{name}: not finite");
            let s = spitze(&y);
            println!("MESS fx-voice-box {name}, all up, Robot {robot}: peak {s:.3}, rms {:.1} dB", 20.0 * rms(&y).max(1e-9).log10());
            assert!(s <= DECKE, "{name}, Robot {robot}: peak {s} above the ceiling");
        }
    }
}

#[test]
fn a_quiet_and_a_loud_voice_come_out_close_together() {
    let pegel = |amp: f32| 20.0 * rms(&lauf(&mut lade(&[(PUMP, 0.0)]), &stimme(4.0, amp))).max(1e-9).log10();
    let (leise, laut) = (pegel(0.05), pegel(0.9));
    println!("MESS fx-voice-box level: input peak 0.05 -> {leise:.1} dB, 0.9 -> {laut:.1} dB");
    assert!(laut - leise < 9.0, "25 dB apart at the input, still {} dB apart", laut - leise);
}

/// An open microphone on a loud system: what the room puts into it at -46 dBFS rms must not come out as part of the track (it went into the
/// vocoder, the echo and the hall, 13 dB louder than it came in), while a quiet speaker still gets through, also on one side of an input pair.
#[test]
fn an_open_microphone_keeps_the_room_out_and_lets_a_quiet_speaker_in() {
    let db = |y: &[(f32, f32)]| 20.0 * rms(&y[48_000..]).max(1e-9).log10();
    let raum: Vec<f32> = pink_rms_015(4 * 48_000).iter().map(|v| v * 10f32.powf(-46.0 / 20.0) / 0.15).collect();
    let still = db(&lauf(&mut lade(&[]), &raum));
    // 25 dB below a loud speaker's peak, on the left channel only
    let leise = stimme(4.0, 0.035);
    let gesprochen = db(&run_two_channel(&mut lade(&[]), &leise, &vec![0.0; leise.len()]));
    println!("MESS fx-voice-box open mic: room at -46 dBFS -> {still:.1} dB, quiet speaker on one side (peak -29 dBFS) -> {gesprochen:.1} dB");
    assert!(still < -55.0, "the room comes through at {still} dB");
    // about -34 dB with the gate open; a cut speaker lies 30 dB lower
    assert!(gesprochen > -38.0, "the quiet speaker is cut: {gesprochen} dB");
}

#[test]
fn the_lever_at_rest_throws_nothing_and_held_it_throws() {
    let mut x = stimme(1.0, 0.5);
    x.resize(3 * 48_000, 0.0);
    // the voice while it speaks, and the half second after it stopped
    let nach = |wurf: f32| {
        let y = lauf(&mut lade(&[(ECHO, 0.0), (SPACE, 0.0), (PUMP, 0.0), (THROW, wurf)]), &x);
        (rms(&y[..48_000]), rms(&y[52_800..76_800]))
    };
    let (ruhe, gehalten, darunter) = (nach(0.5), nach(1.0), nach(0.0));
    let db = |v: (f32, f32)| 20.0 * (v.1 / v.0).max(1e-9).log10();
    println!("MESS fx-voice-box echo after the voice stops, against the voice: rest {:.0} dB, held {:.0} dB, below rest {:.0} dB", db(ruhe), db(gehalten), db(darunter));
    // what is left at rest is the voice chain letting go (gate, vocoder), the same as with the lever below rest
    assert!(db(ruhe) < -45.0, "the resting lever throws: {} dB", db(ruhe));
    assert!((db(ruhe) - db(darunter)).abs() < 0.5, "the rest position differs from below it: {} against {} dB", db(ruhe), db(darunter));
    assert!(db(gehalten) > -20.0 && db(gehalten) - db(ruhe) > 30.0, "the held lever does not throw: {} dB", db(gehalten));
}

/// Butterworth low-pass of eighth order at `f` Hz (four biquads, in f64 so the low corner stays exact)
fn steil(x: &[f32], f: f32) -> Vec<f32> {
    let w = std::f64::consts::TAU * f as f64 / SR as f64;
    let mut y: Vec<f64> = x.iter().map(|&v| v as f64).collect();
    for q in [0.5098, 0.6013, 0.9000, 2.5629] {
        let (cos, alpha) = (w.cos(), w.sin() / (2.0 * q));
        let (b0, b1, a0, a1, a2) = ((1.0 - cos) / 2.0, 1.0 - cos, 1.0 + alpha, -2.0 * cos, 1.0 - alpha);
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        for v in y.iter_mut() {
            let aus = (b0 * *v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
            (x2, x1, y2, y1) = (x1, *v, y1, aus);
            *v = aus;
        }
    }
    y.into_iter().map(|v| v as f32).collect()
}

#[test]
fn the_bottom_is_mono_and_free_of_dc() {
    let x = stimme(6.0, 0.5);
    let y = lauf(&mut lade(&[(3, 1.0), (ECHO, 0.8), (SPACE, 0.8), (15, 1.0)]), &x);
    let mitte: Vec<f32> = y.iter().map(|(l, r)| (l + r) * 0.5).collect();
    let seite: Vec<f32> = y.iter().map(|(l, r)| (l - r) * 0.5).collect();
    let e = |v: &[f32]| v.iter().map(|a| a * a).sum::<f32>();
    // The voice has next to nothing below 120 Hz (high-pass at 190 Hz), so side against mid down there compares two remainders.
    // What counts is that the side down there is nothing next to the voice itself, and still under the little mid there is.
    // a steep low-pass: a gentle one lets the 200 to 300 Hz of the side through and measures that instead
    let (m, s) = (e(&steil(&mitte, 120.0)), e(&steil(&seite, 120.0)));
    let db = 10.0 * (s / m.max(1e-20)).max(1e-20).log10();
    let ganz = 10.0 * (s / e(&mitte).max(1e-20)).max(1e-20).log10();
    println!("MESS fx-voice-box side below 120 Hz: {db:.1} dB against mid down there, {ganz:.1} dB against the whole voice");
    assert!(db < -6.0, "the bottom is wide: side {db} dB under mid");
    assert!(ganz < -40.0, "there is bass on the side: {ganz} dB under the voice");
    let dc = mitte.iter().sum::<f32>() / mitte.len() as f32;
    assert!(dc.abs() < 2e-3, "DC {dc}");
}

/// The level of each third octave from 100 Hz to 8 kHz in dB, against the sum of all: the colour of a sound, whatever its loudness.
fn thirds(x: &[f32]) -> Vec<f32> {
    let e: Vec<f64> = (0..20).map(|i| {
        let w = std::f64::consts::TAU * 100.0 * 2f64.powf(i as f64 / 3.0) / SR as f64;
        let alpha = w.sin() / (2.0 * 4.3);
        let (a0, a1, a2) = (1.0 + alpha, -2.0 * w.cos(), 1.0 - alpha);
        let (mut x1, mut x2, mut y1, mut y2, mut sum) = (0.0f64, 0.0, 0.0, 0.0, 0.0);
        for &v in x {
            let y = (alpha * (v as f64 - x2) - a1 * y1 - a2 * y2) / a0;
            (x2, x1, y2, y1) = (x1, v as f64, y1, y);
            sum += y * y;
        }
        sum
    }).collect();
    let all: f64 = e.iter().sum();
    e.iter().map(|v| 10.0 * (v / all + 1e-12).log10() as f32).collect()
}

/// Two sounds of the same voice must be two sounds: Radio and Telephone Break once differed only in their echo and hall.
#[test]
fn radio_and_telephone_colour_the_voice_differently() {
    let voice = stimme(4.0, 0.5);
    let colour = |preset: &str| {
        let p: serde_json::Value = serde_json::from_str(preset).unwrap();
        let mut k: Vec<(usize, f32)> = p["werte"].as_object().unwrap().iter()
            .map(|(n, v)| (n.strip_prefix("knob").unwrap().parse().unwrap(), v.as_f64().unwrap() as f32)).collect();
        k.extend([(ECHO, 0.0), (SPACE, 0.0)]);   // the voice itself, without what follows it
        thirds(&lauf(&mut lade(&k), &voice).iter().map(|(l, r)| (l + r) * 0.5).collect::<Vec<_>>())
    };
    let radio = colour(include_str!("../../../ui/presets/factory/modular/fx-voice-box-radio.preset.json"));
    let telephone = colour(include_str!("../../../ui/presets/factory/modular/fx-voice-box-telephone-break.preset.json"));
    let heard: Vec<f32> = radio.iter().zip(&telephone).filter(|(a, b)| a.max(**b) > -35.0).map(|(a, b)| (a - b).abs()).collect();
    let apart = heard.iter().sum::<f32>() / heard.len() as f32;
    println!("MESS fx-voice-box radio against telephone break: {apart:.1} dB apart per third octave over {} bands", heard.len());
    // alike they read 0.5 dB here; apart as they are now this stand-in reads 2.9 dB, synthetic speech 5.4 dB
    assert!(apart > 2.0, "the two sound alike: {apart} dB per third octave");
}

#[test]
fn a_reset_renders_like_a_fresh_load() {
    let x = stimme(2.0, 0.4);
    let soll = lauf(&mut lade(&[(ECHO, 0.8)]), &x);
    let mut benutzt = lade(&[(ECHO, 0.8)]);
    lauf(&mut benutzt, &x);
    benutzt.zuruecksetzen();
    benutzt.setze_takt(0.0, BPM / 60.0 / SR as f64);
    let ist = lauf(&mut benutzt, &x);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "a reset differs from a fresh load");
}

#[test]
fn no_allocation() {
    echtzeitpfad_ohne_allokation(&stimme(2.0, 0.5), || lade(&[]), NAMEN.len(), |v| v);
}

#[test]
fn cost_at_48_khz() {
    let x = stimme(2.0, 0.4);
    let mut ns = f64::MAX;
    let mut s = 0.0f32;
    for _ in 0..3 {
        let mut p = lade(&[(ECHO, 0.8), (SPACE, 0.8), (1, 0.6)]);
        s = 0.0;
        let a = std::time::Instant::now();
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        ns = ns.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
    }
    println!("MESS cost fx-voice-box: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
}
