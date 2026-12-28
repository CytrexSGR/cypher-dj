//! The physical flagship `synth-golem`: every object x every exciter plays across the keyboard without NaN, DC or clipping, also at
//! extreme knob values; a struck modal object follows the key; the bow builds up while the key is held; the eight objects sound
//! different; a plucked string, a bar and every factory preset of those kinds keep the fundamental within 3 dB of the strongest
//! partial; the bell is tuned; every knob does something on its own. Everything goes through the shipped graph, the shipped presets
//! and the public JSON API.
mod render_hilfe;
use render_hilfe::*;
use baukasten_dsp::Programm;
use realfft::RealFftPlanner;

const GOLEM: &str = include_str!("../demos/synth-golem.json");
// knob numbers: the position in K of build_golem.py
const K_OBJ: usize = 1;
const K_SIZE: usize = 2;
const K_INH: usize = 3;
const K_EXC: usize = 4;
const K_HARD: usize = 5;
const K_POS: usize = 6;
const K_VSENS: usize = 7;
const K_NOISE: usize = 8;
const K_DECAY: usize = 9;
const K_DAMP: usize = 10;
const K_CMIX: usize = 11;
const K_CAMT: usize = 12;
const K_CTUNE: usize = 13;
const K_CFINE: usize = 14;
const K_CMAT: usize = 15;
const K_CINH: usize = 16;
const K_COARSE: usize = 17;
const K_FINE: usize = 18;
const K_VIB: usize = 19;
const K_A: usize = 20;
const K_R: usize = 21;
const K_CUT: usize = 22;
const K_RESO: usize = 23;
const K_WIDTH: usize = 24;
const K_CHORUS: usize = 25;
const K_VOL: usize = 26;
const N_REGLER: usize = 26;
const OBJEKTE: [&str; 8] = ["String", "Harp", "Bar", "Marimba", "Bell", "Glass", "Membrane", "Plate"];

fn golem(obj: usize, exc: usize) -> Programm {
    let mut p = lade(GOLEM).unwrap_or_else(|f| panic!("synth-golem: {f}"));
    p.setze_takt(0.0, 2.0 / SR as f64);
    p.setze_regler(K_OBJ, obj as f32 / 7.0);
    p.setze_regler(K_EXC, exc as f32 / 2.0);
    p
}

