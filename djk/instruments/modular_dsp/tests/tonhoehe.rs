//! `tonhoehe` (type 62): pitch accuracy within +-3 cent, unity as a pure delay, no clicks with the de-glitch splice on a 10 ms window,
//! guards, a shimmer loop through a `leitung`, and the cost per instance.
use baukasten_dsp::tonhoehe::Tonhoehe;
use baukasten_dsp::uebersetze;

const SR: f32 = 48_000.0;

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> {
    (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect()
}

fn lauf(t: &mut Tonhoehe, x: &[f32], st: f32, cent: f32, fenster: f32) -> Vec<f32> {
    x.iter().map(|&v| t.prozess(v, st, cent, fenster, 1.0)).collect()
}

/// Dominant frequency of `y[von..von + n]`: Hann-windowed single-bin scan around `mitte` (+-`halb` Hz, 0.02 Hz steps), parabolic refinement
fn frequenz(y: &[f32], von: usize, mitte: f64, halb: f64) -> f64 {
    let n = 48_000;
    let seg: Vec<f64> = (0..n).map(|i| y[von + i] as f64 * (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos())).collect();
    let schritt = 0.02;
    let k = (2.0 * halb / schritt) as usize;
    let mag: Vec<f64> = (0..=k).map(|j| {
        let f = mitte - halb + j as f64 * schritt;
        let w = std::f64::consts::TAU * f / SR as f64;
        let (mut re, mut im) = (0.0, 0.0);
        for (i, v) in seg.iter().enumerate() { re += v * (w * i as f64).cos(); im += v * (w * i as f64).sin(); }
        re * re + im * im
    }).collect();
    let m = (0..mag.len()).max_by(|a, b| mag[*a].total_cmp(&mag[*b])).unwrap();
    assert!(m > 0 && m < k, "peak at the edge of the scan");
    let (a, b, c) = (mag[m - 1].ln(), mag[m].ln(), mag[m + 1].ln());
    mitte - halb + (m as f64 + 0.5 * (a - c) / (a - 2.0 * b + c)) * schritt
}

fn cent(ist: f64, soll: f64) -> f64 { 1200.0 * (ist / soll).log2() }

#[test]
fn sinus_landet_auf_drei_cent() {
    for (koepfe, deglitch) in [(2, false), (2, true), (4, true)] {
        // without the splice choice the output pitch is only exact when the window holds whole cycles of the input (a splice then adds
        // no phase step): 1000 Hz in a 50 ms window. Four heads need the splice choice always (their offsets are a quarter window). With it the accuracy holds for any input pitch: 997 Hz.
        let f0 = if deglitch { 997.0 } else { 1000.0 };
        for (st, c) in [(7.0f32, 0.0f32), (12.0, 0.0), (-12.0, 0.0), (0.5, 0.0), (0.0, 30.0), (-5.0, -20.0)] {
            let x = sinus(f0, 96_000, 0.5);
            let mut t = Tonhoehe::neu(koepfe, deglitch, SR);
            let y = lauf(&mut t, &x, st, c, 50.0);
            let soll = f0 * ((st as f64 + c as f64 / 100.0) / 12.0).exp2();
            let ist = frequenz(&y, 30_000, soll, 10.0);
            let fehler = cent(ist, soll);
            println!("MESS koepfe {koepfe} deglitch {deglitch} st {st} cent {c}: {ist:.2} Hz, soll {soll:.2}, Fehler {fehler:+.3} cent");
            assert!(fehler.abs() <= 3.0, "koepfe {koepfe} deglitch {deglitch} st {st}: {fehler:+.2} cent");
        }
    }
}

#[test]
fn einklang_ist_nur_eine_verzoegerung() {
    let x: Vec<f32> = (0..20_000).map(|i| ((i * 7919) % 2001) as f32 / 1000.0 - 1.0).map(|v| v * 0.5).collect();
    let mut t = Tonhoehe::neu(2, true, SR);
    let y = lauf(&mut t, &x, 0.0, 0.0, 50.0);
    let d = 1200; // 25 ms at 48 kHz = half the 50 ms window
    for i in 0..x.len() {
        let soll = if i >= d { x[i - d] } else { 0.0 };
        assert!((y[i] - soll).abs() <= 1e-6, "sample {i}: {} vs {}", y[i], soll);
    }
    assert_eq!(Tonhoehe::latenz(50.0, SR), 1200.0);
}

fn groesster_sprung(y: &[f32], von: usize) -> f32 {
    y[von..].windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
}

#[test]
fn keine_klicks_auf_zehn_millisekunden_mit_deglitch() {
    for (f0, st) in [(220.0, 7.0f32), (330.0, -5.0), (150.0, 12.0)] {
        let x = sinus(f0, 48_000, 0.5);
        let soll_f = f0 * (st as f64 / 12.0).exp2();
        let bezug = 0.5 * std::f64::consts::TAU * soll_f / SR as f64; // largest step of the ideal shifted sine
        let mut aus = Tonhoehe::neu(2, false, SR);
        let mut an = Tonhoehe::neu(2, true, SR);
        let (ja, jb) = (groesster_sprung(&lauf(&mut aus, &x, st, 0.0, 10.0), 12_000), groesster_sprung(&lauf(&mut an, &x, st, 0.0, 10.0), 12_000));
        println!("MESS Sprung f0 {f0} st {st}: bezug {bezug:.4}, ohne deglitch {ja:.4}, mit {jb:.4}");
        assert!((jb as f64) <= bezug * 1.5, "f0 {f0} st {st}: {jb} vs reference {bezug}");
        assert!(jb <= ja * 1.05, "de-glitch must not be worse: {jb} vs {ja}");
    }
}

#[test]
fn nicht_endliches_und_grenzen() {
    let mut t = Tonhoehe::neu(4, true, SR);
    for i in 0..30_000 {
        let x = match i % 5000 { 0 => f32::NAN, 1 => f32::INFINITY, _ => 0.3 };
        let y = t.prozess(x, f32::NAN, f32::INFINITY, f32::NAN, f32::NAN);
        assert!(y.is_finite() && y.abs() <= 4.0 + 1e-3, "sample {i}: {y}");
    }
    for _ in 0..3000 { // out-of-range controls clamp, no panic, no NaN
        let y = t.prozess(1.0, 1e9, -1e9, 1e9, 9.0);
        assert!(y.is_finite());
    }
}

fn shimmer(fb: f32, fest: bool) -> String {
    let _ = fest;
    format!(r#"{{"format":"baukasten/2","name":"shimmer","stimmen":1,"knoten":[
        {{"id":"e","art":"eingang"}},{{"id":"s","art":"add"}},{{"id":"h","art":"hall","mix":1,"decay":4}},
        {{"id":"t","art":"tonhoehe","st":12,"fenster":80,"koepfe":4,"deglitch":1}},{{"id":"g","art":"mul","b":{fb}}},
        {{"id":"d","art":"leitung","zeit":1}},{{"id":"o","art":"ausgang"}}],
      "kanten":[{{"von":"e.l","nach":"s.a"}},{{"von":"d.aus","nach":"s.b"}},{{"von":"s.aus","nach":"h.x"}},{{"von":"h.l","nach":"t.x"}},
        {{"von":"t.aus","nach":"g.a"}},{{"von":"g.aus","nach":"d.x"}},{{"von":"h.l","nach":"o.l"}},{{"von":"t.aus","nach":"o.r"}}]}}"#)
}

