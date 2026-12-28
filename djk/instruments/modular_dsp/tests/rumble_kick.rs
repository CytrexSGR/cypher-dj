//! Rumble Kick (demos/rumble-kick.json, built by `build_rumble.py`): one voice that plays the kick and its own rolling tail.
//! Pins: an instrument with the known knob names, mono, silence without a note and after the tail, every knob acts, no click while a
//! knob is ridden, the pitch is the Tune knob or the played note, the tail keeps its rhythm on the beat at two tempi and gets out of
//! the way of the kick, no DC.
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/rumble-kick.json");
const NAMEN: [&str; 25] = ["Tune", "Decay", "Drive", "Tone", "Rumble", "Rumble tone", "Rhythm", "Punch", "Click", "Tok", "Tok pitch",
    "Punch time", "Fall", "Fall time", "Mid", "Grit", "Sub", "Room", "Tail", "Dirt", "Duck", "Duck time", "Follow note", "Level", "Velocity"];
const RUMBLE: usize = 5;
const RHYTHM: usize = 7;
const PUNCH: usize = 8;
const FALL: usize = 13;
const FOLLOW: usize = 23;
const DECAY: usize = 2;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// `takte` beats of a kick on every beat at `bpm`; `fahre` sets a knob along the render (position 0..1)
fn spiele(p: &mut Programm, bpm: f64, takte: usize, note: u8, fahre: Option<usize>) -> Vec<(f32, f32)> {
    let beat = (SR as f64 * 60.0 / bpm).round() as usize;
    p.setze_takt(0.0, 1.0 / beat as f64);
    let gesamt = beat * takte;
    let mut aus = Vec::with_capacity(gesamt);
    for i in 0..gesamt {
        if let Some(nr) = fahre { p.setze_regler(nr, i as f32 / gesamt as f32); }
        if i % beat == 0 { p.note_an(note, 0.8); }
        if i % beat == beat / 4 { p.note_aus(note); }
        aus.push(p.sample_stereo());
    }
    aus
}

fn rms(x: &[(f32, f32)]) -> f32 { (x.iter().map(|v| v.0 * v.0).sum::<f32>() / x.len().max(1) as f32).sqrt() }
fn db(x: f32) -> f32 { 20.0 * x.max(1e-9).log10() }
fn spitze(x: &[(f32, f32)]) -> f32 { x.iter().fold(0.0, |m, v| m.max(v.0.abs()).max(v.1.abs())) }
fn groesster_sprung(x: &[(f32, f32)]) -> f32 { x.windows(2).fold(0.0, |m, w| m.max((w[1].0 - w[0].0).abs())) }

