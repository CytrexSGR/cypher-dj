//! The dub toolbox: `dub-siren` (build_dub_siren.py), `fx-shift-echo` (build_shift_echo.py) and `fx-tape-dub` (build_tape_dub.py).
//! Pins: the siren follows the key, falls and echoes out on release and is exactly silent without a note; feedback at its end does not grow over
//! five minutes and leaves no DC; Mix 0 of both echoes is the input bit for bit; silence in gives silence out; every factory preset stays finite,
//! below full scale, without DC and mono below 120 Hz; knobs ridden end to end while sounding leave no clicks; a tempo change from 170 to 85 holds.
//! Further: the Tape Dub's repeats stay on the beat, Wave has no hole in level, Ring at full left adds at most 3 dB, and both echoes leave the dry
//! signal at its level up to Mix 50 %.
use baukasten_dsp::{uebersetze, Programm};

mod signals;
use signals::{rauschen, run_dual_mono};

const SR: f32 = 48_000.0;
const SIREN: &str = include_str!("../demos/dub-siren.json");
const SHIFT: &str = include_str!("../demos/fx-shift-echo.json");
const TAPE: &str = include_str!("../demos/fx-tape-dub.json");

/// knob numbers of the siren
const RATE: usize = 2;
const DEPTH: usize = 3;
const TIME: usize = 5;
const FEEDBACK: usize = 6;
const SPRING: usize = 8;
const MODE: usize = 9;
const WAVE: usize = 10;
const ECHO: usize = 15;

fn lade(graph: &str, knoepfe: &[(usize, f32)]) -> Programm {
    let mut p: Programm = uebersetze(graph, SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_takt(0.0, 170.0 / 60.0 / 48_000.0);
    for &(n, v) in knoepfe {
        p.setze_regler(n, v);
    }
    p
}

fn lauf(p: &mut Programm, s: f32) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = (0..(s * SR) as usize).map(|_| p.sample_stereo()).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| (l * l + r * r) as f64).sum::<f64>() / (2 * y.len().max(1)) as f64).sqrt() as f32 }
fn db(v: f32) -> f32 { 20.0 * v.max(1e-9).log10() }
fn gleichanteil(y: &[(f32, f32)]) -> f32 {
    let (l, r) = y.iter().fold((0.0f64, 0.0f64), |(a, b), (l, r)| (a + *l as f64, b + *r as f64));
    (l.abs().max(r.abs()) / y.len() as f64) as f32
}

/// side below 120 Hz (two one-pole pairs in series) against the mid of the whole signal, in dB: a high note has next to nothing
/// below 120 Hz, so a ratio within that band alone would say nothing
fn tiefen_seite_db(y: &[(f32, f32)]) -> f32 {
    let k = 1.0 - (-2.0 * std::f32::consts::PI * 120.0 / SR).exp();
    let tp = |x: &mut dyn Iterator<Item = f32>| -> f64 {
        let (mut a, mut b, mut c, mut d, mut q) = (0.0f32, 0.0, 0.0, 0.0, 0.0f64);
        for v in x {
            a += k * (v - a);
            b += k * (a - b);
            c += k * (b - c);
            d += k * (c - d);
            q += (d * d) as f64;
        }
        q
    };
    let m: f64 = y.iter().map(|(l, r)| (0.5 * (l + r)).powi(2) as f64).sum();
    let s = tp(&mut y.iter().map(|(l, r)| 0.5 * (l - r)));
    (10.0 * (s.max(1e-30) / m.max(1e-30)).log10()) as f32
}

/// fundamental from the rising zero crossings of the left side
fn tonhoehe(y: &[(f32, f32)]) -> f32 {
    let mut kreuz = Vec::new();
    for i in 1..y.len() {
        if y[i - 1].0 <= 0.0 && y[i].0 > 0.0 {
            kreuz.push(i);
        }
    }
    assert!(kreuz.len() > 4, "no periodic signal");
    SR * (kreuz.len() - 1) as f32 / (kreuz[kreuz.len() - 1] - kreuz[0]) as f32
}

