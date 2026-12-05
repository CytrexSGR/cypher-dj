//! The extended `granular` block (flagship `synth-sylphe`): old graphs bit-identical (null test), file source, window shapes,
//! grain budget, band limit. Everything goes through the public JSON API.
mod render_hilfe;
use render_hilfe::*;

/// (graph, knob setting, fnv64 of the rendered samples) from main, before the sylphe extension of `granular`.
const MAIN: [(&str, &str, &str); 18] = [
    ("granular-pad.json", "start", "172d7b9a11ca03ae"),
    ("granular-pad.json", "0", "a650b1cb5e71802d"),
    ("granular-pad.json", "0.2", "71d24aa4213e4810"),
    ("granular-pad.json", "0.5", "172d7b9a11ca03ae"),
    ("granular-pad.json", "0.8", "968dbe542300a4ce"),
    ("granular-pad.json", "1", "86a629cfb535a3f5"),
    ("granular-textur.json", "start", "02a10d9a5d4ad82c"),
    ("granular-textur.json", "0", "f7ba52cc0db55f39"),
    ("granular-textur.json", "0.2", "2e168aef491204b9"),
    ("granular-textur.json", "0.5", "02a10d9a5d4ad82c"),
    ("granular-textur.json", "0.8", "b7b63b96c812d98f"),
    ("granular-textur.json", "1", "04d2700f0ff47f30"),
    ("granular-drone.json", "start", "bb1052adef83809c"),
    ("granular-drone.json", "0", "12f7c6d419d1b4b8"),
    ("granular-drone.json", "0.2", "049682b3bf375490"),
    ("granular-drone.json", "0.5", "bb1052adef83809c"),
    ("granular-drone.json", "0.8", "bb6c5481885e5d25"),
    ("granular-drone.json", "1", "bb6c5481885e5d25"),
];

/// Output trims that the loudness rule (`level_setzen.py`, `pegel_tabelle.json`) set on these graphs after the pins were taken:
/// (graph, node, the trim the pins were taken at). A trim is a pure gain change of the graph, not of the engine, so the pin puts
/// it back and keeps proving that the engine renders the pre-sylphe graph bit for bit.
const ALTE_PEGEL: &[(&str, &str, f64)] = &[
    ("granular-pad.json", "pegel_l", 0.25),
    ("granular-pad.json", "pegel_r", 0.25),
    ("granular-textur.json", "pegel_l", 1.0),
    ("granular-textur.json", "pegel_r", 1.0),
    ("granular-drone.json", "pegel_l", 0.18),
    ("granular-drone.json", "pegel_r", 0.18),
];

fn ohne_pegel_tabelle(name: &str, json: &str) -> String {
    let mut g: serde_json::Value = serde_json::from_str(json).unwrap();
    for k in g["knoten"].as_array_mut().unwrap() {
        let id = k["id"].as_str().unwrap().to_string();
        if let Some((_, _, b)) = ALTE_PEGEL.iter().find(|(g, n, _)| *g == name && *n == id) {
            k["b"] = serde_json::json!(b);
        }
    }
    serde_json::to_string(&g).unwrap()
}

#[test]
fn die_drei_granular_graphen_rendern_bitgleich_zu_main() {
    let alle = graphen();
    for (name, einst, soll) in MAIN {
        let json = &alle.iter().find(|(n, _)| n == name).unwrap_or_else(|| panic!("{name} missing")).1;
        let json = &ohne_pegel_tabelle(name, json);
        let knopf = (einst != "start").then(|| einst.parse::<f32>().unwrap());
        let mut p = lade(json).unwrap_or_else(|f| panic!("{name}: {f}"));
        let ist = format!("{:016x}", fingerabdruck(&spiele(&mut p, knopf)));
        assert_eq!(ist, soll, "{name} at {einst}: render differs from main");
    }
}

// ---- engine level tests: file source, windows, budget, band limit ---------------------------------------------------------------
use baukasten_dsp::granular::{Eingabe, Einstellung, Material, Stimme};
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use realfft::RealFftPlanner;

