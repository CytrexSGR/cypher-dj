//! Sound test bench, oscillators (report 2026-11-30 section 6 last-but-one row and section 7.1): harmonic amplitudes of saw, square,
//! triangle and pulse at about 110 Hz against 1/n, 1/n (odd), 1/n^2, (2/(n pi))|sin(n pi d)|, and the alias floor of the band-limited
//! saw at 110 Hz, 1 kHz and 5 kHz at 44.1 and 48 kHz against the audibility thresholds of Valimaki et al. (JASA 132(4), 2012):
//! highest alias peak below f0 at most -64 dB, above f0 at most -41 dB re the fundamental.
//! Measured on the `Osz` of `osz.rs` (the block `saege`, `puls`, `dreieck`) and on the `wavetable` block through its JSON API.
//! Coherent sampling: the phase step is m / 2^16 with m odd, exactly representable, so the output repeats after exactly 2^16 samples,
//! a rectangular window sees pure lines and every bin that is not a multiple of m is alias energy. The frequency is therefore the
//! nearest coherent one (printed), not exactly 110 Hz.
//! Run: cargo test -p baukasten_dsp --test pruefstand_osz -- --nocapture
mod pruefstand_common;
use baukasten_dsp::osz::Osz;
use baukasten_dsp::uebersetze;
use pruefstand_common::*;

const N: usize = 65_536;

/// Nearest odd m for the frequency f at the sample rate sr.
fn koharent(f: f64, sr: f64) -> usize {
    let m = (f * N as f64 / sr).round() as usize;
    if m % 2 == 1 { m } else if f * N as f64 / sr > m as f64 { m + 1 } else { m - 1 }
}

fn betraege(mut y: Vec<f64>) -> Vec<f64> { fft(&y.drain(..).collect::<Vec<_>>()).iter().map(|c| c.norm()).collect() }

fn osz_lauf(m: usize, mut f: impl FnMut(&mut Osz, f32) -> f32) -> Vec<f64> {
    let inc = m as f32 / N as f32;
    let mut o = Osz::default();
    for _ in 0..N { f(&mut o, inc); }
    betraege((0..N).map(|_| f(&mut o, inc) as f64).collect())
}

/// Wavetable block: table `tabelle`, frequency sr m / N, one copy; left output after settling.
fn wt_lauf(werte: &str, m: usize, sr: f32) -> Vec<f64> {
    let hz = sr as f64 * m as f64 / N as f64;
    let g = format!(
        r#"{{"format":"baukasten/2","name":"wt","stimmen":1,"knoten":[{{"id":"w","art":"wavetable","hz":{hz}{werte}}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"w.l","nach":"o.l"}},{{"von":"w.r","nach":"o.r"}}]}}"#
    );
    let mut p = uebersetze(&g, sr).unwrap_or_else(|e| panic!("{e}: {g}"));
    for _ in 0..4_800 { p.sample_stereo(); }
    betraege((0..N).map(|_| p.sample_stereo().0 as f64).collect())
}

/// Harmonic level n in dB re the fundamental from the magnitudes.
fn harm(b: &[f64], m: usize, n: usize) -> f64 { db(b[n * m] / b[m]) }

fn saege_soll(n: usize) -> f64 { -db(n as f64) }
fn rechteck_soll(n: usize) -> Option<f64> { if n % 2 == 1 { Some(-db(n as f64)) } else { None } }
fn dreieck_soll(n: usize) -> Option<f64> { if n % 2 == 1 { Some(-2.0 * db(n as f64)) } else { None } }
fn puls_soll(n: usize, d: f64) -> f64 {
    let a = |n: f64| (2.0 / (n * std::f64::consts::PI)) * (n * std::f64::consts::PI * d).sin().abs();
    db(a(n as f64) / a(1.0))
}

