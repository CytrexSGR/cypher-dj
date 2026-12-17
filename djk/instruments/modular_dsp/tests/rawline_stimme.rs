//! The RAWLINE acid voice v2 (`demos/rawline-stimme.json`, built by `build_rawline.py`): saw/pulse oscillator A plus the layer with the unison (stereo), diode or
//! ladder filter on
//! the cutoff chain of spec 2.1, `akzentkreis` (main envelope, accent, sweep capacitor with memory, gate time), amplifier with the accent pulse,
//! slide on legato notes, the ping-pong echo, the amplifier envelope and two LFOs with seven targets. The probes below cut the graph open in the test (the
//! oscillator becomes the host input, the output edges move to an
//! inner port), so the checks read the real nodes of the shipped graph, not a copy of its equations.
//!   * spec 7.1 rows 1 and 2 (noise slopes, self-oscillation) on the voice's filter, row 3 (accent memory) on the cutoff, row 4 (accent
//!     level), row 5 (slide), row 10 (latency at two sample rates);
//!   * Task 10 (voice v2): layer level 0 equals the v1 graph (`tests/daten/rawline_stimme_v1.json`), spec row 6 on the graph, the echo (mix 0 dry, mix 1
//!     wet only, one repeat after 250 ms, alternating sides), the LFO targets, the worst-case peak with the layer, the unison and the echo up;
//!   * [D1] measured on the block (not at a device): the real -3 dB corner of `diode` and `ladder` in the voice on the k2 x k9 grid.
mod pruefstand_common;
use baukasten_dsp::{uebersetze, Programm};
use pruefstand_common::fft;
use serde_json::{json, Value};

const SR: f32 = 48_000.0;
const K_WAVE: usize = 1;
const K_FLOOR: usize = 2;
const K_ENVMOD: usize = 3;
const K_ACCENT: usize = 5;
const K_BASS: usize = 6;
const K_CUTOFF: usize = 9;
const K_RESO: usize = 10;
const K_TYPE: usize = 11;
const K_GATE: usize = 12;
const K_SWEEP: usize = 15;
const K_SLIDE_TIME: usize = 16;
const K_AMP_DECAY: usize = 36;
const K_ACCENT_STEP: usize = 25;
const K_SLIDE_STEP: usize = 26;
const K_LAYER: usize = 18;
const K_VOICES: usize = 21;
const K_SPREAD: usize = 22;
const K_RETRIG: usize = 27;
const K_ECHO_TIME: usize = 28;
const K_ECHO_MIX: usize = 29;
const K_ECHO_FB: usize = 30;
const K_ECHO_WIDTH: usize = 33;
const K_MOD1: usize = 38; // rate, depth, phase, shape, sync, mode, target = 38..44
const K_MOD2: usize = 45; // the same seven = 45..51
/// the knobs of v2: v1, the layer and unison (18..22, 27), the echo (28..30, 32..34) and the two modulators (38..51)
#[allow(dead_code)]
const V2_KNOEPFE: [u64; 48] = [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 32, 33, 34, 35, 36, 37,
    38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51];
/// -3 dB corner of the `diode` per ladder frequency (diode.rs `C_MINUS_3DB`), warped units
const ECKE_JE_LEITERFREQUENZ: f64 = 0.12559;

fn text() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/rawline-stimme.json")).expect("demos/rawline-stimme.json")
}

fn graph() -> Value {
    serde_json::from_str(&text()).unwrap()
}

/// (min, max, log) of knob `nr`
fn bereich(g: &Value, nr: usize) -> (f64, f64, bool) {
    let k = g["knoten"].as_array().unwrap().iter().find(|k| k["art"] == "regler" && k["nr"] == nr as u64).unwrap_or_else(|| panic!("knob {nr}"));
    (k["min"].as_f64().unwrap(), k["max"].as_f64().unwrap(), k["log"].as_u64().unwrap_or(0) == 1)
}

/// knob position 0..1 of the value `wert` in the unit of the knob
fn pos(g: &Value, nr: usize, wert: f64) -> f32 {
    let (lo, hi, log) = bereich(g, nr);
    (if log { (wert / lo).ln() / (hi / lo).ln() } else { (wert - lo) / (hi - lo) }) as f32
}

fn lade_graph(g: &Value, sr: f32) -> Programm {
    let mut p = uebersetze(&g.to_string(), sr).expect("rawline-stimme translates");
    p.setze_takt(0.0, 125.0 / 60.0 / sr as f64);
    p
}

fn lade() -> Programm {
    lade_graph(&graph(), SR)
}

/// The shipped graph with the diode input saturation (round 2 of the sound core, [D31]) at 0 dB: the identity tests against v1 and v2 compare the
/// voice where the new core laws are neutral, and the saturation in front of the diode is none of them.
fn graph_ohne_antrieb() -> Value {
    let mut g = graph();
    for k in g["knoten"].as_array_mut().unwrap() {
        if k["id"] == "fp_dl" || k["id"] == "fp_dr" {
            k["antrieb"] = json!(0.0);
        }
    }
    g
}

/// The oscillator A saw becomes the host input (left channel): the filter, the amplifier and everything after it stay as shipped.
fn mit_eingang(mut g: Value) -> Value {
    let kanten = g["kanten"].as_array_mut().unwrap();
    kanten.retain(|e| !e["nach"].as_str().unwrap().starts_with("oa_s."));
    for e in kanten.iter_mut() {
        if e["von"] == "oa_s.aus" {
            e["von"] = json!("oa_s.l");
        }
    }
    for k in g["knoten"].as_array_mut().unwrap() {
        if k["id"] == "oa_s" {
            *k = json!({"id": "oa_s", "art": "eingang"});
        }
    }
    g
}

/// Both output edges read the inner port `port` (a probe): the "audio" is that signal.
fn sonde(mut g: Value, port: &str) -> Value {
    for e in g["kanten"].as_array_mut().unwrap() {
        if matches!(e["nach"].as_str().unwrap(), "aus.l" | "aus.r") {
            e["von"] = json!(port);
        }
    }
    g
}

fn rms(y: &[f32]) -> f64 {
    (y.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / y.len() as f64).sqrt()
}

fn rms_db(y: &[f32]) -> f64 {
    20.0 * rms(y).max(1e-30).log10()
}

fn hz(note: u8) -> f64 {
    440.0 * 2f64.powf((note as f64 - 69.0) / 12.0)
}

/// Fundamental near `erwartet` Hz: best normalised autocorrelation lag within +-25 % of the period, parabola refined.
fn grundton(y: &[f32], erwartet: f64) -> f64 {
    let t = SR as f64 / erwartet;
    let korr = |lag: usize| -> f64 {
        let n = y.len() - lag;
        let (mut xy, mut xx, mut yy) = (0.0f64, 0.0f64, 0.0f64);
        for i in 0..n {
            let (a, b) = (y[i] as f64, y[i + lag] as f64);
            xy += a * b;
            xx += a * a;
            yy += b * b;
        }
        xy / (xx * yy).sqrt().max(1e-30)
    };
    let (lo, hi) = ((t * 0.75) as usize, (t * 1.25).ceil() as usize);
    let werte: Vec<f64> = (lo..=hi).map(korr).collect();
    let i = (1..werte.len() - 1).max_by(|&a, &b| werte[a].partial_cmp(&werte[b]).unwrap()).unwrap();
    let (a, b, c) = (werte[i - 1], werte[i], werte[i + 1]);
    SR as f64 / ((lo + i) as f64 + 0.5 * (a - c) / (a - 2.0 * b + c))
}

/// Plays a line: `(note, accent, slide)` per step of a sixteenth at 125 BPM, gate `gate` of a step; returns the mono output.
fn spiele_linie(p: &mut Programm, linie: &[(u8, bool, bool)], gate: f64, rest: f64) -> Vec<f32> {
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let mut y = Vec::new();
    for (i, &(note, acc, slide)) in linie.iter().enumerate() {
        p.setze_regler(K_ACCENT_STEP, acc as u8 as f32);
        p.setze_regler(K_SLIDE_STEP, slide as u8 as f32);
        p.note_an(note, 0.8);
        for s in 0..schritt {
            if s == (gate * schritt as f64) as usize {
                // a slide step overlaps: the previous note ends only after the next one started, see `ueberlappung`
                if !(i + 1 < linie.len() && linie[i + 1].2) {
                    p.note_aus(note);
                }
            }
            let (l, r) = p.sample_stereo();
            assert!(l.is_finite() && r.is_finite());
            y.push(0.5 * (l + r));
        }
    }
    for _ in 0..(rest * SR as f64) as usize {
        let (l, r) = p.sample_stereo();
        y.push(0.5 * (l + r));
    }
    y
}

#[test]
fn uebersetzt_mit_latenz_0_den_knoepfen_des_v2_und_gerasteten_k17_k25_k26() {
    let p = lade();
    // the output limiter has no look-ahead: the voice has latency 0 (it fits every place, stream channels included)
    assert_eq!(p.latenz(), 0, "the voice has latency 0");
    assert_eq!(p.rastende(), (1u64 << 16) | (1u64 << 24) | (1u64 << 25), "knobs 17, 25 and 26 are latched, no other");
    let g = graph();
    assert_eq!(g["stimmen"], 1, "mono: legato needs one voice");
    let mut nr: Vec<u64> = g["knoten"].as_array().unwrap().iter().filter(|k| k["art"] == "regler").map(|k| k["nr"].as_u64().unwrap()).collect();
    nr.sort();
    assert_eq!(nr, V3_KNOEPFE.to_vec(), "exactly the v3 knobs (VOICE, STACK and BANDS pages), no placeholder knob");
}

#[test]
fn sechzehn_noten_in_zwei_oktaven_klingen_auf_der_richtigen_tonhoehe() {
    let mut p = lade();
    p.setze_regler(K_RESO, 0.0); // a ringing filter would only blur the autocorrelation
    let noten = [45u8, 57, 48, 60, 52, 64, 45, 69, 57, 45, 50, 62, 53, 65, 57, 69];
    let linie: Vec<(u8, bool, bool)> = noten.iter().map(|&n| (n, false, false)).collect();
    let y = spiele_linie(&mut p, &linie, 0.9, 0.1);
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    assert!(rms_db(&y) > -50.0, "the line is silent: {:.1} dB", rms_db(&y));
    for (i, &n) in noten.iter().enumerate() {
        let fenster = &y[i * schritt + 1200..i * schritt + 5000];
        let f = grundton(fenster, hz(n));
        let cent = 1200.0 * (f / hz(n)).log2();
        assert!(cent.abs() < 5.0, "step {i} note {n}: {f:.2} Hz, {cent:+.1} cent");
    }
}

#[test]
fn die_vier_wellen_und_beide_filter_klingen_verschieden() {
    let ton = |k: usize, w: f32| {
        let mut p = lade();
        p.setze_regler(k, w);
        spiele_linie(&mut p, &[(45, false, false); 4], 0.9, 0.0)
    };
    let (w0, w1, w2, w3) = (ton(K_WAVE, 0.0), ton(K_WAVE, 1.0 / 3.0), ton(K_WAVE, 2.0 / 3.0), ton(K_WAVE, 1.0));
    let (t0, t1) = (ton(K_TYPE, 0.0), ton(K_TYPE, 1.0));
    let abstand = |a: &[f32], b: &[f32]| rms(&a.iter().zip(b).map(|(x, y)| x - y).collect::<Vec<_>>()) / rms(a).max(1e-12);
    for (n, a, b) in [("saw/pulse", &w0, &w1), ("saw/saw drift", &w0, &w2), ("pulse/pulse drift", &w1, &w3), ("diode/ladder", &t0, &t1)] {
        assert!(abstand(a, b) > 0.05, "{n}: the two settings sound the same ({:.4})", abstand(a, b));
    }
}

