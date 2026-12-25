//! Chord Resonator device (demos/fx-chord-resonator.json), built by `build_chord_resonator.py`: five tuned resonators per chord.
//! Measured here: every resonator is in tune for roots, octaves and chords, Decay sets the ring, Mix 0 is the input bit for bit,
//! every knob acts, riding knobs does not click, the extremes stay bounded and ring out, the low end is mono, no allocation.
use baukasten_dsp::{uebersetze, Programm};
use realfft::RealFftPlanner;

mod alloc_counter;
use alloc_counter::echtzeitpfad_ohne_allokation;
mod signals;
use signals::{rauschen, rms, run_dual_mono as lauf, spitze};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-chord-resonator.json");
const PANEL: &str = include_str!("../paneele/fx-chord-resonator.json");
const NAMEN: [&str; 12] = ["Root", "Chord", "Decay", "Mix", "Brightness", "Spread", "Inharmonic", "Movement", "Inversion",
                           "Excite HP", "Duck", "Octave"];

const ROOT: usize = 1;
const CHORD: usize = 2;
const DECAY: usize = 3;
const MIX: usize = 4;
const BRIGHT: usize = 5;
const SPREAD: usize = 6;
const INHARM: usize = 7;
const MOVE: usize = 8;
const INVERSION: usize = 9;
const EXCITE: usize = 10;
const DUCK: usize = 11;
const OCTAVE: usize = 12;

const AKKORDE: [[i32; 5]; 8] = [[0, 7, 12, 15, 19], [0, 7, 10, 15, 19], [0, 7, 10, 14, 15], [0, 7, 12, 17, 19], [0, 7, 12, 16, 19],
                                [0, 7, 14, 19, 26], [0, 0, 12, 12, 24], [0, 1, 7, 12, 13]];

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

/// Short noise bursts eight times a second: percussion.
fn schlaege(n: usize) -> Vec<f32> {
    let r = rauschen(n, 0.5);
    (0..n).map(|t| r[t] * (-((t % 6000) as f32) / 240.0).exp()).collect()
}

fn unterschied(a: &[(f32, f32)], b: &[(f32, f32)]) -> f32 {
    a.iter().zip(b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()))
}

fn knick(x: &[(f32, f32)]) -> f32 {
    x.windows(3).map(|w| (w[2].0 - 2.0 * w[1].0 + w[0].0).abs().max((w[2].1 - 2.0 * w[1].1 + w[0].1).abs())).fold(0.0, f32::max)
}

/// Power spectrum of the mono sum, 2^18 points, Hann.
fn spektrum(y: &[(f32, f32)]) -> Vec<f64> {
    let n = 1 << 18;
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(n);
    let mut ein: Vec<f64> = (0..n).map(|i| if i < y.len() { 0.5 * (y[i].0 + y[i].1) as f64 * (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / y.len().min(n) as f64).cos()) } else { 0.0 }).collect();
    let mut aus = fft.make_output_vec();
    fft.process(&mut ein, &mut aus).unwrap();
    aus.iter().map(|c| c.norm_sqr()).collect()
}

/// The peak next to `soll` Hz (within a quarter tone), in cent off.
fn cent_neben(p: &[f64], soll: f64) -> f64 {
    let n = (p.len() - 1) * 2;
    let bin = |f: f64| f * n as f64 / SR as f64;
    let (a, b) = (bin(soll * (-0.5f64 / 12.0).exp2()) as usize, bin(soll * (0.5f64 / 12.0).exp2()).ceil() as usize);
    let k = (a..=b).max_by(|&i, &j| p[i].total_cmp(&p[j])).unwrap();
    let (x, y, z) = (p[k - 1].max(1e-30).ln(), p[k].max(1e-30).ln(), p[k + 1].max(1e-30).ln());
    let f = (k as f64 + 0.5 * (x - z) / (x - 2.0 * y + z)) * SR as f64 / n as f64;
    1200.0 * (f / soll).log2()
}

