//! Rotor device (demos/fx-rotor.json), built by `build_rotor.py` from `kreuz` (crossover), two quadrature oscillators (add and mul blocks),
//! `leitung` (two delay lines per system), `svf`, `lfo`, `sh`, `folger`, `adsr`, `wahl`, `glatt` and `transponiere`: two counter-rotating
//! systems (a rotor for the lows, a horn for the highs), each heard by two virtual microphones as a level swing, a delay swing (Doppler) and a
//! pan swing; a second source modulates both speeds.
//! Pins: loads as a stereo effect with the known knob names, the panel defaults are the graph's start positions, finite and audible at the
//! defaults, every knob acts, Mix 0 is the dry input bit for bit, no allocation in the real-time path, a reset renders like a fresh load,
//! every knob at its minimum and at its maximum on pink noise and on a 60 Hz sine stays finite and inside +-4, and the render fingerprints.
//! Measured properties: each system turns at its own knob (rising crossings of the level envelope of a tone in its band, 0.1 Hz as a period of
//! 10 s), the horn at 20 Hz puts sidebands 20 Hz either side of a 1 kHz carrier, Balance separates the two bands, Brake brings the horn to a
//! stand and Release returns it, Retrigger sends the phase back to its start, Slow divides the speeds by four.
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
const GRAPH: &str = include_str!("../demos/fx-rotor.json");
const PANEL: &str = include_str!("../paneele/fx-rotor.json");
const NAMEN: [&str; 12] = ["Mix", "Type", "Rotor Speed", "Horn Speed", "Balance", "Hicut", "Mod Amount", "Mod Rate", "Mod Source", "Slow", "Brake",
                           "Retrigger"];

// knob numbers
const MIX: usize = 1;
const TYP: usize = 2;
const ROTOR: usize = 3;
const HORN: usize = 4;
const BALANCE: usize = 5;
const HICUT: usize = 6;
const MOD_AMOUNT: usize = 7;
const MOD_RATE: usize = 8;
const MOD_SOURCE: usize = 9;
const SLOW: usize = 10;
const BRAKE: usize = 11;
const RETRIGGER: usize = 12;

/// the speed knobs run 0.1 .. 20 Hz, geometric
fn pos(hz: f64) -> f32 { ((hz / 0.1).ln() / (20.0f64 / 0.1).ln()) as f32 }

/// shape selector positions of Mod Source: index / 8 (Sine, Triangle, Peak, Random, Ramp, Square, S&H, Envelope, ADSR)
const fn form(i: usize) -> f32 { i as f32 / 8.0 }

