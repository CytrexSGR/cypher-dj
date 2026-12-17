//! `stromsvf`: state-variable filter with current-controlled integrators (spec 6.1 rows 1 and 2).
//!   1. cutoff curve: the self-oscillation frequency at the 12 support points of the table [D1] (zero crossings over 1 s, +-3 %),
//!      `eckfrequenz` returns the table at the points and is monotonic between them, `kurve` blends to the reference curve in ln f.
//!   2. `kurve` 0, `os` 1, r = 0 (d = 2): same signal as a TPT reference written below to < -120 dBFS on a sweep.
//!   3. resonance: 60 Hz level through the low-pass falls at most 3 dB over r = 0..1; self-oscillation from an impulse for r >= 0.95
//!      and none up to r = 0.80 (r = 0.85 and 0.90 only reported: d(0.85) = 0 is exactly neutral).
//!   4. damping table [D16] and the limiter (peak of the self-oscillation within 0.8..1.3 x v_k).
//!   5. robustness (jumping controls, finite and bounded) and the 10 ms blend between low-pass and band-pass.
//! Run: cargo test -p baukasten_dsp --test stromsvf -- --nocapture
mod pruefstand_common;
use baukasten_dsp::stromsvf::{daempfung, eckfrequenz, StromSvf, STUETZEN, VK};
use baukasten_dsp::{uebersetze, Programm};
use pruefstand_common::{db, zeile};

const SR: f32 = 48_000.0;

fn neu(kurve: f32, os: usize) -> StromSvf {
    let mut f = StromSvf::neu(SR);
    f.setze(kurve, os);
    f
}

/// Amplitude of the component at `hz` in `x` (Goertzel, rectangular window, whole window).
fn goertzel(x: &[f32], hz: f64) -> f64 {
    let w = 2.0 * std::f64::consts::PI * hz / SR as f64;
    let (c, s) = (w.cos(), w.sin());
    let (mut re, mut im, mut cr, mut ci) = (0.0f64, 0.0f64, 1.0f64, 0.0f64);
    for v in x {
        re += *v as f64 * cr;
        im += *v as f64 * ci;
        (cr, ci) = (cr * c - ci * s, cr * s + ci * c);
    }
    2.0 * (re * re + im * im).sqrt() / x.len() as f64
}

