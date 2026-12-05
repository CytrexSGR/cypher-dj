//! Percussion recipes follow the played note (card t_58f96100 point 9): knob "Key follow" 0..1, start position 0.
//! Tune frequency = base * (1 - f + f * note.hz / 261.63), so at f = 0 the sound is the old one bit for bit and at f = 1
//! note 72 sits one octave above note 60 (note 60 = 261.63 Hz = the base).
//!
//!  * `start_ist_der_alte_klang`: the fingerprint of the fixed play script of `render_hilfe` at the graph's own start position
//!    (Key follow = 0) equals the fingerprint of the graph before the knob existed (captured from the commit before),
//!  * `bei_null_ist_die_note_ohne_wirkung`: at f = 0 note 60 and note 72 render the same samples,
//!  * `bei_eins_liegt_note_72_eine_oktave_ueber_note_60`: at f = 1 the spectrum of note 72 is the spectrum of note 60 stretched by 2.
mod render_hilfe;
use render_hilfe::*;

/// (graph file, number of the Key follow knob, fingerprint of the old graph at its start position)
const GRAPHEN: [(&str, usize, u64); 4] = [
    ("recipes/percussion-tom.json", 6, 0x4edb799ccadc4ba1),
    ("recipes/percussion-conga.json", 5, 0x530da62d5807b981),
    ("recipes/percussion-metallic.json", 5, 0xb3e00328514ac601),
    ("recipes/percussion-rim.json", 5, 0x015a0e2dcbd64de3),
];

fn graph(datei: &str) -> String {
    graphen().into_iter().find(|(n, _)| n == datei).unwrap_or_else(|| panic!("{datei}")).1
}

/// one strike of `note` (velocity 0.8, 0.6 s held), 1.5 s in all, with Key follow at `f`; mono mix
fn schlag(datei: &str, nr: usize, f: f32, note: u8) -> Vec<f32> {
    let mut p = lade(&graph(datei)).unwrap();
    p.setze_regler(nr, f);
    p.setze_takt(0.0, 2.0 / SR as f64);
    let mut y = Vec::new();
    p.note_an(note, 0.8);
    for i in 0..(1.5 * SR) as usize {
        if i == (0.6 * SR) as usize { p.note_aus(note); }
        let (l, r) = p.sample_stereo();
        y.push((l + r) * 0.5);
    }
    y
}

/// Output trims that the loudness rule (recipe PEGEL in `build_recipes.py`) set after the old fingerprints were taken:
/// (graph, the trim the fingerprint was taken at). A trim is a pure gain change of the graph, not of the engine, so the pin
/// puts it back and keeps proving that the Key follow knob at 0 leaves the sound as it was.
const ALTE_PEGEL: &[(&str, f64)] = &[
    ("recipes/percussion-tom.json", 1.209),
    ("recipes/percussion-conga.json", 1.5135),
    ("recipes/percussion-metallic.json", 0.7857),
    ("recipes/percussion-rim.json", 2.1824),
];

fn graph_mit_altem_pegel(datei: &str) -> String {
    let mut g: serde_json::Value = serde_json::from_str(&graph(datei)).unwrap();
    if let Some((_, b)) = ALTE_PEGEL.iter().find(|(n, _)| *n == datei) {
        for k in g["knoten"].as_array_mut().unwrap() {
            if matches!(k["id"].as_str(), Some("pegel_l" | "pegel_r")) {
                k["b"] = serde_json::json!(b);
            }
        }
    }
    serde_json::to_string(&g).unwrap()
}

#[test]
fn start_ist_der_alte_klang() {
    for (datei, nr, alt) in GRAPHEN {
        let mut p = lade(&graph_mit_altem_pegel(datei)).unwrap();
        assert_eq!(p.regler_vorgaben()[nr - 1], 0.0, "{datei}: Key follow starts at 0");
        let h = fingerabdruck(&spiele(&mut p, None));
        println!("PIN {datei} {h:#018x}");
        assert_eq!(h, alt, "{datei}: the start position is not the old sound");
    }
}