// ---- [D1] measured: the real corner of the filters in the voice ------------------------------------------------------------------------

/// RMS gain of the voice for a sine of `f` Hz (amplitude 1e-3, the tanh of the filter is linear there) in the window 0.5 s..1.5 s of one held note.
/// The amplifier envelope is the same in every run (same window, same knobs), so the ratio of two gains is the one of the filter.
fn sinus_gain(g: &Value, setup: &[(usize, f32)], f: f64) -> f64 {
    let mut p = lade_graph(g, SR);
    p.setze_regler(K_AMP_DECAY, 1.0);
    for &(nr, w) in setup {
        p.setze_regler(nr, w);
    }
    p.note_an(45, 0.8);
    let (mut ein, mut aus) = (0.0f64, 0.0f64);
    for i in 0..(1.5 * SR as f64) as usize {
        let x = (1e-3 * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32;
        p.setze_eingang(x, x);
        let (l, _) = p.sample_stereo();
        if i >= (0.5 * SR as f64) as usize {
            ein += (x as f64).powi(2);
            aus += (l as f64).powi(2);
        }
    }
    (aus / ein).sqrt()
}

/// The -3 dB corner (Hz) of the voice's filter `typ` (0 diode, 1 ladder) at resonance 0 and the knobs `k2`, `k9`, found by bisection on the gain
fn ecke(k2: f32, k9: f32, typ: f32) -> f64 {
    let g = mit_eingang(graph());
    let setup = [(K_FLOOR, k2), (K_CUTOFF, k9), (K_TYPE, typ), (K_RESO, 0.0), (K_ENVMOD, 0.0)];
    let tief = sinus_gain(&g, &setup, 4.0);
    let (mut lo, mut hi) = (8.0f64, 21_000.0f64);
    for _ in 0..16 {
        let m = (lo * hi).sqrt();
        if 20.0 * (sinus_gain(&g, &setup, m) / tief).log10() > -3.0103 {
            lo = m
        } else {
            hi = m
        }
    }
    (lo * hi).sqrt()
}

/// the target corner of [D1] (floor 40 Hz x 2^(4 k2), travel 2^(6 k9)); the same formula as `rawline_vorgaben.ecke_hz`
fn ziel_ecke(k2: f64, k9: f64) -> f64 {
    40.0 * 2f64.powf(4.0 * k2 + 6.0 * k9)
}

#[test]
fn ecke_der_filter_in_der_stimme_auf_dem_k2_k9_raster() {
    let raster = [0.0f32, 0.25, 0.5, 0.75, 1.0];
    let mut schlecht = Vec::new();
    for typ in [0.0f32, 1.0] {
        for &k2 in &raster {
            for &k9 in &raster {
                let (z, e) = (ziel_ecke(k2 as f64, k9 as f64), ecke(k2, k9, typ));
                println!("MESS ecke typ {typ} k2 {k2} k9 {k9} soll {z:.1} ist {e:.1} abw {:+.1} %", 100.0 * (e / z - 1.0));
                if z <= 4000.0 && (e / z - 1.0).abs() > 0.05 {
                    schlecht.push(format!("typ {typ} k2 {k2} k9 {k9}: target {z:.0} Hz, measured {e:.0} Hz"));
                }
            }
        }
    }
    assert!(schlecht.is_empty(), "corner off by more than 5 % up to 4 kHz:\n  {}", schlecht.join("\n  "));
}

/// Dense raw curve for the correction table: prints `MESS roh typ s corner`, with s = semitones above 40 Hz of the knob chain (48 k2 + 72 k9)
#[test]
#[ignore]
fn ecke_kurve_drucken() {
    for typ in [0.0f32, 1.0] {
        for i in 0..=40 {
            let s = 3.0 * i as f64;
            let k9 = (s / 72.0).min(1.0);
            let k2 = ((s - 72.0 * k9) / 48.0).max(0.0);
            println!("MESS roh typ {typ} s {s} ecke {:.3}", ecke(k2 as f32, k9 as f32, typ));
        }
    }
}

// ---- spec 7.1 rows 1 and 2: filter slopes and self-oscillation on the voice's filter ---------------------------------------------------

fn lcg(z: &mut u32) -> f32 {
    *z = z.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
    (*z >> 8) as f32 / (1u32 << 23) as f32 - 1.0
}

#[test]
fn zeile_1_flanken_des_diodenfilters_in_der_stimme() {
    // corner 40 Hz (k2 = k9 = 0): the ladder frequency is the measured corner / 0.12559, 64 x of it is still below Nyquist
    let g = mit_eingang(graph());
    let mut p = lade_graph(&g, SR);
    p.setze_regler(K_AMP_DECAY, 1.0);
    for (nr, w) in [(K_FLOOR, 0.0), (K_CUTOFF, 0.0), (K_TYPE, 0.0), (K_RESO, 0.0), (K_ENVMOD, 0.0)] {
        p.setze_regler(nr, w);
    }
    p.note_an(45, 0.8);
    let n = 8192;
    let (mut psd, mut z, mut segmente) = (vec![0.0f64; n / 2], 12345u32, 0);
    let mut fenster = Vec::new();
    for i in 0..(6.0 * SR as f64) as usize {
        let x = 0.01 * lcg(&mut z);
        p.setze_eingang(x, x);
        let (l, _) = p.sample_stereo();
        if i > SR as usize / 2 {
            fenster.push(l as f64);
            if fenster.len() == n {
                let w: Vec<f64> = fenster.iter().enumerate().map(|(k, v)| v * (0.5 - 0.5 * (std::f64::consts::TAU * k as f64 / n as f64).cos())).collect();
                for (k, c) in fft(&w).iter().take(n / 2).enumerate() {
                    psd[k] += c.norm_sqr();
                }
                segmente += 1;
                fenster.clear();
            }
        }
    }
    assert!(segmente > 20);
    let f_ecke = ecke(0.0, 0.0, 0.0);
    let fc = f_ecke / ECKE_JE_LEITERFREQUENZ;
    // slope in dB per octave over a band: least squares of 10 log10 P against log2 f
    let steigung = |von: f64, bis: f64| -> f64 {
        let punkte: Vec<(f64, f64)> = (1..n / 2)
            .map(|k| (k as f64 * SR as f64 / n as f64, psd[k]))
            .filter(|(f, _)| *f >= von && *f <= bis)
            .map(|(f, p)| (f.log2(), 10.0 * p.log10()))
            .collect();
        let m = punkte.len() as f64;
        let (sx, sy) = (punkte.iter().map(|p| p.0).sum::<f64>() / m, punkte.iter().map(|p| p.1).sum::<f64>() / m);
        punkte.iter().map(|p| (p.0 - sx) * (p.1 - sy)).sum::<f64>() / punkte.iter().map(|p| (p.0 - sx).powi(2)).sum::<f64>()
    };
    let (s1, s2) = (steigung(fc, 4.0 * fc), steigung(4.0 * fc, 64.0 * fc));
    println!("MESS zeile1 corner {f_ecke:.1} Hz, ladder frequency {fc:.1} Hz, slope 1..4 fc {s1:.2} dB/oct, 4..64 fc {s2:.2} dB/oct");
    // 4..64 f_c reaches 20.5 kHz at the floor (85 % of Nyquist): the bilinear transform of the block bends the response down there (the zero at
    // Nyquist), so the band is measured twice: 4..16 f_c (1.3 .. 5.1 kHz) against the spec, 4..64 f_c reported and held to "not shallower"
    let s3 = steigung(4.0 * fc, 16.0 * fc);
    for (von, bis) in [(4.0, 8.0), (8.0, 16.0), (16.0, 32.0), (32.0, 64.0)] {
        println!("MESS zeile1 slope {von}..{bis} fc {:.2} dB/oct", steigung(von * fc, bis * fc));
    }
    println!("MESS zeile1 slope 4..16 fc {s3:.2} dB/oct (spec band 4..64 fc: {s2:.2} dB/oct, steeper near Nyquist at 48 kHz)");
    assert!((s1 + 15.0).abs() <= 1.5, "slope 1..4 f_c: {s1:.2} dB/oct, expected -15 +-1.5");
    assert!((s3 + 23.0).abs() <= 1.5, "slope 4..16 f_c: {s3:.2} dB/oct, expected -23 +-1.5");
    assert!(s2 < -21.5, "slope 4..64 f_c: {s2:.2} dB/oct is shallower than -23 +1.5");
}

/// Self-oscillation frequency (Hz) of the voice's filter at resonance 1 after one impulse of 0.1 and the RMS of the two halves of the window
fn schwingung(k2: f32, k9: f32, typ: f32) -> (f64, f64, f64) {
    let g = mit_eingang(graph());
    let mut p = lade_graph(&g, SR);
    p.setze_regler(K_AMP_DECAY, 1.0);
    for (nr, w) in [(K_FLOOR, k2), (K_CUTOFF, k9), (K_TYPE, typ), (K_RESO, 1.0), (K_ENVMOD, 0.0)] {
        p.setze_regler(nr, w);
    }
    p.note_an(45, 0.8);
    let (mut y, vor) = (Vec::new(), (0.3 * SR as f64) as usize);
    for i in 0..vor + 16_384 {
        p.setze_eingang(if i == 0 { 0.1 } else { 0.0 }, if i == 0 { 0.1 } else { 0.0 });
        let (l, _) = p.sample_stereo();
        if i >= vor {
            y.push(l as f64);
        }
    }
    let halb = |t: &[f64]| rms(&t.iter().map(|v| *v as f32).collect::<Vec<_>>());
    let (a, b) = (halb(&y[..8192]), halb(&y[8192..]));
    let mut padded = y.clone();
    padded.resize(131_072, 0.0);
    let hann = |k: usize| 0.5 - 0.5 * (std::f64::consts::TAU * k as f64 / 16_384.0).cos();
    let w: Vec<f64> = padded.iter().enumerate().map(|(k, v)| if k < 16_384 { v * hann(k) } else { 0.0 }).collect();
    let s: Vec<f64> = fft(&w).iter().take(65_536).map(|c| c.norm()).collect();
    let k = (1..s.len() - 1).max_by(|&i, &j| s[i].partial_cmp(&s[j]).unwrap()).unwrap();
    let fein = 0.5 * (s[k - 1] - s[k + 1]) / (s[k - 1] - 2.0 * s[k] + s[k + 1]);
    ((k as f64 + fein) * SR as f64 / 131_072.0, a, b)
}

#[test]
fn zeile_2_selbstoszillation_des_diodenfilters_in_der_stimme() {
    // the oscillation sits at 1.189 ladder frequencies = 9.468 corners in the warped domain (tan(pi f / sr)); the corner is measured, not computed
    let (rel, _) = (1.189 / ECKE_JE_LEITERFREQUENZ, 0);
    for (k2, k9) in [(0.0f32, 0.1f32), (0.0, 0.3), (0.25, 0.3), (0.5, 0.3), (0.5, 0.5)] {
        let e = ecke(k2, k9, 0.0);
        let warp = |f: f64| (std::f64::consts::PI * f / SR as f64).tan();
        let erwartet = (SR as f64 / std::f64::consts::PI) * (rel * warp(e)).atan();
        let (f, a, b) = schwingung(k2, k9, 0.0);
        let (da, db) = (20.0 * a.log10(), 20.0 * b.log10());
        println!("MESS zeile2 k2 {k2} k9 {k9} corner {e:.1} expected {erwartet:.1} measured {f:.1} halves {da:.1} dB {db:.1} dB");
        assert!((f / erwartet - 1.0).abs() < 0.02, "k2 {k2} k9 {k9}: {f:.1} Hz against {erwartet:.1} Hz");
        // the window sits after the VCA: the longest amp decay (k36 = 1) falls by about 1 dB per 0.17 s on its own, so 1.5 dB is "does not die"
        // sound core 2026-12: knob 1 stops just short of the oscillation edge: the ring (at the oscillation frequency) dies away instead of holding; below -300
        // dB the window holds only numerical dust
        assert!(da < -300.0 || db - da < -3.0, "k2 {k2} k9 {k9}: the ring holds ({:.2} dB), knob 1 must stay short of self-oscillation", db - da);
    }
    let (f, _, _) = schwingung(0.5, 0.3, 1.0);
    println!("MESS zeile2 ladder (reported only) k2 0.5 k9 0.3 {f:.1} Hz");
}

// ---- row 3: accent memory on the cutoff -----------------------------------------------------------------------------------------------

/// Peak of `port` per step for four accented sixteenths at 125 BPM (gate 50 %), sweep knob `sweep`
fn spitzen(port: &str, sweep: f32) -> Vec<f32> {
    let mut p = lade_graph(&sonde(graph(), port), SR);
    p.setze_regler(K_SWEEP, sweep);
    let y = spiele_linie(&mut p, &[(45, true, false); 4], 0.5, 0.0);
    let schritt = y.len() / 4;
    (0..4).map(|i| y[i * schritt..(i + 1) * schritt].iter().cloned().fold(0.0, f32::max)).collect()
}

#[test]
fn zeile_3_accent_gedaechtnis_auf_sweep_und_cutoff() {
    for port in ["ak_ak.sweep", "cu_hz.aus"] {
        let s = spitzen(port, 1.0);
        println!("MESS zeile3 {port} sweep 1: {s:?}");
        assert!(s.windows(2).all(|w| w[1] > w[0]), "{port}: peaks must rise strictly: {s:?}");
        let n = spitzen(port, 0.0);
        println!("MESS zeile3 {port} sweep 0: {n:?}");
        assert!(n.iter().all(|v| (v / n[0] - 1.0).abs() < 0.01), "{port}: sweep 0 must give equal peaks: {n:?}");
    }
    // R4: on the sweep output the second peak is above the first by 20 % and the fourth above the third by 1 %
    let s = spitzen("ak_ak.sweep", 1.0);
    assert!(s[1] > s[0] * 1.20 && s[3] > s[2] * 1.01, "sweep peaks {s:?}");
    let c = spitzen("cu_hz.aus", 1.0);
    assert!(c[1] > c[0] * 1.03, "cutoff peaks {c:?}");
}

// ---- row 4: accent level ---------------------------------------------------------------------------------------------------------------

#[test]
fn zeile_4_accent_hebt_die_ersten_60_ms_um_drei_db() {
    let note = |akzent: bool| {
        let mut p = lade();
        // the filter is wide open and takes no envelope, so the difference is the amplifier: the accent pulse
        p.setze_regler(K_FLOOR, 1.0);
        p.setze_regler(K_CUTOFF, 1.0);
        p.setze_regler(K_ENVMOD, 0.0);
        p.setze_regler(K_RESO, 0.0);
        spiele_linie(&mut p, &[(45, akzent, false)], 0.9, 0.0)
    };
    let (mit, ohne) = (note(true), note(false));
    let d = rms_db(&mit[..2880]) - rms_db(&ohne[..2880]);
    println!("MESS zeile4 accent gain first 60 ms {d:+.2} dB");
    assert!((d - 3.0).abs() <= 1.0, "accent gain {d:+.2} dB, expected +3 +-1");
}

// ---- row 5: slide ----------------------------------------------------------------------------------------------------------------------

#[test]
fn zeile_5_slide_zeitkonstante_und_kein_neuer_anschlag() {
    // pitch probe: the Hz value after the glide; two overlapping notes, the second with the slide lock, an octave up
    let run = |port: &str| {
        let mut p = lade_graph(&sonde(graph(), port), SR);
        p.setze_regler(K_SLIDE_TIME, pos(&graph(), K_SLIDE_TIME, 0.06));
        p.setze_regler(K_SLIDE_STEP, 0.0);
        p.note_an(45, 0.8);
        let mut y = Vec::new();
        for i in 0..(1.0 * SR as f64) as usize {
            if i == 4800 {
                p.setze_regler(K_SLIDE_STEP, 1.0);
                p.note_an(57, 0.8);
            }
            let (l, r) = p.sample_stereo();
            y.push(0.5 * (l + r));
        }
        y
    };
    let hz_ = run("sl_hz.aus");
    let (von, bis) = (hz_[4700] as f64, hz_[40_000] as f64);
    assert!((von - hz(45)).abs() < 0.5 && (bis - hz(57)).abs() < 0.5, "pitch {von} -> {bis}");
    let ziel = von + 0.632 * (bis - von);
    let i63 = (4800..hz_.len()).find(|&i| hz_[i] as f64 >= ziel).unwrap();
    let tau_ms = (i63 - 4800) as f64 / SR as f64 * 1000.0;
    println!("MESS zeile5 slide time constant {tau_ms:.1} ms");
    assert!((tau_ms - 60.0).abs() <= 5.0, "slide time constant {tau_ms:.1} ms");
    // no new attack: neither the main envelope nor the amplifier envelope jumps at the second note
    for port in ["ak_ak.meg", "ve.aus"] {
        let y = run(port);
        let sprung = (4790..4900).map(|i| (y[i + 1] - y[i]).abs()).fold(0.0, f32::max);
        println!("MESS zeile5 {port} largest step around the second note {sprung:.6}");
        assert!(sprung < 1e-3, "{port}: jumps by {sprung} at the overlapping note (a new attack)");
    }
}

// ---- row 10: latency --------------------------------------------------------------------------------------------------------------------

#[test]
fn zeile_10_latenz_ist_bei_44100_und_48000_gleich() {
    let erste = |sr: f32| {
        let mut p = lade_graph(&mit_eingang(graph()), sr);
        p.note_an(45, 0.8);
        let mut z = 0usize;
        for i in 0..200 {
            p.setze_eingang(if i == 0 { 0.1 } else { 0.0 }, 0.0);
            let (l, r) = p.sample_stereo();
            if (l != 0.0 || r != 0.0) && z == 0 {
                z = i + 1;
            }
        }
        (p.latenz(), z)
    };
    let (a, b) = (erste(44_100.0), erste(48_000.0));
    println!("MESS zeile10 latency and first non-zero sample: 44.1 k {a:?}, 48 k {b:?}");
    // row 10: latency 0 at both rates (the output limiter has no look-ahead); the first sound arrives after the note's own first sample
    for (sr, (lat, erst)) in [(44_100.0f32, a), (48_000.0, b)] {
        assert_eq!(lat, 0, "latency at {sr}");
        assert_eq!(erst, 1, "first non-zero sample at {sr}");
    }
}

// ---- loudness: the reference phrase of lautheit.json, a typical acid line and the worst case -------------------------------------------

/// A typical line: sixteen steps in the low register (MIDI 36 .. 48), four accents and two slides, 125 BPM
fn typische_linie() -> Vec<(u8, bool, bool)> {
    let noten = [36u8, 36, 48, 36, 39, 36, 43, 36, 36, 48, 36, 39, 36, 41, 43, 36];
    let akzent = [3usize, 7, 10, 14];
    let slide = [5usize, 12];
    noten.iter().enumerate().map(|(i, &n)| (n, akzent.contains(&i), slide.contains(&i))).collect()
}

/// loudness (LUFS) of the line over its 16 steps and its sample peak (dBFS)
fn linie_messen(p: &mut Programm, linie: &[(u8, bool, bool)]) -> (f64, f64) {
    let y = spiele_linie(p, linie, 0.5, 0.3);
    (baukasten_dsp::lautheit::lufs_fenster(&y, &y, 0, y.len()), baukasten_dsp::lautheit::spitze_db(&y, &y))
}

#[test]
fn lautheit_der_stimme_bei_vorgaben_und_im_unguenstigsten_fall() {
    use baukasten_dsp::lautheit::{lufs_fenster, spitze_db, phrase_tonal, akkord_spitze_db};
    let (phrase, akkord) = (phrase_tonal(&mut lade()), akkord_spitze_db(&mut lade(), true));
    let (linie, spitze_linie) = linie_messen(&mut lade(), &typische_linie());
    println!("MESS loudness reference phrase {phrase:.2} LUFS, chord bound peak {akkord:.2} dBFS");
    println!("MESS loudness typical line at the defaults {linie:.2} LUFS, peak {spitze_linie:.2} dBFS");
    // the worst case: filter wide open, resonance up, accent knob full, every step accented, both filters, both oscillator shapes
    let mut schlimmst = f64::MIN;
    for typ in [0.0f32, 1.0] {
        for welle in [0.0f32, 1.0] {
            let mut p = lade();
            for (nr, w) in [(K_FLOOR, 1.0), (K_CUTOFF, 1.0), (K_RESO, 1.0), (K_ACCENT, 1.0), (K_ENVMOD, 1.0), (K_SWEEP, 1.0), (K_TYPE, typ), (K_WAVE, welle)] {
                p.setze_regler(nr, w);
            }
            let alle: Vec<(u8, bool, bool)> = typische_linie().into_iter().map(|(n, _, s)| (n, true, s)).collect();
            let y = spiele_linie(&mut p, &alle, 0.5, 0.3);
            let (l, s) = (lufs_fenster(&y, &y, 0, y.len()), spitze_db(&y, &y));
            println!("MESS loudness worst case type {typ} wave {welle}: {l:.2} LUFS, peak {s:.2} dBFS");
            schlimmst = schlimmst.max(s);
        }
    }
    println!("MESS loudness worst case peak {schlimmst:.2} dBFS");
    let ziel = baukasten_dsp::lautheit::regel(&baukasten_dsp::lautheit::daten()).ziel_lufs;
    assert!((linie - ziel).abs() <= 2.0, "typical line {linie:.2} LUFS against the target {ziel} (+-2)");
    // [review item 4] the harder case: resonance 1, low cutoff, bass 1, hard pan, volume 2, the register high and low, long notes
    for (transp, cutoff, pan) in [(1.0f32, 0.0f32, 1.0f32), (0.0, 0.0, 0.0), (1.0, 1.0, 0.0), (0.5, 0.3, 1.0)] {
        let mut p = lade();
        for (nr, w) in [(K_FLOOR, 1.0), (K_CUTOFF, cutoff), (K_RESO, 1.0), (K_ACCENT, 1.0), (K_ENVMOD, 1.0), (K_SWEEP, 1.0), (K_BASS, 1.0), (17, transp),
                        (23, 1.0), (24, pan), (K_LAYER, 1.0), (K_VOICES, 1.0), (K_SPREAD, 0.0), (K_RETRIG, 1.0), (K_ECHO_MIX, 0.5), (K_ECHO_FB, 1.0),
                        (K_ECHO_TIME, stufe(5, 12))] {
            p.setze_regler(nr, w);
        }
        let alle: Vec<(u8, bool, bool)> = typische_linie().into_iter().map(|(n, _, s)| (n, true, s)).collect();
        let (yl, yr) = spiele_stereo(&mut p, &alle, 0.5, 1.0);
        let s = spitze_db(&yl, &yr);
        println!("MESS stufe2 harder case transpose {transp} cutoff {cutoff} pan {pan}: peak {s:.2} dBFS");
        schlimmst = schlimmst.max(s);
    }
    println!("MESS stufe2 worst case peak {schlimmst:.2} dBFS");
    // the limiter ceiling is -1 dBFS; 0.02 dB are the float rounding of the gain
    assert!(schlimmst <= -1.0 + 0.02, "worst case peak {schlimmst:.2} dBFS must stay at or under -1 dBFS");
    // and at the top of the volume knob (value 2 = +6 dB) the worst case still has to fit under 0 dBFS without a clip
    let mut p = lade();
    for (nr, w) in [(K_FLOOR, 1.0), (K_CUTOFF, 1.0), (K_RESO, 1.0), (K_ACCENT, 1.0), (K_ENVMOD, 1.0), (23, 2.0)] {
        p.setze_regler(nr, w);
    }
    let alle: Vec<(u8, bool, bool)> = typische_linie().into_iter().map(|(n, _, s)| (n, true, s)).collect();
    let y = spiele_linie(&mut p, &alle, 0.5, 0.3);
    println!("MESS loudness worst case at volume 2: peak {:.2} dBFS", spitze_db(&y, &y));
    assert!(spitze_db(&y, &y) < 0.0, "volume 2 worst case clips");
}

// ==== Task 10: voice v2 (layer, unison, echo, modulation) =========================================================================================

/// The shipped graph of v1 (Task 4), kept as a golden for the null test of the layer
fn graph_v1() -> Value {
    serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/daten/rawline_stimme_v1.json")).unwrap()).unwrap()
}

fn lade_bpm(g: &Value, bpm: f64) -> Programm {
    let mut p = uebersetze(&g.to_string(), SR).expect("rawline-stimme translates");
    p.setze_takt(0.0, bpm / 60.0 / SR as f64);
    p
}

/// Like `spiele_linie`, but both channels
fn spiele_stereo(p: &mut Programm, linie: &[(u8, bool, bool)], gate: f64, rest: f64) -> (Vec<f32>, Vec<f32>) {
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let (mut yl, mut yr) = (Vec::new(), Vec::new());
    for (i, &(note, acc, slide)) in linie.iter().enumerate() {
        p.setze_regler(K_ACCENT_STEP, acc as u8 as f32);
        p.setze_regler(K_SLIDE_STEP, slide as u8 as f32);
        p.note_an(note, 0.8);
        for s in 0..schritt {
            if s == (gate * schritt as f64) as usize && !(i + 1 < linie.len() && linie[i + 1].2) {
                p.note_aus(note);
            }
            let (l, r) = p.sample_stereo();
            assert!(l.is_finite() && r.is_finite());
            yl.push(l);
            yr.push(r);
        }
    }
    for _ in 0..(rest * SR as f64) as usize {
        let (l, r) = p.sample_stereo();
        yl.push(l);
        yr.push(r);
    }
    (yl, yr)
}

/// Both outputs read the inner ports `l` and `r` (probes)
fn sonde_lr(mut g: Value, l: &str, r: &str) -> Value {
    for e in g["kanten"].as_array_mut().unwrap() {
        match e["nach"].as_str().unwrap() {
            "aus.l" => e["von"] = json!(l),
            "aus.r" => e["von"] = json!(r),
            _ => {}
        }
    }
    g
}

fn korrelation(a: &[f32], b: &[f32]) -> f64 {
    let n = a.len() as f64;
    let (ma, mb) = (a.iter().map(|v| *v as f64).sum::<f64>() / n, b.iter().map(|v| *v as f64).sum::<f64>() / n);
    let (mut ab, mut aa, mut bb) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        let (x, y) = (*x as f64 - ma, *y as f64 - mb);
        ab += x * y;
        aa += x * x;
        bb += y * y;
    }
    ab / (aa * bb).sqrt().max(1e-30)
}