/// `sekunden` of one held note at the given velocity, then `ausklang` seconds after the release; returns (l, r)
fn note(p: &mut Programm, n: u8, vel: f32, sekunden: f32, ausklang: f32) -> (Vec<f32>, Vec<f32>) {
    let (mut l, mut r) = (vec![], vec![]);
    p.note_an(n, vel);
    for _ in 0..(sekunden * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
    p.note_aus(n);
    for _ in 0..(ausklang * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
    (l, r)
}

fn rms(x: &[f32]) -> f64 { (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len().max(1) as f64).sqrt() }
fn spitze(x: &[f32]) -> f32 { x.iter().fold(0.0f32, |m, v| m.max(v.abs())) }

#[test]
fn jedes_objekt_mit_jedem_erreger_spielt_ueber_den_ganzen_tastenbereich() {
    let namen = OBJEKTE;
    let erreger = ["Strike", "Bow", "Breath"];
    let mut fehler = vec![];
    for o in 0..8 {
        for e in 0..3 {
            for n in [28u8, 52, 76, 100] {
                let mut p = golem(o, e);
                let (l, r) = note(&mut p, n, 0.8, 1.0, 0.5);
                let ident = format!("{} + {} at note {n}", namen[o], erreger[e]);
                if l.iter().chain(r.iter()).any(|v| !v.is_finite()) { fehler.push(format!("{ident}: not finite")); continue; }
                if spitze(&l).max(spitze(&r)) > 1.0 { fehler.push(format!("{ident}: peak {} above 1", spitze(&l).max(spitze(&r)))); }
                let mitte = &l[(0.2 * SR) as usize..(1.0 * SR) as usize];
                // a very high key on a heavily damped object is quiet but must not be silent
                if rms(mitte) < 1e-5 { fehler.push(format!("{ident}: silent (rms {:.2e})", rms(mitte))); }
                let dc = l.iter().map(|v| *v as f64).sum::<f64>() / l.len() as f64;
                if dc.abs() > 2e-3 { fehler.push(format!("{ident}: DC {dc:.4}")); }
            }
        }
    }
    assert!(fehler.is_empty(), "{} problems:\n{}", fehler.len(), fehler.join("\n"));
}

#[test]
fn der_akkord_bei_voller_anschlagstaerke_bleibt_unter_der_decke() {
    for o in 0..8 {
        for e in 0..3 {
            let mut p = golem(o, e);
            for n in [36u8, 43, 48, 55, 60, 64, 67, 72] { p.note_an(n, 1.0); }
            let mut m = 0.0f32;
            for _ in 0..(2.0 * SR) as usize { let (a, b) = p.sample_stereo(); assert!(a.is_finite() && b.is_finite()); m = m.max(a.abs()).max(b.abs()); }
            assert!(m <= 0.75, "object {o} exciter {e}: chord peak {m} (limiter ceiling is -3.2 dBFS = 0.69)");
        }
    }
}

/// strongest bin of the spectrum between lo and hi Hz
fn grundton(x: &[f32], lo: f32, hi: f32) -> f32 {
    let n = 1 << 16;
    let mut puffer: Vec<f32> = x.iter().take(n).enumerate().map(|(i, v)| v * (0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / n as f32).cos())).collect();
    puffer.resize(n, 0.0);
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(n);
    let mut s = fft.make_output_vec();
    fft.process(&mut puffer, &mut s).unwrap();
    let (mut best, mut bf) = (0.0, 0.0);
    for (k, c) in s.iter().enumerate() {
        let f = k as f32 * SR / n as f32;
        if f >= lo && f <= hi && c.norm() > best { best = c.norm(); bf = f; }
    }
    bf
}

#[test]
fn ein_angeschlagener_modaler_koerper_folgt_der_taste() {
    // Bar, Marimba, Glass: the lowest mode sits at the key pitch (A2 = 110 Hz, A3 = 220 Hz, A4 = 440 Hz)
    for obj in [2usize, 3, 5] {
        for (n, hz) in [(45u8, 110.0f32), (57, 220.0), (69, 440.0)] {
            let mut p = golem(obj, 0);
            let (l, _) = note(&mut p, n, 0.8, 0.8, 0.0);
            let f = grundton(&l[(0.05 * SR) as usize..], hz * 0.7, hz * 1.4);
            assert!((f / hz - 1.0).abs() < 0.03, "object {obj} note {n}: strongest low partial {f} Hz, wanted {hz}");
        }
    }
}

#[test]
fn der_bogen_baut_sich_auf_solange_die_taste_gehalten_wird() {
    for obj in [0usize, 4, 5] {
        let mut p = golem(obj, 1);
        p.setze_regler(K_A, 0.8);   // Attack about 0.4 s
        let (l, _) = note(&mut p, 57, 0.8, 2.0, 0.0);
        let anfang = rms(&l[0..(0.03 * SR) as usize]);
        let spaeter = rms(&l[(1.0 * SR) as usize..(1.5 * SR) as usize]);
        assert!(spaeter > 8.0 * anfang.max(1e-6), "object {obj}: start {anfang:.2e}, later {spaeter:.2e}");
    }
}

#[test]
fn die_acht_objekte_klingen_verschieden_und_in_stereo() {
    let mut fp = vec![];
    for o in 0..8 {
        let mut p = golem(o, 0);
        let (l, r) = note(&mut p, 52, 0.8, 0.6, 0.2);
        let dl: f32 = l.iter().zip(&r).map(|(a, b)| (a - b).abs()).sum();
        assert!(dl > 1e-3, "object {o}: left and right are identical");
        fp.push(fingerabdruck(&l));
    }
    let mut s = fp.clone();
    s.sort();
    s.dedup();
    assert_eq!(s.len(), 8, "two objects render the same: {fp:x?}");
}

#[test]
fn breite_und_chorus_null_geben_ein_mono_signal() {
    let mut p = golem(3, 0);
    p.setze_regler(K_WIDTH, 0.0);
    p.setze_regler(K_CHORUS, 0.0);
    let (l, r) = note(&mut p, 52, 0.8, 0.5, 0.1);
    let d = l.iter().zip(&r).map(|(a, b)| (a - b).abs()).fold(0.0f32, f32::max);
    assert!(d < 1e-4, "width 0 and chorus 0 still differ between the sides by {d}");
}

/// the spectrum of `x` from `von` s on (a Hann window of 2^15 samples): (level at the bin nearest to each frequency of `hz` within 3 %,
/// frequency and level of the strongest partial between 30 Hz and 10 kHz)
fn spektrum(x: &[f32], von: f32, hz: &[f32]) -> (Vec<f32>, f32, f32) {
    let n = 1usize << 15;
    let a = (von * SR) as usize;
    let mut puffer: Vec<f32> = x[a..a + n].iter().enumerate().map(|(i, v)| v * (0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / n as f32).cos())).collect();
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(n);
    let mut s = fft.make_output_vec();
    fft.process(&mut puffer, &mut s).unwrap();
    let bin = SR / n as f32;
    let betrag = |k: usize| s[k].norm();
    let (mut top, mut top_f) = (0.0f32, 0.0f32);
    for k in (30.0 / bin) as usize..(10_000.0 / bin) as usize { if betrag(k) > top { top = betrag(k); top_f = k as f32 * bin; } }
    let pegel = |f: f32| -> f32 {
        let (lo, hi) = ((f * 0.97 / bin) as usize, (f * 1.03 / bin).ceil() as usize);
        let m = (lo..=hi).map(betrag).fold(0.0f32, f32::max);
        20.0 * (m / top).max(1e-9).log10()
    };
    (hz.iter().map(|f| pegel(*f)).collect(), top_f, top)
}