#[test]
fn grundpruefung_und_panel() {
    let p = neu();
    assert!(p.hat_eingang());
    assert_eq!(p.latenz(), 0);
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    assert_eq!(paare.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert!(p.regler_vorgaben().iter().all(|v| *v == 0.5), "an effect graph keeps the 0.5 fill; the panel carries the start");
    let mut nummern: Vec<usize> = panel_start().iter().map(|k| k.0).collect();
    nummern.sort_unstable();
    assert_eq!(nummern, (1..=NAMEN.len()).collect::<Vec<_>>(), "every knob has one control");
}

#[test]
fn jeder_resonator_ist_gestimmt() {
    let mut schlimmst = 0.0f64;
    let c2 = 440.0 * (-33.0f64 / 12.0).exp2();
    // every chord on three roots over the three octaves, decay long, no movement, spread tight
    for akkord in 0..8 {
        for (wurzel, oktave) in [(0u32, 0u32), (9, 1), (5, 2), (11, 2)] {
            let k = [(CHORD, akkord as f32 / 7.0), (ROOT, wurzel as f32 / 11.0), (OCTAVE, oktave as f32 / 2.0), (DECAY, 1.0),
                     (MOVE, 0.0), (SPREAD, 0.0), (MIX, 1.0), (BRIGHT, 1.0), (EXCITE, 0.0), (DUCK, 0.0), (INHARM, 0.0)];
            let mut x = vec![0.0f32; 96_000];
            x[10] = 0.8;
            let y = lauf(&mut lade(&k), &x);
            let p = spektrum(&y[20..]);
            for (stimme, st) in AKKORDE[akkord].iter().enumerate() {
                let soll = c2 * ((wurzel + 12 * oktave) as f64 + *st as f64).exp2_12();
                let c = cent_neben(&p, soll);
                if c.abs() > schlimmst.abs() { schlimmst = c; }
                assert!(c.abs() < 3.0, "chord {akkord} root {wurzel} octave {oktave} voice {stimme} ({soll:.1} Hz): {c:.2} cent");
            }
        }
    }
    println!("MESS fx-chord-resonator tuning over 8 chords and 4 roots: worst {schlimmst:.2} cent");
}

trait Halbton {
    fn exp2_12(self) -> f64;
}
impl Halbton for f64 {
    fn exp2_12(self) -> f64 { (self / 12.0).exp2() }
}

/// Seconds the root resonance (110 Hz here: one low voice stands alone below the others) takes to fall by 30 dB after a click.
fn abklingzeit(decay: f32, hell: f32) -> f32 {
    let mut x = vec![0.0f32; 8 * 48_000];
    x[0] = 0.9;
    let y = lauf(&mut lade(&[(DECAY, decay), (BRIGHT, hell), (MIX, 1.0), (MOVE, 0.0), (DUCK, 0.0), (EXCITE, 0.0),
                             (OCTAVE, 0.0), (SPREAD, 0.0), (ROOT, 9.0 / 11.0)]), &x);
    // the energy at the fundamental in blocks of 50 ms
    let block: Vec<f32> = y.chunks(2400).map(|c| {
        let (mut re, mut im) = (0.0f64, 0.0f64);
        for (i, v) in c.iter().enumerate() {
            let w = 2.0 * std::f64::consts::PI * 110.0 * i as f64 / SR as f64;
            re += v.0 as f64 * w.cos();
            im += v.0 as f64 * w.sin();
        }
        (re * re + im * im).sqrt() as f32
    }).collect();
    let start = block[1];
    block.iter().skip(1).position(|v| *v < start * 0.0316).map_or(8.0, |k| k as f32 * 0.05)
}

#[test]
fn decay_stellt_das_klingen() {
    // 30 dB is half of T60: 0.05, 0.29, 1.2 and 8 s on the knob (the last one stops at the block's feedback limit, about 12 s at 110 Hz)
    let zeiten: Vec<f32> = [0.0f32, 0.35, 0.625, 1.0].iter().map(|d| abklingzeit(*d, 0.55)).collect();
    println!("MESS fx-chord-resonator root at 110 Hz, time to -30 dB at decay 0, 0.35, 0.625, 1: {zeiten:?} s");
    assert!(zeiten[0] <= 0.1, "{zeiten:?}");
    assert!((zeiten[2] - 0.6).abs() < 0.2, "1.2 s on the knob: {zeiten:?}");
    assert!(zeiten[3] > 3.0, "{zeiten:?}");
    let dunkel_hell = (abklingzeit(0.625, 0.0), abklingzeit(0.625, 1.0));
    println!("MESS fx-chord-resonator the same decay dark and bright: {dunkel_hell:?} s");
    assert!(dunkel_hell.0 > 0.35 && dunkel_hell.0 < 0.85 && dunkel_hell.1 > 0.35 && dunkel_hell.1 < 0.85, "{dunkel_hell:?}");
}

#[test]
fn mix_null_ist_der_eingang_bit_fuer_bit() {
    let x = schlaege(48_000);
    let y = lauf(&mut lade(&[(MIX, 0.0), (DUCK, 1.0), (DECAY, 1.0)]), &x);
    assert!(y.iter().zip(&x).all(|(a, b)| a.0 == *b && a.1 == *b));
}

#[test]
fn jeder_regler_wirkt() {
    let x = schlaege(2 * 48_000);
    for nr in 1..=NAMEN.len() {
        let probe = |v: f32| lauf(&mut lade(&[(MIX, 0.8), (nr, v)]), &x);
        let d = unterschied(&probe(0.0), &probe(1.0));
        println!("MESS fx-chord-resonator knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.005, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
}

#[test]
fn pegel_bleibt_ueber_decay_und_tonhoehe_beisammen() {
    let x = schlaege(4 * 48_000);
    let trocken = 20.0 * x.iter().map(|v| v * v).sum::<f32>().sqrt().log10() - 10.0 * (x.len() as f32).log10();
    let mut zahlen = Vec::new();
    for d in [0.0f32, 0.3, 0.625, 1.0] {
        for o in [0.0f32, 0.5, 1.0] {
            for i in [0.0f32, 1.0] {
                let y = lauf(&mut lade(&[(DECAY, d), (OCTAVE, o), (INHARM, i), (MIX, 1.0), (DUCK, 0.0)]), &x);
                let db = 20.0 * rms(&y[48_000..]).max(1e-9).log10();
                zahlen.push((d, o, i, db - trocken, spitze(&y)));
            }
        }
    }
    for z in &zahlen {
        println!("MESS fx-chord-resonator wet against dry: decay {} octave {} inharmonic {}: {:+.1} dB, peak {:.2}", z.0, z.1, z.2, z.3, z.4);
    }
    assert!(zahlen.iter().all(|z| z.3 > -20.0 && z.3 < 9.0), "a setting falls out of the range");
    assert!(zahlen.iter().all(|z| z.4 < 2.0));
}

#[test]
fn schnell_gedrehte_regler_knacken_nicht() {
    let x: Vec<f32> = (0..96_000).map(|t| 0.3 * (2.0 * std::f32::consts::PI * 220.0 * t as f32 / SR).sin()).collect();
    for nr in [DECAY, MIX, BRIGHT, INHARM, MOVE, EXCITE, DUCK] {
        let mut p = lade(&[(MIX, 1.0)]);
        lauf(&mut p, &x);
        let y: Vec<(f32, f32)> = x.iter().enumerate().map(|(t, v)| {
            let ph = (t as f32 / 12_000.0) % 2.0;
            p.setze_regler(nr, if ph < 1.0 { ph } else { 2.0 - ph });
            p.setze_eingang(*v, *v);
            p.sample_stereo()
        }).collect();
        let k = knick(&y);
        println!("MESS fx-chord-resonator sweep of {}: largest second difference {k:.4}", NAMEN[nr - 1]);
        assert!(k < 0.25, "sweeping {} clicks: {k}", NAMEN[nr - 1]);
    }
}

#[test]
fn die_extreme_bleiben_endlich_und_klingen_aus() {
    let k = [(DECAY, 1.0), (BRIGHT, 1.0), (MIX, 1.0), (MOVE, 1.0), (DUCK, 0.0), (EXCITE, 0.0), (INHARM, 0.5)];
    let mut p = lade(&k);
    let laut = lauf(&mut p, &rauschen(20 * 48_000, 0.9));
    let s = spitze(&laut);
    let nach = lauf(&mut p, &vec![0.0f32; 30 * 48_000]);
    let rest = spitze(&nach[29 * 48_000..]);
    println!("MESS fx-chord-resonator loud noise at the longest decay: peak {s:.3}; after 30 s of silence {rest:.2e}");
    assert!(s <= 2.0 && rest < 1e-4);
    assert!(lauf(&mut lade(&k), &vec![0.0f32; 48_000]).iter().all(|v| v.0.abs() < 1e-9 && v.1.abs() < 1e-9), "silence in gives silence out");
}

#[test]
fn unter_120_hz_mono_und_kein_gleichanteil() {
    let x: Vec<f32> = rauschen(4 * 48_000, 0.4).iter().map(|v| v + 0.1).collect();
    let y = lauf(&mut lade(&[(OCTAVE, 0.0), (ROOT, 0.0), (MIX, 1.0), (EXCITE, 0.0), (MOVE, 1.0), (DUCK, 0.0)]), &x);
    let seite: Vec<(f32, f32)> = y[48_000..].iter().map(|v| (0.5 * (v.0 - v.1), 0.5 * (v.0 - v.1))).collect();
    let (s, m) = (spektrum(&seite), spektrum(&y[48_000..]));
    let n = (m.len() - 1) * 2;
    let bis = |f: f64| (f * n as f64 / SR as f64) as usize;
    let tief = s[bis(20.0)..bis(90.0)].iter().sum::<f64>() / m[bis(20.0)..bis(90.0)].iter().sum::<f64>();
    let hoch = s[bis(300.0)..bis(3000.0)].iter().sum::<f64>() / m[bis(300.0)..bis(3000.0)].iter().sum::<f64>();
    // below 120 Hz the input passes, its offset of 0.1 with it: the device itself adds none
    let dc = y[48_000..].iter().zip(&x[48_000..]).map(|(v, i)| (v.0 - i) as f64).sum::<f64>() / (y.len() - 48_000) as f64;
    println!("MESS fx-chord-resonator side/mid energy: 20..90 Hz {tief:.4}, 300..3000 Hz {hoch:.3}; mean against the input {dc:.2e}");
    assert!(tief < 0.02 && hoch > 0.05 && dc.abs() < 2e-3);
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = schlaege(48_000);
    let soll = lauf(&mut lade(&[(MOVE, 1.0), (INHARM, 0.5)]), &x);
    let mut benutzt = lade(&[(MOVE, 1.0), (INHARM, 0.5)]);
    lauf(&mut benutzt, &x);
    benutzt.zuruecksetzen();
    for (n, v) in panel_start() { benutzt.setze_regler(n, v); }
    benutzt.setze_regler(MOVE, 1.0);
    benutzt.setze_regler(INHARM, 0.5);
    let ist = lauf(&mut benutzt, &x);
    let erste = soll.iter().zip(&ist).position(|(s, i)| s.0.to_bits() != i.0.to_bits() || s.1.to_bits() != i.1.to_bits());
    assert!(erste.is_none(), "a reset differs from a fresh load from sample {erste:?} on, largest difference {}", unterschied(&soll, &ist));
}

#[test]
fn ohne_allokation() {
    echtzeitpfad_ohne_allokation(&rauschen(96_000, 0.5), || lade(&[(INHARM, 0.5)]), NAMEN.len(), |v| v);
}

#[test]
fn kosten_bei_48_khz() {
    let x = schlaege(96_000);
    let mut ns = f64::MAX;
    for _ in 0..3 {
        let mut p = lade(&[(INHARM, 0.5), (DECAY, 1.0)]);
        let a = std::time::Instant::now();
        let y = lauf(&mut p, &x);
        ns = ns.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
        assert!(y.iter().all(|v| v.0.is_finite()));
    }
    println!("MESS cost fx-chord-resonator: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz", ns * SR as f64 / 1e7);
}
