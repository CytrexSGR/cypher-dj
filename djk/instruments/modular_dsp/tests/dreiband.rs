//! `dreiband`: three-band drive (spec 2.4, rows of spec 7.1 "row 7", [D11]..[D15], [D21]).
//!   a. everything neutral (drives and gains 0, character 0, resonator 0, `angleich` 0): a sine sweep 20 Hz..20 kHz is flat within +-1 dB.
//!   b. `solo` keeps one band: a tone outside the band is at least 24 dB down.
//!   c. 100 random states (seeds 1..100, ranges of [D21]) with a saw at -12 dBFS: output RMS within +-1 dB of the input RMS after 1 s.
//!   d. `mix` 0 returns the input bit-exactly.
//!   e. `mix` 0.5 with drives 0: no notch deeper than 0.5 dB (the dry branch carries the latency and the crossover all-pass: no comb).
//!   f. `os` 1/2/4 stay finite under a 0 dBFS square at 5 kHz; the alias lines at `os` 2 under 20 kHz stay below -60 dBFS with 24 dB drive.
//!   Plus: `p1..p3` follow the band levels, kante clamp, robustness (non-finite input, out-of-range controls), silence flushes to exact zeros.
//! Run: cargo test -p baukasten_dsp --test dreiband -- --nocapture
mod pruefstand_common;
use baukasten_dsp::dreiband::{Dreiband, PARAMETER};
use baukasten_dsp::uebersetze;
use pruefstand_common::{db, fft};

const SR: f32 = 48_000.0;
const PI: f64 = std::f64::consts::PI;

/// Index names of the parameter array (the order of the interface).
const EINGANG: usize = 0;
const RESONATOR: usize = 1;
const CHARAKTER: usize = 2;
const KANTE1: usize = 3;
const KANTE2: usize = 4;
const AN1: usize = 5;
const G1: usize = 8;
const SOLO: usize = 11;
const MIX: usize = 12;

/// Neutral state: no drive, no gain, edges at their defaults, `mix` 1 (wet only).
fn neutral() -> [f32; PARAMETER] {
    let mut p = [0.0; PARAMETER];
    p[KANTE1] = 748.0;
    p[KANTE2] = 2100.0;
    p[MIX] = 1.0;
    p
}

fn sinus(hz: f64, amp: f64, n: usize) -> Vec<f32> {
    (0..n).map(|i| (amp * (2.0 * PI * hz * i as f64 / SR as f64).sin()) as f32).collect()
}

fn saege(hz: f64, amp: f64, n: usize) -> Vec<f32> {
    (0..n).map(|i| (amp * (2.0 * ((hz * i as f64 / SR as f64) % 1.0) - 1.0)) as f32).collect()
}

/// Left output of a block for a mono input (the same signal on both channels).
fn lauf(d: &mut Dreiband, x: &[f32], p: &[f32; PARAMETER]) -> Vec<f32> {
    x.iter().map(|v| d.schritt(*v, *v, p).0).collect()
}

fn rms(x: &[f32]) -> f64 {
    (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len().max(1) as f64).sqrt()
}

/// Amplitude of the component at `hz` over a whole number of periods at the end of `y` (at most `max_s` seconds).
fn amplitude(y: &[f32], hz: f64, max_s: f64) -> f64 {
    let perioden = (max_s * hz).floor().max(2.0);
    let n = ((perioden * SR as f64 / hz).round() as usize).min(y.len());
    let (mut a, mut b) = (0.0, 0.0);
    for (i, v) in y[y.len() - n..].iter().enumerate() {
        let ph = 2.0 * PI * hz * (y.len() - n + i) as f64 / SR as f64;
        a += *v as f64 * ph.sin();
        b += *v as f64 * ph.cos();
    }
    2.0 * (a * a + b * b).sqrt() / n as f64
}