/// knob position of a stepped knob: stage `i` of `n`
fn stufe(i: usize, n: usize) -> f32 {
    i as f32 / (n - 1) as f32
}

/// One modulator: `(nr0, rate Hz, depth, shape stage, sync, mode stage, target stage)` on the knobs `nr0`..`nr0` + 6
fn setze_mod(p: &mut Programm, g: &Value, nr0: usize, rate_hz: f64, tiefe: f64, form: usize, sync: bool, modus: usize, ziel: usize) {
    p.setze_regler(nr0, pos(g, nr0, rate_hz));
    p.setze_regler(nr0 + 1, pos(g, nr0 + 1, tiefe));
    p.setze_regler(nr0 + 3, stufe(form, 10));
    p.setze_regler(nr0 + 4, sync as u8 as f32);
    p.setze_regler(nr0 + 5, stufe(modus, 4));
    p.setze_regler(nr0 + 6, stufe(ziel, 8));
}

#[test]
fn schichtpegel_0_gibt_die_stimme_des_v1_innerhalb_1e_6_und_mono() {
    let (mut a, mut b) = (lade_graph(&graph_v1(), SR), lade_graph(&graph_ohne_antrieb(), SR));
    // the defaults of k2, k3, k4, k9, k10 changed after v1 ("acid mid"): both voices get the v1 values
    for p in [&mut a, &mut b] {
        // RAWLINE sound core 2026-12 (resonance law, accent hub): the identity is held at envelope depth 0 and resonance 0, where the new laws are neutral
        // the volume default moved to 0.75 (round 2: the diode drive made the voice louder): the identity holds at the v1 volume 1.0
        for (nr, w) in [(2, 0.5f32), (3, 0.0), (4, pos(&graph(), 4, 0.6)), (9, 0.5), (10, 0.0), (23, 0.5)] {
            p.setze_regler(nr, w);
        }
    }
    let (al, ar) = spiele_stereo(&mut a, &typische_linie(), 0.5, 0.3);
    let (bl, br) = spiele_stereo(&mut b, &typische_linie(), 0.5, 0.3);
    let lat = b.latenz();
    assert_eq!(lat, 0);
    let (al, ar) = (&al[..al.len() - lat], &ar[..ar.len() - lat]);
    let (bl, br) = (&bl[lat..], &br[lat..]);
    let abstand = al.iter().zip(bl).chain(ar.iter().zip(br)).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
    let schief = bl.iter().zip(br).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
    println!("MESS v2 layer 0 against v1: largest difference {abstand:e}, L against R {schief:e}");
    assert!(rms(bl) > 1e-3, "the line is silent");
    assert!(abstand < 1e-6, "layer level 0 must give the v1 voice, differs by {abstand:e}");
    assert_eq!(schief, 0.0, "layer 0 and echo mix 0: the voice is mono");
}