/// A temporary sample root holding `name` (stereo float32 frames from `f(i) -> (l, r)`).
fn datei_wurzel(name: &str, frames: usize, f: impl Fn(usize) -> (f32, f32)) -> std::path::PathBuf {
    let w = std::env::temp_dir().join(format!("sylphe-test-{}-{}", std::process::id(), name.replace('.', "_")));
    std::fs::create_dir_all(&w).unwrap();
    let mut b = Vec::with_capacity(frames * 8);
    for i in 0..frames {
        let (l, r) = f(i);
        b.extend_from_slice(&l.to_le_bytes());
        b.extend_from_slice(&r.to_le_bytes());
    }
    std::fs::write(w.join(name), b).unwrap();
    w
}

fn stereo(frames: usize, f: impl Fn(usize) -> f32) -> Vec<f32> { (0..frames).flat_map(|i| { let v = f(i); [v, v] }).collect() }

fn sinus(hz: f64, i: usize) -> f32 { (2.0 * std::f64::consts::PI * hz * i as f64 / SR as f64).sin() as f32 }

fn datei_einstellung() -> Einstellung { Einstellung { quelle: 3, grund: 261.6256, streuung: 0.0, saat: 0, mehr: false } }

/// One voice over `n` samples; returns (mono sum of l and r per sample, grains started, grains dropped).
fn spiele_stimme(m: &Material, e: &Einstellung, x: Eingabe, n: usize) -> (Vec<f32>, u64, u64) {
    let mut v = Stimme::neu(0, e);
    let aus: Vec<f32> = (0..n).map(|_| { let (l, r) = v.prozess(m, e, SR, x); l + r }).collect();
    (aus, v.gestartet, v.verworfen)
}

#[test]
fn kornzahl_der_dateiquelle_folgt_der_dichte_in_allen_formen() {
    let e = datei_einstellung();
    let m = Material::neu_mit(&e, 0, 1.0, SR, Some(&stereo(96_000, |i| sinus(440.0, i))));
    for form in [0.0f32, 1.0, 2.0] {
        for (dichte, groesse) in [(20.0f32, 80.0f32), (100.0, 40.0), (7.3, 500.0), (333.0, 10.0)] {
            let n = 4 * SR as usize;
            let x = Eingabe { dichte, groesse, form, pos: 0.3, ..Eingabe::default() };
            let (_, start, weg) = spiele_stimme(&m, &e, x, n);
            let soll = n as f64 / SR as f64 * dichte as f64;
            let ist = (start + weg) as f64;
            println!("MESS grain count, file, form {form}, {dichte}/s x {groesse} ms over 4 s: {ist} (density x T = {soll}), {weg} dropped");
            assert!((ist - soll).abs() <= 0.02 * soll + 1.0, "form {form} density {dichte}: {ist} against {soll}");
            assert_eq!(weg, 0, "overlap {} fits the pool", dichte * groesse / 1000.0);
        }
    }
}

/// A grain of constant material (file of ones) plays the window itself: returns it as seen at the output (l only; the pan is centre,
/// gain 1 on both sides).
fn fenster_kurve(form: f32, fenster: f32, groesse: f32) -> Vec<f32> {
    let e = datei_einstellung();
    let m = Material::neu_mit(&e, 0, 1.0, SR, Some(&stereo(96_000, |_| 1.0)));
    let n = (groesse * 0.001 * SR).round() as usize;
    let x = Eingabe { dichte: 0.01, groesse, form, fenster, hz: 261.6256, pos: 0.0, ..Eingabe::default() };
    let (aus, start, _) = spiele_stimme(&m, &e, x, n + 8);
    assert_eq!(start, 1, "one grain");
    aus.iter().map(|v| 0.5 * v).collect()
}