/// Compare harmonics 1..=12 with the target; returns the largest deviation over the harmonics that the target holds (> -50 dB re
/// the fundamental) and the highest level of the harmonics the target says are absent (-inf if none).
fn vergleiche(block: &str, name: &str, f: f64, b: &[f64], m: usize, soll: impl Fn(usize) -> Option<f64>) -> (f64, f64) {
    let (mut dev, mut stoer) = (0.0f64, f64::NEG_INFINITY);
    let mut zeilen = Vec::new();
    for n in 1..=12 {
        let ist = harm(b, m, n);
        match soll(n) {
            Some(s) if s > -50.0 => {
                dev = dev.max((ist - s).abs());
                zeilen.push(format!("{n}:{ist:+.2}/{s:+.2}"));
            }
            _ => {
                stoer = stoer.max(ist);
                zeilen.push(format!("{n}:{ist:+.1}/absent"));
            }
        }
    }
    println!("# {block} {name} f={f:.2} Hz harmonics n:measured/target dB re fundamental: {}", zeilen.join(" "));
    (dev, stoer)
}

#[test]
fn harmonische_osz_bei_110_hz() {
    let sr = 48_000.0;
    let m = koharent(110.0, sr);
    let f = sr * m as f64 / N as f64;
    let saege = osz_lauf(m, |o, inc| o.saege(inc, 0.0).0);
    let (d, _) = vergleiche("osz", "saw", f, &saege, m, |n| Some(saege_soll(n)));
    zeile("osz", "saw harmonics 1..12 vs 1/n", "max dev <= 0.5 dB", &format!("max dev {d:.2} dB"), pf(d <= 0.5));
    let sq = osz_lauf(m, |o, inc| o.puls(inc, 0.5, 0.0).0);
    let (d2, st2) = vergleiche("osz", "square", f, &sq, m, rechteck_soll);
    zeile("osz", "square harmonics 1..12 vs 1/n odd", "max dev <= 0.5 dB", &format!("max dev {d2:.2} dB"), pf(d2 <= 0.5));
    zeile("osz", "square even harmonics absent", "< -60 dB re fundamental", &format!("{st2:.1} dB"), pf(st2 < -60.0));
    let tri = osz_lauf(m, |o, inc| o.dreieck(inc, 0.0).0);
    let (d3, st3) = vergleiche("osz", "triangle", f, &tri, m, dreieck_soll);
    zeile("osz", "triangle harmonics 1..12 vs 1/n^2 (odd)", "max dev <= 0.5 dB", &format!("max dev {d3:.2} dB"), pf(d3 <= 0.5));
    zeile("osz", "triangle even harmonics absent", "< -60 dB re fundamental", &format!("{st3:.1} dB"), pf(st3 < -60.0));
    for d in [0.25f64, 0.1] {
        let p = osz_lauf(m, |o, inc| o.puls(inc, d as f32, 0.0).0);
        let (dp, _) = vergleiche("osz", &format!("pulse d={d}"), f, &p, m, |n| Some(puls_soll(n, d)));
        zeile("osz", &format!("pulse d={d} harmonics vs (2/(n pi))|sin(n pi d)|"), "max dev <= 0.5 dB (harmonics > -50 dB)", &format!("max dev {dp:.2} dB"), pf(dp <= 0.5));
    }
    assert!(d <= 0.5 && d2 <= 0.5 && d3 <= 0.5, "saw {d:.2}, square {d2:.2}, triangle {d3:.2} dB");
}

