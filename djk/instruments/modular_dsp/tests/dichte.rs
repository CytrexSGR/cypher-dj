//! `dichte` block (task 12, spec 2.5, [D16]): `menge` 0 is bit-exact, `menge` 1 lowers the crest factor of drum-like bursts, lifts quiet
//! detail against the peaks, the detection is linked across L/R, the level stays within +-2 dB, and entering/leaving `menge` 0 does not jump.
use baukasten_dsp::dichte::Dichte;

const SR: f32 = 48_000.0;

/// Deterministic white noise in -1..1 (LCG).
struct Rausch(u32);
impl Rausch {
    fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.0 >> 8) as f32 / (1u32 << 23) as f32 - 1.0
    }
}

fn db(x: f64) -> f64 {
    20.0 * x.max(1e-12).log10()
}

fn spitze(x: &[f32]) -> f64 {
    x.iter().fold(0.0f64, |m, v| m.max(v.abs() as f64))
}

fn rms(x: &[f32]) -> f64 {
    (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
}

/// Decaying noise bursts: four per second, 60 ms time constant, peak about -3 dBFS, `s` seconds.
fn schlaege(s: f32, spitze_db: f32) -> Vec<f32> {
    let n = (s * SR) as usize;
    let a = 10f32.powf(spitze_db / 20.0);
    let mut r = Rausch(7);
    (0..n)
        .map(|i| {
            let t = (i % (SR as usize / 4)) as f32 / SR;
            a * r.next() * (-t / 0.060).exp()
        })
        .collect()
}

fn lauf(menge: f32, l: &[f32], r: &[f32]) -> (Vec<f32>, Vec<f32>) {
    let mut d = Dichte::neu(SR);
    l.iter().zip(r).map(|(a, b)| d.schritt(*a, *b, menge)).unzip()
}

#[test]
fn menge_null_ist_bitgleich() {
    let l = schlaege(1.0, -3.0);
    let r: Vec<f32> = l.iter().rev().copied().collect();
    let (ol, or) = lauf(0.0, &l, &r);
    for i in 0..l.len() {
        assert_eq!((ol[i].to_bits(), or[i].to_bits()), (l[i].to_bits(), r[i].to_bits()), "sample {i}");
    }
}

#[test]
fn menge_eins_senkt_den_scheitelfaktor() {
    let l = schlaege(2.0, -3.0);
    let (ol, _) = lauf(1.0, &l, &l);
    let crest = |x: &[f32]| db(spitze(x)) - db(rms(x));
    let (vor, nach) = (crest(&l), crest(&ol));
    println!("MESS crest in {vor:.2} dB, out {nach:.2} dB; rms in {:.2} dB, out {:.2} dB", db(rms(&l)), db(rms(&ol)));
    assert!(vor - nach >= 4.0, "crest {vor:.2} -> {nach:.2} dB, expected a fall of at least 4 dB");
    assert!((db(rms(&ol)) - db(rms(&l))).abs() <= 2.0, "rms {:.2} -> {:.2} dB", db(rms(&l)), db(rms(&ol)));
}

#[test]
fn leises_detail_steigt_gegen_die_spitzen() {
    // 1 s of loud bursts, then 1 s of noise at -30 dBFS rms-ish (peak -30): detail level relative to the burst peaks
    let mut l = schlaege(1.0, -3.0);
    let mut r = Rausch(99);
    let leise = 10f32.powf(-30.0 / 20.0);
    l.extend((0..SR as usize).map(|_| leise * r.next()));
    let (ol, _) = lauf(1.0, &l, &l);
    let n = SR as usize;
    // measure the second half after the release has settled (last 0.5 s)
    let rel = |x: &[f32]| db(rms(&x[n + n / 2..])) - db(spitze(&x[..n]));
    let (vor, nach) = (rel(&l), rel(&ol));
    println!("MESS detail vs peaks in {vor:.2} dB, out {nach:.2} dB");
    assert!(nach > vor + 3.0, "detail relative to peaks {vor:.2} -> {nach:.2} dB");
}

#[test]
fn erkennung_ist_links_rechts_verbunden() {
    // loud bursts on the left only, a steady quiet tone on the right. Linked detection: the right tone dips while a left burst sounds.
    // Without the left bursts the right tone shows no such dip (the level match moves slowly, 300 ms).
    let l = schlaege(2.0, -3.0);
    let r: Vec<f32> = (0..l.len()).map(|i| 0.05 * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / SR).sin()).collect();
    let (_, mit) = lauf(1.0, &l, &r);
    let stumm = vec![0.0f32; l.len()];
    let (_, ohne) = lauf(1.0, &stumm, &r);
    let schlag = SR as usize / 4;
    let ms = SR as usize / 1000;
    // third burst: 5..25 ms after its start against 180..200 ms (burst decayed to -26 dB)
    let tiefe = |x: &[f32]| {
        let s = 2 * schlag;
        db(rms(&x[s + 5 * ms..s + 25 * ms])) - db(rms(&x[s + 180 * ms..s + 200 * ms]))
    };
    let (a, b) = (tiefe(&mit), tiefe(&ohne));
    println!("MESS right tone, burst window against gap window: {a:.2} dB with left bursts, {b:.2} dB without");
    assert!(a < b - 1.5, "right not reduced by a left-only burst: {a:.2} vs {b:.2} dB");
}

