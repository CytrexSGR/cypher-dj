//! Press (demos/fx-press.json, built by `build_press.py`): one main knob turns a drum loop into a dense, distorted, pumping wall.
//! Pins: a stereo effect with the known knob names and no latency, the level holds over the whole travel of Press, what is below Low
//! cut stays as it was, the width cancels in mono, silence stays silence, every knob acts without a click while it is ridden.
use baukasten_dsp::lautheit::lufs_fenster;
use baukasten_dsp::{uebersetze, Programm};

mod signals;
use signals::{parallel, rauschen, rms, run_dual_mono as lauf, spitze};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-press.json");
const NAMEN: [&str; 12] = ["Press", "Mix", "Low cut", "Bite", "Tone", "Pump", "Pump rate", "Room", "Character", "Drive", "Width", "Output"];

/// every knob in the middle (Character Tape, Pump rate 1/4) except Mix: full
fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_regler(2, 1.0);
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn render(k: &[(usize, f32)], x: &[f32], bpm: f64) -> Vec<(f32, f32)> {
    let mut p = lade(k);
    p.setze_takt(0.0, bpm / 60.0 / SR as f64);
    lauf(&mut p, x)
}

/// kick on every beat, noise snare on two and four, hats on the sixteenths: a loop at about -16 dB rms
fn drums(bpm: f64, takte: usize) -> Vec<f32> {
    let beat = (SR as f64 * 60.0 / bpm).round() as usize;
    let mut x = vec![0.0f32; beat * takte];
    let n = rauschen(beat, 0.5);
    for b in 0..takte {
        let mut ph = 0.0f32;
        for i in 0..beat {
            let t = i as f32 / SR;
            ph += std::f32::consts::TAU * (50.0 + 140.0 * (-t / 0.03).exp()) / SR;
            x[b * beat + i] += 0.55 * ph.sin() * (-t / 0.1).exp();
            if b % 2 == 1 { x[b * beat + i] += 0.6 * n[i] * (-t / 0.06).exp(); }
            x[b * beat + i] += 0.35 * n[(i * 7) % beat] * (-((i % (beat / 4)) as f32) / 500.0).exp();
        }
    }
    x
}

fn db(y: &[(f32, f32)]) -> f32 { 20.0 * rms(y).max(1e-9).log10() }
fn paar(x: &[f32]) -> Vec<(f32, f32)> { x.iter().map(|&v| (v, v)).collect() }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0);
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    assert_eq!(paare.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert!(spitze(&render(&[], &vec![0.0; 48_000], 145.0)) == 0.0, "sound out of silence");
}

#[test]
fn der_pegel_haelt_ueber_den_ganzen_weg_von_press() {
    for bpm in [138.0, 156.0] {
        let x = drums(bpm, 16);
        let soll = db(&paar(&x));
        for ch in [0.0f32, 0.5, 1.0] {
            for press in [0.0f32, 0.25, 0.5, 0.75, 1.0] {
                let y = render(&[(1, press), (9, ch)], &x, bpm);
                let ist = db(&y[y.len() / 4..]);
                println!("MESS fx-press at {bpm}, character {ch}, press {press}: in {soll:.1} dB, out {ist:.1} dB, peak {:.2}", spitze(&y));
                assert!((ist - soll).abs() < 3.0, "press {press} character {ch}: {:.1} dB off", ist - soll);
                assert!(spitze(&y) <= 1.0, "press {press} character {ch} clips: {}", spitze(&y));
                let dc = y.iter().map(|v| v.0 as f64).sum::<f64>() / y.len() as f64;
                assert!(dc.abs() < 0.005, "DC {dc}");
            }
        }
    }
}

