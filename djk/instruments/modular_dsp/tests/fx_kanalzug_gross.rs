//! Channel Strip XL device (demos/fx-kanalzug-gross.json), built by `build_channel_strip_gross.py` from existing blocks: the channel strip of
//! `fx-kanalzug` plus a heavy compressor with a bass cut in its key path, a two voice detune section (`tonhoehe`, `pan`) and two delay
//! lines (`leitung`) whose feedback returns into a chosen section. Pins: loads as a stereo effect with the 0.5 fill and the known knob
//! names, finite and audible at the defaults, every knob acts, no allocation in the real-time path, a reset renders like a fresh load,
//! every knob at its minimum and at its maximum stays finite and inside +-4 on pink noise and on a 60 Hz sine, the render fingerprints at
//! three settings, and the measured properties that show what the device is for: the delay spacing and the sign of the repeats, the
//! feedback destination (repeats through the gate are gated, repeats into the compressor are not), the detune (a 1 kHz sine moves to
//! 1017.5 Hz and 982.8 Hz), the heavy compressor (ratio 100 flattens 20 dB over the threshold) and its bass cut (a 60 Hz tone is
//! compressed with the cut open and left alone with the cut at 1 kHz, while the audio path keeps the bass).
use baukasten_dsp::{uebersetze, Programm, REGLER};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::f64::consts::TAU;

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
const GRAPH: &str = include_str!("../demos/fx-kanalzug-gross.json");
const NAMEN: [&str; 61] = [
    "Input gain", "Invert phase", "Gate on", "Gate threshold", "Gate release", "Comp on", "Comp threshold", "Comp ratio", "Comp attack",
    "Comp release", "Comp makeup", "Saturate", "De-ess on", "De-ess freq",
    "Squash on", "Squash threshold", "Squash ratio", "Squash attack", "Squash release", "Squash makeup", "Bass cut", "EQ on",
    "Band 1 on", "Band 1 freq", "Band 1 gain", "Band 1 Q", "Band 2 on", "Band 2 freq", "Band 2 gain", "Band 2 Q",
    "Band 3 on", "Band 3 freq", "Band 3 gain", "Band 3 Q", "Band 4 on", "Band 4 freq", "Band 4 gain", "Band 4 Q",
    "Band 5 on", "Band 5 freq", "Band 5 gain", "Band 5 Q",
    "Detune on", "Detune size", "Detune width", "Detune depth", "Detune mix",
    "Delays on", "Delay L time", "Delay R time", "Delay L level", "Delay R level", "Delay L feedback", "Delay R feedback", "Delay L pan",
    "Delay R pan", "Tempo sync", "Tempo", "Feedback to", "Output gain", "Transformer",
];
// knob numbers
const GATE: usize = 3;
const GTH: usize = 4;
const COMP: usize = 6;
const SAT: usize = 12;
const DEESS: usize = 13;
const SQ: usize = 15;
const STH: usize = 16;
const SRATIO: usize = 17;
const SATT: usize = 18;
const SREL: usize = 19;
const BASS: usize = 21;
const EQ: usize = 22;
const BAND_AN: [usize; 5] = [23, 27, 31, 35, 39];
const MP: usize = 43;
const MSIZE: usize = 44;
const MWIDTH: usize = 45;
const MDEPTH: usize = 46;
const MMIX: usize = 47;
const DEL: usize = 48;
const TL: usize = 49;
const TR: usize = 50;
const LL: usize = 51;
const LR: usize = 52;
const FL: usize = 53;
const FR: usize = 54;
const SYNC: usize = 57;
const DEST: usize = 59;
const TRAFO: usize = 61;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// Every section switched off and the five bands on (their gains at 0 dB): a device that passes the signal. `k` then overrides.
fn still(k: &[(usize, f32)]) -> Programm {
    let mut z: Vec<(usize, f32)> = vec![(GATE, 0.0), (COMP, 0.0), (SAT, 0.0), (DEESS, 0.0), (SQ, 0.0), (EQ, 0.0), (MP, 0.0), (DEL, 0.0), (TRAFO, 0.0)];
    z.extend(BAND_AN.iter().map(|&b| (b, 1.0)));
    z.extend_from_slice(k);
    lade(&z)
}