#[test]
fn bei_null_ist_die_note_ohne_wirkung() {
    for (datei, nr, _) in GRAPHEN {
        assert_eq!(schlag(datei, nr, 0.0, 60), schlag(datei, nr, 0.0, 72), "{datei}");
    }
}

/// Power spectrum of `x[von..bis]` (Hann), bins of 48000 / n Hz, summed over the strike's window.
fn spektrum(x: &[f32], von: usize, bis: usize) -> Vec<f64> {
    use realfft::RealFftPlanner;
    let n = (bis - von).next_power_of_two() / 2;
    let mut plan = RealFftPlanner::<f32>::new();
    let r2c = plan.plan_fft_forward(n);
    let mut ein: Vec<f32> = (0..n).map(|i| x[von + i] * (0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / n as f32).cos())).collect();
    let mut aus = r2c.make_output_vec();
    r2c.process(&mut ein, &mut aus).unwrap();
    aus.iter().map(|c| c.norm_sqr() as f64).collect()
}

/// Log-magnitude (dB below the peak, floor -60) of a power spectrum at frequency `f`, linearly interpolated between bins.
fn pegel_db(s: &[f64], bin: f64, f: f64, spitze: f64) -> f64 {
    let pos = f / bin;
    let k = pos.floor() as usize;
    if k + 1 >= s.len() { return -60.0; }
    let p = s[k] * (1.0 - (pos - k as f64)) + s[k + 1] * (pos - k as f64);
    (10.0 * (p / spitze).max(1e-6).log10()).max(-60.0)
}

/// The factor `s` (1.5 .. 2.7) by which the spectrum of `b` is `a` stretched along the frequency axis: the one under which the two
/// log spectra (40 Hz .. 6 kHz, log-spaced grid) correlate best. An octave is s = 2.
fn dehnung(a: &[f64], b: &[f64], bin: f64) -> f64 {
    let (sa, sb) = (a.iter().cloned().fold(0.0, f64::max), b.iter().cloned().fold(0.0, f64::max));
    let gitter: Vec<f64> = (0..400).map(|i| 40.0 * (6000.0f64 / 40.0).powf(i as f64 / 399.0)).collect();
    let x: Vec<f64> = gitter.iter().map(|f| pegel_db(a, bin, *f, sa)).collect();
    let (mut beste, mut bestes_r) = (0.0, f64::MIN);
    for i in 0..=240 {
        let s = 1.5 + 0.005 * i as f64;
        let y: Vec<f64> = gitter.iter().map(|f| pegel_db(b, bin, f * s, sb)).collect();
        let (mx, my) = (x.iter().sum::<f64>() / x.len() as f64, y.iter().sum::<f64>() / y.len() as f64);
        let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
        for (u, v) in x.iter().zip(&y) { sxy += (u - mx) * (v - my); sxx += (u - mx).powi(2); syy += (v - my).powi(2); }
        let r = sxy / (sxx * syy).sqrt();
        if r > bestes_r { bestes_r = r; beste = s; }
    }
    println!("    best stretch {beste:.3} (correlation {bestes_r:.3})");
    beste
}

#[test]
fn bei_eins_liegt_note_72_eine_oktave_ueber_note_60() {
    for (datei, nr, _) in GRAPHEN {
        let a = schlag(datei, nr, 1.0, 60);
        let b = schlag(datei, nr, 1.0, 72);
        let (von, bis) = ((0.005 * SR) as usize, (0.4 * SR) as usize);
        let n = (bis - von).next_power_of_two() / 2;
        let bin = SR as f64 / n as f64;
        let s = dehnung(&spektrum(&a, von, bis), &spektrum(&b, von, bis), bin);
        println!("MESS {datei}: the spectrum of note 72 is the one of note 60 stretched by {s:.3}");
        assert!((s - 2.0).abs() < 0.03, "{datei}: stretch {s}");
    }
}