#[test]
fn kein_klick_an_den_kornraendern_in_allen_formen() {
    // The grain is cut at its last sample: the step to 0 is the value of the last sample. A fade of R samples cannot have a smaller step than
    // its own slope (a linear ramp has 1/R, the raised cosine (pi/R)^2 / 4 at the border), so the check is: the border step is below
    // -80 dBFS for the cosine edges of 4 ms and longer, and never larger than the step the fade itself makes one sample earlier
    // (a trapezoid at 1/R: no jump on top of the ramp). The first sample is exactly 0.
    let mut schlimmst_cos = 0.0f32;
    let mut schlimmst_rel = 0.0f32;
    for form in [0.0f32, 1.0, 2.0] {
        for fenster in [0.0f32, 0.3, 0.6, 1.0] {
            for groesse in [5.0f32, 20.0, 80.0, 400.0] {
                let w = fenster_kurve(form, fenster, groesse);
                let n = (groesse * 0.001 * SR).round() as usize;
                assert_eq!(w[0], 0.0, "form {form} first sample");
                let letzte = w[n - 1];
                let vorletzte = w[n - 2];
                assert!(letzte >= 0.0 && letzte <= 1.0);
                assert!(w[n..].iter().all(|v| *v == 0.0), "silence after the grain");
                // step at the border against the step one sample before it
                let rel = letzte / (vorletzte - letzte).max(1e-12);
                schlimmst_rel = schlimmst_rel.max(rel);
                assert!(letzte <= (vorletzte - letzte) * 1.001 + 1e-9, "form {form} edge {fenster} size {groesse}: border step {letzte} above the fade's own step {}", vorletzte - letzte);
                let rand_ms = if form == 2.0 { groesse * 0.5 } else { (0.5 - 0.45 * fenster) * groesse };
                if form != 1.0 && rand_ms >= 4.0 {
                    schlimmst_cos = schlimmst_cos.max(letzte);
                    assert!(letzte < 1e-4, "form {form} edge {fenster} size {groesse}: border jump {letzte} ({:.1} dBFS)", 20.0 * letzte.log10());
                }
            }
        }
    }
    println!("MESS grain border: largest jump of a cosine edge >= 4 ms {:.1} dBFS, largest border step over the fade's own step {schlimmst_rel:.3}", 20.0 * schlimmst_cos.max(1e-12).log10());
}

/// Frequency of a sine in `x` from the zero crossings (linear interpolation), over the full length.
fn frequenz(x: &[f32]) -> f64 {
    let mut erste = None;
    let (mut letzte, mut anzahl) = (0.0f64, 0usize);
    for i in 1..x.len() {
        if x[i - 1] < 0.0 && x[i] >= 0.0 {
            let t = i as f64 - 1.0 + (-x[i - 1] as f64) / (x[i] as f64 - x[i - 1] as f64);
            if erste.is_none() { erste = Some(t); } else { anzahl += 1; }
            letzte = t;
        }
    }
    anzahl as f64 * SR as f64 / (letzte - erste.unwrap())
}

#[test]
fn tonhoehe_der_dateikoerner_auf_ein_cent() {
    let e = datei_einstellung();
    let m = Material::neu_mit(&e, 0, 1.0, SR, Some(&stereo(4 * 48_000, |i| sinus(1000.0, i))));
    let mut schlimmst = 0.0f64;
    // semitones -24 .. +48 (read rate 0.25 .. 16) in 3.3 steps, plus a pitch jitter off (0), through `tonhoehe`, and through `hz` (a key)
    for st in (-24..=48).step_by(3).map(|v| (v as f32 + 0.3).min(47.9)) {
        for (hz, th) in [(261.6256f32, st), (261.6256 * 2.0, st - 12.0)] {
            // one long grain, flat top: the middle 60 % is measured
            let x = Eingabe { dichte: 0.01, groesse: 700.0, fenster: 1.0, hz, tonhoehe: th, pos: 0.1, ..Eingabe::default() };
            let (aus, _, _) = spiele_stimme(&m, &e, x, 33_600);
            let mitte = &aus[8_000..28_000];
            let soll = 1000.0 * 2f64.powf(st as f64 / 12.0);
            let ist = frequenz(mitte);
            let cent = 1200.0 * (ist / soll).log2();
            schlimmst = schlimmst.max(cent.abs());
            assert!(cent.abs() < 1.0, "{st} st (hz {hz}): {ist:.3} Hz against {soll:.3} Hz = {cent:.3} cent");
        }
    }
    println!("MESS file grain pitch: largest error over -24..+48 st {schlimmst:.4} cent");
}

/// Level in dB of the largest bin above `ab_hz` against the largest bin overall (Blackman-Harris window, 65536 samples).
fn spektrum(x: &[f32]) -> (Vec<f64>, f64) {
    let n = 65_536;
    let w: Vec<f64> = (0..n).map(|i| { let t = 2.0 * std::f64::consts::PI * i as f64 / n as f64; 0.35875 - 0.48829 * t.cos() + 0.14128 * (2.0 * t).cos() - 0.01168 * (3.0 * t).cos() }).collect();
    let mut a: Vec<f32> = x[..n].iter().zip(&w).map(|(v, w)| (*v as f64 * w) as f32).collect();
    let mut s = RealFftPlanner::<f32>::new().plan_fft_forward(n).make_output_vec();
    RealFftPlanner::<f32>::new().plan_fft_forward(n).process(&mut a, &mut s).unwrap();
    let mag: Vec<f64> = s.iter().map(|c| ((c.re * c.re + c.im * c.im) as f64).sqrt()).collect();
    let top = mag.iter().cloned().fold(0.0, f64::max);
    (mag, top)
}