#[test]
fn endlich_und_ohne_panik_bei_unsinn() {
    let mut d = Dichte::neu(SR);
    for (l, r, m) in [(f32::NAN, 0.0, 1.0), (f32::INFINITY, -1.0, 0.5), (1e30, -1e30, 2.0), (0.5, 0.5, f32::NAN), (0.1, 0.1, -1.0)] {
        let (a, b) = d.schritt(l, r, m);
        assert!(a.is_finite() && b.is_finite(), "{l} {r} {m} -> {a} {b}");
    }
}

#[test]
fn nach_schlaf_beginnt_aus_der_ruhe() {
    // after a loud passage and a sleep the block answers like a fresh one (the followers and bands would have decayed in the silence)
    let laut = schlaege(0.5, -3.0);
    let pruef = schlaege(0.3, -20.0);
    let mut a = Dichte::neu(SR);
    for v in &laut {
        a.schritt(*v, *v, 1.0);
    }
    a.nach_schlaf(30 * SR as u64);
    let mut b = Dichte::neu(SR);
    for v in &pruef {
        let (x, y) = (a.schritt(*v, *v, 1.0), b.schritt(*v, *v, 1.0));
        assert!((x.0 - y.0).abs() < 1e-6 && (x.1 - y.1).abs() < 1e-6, "{x:?} against {y:?}");
    }
}

fn sinus(f: f32, a: f32, n: usize) -> Vec<f32> {
    (0..n).map(|i| a * (2.0 * std::f32::consts::PI * f * i as f32 / SR).sin()).collect()
}

fn saege(f: f32, a: f32, n: usize) -> Vec<f32> {
    (0..n).map(|i| a * (2.0 * ((f * i as f32 / SR) % 1.0) - 1.0)).collect()
}

fn rechteck(f: f32, a: f32, n: usize) -> Vec<f32> {
    sinus(f, 1.0, n).into_iter().map(|v| if v >= 0.0 { a } else { -a }).collect()
}

/// An acid-like line: 1/16 notes at 130 BPM, a saw with a decaying envelope, low-passed at 2.5 kHz, normalised to the peak `a`.
fn acid(a: f32, n: usize) -> Vec<f32> {
    let schritt = (SR * 60.0 / 130.0 / 4.0) as usize;
    let tief = [55.0f32, 55.0, 110.0, 55.0, 82.4, 55.0, 110.0, 73.4];
    let mut x = vec![0.0f32; n];
    for (i, v) in x.iter_mut().enumerate() {
        let (s, t) = (i / schritt, (i % schritt) as f32 / SR);
        let f = tief[s % tief.len()];
        let hk = (-t / 0.12).exp() * 0.7 + if s % 4 == 0 { 0.3 } else { 0.15 };
        *v = hk * (2.0 * ((f * t) % 1.0) - 1.0);
    }
    let k = (-2.0 * std::f32::consts::PI * 2500.0 / SR).exp();
    let mut y = 0.0;
    for v in x.iter_mut() {
        y = k * y + (1.0 - k) * *v;
        *v = y;
    }
    let sp = spitze(&x) as f32;
    x.iter().map(|v| v / sp * a).collect()
}

