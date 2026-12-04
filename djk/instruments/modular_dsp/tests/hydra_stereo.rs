//! synth-hydra round 2: the stereo stage (Width, Chorus; bass below the split stays mono) and the graph-level modulation slots
//! (velocity, mod envelope, drift, LFO to index and feedback). Everything runs on the shipped graph `demos/synth-hydra.json` and
//! the shipped factory presets; knob numbers are the ones of `build_hydra.py` (checked against `regler_namen` below).
use baukasten_dsp::{uebersetze, Programm};
use realfft::RealFftPlanner;

const SR: f32 = 48_000.0;
const HYDRA: &str = include_str!("../demos/synth-hydra.json");
const K_VEL_SENS: usize = 5;
const K_ENV_IDX: usize = 43;
const K_DRIFT: usize = 48;
const K_WIDTH: usize = 49;
const K_CHORUS: usize = 51;

macro_rules! preset { ($n:literal) => { include_str!(concat!("../../../ui/presets/factory/modular/synth-hydra-", $n, ".preset.json")) } }

fn mit_preset(preset: &str, aender: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(HYDRA, SR).unwrap_or_else(|e| panic!("{e}"));
    let v: serde_json::Value = serde_json::from_str(preset).unwrap();
    for (k, w) in v["werte"].as_object().unwrap() {
        p.setze_regler(k.trim_start_matches("knob").parse().unwrap(), w.as_f64().unwrap() as f32);
    }
    for (n, w) in aender { p.setze_regler(*n, *w); }
    p
}