/// Gain in dB of a block at one frequency (amplitude 0.05 so that the shapers stay linear).
fn gewinn(os: usize, p: &[f32; PARAMETER], hz: f64) -> f64 {
    let mut d = Dreiband::neu(SR, os, false);
    let y = lauf(&mut d, &sinus(hz, 0.05, 48_000), p);
    db(amplitude(&y, hz, 0.25) / 0.05)
}

/// Deterministic generator for the random states (xorshift64*), uniform 0..1.
struct Zufall(u64);
impl Zufall {
    fn naechste(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    }
    fn bereich(&mut self, a: f64, b: f64) -> f32 {
        (a + (b - a) * self.naechste()) as f32
    }
}

#[test]
fn a_neutral_ist_flach_ueber_20_hz_bis_20_khz() {
    for os in [1, 2, 4] {
        let p = neutral();
        let mut f = 20.0f64;
        while f <= 20_000.0 {
            let g = gewinn(os, &p, f);
            assert!(g.abs() <= 1.0, "os {os}: {f:.0} Hz is {g:.2} dB");
            f *= 2f64.powf(1.0 / 3.0);
        }
        let g = gewinn(os, &p, 20_000.0);
        assert!(g.abs() <= 1.0, "os {os}: 20 kHz is {g:.2} dB");
    }
}

#[test]
fn b_solo_haelt_ein_band_und_daempft_die_anderen_um_24_db() {
    // (solo, tone in the band, tones outside); the edges are 748 Hz and 2100 Hz, outside tones lie at least a double octave away
    let faelle: [(f32, f64, &[f64]); 3] = [(1.0, 150.0, &[4000.0, 9000.0]), (2.0, 1300.0, &[100.0, 8000.0]), (3.0, 8000.0, &[150.0, 300.0])];
    for (solo, innen, aussen) in faelle {
        let mut p = neutral();
        p[SOLO] = solo;
        let g_innen = gewinn(2, &p, innen);
        // the middle band is a band-pass (LP4 x HP4): its centre is about -2 dB; the outer bands are flat in their pass range
        assert!(g_innen.abs() <= 3.0, "solo {solo}: in-band tone {innen} Hz is {g_innen:.2} dB");
        for f in aussen {
            let g = gewinn(2, &p, *f);
            assert!(g <= -24.0, "solo {solo}: tone {f} Hz is only {g:.1} dB down");
        }
    }
}

