//! Triple Chorus device (demos/fx-chor-drei.json), built by `build_chorus.py` from the `leitung` block (three modulated delay lines), a quadrature
//! oscillator made of `add` and `mul` blocks (three phases at exactly 0, -120 and +120 degrees), `tonhoehe` (Detune), `schieber` (Swirl),
//! `svf` (Tone and Source), `folger` and `wahl`.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, the start table equals the panel defaults, finite and audible at
//! the panel defaults and in the bare 0.5 state, every knob acts, no allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its
//! maximum on pink noise and on a 60 Hz sine stays finite and inside +-4, and the render fingerprints at three settings.
//! Measured properties: the three voices sit 120 degrees apart (phase of each voice's delay sweep), Detune moves the left side up and the right
//! side down by the amount of the knob (frequency of a 1 kHz sine), the Delay knob puts the first reflex where it says (impulse response);
//! plus the level with three voices against one, and the mono-to-stereo case (one side chorus, the other dry).
use baukasten_dsp::{uebersetze, Programm, REGLER};
use realfft::RealFftPlanner;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

mod common;
mod render_hilfe;

struct Zaehler;
thread_local! { static ANFORDERUNGEN: Cell<usize> = const { Cell::new(0) }; }
fn anforderungen() -> usize { ANFORDERUNGEN.with(|c| c.get()) }
unsafe impl GlobalAlloc for Zaehler {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        ANFORDERUNGEN.with(|c| c.set(c.get() + 1));
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        ANFORDERUNGEN.with(|c| c.set(c.get() + 1));
        System.realloc(p, l, n)
    }
}
#[global_allocator]
static A: Zaehler = Zaehler;

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-chor-drei.json");
const PANEL: &str = include_str!("../paneele/fx-chor-drei.json");
const NAMEN: [&str; 14] = ["Mix", "Rate", "Depth L", "Depth C", "Depth R", "Delay", "Detune Mix", "Detune", "Env Mix", "Env Rate", "Tone", "Mode",
                           "Swirl", "Source"];

// knob numbers
const MIX: usize = 1;
const RATE: usize = 2;
const DEPTH_L: usize = 3;
const DEPTH_C: usize = 4;
const DEPTH_R: usize = 5;
const DELAY: usize = 6;
const DETUNE_MIX: usize = 7;
const DETUNE: usize = 8;
const ENV_MIX: usize = 9;
const ENV_RATE: usize = 10;
const TONE: usize = 11;
const MODE: usize = 12;
const SWIRL: usize = 13;
const SOURCE: usize = 14;

/// The start table: knob number and position, the one the panel shows (`default` of each control; a selector stores index / (n - 1)).
/// An insert graph keeps the 0.5 fill, so every test that means "at the defaults" sets this table before the first sample.
const START: [(usize, f32); 14] = [(1, 0.5), (2, 0.5), (3, 0.5), (4, 0.5), (5, 0.5), (6, 0.5), (7, 0.3), (8, 0.8), (9, 0.5), (10, 0.5), (11, 0.5),
                                   (12, 0.0), (13, 0.0), (14, 0.0)];

/// the graph with the start table set, then `k` on top
fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = leer();
    for &(n, v) in START.iter().chain(k) { p.setze_regler(n, v); }
    p
}

/// the graph as loaded: no value set at all (every knob at the 0.5 fill)
fn leer() -> Programm { uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}")) }

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// pink noise (Paul Kellet's filter on white noise), scaled to an RMS of 0.15
fn rosa(n: usize) -> Vec<f32> {
    let w = rauschen(n, 1.0);
    let (mut b0, mut b1, mut b2, mut b3, mut b4, mut b5, mut b6) = (0.0f32, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    let y: Vec<f32> = w.iter().map(|&x| {
        b0 = 0.99886 * b0 + x * 0.0555179;
        b1 = 0.99332 * b1 + x * 0.0750759;
        b2 = 0.96900 * b2 + x * 0.1538520;
        b3 = 0.86650 * b3 + x * 0.3104856;
        b4 = 0.55000 * b4 + x * 0.5329522;
        b5 = -0.7616 * b5 - x * 0.0168980;
        let s = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362;
        b6 = x * 0.115926;
        s
    }).collect();
    let rms = (y.iter().map(|v| v * v).sum::<f32>() / n as f32).sqrt();
    y.iter().map(|v| v * 0.15 / rms).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }


#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "the creative delay of the pitch block is not reported to the host");
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    let n: Vec<&str> = paare.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    assert_eq!(leer().regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-chor-drei defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
}

#[test]
fn die_panel_vorgaben_sind_die_starttabelle() {
    let panel: serde_json::Value = serde_json::from_str(PANEL).unwrap();
    let mut gesehen = 0;
    for s in panel["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let nr: usize = c["bind"]["param"].as_str().unwrap()[1..].parse().unwrap();
            let d = c["default"].as_f64().unwrap_or(0.5);
            let pos = match c["type"].as_str().unwrap() {
                "selector" => { let n = c["options"].as_array().unwrap().len() as f64; d / (n - 1.0) }
                _ => d,
            };
            let start = START.iter().find(|(n, _)| *n == nr).unwrap().1 as f64;
            assert!((pos - start).abs() < 1e-6, "{}: panel default {pos}, start table {start}", c["id"]);
            gesehen += 1;
        }
    }
    assert_eq!(gesehen, NAMEN.len(), "every knob has one control");
}