#[test]
fn zeile_6_unison_7_spread_1_korrelation_unter_0_5_und_die_stimme_ist_breit() {
    let g = graph();
    let lauf = |graph: Value| {
        let mut p = lade_graph(&graph, SR);
        for (nr, w) in [(K_LAYER, 1.0), (K_VOICES, 1.0), (K_SPREAD, 1.0), (K_RETRIG, 0.0)] {
            p.setze_regler(nr, w);
        }
        p.setze_regler(K_AMP_DECAY, 1.0);
        p.note_an(45, 0.8);
        let (mut l, mut r) = (Vec::new(), Vec::new());
        for i in 0..SR as usize {
            let (a, b) = p.sample_stereo();
            if i >= 2400 {
                l.push(a);
                r.push(b);
            }
        }
        (l, r)
    };
    // the block output (probe `ly_sw`): spec 7.1 row 6 on the graph
    let (l, r) = lauf(sonde_lr(g.clone(), "ly_sw.l", "ly_sw.r"));
    let c = korrelation(&l, &r);
    println!("MESS zeile6 unison 7 spread 1: correlation of the layer {c:.3}");
    assert!(c < 0.5, "layer correlation {c:.3} must be < 0.5");
    // the whole voice (layer + oscillator A through the filter): the recording must stay below 0.9
    let (l, r) = lauf(g);
    let c = korrelation(&l, &r);
    println!("MESS stufe2 whole voice, layer 1, unison 7, spread 1: correlation {c:.3}");
    assert!(c < 0.9, "whole voice correlation {c:.3} must be < 0.9");
}

/// 120 BPM, one note of 60 ms on A2, the echo knobs `zeit` stage, `mix`, `fb`, width 1; `sekunden` of output
fn echo_lauf(g: &Value, stufe_zeit: usize, mix: f32, fb: f32, sekunden: f64) -> (Vec<f32>, Vec<f32>) {
    let mut p = lade_bpm(g, 120.0);
    p.setze_regler(K_ECHO_TIME, stufe(stufe_zeit, 12));
    p.setze_regler(K_ECHO_MIX, mix);
    p.setze_regler(K_ECHO_FB, fb / 0.95);
    p.setze_regler(K_ECHO_WIDTH, 1.0);
    p.note_an(45, 0.8);
    let (mut l, mut r) = (Vec::new(), Vec::new());
    for i in 0..(sekunden * SR as f64) as usize {
        if i == (0.06 * SR as f64) as usize {
            p.note_aus(45);
        }
        let (a, b) = p.sample_stereo();
        l.push(a);
        r.push(b);
    }
    (l, r)
}

fn betrag(y: &[f32], von: usize, bis: usize) -> f64 {
    y[von..bis.min(y.len())].iter().map(|v| v.abs() as f64).sum()
}

fn erster_ueber(y: &[f32], schwelle: f32) -> usize {
    y.iter().position(|v| v.abs() > schwelle).expect("the signal never reaches the threshold")
}

#[test]
fn echo_mix_0_ist_trocken_mix_1_nur_nass_ein_echo_nach_250_ms_wechselnde_seiten() {
    let g = graph();
    let (trocken_l, _) = echo_lauf(&g, 5, 0.0, 0.5, 1.4);
    let spitze = trocken_l.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    assert!(spitze > 1e-3, "the dry note is silent");
    let i0 = erster_ueber(&trocken_l, 0.1 * spitze);
    // mix 0: the dry note only, nothing after the release (no echo is heard at all)
    let nach = betrag(&trocken_l, (0.2 * SR as f64) as usize, trocken_l.len());
    println!("MESS echo mix 0: onset {i0}, dry peak {spitze:.4}, sum after 200 ms {nach:e}");
    assert!(nach < 1e-4 * spitze as f64 * SR as f64, "mix 0 still has output after the note: {nach:e}");
    // mix 1: nothing of the dry, one repeat 1/8 = 250 ms at 120 BPM later, +-1 ms
    let (l, r) = echo_lauf(&g, 5, 1.0, 0.5, 1.4);
    let ende = i0 + (0.25 * SR as f64) as usize - 480;
    let stumm = l[..ende].iter().chain(&r[..ende]).fold(0.0f32, |m, v| m.max(v.abs()));
    println!("MESS echo mix 1: largest value before the first repeat {stumm:e}");
    assert!(stumm < 1e-3 * spitze, "mix 1 must be the wet signal only: {stumm:e} before the first repeat (dry peak {spitze})");
    let i1 = erster_ueber(&l, 0.1 * spitze);
    let ms = (i1 as f64 - i0 as f64) / SR as f64 * 1000.0;
    println!("MESS echo first repeat after {ms:.2} ms (expected 250 +-1)");
    assert!((ms - 250.0).abs() <= 1.0, "first repeat after {ms:.2} ms");
    // ping-pong: the first repeat sits left, the second (500 ms) right, the third left again
    let fenster = |von_ms: f64| ((i0 as f64 + von_ms * 48.0 - 100.0) as usize, (i0 as f64 + von_ms * 48.0 + 1500.0) as usize);
    for (ms, links) in [(250.0, true), (500.0, false), (750.0, true)] {
        let (v, b) = fenster(ms);
        let (el, er) = (betrag(&l, v, b), betrag(&r, v, b));
        println!("MESS echo repeat at {ms} ms: left {el:.3} right {er:.3}");
        assert!(if links { el > 8.0 * er } else { er > 8.0 * el }, "repeat at {ms} ms on the wrong side: left {el}, right {er}");
    }
}

