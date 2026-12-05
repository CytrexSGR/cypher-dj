//! Stereo Room device (demos/fx-hall-stereoraum.json), built by `build_reverb_stereoraum.py` from existing blocks: fdn, multitap, eq, leitung, saett.
//! Pins: loads as a stereo effect with the 0.5 fill and the twelve knob names, finite and audible at the defaults, every knob acts, Mix 0 is the dry
//! input (within -120 dB), no allocation in the real-time path, reset renders like fresh, every knob at its minimum and maximum (and
//! all together) stays finite and inside +-4 on pink noise and on a 60 Hz sine at -6 dBFS, the stored render fingerprints at three settings, and
//! three measured properties: the Decay knob sets the RT60 (2 s gives 1.6 .. 2.4 s, Diffusion leaves it alone), Predelay at its maximum delays the
//! reverb by 999 ms, Position moves the balance from early to late reflections. Also: Kill, Low Gain and High Gain. `kosten` (ignored) prints the
//! cost at the defaults.
use baukasten_dsp::{uebersetze, Programm, REGLER};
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
const HALL: &str = include_str!("../demos/fx-hall-stereoraum.json");
const NAMEN: [&str; 12] = ["Mix", "Predelay", "Decay", "Position", "Diffusion", "Low Frequency", "Low Gain", "High Frequency", "High Gain", "Input", "Output", "Kill"];
// knob numbers
const MIX: usize = 1;
const PRE: usize = 2;
const DECAY: usize = 3;
const POS: usize = 4;
const DIF: usize = 5;
const LG: usize = 7;
const HG: usize = 9;
const INPUT: usize = 10;
const OUTPUT: usize = 11;
const KILL: usize = 12;
/// latency of the output limiter in samples (0.5 ms at 48 kHz, less one)
const LATENZ: usize = 23;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(HALL, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// Pink noise (Paul Kellet's economy filter on white noise), scaled to an rms of 0.25
fn rosa(n: usize) -> Vec<f32> {
    let w = rauschen(n, 1.0);
    let (mut b0, mut b1, mut b2) = (0.0f32, 0.0f32, 0.0f32);
    let y: Vec<f32> = w.iter().map(|&x| {
        b0 = 0.99765 * b0 + x * 0.0990460;
        b1 = 0.96300 * b1 + x * 0.2965164;
        b2 = 0.57000 * b2 + x * 1.0526913;
        b0 + b1 + b2 + x * 0.1848
    }).collect();
    let rms = (y.iter().map(|v| v * v).sum::<f32>() / n as f32).sqrt();
    y.iter().map(|v| v / rms * 0.25).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }
fn db(y: &[(f32, f32)]) -> f32 { 20.0 * rms(y).max(1e-12).log10() }

fn impuls(n: usize) -> Vec<f32> { let mut x = vec![0.0; n]; x[0] = 0.5; x }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    // the pre-delay is creative and not reported; the output limiter (0.5 ms look-ahead, 24 samples) reports its 23 samples of latency
    assert_eq!(p.latenz(), LATENZ, "only the output limiter reports latency");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut n: Vec<(usize, &str)> = p.regler_namen.iter().map(|(nr, s)| (*nr, s.as_str())).collect();
    n.sort();
    assert_eq!(n.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert_eq!(n.iter().map(|(nr, _)| *nr).collect::<Vec<_>>(), (1..=12).collect::<Vec<_>>());
    let x = common::musik_probe();
    let mut q = lade(&[]);
    let y = lauf(&mut q, &x);
    let pegel = db(&y);
    println!("MESS fx-hall-stereoraum defaults: peak {:.3}, rms {pegel:.1} dB", spitze(&y));
    assert!(pegel > -60.0, "silent at the defaults ({pegel} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // level of the wet signal: at Mix 1 the reverb return sits within 12 dB below and 3 dB above the input level (stereo input, so the rms of one side)
    let wet = db(&lauf(&mut lade(&[(MIX, 1.0)]), &x));
    let ein = 20.0 * (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt().log10();
    println!("MESS fx-hall-stereoraum wet level at Mix 1: {wet:.1} dB against the input {ein:.1} dB");
    assert!(wet - ein > -12.0 && wet - ein < 3.0, "the wet level is {} dB against the input", wet - ein);
    // every knob acts: knob 0 against 1, the others at the 0.5 fill; the two frequencies only shape a shelf that has gain, so they are swept next to
    // a gain (Low Gain at +4 dB, High Gain at -8 dB); Kill and Output are switch and gain and act at once
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); lauf(&mut p, &x) };
    for nr in 1..=NAMEN.len() {
        let umfeld: Vec<(usize, f32)> = match nr { 6 => vec![(LG, 1.0)], 8 => vec![(HG, 0.0)], _ => vec![] };
        let mit = |v: f32| { let mut k = umfeld.clone(); k.push((nr, v)); k };
        let (a, b) = (probe(&mit(0.0)), probe(&mit(1.0)));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-hall-stereoraum knob {nr} ({}): {d:.6}", NAMEN[nr - 1]);
        assert!(d > 1e-4, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn mix_null_ist_die_eingabe() {
    // Mix 0, Input and Output at 0 dB (their start): below its ceiling the output limiter changes nothing on the dry path; the only deviation is the Kill gate at its start value of
    // 1e-6 (the knob's middle value cannot be exactly 0), that is -120 dB
    let x = rauschen(30_000, 0.7);
    let mut p = lade(&[(MIX, 0.0)]);
    let y = lauf(&mut p, &x);
    // the output limiter delays everything by LATENZ samples (reported to the host), so the output is the input of LATENZ samples ago
    assert!(y[..LATENZ].iter().all(|(l, r)| l.abs().max(r.abs()) <= 1e-6), "the first {LATENZ} samples are the limiter's look-ahead: silence");
    let fehler = y[LATENZ..].iter().zip(&x).fold(0.0f32, |m, ((l, r), v)| m.max((l - v).abs()).max((r - v).abs()));
    println!("MESS fx-hall-stereoraum Mix 0 against the input: largest deviation {fehler:.9}");
    assert!(fehler <= 1e-6, "Mix 0 changes the input by {fehler}");
}

fn ohne_allokation() {
    let x = rauschen(96_000, 0.5);
    let vor = anforderungen();
    let mut p = lade(&[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % 12, (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, *v);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

#[test]
fn hall_stereoraum_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(MIX, 0.7), (DIF, 0.9), (POS, 0.8), (LG, 0.9)]);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn die_enden_der_regler_bleiben_im_rahmen() {
    // five seconds of pink noise and of a 60 Hz sine at -6 dBFS, each knob at 0 and at 1 (others at the fill), and all knobs at 0 and at 1 together
    let signale = [("pink noise", rosa(5 * 48_000)), ("60 Hz sine", sinus(60.0, 5 * 48_000, 0.5))];
    let mut einstellungen: Vec<(String, Vec<(usize, f32)>)> = Vec::new();
    for nr in 1..=NAMEN.len() { for v in [0.0f32, 1.0] { einstellungen.push((format!("knob {nr} ({}) at {v}", NAMEN[nr - 1]), vec![(nr, v)])); } }
    // Kill at 1 shuts the input, so a case with Kill at 1 renders silence and checks nothing: "all knobs" leaves Kill at 0 (Kill has its own case above)
    for v in [0.0f32, 1.0] { einstellungen.push((format!("all knobs but Kill at {v}"), (1..=NAMEN.len()).filter(|nr| *nr != KILL).map(|nr| (nr, v)).collect())); }
    // Input and Output at +10 dB each: 20 dB on the dry path (Mix 0) and on the wet path (Mix 1); the output limiter has to hold both
    einstellungen.push(("Mix 0, Input and Output at the maximum".to_string(), vec![(MIX, 0.0), (INPUT, 1.0), (OUTPUT, 1.0)]));
    einstellungen.push(("Mix 1, Input and Output at the maximum".to_string(), vec![(MIX, 1.0), (INPUT, 1.0), (OUTPUT, 1.0)]));
    // the long decay with the low boost and no damping is the case that runs away in a feedback reverb
    einstellungen.push(("longest decay, low boost, no damping, full wet".to_string(), vec![(MIX, 1.0), (DECAY, 1.0), (LG, 1.0), (HG, 1.0)]));
    let mut groesste = 0.0f32;
    for (signal, x) in &signale {
        for (wie, k) in &einstellungen {
            let mut p = lade(k);
            let y = lauf(&mut p, x);
            let s = spitze(&y);
            groesste = groesste.max(s);
            assert!(s <= 4.0, "{signal}, {wie}: peak {s} above 4");
            // the cases that must not be silent: a silent render passes the bound without testing it
            if wie == "all knobs but Kill at 1" || wie.contains("at the maximum") { assert!(s > 0.5, "{signal}, {wie}: peak {s}, the case renders (nearly) silence"); }
        }
    }
    println!("MESS fx-hall-stereoraum largest peak over the knob ends: {groesste:.3}");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run (`PIN fx-hall-stereoraum ...` lines); guards later drift of the blocks and the graph, not the first version.
    // The script is half a second long: at 0.8 every knob is up, Predelay is then 600 ms and Kill is on, so 0.4 stands for the third setting
    render_hilfe::pin_start("fx-hall-stereoraum", HALL, &render_hilfe::panel_start("fx-hall-stereoraum"), 0x59bc1b7b6d5e08bb);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-hall-stereoraum", HALL, &[(None, 0x013bca8de71e1137), (Some(0.2), 0x1a1bea7539e96b32), (Some(0.4), 0x6136d43a08ec7f42)]);
}

// ------------------------------------------------------------------------------------------------------------------ measured properties

/// RT60 of `y` (one side) by Schroeder backward integration: the decay between -5 and -25 dB, extrapolated to 60 dB
fn rt60(y: &[f32]) -> f64 {
    let mut e = vec![0.0f64; y.len()];
    let mut summe = 0.0f64;
    for i in (0..y.len()).rev() { summe += (y[i] as f64).powi(2); e[i] = summe; }
    let d: Vec<f64> = e.iter().map(|v| 10.0 * (v / e[0]).max(1e-30).log10()).collect();
    let t5 = d.iter().position(|v| *v < -5.0).expect("no -5 dB point");
    let t25 = d.iter().position(|v| *v < -25.0).expect("no -25 dB point");
    60.0 * (t25 - t5) as f64 / 20.0 / SR as f64
}

/// RT60 of the left side for an impulse in, Mix 1, with the given knobs on top
fn nachhall(k: &[(usize, f32)], sekunden: usize) -> f64 {
    let mut alle = vec![(MIX, 1.0)];
    alle.extend_from_slice(k);
    let mut p = lade(&alle);
    let y: Vec<f32> = lauf(&mut p, &impuls(sekunden * 48_000)).iter().map(|v| v.0).collect();
    rt60(&y)
}

#[test]
fn der_decay_regler_stellt_die_nachhallzeit_ein() {
    // Decay knob 0.5 is 2.0 s (the middle value), 0.25 is 0.2 * 10^0.5 = 0.63 s, 0.75 is 2 * 15^0.5 = 7.75 s (each half geometric)
    let soll = [(0.25f32, 0.2 * 10.0f64.sqrt()), (0.5, 2.0), (0.75, 2.0 * 15.0f64.sqrt())];
    let mut gemessen = Vec::new();
    for (k, s) in soll {
        let t = nachhall(&[(DECAY, k)], if k > 0.7 { 14 } else { 6 });
        println!("MESS fx-hall-stereoraum RT60 at Decay knob {k}: {t:.2} s (set {s:.2} s)");
        assert!(t > 0.75 * s && t < 1.25 * s, "RT60 {t} s against {s} s at knob {k}");
        gemessen.push(t);
    }
    assert!(gemessen[0] < gemessen[1] && gemessen[1] < gemessen[2], "the RT60 does not rise with the knob: {gemessen:?}");
    // the stated window of the order: Decay at 2 s gives 1.6 .. 2.4 s
    assert!(gemessen[1] > 1.6 && gemessen[1] < 2.4, "RT60 at 2 s: {}", gemessen[1]);
}

#[test]
fn diffusion_aendert_die_nachhallzeit_nicht() {
    let (flach, dicht) = (nachhall(&[(DIF, 0.0)], 6), nachhall(&[(DIF, 1.0)], 6));
    println!("MESS fx-hall-stereoraum RT60 at Diffusion 0: {flach:.2} s, at Diffusion 1: {dicht:.2} s");
    assert!((flach / dicht - 1.0).abs() < 0.15, "Diffusion moves the decay time: {flach} s against {dicht} s");
}

#[test]
fn predelay_am_anschlag_verschiebt_um_999_millisekunden() {
    // Mix 1: the first audible sample of the reverb moves by 999 ms = 47952 samples
    let x = impuls(60_000);
    let einsatz = |pre: f32| {
        let mut p = lade(&[(MIX, 1.0), (PRE, pre)]);
        lauf(&mut p, &x).iter().position(|(l, r)| l.abs().max(r.abs()) > 1e-6).expect("silent")
    };
    let (kein, lang) = (einsatz(0.0), einsatz(1.0));
    println!("MESS fx-hall-stereoraum onset at Predelay 0: sample {kein}, at Predelay max: sample {lang}, shift {}", lang - kein);
    assert!((lang as i64 - kein as i64 - 47_952).abs() <= 1, "the shift is {} samples, not 47952", lang - kein);
}

#[test]
fn position_verschiebt_das_verhaeltnis_von_frueh_zu_spaet() {
    // impulse, Mix 1: energy of the first 100 ms (early reflections and the start of the tail) against everything after; front to back must fall
    let x = impuls(2 * 48_000);
    let verhaeltnis = |pos: f32| {
        let mut p = lade(&[(MIX, 1.0), (POS, pos)]);
        let y = lauf(&mut p, &x);
        let e = |s: &[(f32, f32)]| s.iter().map(|(l, r)| (l * l + r * r) as f64).sum::<f64>();
        10.0 * (e(&y[..4_800]) / e(&y[4_800..])).log10()
    };
    let (vorne, mitte, hinten) = (verhaeltnis(0.0), verhaeltnis(0.5), verhaeltnis(1.0));
    println!("MESS fx-hall-stereoraum early to late energy: Position 0 {vorne:.1} dB, 0.5 {mitte:.1} dB, 1 {hinten:.1} dB");
    assert!(vorne > mitte && mitte > hinten, "not monotonic: {vorne}, {mitte}, {hinten}");
    assert!(vorne - hinten > 10.0, "front to back moves the balance by only {} dB", vorne - hinten);
}

#[test]
fn kill_nimmt_eingang_und_trocken_weg_der_nachhall_laeuft_aus() {
    // Kill at Mix 0.5: nothing comes out (the dry signal is gone as well); the same noise without Kill is loud
    let x = rauschen(2 * 48_000, 0.3);
    let still = db(&lauf(&mut lade(&[(MIX, 0.5), (KILL, 1.0)]), &x));
    let laut = db(&lauf(&mut lade(&[(MIX, 0.5)]), &x));
    println!("MESS fx-hall-stereoraum kill: {still:.1} dB against {laut:.1} dB");
    assert!(still < -100.0 && laut > -40.0, "kill {still} dB, open {laut} dB");
    // pressed after the noise, the tail rings on (Decay 2 s): half a second later it is still above -50 dB
    let mut p = lade(&[(MIX, 1.0)]);
    lauf(&mut p, &rauschen(48_000, 0.3));
    p.setze_regler(KILL, 1.0);
    let rest = lauf(&mut p, &vec![0.0; 2 * 48_000]);
    let nach_halber = db(&rest[24_000..48_000]);
    println!("MESS fx-hall-stereoraum kill tail half a second after the press: {nach_halber:.1} dB");
    assert!(nach_halber > -50.0, "the tail stopped with the input ({nach_halber} dB)");
}

#[test]
fn die_eq_gains_wirken_auf_den_nachhall() {
    // 60 Hz and 6 kHz sines at -20 dBFS through the full wet reverb: Low Gain moves the 60 Hz level, High Gain the 6 kHz level, the other one stays
    let pegel = |f: f64, k: &[(usize, f32)]| {
        let mut alle = vec![(MIX, 1.0f32), (POS, 1.0)];
        alle.extend_from_slice(k);
        let y = lauf(&mut lade(&alle), &sinus(f, 3 * 48_000, 0.1));
        db(&y[2 * 48_000..])
    };
    let (tief_aus, tief_ein) = (pegel(60.0, &[(LG, 0.0)]), pegel(60.0, &[(LG, 1.0)]));
    let (hoch_aus, hoch_ein) = (pegel(6000.0, &[(HG, 0.0)]), pegel(6000.0, &[(HG, 1.0)]));
    let (tief_fremd, hoch_fremd) = (pegel(60.0, &[(HG, 0.0)]) - pegel(60.0, &[(HG, 1.0)]), pegel(6000.0, &[(LG, 0.0)]) - pegel(6000.0, &[(LG, 1.0)]));
    println!("MESS fx-hall-stereoraum 60 Hz: Low Gain -8 dB {tief_aus:.1} dB, +4 dB {tief_ein:.1} dB; 6 kHz: High Gain -8 dB {hoch_aus:.1} dB, 0 dB {hoch_ein:.1} dB; cross: {tief_fremd:.1} / {hoch_fremd:.1} dB");
    assert!(tief_ein - tief_aus > 10.0, "Low Gain moves 60 Hz by only {} dB", tief_ein - tief_aus);
    assert!(hoch_ein - hoch_aus > 6.0, "High Gain moves 6 kHz by only {} dB", hoch_ein - hoch_aus);
    assert!(tief_fremd.abs() < 3.0 && hoch_fremd.abs() < 3.0, "a gain moves the other end: {tief_fremd}, {hoch_fremd}");
}

/// Cost at the defaults: seconds of CPU per second of audio, stereo noise in, 48 kHz (run with `--ignored --nocapture`)
#[test]
#[ignore]
fn kosten() {
    let x = rauschen(20 * 48_000, 0.3);
    let mut p = lade(&[]);
    lauf(&mut p, &x[..48_000]);
    let t = std::time::Instant::now();
    let y = lauf(&mut p, &x);
    let s = t.elapsed().as_secs_f64();
    println!("MESS fx-hall-stereoraum cost: {:.4} s per s of audio ({:.2} % of real time, one core); peak {:.2}", s / 20.0, s / 20.0 * 100.0, spitze(&y));
}