/// every knob acts: the knob at its minimum against its maximum, everything else at the start position
#[test]
fn jeder_regler_wirkt() {
    let x = common::musik_probe();
    for nr in 1..=NAMEN.len() {
        let probe = |v: f32| lauf(&mut lade(&[(nr, v)]), &x);
        let (a, b) = (probe(0.0), probe(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-chor-drei knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.001, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
}

/// the bare state: no value set at all, every knob at 0.5, five seconds of pink noise at a peak of -12 dBFS
#[test]
fn der_nackte_zustand_bleibt_beschraenkt() {
    let n = rosa(240_000);
    let peak_in = n.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    let x: Vec<f32> = n.iter().map(|v| v * 0.251 / peak_in).collect();
    let y = lauf(&mut leer(), &x);
    println!("MESS fx-chor-drei bare 0.5 state, pink noise at -12 dBFS: peak {:.3}", spitze(&y));
    assert!(spitze(&y) <= 4.0, "peak {}", spitze(&y));
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(MIX, 0.9f32), (SWIRL, 0.6), (DETUNE_MIX, 0.8), (ENV_MIX, 0.9), (ENV_RATE, 0.2), (MODE, 1.0), (SOURCE, 0.67), (TONE, 0.2)];
    let mut frisch = lade(&einstellung);
    let soll = lauf(&mut frisch, &x);
    let mut benutzt = lade(&einstellung);
    lauf(&mut benutzt, &x);
    benutzt.zuruecksetzen();
    let ist = lauf(&mut benutzt, &x);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "a reset differs from a fresh load");
}

#[test]
fn ohne_allokation() {
    let x = rauschen(96_000, 0.5);
    let vor = anforderungen();
    let mut p = lade(&[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % NAMEN.len(), (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, *v);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

/// every knob at its minimum and at its maximum, five seconds of pink noise and of a 60 Hz sine at -6 dBFS
#[test]
fn extreme_stellungen_bleiben_beschraenkt() {
    let signale = [("pink noise", rosa(240_000)), ("60 Hz sine", sinus(60.0, 240_000, 0.5))];
    let mut groesste = 0.0f32;
    for (name, x) in &signale {
        for nr in 1..=NAMEN.len() {
            for v in [0.0f32, 1.0] {
                let y = lauf(&mut lade(&[(nr, v)]), x);
                let s = spitze(&y);
                groesste = groesste.max(s);
                assert!(s <= 4.0, "{name}: knob {nr} ({}) at {v}: peak {s}", NAMEN[nr - 1]);
            }
        }
        for v in [0.0f32, 1.0] {
            let k: Vec<(usize, f32)> = (1..=NAMEN.len()).map(|n| (n, v)).collect();
            let y = lauf(&mut lade(&k), x);
            println!("MESS extremes {name}, all knobs at {v}: peak {:.3}", spitze(&y));
            assert!(spitze(&y) <= 4.0, "{name}: all knobs at {v}: peak {}", spitze(&y));
        }
    }
    println!("MESS extremes: largest peak of a single knob at an end {groesste:.3}");
}

// -------------------------------------------------------------------------------------------------- measured properties

/// Settings of a clean chorus read-out: Mix 100 %, Rate 1 Hz (position 0.5), no detune, no swirl, the Tone flat, Chorus mode, Source General,
/// no envelope; `tiefen` are the three Depth positions.
fn sauber(tiefen: [f32; 3]) -> Vec<(usize, f32)> {
    vec![(MIX, 1.0), (RATE, 0.5), (DEPTH_L, tiefen[0]), (DEPTH_C, tiefen[1]), (DEPTH_R, tiefen[2]), (DETUNE_MIX, 0.0), (SWIRL, 0.0), (TONE, 0.5),
         (MODE, 0.0), (SOURCE, 0.0), (ENV_MIX, 0.5), (ENV_RATE, 0.5)]
}

/// the delay of the chosen side over time in seconds: a 500 Hz sine through the device, its phase demodulated against the carrier over 4 periods
fn verzoegerungsverlauf(k: &[(usize, f32)], links: bool, n: usize) -> Vec<f64> {
    let f = 500.0f64;
    let x = sinus(f, n, 0.5);
    let y = lauf(&mut lade(k), &x);
    let s: Vec<f64> = y.iter().map(|v| if links { v.0 } else { v.1 } as f64).collect();
    let (mut cs, mut cc) = (vec![0.0f64; n + 1], vec![0.0f64; n + 1]);
    for i in 0..n {
        let w = std::f64::consts::TAU * f * i as f64 / SR as f64;
        cs[i + 1] = cs[i] + 2.0 * s[i] * w.sin();
        cc[i + 1] = cc[i] + 2.0 * s[i] * w.cos();
    }
    let m = 192usize;
    let mut aus = Vec::new();
    let mut vorher = 0.0f64;
    for i in m / 2..n - m / 2 {
        let (a, b) = ((cs[i + m / 2] - cs[i - m / 2]) / m as f64, (cc[i + m / 2] - cc[i - m / 2]) / m as f64);
        // s = sin(w t - phi): <s sin> = cos(phi) / 2, <s cos> = -sin(phi) / 2
        let mut phi = (-b).atan2(a);
        while phi - vorher > std::f64::consts::PI { phi -= std::f64::consts::TAU; }
        while phi - vorher < -std::f64::consts::PI { phi += std::f64::consts::TAU; }
        vorher = phi;
        aus.push(phi / (std::f64::consts::TAU * f));
    }
    aus
}

/// the phase in degrees of a sweep with period 1 s: d(t) = a + b sin(2 pi t) + c cos(2 pi t), fitted over three whole periods from 0.5 s
fn sweep_phase(d: &[f64], versatz: usize) -> (f64, f64) {
    let (von, n) = (24_000 - versatz, 144_000usize);
    let mittel: f64 = (0..n).map(|i| d[von + i]).sum::<f64>() / n as f64;
    let (mut b, mut c) = (0.0, 0.0);
    for i in 0..n {
        let w = std::f64::consts::TAU * (von + i + versatz) as f64 / SR as f64;
        b += (d[von + i] - mittel) * w.sin();
        c += (d[von + i] - mittel) * w.cos();
    }
    let (b, c) = (2.0 * b / n as f64, 2.0 * c / n as f64);
    (c.atan2(b).to_degrees(), (b * b + c * c).sqrt())
}

#[test]
fn die_drei_stimmen_liegen_120_grad_auseinander() {
    // one voice at a time on its own side (L left, C left, R right); the sweeps run from the same start, so their phases compare directly
    let n = 3 * 48_000 + 24_000 + 192;
    let l = verzoegerungsverlauf(&sauber([1.0, 0.0, 0.0]), true, n + 24_000);
    let c = verzoegerungsverlauf(&sauber([0.0, 1.0, 0.0]), true, n + 24_000);
    let r = verzoegerungsverlauf(&sauber([0.0, 0.0, 1.0]), false, n + 24_000);
    let ((pl, al), (pc, ac), (pr, ar)) = (sweep_phase(&l, 96), sweep_phase(&c, 96), sweep_phase(&r, 96));
    let wrap = |a: f64| { let mut x = a; while x > 180.0 { x -= 360.0; } while x <= -180.0 { x += 360.0; } x };
    println!("MESS voice sweeps: L {pl:.2} deg ({:.3} ms), C {pc:.2} deg ({:.3} ms), R {pr:.2} deg ({:.3} ms); L - C {:.2}, R - C {:.2}",
             al * 1e3, ac * 1e3, ar * 1e3, wrap(pl - pc), wrap(pr - pc));
    assert!((wrap(pl - pc) + 120.0).abs() < 1.5, "L against C: {} degrees", wrap(pl - pc));
    assert!((wrap(pr - pc) - 120.0).abs() < 1.5, "R against C: {} degrees", wrap(pr - pc));
    for (a, name) in [(al, "L"), (ac, "C"), (ar, "R")] { assert!(a > 0.002, "voice {name}: sweep only {a} s"); }
}

/// the frequency of the strongest partial of a sine in Hz (Hann window, parabolic interpolation on the log magnitude)
fn frequenz(x: &[f32]) -> f64 {
    let n = x.len();
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(n);
    let mut e: Vec<f64> = x.iter().enumerate().map(|(i, v)| *v as f64 * (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos())).collect();
    let mut s = fft.make_output_vec();
    fft.process(&mut e, &mut s).unwrap();
    let db: Vec<f64> = s.iter().map(|c| c.norm().max(1e-12).ln()).collect();
    let m = (1..db.len() - 1).max_by(|a, b| db[*a].total_cmp(&db[*b])).unwrap();
    let (a, b, c) = (db[m - 1], db[m], db[m + 1]);
    let delta = 0.5 * (a - c) / (a - 2.0 * b + c);
    (m as f64 + delta) * SR as f64 / n as f64
}

#[test]
fn detune_verschiebt_links_hoch_und_rechts_runter() {
    // Detune +40 cent (position 1), Detune Mix 100 %, Rate 0.1 Hz (position 0) and the smallest Depth that keeps a voice on, so the chorus sweep
    // hardly moves the pitch; a 1 kHz sine at -6 dBFS. L takes +Detune, R takes -Detune.
    let n = 3 * 48_000;
    let x = sinus(1000.0, n, 0.5);
    let mut k = sauber([0.05, 0.0, 0.0]);
    k.extend_from_slice(&[(RATE, 0.0), (DETUNE_MIX, 1.0), (DETUNE, 1.0), (DEPTH_R, 0.05)]);
    let y = lauf(&mut lade(&k), &x);
    let (l, r): (Vec<f32>, Vec<f32>) = y[48_000..].iter().cloned().unzip();
    let (fl, fr) = (frequenz(&l), frequenz(&r));
    let cent = |f: f64| 1200.0 * (f / 1000.0).log2();
    println!("MESS detune +40 ct: left {fl:.3} Hz ({:.2} ct), right {fr:.3} Hz ({:.2} ct)", cent(fl), cent(fr));
    assert!((cent(fl) - 40.0).abs() < 2.0 && (cent(fr) + 40.0).abs() < 2.0, "left {} ct, right {} ct", cent(fl), cent(fr));
    k.push((DETUNE, 0.0));
    let y = lauf(&mut lade(&k), &x);
    let (l, r): (Vec<f32>, Vec<f32>) = y[48_000..].iter().cloned().unzip();
    let (fl, fr) = (frequenz(&l), frequenz(&r));
    println!("MESS detune -40 ct: left {fl:.3} Hz ({:.2} ct), right {fr:.3} Hz ({:.2} ct)", cent(fl), cent(fr));
    assert!((cent(fl) + 40.0).abs() < 2.0 && (cent(fr) - 40.0).abs() < 2.0, "left {} ct, right {} ct", cent(fl), cent(fr));
}

#[test]
fn das_erste_echo_liegt_auf_der_eingestellten_verzoegerung() {
    // Delay position 0 / 0.5 / 1 = 0.39 ms / 6 ms / 200 ms; one voice (L) at the smallest Depth that keeps it on (2 %), so the sweep adds at most
    // 0.02 * 6 ms = 0.12 ms (6 samples) to the delay; Mix 100 %. The impulse response peaks where the delay says.
    for (pos, ms) in [(0.0f32, 0.39f64), (0.5, 6.0), (1.0, 200.0)] {
        let mut k = sauber([0.02, 0.0, 0.0]);
        k.push((DELAY, pos));
        let mut p = lade(&k);
        let mut x = vec![0.0f32; 12_000];
        x[0] = 1.0;
        let y = lauf(&mut p, &x);
        let (i, v) = (0..y.len()).max_by(|a, b| y[*a].0.abs().total_cmp(&y[*b].0.abs())).map(|i| (i, y[i].0)).unwrap();
        let soll = ms * 1e-3 * SR as f64;
        println!("MESS delay {ms} ms: first reflex at sample {i} (value {v:.3}), expected {soll:.1} to {:.1}", soll + 6.0);
        assert!((i as f64) >= soll - 1.0 && (i as f64) <= soll + 7.0, "delay {ms} ms: reflex at {i}, expected {soll}");
    }
}

#[test]
fn drei_stimmen_sind_nicht_lauter_als_eine() {
    // pink noise, Mix 100 %: the level of the wet signal with all three voices on against only one; the gain follows the number of voices
    // (1 / sqrt n), so the difference stays small. With one side voice (L or R) only that side has a wet part (the other side stays dry), so
    // the level of that side alone is compared.
    let x = rosa(240_000);
    let pegel = |t: [f32; 3], seite: Option<bool>| {
        let y = lauf(&mut lade(&sauber(t)), &x);
        let e: f64 = y[48_000..].iter().map(|(l, r)| match seite { None => (l * l + r * r) as f64, Some(true) => (l * l) as f64, Some(false) => (r * r) as f64 }).sum();
        10.0 * (e / (y.len() - 48_000) as f64).log10()
    };
    let (alle, nur_c, nur_l, nur_r) = (pegel([1.0, 1.0, 1.0], None), pegel([0.0, 1.0, 0.0], None), pegel([1.0, 0.0, 0.0], Some(true)), pegel([0.0, 0.0, 1.0], Some(false)));
    println!("MESS level: all three {alle:.2} dB, C only {nur_c:.2} dB, L only (left side) {nur_l:.2} dB, R only (right side) {nur_r:.2} dB");
    for (a, name) in [(nur_c, "C"), (nur_l, "L"), (nur_r, "R")] { assert!((alle - a).abs() < 1.0, "all three against {name} only: {} dB", alle - a); }
}

#[test]
fn eine_seite_chor_die_andere_trocken() {
    // Depth R and C off, L on, Mix 70 %: the right side is the input itself, the left side is not; the other way round with Depth L off
    let x = rauschen(48_000, 0.4);
    let lauf_mit = |t: [f32; 3]| { let mut k = sauber(t); k.push((MIX, 0.7)); lauf(&mut lade(&k), &x) };
    let y = lauf_mit([0.6, 0.0, 0.0]);
    let (dr, dl) = (y.iter().zip(&x).fold(0.0f32, |m, (a, b)| m.max((a.1 - b).abs())), y.iter().zip(&x).fold(0.0f32, |m, (a, b)| m.max((a.0 - b).abs())));
    println!("MESS one side: right differs from the input by {dr:.2e}, left by {dl:.3}");
    assert!(dr < 1e-5 && dl > 0.05, "right {dr}, left {dl}");
    let y = lauf_mit([0.0, 0.0, 0.6]);
    let (dl, dr) = (y.iter().zip(&x).fold(0.0f32, |m, (a, b)| m.max((a.0 - b).abs())), y.iter().zip(&x).fold(0.0f32, |m, (a, b)| m.max((a.1 - b).abs())));
    println!("MESS other side: left differs from the input by {dl:.2e}, right by {dr:.3}");
    assert!(dl < 1e-5 && dr > 0.05, "left {dl}, right {dr}");
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    for (name, k) in [("defaults", vec![]), ("Chorale, Swirl, Detune Mix 100 %, Env Mix", vec![(MODE, 1.0f32), (SWIRL, 1.0), (DETUNE_MIX, 1.0), (ENV_MIX, 1.0)])] {
        // the best of three runs (the machine is shared); the checksum keeps the work from being optimised away
        let mut ns = f64::MAX;
        let mut s = 0.0f32;
        for _ in 0..3 {
            let mut p = lade(&k);
            s = 0.0;
            let a = std::time::Instant::now();
            for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
            ns = ns.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
        }
        println!("MESS cost fx-chor-drei {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints: the start table set before the first sample (the old "start position" pin), the bare 0.5 state, and all knobs 0.2
/// and 0.8 (`render_hilfe::spiele`). The numbers were written by the first green run of the finished device (run with a wrong pin, copy
/// the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    let mut p = lade(&[]);
    let start = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    println!("PIN fx-chor-drei start table {start:#018x}");
    assert_eq!(start, 0x517715db0c3c3d46, "render fingerprint at the start table differs from the pin");
    render_hilfe::pin_pruefen("fx-chor-drei", GRAPH, &[(None, 0xa95636bf69ecb970), (Some(0.2), 0x017e9bf11fd29ceb), (Some(0.8), 0xca9b6c51c73c07cf)]);
}
