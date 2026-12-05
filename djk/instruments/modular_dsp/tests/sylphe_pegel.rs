//! synth-sylphe level, DC and low-end checks on every factory preset: the granular engine sums many windowed grains, so the sum used to
//! clip, carry a small mean (grain windowing) and spread the bass over both sides. The shipped graph ends in a 12 Hz DC high-pass,
//! a stage that keeps the side signal (L - R) / 2 out of everything below ~150 Hz (the same idea as synth-hydra) and a look-ahead
//! peak limiter (ceiling -1.5 dBFS). Grain peaks stand 20 to 27 dB above the RMS, so a volume that fits the peaks left the presets
//! 4 to 8 dB below synth-hydra; the limiter takes only those peaks and the presets sit at about -20 LUFS (BS.1770, K-weighted,
//! gated), the median of the synth-hydra presets on the same phrase (-20.5 LUFS; its presets span -30.1 to -16.6).
//! The file source needs the starter sample `orchester-schlag-schichten.f32`. It is deterministic code (`proben`), so the test writes
//! it to a temp folder itself and never skips (the installed copy under `~/cypherdj/werke/geraete/samples` is the same data).
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use std::path::PathBuf;

const SR: f32 = 48_000.0;
const SYLPHE: &str = include_str!("../demos/synth-sylphe.json");
const PRESETS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/presets/factory/modular");

/// sample root with the starter sample, written once (the file is generated, not part of the repository)
fn wurzel() -> PathBuf {
    let w = std::env::temp_dir().join(format!("sylphe-pegel-{}", std::process::id()));
    std::fs::create_dir_all(&w).unwrap();
    std::fs::write(w.join("orchester-schlag-schichten.f32"),
        baukasten_dsp::proben::bytes(&baukasten_dsp::proben::orchester_schlag_schichten(48_000.0))).unwrap();
    w
}

/// K-weighting (ITU-R BS.1770, coefficients for 48 kHz): high shelf, then high-pass
fn k_gewicht(x: &[f32]) -> Vec<f64> {
    let bq = |x: &[f64], b: [f64; 3], a: [f64; 2]| {
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        x.iter().map(|v| { let o = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = *v; y2 = y1; y1 = o; o }).collect::<Vec<f64>>()
    };
    let v: Vec<f64> = x.iter().map(|v| *v as f64).collect();
    let s1 = bq(&v, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]);
    bq(&s1, [1.0, -2.0, 1.0], [-1.99004745483398, 0.99007225036621])
}

/// integrated loudness in LUFS: 400 ms blocks, hop 100 ms, absolute gate -70 LUFS, relative gate -10 LU
fn lufs(l: &[f32], r: &[f32]) -> f64 {
    let (kl, kr) = (k_gewicht(l), k_gewicht(r));
    let b = (0.4 * SR as f64) as usize;
    let mut z = vec![];
    let mut i = 0;
    while i + b <= kl.len() {
        let ms = |x: &[f64]| x[i..i + b].iter().map(|v| v * v).sum::<f64>() / b as f64;
        z.push(ms(&kl) + ms(&kr));
        i += b / 4;
    }
    let ll = |z: f64| -0.691 + 10.0 * z.max(1e-20).log10();
    let abs: Vec<f64> = z.into_iter().filter(|z| ll(*z) > -70.0).collect();
    if abs.is_empty() { return -70.0; }
    let rel = ll(abs.iter().sum::<f64>() / abs.len() as f64) - 10.0;
    let ok: Vec<f64> = abs.into_iter().filter(|z| ll(*z) > rel).collect();
    if ok.is_empty() { return -70.0; }
    ll(ok.iter().sum::<f64>() / ok.len() as f64)
}