#[test]
fn pegel_bleibt_fuer_dauertoene_und_linie() {
    let n = 3 * SR as usize;
    let dbf = |d: f32| 10f32.powf(d / 20.0);
    for spitze_db in [-1.0f32, -20.0] {
        let a = dbf(spitze_db);
        let faelle = [("saw", saege(110.0, a, n)), ("sine", sinus(100.0, a, n)), ("square", rechteck(55.0, a, n)), ("acid", acid(a, n))];
        for (name, x) in faelle {
            for m in [0.5f32, 1.0] {
                let (o, _) = lauf(m, &x, &x);
                let h = n / 2;
                let delta = db(rms(&o[h..])) - db(rms(&x[h..]));
                println!("MESS {name} peak {spitze_db} dBFS menge {m}: rms delta {delta:+.2} dB");
                assert!(delta.abs() <= 2.0, "{name} peak {spitze_db} menge {m}: rms {delta:+.2} dB");
            }
        }
    }
}

#[test]
fn uebergang_von_und_nach_null_ohne_sprung() {
    // a loud bass (sine 55 Hz plus 165 Hz): no sample step may exceed twice the largest step of the input itself
    let n = SR as usize;
    let x: Vec<f32> = sinus(55.0, 0.7, n).iter().zip(sinus(165.0, 0.15, n)).map(|(a, b)| a + b).collect();
    let grad = x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
    for (von, nach) in [(0.02f32, 0.0f32), (0.0, 0.02), (1.0, 0.0), (0.0, 1.0)] {
        // the steepest step the wet branch itself makes in steady state (a saturated bass is steeper than the dry one)
        let mut d0 = Dichte::neu(SR);
        let fest: Vec<f32> = x.iter().map(|v| d0.schritt(*v, *v, von.max(nach)).0).collect();
        let grad = grad.max(fest[n / 2 - 200..n / 2 + 2000].windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max));
        let mut d = Dichte::neu(SR);
        let aus: Vec<f32> = x.iter().enumerate().map(|(i, v)| d.schritt(*v, *v, if i < n / 2 { von } else { nach }).0).collect();
        let sprung = aus[n / 2 - 200..n / 2 + 2000].windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
        let spitze_nach = spitze(&aus[n / 2..n / 2 + 480]);
        println!("MESS menge {von} -> {nach}: largest step {sprung:.5} (input {grad:.5}), peak in the 10 ms after {spitze_nach:.3}");
        assert!(sprung <= 2.0 * grad, "menge {von} -> {nach}: step {sprung} against input gradient {grad}");
        assert!(spitze_nach <= 1.6 * spitze(&x[n / 2..n / 2 + 480]), "menge {von} -> {nach}: a make-up jump, peak {spitze_nach}");
    }
}

#[test]
fn null_ist_nach_dem_fade_wieder_bitgleich() {
    let x = schlaege(1.0, -3.0);
    let mut d = Dichte::neu(SR);
    let aus: Vec<f32> = x.iter().enumerate().map(|(i, v)| d.schritt(*v, *v, if i < 4800 { 1.0 } else { 0.0 }).0).collect();
    for i in 4800 + 481..x.len() {
        assert_eq!(aus[i].to_bits(), x[i].to_bits(), "sample {i}");
    }
}

#[test]
fn stille_laesst_die_folger_auf_null() {
    // after a long silence nothing subnormal is left behind: a new burst answers bit for bit like a fresh block (all followers are flushed and settled)
    let laut = schlaege(0.5, -3.0);
    let stille = vec![0.0f32; 30 * SR as usize];
    let mut d = Dichte::neu(SR);
    for v in laut.iter().chain(&stille) {
        d.schritt(*v, *v, 1.0);
    }
    let mut frisch = Dichte::neu(SR);
    for (i, v) in laut.iter().take(2400).enumerate() {
        let (a, b) = (d.schritt(*v, *v, 1.0), frisch.schritt(*v, *v, 1.0));
        assert!((a.0 - b.0).abs() == 0.0, "sample {i}: {} against {} (state {:?})", a.0, b.0, d);
    }
}
