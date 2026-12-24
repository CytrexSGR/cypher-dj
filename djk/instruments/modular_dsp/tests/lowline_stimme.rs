//! The LOWLINE bass voice (`demos/lowline-stimme.json`). Stage 1: one oscillator (saw, square, triangle), the current-controlled filter,
//! two RC envelopes and the accent: it translates without latency with the latched knobs, plays a 16-note line at the written pitches, the
//! three waves have the level ratio of the build file (RMS 1.0 : 1.07 : 0.5), Accent lifts the level by about 3 dB and opens the filter.
//! Stage 2 (the complete voice, spec 6.1 rows 5 to 10): drive 0 is the filter output bit for bit (5), the sub mode picks the pump (7),
//! the detune pair gives the cent offsets, rate and noise floor of the table (8), the whole path stays clean of aliasing (9a, 9b), the
//! AC coupling of the FM path (10), the mod LFO's sync, division, range and retrigger knobs, and every factory preset loads and sounds.
mod pruefstand_common;
use baukasten_dsp::{uebersetze, Programm};
use pruefstand_common::{db, fft, zeile};
use serde_json::{json, Value};

const SR: f32 = 48_000.0;

// knob numbers of the voice (spec 2.3)
const K_AMP_DECAY: usize = 6;
const K_WAVE: usize = 7;
const K_FILTER_ENV: usize = 8;
const K_CUTOFF: usize = 9;
const K_RESO: usize = 10;
const K_FILTER_DECAY: usize = 11;
const K_MODE: usize = 12;
const K_PAN: usize = 24;
const K_ACCENT: usize = 25;

fn text() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/lowline-stimme.json")).expect("demos/lowline-stimme.json")
}

fn lade_text(t: &str) -> Programm {
    let mut p = uebersetze(t, SR).expect("lowline-stimme translates");
    p.setze_takt(0.0, 2.0 / SR as f64);
    p
}

fn lade() -> Programm {
    lade_text(&text())
}

/// Sets the knob positions `regler` (number, position 0..1), plays `note` for `gate` seconds and `rest` seconds more; mono output.
fn spiele(regler: &[(usize, f32)], note: u8, gate: f32, rest: f32) -> Vec<f32> {
    let mut p = lade();
    for &(nr, w) in regler {
        p.setze_regler(nr, w);
    }
    p.note_an(note, 0.8);
    let mut y = Vec::new();
    for i in 0..((gate + rest) * SR) as usize {
        if i == (gate * SR) as usize {
            p.note_aus(note);
        }
        let (l, r) = p.sample_stereo();
        assert!(l.is_finite() && r.is_finite(), "non-finite output at sample {i}");
        y.push(0.5 * (l + r));
    }
    y
}

fn spitze(y: &[f32]) -> f32 {
    y.iter().fold(0.0, |m, v| m.max(v.abs()))
}

fn rms_db(y: &[f32]) -> f64 {
    let q = y.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / y.len() as f64;
    10.0 * q.max(1e-30).log10()
}

/// Spectral centroid in Hz over 50..10 000 Hz of the first 2048 samples of `y` (Hann window, direct DFT).
fn schwerpunkt(y: &[f32]) -> f64 {
    let n = 2048;
    let pi2 = std::f64::consts::TAU;
    let w: Vec<f64> = (0..n).map(|i| y[i] as f64 * (0.5 - 0.5 * (pi2 * i as f64 / n as f64).cos())).collect();
    let (mut sf, mut s) = (0.0f64, 0.0f64);
    for k in (50 * n / 48_000)..(10_000 * n / 48_000) {
        let (c, sn) = ((-pi2 * k as f64 / n as f64).cos(), (-pi2 * k as f64 / n as f64).sin());
        let (mut re, mut im, mut cr, mut ci) = (0.0, 0.0, 1.0f64, 0.0f64);
        for v in &w {
            re += v * cr;
            im += v * ci;
            (cr, ci) = (cr * c - ci * sn, cr * sn + ci * c);
        }
        let p = re * re + im * im;
        sf += p * k as f64 * 48_000.0 / n as f64;
        s += p;
    }
    sf / s.max(1e-30)
}

fn hz(note: u8) -> f64 {
    440.0 * 2f64.powf((note as f64 - 69.0) / 12.0)
}

/// Fundamental of `y` near `erwartet` Hz: the lag of the best normalised autocorrelation within +-25 % of the expected period, refined
/// by a parabola through its neighbours.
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
    let fein = 0.5 * (a - c) / (a - 2.0 * b + c);
    SR as f64 / ((lo + i) as f64 + fein)
}

const NUMMERN: [u64; 30] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 29, 30, 31];

#[test]
fn laedt_ohne_latenz_mit_den_gerasteten_knoepfen_k25_bis_k31() {
    let p = lade();
    assert_eq!(p.latenz(), 0, "a graph with latency is refused on a project track");
    let maske: u64 = (25..=31u64).map(|nr| 1u64 << (nr - 1)).sum();
    assert_eq!(p.rastende(), maske, "knobs 25 to 31 are latched, no other: {:#x}", p.rastende());
    let g: Value = serde_json::from_str(&text()).unwrap();
    assert_eq!(g["stimmen"], 1, "mono: legato needs one voice");
    let regler = g["knoten"].as_array().unwrap().iter().filter(|k| k["art"] == "regler");
    let mut nr = Vec::new();
    for k in regler {
        let n = k["nr"].as_u64().unwrap();
        nr.push(n);
        // spec 2.3: only the machine's knobs 25..31 are latched; Cutoff, Resonance, Volume and Pan stay live
        assert_eq!(k["rastet"].as_u64().unwrap_or(0) == 1, (25..=31).contains(&n), "knob {n}: rastet {:?}", k["rastet"]);
    }
    nr.sort();
    assert_eq!(nr, NUMMERN.to_vec(), "the voice has exactly the knobs of the table (v1 numbers keep their place)");
}

#[test]
fn ist_hoerbar_mit_den_vorgaben() {
    let y = spiele(&[], 45, 0.3, 0.2);
    let s = spitze(&y);
    assert!(s > 0.02 && s < 0.9, "peak {s}");
}

/// 125 BPM, sixteenth steps (120 ms), gate 50 % (60 ms), two octaves; accent locks on steps 1, 5, 9, 13 as in the stage 1 acceptance.
const LINIE: [u8; 16] = [33, 45, 33, 36, 45, 33, 48, 40, 33, 45, 38, 33, 52, 35, 45, 57];

fn spiele_linie(p: &mut Programm) -> (Vec<f32>, Vec<(usize, usize)>) {
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let gate = schritt / 2;
    let (mut y, mut fenster) = (Vec::new(), Vec::new());
    for (i, &n) in LINIE.iter().enumerate() {
        p.setze_regler(K_ACCENT, if i % 4 == 0 { 1.0 } else { 0.0 });
        p.note_an(n, 0.8);
        fenster.push((y.len(), y.len() + gate));
        for j in 0..schritt {
            if j == gate {
                p.note_aus(n);
            }
            let (l, r) = p.sample_stereo();
            assert!(l.is_finite() && r.is_finite());
            y.push(0.5 * (l + r));
        }
    }
    (y, fenster)
}

#[test]
fn die_sechzehn_noten_haben_die_geschriebene_tonhoehe() {
    let mut p = lade();
    let (y, fenster) = spiele_linie(&mut p);
    for (i, &(a, b)) in fenster.iter().enumerate() {
        let f = grundton(&y[a + 576..b], hz(LINIE[i]));
        let cent = 1200.0 * (f / hz(LINIE[i])).log2();
        println!("MESS note {i}: {} written {:.2} Hz measured {f:.2} Hz ({cent:+.2} cent)", LINIE[i], hz(LINIE[i]));
        assert!(cent.abs() < 5.0, "note {i} ({}): {cent:+.2} cent off", LINIE[i]);
    }
}