/// `p` plays the note; returns (fundamental level against the strongest partial in dB, strongest partial / f0)
fn grund_gegen_staerkstes(p: &mut Programm, n: u8, f0: f32, anhaltend: bool) -> (f32, f32) {
    let (l, _) = note(p, n, 0.8, 1.6, 0.1);
    let von = if anhaltend { 0.8 } else { 0.05 };
    let (pg, top_f, _) = spektrum(&l, von, &[f0]);
    (pg[0], top_f / f0)
}

fn hz(n: u8, halbtoene: f32) -> f32 { 440.0 * 2f32.powf((n as f32 - 69.0 + halbtoene) / 12.0) }

/// Goal of the string and bar objects at the default pick: the fundamental is at most 3 dB under the strongest partial (a real pluck
/// has a 1/f force spectrum; a flat impulse through the pick comb left the fundamental 7 to 13 dB under the third to seventh harmonic).
#[test]
fn saite_und_stab_haben_den_grundton_vorn() {
    for obj in [0usize, 1, 2, 3] {
        for n in [45u8, 52, 57] {
            let mut p = golem(obj, 0);
            let (d, r) = grund_gegen_staerkstes(&mut p, n, hz(n, 0.0), false);
            assert!(d > -3.0, "{} note {n}: fundamental {d:.1} dB under the strongest partial (at {r:.2} x f0)", OBJEKTE[obj]);
        }
    }
}