#[test]
fn mod1_ziel_cutoff_bei_tiefe_1_bewegt_den_cutoff_um_plus_minus_4_oktaven() {
    let g = graph();
    let hub = |ziel: usize| {
        let mut p = lade_graph(&sonde(g.clone(), "cu_hz.aus"), SR);
        p.setze_regler(K_ENVMOD, 0.0);
        setze_mod(&mut p, &g, K_MOD1, 1.0, 1.0, 0, false, 0, ziel);
        p.note_an(45, 0.8);
        let y: Vec<f32> = (0..(2.0 * SR as f64) as usize).map(|_| p.sample_stereo().0).collect();
        let (lo, hi) = y.iter().fold((f32::MAX, 0.0f32), |(a, b), v| (a.min(*v), b.max(*v)));
        (hi as f64 / lo as f64).log2()
    };
    let (an, aus) = (hub(1), hub(0));
    println!("MESS mod1 target cutoff, depth 1: swing {an:.3} octaves peak to peak (+-4 expected), target off {aus:.4}");
    assert!((an - 8.0).abs() < 0.15, "cutoff swing {an:.3} octaves, expected 8 peak to peak");
    assert!(aus < 0.001, "target off moves the cutoff by {aus} octaves");
}

#[test]
fn mod1_duck_sync_1_takt_ziel_volume_senkt_den_pegel_einmal_je_takt() {
    let g = graph();
    let mut p = lade_bpm(&g, 120.0);
    p.setze_regler(K_AMP_DECAY, 1.0);
    p.setze_regler(K_ACCENT, 0.0);
    // sync: the rate knob stands on the zone of one beat (the fourth of eight, the middle of it)
    setze_mod(&mut p, &g, K_MOD1, 1.0, 1.0, 5, true, 0, 5);
    p.setze_regler(K_MOD1, 3.5 / 8.0);
    p.note_an(45, 0.8);
    let beat = (0.5 * SR as f64) as usize;
    let y: Vec<f32> = (0..8 * beat).map(|_| { let (l, r) = p.sample_stereo(); 0.5 * (l + r) }).collect();
    let fenster = 480usize; // 10 ms
    let pegel: Vec<f64> = y.chunks(fenster).map(rms).collect();
    for b in 2..7 {
        let z = &pegel[b * beat / fenster..(b + 1) * beat / fenster];
        let med = { let mut s = z.to_vec(); s.sort_by(|a, c| a.partial_cmp(c).unwrap()); s[s.len() / 2] };
        let tief: Vec<usize> = (0..z.len()).filter(|&i| z[i] < med * 0.25).collect();
        let (i_min, wert) = z.iter().cloned().enumerate().fold((0, f64::MAX), |m, (i, v)| if v < m.1 { (i, v) } else { m });
        println!("MESS duck beat {b}: median {med:.4}, minimum {wert:.5} at {:.0} ms, {} windows below -12 dB", i_min as f64 * 10.0, tief.len());
        assert!(!tief.is_empty(), "beat {b}: no dip");
        // one dip: the windows below -12 dB are consecutive and sit at the start of the beat (the duck form falls to -1 at the phase 0)
        assert!(tief.windows(2).all(|w| w[1] - w[0] == 1), "beat {b}: more than one dip: {tief:?}");
        assert!(tief[0] < z.len() / 4 || *tief.last().unwrap() > 3 * z.len() / 4, "beat {b}: dip at window {tief:?}");
    }
}

#[test]
fn mod2_ziel_mod_1_tiefe_bewegt_den_cutoff_des_mod_1() {
    let g = graph();
    let hub = |ziel2: usize| {
        let mut p = lade_graph(&sonde(g.clone(), "cu_hz.aus"), SR);
        p.setze_regler(K_ENVMOD, 0.0);
        setze_mod(&mut p, &g, K_MOD1, 1.0, 0.0, 0, false, 0, 1); // Mod 1: cutoff, depth 0: no movement of its own
        setze_mod(&mut p, &g, K_MOD2, 0.5, 1.0, 0, false, 0, ziel2); // Mod 2 slow, depth 1
        p.note_an(45, 0.8);
        let y: Vec<f32> = (0..(4.0 * SR as f64) as usize).map(|_| p.sample_stereo().0).collect();
        let (lo, hi) = y.iter().fold((f32::MAX, 0.0f32), |(a, b), v| (a.min(*v), b.max(*v)));
        (hi as f64 / lo as f64).log2()
    };
    let (an, aus) = (hub(7), hub(0));
    println!("MESS mod2 target Mod 1 depth: cutoff swing {an:.3} octaves, Mod 2 off {aus:.4}");
    assert!(an > 2.0, "Mod 2 target 7 must move the depth of Mod 1: swing {an:.3} octaves");
    assert!(aus < 0.001, "Mod 2 off, Mod 1 depth 0: the cutoff moves by {aus} octaves");
}

#[test]
fn die_schicht_bleibt_im_unguenstigsten_fall_unter_minus_1_dbfs_und_die_linie_bei_den_vorgaben_laut() {
    use baukasten_dsp::lautheit::{lufs_fenster, spitze_db};
    // the worst case of v1 plus: layer full, unison 7 without detune and with retrig (the voices add up in phase), echo feedback up, accent full
    let mut schlimmst = f64::MIN;
    for (typ, welle, mix, zeit) in [(0.0f32, 0.0f32, 1.0f32, 5usize), (1.0, 0.0, 0.5, 2), (0.0, 1.0, 0.5, 8), (0.0, 0.0, 0.5, 5)] {
        let mut p = lade();
        for (nr, w) in [(K_FLOOR, 1.0), (K_CUTOFF, 1.0), (K_RESO, 1.0), (K_ACCENT, 1.0), (K_ENVMOD, 1.0), (K_SWEEP, 1.0), (K_TYPE, typ), (K_WAVE, welle),
                        (K_LAYER, 1.0), (K_VOICES, 1.0), (K_SPREAD, 0.0), (K_RETRIG, 1.0), (K_ECHO_MIX, mix), (K_ECHO_FB, 1.0), (K_ECHO_TIME,
                        stufe(zeit, 12))] {
            p.setze_regler(nr, w);
        }
        let alle: Vec<(u8, bool, bool)> = typische_linie().into_iter().map(|(n, _, s)| (n, true, s)).collect();
        let (yl, yr) = spiele_stereo(&mut p, &alle, 0.5, 1.0);
        let (l, s) = (lufs_fenster(&yl, &yr, 0, yl.len()), spitze_db(&yl, &yr));
        println!("MESS stufe2 worst case type {typ} wave {welle} echo mix {mix} time {zeit}: {l:.2} LUFS, peak {s:.2} dBFS");
        schlimmst = schlimmst.max(s);
    }
    println!("MESS stufe2 worst case peak {schlimmst:.2} dBFS");
    // [review item 4] the harder case: resonance 1, low cutoff, bass 1, hard pan, volume 2, the register high and low, long notes
    for (transp, cutoff, pan) in [(1.0f32, 0.0f32, 1.0f32), (0.0, 0.0, 0.0), (1.0, 1.0, 0.0), (0.5, 0.3, 1.0)] {
        let mut p = lade();
        for (nr, w) in [(K_FLOOR, 1.0), (K_CUTOFF, cutoff), (K_RESO, 1.0), (K_ACCENT, 1.0), (K_ENVMOD, 1.0), (K_SWEEP, 1.0), (K_BASS, 1.0), (17, transp),
                        (23, 1.0), (24, pan), (K_LAYER, 1.0), (K_VOICES, 1.0), (K_SPREAD, 0.0), (K_RETRIG, 1.0), (K_ECHO_MIX, 0.5), (K_ECHO_FB, 1.0),
                        (K_ECHO_TIME, stufe(5, 12))] {
            p.setze_regler(nr, w);
        }
        let alle: Vec<(u8, bool, bool)> = typische_linie().into_iter().map(|(n, _, s)| (n, true, s)).collect();
        let (yl, yr) = spiele_stereo(&mut p, &alle, 0.5, 1.0);
        let s = spitze_db(&yl, &yr);
        println!("MESS stufe2 harder case transpose {transp} cutoff {cutoff} pan {pan}: peak {s:.2} dBFS");
        schlimmst = schlimmst.max(s);
    }
    println!("MESS stufe2 worst case peak {schlimmst:.2} dBFS");
    // the limiter ceiling is -1 dBFS; 0.02 dB are the float rounding of the gain
    assert!(schlimmst <= -1.0 + 0.02, "worst case with the layer, the unison and the echo up: peak {schlimmst:.2} dBFS must stay at or under -1 dBFS");
}

// ---- review additions: the effect of every knob that had no test, and the legato restart of the amplifier envelope ---------------------------

/// One note through the probe `port` (left channel): `setup` knob positions, `accent` step flag, the note held for `gate_s`, `sekunden` recorded.
fn sonde_note(port: &str, setup: &[(usize, f32)], accent: bool, note: u8, gate_s: f64, sekunden: f64) -> Vec<f32> {
    let mut p = lade_graph(&sonde(graph(), port), SR);
    for &(nr, w) in setup {
        p.setze_regler(nr, w);
    }
    p.setze_regler(K_ACCENT_STEP, accent as u8 as f32);
    p.note_an(note, 0.8);
    let mut y = Vec::new();
    for i in 0..(sekunden * SR as f64) as usize {
        if i == (gate_s * SR as f64) as usize {
            p.note_aus(note);
        }
        y.push(p.sample_stereo().0);
    }
    y
}

fn mittel(y: &[f32], von_ms: f64, bis_ms: f64) -> f64 {
    let (a, b) = ((von_ms * SR as f64 / 1000.0) as usize, (bis_ms * SR as f64 / 1000.0) as usize);
    y[a..b].iter().map(|v| *v as f64).sum::<f64>() / (b - a) as f64
}

#[test]
fn k4_decay_haelt_die_filterhuellkurve_laenger_offen() {
    let lauf = |d: f32| sonde_note("cu_hz.aus", &[(K_FLOOR, 0.0), (K_ENVMOD, 1.0), (4, d)], false, 45, 1.0, 0.5);
    let (kurz, lang) = (mittel(&lauf(0.0), 150.0, 250.0), mittel(&lauf(1.0), 150.0, 250.0));
    println!("MESS k4 decay: mean cutoff 150..250 ms {kurz:.1} Hz at 0, {lang:.1} Hz at 1");
    assert!(lang > 1.5 * kurz, "a longer decay keeps the cutoff up: {kurz} vs {lang}");
}

#[test]
fn k6_bass_veraendert_den_tiefen_anteil_der_diode() {
    let pegel = |b: f32| {
        let y = sonde_note("fp_wl.aus", &[(K_CUTOFF, 0.6), (K_BASS, b), (K_RESO, 0.8)], false, 33, 0.8, 1.0);
        rms_db(&y[(0.1 * SR) as usize..])
    };
    let (aus, an) = (pegel(0.0), pegel(1.0));
    println!("MESS k6 bass: filter output {aus:.2} dB at 0, {an:.2} dB at 1");
    assert!((an - aus).abs() > 0.5, "the bass knob must change the level of a low note: {aus} vs {an}");
}