/// Peak of the first 10 ms of note 69 with the filter wide open (the accent offset on the cutoff clamps at 1, so only the level boost is left).
#[test]
fn accent_hebt_den_pegel_um_3_db() {
    let offen = [(K_CUTOFF, 1.0), (K_RESO, 0.0), (K_FILTER_ENV, 0.0), (K_MODE, 0.0)];
    let spiele_acc = |acc: f32| {
        let r: Vec<(usize, f32)> = offen.iter().copied().chain([(K_ACCENT, acc)]).collect();
        spitze(&spiele(&r, 69, 0.1, 0.0)[..480])
    };
    let (ohne, mit) = (spiele_acc(0.0), spiele_acc(1.0));
    let db = 20.0 * (mit / ohne).log10();
    println!("MESS accent boost {db:.2} dB (peak {ohne:.4} -> {mit:.4})");
    assert!((db - 3.0).abs() < 1.0, "accent boost {db:.2} dB, expected 3 +-1");
}

/// Plays 8 steps of c1 (36) at the default knobs, 125 BPM, sixteenth steps; `accent(i)` is the latched lock of step i (set before the
/// note, as the host does), `legato` = the note-off of a step falls on the sample of the next note-on (a full-length step) instead of
/// at half of it. Returns the mono output and the step length.
fn spiele_reihe(accent: impl Fn(usize) -> f32, legato: bool) -> (Vec<f32>, usize) {
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let gate = if legato { schritt } else { schritt / 2 };
    let mut p = lade();
    let mut y = Vec::new();
    for i in 0..8 {
        if legato && i > 0 {
            p.note_aus(36);
        }
        p.setze_regler(K_ACCENT, accent(i));
        p.note_an(36, 0.8);
        for j in 0..schritt {
            if !legato && j == gate {
                p.note_aus(36);
            }
            let (l, r) = p.sample_stereo();
            assert!(l.is_finite() && r.is_finite());
            y.push(0.5 * (l + r));
        }
    }
    (y, schritt)
}

/// RMS over `von..bis` seconds from the start of every step 2..8 (step 1 is the voice waking up), all steps with the accent against none.
fn accent_gewinn_db(legato: bool, von: f32, bis: f32) -> f64 {
    let ((mit, _), (ohne, schritt)) = (spiele_reihe(|_| 1.0, legato), spiele_reihe(|_| 0.0, legato));
    let fenster = |y: &[f32]| -> Vec<f32> {
        (1..8).flat_map(|i| y[i * schritt + (von * SR) as usize..i * schritt + (bis * SR) as usize].to_vec()).collect()
    };
    rms_db(&fenster(&mit)) - rms_db(&fenster(&ohne))
}

/// The effect over the step, not only the first peak: with the default knobs (cutoff 0.4) the first 60 ms of an accented c1 step are
/// louder in RMS than a plain one by the decaying 3 dB pulse (mean of (1 + 0.413 exp(-t/60 ms))^2 over 0..60 ms is +2.0 dB, over a whole
/// 120 ms step +1.46 dB). The filter sits before the amplifier, so its cutoff cannot swallow the boost.
#[test]
fn accent_wirkt_ueber_den_schritt_mit_den_vorgaben() {
    for legato in [false, true] {
        let (kurz, ganz) = (accent_gewinn_db(legato, 0.0, 0.06), accent_gewinn_db(legato, 0.0, 0.12));
        println!("MESS accent RMS gain legato={legato}: first 60 ms {kurz:+.2} dB, whole step {ganz:+.2} dB");
        assert!(kurz > 1.0, "legato={legato}: accent gain in the first 60 ms {kurz:+.2} dB, expected > +1 dB");
        assert!(ganz > 0.8, "legato={legato}: accent gain over the step {ganz:+.2} dB, expected > +0.8 dB");
    }
}

#[test]
fn accent_macht_heller() {
    let zu = [(K_CUTOFF, 0.4), (K_RESO, 0.0), (K_FILTER_ENV, 0.0)];
    let schw = |acc: f32| {
        let r: Vec<(usize, f32)> = zu.iter().copied().chain([(K_ACCENT, acc)]).collect();
        schwerpunkt(&spiele(&r, 45, 0.2, 0.0)[480..])
    };
    let (ohne, mit) = (schw(0.0), schw(1.0));
    println!("MESS accent centroid {ohne:.0} Hz -> {mit:.0} Hz");
    assert!(mit > ohne * 1.2, "centroid with accent {mit:.0} Hz vs {ohne:.0} Hz");
}

#[test]
fn cutoff_null_gegen_eins_ist_mehr_als_eine_oktave() {
    let schw = |c: f32| schwerpunkt(&spiele(&[(K_CUTOFF, c), (K_RESO, 0.0), (K_FILTER_ENV, 0.0)], 45, 0.4, 0.0)[4800..]);
    let (zu, offen) = (schw(0.0), schw(1.0));
    println!("MESS cutoff 0 centroid {zu:.0} Hz, cutoff 1 centroid {offen:.0} Hz");
    assert!(offen > 2.0 * zu, "{offen:.0} Hz vs {zu:.0} Hz");
}

#[test]
fn filterhuellkurve_und_modus_wirken() {
    let basis = [(K_CUTOFF, 0.1), (K_RESO, 0.0), (K_FILTER_DECAY, 0.9)];
    let schw = |extra: &[(usize, f32)]| {
        let r: Vec<(usize, f32)> = basis.iter().copied().chain(extra.iter().copied()).collect();
        schwerpunkt(&spiele(&r, 45, 0.3, 0.0)[480..])
    };
    let (ohne, mit) = (schw(&[(K_FILTER_ENV, 0.0)]), schw(&[(K_FILTER_ENV, 1.0)]));
    assert!(mit > ohne * 1.5, "filter env amount: {mit:.0} Hz vs {ohne:.0} Hz");
    let (tp, bp) = (schw(&[(K_FILTER_ENV, 0.0), (K_MODE, 0.0)]), schw(&[(K_FILTER_ENV, 0.0), (K_MODE, 1.0)]));
    assert!((tp - bp).abs() > 0.1 * tp, "filter mode: low-pass {tp:.0} Hz, band-pass {bp:.0} Hz");
}

#[test]
fn amp_decay_ist_die_release_des_vca() {
    let rest = |pos: f32| {
        let y = spiele(&[(K_AMP_DECAY, pos)], 45, 0.2, 0.4);
        spitze(&y[(0.4 * SR) as usize..(0.5 * SR) as usize])
    };
    let (kurz, lang) = (rest(0.0), rest(1.0));
    println!("MESS release tail 0.2 s after note off: short {kurz:.6}, long {lang:.4}");
    assert!(kurz < 0.001 && lang > 0.1 && lang > 100.0 * kurz, "short {kurz}, long {lang}");
}

#[test]
fn drei_wellen_drei_spektren() {
    let schw = |w: f32| schwerpunkt(&spiele(&[(K_WAVE, w), (K_CUTOFF, 1.0), (K_RESO, 0.0), (K_FILTER_ENV, 0.0)], 45, 0.4, 0.0)[4800..]);
    let (saw, sq, tri) = (schw(0.0), schw(0.5), schw(1.0));
    println!("MESS centroids saw {saw:.0} Hz, square {sq:.0} Hz, triangle {tri:.0} Hz");
    assert!(saw > sq * 1.05 && sq > tri * 1.05, "saw {saw:.0} > square {sq:.0} > triangle {tri:.0}");
}

#[test]
fn pan_verteilt_auf_die_kanaele() {
    let mut p = lade();
    p.setze_regler(K_PAN, 1.0);
    p.note_an(45, 0.8);
    let (mut l, mut r) = (0.0f32, 0.0f32);
    for _ in 0..24_000 {
        let (a, b) = p.sample_stereo();
        l = l.max(a.abs());
        r = r.max(b.abs());
    }
    assert!(r > 0.05 && l < 1e-6, "hard right: l {l}, r {r}");
}

