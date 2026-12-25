//! Rumble (demos/fx-rumble.json, built by `build_rumble.py`): the tail of the Rumble Kick for any kick that already plays.
//! Pins: a stereo effect with the known knob names and no latency, Rumble at 0 leaves the input bit for bit, silence stays silence and
//! the tail ends, the tail is mono and gets out of the way of the kick, every knob acts without a click while it is ridden.
use baukasten_dsp::{uebersetze, Programm};

mod signals;
use signals::{rauschen, rms, run_dual_mono as lauf, spitze};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-rumble.json");
const NAMEN: [&str; 11] = ["Rumble", "Tone", "Rhythm", "Tail", "Room", "Dirt", "Duck", "Duck time", "Focus", "Low cut", "Dry"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    // every knob in the middle (Duck 85 %, Dry as it came) except Rhythm: flat
    p.setze_regler(3, 0.0);
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// a kick on every beat (sine falling from 200 to 50 Hz) with a noise hat on the offbeat
fn drums(bpm: f64, takte: usize) -> Vec<f32> {
    let beat = (SR as f64 * 60.0 / bpm).round() as usize;
    let mut x = vec![0.0f32; beat * takte];
    let hat = rauschen(2_400, 0.25);
    for n in 0..takte {
        let mut ph = 0.0f32;
        for i in 0..beat.min(14_400) {
            let t = i as f32 / SR;
            ph += std::f32::consts::TAU * (50.0 + 150.0 * (-t / 0.03).exp()) / SR;
            x[n * beat + i] += 0.6 * ph.sin() * (-t / 0.12).exp();
        }
        for (i, v) in hat.iter().enumerate() { x[n * beat + beat / 2 + i] += v * (-(i as f32) / 600.0).exp(); }
    }
    x
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0);
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    assert_eq!(paare.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
}

#[test]
fn rumble_null_ist_der_eingang_bit_fuer_bit() {
    let x = drums(145.0, 8);
    let y = lauf(&mut lade(&[(1, 0.0)]), &x);
    assert!(x.iter().zip(&y).all(|(a, b)| *a == b.0 && *a == b.1), "Rumble 0 with Dry in the middle changes the signal");
}

#[test]
fn stille_bleibt_stille_und_der_schwanz_endet() {
    let y = lauf(&mut lade(&[]), &vec![0.0; 48_000]);
    assert!(spitze(&y) == 0.0, "sound out of silence");
    let mut x = drums(145.0, 4);
    x.extend(std::iter::repeat(0.0).take(48_000 * 7));
    let y = lauf(&mut lade(&[(1, 1.0), (4, 1.0), (5, 1.0), (6, 1.0), (7, 0.0), (11, 0.5)]), &x);
    let rest = spitze(&y[y.len() - 48_000..]);
    println!("MESS fx-rumble 6 s after the input stopped, longest tail: peak {rest:.2e}");
    assert!(rest < 1e-3, "the tail does not end: {rest}");
}

#[test]
fn der_schwanz_ist_mono_tief_und_weicht_dem_kick() {
    for bpm in [128.0, 140.0, 155.0] {
        let beat = (SR as f64 * 60.0 / bpm).round() as usize;
        let x = drums(bpm, 12);
        let y = lauf(&mut lade(&[]), &x);
        let t: Vec<(f32, f32)> = y.iter().zip(&x).map(|(o, i)| (o.0 - i, o.1 - i)).collect();
        assert!(t.iter().all(|v| v.0 == v.1), "the added tail is mono");
        let teil = |a: usize, b: usize| (6..12).map(|n| rms(&t[n * beat + a..n * beat + b])).sum::<f32>() / 6.0;
        // the tail swells back after the kick (the pump): under the kick against the last eighth before the next one
        let (unter, zwischen) = (teil(200, beat / 8), teil(3 * beat / 4, 7 * beat / 8));
        let db = |v: f32| 20.0 * v.max(1e-9).log10();
        println!("MESS fx-rumble at {bpm}: tail under the kick {:.1} dB, between {:.1} dB, peak out {:.3}", db(unter), db(zwischen), spitze(&y));
        assert!(db(zwischen) > -40.0, "no tail to hear");
        assert!(db(unter) < db(zwischen) - 8.0, "the tail is not ducked");
        assert!(spitze(&y) <= 1.0, "clips");
    }
}

fn db(v: f32) -> f32 { 20.0 * v.max(1e-9).log10() }

/// what the effect adds to the input, left channel
fn zusatz(k: &[(usize, f32)], x: &[f32], bpm: f64) -> Vec<(f32, f32)> {
    let mut p = lade(k);
    p.setze_takt(0.0, bpm / 60.0 / SR as f64);
    lauf(&mut p, x).iter().zip(x).map(|(o, i)| (o.0 - i, o.1 - i)).collect()
}

fn preset(name: &str) -> Vec<(usize, f32)> {
    let pfad = format!("{}/../../ui/presets/factory/modular/fx-rumble-{name}.preset.json", env!("CARGO_MANIFEST_DIR"));
    let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(pfad).unwrap()).unwrap();
    j["werte"].as_object().unwrap().iter().map(|(n, v)| (n[4..].parse().unwrap(), v.as_f64().unwrap() as f32)).collect()
}