#[test]
fn shimmer_schleife_ueber_eine_leitung() {
    // below 1 the loop dies away, a feedback of 1.2 stays bounded by the guard of the leitung
    for (fb, grenze) in [(0.6f32, 1.0f32), (1.2, 8.0)] {
        let mut p = uebersetze(&shimmer(fb, false), SR).unwrap_or_else(|e| panic!("{e}"));
        let mut spitze = 0.0f32;
        let mut ende = 0.0f32;
        for i in 0..SR as usize * 6 {
            p.setze_eingang(if i < 48 { 0.5 } else { 0.0 }, 0.0);
            let (l, r) = p.sample_stereo();
            assert!(l.is_finite() && r.is_finite(), "fb {fb} sample {i}");
            spitze = spitze.max(l.abs().max(r.abs()));
            if i > SR as usize * 5 { ende = ende.max(r.abs()) }
        }
        println!("MESS shimmer fb {fb}: Spitze {spitze:.3}, letzte Sekunde {ende:.5}");
        assert!(spitze <= grenze, "fb {fb}: {spitze}");
        if fb < 1.0 { assert!(ende < 0.05, "fb {fb} should decay: {ende}") } else { assert!(ende > 0.0) }
    }
}

#[test]
fn kosten_je_instanz() {
    for (koepfe, deglitch) in [(2usize, false), (2, true), (4, true)] {
        let mut t = Tonhoehe::neu(koepfe, deglitch, SR);
        let x = sinus(440.0, 48_000, 0.4);
        let a = std::time::Instant::now();
        let mut s = 0.0f32;
        for _ in 0..4 {
            for &v in &x { s += t.prozess(v, 7.0, 0.0, 50.0, 1.0) }
        }
        let ns = a.elapsed().as_nanos() as f64 / (4.0 * x.len() as f64);
        println!("MESS Kosten koepfe {koepfe} deglitch {deglitch}: {ns:.0} ns/sample = {:.3} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}