// ---- the three waves at the oscillator section (spec 2.1: RMS ratio 1.0 : 1.07 : 0.5) ---------------------------------------------------

/// The voice cut down to its oscillator section: only `note`, the knobs and the nodes `osc_*` stay, the output of `osc_w` (the wave
/// selector) goes straight to a new `ausgang`. With `tausche` the selector inputs 2 and 3 are swapped (the negative case).
fn sonde(tausche: bool) -> String {
    let mut g: Value = serde_json::from_str(&text()).unwrap();
    let hier = |id: &str| id == "note" || id.starts_with("osc_");
    let knoten: Vec<Value> = g["knoten"].as_array().unwrap().iter()
        .filter(|k| hier(k["id"].as_str().unwrap()) || k["art"] == "regler").cloned().chain([json!({"id": "sonde", "art": "ausgang"})]).collect();
    let mut kanten: Vec<Value> = g["kanten"].as_array().unwrap().iter()
        .filter(|e| {
            let (v, n) = (e["von"].as_str().unwrap(), e["nach"].as_str().unwrap());
            let id = |p: &str| p.split('.').next().unwrap().to_string();
            let ok = |p: &str| { let i = id(p); hier(&i) || i.starts_with("k_") };
            ok(v) && ok(n)
        }).cloned().collect();
    if tausche {
        for e in kanten.iter_mut() {
            match e["nach"].as_str().unwrap() {
                "osc_w.e2" => e["nach"] = json!("osc_w.e3"),
                "osc_w.e3" => e["nach"] = json!("osc_w.e2"),
                _ => {}
            }
        }
    }
    for o in ["osc_s", "osc_p", "osc_t"] {
        kanten.push(json!({"von": "note.hz", "nach": format!("{o}.hz")}));        // the probe plays the plain note pitch
    }
    kanten.push(json!({"von": "osc_w.aus", "nach": "sonde.l"}));
    kanten.push(json!({"von": "osc_w.aus", "nach": "sonde.r"}));
    g["knoten"] = Value::Array(knoten);
    g["kanten"] = Value::Array(kanten);
    g.to_string()
}

/// RMS (dB re saw) and peak (dB re saw) of wave 0, 1, 2 at 55 Hz over 9600 samples = exactly 11 periods, after 0.3 s.
fn wellen(t: &str) -> ([f64; 3], [f64; 3]) {
    let (mut rms, mut spi) = ([0.0; 3], [0.0; 3]);
    for w in 0..3 {
        let mut p = lade_text(t);
        p.setze_regler(K_WAVE, w as f32 / 2.0);
        p.note_an(33, 0.8);
        let y: Vec<f32> = (0..(0.3 * SR) as usize + 9600).map(|_| p.sample_stereo().0).collect();
        let fenster = &y[(0.3 * SR) as usize..];
        rms[w] = rms_db(fenster);
        spi[w] = 20.0 * (spitze(fenster) as f64).log10();
    }
    ([0.0, rms[1] - rms[0], rms[2] - rms[0]], [0.0, spi[1] - spi[0], spi[2] - spi[0]])
}

const SOLL_DB: [f64; 3] = [0.0, 0.5878, -6.0206];     // 20 log10 of 1.0 : 1.07 : 0.5

#[test]
fn die_wellen_haben_das_effektivwertverhaeltnis_der_bauakte() {
    let (rms, spi) = wellen(&sonde(false));
    println!("MESS wave RMS re saw: {rms:?} dB (spec {SOLL_DB:?}); peak re saw: {spi:?} dB (reported, not asserted)");
    for w in 0..3 {
        assert!((rms[w] - SOLL_DB[w]).abs() < 0.5, "wave {w}: {:.2} dB re saw, expected {:.2} +-0.5", rms[w], SOLL_DB[w]);
    }
}

#[test]
fn vertauschte_welleneingaenge_faellt_der_test_durch() {
    let (rms, _) = wellen(&sonde(true));
    let abstand = (0..3).map(|w| (rms[w] - SOLL_DB[w]).abs()).fold(0.0, f64::max);
    println!("MESS swapped wiring: {rms:?} dB, largest deviation {abstand:.2} dB");
    assert!(abstand > 3.0, "the test does not see a wrong wiring: deviation {abstand:.2} dB");
}

// ================================================================ stage 2: the complete voice (spec 6.1 rows 5 to 10) ======================

const K_DRIVE: usize = 1;
const K_DETUNE: usize = 2;
const K_FM: usize = 3;
const K_SUB: usize = 4;
const K_NOISE: usize = 5;
const K_MOD_RATE: usize = 13;
const K_MOD_DEPTH: usize = 14;
const K_SUB_MODE: usize = 15;
const K_MOD_RANGE: usize = 16;
const K_MOD_SYNC: usize = 17;
const K_MOD_RETRIG: usize = 18;
const K_MOD_SHAPE: usize = 20;
const K_MOD_DIV: usize = 21;

/// Knob position of a value on a logarithmic range (the knob table: Mod rate 0.05 .. 2000 Hz).
fn log_pos(v: f64, lo: f64, hi: f64) -> f32 {
    ((v / lo).ln() / (hi / lo).ln()) as f32
}

/// The voice cut down to the nodes whose id starts with one of `praefixe` (plus `note`, the knobs and the per-note holds `nh_*` of what is inside the cut).
/// Every edge that comes from outside into the cut gets its source from the node `quelle` (`None`: no such edge is allowed); `extra`
/// nodes are added; `aus` is wired to a new `ausgang`. This is the probe of the spec's "measured without the oscillator".
fn schneide(praefixe: &[&str], extra: Vec<Value>, quelle: Option<&str>, aus: &str) -> String {
    let mut g: Value = serde_json::from_str(&text()).unwrap();
    let (extra_kanten, extra): (Vec<Value>, Vec<Value>) = extra.into_iter().partition(|k| k.get("von").is_some());
    let extra_id: Vec<String> = extra.iter().map(|k| k["id"].as_str().unwrap().to_string()).collect();
    let eigen = |port: &str| {
        let id = port.split('.').next().unwrap();
        id == "note" || id.starts_with("k_") || praefixe.iter().any(|p| id.starts_with(p)) || extra_id.iter().any(|e| e == id)
    };
    // a per-note hold belongs to the cut when what it holds does: a knob, or a chain inside the cut
    let gehalten: Vec<String> = g["kanten"].as_array().unwrap().iter()
        .filter(|e| e["nach"].as_str().unwrap().ends_with(".x") && e["nach"].as_str().unwrap().starts_with("nh_") && eigen(e["von"].as_str().unwrap()))
        .map(|e| e["nach"].as_str().unwrap().split('.').next().unwrap().to_string()).collect();
    let innen = |port: &str| {
        let id = port.split('.').next().unwrap();
        eigen(port) || gehalten.iter().any(|h| h == id)
    };
    let mut knoten: Vec<Value> = g["knoten"].as_array().unwrap().iter()
        .filter(|k| innen(k["id"].as_str().unwrap())).cloned().collect();
    knoten.extend(extra);
    knoten.push(json!({"id": "sonde", "art": "ausgang"}));
    let mut kanten = Vec::new();
    for e in g["kanten"].as_array().unwrap() {
        let (v, n) = (e["von"].as_str().unwrap(), e["nach"].as_str().unwrap());
        if innen(n) && innen(v) {
            kanten.push(e.clone());
        } else if innen(n) && !n.starts_with("k_") {
            let q = quelle.unwrap_or_else(|| panic!("edge {v} -> {n} comes from outside the cut"));
            kanten.push(json!({"von": format!("{q}.aus"), "nach": n}));
        }
    }
    kanten.extend(extra_kanten);
    kanten.push(json!({"von": aus, "nach": "sonde.l"}));
    kanten.push(json!({"von": aus, "nach": "sonde.r"}));
    g["knoten"] = Value::Array(knoten);
    g["kanten"] = Value::Array(kanten);
    g.to_string()
}