fn lauf(p: &mut Programm, s: f32) -> (Vec<f32>, Vec<f32>) {
    let (mut l, mut r) = (vec![], vec![]);
    for _ in 0..(s * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
    (l, r)
}

fn korr(a: &[f32], b: &[f32]) -> f64 {
    let (mut ab, mut aa, mut bb) = (0f64, 0f64, 0f64);
    for (x, y) in a.iter().zip(b) { ab += *x as f64 * *y as f64; aa += (*x as f64).powi(2); bb += (*y as f64).powi(2); }
    ab / (aa * bb).sqrt().max(1e-12)
}

/// Energy of `x` in the bins below `hz`, from a Hann-windowed FFT of the whole slice.
fn energie_unter(x: &[f32], hz: f64) -> f64 {
    let n = x.len();
    let mut v: Vec<f64> = x.iter().enumerate().map(|(i, s)| *s as f64 * (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos())).collect();
    let r2c = RealFftPlanner::<f64>::new().plan_fft_forward(n);
    let mut s = r2c.make_output_vec();
    r2c.process(&mut v, &mut s).unwrap();
    let grenze = (hz * n as f64 / SR as f64) as usize;
    s.iter().take(grenze).map(|c| c.norm_sqr()).sum()
}

/// Spectral centroid in Hz of a slice (Hann window, FFT).
fn schwerpunkt(x: &[f32]) -> f64 {
    let n = x.len();
    let mut v: Vec<f64> = x.iter().enumerate().map(|(i, s)| *s as f64 * (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos())).collect();
    let r2c = RealFftPlanner::<f64>::new().plan_fft_forward(n);
    let mut s = r2c.make_output_vec();
    r2c.process(&mut v, &mut s).unwrap();
    let (mut zaehler, mut nenner) = (0.0, 0.0);
    for (b, c) in s.iter().enumerate().skip(1) {
        let a = c.norm_sqr().sqrt();
        zaehler += a * b as f64 * SR as f64 / n as f64;
        nenner += a;
    }
    zaehler / nenner.max(1e-12)
}

fn akkord(p: &mut Programm) -> (Vec<f32>, Vec<f32>) {
    for n in [48u8, 52, 55, 60] { p.note_an(n, 0.8); }
    let (l, r) = lauf(p, 1.5);
    let s = (0.3 * SR) as usize;
    (l[s..].to_vec(), r[s..].to_vec())
}

#[test]
fn die_knopfnummern_stimmen_mit_dem_graphen() {
    let j: serde_json::Value = serde_json::from_str(HYDRA).unwrap();
    assert_eq!(j["format"], "baukasten/3");
    let n = |nr: usize| j["regler_namen"][nr.to_string()].as_str().unwrap().to_string();
    assert_eq!([n(K_VEL_SENS), n(K_ENV_IDX), n(K_DRIFT), n(K_WIDTH), n(K_CHORUS)], ["Vel Sens", "Env > Index", "Drift", "Width", "Chorus"]);
    assert_eq!(j["regler_namen"].as_object().unwrap().len(), 64);
    assert!(j["modulation"].as_array().unwrap().len() >= 5, "the graph carries its modulation slots");
}

#[test]
fn width_macht_den_pad_breit() {
    // the same pad, the same chord: Width 0 is mono, the preset value is wide
    let aus = |w: f32| { let mut p = mit_preset(preset!("glass-pad"), &[(K_WIDTH, w)]); let (l, r) = akkord(&mut p); korr(&l, &r) };
    let (mono, breit, preset) = (aus(0.0), aus(0.8), { let mut p = mit_preset(preset!("glass-pad"), &[]); let (l, r) = akkord(&mut p); korr(&l, &r) });
    println!("MESS hydra_stereo glass pad corr: width 0 {mono:.3}, width 0.8 {breit:.3}, preset {preset:.3}");
    assert!(mono > 0.999, "Width 0 must be mono, corr {mono}");
    assert!(breit < 0.6, "Width 0.8 must widen the pad, corr {breit}");
    assert!((0.3..0.8).contains(&preset), "the pad preset sits at corr 0.3..0.8, got {preset}");
}

#[test]
fn chorus_null_laesst_die_breite_ins_leere_laufen() {
    // without the ensemble there is no side signal: Width alone does not make a mono voice wide
    let mut p = mit_preset(preset!("glass-pad"), &[(K_CHORUS, 0.0), (K_WIDTH, 1.0)]);
    let (l, r) = akkord(&mut p);
    assert!(korr(&l, &r) > 0.999);
}

#[test]
fn bass_bleibt_unter_dem_teiler_mono_auch_bei_voller_breite() {
    for (name, preset) in [("fm-bass-round", preset!("fm-bass-round")), ("sub-fm-techno", preset!("sub-fm-techno")), ("fm-bass-growl", preset!("fm-bass-growl"))] {
        // worst case: ensemble and width wide open
        let mut p = mit_preset(preset, &[(K_CHORUS, 1.0), (K_WIDTH, 1.0)]);
        p.note_an(36, 0.8);
        let (l, r) = lauf(&mut p, 1.2);
        let s = (0.2 * SR) as usize;
        let (l, r) = (&l[s..], &r[s..]);
        let mitte: Vec<f32> = l.iter().zip(r).map(|(a, b)| a + b).collect();
        let seite: Vec<f32> = l.iter().zip(r).map(|(a, b)| a - b).collect();
        let d = 10.0 * (energie_unter(&seite, 100.0) / energie_unter(&mitte, 100.0)).max(1e-30).log10();
        println!("MESS hydra_stereo {name}: side/mid below 100 Hz {d:.1} dB at Chorus 1, Width 1.25");
        assert!(d < -20.0, "{name}: bass side signal below 100 Hz only {d:.1} dB under the mid");
    }
}

#[test]
fn bass_presets_haben_unter_150_hz_korrelation_ueber_0_95() {
    // a 4th order low-pass at 150 Hz (two biquads) on both sides of a held C2
    fn tp(x: &[f32]) -> Vec<f32> {
        let mut y: Vec<f64> = x.iter().map(|v| *v as f64).collect();
        for q in [0.5412, 1.3066] {
            let w = 2.0 * std::f64::consts::PI * 150.0 / SR as f64;
            let (c, a) = (w.cos(), w.sin() / (2.0 * q));
            let (b0, b1, a0, a1, a2) = ((1.0 - c) / 2.0, 1.0 - c, 1.0 + a, -2.0 * c, 1.0 - a);
            let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
            for v in y.iter_mut() { let o = (b0 * *v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = *v; y2 = y1; y1 = o; *v = o; }
        }
        y.into_iter().map(|v| v as f32).collect()
    }
    for (name, preset) in [("fm-bass-round", preset!("fm-bass-round")), ("sub-fm-techno", preset!("sub-fm-techno")), ("fm-bass-growl", preset!("fm-bass-growl"))] {
        let mut p = mit_preset(preset, &[]);
        p.note_an(36, 0.8);
        let (l, r) = lauf(&mut p, 1.0);
        let c = korr(&tp(&l)[2400..], &tp(&r)[2400..]);
        println!("MESS hydra_stereo {name}: corr below 150 Hz {c:.3}");
        assert!(c > 0.95, "{name}: corr {c}");
    }
}

#[test]
fn die_modulation_bewegt_das_spektrum_einer_gehaltenen_note() {
    // Env > Index (mod envelope to index and feedback) on the stab: the first 170 ms are brighter than the note at 0.9 s, and much more so
    // with the knob open than with it at 0.
    let verlauf = |env: f32| {
        let mut p = mit_preset(preset!("index-stab"), &[(K_ENV_IDX, env), (K_CHORUS, 0.0)]);
        p.note_an(48, 0.8);
        let (l, _) = lauf(&mut p, 1.2);
        let (a, b) = ((0.005 * SR) as usize, (0.9 * SR) as usize);
        (schwerpunkt(&l[a..a + 8192]), schwerpunkt(&l[b..b + 8192]))
    };
    let (fruh1, spaet1) = verlauf(1.0);
    let (fruh0, spaet0) = verlauf(0.0);
    println!("MESS hydra_stereo centroid early/late: Env > Index 1: {fruh1:.0}/{spaet1:.0} Hz, 0: {fruh0:.0}/{spaet0:.0} Hz");
    assert!(fruh1 - spaet1 > 1.3 * (fruh0 - spaet0), "the envelope must open the tone on the key: {fruh1} {spaet1} vs {fruh0} {spaet0}");
    assert!(fruh1 > 1.15 * fruh0, "{fruh1} vs {fruh0}");
}

#[test]
fn drift_laesst_die_traeger_gegeneinander_wandern() {
    // one carrier left (op 3, no modulation, no chorus, no vibrato), C5 held: Drift 1 swings its pitch with the slow LFO (+-40 cent at depth 1),
    // Drift 0 holds it. Pitch by zero crossings over 0.25 s windows.
    let stumm: Vec<(usize, f32)> = [10usize, 18, 34, 42, 50].iter().map(|n| (*n, 0.0)).collect();
    let spanne = |d: f32| {
        let mut w = stumm.clone();
        w.extend([(26, 0.6), (K_DRIFT, d), (K_CHORUS, 0.0), (62, 0.0), (63, 0.0)]);
        let mut p = mit_preset(preset!("glass-pad"), &w);
        p.note_an(72, 0.8);
        let (l, _) = lauf(&mut p, 7.0);
        let f: Vec<f64> = (1..28).map(|i| {
            let x = &l[i * 12_000..(i + 1) * 12_000];
            let kreuz = x.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count();
            kreuz as f64 / 0.25
        }).collect();
        f.iter().cloned().fold(f64::MIN, f64::max) - f.iter().cloned().fold(f64::MAX, f64::min)
    };
    let (mit, ohne) = (spanne(1.0), spanne(0.0));
    println!("MESS hydra_stereo pitch span of op 3 over 7 s: Drift 1 {mit:.1} Hz, Drift 0 {ohne:.1} Hz");
    assert!(mit > 6.0 && mit > 3.0 * ohne.max(1.0), "Drift must swing the carrier: {mit} vs {ohne}");
}

#[test]
fn anschlagstaerke_macht_den_ton_heller_wenn_vel_sens_offen_ist() {
    let hell = |vel: f32, vs: f32| {
        let mut p = mit_preset(preset!("glass-pluck"), &[(K_VEL_SENS, vs)]);
        p.note_an(60, vel);
        let (l, _) = lauf(&mut p, 0.3);
        schwerpunkt(&l[(0.01 * SR) as usize..(0.01 * SR) as usize + 8192])
    };
    let (laut, leise, laut0, leise0) = (hell(1.0, 1.0), hell(0.2, 1.0), hell(1.0, 0.0), hell(0.2, 0.0));
    println!("MESS hydra_stereo centroid hard/soft: Vel Sens 1: {laut:.0}/{leise:.0} Hz, 0: {laut0:.0}/{leise0:.0} Hz");
    assert!(laut > leise * 1.1, "{laut} vs {leise}");
    assert!((laut0 - leise0).abs() < 0.02 * laut0, "Vel Sens 0: velocity must not change the tone");
}