/// knob position of a ratio on the geometric 1..`hoechst` ratio knob
fn k_ratio(r: f64, hoechst: f64) -> f32 { (r.ln() / hoechst.ln()) as f32 }
/// knob position of a feedback amount on the -0.475..0.475 range of one line
fn k_fb(f: f64) -> f32 { ((f / 0.475 + 1.0) / 2.0) as f32 }
/// knob position of a dB value on a range with a centre value (two halves, linear)
fn k_db(min: f64, mitte: f64, max: f64, v: f64) -> f32 {
    (if v <= mitte { 0.5 * (v - min) / (mitte - min) } else { 0.5 + 0.5 * (v - mitte) / (max - mitte) }) as f32
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// pink noise (Voss-McCartney, 16 rows), peak scaled to `spitze`
fn rosa(n: usize, spitze: f32) -> Vec<f32> {
    let mut s: u32 = 0x9e37_79b9;
    let mut zufall = move || { s ^= s << 13; s ^= s >> 17; s ^= s << 5; s as f32 / u32::MAX as f32 - 0.5 };
    let mut zeilen = [0.0f32; 16];
    let mut summe = 0.0;
    let x: Vec<f32> = (0..n).map(|i| {
        let reihe = (i.trailing_zeros() as usize).min(15);
        summe -= zeilen[reihe];
        zeilen[reihe] = zufall();
        summe += zeilen[reihe];
        summe + zufall()
    }).collect();
    let pk = x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    x.iter().map(|v| v / pk * spitze).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }
fn db_amp(db: f64) -> f64 { 10f64.powf(db / 20.0) }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

/// Amplitude in dB (rms of the left side times sqrt 2) of a steady sine `f` of `db` dBFS peak through `p`, over the last half second of `sek` seconds.
fn ton_db(p: &mut Programm, f: f64, db: f64, sek: usize) -> f64 {
    let x = sinus(f, sek * SR as usize, db_amp(db));
    let y = lauf(p, &x);
    let letzte = &y[y.len() - 24_000..];
    20.0 * ((letzte.iter().map(|v| (v.0 as f64).powi(2)).sum::<f64>() / letzte.len() as f64).sqrt() * std::f64::consts::SQRT_2).log10()
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "the detune delay is creative, not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    // the names come back in the string order of their numbers ("1", "10", "11", ...): sort by number
    let mut namen = p.regler_namen.clone();
    namen.sort_by_key(|(n, _)| *n);
    assert_eq!(namen.iter().map(|(n, _)| *n).collect::<Vec<_>>(), (1..=NAMEN.len()).collect::<Vec<_>>());
    let n: Vec<&str> = namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-kanalzug-gross defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
}

#[test]
fn jeder_regler_wirkt() {
    // every knob acts: knob 0 against 1, the others at a state in which the section of the knob is heard: all switches at the 0.5 fill
    // (on), the EQ gains at +0.7 of the range so the band frequencies and Qs show, the gate and squash thresholds so the probe reaches them
    let musik = common::musik_probe();
    let rausch = rauschen(48_000, 0.3);
    let basis: Vec<(usize, f32)> = [(25usize, 0.8f32), (29, 0.8), (33, 0.8), (37, 0.8), (41, 0.8), (4, 0.7), (7, 0.3), (8, 0.6), (16, 0.3), (17, 0.5), (20, 0.5), (53, 0.8), (54, 0.8)].to_vec();
    for nr in 1..=NAMEN.len() {
        let mut aus = Vec::new();
        for wert in [0.0f32, 1.0] {
            let mut z = basis.clone();
            z.push((nr, wert));
            let mut y = lauf(&mut lade(&z), &musik);
            y.extend(lauf(&mut lade(&z), &rausch));
            aus.push(y);
        }
        let d = aus[0].iter().zip(&aus[1]).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-kanalzug-gross knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung: Vec<(usize, f32)> = (1..=NAMEN.len()).map(|n| (n, ((n * 37) % 100) as f32 / 100.0)).collect();
    let soll = lauf(&mut lade(&einstellung), &x);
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

#[test]
fn alle_regler_am_anschlag_bleiben_endlich_und_beschraenkt() {
    // five seconds of pink noise and of a 60 Hz sine at -6 dBFS, every knob at its minimum and every knob at its maximum
    let signale = [("pink noise", rosa(5 * SR as usize, 0.5)), ("60 Hz sine", sinus(60.0, 5 * SR as usize, 0.5))];
    for (name, x) in &signale {
        for wert in [0.0f32, 1.0] {
            let k: Vec<(usize, f32)> = (1..=NAMEN.len()).map(|n| (n, wert)).collect();
            let y = lauf(&mut lade(&k), x);
            let s = spitze(&y);
            println!("MESS fx-kanalzug-gross {name}, all knobs at {wert}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, all knobs at {wert}: peak {s}");
        }
    }
}

#[test]
fn beide_rueckkopplungen_am_anschlag_klingen_ab() {
    // both delay lines at full level and full feedback, same sign, feedback into the Input (the strip is neutral there, Transformer off):
    // the summed loop gain must stay below 1, so after a burst of noise the repeats die away instead of growing to the clamp of the lines (+-4)
    let mut x = rosa(SR as usize / 2, 0.5);
    x.extend(vec![0.0f32; 30 * SR as usize]);
    for vz in [1.0f32, 0.0] {
        let k = [(DEL, 1.0), (SYNC, 0.0), (TL, 0.5), (TR, 0.6), (LL, 1.0), (LR, 1.0), (FL, vz), (FR, vz), (DEST, k_dest(0))];
        let y = lauf(&mut still(&k), &x);
        let (ganz, ende) = (spitze(&y), rms(&y[y.len() - SR as usize..]));
        println!("MESS fx-kanalzug-gross both feedbacks at {vz}: peak {ganz:.3}, rms of the last second {ende:.5}");
        assert!(ende < 0.01, "feedback knobs at {vz}: the loop does not die away, rms {ende}");
        assert!(ganz < 2.0, "feedback knobs at {vz}: peak {ganz}");
    }
}

#[test]
fn die_schleife_klingt_bei_jeder_einstellung_ab() {
    // The strip is part of the feedback loop, so the make-up gains of its sections are part of the loop gain. Every make-up at its maximum
    // (Input +12 dB, Comp +24 dB, Squash +30 dB, five EQ bands +24 dB), the compressors fully released (thresholds at 0 dB, nothing compresses),
    // saturation and de-esser on, both delay lines at full level and full feedback, all four destinations, both signs: after a short burst of
    // pink noise (small enough that the amplified strip stays inside the lines' clamp) the echo must lose at least 30 dB between the first
    // second after the burst and the second ending 40 s later. Before the loop was normalised this grew until it hit the clamp.
    let mut x = rosa(SR as usize / 4, 3e-5);
    x.extend(vec![0.0f32; 45 * SR as usize]);
    let ende = SR as usize / 4;
    for dest in 0..4 {
        for (fl, fr) in [(1.0f32, 1.0f32), (1.0, 0.0), (0.0, 0.0)] {
            let mut k: Vec<(usize, f32)> = vec![(1, 1.0), (COMP, 1.0), (7, 1.0), (11, 1.0), (SAT, 1.0), (DEESS, 1.0), (SQ, 1.0), (STH, 1.0), (20, 1.0),
                                                  (EQ, 1.0), (DEL, 1.0), (SYNC, 0.0), (TL, 0.5), (TR, 0.6), (LL, 1.0), (LR, 1.0), (FL, fl), (FR, fr), (DEST, k_dest(dest))];
            k.extend([25usize, 29, 33, 37, 41].iter().map(|&g| (g, 1.0f32)));
            k.extend(BAND_AN.iter().map(|&b| (b, 1.0f32)));
            let y = lauf(&mut lade(&k), &x);
            let (erst, spaet) = (rms(&y[ende..ende + SR as usize]), rms(&y[ende + 40 * SR as usize..ende + 41 * SR as usize]));
            let fall = 20.0 * (erst.max(1e-12) / spaet.max(1e-12)).log10();
            println!("MESS fx-kanalzug-gross worst-case loop, destination {dest}, feedback {fl}/{fr}: first second rms {erst:.5}, second 40 s later {spaet:.6}, fall {fall:.1} dB");
            assert!(fall >= 30.0, "destination {dest}, feedback {fl}/{fr}: the echo falls only {fall:.1} dB in 40 s ({erst} -> {spaet})");
        }
    }
}

#[test]
fn zz_sonde_shelf_ueberhoehung() {
    for (an, gain_pos, q_pos, fs) in [(23usize, 0.375f32, 1.0f32, [90.0f64, 105.0, 119.0, 135.0, 160.0]), (23, 0.375, 0.5, [90.0, 105.0, 119.0, 135.0, 160.0])] {
        for f in fs {
            let mut p = still(&[(EQ, 1.0), (an, 1.0), (an + 1, 0.5), (an + 2, gain_pos), (an + 3, q_pos)]);
            let x = sinus(f, 2 * SR as usize, 0.001);
            let y = lauf(&mut p, &x);
            let g = 20.0 * (rms(&y[SR as usize..]) / rms(&x.iter().map(|&v| (v, v)).collect::<Vec<_>>()[SR as usize..])).log10();
            println!("SONDE band {an} gain {gain_pos} q {q_pos} f {f}: {g:.1} dB");
        }
    }
}

#[test]
fn die_shelves_ueberhoehen_nie_ueber_ihren_nennwert() {
    // The feedback compensation knows the gain knob of a band, not its Q. A shelf with a high Q overshoots at its corner (the RBJ shelf:
    // about a * Q, at -6 dB and Q 18 +19 dB at 119 Hz), also at negative gain, so the open-loop gain of the strip would pass 1 where the
    // compensation does not look. Open loop (delay off), the strip's gain of a shelf at any gain and any Q of the knob must stay within
    // 0.3 dB of max(0 dB, nominal gain) (0.95 x 0.3 dB is still below 1), with Q at the top of its knob.
    let mut schlimmst = f64::MIN;
    for an in [23usize, 39] {
        let fm = if an == 23 { 100.0f64 } else { 10_000.0 };
        for gain_db in [-24.0f64, -12.0, -6.0, -1.0, 1.0, 6.0, 12.0, 24.0] {
            for q_pos in [0.5f32, 1.0] {
                let gp = k_db(-24.0, 0.0, 24.0, gain_db);
                // 24 frequencies in the octave steps around the corner, 0.4 octave apart (the peak sits near the corner)
                for i in 0..24 {
                    let f = fm * 2f64.powf(-1.6 + 0.2 * i as f64);
                    let mut p = still(&[(EQ, 1.0), (an, 1.0), (an + 1, 0.5), (an + 2, gp), (an + 3, q_pos)]);
                    let x = sinus(f, SR as usize / 2, 0.001);
                    let y = lauf(&mut p, &x);
                    let h = 20.0 * (rms(&y[SR as usize / 4..]) / rms(&x[SR as usize / 4..].iter().map(|&v| (v, v)).collect::<Vec<_>>())).log10() as f64;
                    let grenze = gain_db.max(0.0) + 0.3;
                    schlimmst = schlimmst.max(h - gain_db.max(0.0));
                    assert!(h <= grenze, "shelf band knob {an}, gain {gain_db} dB, Q position {q_pos}, {f:.0} Hz: {h:.1} dB, limit {grenze:.1} dB");
                }
            }
        }
    }
    println!("MESS fx-kanalzug-gross shelf overshoot over max(0, nominal): worst {schlimmst:.2} dB");
}

#[test]
fn der_ausgleich_der_schleife_laesst_die_wiederholungen_im_verhaeltnis_des_feedbacks() {
    // Comp make-up +12 dB (knob 0.75), threshold 0 dB so nothing compresses, feedback +0.4 into Comp: the make-up is inside the loop, and the
    // normalisation takes it out again, so each repeat is still the feedback times the one before (not 4 times that, which would grow)
    let mut x = vec![0.0f32; 48_000];
    x[100] = 0.01;
    let mut k = echo_aufbau(0.4, k_dest(2));
    k.extend([(COMP, 1.0), (7, 1.0), (11, 0.75)]);
    let y = lauf(&mut still(&k), &x);
    let p = spitzen(&y, 4);
    println!("MESS fx-kanalzug-gross comp make-up +12 dB in the loop, feedback 0.4: peaks {p:?}");
    assert!(p.len() >= 4, "four peaks expected");
    assert!((p[1].1 / p[0].1 - 1.4).abs() < 0.03, "first repeat over the dry impulse {}", p[1].1 / p[0].1);
    assert!((p[2].1 / p[1].1 - 0.4).abs() < 0.02, "second repeat over first {}", p[2].1 / p[1].1);
    assert!((p[3].1 / p[2].1 - 0.4).abs() < 0.02, "third repeat over second {}", p[3].1 / p[2].1);
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-kanalzug-gross", GRAPH, &render_hilfe::panel_start("fx-kanalzug-gross"), 0xa7d84b5a4d6b9f11);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-kanalzug-gross", GRAPH, &[(None, 0x1b053c4fa334ab7b), (Some(0.2), 0xc902e2de7857b821), (Some(0.8), 0x40237db21096acda)]);
}

// ------------------------------------------------------------------------------------------------------------ measured properties

/// the strip passes, the delay L at 250 ms (free time, knob 0.5), 0 dB, centre, delay R silent; `fb` is the L feedback in the range -0.475..0.475
fn echo_aufbau(fb: f64, dest: f32) -> Vec<(usize, f32)> {
    vec![(DEL, 1.0), (SYNC, 0.0), (TL, 0.5), (LL, 1.0), (LR, 0.0), (FL, k_fb(fb)), (DEST, dest)]
}

/// positions (in samples) and values of the three biggest peaks of the left channel after an impulse, found as local maxima of |y| over 10 ms
fn spitzen(y: &[(f32, f32)], n: usize) -> Vec<(usize, f32)> {
    let mut p: Vec<(usize, f32)> = Vec::new();
    for (i, (l, _)) in y.iter().enumerate() {
        if l.abs() > 1e-4 { p.push((i, *l)); }
    }
    let mut gruppen: Vec<(usize, f32)> = Vec::new();
    for (i, v) in p {
        match gruppen.last_mut() {
            Some((j, w)) if i - *j < 480 => { if v.abs() > w.abs() { *j = i; *w = v; } }
            _ => gruppen.push((i, v)),
        }
    }
    gruppen.truncate(n);
    gruppen
}

#[test]
fn die_verzoegerung_wiederholt_im_abstand_und_mit_dem_vorzeichen() {
    // delay L 250 ms, feedback +0.4 and -0.4: the repeats sit 250 ms apart (12000 samples, within 2) and each further repeat is the one before times the feedback,
    // with the sign turned for a negative feedback
    let mut x = vec![0.0f32; 48_000];
    x[100] = 0.5;
    let mess = |fb: f64| {
        let y = lauf(&mut still(&echo_aufbau(fb, 0.0)), &x);
        spitzen(&y, 4)
    };
    let (pos, neg) = (mess(0.4), mess(-0.4));
    println!("MESS fx-kanalzug-gross delay 250 ms: feedback +0.4 peaks {pos:?}; feedback -0.4 peaks {neg:?}");
    assert!(pos.len() >= 4 && neg.len() >= 4, "four peaks expected");
    // the fed back signal passes the strip and so reaches the output next to the delay line: the first repeat is (1 + feedback) times the
    // dry impulse, each further repeat is the feedback times the one before, with the sign of the feedback
    for (k, fb) in [(&pos, 0.4f32), (&neg, -0.4f32)] {
        assert_eq!(k[0].0, 100, "the dry impulse");
        let (a, b) = (k[1].0 as i64 - k[0].0 as i64, k[2].0 as i64 - k[1].0 as i64);
        assert!((a - 12_000).abs() <= 2 && (b - 12_000).abs() <= 2, "spacing {a}, {b} samples");
        assert!((k[1].1 / 0.5 - (1.0 + fb)).abs() < 0.01, "first repeat {} for feedback {fb}", k[1].1);
        assert!((k[2].1 / k[1].1 - fb).abs() < 0.01, "second repeat over first {} for feedback {fb}", k[2].1 / k[1].1);
        assert!((k[3].1 / k[2].1 - fb).abs() < 0.01, "third repeat over second {} for feedback {fb}", k[3].1 / k[2].1);
    }
    assert!(pos[2].1 > 0.0 && neg[2].1 < 0.0, "the repeats of a negative feedback must turn over");
}

#[test]
fn das_rueckfuehrungsziel_bestimmt_ob_das_echo_das_tor_passiert() {
    // gate on (threshold knob -20 dB: closed 30 dB below -25 dB, open above -15 dB), a 100 ms 1 kHz burst at -6 dBFS opens it. The first repeat
    // comes from the delay, the second is the feedback (0.1) that goes round again. With the destination Gate the second repeat passes the
    // gate section at -26 dBFS and is closed; with the destination Comp it enters behind the gate and stays.
    let mut x = vec![0.0f32; 96_000];
    for (i, v) in sinus(1000.0, 4_800, 0.5).into_iter().enumerate() { x[i] = v; }
    let gth = k_db(-55.0, -40.0, 0.0, -20.0);
    let zweites = |dest: f32| {
        let mut k = echo_aufbau(0.1, dest);
        k.extend([(GATE, 1.0), (GTH, gth)]);
        let y = lauf(&mut still(&k), &x);
        let fenster = &y[24_000 + 1_000..24_000 + 4_800 - 1_000];   // second repeat: one more period after the first
        let e: f64 = fenster.iter().map(|v| (v.0 as f64).powi(2)).sum::<f64>() / fenster.len() as f64;
        20.0 * e.sqrt().max(1e-9).log10() + 3.0103   // dBFS peak of a sine
    };
    let (tor, komp, eingang) = (zweites(k_dest(1)), zweites(k_dest(2)), zweites(k_dest(0)));
    println!("MESS fx-kanalzug-gross feedback destination, second repeat of a -6 dBFS burst at feedback 0.1: into Gate {tor:.1} dBFS, into Comp {komp:.1} dBFS, into Input {eingang:.1} dBFS");
    assert!((komp + 26.0).abs() < 1.5, "into Comp the repeat must stay at -26 dBFS: {komp:.1}");
    assert!(tor < komp - 20.0, "into Gate the repeat must be gated at least 20 dB down: {tor:.1} against {komp:.1}");
    assert!(eingang < komp - 20.0, "into Input the repeat passes the gate too: {eingang:.1}");
}

/// knob position of the destination `i` (0 Input, 1 Gate, 2 Comp, 3 Squash): the centre of its quarter
fn k_dest(i: usize) -> f32 { (i as f32 + 0.5) / 4.0 }

/// frequency of the steady sine in `y` from its rising zero crossings over the last two seconds
fn frequenz(y: &[f32]) -> f64 {
    let t = &y[y.len() - 96_000..];
    let kreuz: Vec<usize> = (1..t.len()).filter(|&i| t[i - 1] < 0.0 && t[i] >= 0.0).collect();
    let (a, b) = (*kreuz.first().unwrap(), *kreuz.last().unwrap());
    (kreuz.len() - 1) as f64 * SR as f64 / (b - a) as f64
}

#[test]
fn die_verstimmung_setzt_die_stimmen_um_30_cent() {
    // Detune on, size 100 %, mix 100 %, width 100 %, depth 0: the left voice goes up 30 cents (1017.5 Hz), the right one down (982.8 Hz); with
    // width 0 both sides carry the same signal; with the section off or the size at 0 a 1 kHz tone stays at 1 kHz
    let x = sinus(1000.0, 4 * SR as usize, 0.3);
    let lauf_ = |k: &[(usize, f32)]| {
        let y = lauf(&mut still(k), &x);
        (y.iter().map(|v| v.0).collect::<Vec<_>>(), y.iter().map(|v| v.1).collect::<Vec<_>>())
    };
    let voll = [(MP, 1.0), (MSIZE, 1.0), (MMIX, 1.0), (MWIDTH, 1.0), (MDEPTH, 0.0)];
    let (l, r) = lauf_(&voll);
    let (fl, fr) = (frequenz(&l), frequenz(&r));
    let soll = (1000.0 * 2f64.powf(30.0 / 1200.0), 1000.0 * 2f64.powf(-30.0 / 1200.0));
    let cent = |f: f64, s: f64| 1200.0 * (f / s).log2();
    println!("MESS fx-kanalzug-gross detune 100 %: left {fl:.2} Hz ({:+.2} ct of {:.2}), right {fr:.2} Hz ({:+.2} ct of {:.2})", cent(fl, soll.0), soll.0, cent(fr, soll.1), soll.1);
    assert!(cent(fl, soll.0).abs() < 1.0 && cent(fr, soll.1).abs() < 1.0, "left {fl}, right {fr}");
    let mut mono = voll.to_vec();
    mono.push((MWIDTH, 0.0));
    let (ml, mr) = lauf_(&mono);
    let diff = ml.iter().zip(&mr).skip(96_000).fold(0.0f32, |m, (a, b)| m.max((a - b).abs()));
    println!("MESS fx-kanalzug-gross detune width 0: largest difference of the two sides {diff:.6}");
    assert!(diff < 1e-4, "width 0 must be mono: {diff}");
    let (nl, _) = lauf_(&[(MP, 1.0), (MSIZE, 0.0), (MMIX, 1.0)]);
    assert!((frequenz(&nl) - 1000.0).abs() < 0.5, "size 0: {}", frequenz(&nl));
    let (al, _) = lauf_(&[(MP, 0.0), (MSIZE, 1.0), (MMIX, 1.0)]);
    assert!((frequenz(&al) - 1000.0).abs() < 0.5, "Detune off: {}", frequenz(&al));
}

#[test]
fn der_schwere_kompressor_flacht_ab_und_sein_basskeil_sitzt_nur_im_schluessel() {
    // Squash threshold knob 0.5 = -20 dB, fastest attack, longest release, make-up 0: a 1 kHz sine 20 dB over the threshold comes out 20 dB over
    // at ratio 1, about 5 dB over at ratio 4 and under 1 dB over at ratio 100. A 60 Hz tone at -10 dBFS (10 dB over) is compressed with the
    // bass cut at its minimum and left alone with the cut at 1 kHz; with the cut at 1 kHz the audio path still carries the 60 Hz tone.
    let fest = [(SQ, 1.0), (SATT, 0.0), (SREL, 1.0), (STH, 0.5), (20, 0.5)];
    let aus = |r: f64, f: f64, db: f64, bass: f32| {
        let mut z = fest.to_vec();
        z.extend([(SRATIO, k_ratio(r, 100.0)), (BASS, bass)]);
        ton_db(&mut still(&z), f, db, 3) - db
    };
    // `aus` is the level change in dB; the input 0 dBFS is 20 dB over the threshold of -20 dB
    let (o1, o4, o100) = (aus(1.0, 1000.0, 0.0, 0.0) + 20.0, aus(4.0, 1000.0, 0.0, 0.0) + 20.0, aus(100.0, 1000.0, 0.0, 0.0) + 20.0);
    println!("MESS fx-kanalzug-gross squash, 1 kHz 20 dB over the threshold: ratio 1 -> {o1:.2} dB over, ratio 4 -> {o4:.2}, ratio 100 -> {o100:.2}");
    assert!((o1 - 20.0).abs() < 0.3, "ratio 1 must pass: {o1:.2}");
    assert!((4.0..=6.5).contains(&o4), "ratio 4: {o4:.2} dB over");
    assert!(o100 < 1.0, "ratio 100 must flatten: {o100:.2} dB over");
    let offen = aus(100.0, 60.0, -10.0, 0.0);
    let zu = aus(100.0, 60.0, -10.0, 1.0);
    println!("MESS fx-kanalzug-gross squash bass cut, 60 Hz at -10 dBFS, ratio 100: cut at 20 Hz changes the level by {offen:.2} dB, cut at 1 kHz by {zu:.2} dB");
    assert!(offen < -6.0, "the open key must compress the bass tone: {offen:.2} dB");
    assert!(zu.abs() < 1.0, "the cut key must leave it: {zu:.2} dB");
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-kanalzug-gross: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
}
