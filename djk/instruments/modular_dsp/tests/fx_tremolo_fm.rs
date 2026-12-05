//! Tremolo FM device (demos/fx-tremolo-fm.json), built by `build_tremolo_fm.py` from `leitung` (three delay lines), `tonhoehe` (Spread),
//! `lfo`, `sh`, `folger`, `adsr`, `wahl`, `glatt` and `transponiere`: two sources with nine shapes each, the second one amplitude and
//! frequency modulating the tremolo of the first.
//! Pins: loads as a stereo effect with the known knob names, the panel defaults are the graph's start positions, finite and audible at the
//! defaults, every knob acts, Mix 0 is the dry input bit for bit, no allocation in the real-time path, a reset renders like a fresh load,
//! every knob at its minimum and at its maximum on pink noise and on a 60 Hz sine stays finite and inside +-4, and the render fingerprints.
//! Measured properties: the tremolo runs at the Speed knob and Depth 0 leaves the level alone (rising crossings of the level envelope of a
//! 1 kHz tone), Mod Speed Amount switches the tremolo rate between two values with a square second source (FM), Mod Depth Amount switches the
//! tremolo depth with it (AM); plus Spread (detune of the left and right side), Slow and Brake, and the Envelope shape with Speed as sensitivity.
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
const GRAPH: &str = include_str!("../demos/fx-tremolo-fm.json");
const PANEL: &str = include_str!("../paneele/fx-tremolo-fm.json");
const NAMEN: [&str; 12] = ["Mix", "Depth", "Speed", "Shape", "Feedback", "Spread", "Mod Depth Amount", "Mod Speed Amount", "Mod Rate", "Mod Source",
                           "Slow", "Brake"];

// knob numbers
const MIX: usize = 1;
const DEPTH: usize = 2;
const SPEED: usize = 3;
const SHAPE: usize = 4;
const FEEDBACK: usize = 5;
const SPREAD: usize = 6;
const MOD_DEPTH: usize = 7;
const MOD_SPEED: usize = 8;
const MOD_RATE: usize = 9;
const MOD_SOURCE: usize = 10;
const SLOW: usize = 11;
const BRAKE: usize = 12;

/// shape selector positions: index / 8 (Sine, Triangle, Peak, Random, Ramp, Square, S&H, Envelope, ADSR)
const fn form(i: usize) -> f32 { i as f32 / 8.0 }

/// the start positions of the knobs as the panel shows them (selectors: index / (options - 1)); the graph itself starts every knob at 0.5
const START: [f32; 12] = [0.9, 0.75, 0.5, 0.0, 0.3, 0.2, 0.46, 0.64, 0.5, 0.125, 0.0, 0.0];

/// the graph with the start table set before the first sample, then `k` on top
fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for (i, v) in START.iter().enumerate() { p.setze_regler(i + 1, *v); }
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// the bare graph: no value set at all, every knob at the 0.5 fill
fn lade_nackt() -> Programm { uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}")) }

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
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-tremolo-fm defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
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
            assert!((pos - START[nr - 1] as f64).abs() < 1e-6, "{}: panel default {pos}, start table {}", c["id"], START[nr - 1]);
            gesehen += 1;
        }
    }
    assert_eq!(gesehen, NAMEN.len(), "every knob has one control");
}

/// the bare state, as a tool or an insert stage of a project loads the device: every knob at 0.5, no value set; five seconds of pink noise at
/// -12 dBFS stay finite and inside +-4
#[test]
fn der_nackte_zustand_bleibt_beschraenkt() {
    let x: Vec<f32> = rosa(240_000).iter().map(|v| v * 10f32.powf(-12.0 / 20.0) / 0.15).collect();
    let p = lade_nackt();
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER]);
    let y = lauf(&mut lade_nackt(), &x);
    println!("MESS fx-tremolo-fm bare 0.5 state, pink noise -12 dBFS: peak {:.3}, rms {:.1} dB", spitze(&y), 20.0 * rms(&y).max(1e-9).log10());
    assert!(spitze(&y) <= 4.0, "peak {}", spitze(&y));
}