#[test]
fn harmonische_wavetable_bei_110_hz() {
    let sr = 48_000.0f32;
    let m = koharent(110.0, sr as f64);
    let f = sr as f64 * m as f64 / N as f64;
    let mut ok = true;
    // table 0 saw, 1 pulse-width morph (pos 0 = square?), 2 triangle
    let saege = wt_lauf(r#","tabelle":0"#, m, sr);
    let (d, _) = vergleiche("wavetable", "saw", f, &saege, m, |n| Some(saege_soll(n)));
    zeile("wavetable", "saw harmonics 1..12 vs 1/n", "max dev <= 0.5 dB", &format!("max dev {d:.2} dB"), pf(d <= 0.5));
    ok &= d <= 0.5;
    let sq = wt_lauf(r#","tabelle":1,"pos":0"#, m, sr);
    let (d2, st2) = vergleiche("wavetable", "rechteck pos 0", f, &sq, m, rechteck_soll);
    zeile("wavetable", "rechteck pos 0 vs square 1/n odd", "max dev <= 0.5 dB", &format!("max dev {d2:.2} dB, even max {st2:.1} dB"), pf(d2 <= 0.5 && st2 < -60.0));
    ok &= d2 <= 0.5 && st2 < -60.0;
    let tri = wt_lauf(r#","tabelle":2"#, m, sr);
    let (d3, st3) = vergleiche("wavetable", "triangle", f, &tri, m, dreieck_soll);
    zeile("wavetable", "triangle harmonics 1..12 vs 1/n^2 (odd)", "max dev <= 0.5 dB", &format!("max dev {d3:.2} dB, even max {st3:.1} dB"), pf(d3 <= 0.5 && st3 < -60.0));
    ok &= d3 <= 0.5 && st3 < -60.0;
    assert!(ok, "wavetable harmonics deviate, see the PRUEFSTAND lines");
}

/// Highest alias peaks in dB re the fundamental: (below f0, above f0 and below 20 kHz, above f0 over the whole band). The
/// Valimaki thresholds are audibility limits; alias lines above 20 kHz are not audible, so the verdict uses the audible band and
/// the full band is printed as a second row.
fn alias(b: &[f64], m: usize, sr: f64) -> (f64, f64, f64) {
    let (mut unten, mut oben, mut voll) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for k in 1..=N / 2 {
        if k % m == 0 { continue; }
        let v = db(b[k] / b[m]);
        if k < m { unten = unten.max(v); } else {
            voll = voll.max(v);
            if (k as f64) * sr / N as f64 <= 20_000.0 { oben = oben.max(v); }
        }
    }
    (unten, oben, voll)
}

fn alias_pruefung(block: &str, lauf: impl Fn(usize, f32) -> Vec<f64>) -> bool {
    let mut ok = true;
    for sr in [44_100.0f32, 48_000.0] {
        for f0 in [110.0f64, 1_000.0, 5_000.0] {
            let m = koharent(f0, sr as f64);
            let f = sr as f64 * m as f64 / N as f64;
            let (u, o, v) = alias(&lauf(m, sr), m, sr as f64);
            let (pu, po) = (u < -64.0, o < -41.0);
            let tag = format!("{f:.1} Hz @ {:.1} kHz", sr / 1000.0);
            zeile(block, &format!("saw alias below f0, {tag}"), "< -64 dB re fundamental", &format!("{u:.1} dB"), pf(pu));
            zeile(block, &format!("saw alias above f0 (< 20 kHz), {tag}"), "< -41 dB re fundamental", &format!("{o:.1} dB"), pf(po));
            zeile(block, &format!("saw alias above f0 (full band incl. > 20 kHz), {tag}"), "< -41 dB re fundamental (info)", &format!("{v:.1} dB"), pf(v < -41.0));
            ok &= pu && po;
        }
    }
    ok
}

/// The table-BLEP saw holds the Valimaki thresholds (below f0 -64 dB, above f0 -41 dB re the fundamental) at 110 Hz, 1 kHz and 5 kHz
/// at 44.1 and 48 kHz (the two-point polyBLEP it replaced did not, see bericht.md).
#[test]
fn alias_boden_osz_saege() {
    // `Osz` only knows the phase step, so the sample rate only chooses m
    let ok = alias_pruefung("osz", |m, _| osz_lauf(m, |o, inc| o.saege(inc, 0.0).0));
    assert!(ok, "alias floor of the Osz saw above the Valimaki thresholds, see the PRUEFSTAND lines");
}

#[test]
fn alias_boden_wavetable_saege() {
    let ok = alias_pruefung("wavetable", |m, sr| wt_lauf(r#","tabelle":0"#, m, sr));
    assert!(ok, "alias floor of the wavetable saw above the Valimaki thresholds, see the PRUEFSTAND lines");
}
