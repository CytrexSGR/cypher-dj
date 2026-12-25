//! Grain Cloud device (demos/fx-grain-cloud.json), built by `build_grain_cloud.py`: the running signal is recorded all the time;
//! Freeze holds it, Smear plays it while the track runs. Measured here: dry is the input bit for bit while nothing is caught, a freeze
//! holds and comes at once without a step, a release goes back to the input, the pitch steps are exact, feedback cannot run away,
//! the low end of the cloud is mono, every knob acts, no allocation, a reset renders like a fresh load.
use baukasten_dsp::{uebersetze, Programm};
use realfft::RealFftPlanner;

mod alloc_counter;
use alloc_counter::echtzeitpfad_ohne_allokation;
mod signals;
use signals::{rauschen, rms, run_dual_mono as lauf, spitze};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-grain-cloud.json");
const PANEL: &str = include_str!("../paneele/fx-grain-cloud.json");
const NAMEN: [&str; 14] = ["Freeze", "Mix", "Grain size", "Position", "Spray", "Pitch", "Space", "Density", "Reverse", "Stereo",
                           "Feedback", "Smear", "Tone", "Fade"];

const FREEZE: usize = 1;
const MIX: usize = 2;
const SIZE: usize = 3;
const POS: usize = 4;
const SPRAY: usize = 5;
const PITCH: usize = 6;
const SPACE: usize = 7;
const DENSITY: usize = 8;
const REVERSE: usize = 9;
const STEREO: usize = 10;
const FEEDBACK: usize = 11;
const SMEAR: usize = 12;
const TONE: usize = 13;
const FADE: usize = 14;

fn neu() -> Programm { uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}")) }

/// The knob positions the panel pushes on load: (knob, 0..1).
fn panel_start() -> Vec<(usize, f32)> {
    let panel: serde_json::Value = serde_json::from_str(PANEL).unwrap();
    let mut start = Vec::new();
    for s in panel["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let Some(nr) = c["bind"]["param"].as_str().and_then(|p| p.strip_prefix('k')).and_then(|n| n.parse::<usize>().ok()) else { continue };
            let d = c["default"].as_f64().unwrap_or(0.5);
            let d = if c["type"] == "selector" { d / (c["options"].as_array().unwrap().len() - 1) as f64 } else { d };
            start.push((nr, d as f32));
        }
    }
    start
}

/// The device as the page loads it, with the changes `k`.
fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = neu();
    for (n, v) in panel_start() { p.setze_regler(n, v); }
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// A chord stab twice a second plus a little noise: something with pitch and something with attack.
fn musik(n: usize) -> Vec<f32> {
    let r = rauschen(n, 0.02);
    (0..n).map(|t| {
        let s = t as f64 / SR as f64;
        let env = (-(s % 0.5) / 0.18).exp();
        let ton: f64 = [220.0f64, 261.63, 329.63].iter().map(|f| (2.0 * std::f64::consts::PI * f * s).sin()).sum();
        (0.16 * env * ton) as f32 + r[t]
    }).collect()
}

fn sinus(n: usize, hz: f64, a: f64) -> Vec<f32> {
    (0..n).map(|t| (a * (2.0 * std::f64::consts::PI * hz * t as f64 / SR as f64).sin()) as f32).collect()
}

fn knick(x: &[(f32, f32)]) -> f32 {
    x.windows(3).map(|w| (w[2].0 - 2.0 * w[1].0 + w[0].0).abs().max((w[2].1 - 2.0 * w[1].1 + w[0].1).abs())).fold(0.0, f32::max)
}

fn unterschied(a: &[(f32, f32)], b: &[f32]) -> f32 {
    a.iter().zip(b).fold(0.0f32, |m, (p, x)| m.max((p.0 - x).abs()).max((p.1 - x).abs()))
}

/// Strongest frequency of the left channel.
fn spitzenfrequenz(x: &[(f32, f32)]) -> f64 {
    let n = x.len().next_power_of_two() / 2;
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(n);
    let mut ein: Vec<f64> = (0..n).map(|i| x[i].0 as f64 * (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos())).collect();
    let mut aus = fft.make_output_vec();
    fft.process(&mut ein, &mut aus).unwrap();
    let m: Vec<f64> = aus.iter().map(|c| c.norm()).collect();
    let k = (2..m.len() - 1).max_by(|&a, &b| m[a].total_cmp(&m[b])).unwrap();
    let (a, b, c) = (m[k - 1].ln(), m[k].ln(), m[k + 1].ln());
    (k as f64 + 0.5 * (a - c) / (a - 2.0 * b + c)) * SR as f64 / n as f64
}