/// true peak (linear): 4x polyphase oversampling with a Hann-windowed sinc, 12 taps either side
fn true_peak(x: &[f32]) -> f64 {
    const T: i64 = 12;
    let kern: Vec<Vec<f64>> = (1..4).map(|ph| (-T + 1..=T).map(|k| {
        let t = k as f64 - ph as f64 / 4.0;
        (std::f64::consts::PI * t).sin() / (std::f64::consts::PI * t) * (0.5 + 0.5 * (std::f64::consts::PI * t / T as f64).cos())
    }).collect()).collect();
    let mut m = spitze(x);
    for i in T as usize..x.len() - T as usize {
        for ph in &kern {
            m = m.max(ph.iter().enumerate().map(|(j, c)| c * x[i + j + 1 - T as usize] as f64).sum::<f64>().abs());
        }
    }
    m
}

fn presets() -> Vec<(String, serde_json::Value)> {
    let mut v: Vec<_> = std::fs::read_dir(PRESETS).unwrap().filter_map(|e| e.ok())
        .filter(|e| { let n = e.file_name().to_string_lossy().to_string(); n.starts_with("synth-sylphe-") && n.ends_with(".preset.json") })
        .map(|e| (e.file_name().to_string_lossy().trim_end_matches(".preset.json").to_string(), serde_json::from_str(&std::fs::read_to_string(e.path()).unwrap()).unwrap()))
        .collect();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    v
}

fn neu_saat(w: &std::path::Path, preset: &serde_json::Value, saat: u32) -> Programm {
    let json = SYLPHE.replace("\"saat\": 1,", &format!("\"saat\": {saat},"));
    assert!(saat == 1 || json != SYLPHE, "the grain seed is a node field of the graph");
    let mut p = uebersetze_mit_wurzel(&json, SR, Some(w)).unwrap_or_else(|e| panic!("{e}"));
    for (k, x) in preset["werte"].as_object().unwrap() {
        p.setze_regler(k.trim_start_matches("knob").parse().unwrap(), x.as_f64().unwrap() as f32);
    }
    p
}

fn neu(w: &std::path::Path, preset: &serde_json::Value) -> Programm { neu_saat(w, preset, 1) }