/// a plain tone: sine, no movement, no echo, no spring
const TON: [(usize, f32); 4] = [(DEPTH, 0.0), (ECHO, 0.0), (SPRING, 0.0), (WAVE, 1.0)];

#[test]
fn siren_is_silent_without_a_note_and_the_key_sets_the_pitch() {
    for mode in [0.0, 0.34, 0.67, 1.0] {
        let mut p = lade(SIREN, &[(MODE, mode)]);
        assert!(!p.hat_eingang());
        assert_eq!(p.latenz(), 0);
        assert!(spitze(&lauf(&mut p, 1.0)) == 0.0, "mode {mode}: sound without a note");
    }
    for (note, hz) in [(57u8, 220.0f32), (69, 440.0), (81, 880.0)] {
        let mut p = lade(SIREN, &TON);
        p.note_an(note, 0.8);
        let y = lauf(&mut p, 0.5);
        let f = tonhoehe(&y[4800..]);
        println!("MESS dub-siren note {note}: {f:.2} Hz (expected {hz})");
        assert!((f / hz - 1.0).abs() < 0.01, "note {note}: {f} Hz");
    }
}

#[test]
fn siren_release_falls_and_echoes_out_and_the_tail_ends() {
    let mut p = lade(SIREN, &[]);
    p.note_an(60, 0.8);
    let held = lauf(&mut p, 1.0);
    p.note_aus(60);
    let after = lauf(&mut p, 1.0);
    lauf(&mut p, 18.0);
    let end = lauf(&mut p, 1.0);
    println!("MESS dub-siren held {:.1} dB, first second after release {:.1} dB, 19 s later {:.1} dB", db(rms(&held)), db(rms(&after)), db(rms(&end)));
    assert!(db(rms(&held)) > -35.0, "silent while held");
    assert!(db(rms(&after)) > -50.0, "no tail after release");
    assert!(db(rms(&end)) < -80.0, "the tail does not end");
}

#[test]
fn siren_at_the_end_of_feedback_does_not_grow_over_five_minutes() {
    for time in [0.0f32, 0.4, 1.0] {
        let mut p = lade(SIREN, &[(FEEDBACK, 1.0), (TIME, time), (ECHO, 1.0), (SPRING, 1.0)]);
        p.note_an(60, 1.0);
        lauf(&mut p, 2.0);
        p.note_aus(60);
        lauf(&mut p, 8.0);
        let early = lauf(&mut p, 10.0);
        lauf(&mut p, 270.0);
        let late = lauf(&mut p, 10.0);
        println!("MESS dub-siren feedback 100 %, time {time}: 10 s window {:.1} dB, after 5 min {:.1} dB, peak {:.3}, dc {:.1} dB",
                 db(rms(&early)), db(rms(&late)), spitze(&early), db(gleichanteil(&late)));
        assert!(rms(&late) <= rms(&early) * 1.05 + 1e-6, "the echo grows");
        assert!(spitze(&early) < 0.9 && spitze(&late) < 0.9, "clipping");
        assert!(db(gleichanteil(&late)) < -60.0, "DC");
    }
}

#[test]
fn echoes_at_mix_zero_are_the_input_and_silence_stays_silence() {
    let x = rauschen(96_000, 0.5);
    for (name, graph, mix) in [("shift", SHIFT, 4), ("tape", TAPE, 7)] {
        let y = run_dual_mono(&mut lade(graph, &[(mix, 0.0)]), &x);
        assert!(y.iter().zip(&x).all(|(y, x)| y.0.to_bits() == x.to_bits() && y.1.to_bits() == x.to_bits()), "{name}: Mix 0 is not the input");
        let still = run_dual_mono(&mut lade(graph, &[(mix, 1.0), (2, 1.0)]), &vec![0.0; 96_000]);
        assert!(spitze(&still) < 1e-7, "{name}: sound from silence ({})", spitze(&still));
    }
}