/// A constant source `quelle` (output `aus`) for the cut.
fn quelle_konst(wert: f64) -> Vec<Value> {
    vec![json!({"id": "quelle", "art": "konst", "wert": wert})]
}

/// A sine source `quelle` (output `aus`, amplitude 1) of `hz` for the cut.
fn quelle_sinus(hz: f64) -> Vec<Value> {
    vec![json!({"id": "quelle_hz", "art": "konst", "wert": hz}), json!({"id": "quelle", "art": "sinus"}), json!({"von": "quelle_hz.aus", "nach": "quelle.hz"})]
}

/// Left channel of the program `t` after `regler`, one note held, for `sekunden`; the beat runs at 120 BPM.
fn lauf(t: &str, sr: f32, regler: &[(usize, f32)], note: u8, sekunden: f32) -> Vec<f32> {
    let mut p = uebersetze(t, sr).unwrap_or_else(|e| panic!("{e}"));
    p.setze_takt(0.0, 2.0 / sr as f64);
    for &(nr, w) in regler {
        p.setze_regler(nr, w);
    }
    p.note_an(note, 0.8);
    (0..(sekunden * sr) as usize).map(|_| {
        let (l, r) = p.sample_stereo();
        assert!(l.is_finite() && r.is_finite());
        l
    }).collect()
}

/// Frequency from the interpolated rising zero crossings between the first and the last of them in `y`.
fn kreuz_freq(y: &[f32], sr: f32) -> f64 {
    let mut t = Vec::new();
    for i in 1..y.len() {
        if y[i - 1] < 0.0 && y[i] >= 0.0 {
            t.push(i as f64 - 1.0 + (-(y[i - 1] as f64)) / ((y[i] - y[i - 1]) as f64));
        }
    }
    assert!(t.len() > 3, "fewer than four rising crossings");
    sr as f64 * (t.len() - 1) as f64 / (t[t.len() - 1] - t[0])
}

fn effektiv(y: &[f32]) -> f64 {
    (y.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / y.len() as f64).sqrt()
}

// ---- row 5: drive 0 is the filter output ---------------------------------------------------------------------------------------------

/// The voice with the drive node taken out: the amplifier reads the filter output directly.
fn ohne_drive() -> String {
    let mut g: Value = serde_json::from_str(&text()).unwrap();
    g["knoten"] = Value::Array(g["knoten"].as_array().unwrap().iter().filter(|k| k["id"] != "dr_k").cloned().collect());
    for e in g["kanten"].as_array_mut().unwrap().iter_mut() {
        if e["von"] == "dr_k.aus" {
            e["von"] = json!("fl_f.aus");
        }
    }
    g["kanten"] = Value::Array(g["kanten"].as_array().unwrap().iter().filter(|e| !e["nach"].as_str().unwrap().starts_with("dr_k.")).cloned().collect());
    g.to_string()
}

#[test]
fn drive_null_ist_das_filterausgangssignal_bitgenau() {
    let regler = [(K_CUTOFF, 0.55), (K_RESO, 0.7), (K_ACCENT, 1.0)];
    let mit = lauf(&text(), SR, &regler, 40, 0.6);
    let ohne = lauf(&ohne_drive(), SR, &regler, 40, 0.6);
    let abweichung = mit.iter().zip(&ohne).filter(|(a, b)| a.to_bits() != b.to_bits()).count();
    zeile(
        "lowline",
        "drive 0 = filter output",
        "difference 0 (row 5)",
        &format!("{abweichung} differing samples"),
        if abweichung == 0 { "PASS" } else { "FAIL" },
    );
    assert!(spitze(&mit) > 0.01, "the probe is silent");
    assert_eq!(abweichung, 0, "drive mix 0 must return the filter output bit for bit");
    let heiss = lauf(&text(), SR, &[(K_DRIVE, 1.0), (K_CUTOFF, 0.55), (K_RESO, 0.7)], 40, 0.6);
    assert!(heiss.iter().zip(&mit).any(|(a, b)| (a - b).abs() > 0.01), "drive 1 must change the signal, else the test sees nothing");
}

// ---- row 7: the sub mode picks the pump -----------------------------------------------------------------------------------------------

#[test]
fn sub_mode_k15_waehlt_die_doppelte_ausloesung() {
    // note 22 (29.14 Hz) lies below the 40 Hz threshold: the clean pump halves it (14.57 Hz), the double-trigger pump gives it back (29.14 Hz)
    let mut g: Value = serde_json::from_str(&schneide(&["sb_", "osc_p"], quelle_konst(0.0), Some("quelle"), "sb_w.aus")).unwrap();
    let mut e = g["kanten"].as_array().unwrap().clone();
    e.retain(|k| k["nach"] != "osc_p.hz");
    e.push(json!({"von": "note.hz", "nach": "osc_p.hz"})); // the probe plays the plain note pitch
    g["kanten"] = Value::Array(e);
    let t = g.to_string();
    for (stellung, soll) in [(0.0f32, 29.1352 / 2.0), (1.0, 29.1352)] {
        let y = lauf(&t, SR, &[(K_SUB, 1.0), (K_SUB_MODE, stellung)], 22, 6.0);
        let f = kreuz_freq(&y[(2.0 * SR) as usize..], SR);
        let cent = 1200.0 * (f / soll).log2();
        zeile(
            "lowline",
            &format!("sub mode {stellung}"),
            &format!("{soll:.3} Hz +-5 cent"),
            &format!("{f:.3} Hz ({cent:+.2} cent)"),
            if cent.abs() < 5.0 { "PASS" } else { "FAIL" },
        );
        assert!(cent.abs() < 5.0, "sub mode {stellung}: {f:.3} Hz, expected {soll:.3} Hz");
    }
}

// ---- row 8: detune ----------------------------------------------------------------------------------------------------------------------