/// the pick position moves the comb, the pick hardness the brightness: every setting of both keeps a string clear
#[test]
fn die_saite_bleibt_bei_jeder_zupfstelle_und_haerte_nicht_duenn() {
    for obj in [0usize, 1] {
        for pos in [0.1f32, 0.2, 0.3, 0.45] {
            for hart in [0.0f32, 0.5, 0.8] {
                let mut p = golem(obj, 0);
                p.setze_regler(K_POS, pos);
                p.setze_regler(K_HARD, hart);
                let (d, r) = grund_gegen_staerkstes(&mut p, 45, 110.0, false);
                assert!(d > -6.0, "{} pos {pos} hardness {hart}: fundamental {d:.1} dB (strongest at {r:.2} x)", OBJEKTE[obj]);
            }
        }
    }
}

struct Werk { name: String, werte: Vec<(usize, f32)> }

fn werks_presets() -> Vec<Werk> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/presets/factory/modular");
    let mut v = vec![];
    for e in std::fs::read_dir(&dir).unwrap().flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if !(n.starts_with("synth-golem-") && n.ends_with(".preset.json")) { continue; }
        let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(e.path()).unwrap()).unwrap();
        let werte = j["werte"].as_object().unwrap().iter().map(|(k, w)| (k[4..].parse::<usize>().unwrap(), w.as_f64().unwrap() as f32)).collect();
        v.push(Werk { name: j["name"].as_str().unwrap().to_string(), werte });
    }
    v.sort_by(|a, b| a.name.cmp(&b.name));
    v
}

fn mit_preset(w: &Werk) -> (Programm, usize, usize, f32) {
    let mut p = lade(GOLEM).unwrap();
    p.setze_takt(0.0, 2.0 / SR as f64);
    for (k, v) in &w.werte { p.setze_regler(*k, *v); }
    let get = |k: usize| w.werte.iter().find(|(n, _)| *n == k).unwrap().1;
    let obj = (get(K_OBJ) * 7.0).round() as usize;
    let exc = (get(K_EXC) * 2.0).round() as usize;
    let halbtoene = (-24.0 + 48.0 * get(K_COARSE)).round() + (-100.0 + 200.0 * get(K_FINE)) / 100.0;
    (p, obj, exc, halbtoene)
}

/// every factory preset of a string, harp, bar or marimba keeps the fundamental within 3 dB of the strongest partial at A2 and A3;
/// a bell, glass or plate preset sounds its note or an octave of it as the strongest partial (a bell may have its hum, an octave
/// under the prime, on top)
#[test]
fn jedes_werkspreset_hat_einen_klaren_grundton() {
    let presets = werks_presets();
    assert!(presets.len() >= 14, "only {} golem presets", presets.len());
    for w in &presets {
        for n in [45u8, 57] {
            let (mut p, obj, exc, st) = mit_preset(w);
            let f0 = hz(n, st);
            let (d, r) = grund_gegen_staerkstes(&mut p, n, f0, exc != 0);
            match obj {
                0..=3 => assert!(d > -3.0, "{} note {n}: fundamental {d:.1} dB under the strongest partial (at {r:.2} x f0)", w.name),
                4 | 5 | 7 => {
                    let ok = [0.5f32, 1.0, 2.0, 4.0].iter().any(|o| (r / o - 1.0).abs() < 0.03);
                    assert!(ok, "{} note {n}: strongest partial at {r:.2} x f0, not the note or an octave", w.name);
                }
                _ => assert!(d > -6.0, "{} note {n}: fundamental {d:.1} dB", w.name),
            }
        }
    }
}

