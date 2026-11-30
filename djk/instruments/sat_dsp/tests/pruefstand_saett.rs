//! Sound test bench, saturation (report 2026-11-30 section 7.4): THD of a sine through the static curve at amplitudes A = 0.25 / 0.5 / 1 / 2 / 4
//! (`y = f(A sin)`): tanh 0.51 / 1.96 / 6.71 / 17.34 / 30.07 %; hard clip 0 / 0 / 0 / 23.29 / 35.42 %; cubic soft clip 0.23 / 0.95 / 4.17 / 19.68 / 33.51 %.
//! THD = sqrt(sum of harmonics 2..39 squared) / fundamental, coherent sampling (375 Hz at 48 kHz, 128 samples per period, 2^16 samples), plain DFT at the
//! harmonic bins. The module is driven with input peak 0.5 and `drive_db = 20 log10(2 A)`, so the curve sees A sin; output gain 0 dB, mix 1, ceiling 0 dB.
//! The `Weich` curve of the module is `1.5u - 0.5u^3` clipped at |u| = 1 (a steeper cubic than the report's x - 4/27 x^3 up to 1.5): both are printed.
//! Run: cargo test -p saett_dsp --test pruefstand_saett -- --nocapture
use saett_dsp::{Adaa1, Einstellung, Kurve, Saett};
use std::f64::consts::PI;

const FS: f64 = 48_000.0;
const PERIODE: usize = 128;
const N: usize = 65_536;
const AMPL: [f64; 5] = [0.25, 0.5, 1.0, 2.0, 4.0];

fn zeile(check: &str, soll: &str, ist: &str, urteil: &str) { println!("PRUEFSTAND|saett|{check}|{soll}|{ist}|{urteil}"); }

/// THD in percent of one period-128 signal repeated over `x` (length N, after the transient), harmonics 2..39.
fn thd(x: &[f64]) -> f64 {
    let h = |k: usize| -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        for (n, v) in x.iter().enumerate() {
            let ph = 2.0 * PI * ((k * n) % PERIODE) as f64 / PERIODE as f64;
            re += v * ph.cos();
            im -= v * ph.sin();
        }
        (re * re + im * im).sqrt()
    };
    let g = h(1);
    let rest: f64 = (2..40).map(|k| h(k).powi(2)).sum::<f64>();
    rest.sqrt() / g * 100.0
}

fn ideal(f: impl Fn(f64) -> f64, a: f64) -> f64 {
    let x: Vec<f64> = (0..N).map(|n| f(a * (2.0 * PI * (n % PERIODE) as f64 / PERIODE as f64).sin())).collect();
    thd(&x)
}

/// The report's cubic soft clip: x - (4/27) x^3 up to |x| = 1.5, flat (= 1) above.
fn weich_bericht(u: f64) -> f64 {
    let c = u.clamp(-1.5, 1.5);
    c - 4.0 / 27.0 * c * c * c
}

fn modul(kurve: Kurve, a: f64) -> f64 {
    let mut s = Saett::neu(FS);
    s.setze(&Einstellung { drive_db: 20.0 * (2.0 * a).log10(), ausgang_db: 0.0, mix: 1.0, kurve, decke_db: 0.0, knie_db: 0.0 });
    let gesamt = (0.4 * FS) as usize + N;
    let mut aus = Vec::with_capacity(gesamt);
    for blk in 0..gesamt / 128 {
        let mut l: Vec<f32> = (0..128).map(|i| (0.5 * (2.0 * PI * ((blk * 128 + i) % PERIODE) as f64 / PERIODE as f64).sin()) as f32).collect();
        let mut r = l.clone();
        s.block(&mut l, &mut r);
        aus.extend(l.iter().map(|v| *v as f64));
    }
    thd(&aus[aus.len() - N..])
}

fn adaa(a: f64) -> f64 {
    let mut s = Adaa1::default();
    let y: Vec<f64> = (0..N + 2048).map(|n| s.verarbeite(a * (2.0 * PI * (n % PERIODE) as f64 / PERIODE as f64).sin())).collect();
    thd(&y[2048..])
}