/// the tail alone: the render with the Rumble knob where it is, minus the render with Rumble at 0 (the kick path does not read it)
fn schwanz(bpm: f64, k: &[(usize, f32)]) -> Vec<(f32, f32)> {
    let mit = spiele(&mut lade(k), bpm, 8, 36, None);
    let mut ohne_k = k.to_vec();
    ohne_k.push((RUMBLE, 0.0));
    let ohne = spiele(&mut lade(&ohne_k), bpm, 8, 36, None);
    mit.iter().zip(&ohne).map(|(a, b)| (a.0 - b.0, a.1 - b.1)).collect()
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(!p.hat_eingang(), "an instrument");
    assert_eq!(p.latenz(), 0);
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    assert_eq!(paare.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    let y = spiele(&mut lade(&[]), 145.0, 8, 36, None);
    println!("MESS rumble-kick defaults at 145: peak {:.3}, rms {:.1} dB", spitze(&y), db(rms(&y)));
    assert!(spitze(&y) <= 0.708, "peak above -3 dBFS: {}", spitze(&y));
    assert!(db(rms(&y)) > -40.0, "too quiet");
    assert!(y.iter().all(|v| v.0 == v.1), "one mono voice");
    let dc = y.iter().map(|v| v.0 as f64).sum::<f64>() / y.len() as f64;
    assert!(dc.abs() < 0.003, "DC {dc}");
}

#[test]
fn still_ohne_note_und_nach_dem_schwanz() {
    let mut p = lade(&[]);
    p.setze_takt(0.0, 145.0 / 60.0 / SR as f64);
    assert!((0..48_000).all(|_| p.sample_stereo() == (0.0, 0.0)), "sound without a note");
    // every tail knob at its longest: after one kick the sound ends
    let mut p = lade(&[(19, 1.0), (18, 1.0), (20, 1.0), (RUMBLE, 1.0), (DECAY, 1.0), (21, 0.0)]);
    p.setze_takt(0.0, 145.0 / 60.0 / SR as f64);
    p.note_an(36, 0.9);
    for i in 0..48_000 * 8 {
        if i == 12_000 { p.note_aus(36); }
        p.sample_stereo();
    }
    let rest: Vec<(f32, f32)> = (0..48_000).map(|_| p.sample_stereo()).collect();
    println!("MESS rumble-kick 8 s after one kick, longest tail: peak {:.2e}", spitze(&rest));
    assert!(spitze(&rest) < 1e-3, "the tail does not end: {}", spitze(&rest));
}

#[test]
fn jeder_regler_wirkt_und_faehrt_ohne_knacken() {
    // the note is C2, not the G1 of the Tune middle, so that Follow note is audible
    for nr in 1..=NAMEN.len() {
        let probe = |v: f32| spiele(&mut lade(&[(nr, v)]), 145.0, 6, 36, None);
        let (a, b) = (probe(0.0), probe(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()));
        assert!(d > 0.003, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
        let ruhig = [0.0, 0.25, 0.5, 0.75, 1.0].iter().map(|&v| groesster_sprung(&probe(v))).fold(0.0f32, f32::max);
        let fahrt = groesster_sprung(&spiele(&mut lade(&[]), 145.0, 16, 36, Some(nr)));
        println!("MESS rumble-kick knob {nr} ({}): difference {d:.3}, largest step ridden {fahrt:.4}, standing {ruhig:.4}", NAMEN[nr - 1]);
        assert!(fahrt <= ruhig * 1.25 + 0.01, "knob {nr} ({}) clicks: {fahrt} against {ruhig}", NAMEN[nr - 1]);
        assert!(spitze(&a).max(spitze(&b)) <= 1.0, "knob {nr} ({}) clips", NAMEN[nr - 1]);
    }
}

/// frequency from the rising zero crossings of a stretch of the left channel
fn frequenz(x: &[(f32, f32)]) -> f32 {
    let z: Vec<f32> = x.windows(2).enumerate().filter(|(_, w)| w[0].0 < 0.0 && w[1].0 >= 0.0)
        .map(|(i, w)| i as f32 + w[0].0 / (w[0].0 - w[1].0)).collect();
    (z.len() - 1) as f32 * SR / (z[z.len() - 1] - z[0])
}

#[test]
fn die_tonhoehe_ist_tune_oder_die_gespielte_note() {
    // the body alone: no tail, no pitch drop, a long decay, clean
    let nackt = [(RUMBLE, 0.0), (PUNCH, 0.0), (FALL, 0.0), (DECAY, 1.0), (9, 0.0), (10, 0.0), (3, 0.0), (4, 0.0), (16, 0.0)];
    let hz = |extra: &[(usize, f32)], note: u8| {
        let k: Vec<(usize, f32)> = nackt.iter().chain(extra).copied().collect();
        let mut p = lade(&k);
        p.setze_takt(0.0, 145.0 / 60.0 / SR as f64);
        p.note_an(note, 0.8);
        let y: Vec<(f32, f32)> = (0..24_000).map(|_| p.sample_stereo()).collect();
        frequenz(&y[4_800..19_200])
    };
    let mitte = hz(&[], 60);
    assert!((mitte - 49.0).abs() < 0.6, "Tune in the middle is 49 Hz, any note: {mitte}");
    let tief = hz(&[(1, 0.0)], 60);
    assert!((tief - 35.0).abs() < 0.6, "Tune at 0 is 35 Hz: {tief}");
    for (note, soll) in [(31u8, 49.0f32), (36, 65.41), (28, 41.2), (37, 69.3)] {
        let ist = hz(&[(FOLLOW, 1.0)], note);
        assert!((ist - soll).abs() < 0.6, "follow note {note}: {ist} Hz, {soll} expected");
    }
}

/// A box step and an MK2 pad send note 60: every note above C#2 folds down by octaves, so it stays a kick.
#[test]
fn hohe_noten_falten_in_die_kick_lage() {
    let nackt = [(RUMBLE, 0.0), (PUNCH, 0.0), (FALL, 0.0), (DECAY, 1.0), (9, 0.0), (10, 0.0), (3, 0.0), (4, 0.0), (16, 0.0), (FOLLOW, 1.0)];
    for (note, soll) in [(38u8, 36.71f32), (43, 49.0), (48, 65.41), (60, 65.41), (64, 41.2), (72, 65.41), (96, 65.41)] {
        let mut p = lade(&nackt);
        p.setze_takt(0.0, 145.0 / 60.0 / SR as f64);
        p.note_an(note, 0.8);
        let y: Vec<(f32, f32)> = (0..24_000).map(|_| p.sample_stereo()).collect();
        let ist = frequenz(&y[4_800..19_200]);
        assert!((ist - soll).abs() < 0.6, "follow note {note}: {ist} Hz, {soll} expected");
    }
}

/// largest second difference: a jump or a tick stands out here, a steep but smooth wave does not
fn groesster_knick(x: &[(f32, f32)]) -> f32 { x.windows(3).fold(0.0, |m, w| m.max((w[2].0 - 2.0 * w[1].0 + w[0].0).abs())) }

/// A kick on a 16th or 32nd roll starts while the old one still sounds: a later onset may not bend the wave much harder than the
/// first, clean hit does by itself.
#[test]
fn schnelle_wirbel_ticken_nicht() {
    let preset = |name: &str| -> Vec<(usize, f32)> {
        let pfad = format!("{}/../../ui/presets/factory/modular/rumble-kick-{name}.preset.json", env!("CARGO_MANIFEST_DIR"));
        let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(pfad).unwrap()).unwrap();
        j["werte"].as_object().unwrap().iter().map(|(n, v)| (n[4..].parse().unwrap(), v.as_f64().unwrap() as f32)).collect()
    };
    let beat = (SR as f64 * 60.0 / 145.0).round() as usize;
    let mut fehler = Vec::new();
    for name in ["default", "muffled-floor", "dub-house-soft", "minimal-dry", "hard-tech", "schranz-clip"] {
        let mut k = if name == "default" { Vec::new() } else { preset(name) };
        k.push((9, 0.0)); // the noise click has its own steps on every hit
        for teil in [4usize, 8] {
            let abstand = beat / teil;
            let mut p = lade(&k);
            p.setze_takt(0.0, 1.0 / beat as f64);
            let mut y = Vec::new();
            for i in 0..abstand * 16 {
                if i % abstand == 0 { p.note_an(36, 0.8); }
                if i % abstand == abstand / 2 { p.note_aus(36); }
                y.push(p.sample_stereo());
            }
            let erster = groesster_knick(&y[..abstand - 4]);
            let spaeter = (1..16).map(|n| groesster_knick(&y[n * abstand - 4..n * abstand + 96])).fold(0.0f32, f32::max);
            println!("MESS rumble-kick {name} 1/{} roll: hardest bend first hit {erster:.5}, at later onsets {spaeter:.5}", teil * 4);
            // a clipped preset bends hard on every hit: a fifth over the first hit, plus what a soft sine may add
            if spaeter > erster * 1.2 + 0.006 {fehler.push(format!("{name} 1/{}: {spaeter:.5} against {erster:.5}", teil * 4)); }
        }
    }
    assert!(fehler.is_empty(), "rolls tick: {fehler:?}");
}

#[test]
fn der_schwanz_haelt_seinen_rhythmus_auf_dem_beat() {
    // rhythm knob positions of the four figures
    for bpm in [132.0, 170.0] {
        let beat = (SR as f64 * 60.0 / bpm).round() as usize;
        let teil = |x: &[(f32, f32)], a: usize, b: usize| {
            // the last four beats, sixteenth a..b of each
            (4..8).map(|n| { let s = n * beat; rms(&x[s + a * beat / 4 + 600..s + b * beat / 4 - 200]) }).sum::<f32>() / 4.0
        };
        // duck off, so that the figure alone shapes the beat
        let figur = |r: f32| schwanz(bpm, &[(RHYTHM, r), (21, 0.0)]);
        let (flach, drei, aus, galopp) = (figur(0.0), figur(0.34), figur(0.67), figur(1.0));
        println!("MESS rumble-kick tail at {bpm}: per sixteenth flat {:?}", (0..4).map(|i| db(teil(&flach, i, i + 1))).collect::<Vec<_>>());
        for (name, x) in [("3 x 16th", &drei), ("Offbeat", &aus), ("Gallop", &galopp)] {
            println!("MESS rumble-kick tail at {bpm}: {name} {:?}", (0..4).map(|i| db(teil(x, i, i + 1))).collect::<Vec<_>>());
        }
        assert!(db(teil(&flach, 0, 1)) > -45.0, "flat: the tail sounds under the kick");
        assert!(db(teil(&drei, 0, 1)) < db(teil(&drei, 1, 4)) - 15.0, "3 x 16th: the first sixteenth stays free");
        assert!(db(teil(&aus, 0, 2)) < db(teil(&aus, 2, 4)) - 15.0, "offbeat: the first eighth stays free");
        assert!(db(teil(&galopp, 0, 2)) < db(teil(&galopp, 2, 4)) - 15.0, "gallop: the first eighth stays free");
    }
}

#[test]
fn der_schwanz_weicht_dem_kick() {
    for bpm in [132.0, 145.0, 155.0] {
        let beat = (SR as f64 * 60.0 / bpm).round() as usize;
        let t = schwanz(bpm, &[]);
        let frei = |x: &[(f32, f32)]| (4..8).map(|n| rms(&x[n * beat + 200..n * beat + beat / 8])).sum::<f32>() / 4.0;
        let spaet = |x: &[(f32, f32)]| (4..8).map(|n| rms(&x[n * beat + beat / 2..n * beat + 3 * beat / 4])).sum::<f32>() / 4.0;
        println!("MESS rumble-kick duck at {bpm}: under the kick {:.1} dB, between the kicks {:.1} dB", db(frei(&t)), db(spaet(&t)));
        assert!(db(frei(&t)) < db(spaet(&t)) - 8.0, "the tail is not ducked at {bpm}");
    }
}