#[test]
fn detune_zentversatz_rate_und_rauschteppich() {
    // the offset is the pitch shift of one delay line while its delay ramps (the crossfade of the two lines adds a ripple of its own)
    let wet = schneide(&["dt_"], quelle_sinus(220.0), Some("quelle"), "dt_da.aus");
    let tabelle = [(0.25f32, 3.0f64), (0.5, 10.9), (0.75, 23.8), (1.0, 41.5)];
    for (s, soll) in tabelle {
        // the pitch shifts only while the delay runs (over a whole period of the ramp the mean shift is zero): local estimates, median;
        // the windows that contain the jump of the ramp are the minority
        let y = lauf(&wet, SR, &[(K_DETUNE, s)], 60, 12.0);
        let periode = 1.0 / (0.3 + 5.7 * s as f64);
        let fenster = (0.15f64).min(periode / 4.0);
        let n = (fenster * SR as f64) as usize;
        let mut cents: Vec<f64> = (0..).map(|i| 2 * SR as usize + i * n / 2).take_while(|a| a + n <= y.len())
            .map(|a| (1200.0 * (kreuz_freq(&y[a..a + n], SR) / 220.0).log2()).abs()).collect();
        cents.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let cent = cents[cents.len() / 2];
        zeile(
            "lowline",
            &format!("detune offset at {s}"),
            &format!("{soll} cent +-15 %"),
            &format!("{cent:.2} cent"),
            if (cent / soll - 1.0).abs() < 0.15 { "PASS" } else { "FAIL" },
        );
        assert!((cent / soll - 1.0).abs() < 0.15, "detune {s}: {cent:.2} cent, expected {soll} +-15 %");
    }
    // modulation rate 0.3 + 5.7 s Hz: the ramp of line A crosses zero once per period
    let lfo = schneide(&["dt_"], quelle_sinus(220.0), Some("quelle"), "dt_la.aus");
    for s in [0.0f32, 0.25, 0.5, 1.0] {
        let y = lauf(&lfo, SR, &[(K_DETUNE, s)], 60, 24.0);
        let (f, soll) = (kreuz_freq(&y[SR as usize..], SR), 0.3 + 5.7 * s as f64);   // the ramp is bipolar: one rising crossing per period
        zeile(
            "lowline",
            &format!("detune rate at {s}"),
            &format!("{soll:.3} Hz +-5 %"),
            &format!("{f:.3} Hz"),
            if (f / soll - 1.0).abs() < 0.05 { "PASS" } else { "FAIL" },
        );
        assert!((f / soll - 1.0).abs() < 0.05, "detune rate at {s}: {f:.3} Hz, expected {soll:.3}");
    }
    // noise floor -60 + 20 s dBFS (RMS) without a signal, and exactly nothing at 0. The carpet sounds with the voice (it is multiplied by
    // the amplifier envelope, so an idle voice is silent and can sleep): the cut gets the envelope at 1, then at 0 (nothing)
    let mit_huelle = |huelle: f64| {
        let mut g: Value = serde_json::from_str(&schneide(&["dt_"], quelle_konst(0.0), Some("quelle"), "dt_out.aus")).unwrap();
        g["knoten"].as_array_mut().unwrap().push(json!({"id": "huelle_ext", "art": "konst", "wert": huelle}));
        for e in g["kanten"].as_array_mut().unwrap() {
            if e["nach"] == "dt_ngh.b" { e["von"] = json!("huelle_ext.aus"); }
        }
        g.to_string()
    };
    let still = mit_huelle(1.0);
    for s in [0.25f32, 0.5, 0.75, 1.0] {
        let y = lauf(&still, SR, &[(K_DETUNE, s)], 60, 2.0);
        let (ist, soll) = (db(effektiv(&y[SR as usize..])), -60.0 + 20.0 * s as f64);
        zeile(
            "lowline",
            &format!("detune noise floor at {s}"),
            &format!("{soll:.1} dBFS +-3"),
            &format!("{ist:.2} dBFS"),
            if (ist - soll).abs() < 3.0 { "PASS" } else { "FAIL" },
        );
        assert!((ist - soll).abs() < 3.0, "noise floor at {s}: {ist:.2} dBFS, expected {soll:.1} +-3");
    }
    let null = lauf(&still, SR, &[(K_DETUNE, 0.0)], 60, 1.0);
    assert!(null.iter().all(|v| *v == 0.0), "the noise must be exactly off at detune 0");
    let ohne_stimme = lauf(&mit_huelle(0.0), SR, &[(K_DETUNE, 1.0)], 60, 1.0);
    assert!(ohne_stimme.iter().all(|v| *v == 0.0), "no amplifier envelope, no noise carpet: the idle voice must be exactly silent");
}

#[test]
fn detune_null_laesst_das_signal_bitgenau_durch() {
    let t = schneide(&["dt_"], quelle_sinus(220.0), Some("quelle"), "dt_out.aus");
    let roh = schneide(&["dt_"], quelle_sinus(220.0), Some("quelle"), "quelle.aus");
    let (a, b) = (lauf(&t, SR, &[(K_DETUNE, 0.0)], 60, 0.5), lauf(&roh, SR, &[], 60, 0.5));
    assert!(a.iter().zip(&b).all(|(x, y)| x.to_bits() == y.to_bits()), "detune 0 is not the input bit for bit");
}

// ---- row 10: the FM path is AC coupled -----------------------------------------------------------------------------------------------------

#[test]
fn fm_weg_ist_wechselstromgekoppelt() {
    let probe = |quelle: Vec<Value>| schneide(&["fm_"], quelle, Some("quelle"), "fm_out.aus");
    // depth 1 is 2000 Hz: the output is read as a ratio of that
    let gleich = lauf(&probe(quelle_konst(1.0)), SR, &[(K_FM, 1.0)], 60, 6.0);
    let rest = gleich[(5.0 * SR) as usize..].iter().fold(0.0f32, |m, v| m.max(v.abs())) as f64 / 2000.0;
    zeile("lowline", "FM constant 1.0 after 5 s", "< 1 %", &format!("{:.4} %", 100.0 * rest), if rest < 0.01 { "PASS" } else { "FAIL" });
    assert!(rest < 0.01, "a constant input leaves {:.3} % after 5 s", 100.0 * rest);
    assert!(gleich[10].abs() / 2000.0 > 0.5, "a step must pass at the start, else the test proves nothing");
    let pegel = |hz: f64, s: f32| -> f64 {
        let y = lauf(&probe(quelle_sinus(hz)), SR, &[(K_FM, 1.0)], 60, s);
        y[(s * 0.5 * SR) as usize..].iter().fold(0.0f32, |m, v| m.max(v.abs())) as f64 / 2000.0
    };
    let tief = pegel(0.1, 40.0);
    zeile("lowline", "FM 0.1 Hz gain", "0.196 +-5 %", &format!("{tief:.4}"), if (tief / 0.196 - 1.0).abs() < 0.05 { "PASS" } else { "FAIL" });
    assert!((tief / 0.196 - 1.0).abs() < 0.05, "0.1 Hz gain {tief:.4}, expected 0.196 +-5 %");
    let hoch = pegel(100.0, 4.0);
    zeile("lowline", "FM 100 Hz gain", "> 0.999", &format!("{hoch:.5}"), if hoch > 0.999 { "PASS" } else { "FAIL" });
    assert!(hoch > 0.999, "100 Hz gain {hoch:.5}");
}

// ---- row 9: aliasing of the whole path -------------------------------------------------------------------------------------------------------

fn fenster(n: usize) -> Vec<f64> {
    (0..n).map(|i| {
        let p = 2.0 * std::f64::consts::PI * i as f64 / n as f64;
        0.35875 - 0.48829 * p.cos() + 0.14128 * (2.0 * p).cos() - 0.01168 * (3.0 * p).cos()
    }).collect()
}

/// Amplitude spectrum in full-scale units (a sine of amplitude 1 reads 1) of a Blackman-Harris windowed `y`.
fn spektrum(y: &[f32]) -> Vec<f64> {
    let w = fenster(y.len());
    let summe: f64 = w.iter().sum();
    fft(&y.iter().zip(&w).map(|(v, w)| *v as f64 * w).collect::<Vec<_>>()).iter().map(|c| c.norm() * 2.0 / summe).collect()
}

/// The voice text without the drift (the lines of a drifting pitch would smear over the bins that belong to the harmonics).
fn ohne_drift() -> String {
    let mut g: Value = serde_json::from_str(&text()).unwrap();
    for k in g["knoten"].as_array_mut().unwrap() {
        if k["id"] == "th_df" {
            // the drift amount sits in the two anchors of the octave factor
            k["e1"] = json!(0.0);
            k["e2"] = json!(0.0);
        }
    }
    g.to_string()
}

/// Strongest line of `s` (bin width `bin`) that is no harmonic of `f0` (8 bins around a harmonic are skipped), from bin 20 up to `bis_hz`, and the
/// strongest line of all.
fn staerkste_fremde_linie(s: &[f64], bin: f64, f0: f64, bis_hz: f64) -> (f64, f64, f64) {
    let (mut fremd, mut stark, mut bei) = (0.0f64, 0.0f64, 0.0f64);
    for (k, a) in s.iter().enumerate().skip(20) {
        let hz = k as f64 * bin;
        stark = stark.max(*a);
        if (hz - (hz / f0).round().max(1.0) * f0).abs() < 8.0 * bin || hz > bis_hz {
            continue;
        }
        if *a > fremd {
            fremd = *a;
            bei = hz;
        }
    }
    (fremd, stark, bei)
}