/// percussion with no kick under it, so nothing below Low cut carries the level: clap on two and four, open hat on the offbeat,
/// shaker sixteenths, scaled to `peak_db`
fn percussion(bpm: f64, takte: usize, peak_db: f32) -> Vec<f32> {
    let beat = (SR as f64 * 60.0 / bpm).round() as usize;
    let mut x = vec![0.0f32; beat * takte];
    let n = rauschen(beat, 1.0);
    for b in 0..takte {
        for i in 0..beat {
            let t = i as f32 / SR;
            let mut v = 0.0;
            if b % 2 == 1 { v += 0.8 * n[i] * (-t / 0.05).exp(); }
            if i >= beat / 2 { v += 0.4 * (n[(i * 3) % beat] - n[(i * 3 + 1) % beat]) * (-((i - beat / 2) as f32 / SR) / 0.05).exp(); }
            v += 0.25 * n[(i * 7) % beat] * (-((i % (beat / 4)) as f32) / 500.0).exp();
            x[b * beat + i] = v;
        }
    }
    let ziel = 10.0f32.powf(peak_db / 20.0) / x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    x.iter().map(|v| v * ziel).collect()
}

fn lufs(y: &[(f32, f32)], von: usize, n: usize) -> f64 {
    let (l, r): (Vec<f32>, Vec<f32>) = y.iter().copied().unzip();
    lufs_fenster(&l, &r, von, n)
}

/// the knobs of the default and of every factory preset
fn alle_einstellungen() -> Vec<(String, Vec<(usize, f32)>)> {
    let mut alle = vec![("default".to_string(), vec![(2, 1.0)])];
    let ordner = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/presets/factory/modular");
    let mut dateien: Vec<_> = std::fs::read_dir(ordner).unwrap().map(|e| e.unwrap().path())
        .filter(|p| p.file_name().unwrap().to_str().unwrap().starts_with("fx-press-")).collect();
    dateien.sort();
    assert!(dateien.len() >= 5, "presets not found");
    for d in dateien {
        let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&d).unwrap()).unwrap();
        let mut k: Vec<(usize, f32)> = j["werte"].as_object().unwrap().iter()
            .map(|(n, v)| (n[4..].parse().unwrap(), v.as_f64().unwrap() as f32)).collect();
        k.sort_by_key(|v| v.0);
        alle.push((d.file_stem().unwrap().to_str().unwrap().replace(".preset", ""), k));
    }
    alle
}

#[test]
fn percussion_ohne_kick_wird_nicht_lauter() {
    let bpm = 145.0;
    let beat = (SR as f64 * 60.0 / bpm).round() as usize;
    let mut faelle = Vec::new();
    for peak in [-6.0f32, -30.0] {
        for (name, knoepfe) in alle_einstellungen() { faelle.push((peak, name, knoepfe)); }
    }
    let fehler: Vec<String> = parallel(&faelle, |(peak, name, knoepfe)| {
        let x = percussion(bpm, 12, *peak);
        let (von, n) = (4 * beat, 8 * beat);
        let soll = lufs(&paar(&x), von, n);
        let eigen = knoepfe.iter().find(|v| v.0 == 1).map_or(0.5, |v| v.1);
        let weg: Vec<f64> = [0.0, 0.25, 0.5, 0.75, 1.0, eigen].iter().map(|&press| {
            let mut k = knoepfe.clone();
            k.push((1, press));
            lufs(&render(&k, &x, bpm), von, n) - soll
        }).collect();
        println!("MESS fx-press percussion without kick at {peak} dBFS, {name}: out-in LU at 0/.25/.5/.75/1/own {weg:.1?}");
        weg.iter().any(|d| d.abs() > 2.5).then(|| format!("{name} at {peak} dBFS: {weg:.1?}"))
    }).into_iter().flatten().collect();
    assert!(fehler.is_empty(), "not level matched:\n{}", fehler.join("\n"));
}