#[test]
fn thd_gegen_kennlinien_des_berichts() {
    let ziel_tanh = [0.51, 1.96, 6.71, 17.34, 30.07];
    let ziel_hart = [0.0, 0.0, 0.0, 23.29, 35.42];
    let ziel_weich = [0.23, 0.95, 4.17, 19.68, 33.51];
    // sanity check of the reference values themselves (analytic, no module)
    for (i, &a) in AMPL.iter().enumerate() {
        let t = ideal(f64::tanh, a);
        let h = ideal(|u| u.clamp(-1.0, 1.0), a);
        assert!((t - ziel_tanh[i]).abs() < 0.02, "report tanh value A={a}: {t}");
        assert!((h - ziel_hart[i]).abs() < 0.05, "report hard value A={a}: {h}"); // 39 harmonics cut the slow hard-clip tail (35.45 vs 35.42)
        let w = ideal(weich_bericht, a);
        assert!((w - ziel_weich[i]).abs() < 0.02, "report cubic value A={a}: {w}");
    }
    let mut summe = [0.0f64; 3];
    for (i, &a) in AMPL.iter().enumerate() {
        let m = modul(Kurve::Tanh, a);
        let ok = (m - ziel_tanh[i]).abs() <= 0.15 + 0.01 * ziel_tanh[i];
        zeile(&format!("THD tanh curve, A={a}"), &format!("{:.2} % (+-0.15 + 1 %)", ziel_tanh[i]), &format!("{m:.2} % ({:+.2})", m - ziel_tanh[i]), if ok { "PASS" } else { "FAIL" });
        assert!(ok, "tanh THD at A={a}: {m} vs {}", ziel_tanh[i]);
        summe[0] += (m - ziel_tanh[i]).abs();
        summe[1] += (m - ziel_hart[i]).abs();
        summe[2] += (m - ziel_weich[i]).abs();
    }
    // which of the report curves does `Kurve::Tanh` match best (sum of absolute deviations in percentage points)
    zeile("best match of Kurve::Tanh", "tanh", &format!("tanh {:.2} / hard {:.2} / cubic {:.2} pp", summe[0], summe[1], summe[2]), if summe[0] < summe[1] && summe[0] < summe[2] { "PASS" } else { "FAIL" });
    // module curves Weich and Hart: own design of the module, which report curve is closer
    for (kurve, name) in [(Kurve::Weich, "Weich (1.5u-0.5u^3)"), (Kurve::Hart, "Hart (clamp)")] {
        let (mut sh, mut sw, mut st) = (0.0, 0.0, 0.0);
        let mut ist = Vec::new();
        for (i, &a) in AMPL.iter().enumerate() {
            let m = modul(kurve, a);
            ist.push(m);
            sh += (m - ziel_hart[i]).abs();
            sw += (m - ziel_weich[i]).abs();
            st += (m - ziel_tanh[i]).abs();
        }
        let txt: Vec<String> = ist.iter().map(|v| format!("{v:.2}")).collect();
        let best = if sh <= sw && sh <= st { "hard clip" } else if sw <= st { "cubic soft clip" } else { "tanh" };
        zeile(&format!("THD {name}, A=0.25/0.5/1/2/4"), "own design (report: hard 0/0/0/23.29/35.42, cubic 0.23/0.95/4.17/19.68/33.51)", &format!("{} %, closest report curve: {best} (pp tanh {st:.1} / hard {sh:.1} / cubic {sw:.1})", txt.join(" / ")), "OWN");
    }
}

#[test]
fn adaa1_baukasten_saett_kern() {
    // the core of the baukasten `saett` block: ADAA1 tanh at the base rate (no oversampling), 375 Hz at 48 kHz
    let ziel = [0.51, 1.96, 6.71, 17.34, 30.07];
    for (i, &a) in AMPL.iter().enumerate() {
        let m = adaa(a);
        let ok = (m - ziel[i]).abs() <= 0.3 + 0.02 * ziel[i];
        zeile(&format!("THD Adaa1 tanh core, A={a}"), &format!("{:.2} % (+-0.3 + 2 %)", ziel[i]), &format!("{m:.2} % ({:+.2})", m - ziel[i]), if ok { "PASS" } else { "FAIL" });
        assert!(ok, "Adaa1 THD at A={a}: {m} vs {}", ziel[i]);
    }
}