/// bursts of noise and low sine: the material of the effect tests
fn material() -> Vec<f32> {
    let n = 8 * 48_000;
    let r = rauschen(n, 0.4);
    (0..n)
        .map(|i| {
            let im_takt = i % 16_941;   // a beat at 170 BPM
            let huelle = if im_takt < 4800 { 1.0 - im_takt as f32 / 4800.0 } else { 0.0 };
            huelle * (r[i] + 0.4 * (std::f32::consts::TAU * 55.0 * i as f32 / SR).sin())
        })
        .collect()
}

fn presets(graph: &str) -> Vec<(String, Vec<(usize, f32)>)> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/presets/factory/modular");
    let mut v: Vec<(String, Vec<(usize, f32)>)> = std::fs::read_dir(dir).unwrap()
        .filter_map(|e| {
            let d: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(e.ok()?.path()).ok()?).ok()?;
            if d["graph"] != graph {
                return None;
            }
            let werte = d["werte"].as_object()?.iter().map(|(k, w)| (k.trim_start_matches("knob").parse().unwrap(), w.as_f64().unwrap() as f32)).collect();
            Some((d["name"].as_str()?.to_string(), werte))
        })
        .collect();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    v
}

#[test]
fn every_siren_preset_is_bounded_without_dc_and_mono_below_120_hz() {
    let alle = presets("dub-siren");
    assert!((10..=14).contains(&alle.len()), "{} siren presets", alle.len());
    for (name, k) in alle {
        for note in [36u8, 60, 84] {
            let mut p = lade(SIREN, &k);
            p.note_an(note, 1.0);
            let mut y = lauf(&mut p, 1.5);
            p.note_aus(note);
            y.extend(lauf(&mut p, 2.5));
            println!("MESS {name} note {note}: peak {:.3}, rms {:.1} dB, dc {:.1} dB, side below 120 Hz {:.1} dB",
                     spitze(&y), db(rms(&y)), db(gleichanteil(&y)), tiefen_seite_db(&y));
            assert!(spitze(&y) > 0.01, "{name} note {note}: silent");
            assert!(spitze(&y) < 0.95, "{name} note {note}: peak {}", spitze(&y));
            assert!(db(gleichanteil(&y)) < -50.0, "{name} note {note}: DC");
            assert!(tiefen_seite_db(&y) < -30.0, "{name} note {note}: stereo in the lows");
        }
    }
}