#[test]
fn grundpruefung_und_panel() {
    let p = neu();
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "usable on the master, a return and a channel");
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    assert_eq!(paare.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert!(p.regler_vorgaben().iter().all(|v| *v == 0.5), "an effect graph keeps the 0.5 fill; the panel carries the start");
    let mut nummern: Vec<usize> = panel_start().iter().map(|k| k.0).collect();
    nummern.sort_unstable();
    assert_eq!(nummern, (1..=NAMEN.len()).collect::<Vec<_>>(), "every knob has one control");
}

#[test]
fn ohne_freeze_und_smear_ist_es_der_eingang_bit_fuer_bit() {
    let x = musik(3 * 48_000);
    for k in [vec![], vec![(MIX, 1.0), (SIZE, 1.0), (SPACE, 1.0), (FEEDBACK, 1.0)], vec![(MIX, 0.0), (SMEAR, 1.0), (FREEZE, 1.0)]] {
        let y = lauf(&mut lade(&k), &x);
        let d = unterschied(&y, &x);
        println!("MESS fx-grain-cloud nothing caught {k:?}: largest difference to the input {d:.2e}");
        assert_eq!(d, 0.0, "{k:?}");
    }
}

#[test]
fn freeze_haelt_kommt_sofort_und_geht_zurueck() {
    let mut p = lade(&[(MIX, 1.0), (SPACE, 0.0), (FADE, 0.3)]);
    let x = musik(96_000);
    lauf(&mut p, &x);
    p.setze_regler(FREEZE, 1.0);
    let still = vec![0.0f32; 96_000];
    let y = lauf(&mut p, &still);
    let frueh = y[240..2400].iter().any(|v| v.0.abs() > 0.01);
    assert!(frueh, "nothing of the cloud 5..50 ms after the freeze");
    let spaet = rms(&y[48_000..]);
    let weiter = rms(&lauf(&mut p, &vec![0.0f32; 10 * 48_000])[9 * 48_000..]);
    println!("MESS fx-grain-cloud frozen: rms {spaet:.4} after 1 s, {weiter:.4} after 11 s of silence");
    assert!(spaet > 0.01, "the frozen cloud is silent");
    assert!(weiter > 0.5 * spaet, "the frozen cloud decays");
    p.setze_regler(FREEZE, 0.0);
    lauf(&mut p, &vec![0.0f32; 3 * 48_000]);
    let zurueck = musik(48_000);
    let y = lauf(&mut p, &zurueck);
    let d = unterschied(&y, &zurueck);
    println!("MESS fx-grain-cloud after the release: largest difference to the input {d:.2e}");
    assert!(d < 1e-4, "not back on the dry signal: {d}");
}

#[test]
fn freeze_und_release_ohne_knacks() {
    let x = sinus(96_000, 220.0, 0.4);
    let mut p = lade(&[(MIX, 1.0), (SPACE, 0.0), (POS, 0.0), (SPRAY, 0.0), (FADE, 0.0)]);
    lauf(&mut p, &x);
    let ruhig = knick(&lauf(&mut lade(&[]), &x));
    p.setze_regler(FREEZE, 1.0);
    let an = knick(&lauf(&mut p, &sinus(48_000, 220.0, 0.4)));
    p.setze_regler(FREEZE, 0.0);
    let ab = knick(&lauf(&mut p, &sinus(48_000, 220.0, 0.4)));
    println!("MESS fx-grain-cloud 220 Hz sine, largest second difference: plain {ruhig:.4}, freeze on {an:.4}, release at the shortest fade {ab:.4}");
    assert!(an < 0.03, "click at the freeze: {an}");
    assert!(ab < 0.03, "click at the release: {ab}");
}