#[test]
fn c_pegelangleich_haelt_den_pegel_ueber_100_zustaende() {
    let x = saege(110.0, 0.25, 96_000); // -12 dBFS peak
    let ein = rms(&x[48_000..]);
    let mut schlimmster = 0.0f64;
    for seed in 1..=100u64 {
        let mut z = Zufall(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        for _ in 0..4 {
            z.naechste();
        }
        let mut p = neutral();
        p[CHARAKTER] = z.bereich(0.0, 1.0);
        p[RESONATOR] = z.bereich(0.0, 0.7);
        for i in 0..3 {
            p[AN1 + i] = z.bereich(0.0, 30.0);
            p[G1 + i] = z.bereich(-9.0, 9.0);
        }
        let mut d = Dreiband::neu(SR, 2, true);
        let y = lauf(&mut d, &x, &p);
        let abw = db(rms(&y[48_000..]) / ein);
        schlimmster = schlimmster.max(abw.abs());
        assert!(abw.abs() <= 1.0, "seed {seed}: output is {abw:.2} dB from the input level ({p:?})");
    }
    println!("level match: worst deviation over 100 seeds {schlimmster:.2} dB");
}

#[test]
fn d_mix_null_gibt_den_eingang_bitgenau() {
    let mut z = Zufall(7);
    let mut p = neutral();
    p[MIX] = 0.0;
    p[CHARAKTER] = 0.7;
    p[AN1] = 24.0;
    p[AN1 + 1] = 12.0;
    p[SOLO] = 2.0;
    for os in [1, 2, 4] {
        let mut d = Dreiband::neu(SR, os, true);
        for _ in 0..20_000 {
            let (l, r) = (z.bereich(-1.0, 1.0), z.bereich(-1.0, 1.0));
            let (ol, or, ..) = d.schritt(l, r, &p);
            assert_eq!((ol.to_bits(), or.to_bits()), (l.to_bits(), r.to_bits()), "os {os}");
        }
    }
}

#[test]
fn e_mix_halb_ohne_kammfilter() {
    for os in [1, 2, 4] {
        let mut p = neutral();
        p[MIX] = 0.5;
        for f in [100.0, 300.0, 600.0, 748.0, 1000.0, 2100.0, 4000.0, 9000.0] {
            let g = gewinn(os, &p, f);
            assert!(g >= -0.5 && g <= 0.5, "os {os}: {f} Hz at mix 0.5 is {g:.2} dB (notch or bump)");
        }
    }
}

#[test]
fn f_alle_os_stufen_bleiben_endlich_unter_einem_quadrat() {
    let quadrat: Vec<f32> = (0..48_000).map(|i| if (i / 5) % 2 == 0 { 1.0 } else { -1.0 }).collect(); // 4.8 kHz-ish, full scale
    for os in [1, 2, 4] {
        for charakter in [0.0, 0.5, 1.0] {
            let mut p = neutral();
            p[CHARAKTER] = charakter;
            p[RESONATOR] = 1.0;
            for i in 0..3 {
                p[AN1 + i] = 36.0;
                p[G1 + i] = 15.0;
            }
            let mut d = Dreiband::neu(SR, os, true);
            let y = lauf(&mut d, &quadrat, &p);
            assert!(y.iter().all(|v| v.is_finite()), "os {os} character {charakter}");
            assert!(y.iter().all(|v| v.abs() < 100.0), "os {os} character {charakter}: peak {}", y.iter().fold(0.0f32, |m, v| m.max(v.abs())));
        }
    }
}

/// Strongest line below 20 kHz that is not a harmonic of `f0` (Hann window, dBFS of a full-scale sine); `x` holds an exact number of
/// half-hertz bins (96000 samples, f0 = 1000.5 Hz).
fn staerkste_nichtharmonische(x: &[f32], f0: f64) -> (f64, f64) {
    let n = x.len();
    let w: Vec<f64> = (0..n).map(|i| 0.5 - 0.5 * (2.0 * PI * i as f64 / n as f64).cos()).collect();
    let s = fft(&x.iter().zip(&w).map(|(v, w)| *v as f64 * w).collect::<Vec<_>>());
    let summe: f64 = w.iter().sum();
    let bin_hz = SR as f64 / n as f64;
    let (mut beste, mut bei) = (-300.0f64, 0.0);
    for (k, c) in s.iter().enumerate().take((20_000.0 / bin_hz) as usize).skip(4) {
        let hz = k as f64 * bin_hz;
        let naechste_harm = (hz / f0).round() * f0;
        if (hz - naechste_harm).abs() < 5.0 * bin_hz {
            continue;
        }
        let pegel = db(2.0 * c.norm() / summe);
        if pegel > beste {
            (beste, bei) = (pegel, hz);
        }
    }
    (beste, bei)
}

#[test]
fn f_alias_linien_bei_os_2_unter_minus_60_dbfs() {
    let f0 = 1000.5;
    let x = sinus(f0, 0.5, 144_000);
    for charakter in [0.0, 0.5] {
        let mut p = neutral();
        p[CHARAKTER] = charakter;
        for i in 0..3 {
            p[AN1 + i] = 24.0;
        }
        let mut d = Dreiband::neu(SR, 2, false);
        let y = lauf(&mut d, &x, &p);
        let (pegel, hz) = staerkste_nichtharmonische(&y[48_000..], f0);
        println!("alias os 2 character {charakter}: strongest non-harmonic line {pegel:.1} dBFS at {hz:.1} Hz");
        assert!(pegel < -60.0, "character {charakter}: {pegel:.1} dBFS at {hz:.1} Hz");
    }
}

#[test]
fn band_pegel_folgen_dem_band_in_dem_der_ton_liegt() {
    let mut p = neutral();
    let mut d = Dreiband::neu(SR, 2, false);
    let x = sinus(300.0, 0.3, 24_000);
    let mut letzte = (0.0, 0.0, 0.0);
    for v in &x {
        let (_, _, p1, p2, p3) = d.schritt(*v, *v, &p);
        letzte = (p1, p2, p3);
    }
    assert!(letzte.0 > 0.1 && letzte.1 < 0.05 && letzte.2 < 0.01, "300 Hz tone: {letzte:?}");
    p[MIX] = 1.0;
    let x = sinus(8000.0, 0.3, 24_000);
    for v in &x {
        let (_, _, p1, p2, p3) = d.schritt(*v, *v, &p);
        letzte = (p1, p2, p3);
    }
    assert!(letzte.2 > 0.1 && letzte.0 < 0.01, "8 kHz tone: {letzte:?}");
}

#[test]
fn kanten_werden_geklemmt_und_nan_ist_harmlos() {
    let mut p = neutral();
    p[KANTE1] = 5.0;
    p[KANTE2] = 1.0e9;
    p[EINGANG] = f32::NAN;
    p[CHARAKTER] = f32::INFINITY;
    p[SOLO] = 17.0;
    for os in [1, 2, 4] {
        let mut d = Dreiband::neu(SR, os, true);
        for i in 0..4000 {
            let x = if i == 100 { f32::NAN } else { (i as f32 * 0.1).sin() };
            let (l, r, a, b, c) = d.schritt(x, x, &p);
            assert!([l, r, a, b, c].iter().all(|v| v.is_finite()), "os {os} sample {i}");
        }
    }
}

#[test]
fn nach_dem_signal_laeuft_alles_auf_exakt_null_aus() {
    let mut p = neutral();
    p[CHARAKTER] = 0.5;
    p[AN1] = 12.0;
    p[RESONATOR] = 0.5;
    for os in [1, 2, 4] {
        let mut d = Dreiband::neu(SR, os, true);
        for v in sinus(440.0, 0.5, 9600) {
            d.schritt(v, v, &p);
        }
        let mut aus = (1.0, 1.0);
        for _ in 0..(SR as usize * 3) {
            let (l, r, ..) = d.schritt(0.0, 0.0, &p);
            aus = (l, r);
        }
        assert_eq!(aus, (0.0, 0.0), "os {os}");
    }
}

#[test]
fn zuruecksetzen_loescht_die_vorgeschichte() {
    let p = neutral();
    let mut d = Dreiband::neu(SR, 2, true);
    let x = sinus(500.0, 0.3, 4800);
    let erste = lauf(&mut d, &x, &p);
    d.zuruecksetzen();
    let zweite = lauf(&mut d, &x, &p);
    assert_eq!(erste, zweite);
}

#[test]
fn nach_stille_gleich_dem_durchlauf() {
    let burst = |i: usize| 0.9 * (std::f32::consts::TAU * 220.0 * i as f32 / SR).sin();
    for charakter in [0.0, 0.5] {
        let mut p = neutral();
        p[CHARAKTER] = charakter;
        p[AN1] = 12.0;
        p[AN1 + 1] = 18.0;
        p[RESONATOR] = 0.5;
        for n in [1u64, 37, 480, 4_800, 48_000, 240_000] {
            let (mut a, mut b) = (Dreiband::neu(SR, 2, true), Dreiband::neu(SR, 2, true));
            for i in 0..14_400 {
                a.schritt(burst(i), burst(i), &p);
                b.schritt(burst(i), burst(i), &p);
            }
            // the sleep begins when the stage is quiet: let both blocks run out the tail first (the tube's 10 Hz high-pass included)
            for _ in 0..24_000 {
                a.schritt(0.0, 0.0, &p);
                b.schritt(0.0, 0.0, &p);
            }
            for _ in 0..n {
                a.schritt(0.0, 0.0, &p);
            }
            b.nach_stille(n);
            let mut d = 0.0f32;
            let mut pd = 0.0f32;
            for i in 0..2_400 {
                let x = 0.3 * (std::f32::consts::TAU * 330.0 * i as f32 / SR).sin();
                let (ya, yb) = (a.schritt(x, x, &p), b.schritt(x, x, &p));
                d = d.max((ya.0 - yb.0).abs());
                pd = pd.max((ya.2 - yb.2).abs() + (ya.3 - yb.3).abs() + (ya.4 - yb.4).abs());
            }
            assert!(d < 1e-3, "character {charakter} n {n}: first note differs by {d}");
            assert!(pd < 1e-3, "character {charakter} n {n}: band levels differ by {pd}");
        }
    }
}

#[test]
fn kanten_sprung_klickt_nicht() {
    // a step of kante1 from 300 Hz to 5 kHz in the middle of a tone: the sample-to-sample jump stays near the size of the tone's own
    // (the edge sweeps through the tone, so the all-pass phase moves for real: a bound of 1.6, an unsmoothed jump rings far beyond)
    let mut p = neutral();
    p[KANTE1] = 300.0;
    let x = sinus(440.0, 0.3, 24_000);
    let mut d = Dreiband::neu(SR, 2, false);
    let mut y = Vec::new();
    for (i, v) in x.iter().enumerate() {
        if i == 12_000 {
            p[KANTE1] = 5000.0;
        }
        y.push(d.schritt(*v, *v, &p).0);
    }
    let sprung = |a: &[f32]| a.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
    let (vor, nach) = (sprung(&y[6_000..12_000]), sprung(&y[12_000..18_000]));
    println!("max step before {vor:.5} after {nach:.5}");
    assert!(nach < 1.6 * vor, "{nach} against {vor}");
}

#[test]
fn solo_wechsel_schneidet_die_baender_nicht_hart_ab() {
    // a loud 150 Hz tone (band 1) while `solo` jumps from 0 to 3 (band 3 only): the band 1 tone leaves over a ramp, not in one sample
    for os in [1usize, 2, 4] {
        let mut p = neutral();
        let x = sinus(150.0, 0.5, 24_000);
        let mut d = Dreiband::neu(SR, os, false);
        let mut y = Vec::new();
        for (i, v) in x.iter().enumerate() {
            if i == 12_000 {
                p[SOLO] = 3.0;
            }
            y.push(d.schritt(*v, *v, &p).0);
        }
        let sprung = |a: &[f32]| a.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
        let (vor, nach) = (sprung(&y[6_000..12_000]), sprung(&y[12_000..12_480]));
        println!("os {os}: max step before {vor:.5}, within 10 ms after {nach:.5}");
        assert!(nach < 2.0 * vor, "os {os}: {nach} against {vor}: the band was cut off hard");
        assert!(y[16_000..].iter().all(|v| v.abs() < 0.05), "os {os}: the band 1 tone is still there after the ramp");
    }
}

/// The oversampled stages delay the wet path (the dry path is aligned inside the block), so the graph must report that latency like
/// `klemme` style os blocks do: os 1 none, os 2 27 samples, os 4 40 samples, summed with what lies before the block.
#[test]
fn graph_weist_die_latenz_je_os_aus() {
    for (os, soll) in [(1, 0usize), (2, 27), (4, 40)] {
        let g = format!(r#"{{"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{{"id":"e","art":"eingang"}},{{"id":"db","art":"dreiband","os":{os}}},
            {{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"e.l","nach":"db.l"}},{{"von":"db.l","nach":"o.l"}},{{"von":"e.r","nach":"db.r"}},
            {{"von":"db.r","nach":"o.r"}}]}}"#);
        let p = uebersetze(&g, 48_000.0).unwrap_or_else(|e| panic!("os {os}: {e:?}"));
        assert_eq!(p.latenz(), soll, "dreiband os {os}");
    }
}