#[test]
fn every_echo_preset_is_bounded_without_dc_and_mono_below_120_hz() {
    let x = material();
    let mut daneben = Vec::new();
    for (graph, name, anzahl) in [(SHIFT, "fx-shift-echo", 8), (TAPE, "fx-tape-dub", 6)] {
        let alle = presets(name);
        assert_eq!(alle.len(), anzahl, "{name}");
        for (preset, k) in alle {
            let mut p = lade(graph, &k);
            let mut y = run_dual_mono(&mut p, &x);
            y.extend(run_dual_mono(&mut p, &vec![0.0; 6 * 48_000]));
            let trocken = db((x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt());
            let nass = db(rms(&y[..x.len()]));
            println!("MESS {preset}: peak {:.3}, level against dry {:.1} dB, side below 120 Hz {:.1} dB, dc {:.1} dB",
                     spitze(&y), nass - trocken, tiefen_seite_db(&y), db(gleichanteil(&y)));
            assert!(spitze(&y) < 1.2, "{preset}: peak {}", spitze(&y));
            // Mix is a linear crossfade as in fx-echo: at 40 to 45 % the dry signal alone is down 4.4 to 5.2 dB and the echoes fill part of it
            if (nass - trocken).abs() >= 6.0 {
                daneben.push(format!("{preset}: {:.1} dB against the dry signal", nass - trocken));
            }
            assert!(db(gleichanteil(&y)) < -50.0, "{preset}: DC");
            assert!(tiefen_seite_db(&y) < -30.0, "{preset}: stereo in the lows");
        }
    }
    assert!(daneben.is_empty(), "{daneben:?}");
}

#[test]
fn echo_tails_end_at_the_preset_and_hold_without_growing_at_the_end_of_feedback() {
    let x = material();
    for (graph, name) in [(SHIFT, "shift"), (TAPE, "tape")] {
        let mut p = lade(graph, &[]);
        run_dual_mono(&mut p, &x);
        run_dual_mono(&mut p, &vec![0.0; 30 * 48_000]);
        let rest = run_dual_mono(&mut p, &vec![0.0; 48_000]);
        assert!(db(rms(&rest)) < -80.0, "{name}: the tail does not end at the middle settings ({:.1} dB)", db(rms(&rest)));
        // the end of the knob: as it stands, and with every head (tape) or the longest time (shift) in the loop
        let voll: &[(usize, f32)] = if name == "tape" { &[(2, 1.0), (4, 1.0)] } else { &[(2, 1.0), (1, 1.0)] };
        for k in [&[(2, 1.0)][..], voll] {
            let mut p = lade(graph, k);
            run_dual_mono(&mut p, &x);
            run_dual_mono(&mut p, &vec![0.0; 2 * 48_000]);
            let early = run_dual_mono(&mut p, &vec![0.0; 10 * 48_000]);
            run_dual_mono(&mut p, &vec![0.0; 280 * 48_000]);
            let late = run_dual_mono(&mut p, &vec![0.0; 10 * 48_000]);
            println!("MESS {name} feedback at the end {k:?}: {:.1} dB, after 5 min {:.1} dB, peak {:.3}", db(rms(&early)), db(rms(&late)), spitze(&early));
            assert!(rms(&late) <= rms(&early) * 1.05 + 1e-6, "{name}: the echo grows");
            assert!(spitze(&early) < 1.2, "{name}: peak {}", spitze(&early));
            assert!(db(gleichanteil(&late)) < -60.0, "{name}: DC");
        }
    }
}

/// every knob ridden from one end to the other in 0.4 s while the sound plays: no sample step far above the material's own
#[test]
fn knobs_ridden_fast_do_not_click() {
    let sinus: Vec<f32> = (0..2 * 48_000).map(|i| 0.3 * (std::f32::consts::TAU * 220.0 * i as f32 / SR).sin()).collect();
    let schritt = |y: &[(f32, f32)]| y.windows(2).fold(0.0f32, |m, w| m.max((w[1].0 - w[0].0).abs()).max((w[1].1 - w[0].1).abs()));
    for (graph, name, knoepfe) in [(SIREN, "siren", 16usize), (SHIFT, "shift", 11), (TAPE, "tape", 10)] {
        for nr in 1..=knoepfe {
            // a smooth source, so that a click shows: the siren plays a plain sine, the echoes get a sine
            let fest: &[(usize, f32)] = if name == "siren" { &[(WAVE, 1.0), (DEPTH, 0.0), (RATE, 0.3)] } else { &[] };
            let render = |ritt: bool, wert: f32| {
                let mut p = lade(graph, fest);
                p.setze_regler(nr, wert);
                if name == "siren" {
                    p.note_an(57, 0.8);
                }
                let mut y = Vec::with_capacity(sinus.len());
                for (i, &v) in sinus.iter().enumerate() {
                    if ritt && (24_000..43_200).contains(&i) {
                        p.setze_regler(nr, (i - 24_000) as f32 / 19_200.0);
                    }
                    p.setze_eingang(v, v);
                    y.push(p.sample_stereo());
                }
                y
            };
            let still = schritt(&render(false, 0.0)[4800..]).max(schritt(&render(false, 1.0)[4800..])).max(schritt(&render(false, 0.5)[4800..]));
            let geritten = schritt(&render(true, 0.0)[4800..]);
            println!("MESS {name} knob {nr} ridden: largest step {geritten:.4} against {still:.4} standing");
            assert!(geritten < still * 2.5 + 0.03, "{name} knob {nr} clicks: {geritten} against {still}");
        }
    }
}

#[test]
fn ring_freq_and_split_act_once_their_gate_is_open() {
    let x = material();
    for (nr, gate) in [(6usize, (5usize, 1.0f32)), (11, (3, 0.8))] {
        let a = run_dual_mono(&mut lade(SHIFT, &[gate, (nr, 0.0)]), &x);
        let b = run_dual_mono(&mut lade(SHIFT, &[gate, (nr, 1.0)]), &x);
        let diff: Vec<(f32, f32)> = a.iter().zip(&b).map(|(a, b)| (a.0 - b.0, a.1 - b.1)).collect();
        assert!(db(rms(&diff)) > -40.0, "knob {nr}: {:.1} dB difference", db(rms(&diff)));
    }
}

#[test]
fn a_tempo_change_from_170_to_85_holds() {
    let x = material();
    for (graph, name) in [(SHIFT, "shift"), (TAPE, "tape")] {
        let mut p = lade(graph, &[]);
        let a = run_dual_mono(&mut p, &x);
        p.setze_takt(100.0, 85.0 / 60.0 / 48_000.0);
        let b = run_dual_mono(&mut p, &x);
        assert!(spitze(&b) < spitze(&a) * 1.5 + 0.05, "{name}: {} after the change against {}", spitze(&b), spitze(&a));
    }
}

/// centre of the energy of a stretch, in samples from its start
fn schwerpunkt(x: impl Iterator<Item = f32>) -> f32 {
    let (s, w) = x.enumerate().fold((0.0f64, 0.0f64), |(s, w), (i, v)| (s + i as f64 * (v * v) as f64, w + (v * v) as f64));
    assert!(w > 0.0, "nothing there");
    (s / w) as f32
}

/// The repeats of a dub echo sit on the tempo grid: repeat n of a 12 ms burst arrives n times Time after it. Wow moves each repeat by a
/// few milliseconds around that place; it never adds up from one repeat to the next.
#[test]
fn tape_dub_repeats_stay_on_the_beat() {
    let takt = 0.75 * 60.0 / 170.0 * SR; // the middle of Time (0.75 beats) at 170 BPM; head 3 alone is the middle of Heads
    let mut x = vec![0.0f32; (9.0 * takt) as usize];
    for (i, v) in rauschen(576, 0.5).iter().enumerate() {
        x[i] = v * (std::f32::consts::PI * i as f32 / 576.0).sin().powi(2);
    }
    let mitte = schwerpunkt(x[..576].iter().copied());
    // Feedback high, tone open, low cut down, no spring, no drive, wet only; (Wow knob, allowed distance from the grid in ms)
    for (wow, erlaubt) in [(0.0f32, 1.5f32), (0.5, 3.0), (1.0, 7.0)] {
        let mut p = lade(TAPE, &[(2, 0.75), (5, 1.0), (6, 0.0), (7, 1.0), (8, 0.0), (9, wow), (10, 0.0)]);
        let y = run_dual_mono(&mut p, &x);
        let ab: Vec<f32> = (1..=8)
            .map(|n| {
                let von = (n as f32 * takt - 0.02 * SR) as usize;
                let lage = von as f32 + schwerpunkt(y[von..von + 2880].iter().map(|v| v.0));
                (lage - (n as f32 * takt + mitte)) / SR * 1000.0
            })
            .collect();
        println!("MESS tape Wow {wow}: repeats 1..8 off the beat by {ab:.1?} ms");
        assert!(ab.iter().all(|ms| ms.abs() <= erlaubt), "Wow {wow}: {ab:.1?} ms off the beat");
    }
}

/// Wave morphs square, saw, sine on a held note: no position may drop out against the others.
#[test]
fn siren_wave_knob_has_no_hole_in_level() {
    let offen: &[(usize, f32)] = &[(7, 1.0), (14, 0.0)]; // Cutoff open, Drive off
    for (wie, extra) in [("start settings", &[][..]), ("filter open, no drive", offen)] {
        let pegel: Vec<f32> = (0..=8)
            .map(|i| {
                let mut k = vec![(DEPTH, 0.0), (ECHO, 0.0), (SPRING, 0.0), (WAVE, i as f32 / 8.0)];
                k.extend_from_slice(extra);
                let mut p = lade(SIREN, &k);
                p.note_an(57, 0.8);
                let y = lauf(&mut p, 1.2);
                db(rms(&y[9600..]))
            })
            .collect();
        let hoch = pegel.iter().fold(f32::MIN, |m, &v| m.max(v));
        let tief = pegel.iter().fold(f32::MAX, |m, &v| m.min(v));
        println!("MESS dub-siren Wave 0..1 in eighths, {wie}: {pegel:.1?} dB");
        assert!(hoch - tief < 3.5, "{wie}: {:.1} dB between the loudest and the quietest Wave position: {pegel:.1?}", hoch - tief);
    }
}

/// Ring at full left adds the sidebands to the echo: at most 3 dB more peak than without ring.
#[test]
fn shift_ring_at_full_left_does_not_jump_in_level() {
    let x: Vec<f32> = (0..4 * 48_000).map(|i| 0.5 * (std::f32::consts::TAU * 440.0 * i as f32 / SR).sin()).collect();
    let bei = |ring: f32| run_dual_mono(&mut lade(SHIFT, &[(4, 1.0), (5, ring)]), &x).split_off(48_000);
    let (links, mitte) = (bei(0.0), bei(0.5));
    let mehr = db(spitze(&links)) - db(spitze(&mitte));
    println!("MESS shift Ring at full left against the middle: peak {mehr:+.1} dB, rms {:+.1} dB", db(rms(&links)) - db(rms(&mitte)));
    assert!(mehr <= 3.2, "Ring at full left is {mehr:.1} dB above the middle");
    let anders: Vec<(f32, f32)> = links.iter().zip(&mitte).map(|(a, b)| (a.0 - b.0, a.1 - b.1)).collect();
    assert!(db(rms(&anders)) - db(rms(&mitte)) > -14.0, "the sidebands are too quiet to hear");
}

/// An echo put on a channel as an insert leaves the dry signal as it was, up to Mix 50 %: the drums do not drop.
#[test]
fn echo_inserts_leave_the_dry_signal_at_unity_up_to_half_mix() {
    let x = material();
    let gleich = |y: &[(f32, f32)]| y.iter().zip(&x).all(|(y, x)| (y.0 - x).abs() < 1e-6 && (y.1 - x).abs() < 1e-6);
    // Mix knob 0.25, the start position, and 0.625 (Mix 50 %). Tape Dub with Send closed: nothing goes onto the tape.
    for mix in [0.25f32, 0.5, 0.625] {
        assert!(gleich(&run_dual_mono(&mut lade(TAPE, &[(3, 0.0), (7, mix)]), &x)), "tape, Mix knob {mix}: the dry signal changed");
        // Shift Echo: up to the first repeat (3/16 at 170 BPM, 265 ms) the output is the input
        assert!(gleich(&run_dual_mono(&mut lade(SHIFT, &[(4, mix)]), &x[..9600])), "shift, Mix knob {mix}: the dry signal changed");
    }
    // at Mix 100 % nothing dry is left
    let y = run_dual_mono(&mut lade(TAPE, &[(3, 0.0), (7, 1.0)]), &x);
    assert!(spitze(&y) < 1e-7, "tape at Mix 100 % with Send closed: {}", spitze(&y));
}