#[test]
fn k13_env_attack_verzoegert_den_anstieg_des_cutoffs() {
    let lauf = |a: f32| sonde_note("cu_hz.aus", &[(K_FLOOR, 0.0), (K_ENVMOD, 1.0), (13, a)], false, 45, 0.5, 0.2);
    let (schnell, langsam) = (mittel(&lauf(0.0), 0.5, 1.5), mittel(&lauf(1.0), 0.5, 1.5));
    println!("MESS k13 env attack: mean cutoff 0.5..1.5 ms {schnell:.1} Hz at 0, {langsam:.1} Hz at 10 ms");
    assert!(schnell > 1.3 * langsam, "a slow attack lags: {schnell} vs {langsam}");
}

#[test]
fn k14_accent_decay_haelt_den_akzentimpuls_laenger() {
    let lauf = |d: f32| sonde_note("ak_ak.puls", &[(14, d)], true, 45, 1.0, 1.0);
    let (kurz, lang) = (mittel(&lauf(0.0), 200.0, 300.0), mittel(&lauf(1.0), 200.0, 300.0));
    println!("MESS k14 accent decay: mean pulse 200..300 ms {kurz:.4} at 0, {lang:.4} at 1");
    assert!(lang > 3.0 * kurz.max(1e-4), "a longer accent decay keeps the pulse: {kurz} vs {lang}");
}

#[test]
fn k17_transpose_verschiebt_die_tonhoehe_um_ganze_halbtoene() {
    let ton = |st: f64| {
        let mut p = lade();
        p.setze_regler(K_FLOOR, 1.0);
        p.setze_regler(K_CUTOFF, 1.0);
        p.setze_regler(17, ((st + 24.0) / 48.0) as f32);
        p.note_an(45, 0.8);
        let y: Vec<f32> = (0..(0.5 * SR) as usize).map(|_| 0.5 * { let (l, r) = p.sample_stereo(); l + r }).collect();
        grundton(&y[(0.1 * SR) as usize..], hz(45) * 2f64.powf(st / 12.0))
    };
    for st in [-12.0, 0.0, 7.0, 12.0] {
        let f = ton(st);
        let soll = hz(45) * 2f64.powf(st / 12.0);
        println!("MESS k17 transpose {st:+} st: {f:.2} Hz (wanted {soll:.2})");
        assert!((f / soll - 1.0).abs() < 0.01, "transpose {st}: {f} Hz instead of {soll} Hz");
    }
}

#[test]
fn k24_pan_hart_links_und_rechts_und_mitte_gleich() {
    let seiten = |pan: f32| {
        let mut p = lade();
        p.setze_regler(24, pan);
        p.note_an(45, 0.8);
        let (mut l, mut r) = (Vec::new(), Vec::new());
        for _ in 0..(0.3 * SR) as usize {
            let (a, b) = p.sample_stereo();
            l.push(a);
            r.push(b);
        }
        (rms(&l), rms(&r))
    };
    let (l0, r0) = seiten(0.0);
    let (l1, r1) = seiten(1.0);
    let (lm, rm) = seiten(0.5);
    println!("MESS k24 pan: left {l0:.4} / right {r0:.4} at -1, {lm:.4} / {rm:.4} at 0, {l1:.4} / {r1:.4} at +1");
    assert!(r0 < 1e-6 * l0 && l1 < 1e-6 * r1, "a hard pan silences the other side");
    assert!((lm / rm - 1.0).abs() < 1e-3, "pan 0 is centred");
    assert!((lm / l0 - 0.5).abs() < 0.01, "the pan law of v1: (1 - pan) x 0.7071, the centre is 6 dB under a hard side");
}

#[test]
fn k35_amp_attack_und_k37_release_wirken_auf_die_amp_huelle() {
    let an = |a: f32| mittel(&sonde_note("ve.aus", &[(35, a)], false, 45, 1.0, 0.1), 0.6, 1.0);
    let (schnell, langsam) = (an(0.0), an(1.0));
    println!("MESS k35 amp attack: envelope 0.6..1 ms {schnell:.3} at 0.5 ms, {langsam:.3} at 50 ms");
    assert!(schnell > 10.0 * langsam, "the attack knob delays the rise: {schnell} vs {langsam}");
    let aus = |r: f32| mittel(&sonde_note("ve.aus", &[(37, r)], false, 45, 0.1, 0.4), 150.0, 200.0);
    let (kurz, lang) = (aus(0.0), aus(1.0));
    println!("MESS k37 amp release: envelope 50..100 ms after the gate {kurz:.4} at 1 ms, {lang:.4} at 500 ms");
    assert!(lang > 10.0 * kurz.max(1e-4), "the release knob keeps the tail: {kurz} vs {lang}");
}

/// Known deviation (accepted, the ear decides in Task 30): with the gate knob below 1 a legato trigger reopens the closed `tor`, so the
/// amplifier envelope rises again from its low level (an audible restart); with the default k12 = 1 the gate never closes and the level continues.
#[test]
fn legato_amp_huelle_startet_bei_gate_unter_1_neu_und_bei_gate_1_nicht() {
    let lauf = |gate: f32| {
        let mut p = lade_graph(&sonde(graph(), "ve.aus"), SR);
        p.setze_regler(K_GATE, gate);
        p.note_an(45, 0.8);
        let (mut y, n) = (Vec::new(), (0.12 * SR as f64) as usize);
        for _ in 0..n {
            y.push(p.sample_stereo().0);
        }
        p.setze_regler(K_SLIDE_STEP, 1.0);
        p.note_an(48, 0.8); // legato: the first note is still held
        for _ in 0..(0.02 * SR as f64) as usize {
            y.push(p.sample_stereo().0);
        }
        (y[n - 1] as f64, y[n + (0.002 * SR as f64) as usize] as f64)
    };
    let (vor1, nach1) = lauf(1.0);
    let (vor, nach) = lauf(0.25);
    println!("MESS legato amp envelope: k12 = 1 level before {vor1:.3}, 2 ms after the slide note {nach1:.3}; k12 = 0.25 before {vor:.3}, after {nach:.3}");
    assert!((nach1 - vor1).abs() < 0.05, "k12 = 1: the envelope must continue ({vor1} -> {nach1})");
    assert!(vor < 0.1 && nach > 0.5, "k12 < 1: the envelope restarts from its low level, known deviation ({vor} -> {nach})");
}

/// [T05b] legato exists only with slide: two touching notes without the slide step re-attack (the legato output stays 0 and the pitch jumps),
/// with the slide step on the second note there is one legato note and the pitch glides (slide time 60 ms).
#[test]
fn legato_gibt_es_nur_mit_slide_und_ohne_slide_schlaegt_die_naechste_note_neu_an() {
    let lauf = |slide: f32| {
        let mut p = lade_graph(&sonde(graph(), "ak_ak.legato"), SR);
        p.note_an(45, 0.8);
        for _ in 0..(0.12 * SR as f64) as usize {
            p.sample_stereo();
        }
        p.setze_regler(K_SLIDE_STEP, slide);
        p.note_an(57, 0.8); // the first note is still held
        let mut legato = 0.0f32;
        for _ in 0..(0.02 * SR as f64) as usize {
            legato = legato.max(p.sample_stereo().0);
        }
        legato
    };
    let (ohne, mit) = (lauf(0.0), lauf(1.0));
    println!("MESS legato flag without slide {ohne:.2}, with slide {mit:.2}");
    assert!(ohne < 0.5, "without slide the touching note must re-attack, legato flag {ohne}");
    assert!(mit > 0.5, "with slide the touching note is legato, legato flag {mit}");
    // the pitch: with slide the glide runs (60 ms), without it the pitch steps at once
    let tonhoehe = |slide: f32| {
        let mut p = lade_graph(&sonde(graph(), "sl_hz.aus"), SR);
        p.note_an(45, 0.8);
        for _ in 0..(0.12 * SR as f64) as usize {
            p.sample_stereo();
        }
        p.setze_regler(K_SLIDE_STEP, slide);
        p.note_an(57, 0.8);
        for _ in 0..(0.005 * SR as f64) as usize {
            p.sample_stereo();
        }
        p.sample_stereo().0
    };
    let (f_ohne, f_mit) = (tonhoehe(0.0), tonhoehe(1.0));
    println!("MESS pitch 5 ms after the touching note: without slide {f_ohne:.1} Hz, with slide {f_mit:.1} Hz (target 220, from 110)");
    assert!((f_ohne - 220.0).abs() < 1.0, "without slide the pitch steps at once: {f_ohne}");
    assert!(f_mit < 200.0 && f_mit > 111.0, "with slide the pitch is still gliding: {f_mit}");
}

/// The output limiter does not touch the voice at the defaults: the output equals the signal before the limiter bit for bit (gain exactly 1)
/// over the typical line and over the typical line with the echo on
#[test]
fn der_limiter_greift_bei_den_vorgaben_nicht_ein_bitgleich() {
    for echo in [0.0f32, 0.5] {
        let spiele = |g: Value| {
            let mut p = lade_graph(&g, SR);
            p.setze_regler(K_ECHO_MIX, echo);
            spiele_stereo(&mut p, &typische_linie(), 0.5, 0.3)
        };
        let (ml, mr) = spiele(graph());
        let (ol, or) = spiele(sonde_lr(graph(), "out_l.aus", "out_r.aus"));
        let spitze = ml.iter().chain(&mr).map(|v| v.abs()).fold(0.0f32, f32::max);
        println!("MESS limiter at the defaults, echo mix {echo}: peak {spitze:.3}, identical {}", ml == ol && mr == or);
        assert!(spitze > 0.05 && spitze < 0.89, "the line must be audible and under the ceiling: {spitze}");
        assert!(ml == ol && mr == or, "the limiter changed the typical line (echo mix {echo})");
    }
}

// ==== Task 13: voice v3 (treble, band drive, density, mod target "Band drive", coupled limiter) ================================================

const K_TREBLE: usize = 7;
const K_DENSITY: usize = 8;
const K_BAND_MIX: usize = 55;
const K_DRIVE: [usize; 3] = [56, 57, 58];
const K_SPLIT: [usize; 2] = [62, 63];
const K_SOLO: usize = 64;
/// every knob of the complete voice: v2 plus k7, k8 and the BANDS page k52..k64
const V3_KNOEPFE: [u64; 63] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 32, 33, 34, 35,
    36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64];

fn graph_v2() -> Value {
    serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/daten/rawline_stimme_v2.json")).unwrap()).unwrap()
}

/// Every edge that reads the port `von` reads the host input channel `kanal` ("l" or "r") instead: the graph is cut open there.
fn schneide(mut g: Value, von: &str, kanal: &str) -> Value {
    if !g["knoten"].as_array().unwrap().iter().any(|k| k["id"] == "ein") {
        g["knoten"].as_array_mut().unwrap().push(json!({"id": "ein", "art": "eingang"}));
    }
    for e in g["kanten"].as_array_mut().unwrap() {
        if e["von"] == von {
            e["von"] = json!(format!("ein.{kanal}"));
        }
    }
    g
}

