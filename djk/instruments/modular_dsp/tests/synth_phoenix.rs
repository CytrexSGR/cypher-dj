//! Device test of `synth-phoenix` (demos/synth-phoenix.json, built by build_phoenix.py): the graph loads with its knob names, sounds and stays
//! finite at the defaults, every knob acts, the real-time path asks for no memory, and three settings render to pinned levels.
//! The sound is the factory file `phoenix/phoenix-a2.phx` of the repository, used as the sample root (as the starter installs it).
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use std::alloc::{GlobalAlloc, Layout, System};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

struct Zaehler;
static ANFORDERUNGEN: AtomicUsize = AtomicUsize::new(0);
thread_local! { static ZAEHLT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }
fn zaehle() { if ZAEHLT.try_with(|z| z.get()).unwrap_or(false) { ANFORDERUNGEN.fetch_add(1, Ordering::SeqCst); } }
unsafe impl GlobalAlloc for Zaehler {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { zaehle(); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 { zaehle(); System.realloc(p, l, n) }
}
#[global_allocator]
static A: Zaehler = Zaehler;

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/synth-phoenix.json");
const NAMEN: [&str; 16] = ["Position", "Speed", "Noise", "Tilt", "Sound", "Attack", "Decay", "Sustain", "Release", "Cutoff", "Resonance", "Level", "Tune", "Morph", "Sound B", "Spread"];

fn wurzel() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("phoenix") }
fn lade() -> Programm { uebersetze_mit_wurzel(GRAPH, SR, Some(&wurzel())).unwrap_or_else(|e| panic!("{e}")) }

/// A2 (note 45) held for 0.5 s, released, 0.5 s tail; `regler` are (knob number, value 0..1) set before the first sample.
fn spiele(regler: &[(usize, f32)]) -> Vec<(f32, f32)> {
    let mut p = lade();
    for (nr, v) in regler { p.setze_regler(*nr, *v); }
    (0..48_000).map(|i| {
        if i == 0 { p.note_an(45, 0.8); }
        if i == 24_000 { p.note_aus(45); }
        p.sample_stereo()
    }).collect()
}

fn rms(x: &[(f32, f32)]) -> f64 { (x.iter().map(|v| f64::from(v.0).powi(2) + f64::from(v.1).powi(2)).sum::<f64>() / (2 * x.len()) as f64).sqrt() }
fn spitze(x: &[(f32, f32)]) -> f32 { x.iter().fold(0.0, |m, v| m.max(v.0.abs()).max(v.1.abs())) }
fn db(x: f64) -> f64 { 20.0 * x.max(1e-12).log10() }
fn abstand(a: &[(f32, f32)], b: &[(f32, f32)]) -> f64 {
    let d: Vec<(f32, f32)> = a.iter().zip(b).map(|(x, y)| (x.0 - y.0, x.1 - y.1)).collect();
    rms(&d)
}

#[test]
fn laedt_mit_den_reglernamen() {
    let p = lade();
    assert_eq!(p.stimmen, 8);
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    let soll: Vec<(usize, &str)> = NAMEN.iter().enumerate().map(|(i, n)| (i + 1, *n)).collect();
    assert_eq!(paare, soll, "knob numbers and names");
}

/// SOUND and SOUND B span exactly the files of the device (index 0..3, shown on the panel as a choice of four names), not 0..7.
#[test]
fn die_klangregler_enden_bei_der_dateizahl() {
    let g: serde_json::Value = serde_json::from_str(GRAPH).unwrap();
    let dateien = g["knoten"].as_array().unwrap().iter().find(|n| n["art"] == "phoenix").unwrap()["dateien"].as_array().unwrap().len();
    for id in ["klang", "klangb"] {
        let k = g["knoten"].as_array().unwrap().iter().find(|n| n["id"] == id).unwrap();
        assert_eq!((k["min"].as_f64(), k["max"].as_f64()), (Some(0.0), Some((dateien - 1) as f64)), "{id}");
    }
    let panel: serde_json::Value = serde_json::from_str(include_str!("../paneele/synth-phoenix.json")).unwrap();
    for id in ["c5", "c15"] {
        let c = panel["sections"].as_array().unwrap().iter().flat_map(|s| s["controls"].as_array().unwrap()).find(|c| c["id"] == id).unwrap();
        assert_eq!(c["type"], "selector", "{id}");
        assert_eq!(c["options"].as_array().unwrap().len(), dateien, "{id}");
    }
}