#[test]
fn eine_fahrt_von_press_springt_nicht() {
    let bpm = 145.0;
    let beat = (SR as f64 * 60.0 / bpm).round() as usize;
    let x = percussion(bpm, 24, -12.0);
    for (name, knoepfe) in alle_einstellungen() {
        for (von_press, nach_press) in [(0.0f32, 1.0f32), (1.0, 0.0)] {
            let mut p = lade(&knoepfe);
            p.setze_takt(0.0, bpm / 60.0 / SR as f64);
            // four beats standing, the knob ridden over one bar, then standing again
            let y: Vec<(f32, f32)> = x.iter().enumerate().map(|(i, &v)| {
                let s = ((i as f32 - 8.0 * beat as f32) / (4.0 * beat as f32)).clamp(0.0, 1.0);
                p.setze_regler(1, von_press + (nach_press - von_press) * s);
                p.setze_eingang(v, v);
                p.sample_stereo()
            }).collect();
            // loudness of every bar of the input against the same bar of the output
            let weg: Vec<f64> = (1..6).map(|t| lufs(&y, 4 * t * beat, 4 * beat) - lufs(&paar(&x), 4 * t * beat, 4 * beat)).collect();
            let groesste = weg.iter().fold(0.0f64, |m, v| m.max(v.abs()));
            println!("MESS fx-press ride {von_press} to {nach_press}, {name}: out-in LU per bar {weg:.1?}");
            assert!(groesste < 3.5, "{name}: riding Press from {von_press} to {nach_press} moves the level by {groesste:.1} LU");
        }
    }
}

#[test]
fn unter_dem_low_cut_bleibt_der_bass() {
    let x: Vec<f32> = (0..96_000).map(|i| 0.4 * (std::f32::consts::TAU * 45.0 * i as f32 / SR).sin()).collect();
    let y = render(&[(1, 1.0), (6, 1.0), (3, 0.5)], &x, 145.0);
    let d = db(&y[48_000..]) - db(&paar(&x[48_000..]));
    println!("MESS fx-press 45 Hz sine at full Press and Pump, Low cut 160 Hz: {d:.2} dB");
    assert!(d.abs() < 1.0, "the bass below the low cut changed by {d} dB");
}

#[test]
fn die_breite_faellt_in_mono_heraus() {
    let x = drums(145.0, 8);
    let mono = |w: f32| render(&[(1, 1.0), (11, w), (8, 0.0)], &x, 145.0).iter().map(|v| (v.0 + v.1, v.0 - v.1)).collect::<Vec<_>>();
    let (ohne, voll) = (mono(0.0), mono(1.0));
    let summe = ohne.iter().zip(&voll).fold(0.0f32, |m, (a, b)| m.max((a.0 - b.0).abs()));
    let seite = voll.iter().fold(0.0f32, |m, v| m.max(v.1.abs()));
    println!("MESS fx-press width 0 against 1: mono sum differs by {summe:.2e}, side peak {seite:.3}");
    assert!(summe < 1e-5, "the mono sum changes with Width");
    assert!(seite > 0.02, "Width does nothing");
}

#[test]
fn jeder_regler_wirkt_und_faehrt_ohne_knacken() {
    let x = drums(145.0, 12);
    let sprung = |y: &[(f32, f32)]| y.windows(2).fold(0.0f32, |m, w| m.max((w[1].0 - w[0].0).abs()));
    for nr in 1..=NAMEN.len() {
        let probe = |v: f32| render(&[(nr, v)], &x, 145.0);
        let (a, b) = (probe(0.0), probe(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()));
        assert!(d > 0.003, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
        let ruhig = [0.0, 0.25, 0.5, 0.75, 1.0].iter().map(|&v| sprung(&probe(v))).fold(0.0f32, f32::max);
        let mut p = lade(&[]);
        p.setze_takt(0.0, 145.0 / 60.0 / SR as f64);
        let y: Vec<(f32, f32)> = x.iter().enumerate().map(|(i, &v)| {
            p.setze_regler(nr, i as f32 / x.len() as f32);
            p.setze_eingang(v, v);
            p.sample_stereo()
        }).collect();
        println!("MESS fx-press knob {nr} ({}): difference {d:.3}, largest step ridden {:.4}, standing {ruhig:.4}", NAMEN[nr - 1], sprung(&y));
        assert!(sprung(&y) <= ruhig * 1.25 + 0.02, "knob {nr} ({}) clicks", NAMEN[nr - 1]);
    }
}