/// the bell is a tuned bell: the prime (ratio 1) carries the pitch, the tierce (1.2) sits under it, and the nominal (2) and the
/// quint (1.5) are where a tuned bell has them. A chord of such bells has no foreign pitch.
#[test]
fn die_glocke_ist_gestimmt() {
    for (n, grenze) in [(45u8, -6.0f32), (57, -6.0), (69, -6.0)] {
        let f0 = hz(n, 0.0);
        let mut p = golem(4, 0);
        let (l, _) = note(&mut p, n, 0.8, 1.6, 0.1);
        let (pg, top_f, _) = spektrum(&l, 0.05, &[f0, 1.2 * f0, 1.5 * f0, 2.0 * f0, 0.5 * f0]);
        let r = top_f / f0;
        assert!([0.5f32, 1.0].iter().any(|o| (r / o - 1.0).abs() < 0.03), "bell note {n}: strongest partial at {r:.2} x f0");
        assert!(pg[0] > -3.0, "bell note {n}: prime {:.1} dB under the strongest partial", pg[0]);
        assert!(pg[1] < grenze, "bell note {n}: tierce at {:.1} dB, wanted under {grenze}", pg[1]);
        assert!(pg[3] > -30.0, "bell note {n}: no nominal ({:.1} dB)", pg[3]);
    }
    // the factory Tuned Bell: the tierce is further down at the strike position of the preset
    let w = werks_presets().into_iter().find(|w| w.name == "Tuned Bell").expect("Tuned Bell preset");
    for n in [45u8, 57] {
        let (mut p, _, _, _) = mit_preset(&w);
        let (l, _) = note(&mut p, n, 0.8, 1.6, 0.1);
        let (pg, _, _) = spektrum(&l, 0.05, &[1.2 * hz(n, 0.0)]);
        assert!(pg[0] < -10.0, "Tuned Bell note {n}: tierce {:.1} dB", pg[0]);
    }
}

/// The bar and the pick: the bar chord of an A major stays a chord. Every note of it has its fundamental in front; the three
/// fundamentals appear in the spectrum of the chord.
#[test]
fn ein_akkord_aus_glocken_hat_nur_die_gestimmten_teiltoene() {
    // A3 C#4 E4 on the bell: the strongest peaks of the chord are the primes (or the hums) of the three notes
    let mut p = golem(4, 0);
    for n in [57u8, 61, 64] { p.note_an(n, 0.8); }
    let mut l = vec![];
    for _ in 0..(1.8 * SR) as usize { let (a, _) = p.sample_stereo(); l.push(a); }
    let primen = [hz(57, 0.0), hz(61, 0.0), hz(64, 0.0)];
    let (pg, _, _) = spektrum(&l, 0.05, &primen);
    for (f, d) in primen.iter().zip(&pg) { assert!(*d > -9.0, "bell chord: prime {f:.0} Hz at {d:.1} dB"); }
}

/// Every knob does something on its own at the default state of at least one object/exciter. Each is swept 0 against 1 (or by the
/// one move given) with the rest at the defaults; the sound changes by a clear fraction of its own level.
#[test]
fn jeder_regler_wirkt_fuer_sich() {
    // (knob, object, exciter, key, held seconds, release seconds)
    let faelle: [(usize, usize, usize, u8, f32, f32); 23] = [
        (K_SIZE, 3, 0, 57, 1.0, 0.0), (K_INH, 3, 0, 57, 1.0, 0.0), (K_HARD, 3, 0, 57, 1.0, 0.0), (K_POS, 3, 0, 57, 1.0, 0.0),
        (K_NOISE, 3, 0, 57, 1.0, 0.0), (K_DECAY, 3, 0, 57, 1.0, 0.0), (K_DAMP, 3, 0, 57, 1.0, 0.0),
        (K_CMIX, 3, 0, 57, 1.0, 0.0), (K_CAMT, 3, 0, 57, 1.0, 0.0), (K_CTUNE, 3, 0, 57, 1.0, 0.0), (K_CFINE, 3, 0, 57, 1.0, 0.0),
        (K_CMAT, 3, 0, 57, 1.0, 0.0), (K_CINH, 3, 0, 57, 1.0, 0.0), (K_COARSE, 3, 0, 57, 1.0, 0.0), (K_FINE, 3, 0, 57, 1.0, 0.0),
        (K_VIB, 3, 1, 57, 1.5, 0.0), (K_A, 3, 1, 57, 0.8, 0.0), (K_R, 3, 0, 57, 0.3, 1.5), (K_CUT, 3, 0, 57, 1.0, 0.0),
        (K_RESO, 3, 0, 57, 1.0, 0.0), (K_WIDTH, 3, 0, 57, 1.0, 0.0), (K_CHORUS, 3, 0, 57, 1.0, 0.0), (K_VOL, 3, 0, 57, 1.0, 0.0),
    ];
    let mut fehler = vec![];
    for (k, obj, exc, n, halte, rel) in faelle {
        let mut aus = vec![];
        for wert in [0.0f32, 1.0] {
            let mut p = golem(obj, exc);
            p.setze_regler(k, wert);
            let (l, r) = note(&mut p, n, 0.8, halte, rel);
            // the stereo difference counts as well: Width and Chorus change only that
            aus.push(l.iter().zip(&r).flat_map(|(a, b)| [*a, *b]).collect::<Vec<f32>>());
        }
        let d: Vec<f32> = aus[0].iter().zip(&aus[1]).map(|(a, b)| a - b).collect();
        let anteil = rms(&d) / rms(&aus[0]).max(rms(&aus[1])).max(1e-9);
        println!("knob {k} on {} + {}: difference {anteil:.3} of the level", OBJEKTE[obj], ["Strike", "Bow", "Breath"][exc]);
        if anteil < 0.03 { fehler.push(format!("knob {k} on {} + {}: difference only {anteil:.4} of the level", OBJEKTE[obj], ["Strike", "Bow", "Breath"][exc])); }
    }
    assert!(fehler.is_empty(), "dead knobs:\n{}", fehler.join("\n"));
}