#[test]
fn freeze_ab_start_stummt_nicht() {
    // a saved project can load with Freeze on and nothing recorded: the input passes until half a second of signal was there
    let mut p = lade(&[(FREEZE, 1.0), (MIX, 1.0)]);
    let still = vec![0.0f32; 2 * 48_000];
    assert!(lauf(&mut p, &still).iter().all(|v| v.0 == 0.0 && v.1 == 0.0));
    let x = musik(19_200);
    let y = lauf(&mut p, &x);
    assert_eq!(unterschied(&y, &x), 0.0, "the first 0.4 s of signal pass unchanged");
    lauf(&mut p, &musik(96_000));
    let y = lauf(&mut p, &vec![0.0f32; 48_000]);
    assert!(rms(&y) > 0.01, "then the freeze takes hold of what was played");
}

#[test]
fn die_tonhoehen_stehen_auf_den_stufen() {
    let x = sinus(96_000, 440.0, 0.3);
    for (stufe, st) in [(0, -24.0), (1, -12.0), (2, -5.0), (3, 0.0), (4, 7.0), (5, 12.0), (6, 19.0), (7, 24.0f64)] {
        let mut p = lade(&[(MIX, 1.0), (SPACE, 0.0), (TONE, 1.0), (SPRAY, 0.0), (SIZE, 1.0), (DENSITY, 0.3), (PITCH, stufe as f32 / 7.0)]);
        lauf(&mut p, &x);
        p.setze_regler(FREEZE, 1.0);
        let y = lauf(&mut p, &vec![0.0f32; 4 * 48_000]);
        let soll = 440.0 * (st / 12.0f64).exp2();
        let cent = 1200.0 * (spitzenfrequenz(&y[4_800..]) / soll).log2();
        println!("MESS fx-grain-cloud pitch step {st} st: {cent:.1} cent off");
        assert!(cent.abs() < 15.0, "step {st}: {cent} cent");
    }
}