#[test]
fn der_schwanz_folgt_dem_pegel_der_kick() {
    let bpm = 145.0;
    let beat = (SR as f64 * 60.0 / bpm).round() as usize;
    let x = drums(bpm, 16);
    for (name, k) in [("default", vec![]), ("peak", preset("peak")), ("dark-roll", preset("dark-roll")), ("dub-room", preset("dub-room"))] {
        // tail against the kick that feeds it, over the last eight beats, for the same kick at four input levels
        let verhaeltnis: Vec<f32> = [6.0f32, 0.0, -12.0, -24.0].iter().map(|&g| {
            let leise: Vec<f32> = x.iter().map(|v| v * 10.0f32.powf(g / 20.0)).collect();
            let t = zusatz(&k, &leise, bpm);
            db(rms(&t[8 * beat..])) - db(rms(&leise[8 * beat..].iter().map(|&v| (v, v)).collect::<Vec<_>>()))
        }).collect();
        println!("MESS fx-rumble {name}: tail against kick at input +6/0/-12/-24 dB: {verhaeltnis:.1?}");
        let (tief, hoch) = verhaeltnis.iter().fold((f32::MAX, f32::MIN), |(a, b), &v| (a.min(v), b.max(v)));
        assert!(hoch - tief < 3.0, "{name}: the tail does not follow the kick level: {verhaeltnis:.1?}");
        assert!(tief > -18.0 && hoch < 3.0, "{name}: tail too quiet or louder than the kick: {verhaeltnis:.1?}");
    }
}

#[test]
fn leises_brummen_wird_nicht_angehoben() {
    let bpm = 145.0;
    let beat = (SR as f64 * 60.0 / bpm).round() as usize;
    let brumm = |n: usize| -> Vec<f32> { (0..n).map(|i| 10.0f32.powf(-50.0 / 20.0) * (std::f32::consts::TAU * 50.0 * i as f32 / SR).sin()).collect() };
    let leise = db(10.0f32.powf(-50.0 / 20.0) / std::f32::consts::SQRT_2);
    for (name, k) in [("default", vec![]), ("peak", preset("peak"))] {
        // hum alone
        let x = brumm(8 * 48_000);
        let nur = db(rms(&zusatz(&k, &x, bpm)[4 * 48_000..]));
        // a break: eight beats of kick, then only the hum for eight seconds
        let mut y = drums(bpm, 8);
        let ab = y.len();
        y.extend(brumm(8 * 48_000));
        assert_eq!(ab, 8 * beat);
        let spaet = db(rms(&zusatz(&k, &y, bpm)[ab + 5 * 48_000..]));
        println!("MESS fx-rumble {name}: -50 dBFS hum ({leise:.1} dB rms) gets {nur:.1} dB added alone, {spaet:.1} dB in a break");
        assert!(nur < leise, "{name}: hum alone is lifted: {nur:.1} dB added to {leise:.1} dB");
        assert!(spaet < leise, "{name}: hum in a break is lifted: {spaet:.1} dB added to {leise:.1} dB");
    }
}

#[test]
fn jeder_regler_wirkt_und_faehrt_ohne_knacken() {
    let x = drums(145.0, 12);
    let sprung = |y: &[(f32, f32)]| y.windows(2).fold(0.0f32, |m, w| m.max((w[1].0 - w[0].0).abs()));
    for nr in 1..=NAMEN.len() {
        let probe = |v: f32| {
            let mut p = lade(&[(nr, v)]);
            p.setze_takt(0.0, 145.0 / 60.0 / SR as f64);
            lauf(&mut p, &x)
        };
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
        println!("MESS fx-rumble knob {nr} ({}): difference {d:.3}, largest step ridden {:.4}, standing {ruhig:.4}", NAMEN[nr - 1], sprung(&y));
        assert!(sprung(&y) <= ruhig * 1.25 + 0.01, "knob {nr} ({}) clicks", NAMEN[nr - 1]);
    }
}