/// every knob acts: the knob at its minimum against its maximum, everything else at the start position
#[test]
fn jeder_regler_wirkt() {
    let x = common::musik_probe();
    for nr in 1..=NAMEN.len() {
        let probe = |v: f32| lauf(&mut lade(&[(nr, v)]), &x);
        let (a, b) = (probe(0.0), probe(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-tremolo-fm knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.001, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
}

/// the nine shapes sit on the marks of the knob (position i / 8); every position inside a zone of 1/8 around a mark renders like the mark, and no
/// two shapes render alike
#[test]
fn die_neun_formen_liegen_auf_ihren_marken() {
    let x = rauschen(72_000, 0.5);
    for nr in [SHAPE, MOD_SOURCE] {
        let basis = vec![(MIX, 1.0f32), (DEPTH, 1.0), (SPEED, 0.6), (FEEDBACK, 0.0), (MOD_DEPTH, 0.5), (MOD_SPEED, 0.5), (MOD_RATE, 0.6)];
        let mut bilder: Vec<Vec<(f32, f32)>> = Vec::new();
        for i in 0..9usize {
            let render = |pos: f32| { let mut k = basis.clone(); k.push((nr, pos)); lauf(&mut lade(&k), &x) };
            let marke = render(form(i));
            let (unten, oben) = (i as f32 / 8.0 - 0.05, i as f32 / 8.0 + 0.05);
            for pos in [unten.max(0.0), oben.min(1.0)] {
                let y = render(pos);
                assert!(marke.iter().zip(&y).all(|(a, b)| a.0.to_bits() == b.0.to_bits() && a.1.to_bits() == b.1.to_bits()),
                        "knob {nr}: position {pos} does not render like the mark {i}");
            }
            bilder.push(marke);
        }
        for i in 0..9 {
            for j in i + 1..9 {
                let d = bilder[i].iter().zip(&bilder[j]).fold(0.0f32, |m, (a, b)| m.max((a.0 - b.0).abs()));
                assert!(d > 1e-3, "knob {nr}: shapes {i} and {j} render alike ({d})");
            }
        }
    }
}

#[test]
fn mix_null_ist_der_eingang() {
    let x = rauschen(48_000, 0.4);
    let y = lauf(&mut lade(&[(MIX, 0.0)]), &x);
    assert!(y.iter().zip(&x).all(|(o, i)| o.0.to_bits() == i.to_bits() && o.1.to_bits() == i.to_bits()), "Mix 0 is not the dry input bit for bit");
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(MIX, 1.0f32), (FEEDBACK, 0.7), (SPREAD, 0.6), (SHAPE, form(3)), (MOD_SOURCE, form(6)), (MOD_SPEED, 0.8), (MOD_RATE, 0.8)];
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
        // the loop at its limit: Feedback at its maximum with Spread at both ends
        for sp in [0.0f32, 1.0] {
            let y = lauf(&mut lade(&[(FEEDBACK, 1.0), (SPREAD, sp), (MIX, 1.0), (DEPTH, 0.0)]), x);
            println!("MESS extremes {name}, Feedback 95 % Spread {sp} Depth 0: peak {:.3}", spitze(&y));
            assert!(spitze(&y) <= 4.0, "{name}: Feedback 95 %, Spread {sp}: peak {}", spitze(&y));
        }
    }
    println!("MESS extremes: largest peak of a single knob at an end {groesste:.3}");
}

// -------------------------------------------------------------------------------------------------- measured properties

/// Settings of a clean tremolo read-out: Mix 100 %, Depth 100 %, Speed 2 Hz (position 0.5), Sine, no feedback, no spread, no AM, no FM, Slow
/// and Brake off.
fn sauber() -> Vec<(usize, f32)> {
    vec![(MIX, 1.0), (DEPTH, 1.0), (SPEED, 0.5), (SHAPE, 0.0), (FEEDBACK, 0.0), (SPREAD, 0.0), (MOD_DEPTH, 0.0), (MOD_SPEED, 0.0), (MOD_RATE, 0.5),
         (MOD_SOURCE, 0.0), (SLOW, 0.0), (BRAKE, 0.0)]
}

/// the level envelope of the left side: rms over blocks of 10 ms (ten periods of 1 kHz); block i is centred at (i + 0.5) / 100 s
fn huellkurve(y: &[(f32, f32)]) -> Vec<f64> {
    y.chunks_exact(480).map(|c| (c.iter().map(|v| (v.0 as f64).powi(2)).sum::<f64>() / 480.0).sqrt()).collect()
}

fn zeit(i: usize) -> f64 { (i as f64 + 0.5) / 100.0 }

/// extremes of the envelope between two times
fn grenzen(e: &[f64], von: f64, bis: f64) -> (f64, f64) {
    let w: Vec<f64> = e.iter().enumerate().filter(|(i, _)| zeit(*i) >= von && zeit(*i) <= bis).map(|(_, v)| *v).collect();
    (w.iter().cloned().fold(f64::MAX, f64::min), w.iter().cloned().fold(0.0, f64::max))
}

/// times of the rising crossings of the middle between the extremes of the whole window `von..bis` (linear interpolation)
fn aufsteigend(e: &[f64], von: f64, bis: f64, mitte: f64) -> Vec<f64> {
    let mut t = Vec::new();
    for i in 1..e.len() {
        if zeit(i) < von || zeit(i) > bis { continue; }
        if e[i - 1] < mitte && e[i] >= mitte { t.push(zeit(i - 1) + 0.01 * (mitte - e[i - 1]) / (e[i] - e[i - 1])); }
    }
    t
}

fn ton(k: &[(usize, f32)], sekunden: usize) -> Vec<f64> {
    let x = sinus(1000.0, sekunden * 48_000, 0.5);
    huellkurve(&lauf(&mut lade(k), &x))
}

#[test]
fn das_tremolo_laeuft_mit_der_geschwindigkeit_des_reglers() {
    // Speed position 0.5 = 2 Hz: the envelope of a 1 kHz tone crosses its middle upwards twice a second
    let e = ton(&sauber(), 6);
    let (lo, hi) = grenzen(&e, 1.0, 5.0);
    let t = aufsteigend(&e, 1.0, 5.0, 0.5 * (lo + hi));
    let rate = (t.len() - 1) as f64 / (t[t.len() - 1] - t[0]);
    println!("MESS tremolo: {} rising crossings in 4 s, rate {rate:.4} Hz, envelope {lo:.4} .. {hi:.4}", t.len());
    assert!((rate - 2.0).abs() < 0.04, "rate {rate} Hz, expected 2");
    assert!(lo < 0.05 * hi, "Depth 100 %: the dip reaches only {lo} of {hi}");
    // Speed position 1 = 20 Hz is ten times faster
    let mut k = sauber();
    k.push((SPEED, 1.0));
    let e = ton(&k, 4);
    let (lo, hi) = grenzen(&e, 1.0, 3.0);
    let t = aufsteigend(&e, 1.0, 3.0, 0.5 * (lo + hi));
    let rate = (t.len() - 1) as f64 / (t[t.len() - 1] - t[0]);
    println!("MESS tremolo at the top of the knob: rate {rate:.3} Hz");
    assert!((rate - 20.0).abs() < 0.8, "rate {rate} Hz, expected 20");
    // Depth 0: the level stays put
    let mut k = sauber();
    k.push((DEPTH, 0.0));
    let e = ton(&k, 4);
    let (lo, hi) = grenzen(&e, 1.0, 3.9);
    let db = 20.0 * (hi / lo).log10();
    println!("MESS Depth 0: envelope {lo:.5} .. {hi:.5}, swing {db:.3} dB");
    assert!(db < 0.2, "Depth 0: the level moves by {db} dB");
}

#[test]
fn mod_speed_amount_schaltet_die_rate_zwischen_zwei_werten() {
    // second source Square at 0.25 Hz (Mod Rate position 0 = 1/8 of 2 Hz), Mod Speed Amount 0.5 = one octave: 4 Hz for the first 2 s, 1 Hz for
    // the next 2 s (the square starts high)
    let mut k = sauber();
    k.extend_from_slice(&[(MOD_SOURCE, form(5)), (MOD_RATE, 0.0), (MOD_SPEED, 0.5)]);
    let e = ton(&k, 4);
    let (lo, hi) = grenzen(&e, 0.1, 3.9);
    let mitte = 0.5 * (lo + hi);
    let (erst, dann) = (aufsteigend(&e, 0.1, 1.9, mitte), aufsteigend(&e, 2.1, 3.9, mitte));
    println!("MESS FM: {} rising crossings in 0.1..1.9 s (4 Hz expected: 7), {} in 2.1..3.9 s (1 Hz expected: 1 or 2)", erst.len(), dann.len());
    assert!((6..=8).contains(&erst.len()), "{} crossings at the fast rate", erst.len());
    assert!((1..=2).contains(&dann.len()), "{} crossings at the slow rate", dann.len());
    let iv = erst.windows(2).map(|w| w[1] - w[0]).sum::<f64>() / (erst.len() - 1) as f64;
    println!("MESS FM: mean period in the fast half {:.4} s (0.25 expected)", iv);
    assert!((iv - 0.25).abs() < 0.01, "period {iv} s");
    // Mod Speed Amount 0: no FM, the rate stays 2 Hz in both halves
    k.push((MOD_SPEED, 0.0));
    let e = ton(&k, 4);
    let (lo, hi) = grenzen(&e, 0.1, 3.9);
    let (erst, dann) = (aufsteigend(&e, 0.1, 1.9, 0.5 * (lo + hi)), aufsteigend(&e, 2.1, 3.9, 0.5 * (lo + hi)));
    println!("MESS FM off: {} and {} crossings (3 or 4 each)", erst.len(), dann.len());
    assert!((3..=4).contains(&erst.len()) && (3..=4).contains(&dann.len()));
}

#[test]
fn mod_depth_amount_schaltet_die_tiefe_zwischen_zwei_werten() {
    // second source Square at 0.25 Hz, Mod Depth Amount 100 %: while the square is high the depth is 0 (first 2 s), while it is low the depth
    // is the full Depth (next 2 s)
    let mut k = sauber();
    k.extend_from_slice(&[(MOD_SOURCE, form(5)), (MOD_RATE, 0.0), (MOD_DEPTH, 1.0)]);
    let e = ton(&k, 4);
    let (lo1, hi1) = grenzen(&e, 0.3, 1.9);
    let (lo2, hi2) = grenzen(&e, 2.3, 3.9);
    let (db1, db2) = (20.0 * (hi1 / lo1).log10(), 20.0 * (hi2 / lo2.max(1e-9)).log10());
    println!("MESS AM: swing {db1:.3} dB while the second source is high, {db2:.1} dB while it is low");
    assert!(db1 < 0.5, "depth not switched off: {db1} dB");
    assert!(db2 > 25.0, "depth not on: {db2} dB");
    // Mod Depth Amount 50 %: the depth drops to half: the dip reaches 0.5 of the peak
    k.push((MOD_DEPTH, 0.5));
    let e = ton(&k, 4);
    let (lo, hi) = grenzen(&e, 0.3, 1.9);
    println!("MESS AM 50 %: dip {lo:.4} of {hi:.4} = {:.3} (0.5 expected)", lo / hi);
    assert!((lo / hi - 0.5).abs() < 0.03, "dip {}", lo / hi);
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
fn spread_verstimmt_links_hoch_und_rechts_runter() {
    // Spread 30 cent (position 1), Depth 0 so that the tremolo stays out of the way, Mix 100 %, a 1 kHz sine at -6 dBFS
    let x = sinus(1000.0, 3 * 48_000, 0.5);
    let cent = |f: f64| 1200.0 * (f / 1000.0).log2();
    for (pos, soll) in [(1.0f32, 30.0f64), (0.5, 15.0), (0.0, 0.0)] {
        let mut k = sauber();
        k.extend_from_slice(&[(DEPTH, 0.0), (SPREAD, pos)]);
        let y = lauf(&mut lade(&k), &x);
        let (l, r): (Vec<f32>, Vec<f32>) = y[48_000..].iter().cloned().unzip();
        let (fl, fr) = (frequenz(&l), frequenz(&r));
        println!("MESS spread {soll} ct: left {fl:.3} Hz ({:.2} ct), right {fr:.3} Hz ({:.2} ct)", cent(fl), cent(fr));
        assert!((cent(fl) - soll).abs() < 2.0 && (cent(fr) + soll).abs() < 2.0, "left {} ct, right {} ct", cent(fl), cent(fr));
    }
}

#[test]
fn slow_teilt_die_rate_und_brake_haelt_das_tremolo_an() {
    // Slow: 2 Hz becomes 0.5 Hz
    let mut k = sauber();
    k.push((SLOW, 1.0));
    let e = ton(&k, 9);
    let (lo, hi) = grenzen(&e, 1.0, 8.0);
    let t = aufsteigend(&e, 1.0, 8.0, 0.5 * (lo + hi));
    let rate = (t.len() - 1) as f64 / (t[t.len() - 1] - t[0]);
    println!("MESS Slow: rate {rate:.4} Hz over {} crossings (0.5 expected)", t.len());
    assert!((rate - 0.5).abs() < 0.02, "rate {rate} Hz");
    // Brake held from the start: the tremolo stands still after the glide; released at 4 s it runs again
    let mut p = lade(&sauber());
    p.setze_regler(BRAKE, 1.0);
    let x = sinus(1000.0, 4 * 48_000, 0.5);
    let e1 = huellkurve(&lauf(&mut p, &x));
    let (lo, hi) = grenzen(&e1, 3.0, 3.99);
    // the swing is measured against the level of the tone (rms 0.354), not against the held value, which may sit near the dip
    println!("MESS Brake held: envelope {lo:.5} .. {hi:.5} between 3 and 4 s (swing {:.5} of the tone level, a running 2 Hz tremolo swings 1.0)", (hi - lo) / 0.3536);
    assert!((hi - lo) / 0.3536 < 0.01, "the tremolo still moves under Brake");
    p.setze_regler(BRAKE, 0.0);
    let e2 = huellkurve(&lauf(&mut p, &x));
    let (lo, hi) = grenzen(&e2, 1.0, 3.99);
    let t = aufsteigend(&e2, 1.0, 3.99, 0.5 * (lo + hi));
    println!("MESS Brake released: {} rising crossings in 1..4 s after the release (6 expected), dip {lo:.4} of {hi:.4}", t.len());
    assert!(t.len() >= 5, "the tremolo did not restart: {} crossings", t.len());
}

#[test]
fn unter_envelope_ist_speed_die_empfindlichkeit() {
    // Shape Envelope: the gain follows the input level. A tone at 0.5 for two seconds, then at 0.05 (-20 dB) for two seconds, Depth 100 %. The
    // quiet part comes out lower by more than the 20 dB of the input (an expander); raising Speed (here the sensitivity) opens it.
    let mut x = sinus(1000.0, 2 * 48_000, 0.5);
    x.extend(sinus(1000.0, 2 * 48_000, 0.05));
    let unterschied = |speed: f32| {
        let mut k = sauber();
        k.extend_from_slice(&[(SHAPE, form(7)), (SPEED, speed)]);
        let e = huellkurve(&lauf(&mut lade(&k), &x));
        let pegel = |von: f64, bis: f64| { let (_, hi) = grenzen(&e, von, bis); 20.0 * hi.log10() };
        pegel(1.5, 1.95) - pegel(3.5, 3.95)
    };
    let (a, b) = (unterschied(0.5), unterschied(1.0));
    println!("MESS Envelope shape: loud against quiet {a:.1} dB at Speed 2 Hz, {b:.1} dB at Speed 20 Hz (input difference 20 dB)");
    assert!(a > 28.0, "no expansion at the middle sensitivity: {a} dB");
    assert!(b < a - 8.0, "the sensitivity does not open the gain: {b} dB against {a} dB");
}

/// CPU time this thread has run, in ns (Linux scheduler statistics); the machine is shared, wall time of a test thread includes waiting
fn cpu_ns() -> Option<u64> {
    std::fs::read_to_string("/proc/thread-self/schedstat").ok()?.split_whitespace().next()?.parse().ok()
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let schwer = vec![(SHAPE, form(7)), (MOD_SOURCE, form(8)), (FEEDBACK, 0.8), (SPREAD, 0.7)];
    for (name, k) in [("defaults", vec![]), ("Envelope, ADSR, Feedback 76 %, Spread 21 cent", schwer)] {
        // the best of three runs (the machine is shared; CPU time of the thread, not wall time); the checksum keeps the work from being optimised away
        let mut ns = f64::MAX;
        let mut s = 0.0f32;
        for _ in 0..3 {
            let mut p = lade(&k);
            s = 0.0;
            let (a, c0) = (std::time::Instant::now(), cpu_ns());
            for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
            let dauer = match (c0, cpu_ns()) { (Some(c0), Some(c1)) => (c1 - c0) as f64, _ => a.elapsed().as_nanos() as f64 };
            ns = ns.min(dauer / x.len() as f64);
        }
        println!("MESS cost fx-tremolo-fm {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints of the graph at its bare 0.5 fill (None) and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were written by
/// the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-tremolo-fm", GRAPH, &render_hilfe::start_liste(&START), 0x754e8884ff951687);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-tremolo-fm", GRAPH, &[(None, 0x3c8aaa5edcf9d90c), (Some(0.2), 0x089fe96ec1cc7211), (Some(0.8), 0xee03da77d36b71b2)]);
}