#[test]
fn bandbegrenzung_beim_aufwaertstransponieren() {
    // material with energy at 15 kHz (and 1 kHz): at +12 and +24 semitones the 15 kHz would fold to 18 kHz and 12 kHz; nothing above the
    // wanted 1 kHz line (2 kHz, 4 kHz) may be higher than -70 dB below it, apart from the line's own neighbourhood.
    let e = datei_einstellung();
    let m = Material::neu_mit(&e, 0, 1.0, SR, Some(&stereo(2 * 48_000, |i| 0.5 * sinus(1000.0, i) + 0.5 * sinus(15_000.0, i))));
    for (st, linie) in [(12.0f32, 2000.0f64), (24.0, 4000.0), (7.0, 1000.0 * 2f64.powf(7.0 / 12.0))] {
        let x = Eingabe { dichte: 40.0, groesse: 200.0, streuung: 0.3, pos: 0.05, pos_zufall: 0.3, tonhoehe: st, breite: 1.0, ..Eingabe::default() };
        let (aus, _, _) = spiele_stimme(&m, &e, x, 12_000 + 65_536);
        let (mag, top) = spektrum(&aus[12_000..]);
        let bin = |hz: f64| (hz / SR as f64 * 65_536.0) as usize;
        // search everything farther than 600 Hz from the line (grain windows and the pitch spread smear the line itself)
        let schlimmst = mag.iter().enumerate().filter(|(i, _)| (*i as f64 * SR as f64 / 65_536.0 - linie).abs() > 600.0).map(|(_, v)| *v).fold(0.0, f64::max);
        let pegel = 20.0 * (schlimmst / top).log10();
        println!("MESS band limit +{st} st: strongest component away from the {linie:.0} Hz line {pegel:.1} dB (line bin {})", bin(linie));
        assert!(top > 1.0, "the wanted line is there");
        assert!(pegel < -70.0, "+{st} st: image or alias at {pegel:.1} dB");
    }
}

#[test]
fn kornbudget_haelt_die_summe_unter_128() {
    let e = datei_einstellung();
    let m = Material::neu_mit(&e, 0, 1.0, SR, Some(&stereo(96_000, |i| sinus(300.0, i))));
    let lauf = |erlaubt: f32| {
        let mut v: Vec<Stimme> = (0..16).map(|i| Stimme::neu(i, &e)).collect();
        let (mut spitze, mut summe, mut quad) = (0usize, 0usize, 0.0f64);
        let n = 2 * SR as usize;
        for t in 0..n {
            let x = Eingabe { dichte: 400.0, groesse: 100.0, streuung: 0.3, pos: 0.2, pos_zufall: 0.5, breite: 1.0, erlaubt, ..Eingabe::default() };
            let mut s = 0.0f32;
            for (i, st) in v.iter_mut().enumerate() {
                let (l, r) = st.prozess(&m, &e, SR, Eingabe { hz: 200.0 + 13.0 * i as f32, ..x });
                s += l + r;
            }
            let aktiv: usize = v.iter().map(|s| s.aktive()).sum();
            if t > n / 4 {
                spitze = spitze.max(aktiv);
                summe += aktiv;
                quad += (s as f64).powi(2);
            }
        }
        (spitze, summe as f64 / (n - n / 4 - 1) as f64, (quad / (n - n / 4 - 1) as f64).sqrt())
    };
    let (sp0, mittel0, rms0) = lauf(0.0);
    let (sp1, mittel1, rms1) = lauf(8.0);
    println!("MESS grain budget, 16 voices x (400/s x 100 ms): without budget peak {sp0} mean {mittel0:.1} rms {rms0:.3}; share 8 each: peak {sp1} mean {mittel1:.1} rms {rms1:.3}");
    assert_eq!(sp0, 256, "every voice fills its pool of 16");
    assert!(sp1 <= 128, "total {sp1} above the budget");
    assert!(mittel1 > 100.0, "the budget is used: mean {mittel1:.1}");
}