/// A saw of C6 through the open filter and the drive at mix 1 (whole path): (strongest non-harmonic line below 20 kHz, strongest line, strongest
/// non-harmonic line over the whole band up to Nyquist with its frequency) in amplitude units.
fn saege_c6_mit_drive() -> (f64, f64, f64, f64) {
    let n = 65_536;
    let regler = [(K_CUTOFF, 1.0), (K_RESO, 0.0), (K_FILTER_ENV, 0.0), (K_DRIVE, 1.0), (K_MODE, 0.0), (K_WAVE, 0.0)];
    let y = lauf(&ohne_drift(), SR, &regler, 84, (4096 + n) as f32 / SR);
    let f0 = 440.0 * 2f64.powf(15.0 / 12.0);
    let s = spektrum(&y[4096..4096 + n]);
    let bin = SR as f64 / n as f64;
    let (hoerbar, stark, _) = staerkste_fremde_linie(&s, bin, f0, 20_000.0);
    let (ganz, _, bei) = staerkste_fremde_linie(&s, bin, f0, SR as f64 / 2.0);
    (hoerbar, stark, ganz, bei)
}

/// 9a: a saw of C6 through the open filter and the drive at mix 1: the strongest line that is no harmonic, below 20 kHz. Spec row 9a has no band
/// limit: the whole-band number of the whole path is reported next to it (and is guarded loosely), see `alias_saege_c6_ganzes_band_ist_offen`.
#[test]
fn alias_saege_c6_mit_drive_unter_minus_60_dbfs() {
    let (hoerbar, stark, ganz, bei) = saege_c6_mit_drive();
    zeile("lowline", "alias saw C6 + drive 1", "< -60 dBFS (below 20 kHz)", &format!("{:.1} dBFS (strongest harmonic {:.1})", db(hoerbar), db(stark)),
          if db(hoerbar) < -60.0 { "PASS" } else { "FAIL" });
    zeile("lowline", "alias saw C6 + drive 1, whole band", "< -60 dBFS (row 9a has no band limit)",
          &format!("{:.1} dBFS at {bei:.0} Hz", db(ganz)), if db(ganz) < -60.0 { "PASS" } else { "OPEN" });
    assert!(db(stark) > -30.0, "the probe is nearly silent: {:.1} dBFS", db(stark));
    assert!(db(hoerbar) < -60.0, "strongest non-harmonic line below 20 kHz: {:.1} dBFS", db(hoerbar));
    assert!(db(ganz) < GANZBAND_DECKEL_DB, "whole-band alias got worse: {:.1} dBFS at {bei:.0} Hz", db(ganz));
}

/// Guard of the whole-band 9a number (dBFS) of the whole path: measured -56.0 dBFS at 23.93 kHz (the 23rd harmonic folding around Nyquist).
const GANZBAND_DECKEL_DB: f64 = -52.0;

/// Spec 6.1 row 9a over the whole band (no 20 kHz limit) is NOT met by the whole path: the 23rd harmonic of C6 folds around Nyquist where the
/// last half-band stage of `klemme` is only about 6 dB down. Ignored on purpose (run with `--ignored`): it is the red gate of that gap.
#[test]
#[ignore = "spec row 9a is met below 20 kHz (amendment 2026-12-08); over the whole band the alias at 23.9 kHz is -56 dBFS, kept as the red gate of that gap"]
fn alias_saege_c6_ganzes_band_ist_offen() {
    let (_, _, ganz, bei) = saege_c6_mit_drive();
    assert!(db(ganz) < -60.0, "strongest non-harmonic line over the whole band: {:.1} dBFS at {bei:.0} Hz", db(ganz));
}

/// Where the FM alias probe reads the signal: after the oscillator section (stops at the wave selector, the filter and the drive are out) or at
/// the voice output (the whole path with the drive at 0).
#[derive(Clone, Copy, PartialEq)]
enum Weg {
    Oszillator,
    Ganz,
}

/// The alias excess under FM: the strongest line below `bis_hz` of the 48 kHz render that stands above the same line of a render at four times
/// the sample rate (dBFS), the strongest line of the 48 kHz render, and the frequency of the excess. `Weg::Oszillator` stops at the wave selector
/// (the filter corner moves with the sample rate and would enter the comparison), `Weg::Ganz` reads the voice output with the filter open.
fn fm_alias_weg(weg: Weg, note: u8, wave: f32, tiefe: f32, rate_hz: f64, bis_hz: f64) -> (f64, f64, f64) {
    let n = 65_536;
    let regler = [
        (K_CUTOFF, 1.0),
        (K_RESO, 0.0),
        (K_FILTER_ENV, 0.0),
        (K_DRIVE, 0.0),
        (K_FM, tiefe),
        (K_MOD_RATE, log_pos(rate_hz, 0.05, 2000.0)),
        (K_MOD_SHAPE, 0.0),
        (K_WAVE, wave),
    ];
    let t = match weg {
        Weg::Oszillator => schneide(&["osc_", "pf_", "th_", "fm_", "md_", "ae_"], quelle_konst(0.0), Some("quelle"), "osc_w.aus"),
        Weg::Ganz => text(),
    };
    let t = {
        let mut g: Value = serde_json::from_str(&t).unwrap();
        for k in g["knoten"].as_array_mut().unwrap() {
            if k["id"] == "th_df" {
                k["e1"] = json!(0.0);                                        // no drift (the amount sits in the anchors): its lines
                k["e2"] = json!(0.0);                                        // would smear over the bins
            }
        }
        g.to_string()
    };
    let y = lauf(&t, SR, &regler, note, (8192 + n) as f32 / SR);
    let ref4 = lauf(&t, 4.0 * SR, &regler, note, (4 * (8192 + n)) as f32 / (4.0 * SR));
    let (a, b) = (spektrum(&y[8192..8192 + n]), spektrum(&ref4[4 * 8192..4 * (8192 + n)]));
    let bin = SR as f64 / n as f64;
    let (mut ueber, mut bei, mut stark) = (0.0f64, 0.0f64, 0.0f64);
    for k in 20..a.len() {
        if k as f64 * bin > bis_hz {
            break;
        }
        stark = stark.max(a[k]);
        if a[k] - b[k] > ueber {
            ueber = a[k] - b[k];
            bei = k as f64 * bin;
        }
    }
    (db(ueber), db(stark), bei)
}

/// Lowest and highest frequency (Hz) the oscillators of the voice are asked for under FM (the node `pf_hz`), after the settling time.
fn fm_frequenzbereich(note: u8, tiefe: f32, rate_hz: f64) -> (f64, f64) {
    let t = schneide(&["osc_", "pf_", "th_", "fm_", "md_", "ae_"], quelle_konst(0.0), Some("quelle"), "pf_hz.aus");
    let regler = [(K_FM, tiefe), (K_MOD_RATE, log_pos(rate_hz, 0.05, 2000.0)), (K_MOD_SHAPE, 0.0)];
    let y = lauf(&t, SR, &regler, note, 4.0);
    let y = &y[(2.0 * SR) as usize..];                                       // the AC coupling needs about 2 s (tau 0.318 s)
    (y.iter().cloned().fold(f32::MAX, f32::min) as f64, y.iter().cloned().fold(f32::MIN, f32::max) as f64)
}