#[test]
fn jeder_regler_wirkt() {
    let x = musik(3 * 48_000);
    for nr in 1..=NAMEN.len() {
        // Freeze after one second; Smear for the knobs that only act while the track runs
        let probe = |v: f32| {
            let mut p = lade(&[(MIX, 0.8)]);
            if nr == FEEDBACK { p.setze_regler(SMEAR, 1.0); }
            p.setze_regler(nr, v);
            if nr == FREEZE {
                return lauf(&mut p, &x);
            }
            p.setze_regler(FREEZE, 0.0);
            let mut y = lauf(&mut p, &x[..72_000]);
            if nr != FEEDBACK { p.setze_regler(FREEZE, 1.0); }
            y.extend(lauf(&mut p, &x[72_000..96_000]));
            if nr == FADE { p.setze_regler(FREEZE, 0.0); }
            y.extend(lauf(&mut p, &x[96_000..]));
            y
        };
        let (a, b) = (probe(0.0), probe(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS fx-grain-cloud knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.005, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
}

#[test]
fn schnell_gedrehte_regler_knacken_nicht() {
    // every continuous knob swept end to end four times a second on a frozen sine; a switch-like jump would show as a second difference
    for nr in [MIX, SIZE, POS, SPRAY, SPACE, DENSITY, REVERSE, STEREO, SMEAR, TONE] {
        let mut p = lade(&[(MIX, 1.0), (SPACE, 0.2)]);
        lauf(&mut p, &sinus(96_000, 220.0, 0.4));
        p.setze_regler(FREEZE, 1.0);
        lauf(&mut p, &sinus(24_000, 220.0, 0.4));
        let y: Vec<(f32, f32)> = sinus(96_000, 220.0, 0.4).iter().enumerate().map(|(t, v)| {
            let ph = (t as f32 / 12_000.0) % 2.0;
            p.setze_regler(nr, if ph < 1.0 { ph } else { 2.0 - ph });
            p.setze_eingang(*v, *v);
            p.sample_stereo()
        }).collect();
        let k = knick(&y);
        println!("MESS fx-grain-cloud sweep of {}: largest second difference {k:.4}", NAMEN[nr - 1]);
        assert!(k < 0.08, "sweeping {} clicks: {k}", NAMEN[nr - 1]);
    }
}

#[test]
fn feedback_laeuft_nicht_weg_und_stille_bleibt_stille() {
    let mut p = lade(&[(MIX, 1.0), (SMEAR, 1.0), (FEEDBACK, 1.0), (SPACE, 1.0), (POS, 0.0), (SPRAY, 0.0), (TONE, 1.0), (PITCH, 3.0 / 7.0)]);
    let laut = lauf(&mut p, &rauschen(20 * 48_000, 0.7));
    let s = spitze(&laut);
    let nachher = lauf(&mut p, &vec![0.0f32; 60 * 48_000]);
    let rest = spitze(&nachher[59 * 48_000..]);
    println!("MESS fx-grain-cloud feedback 0.9, 20 s loud noise: peak {s:.3}; after 60 s of silence {rest:.2e}");
    assert!(laut.iter().all(|v| v.0.is_finite() && v.1.is_finite()) && s < 4.0, "peak {s}");
    assert!(rest < 1e-3, "the tail does not end: {rest}");
}

#[test]
fn unter_120_hz_mono_und_kein_gleichanteil() {
    // different noise on both sides would be mono-summed by the block; the grains pan, so the check is on the frozen cloud itself
    let x: Vec<f32> = rauschen(96_000, 0.3).iter().zip(sinus(96_000, 55.0, 0.3)).map(|(r, s)| r + s + 0.2).collect();
    let mut p = lade(&[(MIX, 1.0), (STEREO, 1.0), (SPACE, 0.5), (SPRAY, 0.6)]);
    lauf(&mut p, &x);
    p.setze_regler(FREEZE, 1.0);
    let y = lauf(&mut p, &vec![0.0f32; 4 * 48_000]);
    let n = 1 << 17;
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(n);
    let spektrum = |v: Vec<f64>| {
        let mut ein: Vec<f64> = v.iter().enumerate().map(|(i, v)| v * (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos())).collect();
        let mut aus = fft.make_output_vec();
        fft.process(&mut ein, &mut aus).unwrap();
        aus
    };
    let mitte = spektrum(y[48_000..48_000 + n].iter().map(|v| 0.5 * (v.0 + v.1) as f64).collect());
    let seite = spektrum(y[48_000..48_000 + n].iter().map(|v| 0.5 * (v.0 - v.1) as f64).collect());
    let bis = |f: f64| (f * n as f64 / SR as f64) as usize;
    let summe = |s: &[realfft::num_complex::Complex<f64>], a: usize, b: usize| s[a..b].iter().map(|c| c.norm_sqr()).sum::<f64>();
    let tief = summe(&seite, bis(20.0), bis(90.0)) / summe(&mitte, bis(20.0), bis(90.0));
    let hoch = summe(&seite, bis(1000.0), bis(5000.0)) / summe(&mitte, bis(1000.0), bis(5000.0));
    let dc = y[48_000..].iter().map(|v| v.0 as f64).sum::<f64>() / (y.len() - 48_000) as f64;
    println!("MESS fx-grain-cloud frozen cloud side/mid energy: 20..90 Hz {tief:.4}, 1..5 kHz {hoch:.3}; mean {dc:.2e}");
    assert!(tief < 0.02, "low end is wide: {tief}");
    assert!(hoch > 0.05, "the cloud has no width: {hoch}");
    assert!(dc.abs() < 1e-3, "DC {dc}");
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let k = [(SMEAR, 0.8f32), (FEEDBACK, 0.5), (SPACE, 0.8), (REVERSE, 0.5)];
    let soll = lauf(&mut lade(&k), &x);
    let mut benutzt = lade(&k);
    lauf(&mut benutzt, &x);
    benutzt.zuruecksetzen();
    for &(n, v) in &k { benutzt.setze_regler(n, v); }
    let ist = lauf(&mut benutzt, &x);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "a reset differs from a fresh load");
}

#[test]
fn ohne_allokation() {
    echtzeitpfad_ohne_allokation(&rauschen(96_000, 0.5), || lade(&[(SMEAR, 1.0), (REVERSE, 0.5)]), NAMEN.len(), |v| v);
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut ns = f64::MAX;
    for _ in 0..3 {
        let mut p = lade(&[(SMEAR, 1.0), (DENSITY, 1.0), (SIZE, 1.0), (REVERSE, 0.5)]);
        let a = std::time::Instant::now();
        let y = lauf(&mut p, &x);
        ns = ns.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
        assert!(y.iter().all(|v| v.0.is_finite()));
    }
    println!("MESS cost fx-grain-cloud: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz", ns * SR as f64 / 1e7);
}
