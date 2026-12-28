//! Guitar amplifier device (demos/fx-amp.json), built by `build_amp.py`. Pins: nine knobs, silence in gives (practically) silence out, at
//! full Gain the non-harmonic part of a 3011 Hz tone stays 50 dB under the tone, a loud input never leaves above -1 dBFS and carries no DC
//! (at both ends of every knob and with all knobs full), and the stage may sleep. 3011 Hz, not 3000: at 48 kHz every alias of 3000 Hz
//! falls on a harmonic and could not be told from it.
use baukasten_dsp::{ruhe::pruefe, uebersetze, Programm};
use std::f64::consts::TAU;

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-amp.json");
const NAMEN: [&str; 9] = ["Gain", "Tight", "Bass", "Middle", "Treble", "Sag", "Cabinet", "Room", "Output"];
const MITTE: [f32; 9] = [0.5, 0.5, 0.5, 0.5, 0.5, 0.3, 1.0, 0.3, 0.5];

fn lade(k: [f32; 9]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for (i, v) in k.iter().enumerate() { p.setze_regler(i + 1, *v); }
    p
}

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect()
}

fn sinus(f: f64, a: f64, n: usize) -> Vec<f32> { (0..n).map(|i| (a * (TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

#[test]
fn the_nine_knobs() {
    let j: serde_json::Value = serde_json::from_str(GRAPH).unwrap();
    for (i, n) in NAMEN.iter().enumerate() { assert_eq!(j["regler_namen"][(i + 1).to_string()], *n); }
    assert_eq!(j["regler_namen"].as_object().unwrap().len(), 9);
}

#[test]
fn silence_in_silence_out() {
    let mut k = MITTE;
    (k[0], k[7]) = (1.0, 1.0);
    let y = lauf(&mut lade(k), &vec![0.0; 2 * SR as usize]);
    let max = y.iter().fold(0.0f32, |m, (l, r)| m.max(l.abs()).max(r.abs()));
    let tail = y[SR as usize..].iter().fold(0.0f32, |m, (l, r)| m.max(l.abs()).max(r.abs()));
    assert!(max == 0.0 && tail == 0.0, "start {max:e}, tail {tail:e}");
}

#[test]
fn loud_input_stays_under_the_ceiling_without_dc() {
    let mut x = sinus(82.4, 1.0, SR as usize);
    x.extend(sinus(1000.0, 1.0, SR as usize));
    x.extend((0..SR as usize).map(|i| if (i / 220) % 2 == 0 { 1.0 } else { -1.0 }));
    let mut sets = vec![MITTE, [1.0; 9], [1.0, 0.0, 1.0, 1.0, 1.0, 0.0, 0.5, 1.0, 1.0]];
    for nr in 0..9 { for v in [0.0, 1.0] { let mut k = MITTE; k[nr] = v; sets.push(k); } }
    for k in sets {
        let y = lauf(&mut lade(k), &x);
        let peak = y.iter().fold(0.0f32, |m, (l, r)| m.max(l.abs()).max(r.abs()));
        assert!(peak.is_finite() && peak <= 0.892, "{k:?}: peak {peak}");
        let dc = y[SR as usize / 2..SR as usize].iter().map(|v| v.0 as f64).sum::<f64>() / (SR as f64 / 2.0);
        assert!(dc.abs() < 0.003, "{k:?}: DC {dc}");
    }
}

/// a mean-free, band-limited sawtooth (`width` None) or pulse of that duty cycle, peak 1
fn band_limited(f: f64, width: Option<f64>) -> Vec<f32> {
    let x: Vec<f64> = (0..2 * SR as usize).map(|i| {
        let t = TAU * f * i as f64 / SR as f64;
        (1..=(20_000.0 / f) as usize).map(|h| h as f64).map(|h| match width {
            None => (h * t).sin() / h,
            Some(d) => 2.0 * (h * d * std::f64::consts::PI).sin() * (h * t).cos() / h,
        }).sum()
    }).collect();
    let max = x.iter().fold(0.0f64, |m, v| m.max(v.abs()));
    x.iter().map(|v| (v / max) as f32).collect()
}

fn factory_presets() -> Vec<(String, [f32; 9])> {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/presets/factory/modular");
    let mut out: Vec<(String, [f32; 9])> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path())
        .filter(|p| p.file_name().unwrap().to_str().unwrap().starts_with("fx-amp-"))
        .map(|p| {
            let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
            let k = std::array::from_fn(|i| j["werte"][format!("knob{}", i + 1)].as_f64().unwrap() as f32);
            (j["name"].as_str().unwrap().to_string(), k)
        }).collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// A sawtooth or a narrow pulse has one half wave taller than the other: the soft ceiling takes more off that side and leaves an offset,
/// unless the offset is removed behind it.
#[test]
fn lopsided_waves_leave_without_dc() {
    let mut sets = factory_presets();
    assert_eq!(sets.len(), 8);
    sets.push(("full gain, Output +12".into(), [1.0, 0.5, 0.5, 0.5, 0.5, 0.0, 1.0, 0.0, 1.0]));
    sets.push(("the same without cabinet".into(), [1.0, 0.0, 1.0, 0.5, 0.5, 0.0, 0.0, 0.0, 1.0]));
    sets.push(("all knobs full".into(), [1.0; 9]));
    let mut signals = vec![];
    for f in [55.0, 82.4, 220.0, 1000.0] {
        signals.push((format!("saw {f}"), band_limited(f, None)));
        signals.push((format!("pulse {f}"), band_limited(f, Some(0.15))));
    }
    // one thread per setting: 24 runs of two seconds each
    let faults: Vec<String> = std::thread::scope(|scope| {
        let signals = &signals;
        let threads: Vec<_> = sets.iter().map(|(name, k)| scope.spawn(move || {
            let mut faults = vec![];
            for (signal, x) in signals {
                for level in [0.25f32, 1.0, 4.0] {
                    let x: Vec<f32> = x.iter().map(|v| v * level).collect();
                    let y = lauf(&mut lade(*k), &x);
                    let peak = y.iter().fold(0.0f32, |m, (l, r)| m.max(l.abs()).max(r.abs()));
                    // the second second, long after the offset was found
                    let n = SR as usize;
                    let dc = y[n..].iter().map(|v| v.0 as f64).sum::<f64>() / n as f64;
                    if peak > 0.892 || dc.abs() >= 0.003 { faults.push(format!("{name}, {signal} x{level}: DC {dc:+.4}, peak {peak:.3}")); }
                }
            }
            faults
        })).collect();
        threads.into_iter().flat_map(|t| t.join().unwrap()).collect()
    });
    assert!(faults.is_empty(), "{} faults:\n{}", faults.len(), faults.join("\n"));
}

/// amplitude at `f` Hz over `y` under a four term Blackman-Harris window (side lobes under -92 dB)
fn amplitude(y: &[f64], f: f64) -> f64 {
    let n = y.len() as f64;
    let (mut s, mut c) = (0.0, 0.0);
    for (i, v) in y.iter().enumerate() {
        let t = TAU * i as f64 / n;
        let w = 0.35875 - 0.48829 * t.cos() + 0.14128 * (2.0 * t).cos() - 0.01168 * (3.0 * t).cos();
        let (si, co) = (TAU * f * i as f64 / SR as f64).sin_cos();
        s += w * v * si;
        c += w * v * co;
    }
    s.hypot(c)
}

/// The strongest non-harmonic lines of a clipped 3011 Hz tone at 48 kHz sit where the harmonics fold back: at the base rate
/// (|h f - 48000 m|) or at the four times rate of the stages (|h f - 192000 m|).
#[test]
fn aliases_stay_50_db_under_the_tone() {
    let f = 3011.0f64;
    let mut orte: Vec<f64> = vec![];
    for h in 8..90 {
        for r in [48_000.0, 192_000.0] {
            let g = h as f64 * f;
            let a = (g - r * (g / r).round()).abs();
            if a > 30.0 && a < 23_990.0 && (1..8).all(|i| (a - i as f64 * f).abs() > 60.0) { orte.push(a); }
        }
    }
    for cab in [0.0, 0.5, 1.0] {
        for treble in [0.5, 1.0] {
            for tight in [0.0, 1.0] {
                let y = lauf(&mut lade([1.0, tight, 0.5, 0.5, treble, 0.0, cab, 0.0, 0.5]), &sinus(f, 0.9, 2 * SR as usize));
                let y: Vec<f64> = y[SR as usize..][..16_384].iter().map(|v| v.0 as f64).collect();
                let ton = amplitude(&y, f);
                let (db, wo) = orte.iter().map(|&a| (20.0 * (amplitude(&y, a) / ton).max(1e-12).log10(), a))
                    .fold((-240.0, 0.0), |m, v| if v.0 > m.0 { v } else { m });
                assert!(db <= -50.0, "cab {cab} treble {treble} tight {tight}: {db:.1} dB at {wo:.0} Hz");
            }
        }
    }
}

#[test]
fn the_stage_may_sleep() {
    let u = pruefe(GRAPH, SR);
    assert!(u.tauglich, "{}", u.grund);
}

/// cost of one instance: `cargo test --release -p baukasten_dsp --test fx_amp -- --ignored --nocapture`
#[test]
#[ignore]
fn cost_of_one_instance() {
    let mut p = lade(MITTE);
    let x = sinus(110.0, 0.5, 256);
    let mut t: Vec<f64> = (0..4000).map(|_| {
        let s = std::time::Instant::now();
        std::hint::black_box(lauf(&mut p, &x));
        s.elapsed().as_secs_f64()
    }).collect();
    t.sort_by(f64::total_cmp);
    let block = 256.0 / SR as f64;
    println!("fx-amp 256 samples: p50 {:.2} %, p99 {:.2} %", 100.0 * t[2000] / block, 100.0 * t[3960] / block);
}