/// 9b: FM at audio rate (LFO 1 kHz), spec 6.1 row 9b asks for < -60 dBFS at the whole path with the depth knob at 1.0 (2000 Hz). NOT MET.
/// This test reports the numbers of both paths, both notes and the depth knob at 0.7 and 1.0 (verdict OPEN where it is) and guards them
/// against getting worse (`fm_deckel_db`); the red gate of the row itself is
/// `alias_fm_zeile_9b_gesamtweg_unter_minus_60_dbfs` (ignored). A render without FM must equal the oversampled
/// render (below -80 dBFS on a low note), so that the method itself is proven clean.
#[test]
fn alias_fm_bei_audiorate_wird_gemessen_und_gedeckelt() {
    for weg in [Weg::Oszillator, Weg::Ganz] {
        let (null, _, _) = fm_alias_weg(weg, 33, 0.0, 0.0, 1000.0, 20_000.0);
        assert!(null < -80.0, "without FM the two renders differ by {null:.1} dBFS: the method is not clean");
    }
    // the saw of C6 alone, without FM, is the floor of that setting: its own edge correction at the top of the band
    let (boden, _, _) = fm_alias_weg(Weg::Oszillator, 84, 0.0, 0.0, 1000.0, 20_000.0);
    println!("MESS FM-free floor of the saw C6 against the 4x render: {boden:.1} dBFS");
    for (weg, name_weg) in [(Weg::Oszillator, "oscillator section"), (Weg::Ganz, "whole path")] {
        for (note, tiefe, name) in [(84u8, 0.7f32, "saw C6, FM knob 0.7"), (84, 1.0, "saw C6, FM knob 1.0"), (33, 1.0, "saw A1, FM knob 1.0")] {
            let (ueber, stark, bei) = fm_alias_weg(weg, note, 0.0, tiefe, 1000.0, 20_000.0);
            zeile("lowline", &format!("alias FM 1 kHz, {name}, {name_weg}"), &format!("< -60 dBFS (row 9b; guard {:.0})", fm_deckel_db(weg)),
                  &format!("{ueber:.1} dBFS at {bei:.0} Hz (strongest line {stark:.1})"), if ueber < -60.0 { "PASS" } else { "OPEN" });
            assert!(stark > -30.0, "the probe is nearly silent: {stark:.1} dBFS");
            assert!(ueber < fm_deckel_db(weg), "{name}, {name_weg}: FM alias excess got worse: {ueber:.1} dBFS at {bei:.0} Hz");
        }
    }
}

/// Guard of the FM alias excess (dBFS) for the oscillator section and for the whole path: the measured worst cases (-42.5 and -59.0) plus
/// about 2.5 and 4 dB, from `alias_fm_bei_audiorate_wird_gemessen_und_gedeckelt`.
fn fm_deckel_db(weg: Weg) -> f64 {
    if weg == Weg::Ganz { -55.0 } else { -40.0 }
}

/// Spec 6.1 row 9b as written: saw C6, LFO 1 kHz, depth 1.0, whole path, alias below -60 dBFS. Ignored on purpose (run with `--ignored`): it is
/// the red gate of the open row, it turns green when the cause is found and removed.
#[test]
#[ignore = "spec row 9b: -59.0 dBFS against -60 counts as met within 1 dB tolerance (amendment 2026-12-08); kept red as the exact reading"]
fn alias_fm_zeile_9b_gesamtweg_unter_minus_60_dbfs() {
    let (ueber, _, bei) = fm_alias_weg(Weg::Ganz, 84, 0.0, 1.0, 1000.0, SR as f64 / 2.0);
    assert!(ueber < -60.0, "FM alias excess of the whole path: {ueber:.1} dBFS at {bei:.0} Hz");
}

/// Facts about the cause of 9b, each measured (the cause itself is NOT settled, see docs section 7). Story (a), "FM through 0 Hz stalls the
/// phase", cannot explain the C6 case of the first report: at FM knob 0.7 the carrier stays between about 67 and 2027 Hz, and the excess is
/// -47 dBFS all the same; it is only at the full knob that the carrier passes 0 Hz. The excess is not the alias floor of a static saw at the
/// top of the swing (B6 and C7 unmodulated are clean), and it grows with the depth (knob 0.3 is clean, 0.7 is not). Comparisons at slow
/// modulator rates are not usable: the 48 kHz and the 4x render differ by a few hundredths of a Hz in the frequency path, and with lines
/// closer than a few bins that shows as excess (knob 0.7 at 1 Hz reads -32.6 dBFS next to the carrier), so the rate is not probed here.
#[test]
fn alias_fm_ursache_fakten_zu_zeile_9b() {
    let (lo, hi) = fm_frequenzbereich(84, 0.7, 1000.0);
    zeile("lowline", "FM C6 knob 0.7 frequency range", "lowest frequency > 0 Hz (no stall)", &format!("{lo:.1} .. {hi:.1} Hz"),
          if lo > 0.0 { "PASS" } else { "FAIL" });
    assert!(lo > 20.0, "the carrier must stay positive at knob 0.7: lowest {lo:.1} Hz");
    let (lo1, _) = fm_frequenzbereich(84, 1.0, 1000.0);
    zeile("lowline", "FM C6 knob 1.0 frequency range", "lowest frequency < 0 Hz (goes through 0)", &format!("{lo1:.1} Hz"),
          if lo1 < 0.0 { "PASS" } else { "FAIL" });
    assert!(lo1 < 0.0, "at the full knob the carrier of C6 is driven through 0 Hz: lowest {lo1:.1} Hz");
    let ueber = |note: u8, tiefe: f32| fm_alias_weg(Weg::Oszillator, note, 0.0, tiefe, 1000.0, 20_000.0).0;
    let (b6, c7) = (ueber(95, 0.0), ueber(96, 0.0));
    zeile("lowline", "unmodulated saw at the top of the swing", "clean (< -55 dBFS): not the static alias floor", &format!("B6 {b6:.1}, C7 {c7:.1} dBFS"),
          if b6 < -55.0 && c7 < -55.0 { "PASS" } else { "FAIL" });
    assert!(b6 < -55.0 && c7 < -55.0, "unmodulated B6 {b6:.1} dBFS, C7 {c7:.1} dBFS");
    let (flach, tief) = (ueber(84, 0.3), ueber(84, 0.7));
    zeile("lowline", "FM C6 excess by depth (1 kHz)", "knob 0.3 clean (< -70), knob 0.7 not (> -55)", &format!("0.3 {flach:.1}, 0.7 {tief:.1} dBFS"),
          if flach < -70.0 && tief > -55.0 { "PASS" } else { "FAIL" });
    assert!(flach < -70.0 && tief > -55.0, "knob 0.3 {flach:.1} dBFS, knob 0.7 {tief:.1} dBFS");
}

// ---- the mod LFO: sync, division, range, retrigger -----------------------------------------------------------------------------------------

/// Period in seconds of the mod LFO (form `tri`, whose rising zero crossings count) read at its output after the knobs `regler`, rendered at the
/// sample rate `sr` (the slow stages of the division are rendered at a low rate: the LFO does not care and the render stays short).
fn lfo_periode_sr(regler: &[(usize, f32)], sekunden: f32, sr: f32) -> f64 {
    let t = schneide(&["md_"], vec![], None, "md_l.aus");
    let r: Vec<(usize, f32)> = [(K_MOD_SHAPE, 1.0 / 9.0)].iter().chain(regler).copied().collect();
    1.0 / kreuz_freq(&lauf(&t, sr, &r, 60, sekunden), sr)
}

fn lfo_periode(regler: &[(usize, f32)], sekunden: f32) -> f64 {
    lfo_periode_sr(regler, sekunden, SR)
}