#[test]
fn hoerbar_und_endlich_bei_den_vorgaben() {
    let x = spiele(&[]);
    assert!(x.iter().all(|v| v.0.is_finite() && v.1.is_finite()));
    let r = db(rms(&x[2_400..24_000]));
    println!("MESS synth-phoenix defaults: rms {r:.1} dBFS, peak {:.3}", spitze(&x));
    assert!(r > -50.0, "audible at the defaults, rms {r:.1} dBFS");
    assert!(spitze(&x) < 0.9, "peak {}", spitze(&x));
}

/// Each of the four shipped files must sound as Sound and as Sound B: a practically silent partner makes MORPH a plain fade-out.
#[test]
fn jeder_klang_ist_hoerbar() {
    for i in 0..4usize {
        let v = i as f32 / 3.0;     // the knobs run over the four files: 0..3, stored as i / 3
        for (name, regler) in [("Sound", [(5, v), (14, 0.0)]), ("Sound B", [(15, v), (14, 1.0)])] {
            let x = spiele(&regler);
            let r = db(rms(&x[2_400..24_000]));
            println!("MESS synth-phoenix file {i} as {name}: rms {r:.1} dBFS");
            assert!(r > -45.0, "file {i} as {name} is practically silent, rms {r:.1} dBFS");
        }
    }
}

#[test]
fn jeder_regler_wirkt() {
    let basis = spiele(&[]);
    let grund = rms(&basis);
    for nr in 1..=16usize {
        // MORPH and SOUND B act only together: MORPH is compared with SOUND B on another file, SOUND B at MORPH 1
        let wirkung = if nr == 14 {
            abstand(&spiele(&[(15, 1.0), (14, 0.0)]), &spiele(&[(15, 1.0), (14, 1.0)]))
        } else if nr == 15 {
            abstand(&spiele(&[(14, 1.0), (15, 0.0)]), &spiele(&[(14, 1.0), (15, 1.0)]))
        } else {
            [0.0f32, 1.0].iter().map(|v| abstand(&spiele(&[(nr, *v)]), &basis)).fold(0.0, f64::max)
        };
        println!("MESS synth-phoenix knob {nr} {}: change {:.1} dB under the defaults", NAMEN[nr - 1], db(wirkung / grund));
        assert!(wirkung / grund > 0.01, "knob {nr} {} does not act: change {wirkung} against rms {grund}", NAMEN[nr - 1]);
    }
    // SOUND at its top is the last of the four files and stays finite
    let s = spiele(&[(5, 1.0)]);
    assert!(s.iter().all(|v| v.0.is_finite() && v.1.is_finite()));
}

/// TILT moves the balance of the overtones at about the same loudness: over the whole range of the knob the RMS of the held note of each factory
/// sound stays within 2 dB of its RMS with TILT in the middle.
#[test]
fn tilt_haelt_den_pegel_ueber_den_ganzen_bereich() {
    for i in 0..4usize {
        let v = i as f32 / 3.0;
        let mitte = db(rms(&spiele(&[(5, v), (4, 0.5)])[2_400..24_000]));
        let (mut weit, mut bei) = (0.0f64, 0.0f32);
        for t in 0..=20 {
            let k = t as f32 / 20.0;
            let abw = (db(rms(&spiele(&[(5, v), (4, k)])[2_400..24_000])) - mitte).abs();
            if abw > weit { weit = abw; bei = k; }
        }
        println!("MESS synth-phoenix tilt file {i}: rms {mitte:.2} dBFS in the middle, furthest {weit:.2} dB away at knob {bei}");
        assert!(weit < 2.0, "file {i}: the rms at tilt knob {bei} is {weit:.2} dB from the rms in the middle");
    }
}