#[test]
fn kornbudget_im_graph_verteilt_die_koerner_auf_die_stimmen() {
    // 16 notes with `kornbudget` 128: each voice may hold 8 grains, so the render differs from the unbudgeted one and stays deterministic
    let w = datei_wurzel("budget.f32", 48_000, |i| (sinus(300.0, i), sinus(300.0, i)));
    let g = |budget: u32| format!(r#"{{"format":"baukasten/2","name":"b","stimmen":16,"knoten":[{{"id":"n","art":"note"}},{{"id":"g","art":"granular","quelle":3,"datei":"budget.f32","groesse":100,"dichte":400,"streuung":0.3,"breite":1,"kornbudget":{budget}}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"n.hz","nach":"g.hz"}},{{"von":"n.gate","nach":"g.gate"}},{{"von":"g.l","nach":"o.l"}},{{"von":"g.r","nach":"o.r"}}]}}"#);
    let spiele_n = |budget: u32| {
        let mut p: Programm = uebersetze_mit_wurzel(&g(budget), SR, Some(&w)).unwrap();
        for k in 0..16u8 { p.note_an(40 + 3 * k, 0.8); }
        (0..20_000).flat_map(|_| { let (l, r) = p.sample_stereo(); [l, r] }).collect::<Vec<f32>>()
    };
    let (a, b, c) = (spiele_n(0), spiele_n(128), spiele_n(128));
    assert_eq!(fingerabdruck(&b), fingerabdruck(&c), "deterministic");
    assert_ne!(fingerabdruck(&a), fingerabdruck(&b), "the budget changes the render");
    assert!(b.iter().all(|v| v.is_finite()) && b.iter().any(|v| v.abs() > 0.01));
}

#[test]
fn quelle_pro_korn_waehlt_datei_wavetable_rauschen_puffer() {
    // the input `quelle` connected: all four sources exist and each plays; 3 without a file plays the wavetable
    let w = datei_wurzel("quellen.f32", 48_000, |i| (sinus(500.0, i), sinus(500.0, i)));
    let g = |q: u32, datei: &str| format!(r#"{{"format":"baukasten/2","name":"q","stimmen":1,"knoten":[{{"id":"k","art":"konst","wert":{q}}},{{"id":"g","art":"granular","tabelle":3,"puffer":0.5,"groesse":60,"dichte":50{datei}}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"k.aus","nach":"g.quelle"}},{{"von":"g.l","nach":"o.l"}},{{"von":"g.r","nach":"o.r"}}]}}"#);
    let mut hashes = Vec::new();
    for q in 0..4 {
        let mut p = uebersetze_mit_wurzel(&g(q, r#","datei":"quellen.f32""#), SR, Some(&w)).unwrap_or_else(|e| panic!("source {q}: {e}"));
        let aus: Vec<f32> = (0..24_000).map(|_| p.sample_stereo().0).collect();
        let spitze = aus.iter().fold(0.0f32, |m, v| m.max(v.abs()));
        println!("MESS source {q}: peak {spitze:.3}");
        // the puffer source records its (unconnected) input: silence is right there; the other three sound
        if q != 1 { assert!(spitze > 0.05, "source {q} is silent"); }
        hashes.push(fingerabdruck(&aus));
    }
    assert!(hashes[0] != hashes[2] && hashes[0] != hashes[3] && hashes[2] != hashes[3], "the sources differ");
    // without a file, source 3 is the wavetable
    let mut a = uebersetze_mit_wurzel(&g(3, ""), SR, Some(&w)).unwrap();
    let mut b = uebersetze_mit_wurzel(&g(0, ""), SR, Some(&w)).unwrap();
    let (x, y): (Vec<f32>, Vec<f32>) = (0..4_000).map(|_| (a.sample_stereo().0, b.sample_stereo().0)).unzip();
    assert_eq!(fingerabdruck(&x), fingerabdruck(&y));
}

#[test]
fn datei_quelle_ohne_datei_oder_mit_falscher_datei_ist_ein_fehler() {
    let w = datei_wurzel("klein.f32", 100, |i| (i as f32 * 0.001, 0.0));
    let g = |zusatz: &str| format!(r#"{{"format":"baukasten/2","name":"q","stimmen":1,"knoten":[{{"id":"g","art":"granular","quelle":3{zusatz}}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"g.l","nach":"o.l"}},{{"von":"g.r","nach":"o.r"}}]}}"#);
    assert!(uebersetze_mit_wurzel(&g(""), SR, Some(&w)).is_err(), "no file named");
    assert!(uebersetze_mit_wurzel(&g(r#","datei":"fehlt.f32""#), SR, Some(&w)).is_err(), "file missing");
    assert!(uebersetze_mit_wurzel(&g(r#","datei":"klein.f32""#), SR, None).is_err(), "no sample root");
    assert!(uebersetze_mit_wurzel(&g(r#","datei":"klein.f32""#), SR, Some(&w)).is_ok());
}

#[test]
fn das_geraet_synth_sylphe_gibt_stereo_aus_in_jeder_quelle() {
    // the shipped graph: every source plays, left and right differ (pan spread on), nothing is NaN, the file source needs the sample root
    let json = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/synth-sylphe.json")).unwrap();
    let w = wurzel();
    for quelle in [0.0f32, 0.5, 1.0] {   // knob 1: file, vowels, noise
        let mut p: Programm = uebersetze_mit_wurzel(&json, SR, Some(&w)).unwrap();
        p.setze_regler(1, quelle);
        p.setze_regler(15, 1.0);   // pan spread
        for n in [48u8, 52, 55, 60] { p.note_an(n, 0.8); }
        let x: Vec<(f32, f32)> = (0..48_000).map(|_| p.sample_stereo()).collect();
        assert!(x.iter().all(|(l, r)| l.is_finite() && r.is_finite()), "source {quelle}: not finite");
        let (el, er, ed) = x.iter().fold((0f64, 0f64, 0f64), |a, (l, r)| (a.0 + (*l as f64).powi(2), a.1 + (*r as f64).powi(2), a.2 + ((*l - *r) as f64).powi(2)));
        assert!(el > 1e-6 && er > 1e-6, "source {quelle}: silent ({el}, {er})");
        assert!(ed > 0.01 * (el + er), "source {quelle}: left and right are the same signal");
    }
}

#[test]
fn hohe_frequenzen_bleiben_beim_transponieren_erhalten() {
    // a 9 kHz and a 14 kHz sine in the file keep their level (within 1 dB) at +1 cent and +3 st; at +12 st the 9 kHz line (now 18 kHz,
    // its image far below -70 dB) stays within 3 dB. The level choice must not cut a band the output can still carry: the old rule
    // took level 1 from +1 cent up, which kept 9 kHz but cut 14 kHz (this test fails on it at 14 kHz).
    let e = datei_einstellung();
    let m = Material::neu_mit(&e, 0, 1.0, SR, Some(&stereo(2 * 48_000, |i| 0.25 * sinus(9000.0, i) + 0.25 * sinus(14_000.0, i))));
    let pegel = |st: f32, linie: f64| {
        // grains that do not overlap, at fixed times: the band energy is then the sum of the grain energies, whatever their phases
        let x = Eingabe { dichte: 5.0, groesse: 100.0, pos: 0.05, pos_zufall: 0.0, tonhoehe: st, breite: 0.0, ..Eingabe::default() };
        let (aus, _, _) = spiele_stimme(&m, &e, x, 12_000 + 65_536);
        let (mag, _) = spektrum(&aus[12_000..]);
        let bin = |hz: f64| (hz / SR as f64 * 65_536.0) as usize;
        let (lo, hi) = (bin(linie - 300.0), bin(linie + 300.0));
        mag[lo..=hi].iter().map(|v| v * v).sum::<f64>().sqrt()
    };
    for (quelle, aus_st, tol) in [(9000.0f64, 0.01f32, 1.0f64), (9000.0, 3.0, 1.0), (9000.0, 12.0, 3.0), (14_000.0, 0.01, 1.0), (14_000.0, 3.0, 1.0)] {
        let referenz = pegel(0.0, quelle);
        assert!(referenz > 1.0, "the reference line is there");
        let linie = quelle * 2f64.powf(aus_st as f64 / 12.0);
        let d = 20.0 * (pegel(aus_st, linie) / referenz).log10();
        println!("MESS HF keep +{aus_st} st: the {quelle:.0} Hz line at {linie:.0} Hz is {d:+.2} dB against 0 st");
        assert!(d.abs() < tol, "+{aus_st} st: the {quelle} Hz line changed by {d:+.2} dB");
    }
}