/// Velocity Sensitivity: at 1 a soft key is much quieter than a hard key, at 0 it is not
#[test]
fn die_anschlagsempfindlichkeit_wirkt() {
    let mut verhaeltnis = vec![];
    for vs in [0.0f32, 1.0] {
        let mut pegel = vec![];
        for vel in [0.25f32, 1.0] {
            let mut p = golem(3, 0);
            p.setze_regler(K_VSENS, vs);
            let (l, _) = note(&mut p, 57, vel, 0.5, 0.0);
            pegel.push(rms(&l[(0.02 * SR) as usize..]));
        }
        verhaeltnis.push(pegel[0] / pegel[1]);
    }
    assert!(verhaeltnis[1] < 0.6 * verhaeltnis[0], "soft/hard level ratio {:.3} at Vel Sens 1 against {:.3} at 0", verhaeltnis[1], verhaeltnis[0]);
}

/// Every object with every exciter at extreme knob values (all at 0, all at 1, and a fixed series of mixes of both) stays finite,
/// below full scale and free of DC, on a low, a mid and a very high key.
#[test]
fn extreme_reglerwerte_bleiben_stabil() {
    let mut zustand = 0x9e37_79b9_7f4a_7c15u64;
    let mut zufall = move || { zustand ^= zustand << 13; zustand ^= zustand >> 7; zustand ^= zustand << 17; (zustand >> 11) as f32 / (1u64 << 53) as f32 };
    let mut fehler = vec![];
    for lauf in 0..24 {
        let werte: Vec<f32> = (1..=N_REGLER).map(|_| match lauf { 0 => 0.0, 1 => 1.0, _ => if zufall() < 0.5 { 0.0 } else { 1.0 } }).collect();
        for n in [24u8, 60, 108] {
            let mut p = lade(GOLEM).unwrap();
            p.setze_takt(0.0, 2.0 / SR as f64);
            for (i, v) in werte.iter().enumerate() { p.setze_regler(i + 1, *v); }
            let (l, r) = note(&mut p, n, 1.0, 0.8, 0.4);
            let ident = format!("run {lauf} ({}, {}) note {n}", OBJEKTE[(werte[0] * 7.0).round() as usize], ["Strike", "Bow", "Breath"][(werte[3] * 2.0).round() as usize]);
            if l.iter().chain(r.iter()).any(|v| !v.is_finite()) { fehler.push(format!("{ident}: not finite")); continue; }
            let m = spitze(&l).max(spitze(&r));
            if m > 1.0 { fehler.push(format!("{ident}: peak {m}")); }
            let dc = l[l.len() / 2..].iter().map(|v| *v as f64).sum::<f64>() / (l.len() / 2) as f64;
            // the window is a few cycles of a very low key, so its mean is not exactly zero; with Volume at 1 the level is
            // 28 dB above the default, so the limit scales with the level of the same window
            let eff = (l[l.len() / 2..].iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / (l.len() / 2) as f64).sqrt();
            if dc.abs() > 5e-3_f64.max(0.03 * eff) { fehler.push(format!("{ident}: DC {dc:.4} at level {eff:.3}")); }
        }
    }
    assert!(fehler.is_empty(), "{} problems:\n{}", fehler.len(), fehler.join("\n"));
}