#[test]
fn ohne_allokation() {
    let mut p = lade();
    let vor = ANFORDERUNGEN.load(Ordering::SeqCst);
    let _ = lade();
    ZAEHLT.with(|z| z.set(true));
    let _ = lade();
    ZAEHLT.with(|z| z.set(false));
    assert!(ANFORDERUNGEN.load(Ordering::SeqCst) > vor, "positive control: translating must allocate");
    let start = ANFORDERUNGEN.load(Ordering::SeqCst);
    ZAEHLT.with(|z| z.set(true));
    let mut summe = 0.0f32;
    for i in 0..192_000u32 {
        if i % 6000 == 0 { p.note_an(33 + (i / 6000 % 30) as u8, 0.7); }
        if i % 9000 == 0 { p.note_aus(33 + (i / 9000 % 30) as u8); }
        if i % 256 == 0 { p.setze_regler(1 + (i / 256) as usize % 16, (i % 1000) as f32 / 1000.0); }
        if i == 150_000 { p.alle_aus(); }
        if i == 170_000 { p.zuruecksetzen(); }
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    ZAEHLT.with(|z| z.set(false));
    assert_eq!(ANFORDERUNGEN.load(Ordering::SeqCst), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

/// Four settings, pinned as RMS and peak of the phrase (not a hash: the pin survives a changed libm). Values measured with the shipped sound (re-measured 2026-12-04 after the loudness rule moved the output gain, x 0.9141).
const PINS: [(&str, &[(usize, f32)], f64, f64); 4] = [
    ("defaults", &[], -29.72, 0.1856),
    ("frozen", &[(1, 0.4), (2, 0.5), (3, 0.25), (4, 0.5), (9, 0.7107)], -28.45, 0.1574),
    ("dark and moving", &[(1, 0.1), (2, 1.0), (4, 0.2), (10, 0.5)], -29.76, 0.1305),
    ("morph and spread", &[(1, 0.4), (2, 0.5), (14, 0.5), (15, 1.0 / 3.0), (16, 0.7)], -28.64, 0.1531),
];

#[test]
fn vier_einstellungen_bleiben_auf_ihrem_pegel() {
    let mut falsch = Vec::new();
    for (name, regler, rms_db, spitze_soll) in PINS {
        let x = spiele(regler);
        let (r, s) = (db(rms(&x)), f64::from(spitze(&x)));
        println!("MESS synth-phoenix pin {name}: rms {r:.2} dBFS, peak {s:.4}");
        if (r - rms_db).abs() >= 0.5 || (s - spitze_soll).abs() >= 0.02 { falsch.push(format!("{name}: rms {r:.2} dBFS (pinned {rms_db}), peak {s:.4} (pinned {spitze_soll})")); }
    }
    assert!(falsch.is_empty(), "{falsch:#?}");
}

/// The eight-note chord A2 C#3 E3 A3 C#4 E4 A4 C#5 at velocity 100, held for one second, released, one second tail; the peak over both channels.
fn akkord_spitze_db(regler: &[(usize, f32)]) -> f64 {
    let noten = [45u8, 49, 52, 57, 61, 64, 69, 73];
    let mut p = lade();
    for (nr, v) in regler { p.setze_regler(*nr, *v); }
    let y: Vec<(f32, f32)> = (0..96_000).map(|i| {
        if i == 0 { for n in noten { p.note_an(n, 100.0 / 127.0); } }
        if i == 48_000 { for n in noten { p.note_aus(n); } }
        p.sample_stereo()
    }).collect();
    db(f64::from(spitze(&y)))
}

/// The knobs of a factory preset as (knob number, position 0..1).
fn preset_regler(suffix: &str) -> Vec<(usize, f32)> {
    let pfad = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../ui/presets/factory/modular").join(format!("synth-phoenix-{suffix}.preset.json"));
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&pfad).unwrap()).unwrap();
    (1..=16).map(|nr| (nr, doc["werte"][format!("knob{nr}")].as_f64().unwrap_or_else(|| panic!("{suffix}: knob{nr}")) as f32)).collect()
}

/// Headroom: a full chord at the defaults and with each of the five factory presets stays under -3 dBFS without a limiter or a clipping stage,
/// the Level of the device (default 0.61) and of each preset carries it.
#[test]
fn der_akkord_bleibt_unter_minus_drei_dbfs() {
    let mut falsch = Vec::new();
    let mut fall = |name: &str, regler: &[(usize, f32)]| {
        let s = akkord_spitze_db(regler);
        println!("MESS synth-phoenix chord {name}: peak {s:.2} dBFS");
        if s > -3.0 { falsch.push(format!("{name}: chord peak {s:.2} dBFS")); }
    };
    fall("defaults", &[]);
    for suffix in ["eingefroren", "verwandlung", "glasklavier", "gedehnt", "wanderung"] { fall(suffix, &preset_regler(suffix)); }
    assert!(falsch.is_empty(), "{falsch:#?}");
}

/// Pitch of a rendered note in Hz: the power-weighted centre of gravity of the spectrum within +-2 % of each of the first four harmonics of
/// `soll` (Hann window, 4x zero-padded FFT), every harmonic divided by its number. A detuned or chorused sound is a cluster of close lines;
/// the centre of the cluster is the pitch that is heard. The same estimate as `_grundton` in build_phoenix_samples.py.
fn grundton_hz(x: &[f32], soll: f64) -> f64 {
    use realfft::RealFftPlanner;
    let n = x.len();
    let lang = (n * 4).next_power_of_two();
    let mut puffer = vec![0.0f32; lang];
    for (i, v) in x.iter().enumerate() {
        let w = 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos();
        puffer[i] = *v * w as f32;
    }
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(lang);
    let mut ausgabe = fft.make_output_vec();
    fft.process(&mut puffer, &mut ausgabe).unwrap();
    let bin_hz = 48_000.0 / lang as f64;
    let (mut zaehler, mut nenner) = (0.0f64, 0.0f64);
    for k in 1..=4 {
        let (lo, hi) = ((soll * k as f64 * 0.98 / bin_hz) as usize, (soll * k as f64 * 1.02 / bin_hz) as usize);
        for i in lo..=hi {
            let q = f64::from(ausgabe[i].norm_sqr());
            zaehler += i as f64 * bin_hz * q / k as f64;
            nenner += q;
        }
    }
    zaehler / nenner
}

/// Cents of `f` above `soll`.
fn cent(f: f64, soll: f64) -> f64 { 1200.0 * (f / soll).log2() }

/// Pitch of A3 (note 57, 220 Hz) held for 1.5 s with the given knobs, measured over the last second, in cents above 220 Hz. Noise is off
/// (knob 3 at 0): it has no pitch and pulls the centre of gravity toward the middle of the window.
fn gemessene_cent(regler: &[(usize, f32)]) -> f64 {
    let mut p = lade();
    p.setze_regler(3, 0.0);
    for (nr, v) in regler { p.setze_regler(*nr, *v); }
    let y: Vec<f32> = (0..72_000).map(|i| {
        if i == 0 { p.note_an(57, 0.8); }
        let (l, r) = p.sample_stereo();
        0.5 * (l + r)
    }).collect();
    cent(grundton_hz(&y[24_000..72_000], 220.0), 220.0)
}

/// The positions the build script (`STIMM_POSITIONEN` in build_phoenix_samples.py) tunes the files on.
const STIMM_POSITIONEN: [f32; 6] = [0.1, 0.25, 0.4, 0.55, 0.7, 0.9];

/// At tune centre (knob 13 at 0.5, Speed at 0.5 = the file stands still) every factory file plays the note that was asked for: the mean
/// over the six positions is within 1 ct of A3. The sources detune and drift, so the pitch of a file moves with POSITION (synth-poly by
/// about 9 ct, the juno pad by 6 ct); no single f0_ref can hide that, so each position only has to stay within 15 ct.
#[test]
fn jede_fabrikdatei_spielt_in_der_stimmung() {
    let mut falsch = Vec::new();
    for i in 0..4usize {
        let c: Vec<f64> = STIMM_POSITIONEN.iter().map(|pos| gemessene_cent(&[(5, i as f32 / 3.0), (13, 0.5), (1, *pos), (2, 0.5)])).collect();
        let mittel = c.iter().sum::<f64>() / c.len() as f64;
        let weit = c.iter().fold(0.0f64, |m, v| m.max(v.abs()));
        println!("MESS synth-phoenix tuning file {i}: mean {mittel:+.2} ct, furthest {weit:.2} ct, per position {:?}", c.iter().map(|v| (v * 100.0).round() / 100.0).collect::<Vec<_>>());
        if mittel.abs() > 1.0 { falsch.push(format!("file {i}: mean {mittel:+.2} ct")); }
        if weit > 15.0 { falsch.push(format!("file {i}: {weit:.2} ct at one position")); }
    }
    assert!(falsch.is_empty(), "{falsch:#?}");
}