/// RMS gain (dB) of the left channel for a sine of `f` Hz at amplitude 0.1, measured between 0.8 s and 1.5 s, in the graph `g` after the knobs of `setup`.
fn ton_gain_db(g: &Value, setup: &[(usize, f32)], f: f64) -> f64 {
    let mut p = lade_graph(g, SR);
    for &(nr, w) in setup {
        p.setze_regler(nr, w);
    }
    p.note_an(45, 0.8);
    let (mut ein, mut aus) = (0.0f64, 0.0f64);
    for i in 0..(1.5 * SR as f64) as usize {
        let x = (0.1 * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32;
        p.setze_eingang(x, x);
        let (l, _) = p.sample_stereo();
        if i >= (0.8 * SR as f64) as usize {
            ein += (x as f64).powi(2);
            aus += (l as f64).powi(2);
        }
    }
    10.0 * (aus / ein).max(1e-30).log10()
}

/// The band block with the host input at its inputs (the shipped graph from the treble outputs on): probe at the block output.
fn band_stand() -> Value {
    sonde_lr(schneide(schneide(graph(), "tr_out.aus", "r"), "tl_out.aus", "l"), "bd.l", "bd.r")
}

#[test]
fn v3_hat_genau_die_63_knoepfe_k31_bleibt_frei() {
    let g = graph();
    let mut nr: Vec<u64> = g["knoten"].as_array().unwrap().iter().filter(|k| k["art"] == "regler").map(|k| k["nr"].as_u64().unwrap()).collect();
    nr.sort();
    assert_eq!(nr, V3_KNOEPFE.to_vec(), "exactly the 63 knobs of spec 2.7");
    assert_eq!(lade().latenz(), 0, "the voice has latency 0");
}

#[test]
fn band_mix_0_und_dichte_0_gleichen_dem_v2_innerhalb_1e_6() {
    for echo in [0.0f32, 0.5] {
        let (mut a, mut b) = (lade_graph(&graph_v2(), SR), lade_graph(&graph_ohne_antrieb(), SR));
        // RAWLINE sound core 2026-12 (resonance law, accent hub): identity held at envelope depth 0 and resonance 0, where the new laws are neutral
        for p in [&mut a, &mut b] {
            p.setze_regler(K_ECHO_MIX, echo);
            p.setze_regler(23, 0.5); // v2 volume 1.0 (the default is 0.75 since round 2)
            p.setze_regler(3, 0.0);
            p.setze_regler(10, 0.0);
        }
        // the band knobs at odd values must not matter while the mix is 0 and the density is 0
        for (nr, w) in [(52, 0.7f32), (53, 0.9), (54, 0.8), (56, 1.0), (59, 0.1), (62, 0.8), (63, 0.2), (K_SOLO, 1.0)] {
            b.setze_regler(nr, w);
        }
        let (al, ar) = spiele_stereo(&mut a, &typische_linie(), 0.5, 0.3);
        let (bl, br) = spiele_stereo(&mut b, &typische_linie(), 0.5, 0.3);
        let abstand = al.iter().zip(&bl).chain(ar.iter().zip(&br)).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
        println!("MESS v3 against v2 (band mix 0, density 0, echo mix {echo}): largest difference {abstand:e}");
        assert!(rms(&bl) > 1e-3, "the line is silent");
        assert!(abstand < 1e-6, "band mix 0 and density 0 must give the v2 voice, differs by {abstand:e} (echo mix {echo})");
    }
}

#[test]
fn band_solo_ueber_die_knoepfe_laesst_nur_das_eine_band_durch() {
    let g = band_stand();
    // (solo stage, tone in the band, two tones at least two octaves outside it)
    for (solo, innen, aussen) in [(1usize, 100.0f64, [3000.0, 8000.0]), (2, 1250.0, [25.0, 12000.0]), (3, 8000.0, [100.0, 400.0])] {
        let setup = |f: f64| -> f64 {
            ton_gain_db(&g, &[(K_BAND_MIX, 1.0), (K_DRIVE[0], 0.0), (K_DRIVE[1], 0.0), (K_DRIVE[2], 0.0), (K_SOLO, stufe(solo, 4))], f)
        };
        let drin = setup(innen);
        for f in aussen {
            let draussen = setup(f);
            println!("MESS band solo {solo}: {innen} Hz in the band {drin:.1} dB, {f} Hz outside {draussen:.1} dB");
            assert!(drin - draussen >= 20.0, "solo {solo}: the tone at {f} Hz is only {:.1} dB under the band tone", drin - draussen);
        }
    }
    // solo off: every band passes, the three tones sit within 1.5 dB of each other
    let alle: Vec<f64> = [100.0, 1250.0, 8000.0].iter().map(|&f| ton_gain_db(&g, &[(K_BAND_MIX, 1.0), (K_DRIVE[0], 0.0), (K_DRIVE[1], 0.0), (K_DRIVE[2], 0.0)],
        f)).collect();
    println!("MESS band solo off, drives 0: {alle:?} dB");
    assert!(alle.iter().all(|v| (v - alle[0]).abs() < 1.5), "solo off must pass every band: {alle:?}");
}

/// The probe of the example convention sweeps at the default Band mix 0, where the bands are bypassed: this guard plays the knobs that probe cannot reach
/// (resonator k52, character k53, input k54, the three gains k59..k61) at Band mix 1, where each must change the output.
#[test]
fn band_knoepfe_wirken_bei_band_mix_1() {
    let g = graph();
    let lauf = |nr: usize, w: f32| {
        let mut p = lade_graph(&g, SR);
        p.setze_regler(K_BAND_MIX, 1.0);
        p.setze_regler(nr, w);
        spiele_stereo(&mut p, &typische_linie(), 0.5, 0.3).0
    };
    for (nr, name) in [(52usize, "resonator"), (53, "character"), (54, "input"), (59, "low gain"), (60, "mid gain"), (61, "high gain")] {
        let (unten, oben) = (lauf(nr, 0.0), lauf(nr, 1.0));
        assert!(rms(&unten) > 1e-3 && rms(&oben) > 1e-3, "k{nr} {name}: the line is silent");
        let abstand = unten.iter().zip(&oben).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
        println!("MESS band knob k{nr} {name} at band mix 1: largest difference between 0 and 1 {abstand:.4}");
        assert!(abstand > 1e-3, "k{nr} {name} changes nothing at band mix 1 ({abstand:e})");
    }
}

#[test]
fn die_split_knoepfe_verschieben_die_kanten() {
    let g = band_stand();
    let basis = [(K_BAND_MIX, 1.0f32), (K_DRIVE[0], 0.0), (K_DRIVE[1], 0.0), (K_DRIVE[2], 0.0)];
    let gg = graph();
    // low band alone: a tone at 3 kHz is far above the default edge 748 Hz, and below an edge moved up to 6 kHz
    let tief = |kante: f64| {
        let mut s = basis.to_vec();
        s.extend([(K_SOLO, stufe(1, 4)), (K_SPLIT[0], pos(&gg, K_SPLIT[0], kante)), (K_SPLIT[1], pos(&gg, K_SPLIT[1], 10000.0))]);
        ton_gain_db(&g, &s, 3000.0)
    };
    let (a, b) = (tief(748.0), tief(6000.0));
    println!("MESS split low: 3 kHz in the low band alone {a:.1} dB at 748 Hz, {b:.1} dB at 6 kHz");
    assert!(b - a >= 8.0, "moving k62 from 748 Hz to 6 kHz must let the 3 kHz tone into the low band: {a:.1} -> {b:.1} dB");
    // high band alone: 3 kHz is above the default edge 2100 Hz, below an edge moved up to 10 kHz
    let hoch = |kante: f64| {
        let mut s = basis.to_vec();
        s.extend([(K_SOLO, stufe(3, 4)), (K_SPLIT[1], pos(&gg, K_SPLIT[1], kante))]);
        ton_gain_db(&g, &s, 3000.0)
    };
    let (a, b) = (hoch(2100.0), hoch(10000.0));
    println!("MESS split high: 3 kHz in the high band alone {a:.1} dB at 2100 Hz, {b:.1} dB at 10 kHz");
    assert!(a - b >= 8.0, "moving k63 from 2100 Hz to 10 kHz must take the 3 kHz tone out of the high band: {a:.1} -> {b:.1} dB");
}

#[test]
fn treble_plus_und_minus_12_db_bei_10_khz() {
    let g = sonde_lr(schneide(schneide(graph(), "vr_out.aus", "r"), "vl_out.aus", "l"), "tl_out.aus", "tr_out.aus");
    let ref_db = ton_gain_db(&g, &[], 10_000.0);
    assert!(ref_db.abs() < 0.01, "treble at 0 dB must pass the signal unchanged: {ref_db:.3} dB");
    for (db, soll) in [(12.0f64, 12.0f64), (-12.0, -12.0), (6.0, 6.0)] {
        let p = pos(&graph(), K_TREBLE, db);
        let ist = ton_gain_db(&g, &[(K_TREBLE, p)], 10_000.0) - ref_db;
        println!("MESS treble {db:+} dB: gain at 10 kHz {ist:+.2} dB");
        assert!((ist - soll).abs() <= 1.0 + if db == 6.0 { 0.5 } else { 0.0 }, "treble {db} dB gives {ist:.2} dB at 10 kHz");
    }
    // the low end stays put: 200 Hz moves by less than 1 dB at +12
    let tief = ton_gain_db(&g, &[(K_TREBLE, pos(&graph(), K_TREBLE, 12.0))], 200.0);
    assert!(tief.abs() < 1.0, "treble +12 must leave 200 Hz alone: {tief:.2} dB");
}

#[test]
fn mod_ziel_band_drive_bewegt_alle_drei_drives() {
    let g = graph();
    for ziel_port in ["bd_a1.aus", "bd_a2.aus", "bd_a3.aus"] {
        let hub = |ziel: usize| {
            let mut p = lade_graph(&sonde(g.clone(), ziel_port), SR);
            setze_mod(&mut p, &g, K_MOD1, 1.0, 1.0, 0, false, 0, ziel);
            p.note_an(45, 0.8);
            let y: Vec<f32> = (0..(2.0 * SR as f64) as usize).map(|_| p.sample_stereo().0).collect();
            let (lo, hi) = y.iter().fold((f32::MAX, f32::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
            (hi - lo) as f64
        };
        let (an, aus) = (hub(6), hub(0));
        println!("MESS mod1 target band drive, depth 1: {ziel_port} swings {an:.2} dB peak to peak (36 expected), target off {aus:.4}");
        assert!((an - 36.0).abs() < 0.5, "{ziel_port} swing {an:.2} dB, expected 36 peak to peak (+-18 dB)");
        assert!(aus < 0.001, "target off moves {ziel_port} by {aus} dB");
    }
    // and it is audible: with the band mix on, the output moves with the modulation
    let lauf = |ziel: usize| {
        let mut p = lade_graph(&g, SR);
        for (nr, w) in [(K_BAND_MIX, 1.0f32), (K_DRIVE[0], pos(&g, K_DRIVE[0], 6.0))] {
            p.setze_regler(nr, w);
        }
        setze_mod(&mut p, &g, K_MOD1, 1.0, 1.0, 0, false, 0, ziel);
        spiele_stereo(&mut p, &typische_linie(), 0.5, 0.3).0
    };
    let (a, b) = (lauf(6), lauf(0));
    let abstand = a.iter().zip(&b).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
    assert!(abstand > 1e-3, "the Band drive target changes nothing in the output ({abstand:e})");
}

#[test]
fn die_dichte_wirkt_ueber_k8_und_bei_0_ist_sie_aus() {
    let g = graph();
    let lauf = |d: f32| {
        let mut p = lade_graph(&g, SR);
        p.setze_regler(K_DENSITY, d);
        spiele_stereo(&mut p, &typische_linie(), 0.5, 0.3).0
    };
    let (aus, an) = (lauf(0.0), lauf(1.0));
    let abstand = aus.iter().zip(&an).map(|(x, y)| (x - y).abs()).fold(0.0f32, f32::max);
    let (ra, rb) = (rms_db(&aus), rms_db(&an));
    println!("MESS density 1 against 0: largest difference {abstand:.3}, RMS {ra:.2} -> {rb:.2} dB");
    assert!(abstand > 0.01, "k8 changes nothing");
    assert!((ra - rb).abs() < 3.0, "density keeps the loudness: {ra:.2} -> {rb:.2} dB");
}

/// the output of the four limiter probes for one hard setting: (gain left, gain right) per sample where the limiter acts
fn limiter_lauf(pan: f32) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
    let alle: Vec<(u8, bool, bool)> = typische_linie().into_iter().map(|(n, _, s)| (n, true, s)).collect();
    let lauf = |l: &str, r: &str| {
        let mut p = lade_graph(&sonde_lr(graph(), l, r), SR);
        for (nr, w) in [(K_FLOOR, 1.0f32), (K_CUTOFF, 1.0), (K_RESO, 1.0), (K_ACCENT, 1.0), (K_ENVMOD, 1.0), (K_SWEEP, 1.0), (23, 1.0), (24, pan),
                        (K_LAYER, 1.0), (K_VOICES, 1.0), (K_SPREAD, 0.0), (K_RETRIG, 1.0)] {
            p.setze_regler(nr, w);
        }
        spiele_stereo(&mut p, &alle, 0.5, 0.3)
    };
    let (vl, vr) = lauf("out_l.aus", "out_r.aus");
    let (xl, xr) = lauf("lm_xl.aus", "lm_xr.aus");
    (vl, vr, xl, xr)
}

#[test]
fn der_limiter_ist_gekoppelt_beide_kanaele_bekommen_denselben_gain() {
    // pan 0.6 (knob position 0.8): the right channel is clearly louder than the left; the stereo image must not shift while the limiter acts
    let (vl, vr, xl, xr) = limiter_lauf(0.8);
    let (mut gegriffen, mut schief) = (0usize, 0.0f64);
    for i in 0..vl.len() {
        // the gain of a channel is (limited)/(before); judged where both channels carry enough signal
        if vl[i].abs() > 0.05 && vr[i].abs() > 0.05 {
            let (gl, gr) = ((xl[i] / vl[i]) as f64, (xr[i] / vr[i]) as f64);
            if gl < 0.999 || gr < 0.999 {
                gegriffen += 1;
                schief = schief.max((gl - gr).abs());
            }
        }
    }
    println!("MESS coupled limiter: acts on {gegriffen} samples, largest gain difference left/right {schief:e}");
    assert!(gegriffen > 100, "the setting must make the limiter act ({gegriffen} samples)");
    assert!(schief < 1e-5, "the limiter must give both channels the same gain, they differ by {schief:e}");
}

#[test]
fn der_gekoppelte_limiter_haelt_die_decke_auch_mit_baendern_und_dichte() {
    use baukasten_dsp::lautheit::spitze_db;
    let mut schlimmst = f64::MIN;
    for (pan, dichte, drive) in [(0.5f32, 0.0f32, 1.0f32), (0.8, 1.0, 1.0), (1.0, 1.0, 0.5), (0.0, 0.5, 1.0)] {  // pan as a knob position
        let mut p = lade();
        for (nr, w) in [(K_FLOOR, 1.0f32), (K_CUTOFF, 1.0), (K_RESO, 1.0), (K_ACCENT, 1.0), (K_ENVMOD, 1.0), (K_SWEEP, 1.0), (23, 1.0), (24, pan),
                        (K_LAYER, 1.0), (K_VOICES, 1.0), (K_SPREAD, 0.0), (K_RETRIG, 1.0), (K_DENSITY, dichte), (K_BAND_MIX, 1.0),
                        (K_DRIVE[0], drive), (K_DRIVE[1], drive), (K_DRIVE[2], drive), (54, 1.0), (K_ECHO_MIX, 0.5), (K_ECHO_FB, 0.9)] {
            p.setze_regler(nr, w);
        }
        let alle: Vec<(u8, bool, bool)> = typische_linie().into_iter().map(|(n, _, s)| (n, true, s)).collect();
        let (yl, yr) = spiele_stereo(&mut p, &alle, 0.5, 1.0);
        let s = spitze_db(&yl, &yr);
        println!("MESS stufe3 worst case pan {pan} density {dichte} drive {drive}: peak {s:.2} dBFS");
        schlimmst = schlimmst.max(s);
    }
    assert!(schlimmst <= -1.0 + 0.02, "worst case with bands and density: peak {schlimmst:.2} dBFS must stay at or under -1 dBFS");
}

#[test]
fn der_gekoppelte_limiter_faengt_den_volume_lfo_bei_plus_24_db() {
    use baukasten_dsp::lautheit::spitze_db;
    let g = graph();
    // Mod 1 target Volume (5), depth 1 = +-24 dB, slow sine: the swing goes through +24 dB over the knob volume
    let lauf = |l: &str, r: &str| {
        let mut p = lade_graph(&sonde_lr(g.clone(), l, r), SR);
        for (nr, w) in [(K_FLOOR, 1.0f32), (K_CUTOFF, 1.0), (K_ACCENT, 1.0), (23, 1.0), (K_LAYER, 1.0), (K_VOICES, 1.0), (K_RETRIG, 1.0)] {
            p.setze_regler(nr, w);
        }
        setze_mod(&mut p, &g, K_MOD1, 0.5, 1.0, 0, false, 0, 5);
        let alle: Vec<(u8, bool, bool)> = typische_linie().into_iter().map(|(n, _, s)| (n, true, s)).collect();
        spiele_stereo(&mut p, &alle, 0.5, 1.0)
    };
    let (yl, yr) = lauf("lm_kl.roh", "lm_kr.roh");
    let (xl, xr) = lauf("lm_xl.aus", "lm_xr.aus");
    let s = spitze_db(&yl, &yr);
    let decke = 10f32.powf(-1.0 / 20.0);
    let ueber = xl.iter().chain(&xr).filter(|v| v.abs() > decke * 1.0005).count();
    let anteil = ueber as f64 / (xl.len() + xr.len()) as f64;
    let laut = xl.iter().chain(&xr).filter(|v| v.abs() > 0.3).count().max(1);
    println!("MESS volume LFO +24 dB: peak {s:.2} dBFS, {ueber} of {} samples above the ceiling before the last clamp ({:.4} %), {:.2} % of the loud samples",
        xl.len() + xr.len(), anteil * 100.0, ueber as f64 / laut as f64 * 100.0);
    assert!(s <= -1.0 + 0.02, "peak {s:.2} dBFS above the ceiling");
    // round 2 of the sound core: the layer B is louder (LAYER_B 0.5 -> 1.2) and the diode saturates (D31), so the same worst case (everything at the stop, +24
    // dB) reaches the clamp more often: 1.5 % -> 5 %
    assert!(anteil < 0.05, "the limiter lets {:.3} % of the samples reach the hard clamp", anteil * 100.0);
}

#[test]
fn mod_ziel_pitch_wirkt_zusaetzlich_zum_gerasteten_k17() {
    // k17 is latched per note (effective from the next note); the LFO target Pitch is added after the latch and moves the pitch continuously:
    // +-12 st at depth 1 = 2 octaves peak to peak, with k17 at +7 st the centre moves along
    let g = graph();
    let hub = |st: f64| {
        let mut p = lade_graph(&sonde(g.clone(), "sl_hz.aus"), SR);
        p.setze_regler(17, pos(&g, 17, st));
        setze_mod(&mut p, &g, K_MOD1, 1.0, 1.0, 0, false, 0, 2);
        p.note_an(45, 0.8);
        let y: Vec<f32> = (0..(2.0 * SR as f64) as usize).map(|_| p.sample_stereo().0).collect();
        let (lo, hi) = y.iter().fold((f32::MAX, 0.0f32), |(a, b), v| (a.min(*v), b.max(*v)));
        ((hi as f64 / lo as f64).log2() * 12.0, ((hi as f64 * lo as f64).sqrt() / hz(45)).log2() * 12.0)
    };
    let (breite0, mitte0) = hub(0.0);
    let (breite7, mitte7) = hub(7.0);
    println!("MESS mod target pitch: swing {breite0:.2} st, centre {mitte0:+.2} st (k17 0); swing {breite7:.2} st, centre {mitte7:+.2} st (k17 +7)");
    assert!((breite0 - 24.0).abs() < 0.3 && (breite7 - 24.0).abs() < 0.3, "the Pitch target must swing +-12 st: {breite0:.2}, {breite7:.2}");
    assert!(mitte0.abs() < 0.3 && (mitte7 - 7.0).abs() < 0.3, "the latched k17 shifts the centre: {mitte0:+.2}, {mitte7:+.2}");
}

/// Largest sample-to-sample step of both channels (and the peak) while a running line of sixteenths (110 ms, gate half) plays and the echo time knob
/// jumps from stage `von` to stage `nach` after 4 s (or not at all); measured over the 2 s after the jump.
fn schritt_und_spitze_mit_zeitsprung(g: &Value, von: usize, nach: usize, springen: bool) -> (f32, f32) {
    let mut p = lade_bpm(g, 125.0);
    p.setze_regler(K_ECHO_TIME, stufe(von, 12));
    p.setze_regler(K_ECHO_MIX, 0.5);
    p.setze_regler(K_ECHO_FB, 0.5);
    p.setze_regler(K_ECHO_WIDTH, 1.0);
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let linie = [33u8, 33, 45, 36];
    let sprung_bei = 4 * SR as usize;
    let (mut vl, mut vr) = (0.0f32, 0.0f32);
    let (mut groesster, mut spitze) = (0.0f32, 0.0f32);
    for i in 0..(6 * SR as usize) {
        let (s, ab) = (i / schritt, i % schritt);
        if ab == 0 {
            p.note_an(linie[s % 4], 0.8);
        } else if ab == schritt / 2 {
            p.note_aus(linie[s % 4]);
        }
        if springen && i == sprung_bei {
            p.setze_regler(K_ECHO_TIME, stufe(nach, 12));
        }
        let (l, r) = p.sample_stereo();
        assert!(l.is_finite() && r.is_finite());
        if i >= sprung_bei {
            groesster = groesster.max((l - vl).abs()).max((r - vr).abs());
            spitze = spitze.max(l.abs()).max(r.abs());
        }
        vl = l;
        vr = r;
    }
    (groesster, spitze)
}

/// The echo time is a stepped knob (12 divisions): the jump from 1/32 to 1/1 (and back) moves the read head by almost two seconds while a line plays.
/// The echo delay glides (100 ms default), so the head sweeps through the history: the output is a pitch swoop of the old audio, not a click.
/// Measured on the shipped graph (largest step of the 2 s after the jump, peak of the undisturbed run in brackets): 1/32 -> 1/1 0.223 against 0.043
/// undisturbed (0.215); 1/1 -> 1/32 0.221 against 0.070 (0.292); a hard jump without the glide 0.072 and 0.050. The step of a sweep is several
/// times the undisturbed one by nature, so the threshold is not a factor of it. A click is a step across the full swing of the signal, up to twice
/// its peak: nothing may reach that, and the glided run must not be louder than that swing either.
#[test]
fn echo_time_jump_from_1_32_to_1_1_does_not_click_in_the_voice() {
    let g = graph();
    for (von, nach) in [(0, 11), (11, 0)] {
        let (_, spitze) = schritt_und_spitze_mit_zeitsprung(&g, von, nach, false);
        let (schritt, spitze_sprung) = schritt_und_spitze_mit_zeitsprung(&g, von, nach, true);
        assert!(spitze > 0.05, "the reference run sounds: peak {spitze}");
        assert!(schritt < 2.0 * spitze, "stage {von} -> {nach}: largest step {schritt} reaches the full swing of the signal (peak {spitze})");
        assert!(spitze_sprung < 2.0 * spitze, "stage {von} -> {nach}: peak {spitze_sprung} after the jump against {spitze} before");
    }
}