/// the start positions of the knobs as the panel shows them (selectors: index / (options - 1)); Rotor 0.8 Hz and Horn 6.5 Hz; the graph itself
/// starts every knob at 0.5
const START: [f32; 12] = [0.9, 0.0, 0.3925, 0.7879, 0.5, 0.2, 0.2, 0.5, 0.0, 0.0, 0.0, 0.0];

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
    assert_eq!(p.latenz(), 0, "no latency");
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    let n: Vec<&str> = paare.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-rotor defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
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
/// -12 dBFS (rms) stay finite and inside +-4
#[test]
fn der_nackte_zustand_bleibt_beschraenkt() {
    let x: Vec<f32> = rosa(240_000).iter().map(|v| v * 10f32.powf(-12.0 / 20.0) / 0.15).collect();
    assert_eq!(lade_nackt().regler_vorgaben(), [0.5f32; REGLER]);
    let y = lauf(&mut lade_nackt(), &x);
    println!("MESS fx-rotor bare 0.5 state, pink noise -12 dBFS: peak {:.3}, rms {:.1} dB", spitze(&y), 20.0 * rms(&y).max(1e-9).log10());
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
        println!("MESS sweep fx-rotor knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.001, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
}

/// the nine shapes of Mod Source sit on the marks of the knob (position i / 8); every position inside a zone of 1/8 around a mark renders like
/// the mark, and no two shapes render alike
#[test]
fn die_neun_formen_liegen_auf_ihren_marken() {
    let x = rauschen(72_000, 0.5);
    let basis = vec![(MIX, 1.0f32), (ROTOR, 0.6), (HORN, 0.7), (MOD_AMOUNT, 0.5), (MOD_RATE, 0.6)];
    let mut bilder: Vec<Vec<(f32, f32)>> = Vec::new();
    for i in 0..9usize {
        let render = |p: f32| { let mut k = basis.clone(); k.push((MOD_SOURCE, p)); lauf(&mut lade(&k), &x) };
        let marke = render(form(i));
        let (unten, oben) = (i as f32 / 8.0 - 0.05, i as f32 / 8.0 + 0.05);
        for p in [unten.max(0.0), oben.min(1.0)] {
            let y = render(p);
            assert!(marke.iter().zip(&y).all(|(a, b)| a.0.to_bits() == b.0.to_bits() && a.1.to_bits() == b.1.to_bits()),
                    "position {p} does not render like the mark {i}");
        }
        bilder.push(marke);
    }
    for i in 0..9 {
        for j in i + 1..9 {
            let d = bilder[i].iter().zip(&bilder[j]).fold(0.0f32, |m, (a, b)| m.max((a.0 - b.0).abs()));
            assert!(d > 1e-3, "shapes {i} and {j} render alike ({d})");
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
    let einstellung = [(MIX, 1.0f32), (ROTOR, 0.8), (HORN, 0.9), (MOD_SOURCE, form(6)), (MOD_AMOUNT, 0.8), (MOD_RATE, 0.8), (TYP, 1.0)];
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
        // both speeds at 20 Hz with the largest FM and the shortest crossover
        let y = lauf(&mut lade(&[(MIX, 1.0), (ROTOR, 1.0), (HORN, 1.0), (MOD_AMOUNT, 1.0), (MOD_RATE, 1.0), (TYP, 1.0), (BALANCE, 0.0)]), x);
        println!("MESS extremes {name}, both speeds 20 Hz, FM 100 %, Giant, Balance -1: peak {:.3}", spitze(&y));
        assert!(spitze(&y) <= 4.0, "{name}: fast and wide: peak {}", spitze(&y));
    }
    println!("MESS extremes: largest peak of a single knob at an end {groesste:.3}");
}

// -------------------------------------------------------------------------------------------------- measured properties

/// Settings of a clean read-out: Mix 100 %, Standard, Balance centre, Hicut open, no FM, Slow, Brake and Retrigger off; the speeds are given.
fn sauber(rotor: f64, horn: f64) -> Vec<(usize, f32)> {
    vec![(MIX, 1.0), (TYP, 0.0), (ROTOR, pos(rotor)), (HORN, pos(horn)), (BALANCE, 0.5), (HICUT, 0.0), (MOD_AMOUNT, 0.0), (MOD_RATE, 0.5),
         (MOD_SOURCE, 0.0), (SLOW, 0.0), (BRAKE, 0.0), (RETRIGGER, 0.0)]
}

/// the level envelope of the left side: rms over blocks of 10 ms (a whole number of periods of 200 Hz and of 3 kHz); block i is centred at
/// (i + 0.5) / 100 s
fn huellkurve(y: &[(f32, f32)]) -> Vec<f64> {
    y.chunks_exact(480).map(|c| (c.iter().map(|v| (v.0 as f64).powi(2)).sum::<f64>() / 480.0).sqrt()).collect()
}

fn zeit(i: usize) -> f64 { (i as f64 + 0.5) / 100.0 }

/// extremes of the envelope between two times
fn grenzen(e: &[f64], von: f64, bis: f64) -> (f64, f64) {
    let w: Vec<f64> = e.iter().enumerate().filter(|(i, _)| zeit(*i) >= von && zeit(*i) <= bis).map(|(_, v)| *v).collect();
    (w.iter().cloned().fold(f64::MAX, f64::min), w.iter().cloned().fold(0.0, f64::max))
}

/// times of the rising crossings of `mitte` between `von` and `bis` (linear interpolation)
fn aufsteigend(e: &[f64], von: f64, bis: f64, mitte: f64) -> Vec<f64> {
    let mut t = Vec::new();
    for i in 1..e.len() {
        if zeit(i) < von || zeit(i) > bis { continue; }
        if e[i - 1] < mitte && e[i] >= mitte { t.push(zeit(i - 1) + 0.01 * (mitte - e[i - 1]) / (e[i] - e[i - 1])); }
    }
    t
}

fn ton(k: &[(usize, f32)], f: f64, sekunden: usize) -> Vec<f64> {
    huellkurve(&lauf(&mut lade(k), &sinus(f, sekunden * 48_000, 0.5)))
}

/// mean rate of the swing of an envelope in Hz over `von..bis`
fn drehzahl(e: &[f64], von: f64, bis: f64) -> (f64, usize) {
    let (lo, hi) = grenzen(e, von, bis);
    let t = aufsteigend(e, von, bis, 0.5 * (lo + hi));
    ((t.len() - 1) as f64 / (t[t.len() - 1] - t[0]), t.len())
}

#[test]
fn jedes_system_dreht_mit_seinem_regler() {
    // Rotor 0.8 Hz, Horn 6.5 Hz: a 200 Hz tone sits in the rotor band, a 3 kHz tone in the horn band; each swings at its own speed
    let k = sauber(0.8, 6.5);
    let (r, nr) = drehzahl(&ton(&k, 200.0, 12), 1.0, 11.5);
    let (h, nh) = drehzahl(&ton(&k, 3000.0, 6), 0.5, 5.5);
    println!("MESS rotor band: {nr} rising crossings, {r:.4} Hz (0.8 expected); horn band: {nh} crossings, {h:.4} Hz (6.5 expected)");
    assert!((r - 0.8).abs() < 0.8 * 0.02, "rotor {r} Hz");
    assert!((h - 6.5).abs() < 6.5 * 0.02, "horn {h} Hz");
    // swapped: the same tones now follow the other knob
    let k = sauber(5.0, 1.25);
    let (r, _) = drehzahl(&ton(&k, 200.0, 6), 0.5, 5.5);
    let (h, _) = drehzahl(&ton(&k, 3000.0, 12), 1.0, 11.5);
    println!("MESS swapped: rotor band {r:.4} Hz (5 expected), horn band {h:.4} Hz (1.25 expected)");
    assert!((r - 5.0).abs() < 0.1 && (h - 1.25).abs() < 0.025, "rotor {r} Hz, horn {h} Hz");
    // the bottom of the knob: 0.1 Hz is a period of 10 s
    let k = sauber(0.1, 0.1);
    let e = ton(&k, 200.0, 26);
    let (lo, hi) = grenzen(&e, 0.0, 26.0);
    let t = aufsteigend(&e, 0.0, 26.0, 0.5 * (lo + hi));
    println!("MESS 0.1 Hz: rising crossings at {t:.3?} s, period {:.3} s", t[1] - t[0]);
    assert!(t.len() >= 2 && (t[1] - t[0] - 10.0).abs() < 0.2, "period {:?}", t);
    // the top of the knob: 20 Hz
    let (h, _) = drehzahl(&ton(&sauber(20.0, 20.0), 3000.0, 4), 0.5, 3.5);
    println!("MESS top of the knob: horn band {h:.3} Hz (20 expected)");
    assert!((h - 20.0).abs() < 0.4, "horn {h} Hz");
}

/// the frequency of a spectral peak between `von` and `bis` Hz (Hann window, parabolic interpolation on the log magnitude), and its level
fn spitze_im_band(x: &[f32], von: f64, bis: f64) -> (f64, f64) {
    let n = x.len();
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(n);
    let mut e: Vec<f64> = x.iter().enumerate().map(|(i, v)| *v as f64 * (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos())).collect();
    let mut s = fft.make_output_vec();
    fft.process(&mut e, &mut s).unwrap();
    let db: Vec<f64> = s.iter().map(|c| c.norm().max(1e-12).ln()).collect();
    let bin = |f: f64| (f * n as f64 / SR as f64).round() as usize;
    let m = (bin(von)..=bin(bis)).max_by(|a, b| db[*a].total_cmp(&db[*b])).unwrap();
    let (a, b, c) = (db[m - 1], db[m], db[m + 1]);
    let delta = 0.5 * (a - c) / (a - 2.0 * b + c);
    ((m as f64 + delta) * SR as f64 / n as f64, b / std::f64::consts::LN_10 * 20.0)
}

#[test]
fn das_horn_setzt_seitenbaender_im_abstand_der_drehzahl() {
    // Horn 20 Hz, a 1 kHz carrier: the strongest side peaks sit 20 Hz either side (0.5 Hz allowed)
    let x = sinus(1000.0, 8 * 48_000, 0.5);
    let y = lauf(&mut lade(&sauber(1.0, 20.0)), &x);
    let l: Vec<f32> = y[2 * 48_000..].iter().map(|v| v.0).collect();
    let (_, traeger) = spitze_im_band(&l, 990.0, 1010.0);
    let (fo, po) = spitze_im_band(&l, 1005.0, 1045.0);
    let (fu, pu) = spitze_im_band(&l, 955.0, 995.0);
    println!("MESS sidebands: carrier {traeger:.1} dB, upper {fo:.3} Hz ({:.1} dB), lower {fu:.3} Hz ({:.1} dB)", po - traeger, pu - traeger);
    assert!((fo - 1020.0).abs() < 0.5 && (fu - 980.0).abs() < 0.5, "sidebands at {fo} and {fu} Hz");
    assert!(po - traeger > -20.0 && pu - traeger > -20.0, "sidebands only {} and {} dB under the carrier", po - traeger, pu - traeger);
}

/// level of a tone in dB over the whole of a render of `sekunden` (rms of both sides)
fn pegel(k: &[(usize, f32)], f: f64, sekunden: usize) -> f64 {
    20.0 * (rms(&lauf(&mut lade(k), &sinus(f, sekunden * 48_000, 0.5))[48_000..]) as f64).max(1e-9).log10()
}

#[test]
fn balance_trennt_rotor_und_horn() {
    let mut k = sauber(0.8, 6.5);
    let mut messen = |bal: f32| { k.retain(|(n, _)| *n != BALANCE); k.push((BALANCE, bal)); (pegel(&k, 200.0, 5), pegel(&k, 3000.0, 5)) };
    let (r0, h0) = messen(0.0);   // Balance -1: rotor only
    let (rm, hm) = messen(0.5);
    let (r1, h1) = messen(1.0);   // Balance +1: horn only
    println!("MESS balance: 200 Hz / 3 kHz at -1: {r0:.1} / {h0:.1} dB, at 0: {rm:.1} / {hm:.1} dB, at +1: {r1:.1} / {h1:.1} dB");
    assert!(r0 - h0 > 40.0, "Balance -1 leaves the horn band {} dB under the rotor band", r0 - h0);
    assert!(h1 - r1 > 40.0, "Balance +1 leaves the rotor band {} dB under the horn band", h1 - r1);
    assert!(r0 - rm > 5.0 && r0 - rm < 7.0, "the favoured band gains {} dB (6 expected)", r0 - rm);
}

#[test]
fn brake_haelt_das_horn_an_und_loslassen_bringt_es_zurueck() {
    // Horn 6.5 Hz on a 3 kHz tone; 2 s running, Brake for 5 s, then released for 5 s
    let mut p = lade(&sauber(0.8, 6.5));
    let x = sinus(3000.0, 2 * 48_000, 0.5);
    let mut y = lauf(&mut p, &x);
    p.setze_regler(BRAKE, 1.0);
    y.extend(lauf(&mut p, &sinus(3000.0, 5 * 48_000, 0.5)));
    p.setze_regler(BRAKE, 0.0);
    y.extend(lauf(&mut p, &sinus(3000.0, 5 * 48_000, 0.5)));
    let e = huellkurve(&y);
    let (lo, hi) = grenzen(&e, 0.3, 1.99);
    let swing = |von: f64, bis: f64| { let (a, b) = grenzen(&e, von, bis); (b - a) / (hi - lo) };
    let (s_anfang, s_eine, s_zwei) = (swing(2.0, 2.4), swing(3.0, 3.99), swing(4.0, 6.99));
    println!("MESS brake: running swing {lo:.4} .. {hi:.4}; relative swing in the first 0.4 s of Brake {s_anfang:.3}, 1.0 .. 2.0 s {s_eine:.4}, 2.0 .. 5.0 s {s_zwei:.5}");
    assert!(s_anfang > 0.3, "the horn does not run when Brake begins");
    assert!(s_eine < 0.03, "after 1 s of Brake the horn still swings by {s_eine}");
    assert!(s_zwei < 0.003, "after 2 s of Brake the horn still swings by {s_zwei}");
    let (r, n) = drehzahl(&e, 9.0, 11.99);
    println!("MESS release: {n} rising crossings in 2 .. 5 s after the release, rate {r:.3} Hz (6.5 expected)");
    assert!((r - 6.5).abs() < 0.3, "rate after the release {r} Hz");
}

#[test]
fn retrigger_schickt_die_phase_an_den_anfang() {
    // a horn at 6.5 Hz runs for 3.003 s, Retrigger is held for 0.5 s; after the release the first rising crossing comes as late after the
    // release as in a fresh start after its start
    let ton3k = |s: f64| sinus(3000.0, (s * 48_000.0) as usize, 0.5);
    let frisch = huellkurve(&lauf(&mut lade(&sauber(0.8, 6.5)), &ton3k(2.0)));
    let (lo, hi) = grenzen(&frisch, 0.3, 1.99);
    let t_frisch = aufsteigend(&frisch, 0.0, 2.0, 0.5 * (lo + hi))[0];
    let mut p = lade(&sauber(0.8, 6.5));
    let mut y = lauf(&mut p, &ton3k(3.003));
    p.setze_regler(RETRIGGER, 1.0);
    y.extend(lauf(&mut p, &ton3k(0.5)));
    p.setze_regler(RETRIGGER, 0.0);
    let loslassen = y.len() as f64 / 48_000.0;
    y.extend(lauf(&mut p, &ton3k(2.0)));
    let e = huellkurve(&y);
    let t_nach = aufsteigend(&e, loslassen, loslassen + 2.0, 0.5 * (lo + hi))[0] - loslassen;
    // while it is held the swing stands still
    let halten = grenzen(&e, 3.1, 3.45);
    println!("MESS retrigger: first rising crossing {t_frisch:.4} s after the start, {t_nach:.4} s after the release; held envelope {:.4} .. {:.4}", halten.0, halten.1);
    assert!((t_frisch - t_nach).abs() < 0.015, "fresh {t_frisch} s, after the release {t_nach} s");
    assert!((halten.1 - halten.0) / (hi - lo) < 0.03, "the swing moves while Retrigger is held");
}

#[test]
fn slow_teilt_beide_drehzahlen_durch_vier() {
    let mut k = sauber(0.8, 6.5);
    k.retain(|(n, _)| *n != SLOW);
    k.push((SLOW, 1.0));
    let (h, n) = drehzahl(&ton(&k, 3000.0, 9), 1.0, 8.5);
    let (r, _) = drehzahl(&ton(&k, 200.0, 24), 2.0, 23.0);
    println!("MESS Slow: horn band {h:.4} Hz over {n} crossings (1.625 expected), rotor band {r:.4} Hz (0.2 expected)");
    assert!((h - 1.625).abs() < 0.04 && (r - 0.2).abs() < 0.01, "horn {h} Hz, rotor {r} Hz");
}

/// CPU time this thread has run, in ns (Linux scheduler statistics); the machine is shared, wall time of a test thread includes waiting
fn cpu_ns() -> Option<u64> {
    std::fs::read_to_string("/proc/thread-self/schedstat").ok()?.split_whitespace().next()?.parse().ok()
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let schwer = vec![(MOD_SOURCE, form(8)), (MOD_AMOUNT, 0.8), (HORN, 1.0), (TYP, 1.0)];
    for (name, k) in [("defaults", vec![]), ("ADSR, FM 80 %, Horn 20 Hz, Giant", schwer)] {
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
        println!("MESS cost fx-rotor {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints of the graph at its bare 0.5 fill (None) and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were written by
/// the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-rotor", GRAPH, &render_hilfe::start_liste(&START), 0x24d8245889979467);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-rotor", GRAPH, &[(None, 0x3bff09b57fd8b4ec), (Some(0.2), 0x6a21e855aab74336), (Some(0.8), 0x67fc246c2811f57d)]);
}