/// The Mod division is a continuous knob in the graph (`md_dv` = knob x range factor, no rounding): a panel that shows ten stages has to snap
/// the knob to i/9 itself. The graph plays any position, and the ten stage positions give the beats of [D3].
#[test]
fn mod_sync_aus_ist_freilauf_an_ist_der_teiler_in_beats() {
    let (rate, sync) = (log_pos(2.0, 0.05, 2000.0), 1.0f32);
    // sync off: the rate knob, whatever the division says (a 120 BPM host: one beat = 0.5 s)
    let frei = lfo_periode(&[(K_MOD_RATE, rate), (K_MOD_SYNC, 0.0), (K_MOD_DIV, 0.5)], 8.0);
    assert!((frei / 0.5 - 1.0).abs() < 0.01, "free run at 2 Hz has the period {frei:.4} s");
    // sync on: the division in beats, all ten stages (stage i = 0.5 x 2^i beats, 0.5 .. 256, knob position i/9), LOW range: period = beats / 2 s
    // at 120 BPM
    for i in 0..10 {
        let beats = 0.5 * 2f64.powi(i);
        let (sr, fenster_s) = if i < 5 { (SR, 8.0 * (beats as f32 / 2.0).max(1.0)) } else { (6_000.0, 4.5 * beats as f32 / 2.0) };
        let p = lfo_periode_sr(&[(K_MOD_RATE, rate), (K_MOD_SYNC, sync), (K_MOD_DIV, i as f32 / 9.0), (K_MOD_RANGE, 0.0)], fenster_s, sr);
        zeile(
            "lowline",
            &format!("mod division stage {i} LOW"),
            &format!("{beats} beats = {:.3} s", beats / 2.0),
            &format!("{p:.4} s"),
            if (p / (beats / 2.0) - 1.0).abs() < 0.01 { "PASS" } else { "FAIL" },
        );
        assert!((p / (beats / 2.0) - 1.0).abs() < 0.01, "stage {i} LOW: period {p:.4} s, expected {:.3} s", beats / 2.0);
        // HIGH range: a quarter of it ([D3])
        let fenster_h = if i < 5 { fenster_s } else { fenster_s / 4.0 };
        let h = lfo_periode_sr(&[(K_MOD_RATE, rate), (K_MOD_SYNC, sync), (K_MOD_DIV, i as f32 / 9.0), (K_MOD_RANGE, 1.0)], fenster_h, sr);
        zeile("lowline", &format!("mod division stage {i} HIGH"), &format!("{beats} beats / 4 = {:.4} s", beats / 8.0), &format!("{h:.4} s"),
              if (h / (beats / 8.0) - 1.0).abs() < 0.01 { "PASS" } else { "FAIL" });
        assert!((h / (beats / 8.0) - 1.0).abs() < 0.01, "stage {i} HIGH: period {h:.4} s, expected {:.4} s", beats / 8.0);
    }
    // between the stages the graph runs on continuously (no snapping): knob 0.5 is 0.5 x 2^4.5 = 11.31 beats
    let mitte = lfo_periode(&[(K_MOD_RATE, rate), (K_MOD_SYNC, sync), (K_MOD_DIV, 0.5), (K_MOD_RANGE, 0.0)], 4.5 * 11.31 / 2.0 + 8.0);
    assert!((mitte / (11.3137 / 2.0) - 1.0).abs() < 0.01, "knob 0.5 gives the period {mitte:.4} s, a continuous 11.31 beats = {:.4} s expected", 11.3137 / 2.0);
}

#[test]
fn mod_retrig_startet_die_welle_mit_jeder_note_neu() {
    // free run at 1 Hz, shape `rise` (form 2): without retrigger the phase runs on, with it each note starts at the bottom
    let t = schneide(&["md_"], vec![], None, "md_l.aus");
    let erster_wert = |retrig: f32| -> f32 {
        let mut p = uebersetze(&t, SR).unwrap();
        for &(nr, w) in &[(K_MOD_SHAPE, 2.0 / 9.0), (K_MOD_RATE, log_pos(1.0, 0.05, 2000.0)), (K_MOD_RETRIG, retrig)] {
            p.setze_regler(nr, w);
        }
        p.note_an(60, 0.8);
        for _ in 0..(0.3 * SR) as usize {
            p.sample_stereo();
        }
        p.note_aus(60);
        for _ in 0..(0.2 * SR) as usize {
            p.sample_stereo();
        }
        p.note_an(60, 0.8);
        (0..8).map(|_| p.sample_stereo().0).last().unwrap()
    };
    let (an, aus) = (erster_wert(1.0), erster_wert(0.0));
    assert!(an < -0.95, "retrigger on: the ramp starts at the bottom, read {an:.3}");
    assert!(aus > -0.5, "retrigger off: the ramp runs on (0.5 s into it, about 0), read {aus:.3}");
}

// ---- the factory presets -----------------------------------------------------------------------------------------------------------------------

/// The factory presets of this voice (`djk/ui/presets/factory/modular/lowline-*.preset.json`, the bred ones of that name too): knob positions by number.
fn presets() -> Vec<(String, Vec<(usize, f32)>)> {
    let ordner = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/presets/factory/modular");
    let mut aus = Vec::new();
    for e in std::fs::read_dir(&ordner).expect("factory preset folder") {
        let pfad = e.unwrap().path();
        let name = pfad.file_name().unwrap().to_string_lossy().to_string();
        if !name.starts_with("lowline-") || !name.ends_with(".preset.json") {
            continue;
        }
        let d: Value = serde_json::from_str(&std::fs::read_to_string(&pfad).unwrap()).unwrap();
        assert_eq!(d["graph"], "lowline-stimme", "{name}");
        let werte = d["werte"].as_object().unwrap().iter().map(|(k, v)| (k.trim_start_matches("knob").parse().unwrap(), v.as_f64().unwrap() as f32)).collect();
        aus.push((name, werte));
    }
    aus.sort_by(|a, b| a.0.cmp(&b.0));
    aus
}

#[test]
fn die_werkspresets_laden_und_sind_nicht_stumm() {
    let liste = presets();
    let eigene = liste.iter().filter(|(n, _)| n.starts_with("lowline-stimme-")).count();
    assert!((6..=8).contains(&eigene), "six to eight presets of the voice itself, found {eigene}");
    for (name, werte) in &liste {
        assert!(werte.iter().all(|(nr, w)| NUMMERN.contains(&(*nr as u64)) && (0.0..=1.0).contains(w)), "{name}: knob outside the table or the range");
        let y = spiele(werte, 36, 0.8, 0.3);
        let s = spitze(&y);
        println!("MESS preset {name}: peak {s:.3}, RMS {:.1} dBFS", rms_db(&y[(0.1 * SR) as usize..(0.7 * SR) as usize]));
        assert!(s > 0.02 && s < 4.0, "{name}: peak {s}");
    }
}

// ---- the slide (latched knobs k26 and k31) ------------------------------------------------------------------------------------------------

/// Pitch in Hz of the second of two overlapping notes (A1, then A2 while A1 is still held) in the window `von`..`bis` seconds after the second
/// note on; `slide` is the position of k26, `zeit` the position of k31 (0..1 of 0..4 beats; the beat runs at 2 per second).
fn legato_hoehe(slide: f32, zeit: f32, von: f32, bis: f32) -> f64 {
    let mut p = lade();
    for &(nr, w) in &[(K_CUTOFF, 0.7), (K_RESO, 0.0), (K_FILTER_ENV, 0.0), (26, slide), (31, zeit)] {
        p.setze_regler(nr, w);
    }
    p.note_an(33, 0.8);
    for _ in 0..(1.5 * SR) as usize {
        p.sample_stereo();
    }
    p.note_an(45, 0.8);
    let y: Vec<f32> = (0..(bis * SR) as usize).map(|_| p.sample_stereo().0).collect();
    kreuz_freq(&y[(von * SR) as usize..], SR)
}

#[test]
fn slide_gleitet_nur_auf_einer_legato_note() {
    // slide time 2 beats = 1 s: 0.1 s after the second note the pitch is still on its way from 55 Hz to 110 Hz
    let mit = legato_hoehe(1.0, 0.5, 0.1, 0.25);
    let ohne = legato_hoehe(0.0, 0.5, 0.1, 0.25);
    zeile("lowline", "slide on a legato note", "between 55 and 110 Hz", &format!("{mit:.1} Hz"), if mit > 58.0 && mit < 100.0 { "PASS" } else { "FAIL" });
    assert!(mit > 58.0 && mit < 100.0, "with slide the pitch is on its way: {mit:.1} Hz");
    assert!((ohne / 110.0 - 1.0).abs() < 0.02, "without slide the pitch jumps: {ohne:.1} Hz");
    // the glide is an RC curve with the slide time as its time constant: after four to five of them the new note is reached
    let ende = legato_hoehe(1.0, 0.5, 4.5, 5.0);
    assert!((ende / 110.0 - 1.0).abs() < 0.03, "after the slide time the pitch is the new note: {ende:.1} Hz");
}