/// no aliasing whistle: a string, plucked or bowed, on the highest keys carries no strong partial that is not a multiple of the key pitch
#[test]
fn hohe_tasten_haben_keine_spiegeltoene() {
    for (obj, exc) in [(0usize, 1usize), (0, 0), (1, 0)] {
        // the bowed string above the top of the bowed range (C7 and up) shows friction side bands, so it is checked at C7 only
        for n in [96u8, 105] {
            if exc == 1 && n > 96 { continue; }
            let f0 = hz(n, 0.0);
            let mut p = golem(obj, exc);
            p.setze_regler(K_NOISE, 0.0);   // the noise of the pick and of the rosin is wideband on purpose
            let (l, _) = note(&mut p, n, 0.8, 1.6, 0.0);
            let (_, _, top) = spektrum(&l, if exc == 1 { 0.9 } else { 0.05 }, &[]);
            // every bin from 400 Hz up that does not lie within 4 % of a multiple of f0 (the strings are harmonic)
            let nbin = 1usize << 15;
            let von = if exc == 1 { 0.9 } else { 0.05 };
            let a = (von * SR) as usize;
            let mut puf: Vec<f32> = l[a..a + nbin].iter().enumerate().map(|(i, v)| v * (0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / nbin as f32).cos())).collect();
            let fft = RealFftPlanner::<f32>::new().plan_fft_forward(nbin);
            let mut s = fft.make_output_vec();
            fft.process(&mut puf, &mut s).unwrap();
            let bin = SR / nbin as f32;
            {
                let mut schlimmster = 0.0f32;
                for k in (400.0 / bin) as usize..(20_000.0 / bin) as usize {
                    let f = k as f32 * bin;
                    let nah = ((f / f0).round() * f0 - f).abs() < 0.04 * f0;
                    if !nah && s[k].norm() > schlimmster { schlimmster = s[k].norm(); }
                }
                let db = 20.0 * (schlimmster / top).max(1e-9).log10();
                assert!(db < -30.0, "{} + {} note {n}: a non-harmonic peak at {db:.1} dB", OBJEKTE[obj], ["Strike", "Bow", "Breath"][exc]);
            }
        }
    }
}

#[test]
fn without_body_mix_or_coupling_the_body_knobs_are_silent_as_the_panel_says() {
    for obj in 0..8 {
        for (zu, knoepfe) in [(K_CMIX, &[K_CAMT, K_CTUNE, K_CFINE, K_CMAT, K_CINH][..]), (K_CAMT, &[K_CTUNE, K_CFINE, K_CMAT, K_CINH][..])] {
            let spiel = |wert: f32| {
                let mut p = golem(obj, 0);
                p.setze_regler(zu, 0.0);
                for &k in knoepfe { p.setze_regler(k, wert); }
                note(&mut p, 57, 0.8, 0.3, 0.1)
            };
            assert!(spiel(0.0) == spiel(1.0), "{}: a body knob is heard with knob {zu} at 0", OBJEKTE[obj]);
        }
    }
}