fn lauf(p: &mut Programm, s: f32, l: &mut Vec<f32>, r: &mut Vec<f32>) {
    for _ in 0..(s * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
}

/// One Programm, as in play, knobs set once: C2 C3 C4 single (0.4 s on, 0.6 s off), chord C3 E3 G3 C4 (1.5 s on, 1.0 s off),
/// C3 held 2.5 s (+ 1.0 s off), C6 (0.8 s on, 0.7 s off); velocity 0.8. Returns the peak of every part (both sides) and the channels.
fn phrase(w: &std::path::Path, doc: &serde_json::Value, saat: u32) -> (Vec<f64>, Vec<f32>, Vec<f32>) {
    let mut p = neu_saat(w, doc, saat);
    let (mut l, mut r) = (vec![], vec![]);
    let mut teile = vec![];
    let mut teil = |p: &mut Programm, noten: &[u8], an: f32, aus: f32, l: &mut Vec<f32>, r: &mut Vec<f32>| {
        let start = l.len();
        for n in noten { p.note_an(*n, 0.8); }
        lauf(p, an, l, r);
        for n in noten { p.note_aus(*n); }
        lauf(p, aus, l, r);
        spitze(&l[start..]).max(spitze(&r[start..]))
    };
    for n in [36u8, 48, 60] { teile.push(teil(&mut p, &[n], 0.4, 0.6, &mut l, &mut r)); }
    teile.push(teil(&mut p, &[48, 52, 55, 60], 1.5, 1.0, &mut l, &mut r));
    teile.push(teil(&mut p, &[48], 2.5, 1.0, &mut l, &mut r));
    teile.push(teil(&mut p, &[84], 0.8, 0.7, &mut l, &mut r));
    (teile, l, r)
}

fn db(x: f64) -> f64 { 20.0 * x.max(1e-12).log10() }
fn spitze(x: &[f32]) -> f64 { x.iter().fold(0f32, |m, v| m.max(v.abs())) as f64 }

/// 4th order low-pass at 150 Hz (two biquads).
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

fn korr(a: &[f32], b: &[f32]) -> f64 {
    let (mut ab, mut aa, mut bb) = (0f64, 0f64, 0f64);
    for (x, y) in a.iter().zip(b) { ab += *x as f64 * *y as f64; aa += (*x as f64).powi(2); bb += (*y as f64).powi(2); }
    ab / (aa * bb).sqrt().max(1e-12)
}

#[test]
fn alle_sylphe_presets_haben_pegel_ohne_gleichanteil_und_mono_bass() {
    let w = wurzel();
    let mut fehler = vec![];
    let mut mitte = vec![]; // LUFS of every preset, seed 1
    let alle = presets();
    assert_eq!(alle.len(), 10, "ten factory presets");
    for (name, doc) in &alle {
        // RMS over the single notes C2, C3, C4 (0.4 s held, 0.6 s tail); the phrase of the peak check follows below
        let mut p = neu(&w, doc);
        let (mut l, mut r) = (vec![], vec![]);
        for n in [36u8, 48, 60] { p.note_an(n, 0.8); lauf(&mut p, 0.4, &mut l, &mut r); p.note_aus(n); lauf(&mut p, 0.6, &mut l, &mut r); }
        let ende = l.len();
        // peaks over the continuous phrase, for three grain seeds
        let mut spitzen = vec![];
        let (mut l2, mut r2) = (vec![], vec![]);
        let (mut lu, mut tpk) = (vec![], 0f64);
        for saat in [1u32, 2, 3] {
            let (teile, a, b) = phrase(&w, doc, saat);
            lu.push(lufs(&a, &b));
            tpk = tpk.max(true_peak(&a)).max(true_peak(&b));
            if saat == 1 { mitte.push(*lu.last().unwrap()); }
            println!("MESS sylphe_pegel {name:<34} seed {saat} part peaks dBFS {}", teile.iter().map(|x| format!("{:+.1}", db(*x))).collect::<Vec<_>>().join(" "));
            spitzen.extend(teile);
            if saat == 1 { l2 = a; r2 = b; }
        }
        let pz = spitzen.iter().cloned().fold(0.0, f64::max);
        let endlich = [&l, &r, &l2, &r2].iter().all(|x| x.iter().all(|v| v.is_finite()));
        
        let rms = ((l[..ende].iter().chain(&r[..ende]).map(|v| (*v as f64).powi(2)).sum::<f64>()) / (2 * ende) as f64).sqrt();
        let dc = |x: &[f32]| { let m = x.iter().map(|v| *v as f64).sum::<f64>() / x.len() as f64; let q = (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt(); m.abs() / q.max(1e-12) };
        let dcr = db(dc(&l).max(dc(&r)).max(dc(&l2)).max(dc(&r2)));
        // held C2 for 2 s: correlation of the < 150 Hz band
        let mut p = neu(&w, doc);
        let (mut cl, mut cr) = (vec![], vec![]);
        p.note_an(36, 0.8); lauf(&mut p, 2.0, &mut cl, &mut cr);
        // the loudest 0.25 s of the low band (a pluck is gone after a third of a second; a slow pad is silent at first)
        let (tl, tr) = (tp(&cl), tp(&cr));
        let (mut best, mut at) = (-1.0f64, 4800usize);
        for s in (4800..cl.len() - 12_000).step_by(2400) {
            let e: f64 = tl[s..s + 12_000].iter().chain(&tr[s..s + 12_000]).map(|v| (*v as f64).powi(2)).sum();
            if e > best { best = e; at = s; }
        }
        let c = korr(&tl[at..at + 12_000], &tr[at..at + 12_000]);
        println!("MESS sylphe_pegel {name:<34} phrase peak {:+.1} dBFS, true peak {:+.2} dBTP (3 seeds)  LUFS {}  rms {:+.1} dBFS  dc/rms {dcr:.1} dB  low corr {c:.3}",
            db(pz), db(tpk), lu.iter().map(|x| format!("{x:+.1}")).collect::<Vec<_>>().join(" "), db(rms));
        if !endlich { fehler.push(format!("{name}: not finite")); }
        // the limiter ceiling is -1.5 dBFS; the true peak (4x oversampled) must stay at or below -1 dBTP
        if db(pz) > -1.4 { fehler.push(format!("{name}: peak {:.2} dBFS", db(pz))); }
        if db(tpk) > -1.0 { fehler.push(format!("{name}: true peak {:.2} dBTP", db(tpk))); }
        // loudness floor and ceiling, per seed: synth-hydra presets span -30.1 to -16.6 LUFS on this phrase (median -20.5);
        // the floor sits above the levels of the loudness rule (2026-12-04: the output gain came down so that the eight-note chord at
        // velocity 127 stays under -3 dBFS; the quietest presets now read -27.1 LUFS here) so that the presets cannot drift quieter
        for x in &lu { if !(-28.0..=-16.6).contains(x) { fehler.push(format!("{name}: {x:.1} LUFS outside -28.0 .. -16.6")); } }

        if dcr >= -60.0 { fehler.push(format!("{name}: dc/rms {dcr:.1} dB")); }
        if c < 0.95 { fehler.push(format!("{name}: low corr {c:.3}")); }
    }
    // the median of the ten presets stays within 3 LU of the synth-hydra median (-20.5 LUFS); it reads -22.4 since the loudness rule
    mitte.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let med = (mitte[4] + mitte[5]) / 2.0;
    println!("MESS sylphe_pegel median LUFS {med:+.2} (synth-hydra -20.5)");
    if !(-23.5..=-18.5).contains(&med) { fehler.push(format!("median {med:.2} LUFS outside -23.5 .. -18.5")); }
    assert!(fehler.is_empty(), "{}", fehler.join("; "));
}

/// Source switch and default level (measured 2026-12-04: the vowel table was +19.9 dB and the noise +8.0 dB above the file at the same
/// settings, and the default patch sat at -30.1 LUFS momentary against -25.3 / -23.7 for synth-phoenix / synth-hydra): at the default
/// settings all three sources stay within 3 dB of each other. The default sits near -27.7 LUFS since the loudness rule (2026-12-04:
/// the output gain came down for the eight-note chord bound of -3 dBFS at velocity 127; `lautheit_alle` holds the rule itself).
#[test]
fn quellen_stehen_im_vorgabezustand_gleich_laut() {
    let w = wurzel();
    let mut lu = vec![];
    for (name, knopf) in [("file", 0.0f32), ("vowels", 0.5), ("noise", 1.0)] {
        let mut p = uebersetze_mit_wurzel(SYLPHE, SR, Some(&w)).unwrap_or_else(|e| panic!("{e}"));
        p.setze_regler(1, knopf);
        let (mut l, mut r) = (vec![], vec![]);
        p.note_an(60, 0.79);
        lauf(&mut p, 1.0, &mut l, &mut r);
        p.note_aus(60);
        lauf(&mut p, 1.5, &mut l, &mut r);
        let x = lufs(&l, &r);
        println!("MESS sylphe_quellen source {name:<7} default level {x:+.1} LUFS, peak {:+.1} dBFS", db(spitze(&l).max(spitze(&r))));
        lu.push(x);
    }
    let (lo, hi) = (lu.iter().cloned().fold(f64::MAX, f64::min), lu.iter().cloned().fold(f64::MIN, f64::max));
    assert!(hi - lo <= 3.0, "sources span {:.1} dB at the default settings (file {:.1}, vowels {:.1}, noise {:.1} LUFS)", hi - lo, lu[0], lu[1], lu[2]);
    assert!((-29.0..=-26.0).contains(&lu[0]), "default level {:.1} LUFS is not near -27.7", lu[0]);
}