fn rms(x: &[f32]) -> f64 {
    (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
}

/// Runs the filter with an impulse of amplitude `kick` at sample 0 and zeros after, `n` samples of (tp, bp).
fn impuls(f: &mut StromSvf, pos: f32, reso: f32, kick: f32, n: usize) -> (Vec<f32>, Vec<f32>) {
    let (mut t, mut b) = (Vec::with_capacity(n), Vec::with_capacity(n));
    for i in 0..n {
        let (tp, bp) = f.schritt(if i == 0 { kick } else { 0.0 }, pos, reso);
        t.push(tp);
        b.push(bp);
    }
    (t, b)
}

/// Frequency of `x` from rising zero crossings (linear interpolation of the crossing instants) over the whole slice.
fn nulldurchgaenge_hz(x: &[f32]) -> f64 {
    let mut zeiten = Vec::new();
    for i in 1..x.len() {
        if x[i - 1] < 0.0 && x[i] >= 0.0 {
            zeiten.push(i as f64 - 1.0 + (-x[i - 1] as f64) / (x[i] as f64 - x[i - 1] as f64));
        }
    }
    assert!(zeiten.len() >= 3, "too few zero crossings: {}", zeiten.len());
    (zeiten.len() - 1) as f64 / ((zeiten[zeiten.len() - 1] - zeiten[0]) / SR as f64)
}

// ---------------------------------------------------------------- 1. cutoff curve

#[test]
fn eckfrequenz_gibt_die_tabelle_und_ist_monoton() {
    assert_eq!(STUETZEN.len(), 12);
    for (p, hz) in STUETZEN {
        let e = eckfrequenz(p, 1.0);
        assert!((e / hz - 1.0).abs() < 1e-9, "table point {p}: {e} vs {hz}");
        let r = eckfrequenz(p, 0.0);
        assert!((r / (20.0 * 800f64.powf(p)) - 1.0).abs() < 1e-9, "reference curve at {p}: {r}");
    }
    for kurve in [0.0, 0.5, 1.0] {
        let mut letzter = 0.0;
        for i in 0..=1000 {
            let e = eckfrequenz(i as f64 / 1000.0, kurve);
            assert!(e > letzter, "kurve {kurve}: not monotonic at {i}: {e} <= {letzter}");
            letzter = e;
        }
    }
    // blend in ln f: at kurve 0.5 the geometric mean of both curves
    let m = eckfrequenz(0.5, 0.5);
    let soll = (eckfrequenz(0.5, 0.0) * eckfrequenz(0.5, 1.0)).sqrt();
    assert!((m / soll - 1.0).abs() < 1e-9, "blend {m} vs {soll}");
    // out-of-range input never gives NaN
    for p in [-1.0, 2.0, f64::NAN] {
        assert!(eckfrequenz(p, 1.0).is_finite());
    }
}

/// Self-oscillation frequency against the table at the 12 support points (r = 1). A kick of 0.1 at 20 Hz needs about 0.5 s to
/// build up (the growth rate is proportional to the corner frequency), so the settling time is 1.5 s here, not 0.5 s.
#[test]
fn selbstoszillation_folgt_der_tabelle() {
    for os in [1usize, 2, 4] {
        for (p, hz) in STUETZEN {
            let mut f = neu(1.0, os);
            let (tp, _) = impuls(&mut f, p as f32, 1.0, 0.1, (2.5 * SR) as usize);
            let fenster = &tp[(1.5 * SR) as usize..];
            let gemessen = nulldurchgaenge_hz(fenster);
            let fehler = gemessen / hz - 1.0;
            zeile("stromsvf", &format!("self-oscillation pos {p} os {os}"), &format!("{hz} Hz +-3 %"), &format!("{gemessen:.1} Hz"),
                if fehler.abs() <= 0.03 { "PASS" } else { "FAIL" });
            assert!(fehler.abs() <= 0.03, "os {os} pos {p}: {gemessen} Hz vs table {hz} Hz");
        }
    }
}

// ---------------------------------------------------------------- 2. reference

/// TPT state-variable filter (same structure as `svf`'s stage: Zavalishin, ic1/ic2), damping k fixed at 2 (d(0) = 2), the corner
/// frequency 20 * 800^pos. `svf` itself maps `reso` 0 to k = sqrt(2), not 2, so the reference is written here instead of using it.
struct Referenz {
    ic1: f64,
    ic2: f64,
}

impl Referenz {
    fn schritt(&mut self, x: f32, pos: f32) -> (f32, f32) {
        let fc = 20.0 * 800f64.powf(pos as f64);
        let g = (std::f64::consts::PI * fc / SR as f64).tan();
        let k = 2.0;
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        let a3 = g * a2;
        let v3 = x as f64 - self.ic2;
        let v1 = a1 * self.ic1 + a2 * v3;
        let v2 = self.ic2 + a2 * self.ic1 + a3 * v3;
        self.ic1 = 2.0 * v1 - self.ic1;
        self.ic2 = 2.0 * v2 - self.ic2;
        (v2 as f32, v1 as f32)
    }
}

#[test]
fn kurve_null_gleicht_dem_tpt_referenzfilter() {
    let n = 2 * SR as usize;
    let mut f = neu(0.0, 1);
    let mut r = Referenz { ic1: 0.0, ic2: 0.0 };
    let (mut phase, mut diff_max, mut pegel_max) = (0.0f64, 0.0f64, 0.0f64);
    for i in 0..n {
        let t = i as f64 / n as f64;
        let hz = 20.0 * 500f64.powf(t); // log sweep 20 Hz .. 10 kHz
        phase += 2.0 * std::f64::consts::PI * hz / SR as f64;
        let x = (0.5 * phase.sin()) as f32;
        let pos = (0.1 + 0.8 * t) as f32; // the corner moves as well
        let (tp, bp) = f.schritt(x, pos, 0.0);
        let (rt, rb) = r.schritt(x, pos);
        diff_max = diff_max.max((tp - rt).abs() as f64).max((bp - rb).abs() as f64);
        pegel_max = pegel_max.max(rt.abs() as f64);
    }
    let dbfs = db(diff_max);
    zeile("stromsvf", "kurve 0 vs TPT reference (sweep)", "< -120 dBFS", &format!("{dbfs:.1} dBFS (signal peak {pegel_max:.2})"),
        if dbfs < -120.0 { "PASS" } else { "FAIL" });
    assert!(dbfs < -120.0, "difference to the reference {dbfs} dBFS");
    assert!(pegel_max > 0.1, "the sweep must actually pass the filter");
}

// ---------------------------------------------------------------- 3. resonance

/// Low-pass, pos 0.5 (961 Hz): the 60 Hz level, 2 s window after 2 s settling, for r = 0, 0.1 .. 1.0.
#[test]
fn resonanz_senkt_den_bass_nicht() {
    let w = 2.0 * std::f64::consts::PI * 60.0 / SR as f64;
    let pegel = |reso: f32, os: usize| -> f64 {
        let mut f = neu(1.0, os);
        let (mut tp, n0) = (Vec::new(), (2.0 * SR) as usize);
        for i in 0..(4.0 * SR) as usize {
            let x = (0.1 * (w * i as f64).sin()) as f32;
            let (t, _) = f.schritt(x, 0.5, reso);
            if i >= n0 {
                tp.push(t);
            }
        }
        goertzel(&tp, 60.0)
    };
    for os in [1usize, 4] {
        let bezug = pegel(0.0, os);
        assert!(bezug > 0.09 && bezug < 0.11, "os {os}: 60 Hz through the open low-pass at r = 0: {bezug}");
        for i in 1..=10 {
            let r = i as f32 / 10.0;
            let d = db(pegel(r, os) / bezug);
            zeile("stromsvf", &format!("60 Hz level r {r} os {os}"), ">= -3 dB", &format!("{d:.2} dB"), if d >= -3.0 { "PASS" } else { "FAIL" });
            assert!(d >= -3.0, "os {os} r {r}: 60 Hz level {d} dB re r = 0");
        }
    }
}

/// Whole graph: synth-mono at the knobs of the preset `mono-current-full-reso` (family switch 1, knob values as the studio applies them:
/// every other knob at its `vorgabe`, so the Out drive stands at half and the clamp and the post saturator are in the path), a bass line
/// F1 F2 F1 C2. Energy of the band 20..150 Hz (1 Hz bins) with the resonance at 0.92 against the resonance at 0: must stay within 1 dB.
/// The filter alone loses nothing there (its low-pass has gain 1 at DC for every damping); the loss came from the resonance peak
/// (+13 dB at 400 Hz and up, peaks at 3 x the input) driving the clamp drive and the saturator behind it, which squashed the bass. The
/// limiter `VK` bounds that peak.
#[test]
fn resonanz_senkt_den_bass_im_graph_nicht() {
    use baukasten_dsp::REGLER;
    const GRAPH: &str = include_str!("../demos/synth-mono.json");
    let band_db = |reso: f32| -> f64 {
        let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
        let v = p.regler_vorgaben();
        for nr in 1..=REGLER {
            p.setze_regler(nr, v[nr - 1]);
        }
        // preset mono-current-full-reso (knob2 = reso)
        for (n, w) in [(1, 0.3), (2, reso), (3, 0.4762), (4, 0.5), (8, 0.1), (9, 0.2), (14, 0.5), (20, 0.6711), (21, 0.353), (64, 1.0)] {
            p.setze_regler(n, w);
        }
        let mut y = Vec::new();
        for n in [29u8, 41, 29, 36] {
            p.note_an(n, 0.9);
            for _ in 0..(0.8 * SR) as usize { y.push(p.sample_stereo().0); }
            p.note_aus(n);
            for _ in 0..(0.2 * SR) as usize { y.push(p.sample_stereo().0); }
        }
        let e: f64 = (20..150).map(|hz| goertzel(&y, hz as f64).powi(2)).sum();
        10.0 * e.max(1e-30).log10()
    };
    let bezug = band_db(0.0);
    let d = band_db(0.92) - bezug;
    zeile("stromsvf", "graph bass band 20..150 Hz, r 0.92 vs 0", ">= -1 dB", &format!("{d:.2} dB"), if d >= -1.0 { "PASS" } else { "FAIL" });
    assert!(d >= -1.0, "band 20..150 Hz with the resonance at 0.92: {d} dB re r = 0");
}

/// Self-oscillation from one impulse: windows 1.0..1.5 s and 1.5..2.0 s after the kick, RMS level of `bp` (the ring sits a few Hz off
/// the table value, so a Goertzel bin at 961 Hz would read leakage, not level).
#[test]
fn selbstoszillation_schwelle_aus_dem_impuls() {
    for os in [1usize, 2, 4] {
        for r in [0.5f32, 0.8, 0.85, 0.9, 0.95, 1.0] {
            let mut f = neu(1.0, os);
            let (_, bp) = impuls(&mut f, 0.5, r, 0.1, (2.0 * SR) as usize);
            let (a, b) = (&bp[SR as usize..(1.5 * SR) as usize], &bp[(1.5 * SR) as usize..]);
            let (la, lb) = (db(rms(a)), db(rms(b)));
            let trend = lb - la;
            let urteil = if r <= 0.8 {
                if la < -90.0 && lb < -90.0 { "PASS" } else { "FAIL" }
            } else if r >= 0.95 {
                if la > -40.0 && lb > -40.0 && trend > -1.0 { "PASS" } else { "FAIL" }
            } else {
                "OWN"
            };
            zeile("stromsvf", &format!("impulse ring r {r} os {os}"), "r<=0.8 below -90 dBFS, r>=0.95 above -40 dBFS, trend > -1 dB",
                &format!("{la:.1} dBFS, {lb:.1} dBFS, trend {trend:+.2} dB"), urteil);
            assert_ne!(urteil, "FAIL", "os {os} r {r}: levels {la} / {lb} dBFS");
        }
    }
}

// ---------------------------------------------------------------- 4. damping table and limiter

#[test]
fn daempfungstabelle_und_begrenzer() {
    for (r, d) in [(0.0, 2.0), (0.25, 1.41), (0.5, 0.82), (0.75, 0.235), (0.85, 0.0), (1.0, -0.35)] {
        assert!((daempfung(r) - d).abs() < 1e-12, "d({r}) = {} vs {d}", daempfung(r));
    }
    let mitte = daempfung(0.625);
    assert!((mitte - (0.82 + 0.235) / 2.0).abs() < 1e-12, "linear between the points: {mitte}");
    assert_eq!(daempfung(-1.0), 2.0);
    assert_eq!(daempfung(2.0), -0.35);
    assert_eq!(daempfung(f64::NAN), 2.0);
    for os in [1usize, 2, 4] {
        let mut f = neu(1.0, os);
        let (_, bp) = impuls(&mut f, 0.5, 1.0, 0.1, (2.0 * SR) as usize);
        let spitze = bp[SR as usize..].iter().fold(0.0f32, |m, v| m.max(v.abs())) as f64;
        zeile("stromsvf", &format!("limiter peak os {os}"), "0.8..1.3 x v_k", &format!("{spitze:.3} x v_k"),
            if (0.8 * VK..=1.3 * VK).contains(&spitze) { "PASS" } else { "FAIL" });
        assert!((0.8 * VK..=1.3 * VK).contains(&spitze), "os {os}: self-oscillation peak {spitze}");
    }
}

// ---------------------------------------------------------------- 5. robustness and the mode blend

#[test]
fn springende_regler_bleiben_endlich_und_begrenzt() {
    for os in [1usize, 2, 4] {
        let mut f = neu(1.0, os);
        let (mut z, mut spitze) = (1u32, 0.0f32);
        for i in 0..(10.0 * SR) as usize {
            z = z.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let x = ((z >> 8) as f32 / 8_388_608.0 - 1.0) * 0.8;
            let oben = (i / 64) % 2 == 0;
            let (p, r) = (if oben { 1.0 } else { 0.0 }, if (i / 128) % 2 == 0 { 1.0 } else { 0.0 });
            let (tp, bp) = f.schritt(x, p, r);
            assert!(tp.is_finite() && bp.is_finite(), "os {os}: non-finite at sample {i}");
            spitze = spitze.max(tp.abs()).max(bp.abs());
        }
        assert!(spitze < 4.0, "os {os}: peak {spitze}");
    }
    // junk input never poisons the state
    let mut f = neu(1.0, 4);
    for x in [f32::NAN, f32::INFINITY, -f32::INFINITY, 1e30] {
        f.schritt(x, 0.5, 1.0);
    }
    let (t, b) = f.schritt(0.0, f32::NAN, f32::NAN);
    assert!(t.is_finite() && b.is_finite());
}

/// `mische` is the mode output: low-pass at 0, band-pass at 1, switching by a 10 ms linear blend.
#[test]
fn modus_mischung_ohne_knacken() {
    let mut f = neu(1.0, 1);
    let w = 2.0 * std::f64::consts::PI * 1000.0 / SR as f64;
    let (mut aus, mut tps, mut bps) = (Vec::new(), Vec::new(), Vec::new());
    let umschalt = 9600usize;
    for i in 0..19_200usize {
        let (tp, bp) = f.schritt((0.5 * (w * i as f64).sin()) as f32, 0.5, 0.0);
        let modus = if i < umschalt { 0.0 } else { 1.0 };
        aus.push(f.mische(modus, tp, bp));
        tps.push(tp);
        bps.push(bp);
    }
    assert_eq!(aus[umschalt - 1], tps[umschalt - 1], "before the switch: the low-pass");
    assert_eq!(aus[umschalt + 600], bps[umschalt + 600], "after the blend: the band-pass");
    // the blend is linear and ends after 10 ms (480 samples)
    let anteil = |i: usize| (aus[i] - tps[i]) as f64 / (bps[i] - tps[i]) as f64;
    assert!(anteil(umschalt + 240) > 0.45 && anteil(umschalt + 240) < 0.55, "half way: {}", anteil(umschalt + 240));
    // no click: the largest step in the blend is not larger than the signals' own steps plus the blend's share of their difference
    let schritt = |v: &[f32], a: usize, b: usize| (a + 1..b).map(|i| (v[i] - v[i - 1]).abs()).fold(0.0f32, f32::max);
    let (a, b) = (umschalt - 50, umschalt + 600);
    let hart = (bps[umschalt] - tps[umschalt]).abs();
    let erlaubt = 1.5 * (schritt(&tps, a, b).max(schritt(&bps, a, b)) + hart / 480.0);
    let wirklich = schritt(&aus, a, b);
    zeile("stromsvf", "mode blend click", "no step beyond the signals' own", &format!("{wirklich:.4} vs allowed {erlaubt:.4} (hard switch {hart:.3})"),
        if wirklich <= erlaubt { "PASS" } else { "FAIL" });
    assert!(hart > 0.05, "the test must be able to see a hard switch: {hart}");
    assert!(wirklich <= erlaubt, "step {wirklich} > {erlaubt}");
    // starting with modus 1: no blend from 0
    let mut g = neu(1.0, 1);
    let (tp, bp) = g.schritt(0.5, 0.5, 0.0);
    assert_eq!(g.mische(1.0, tp, bp), bp);
}

/// The same through the graph: the `modus` input of the node, a knob jumping from 0 to 1, no step larger than the signal's own.
#[test]
fn graph_modus_eingang_blendet() {
    let g = r#"{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"sinus"},
      {"id":"f","art":"stromsvf","pos":0.5,"reso":0,"os":1},{"id":"k","art":"regler","nr":3,"min":0,"max":1,"vorgabe":0},{"id":"o","art":"ausgang"}],
      "kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"f.x"},{"von":"k.aus","nach":"f.modus"},{"von":"f.aus","nach":"o.x"}]}"#;
    let lauf = |umschalten: bool| -> Vec<f32> {
        let mut p: Programm = uebersetze(g, SR).unwrap_or_else(|e| panic!("{e}"));
        p.setze_regler(3, 0.0);
        p.note_an(83, 0.8); // about 1 kHz
        (0..24_000)
            .map(|i| {
                if umschalten && i == 12_000 {
                    p.setze_regler(3, 1.0);
                }
                p.sample_stereo().0
            })
            .collect()
    };
    let (still, umgeschaltet) = (lauf(false), lauf(true));
    let schritt = |v: &[f32]| (12_001..13_500).map(|i| (v[i] - v[i - 1]).abs()).fold(0.0f32, f32::max);
    let (eigen, mit) = (schritt(&still), schritt(&umgeschaltet));
    assert!(umgeschaltet[20_000..].iter().zip(&still[20_000..]).any(|(a, b)| (a - b).abs() > 0.01), "band-pass must differ from low-pass");
    assert!(mit < 2.5 * eigen + 0.01, "largest step in the blend {mit} vs the signal's own {eigen}");
}
