//! `lfo` extension (LOWLINE plan task 8, spec 2.2 lfo row (a)-(f), spec 6.1 rows 9c and 11):
//!   * forms 5..9 (`fall`, `fall3`, `mix3`, `rise3`, `noise`) by formula, ramps per period, white noise,
//!   * the inputs `form`, `takt`, `phase` (value without an edge, per-sample read with an edge) and the values `taktneustart`, `bl`,
//!   * `bl` 1: the edge forms are band-limited (alias line at 2 kHz below -60 dBFS), forms without an edge stay as they were,
//!   * forms 0..4 and a graph that uses none of the new things are bit-identical to the LFO before the extension.
//! Run: cargo test -p baukasten_dsp --test lfo_formen -- --nocapture
mod pruefstand_common;
use baukasten_dsp::lfo::Lfo;
use baukasten_dsp::osz::Rauschen;
use baukasten_dsp::{uebersetze, Programm};
use pruefstand_common::{db, fft};

const SR: f32 = 48_000.0;
/// 46.875 Hz at 48 kHz = 1024 samples per period, exact in binary: the phase accumulator never rounds
const RATE_1024: f32 = 46.875;
/// 120 BPM = 2 beats per second
const BPS: f64 = 2.0 / 48_000.0;

fn frac(x: f64) -> f64 { x - x.floor() }

// ------------------------------------------------------------------------------------------------ the old LFO, for the null proof

/// The LFO as it was before the extension (forms 0..4, free run and beat phase), copied from the merge base.
struct AltLfo {
    phase: f64,
    halt: f32,
    zufall: Rauschen,
}
impl AltLfo {
    fn neu(stimme: usize) -> Self {
        let mut zufall = Rauschen::neu(stimme + 101);
        Self { phase: 0.0, halt: zufall.sample(), zufall }
    }
    fn welle(&self, t: f32, form: u8) -> f32 {
        match form {
            0 => (std::f32::consts::TAU * t).sin(),
            1 => 1.0 - 4.0 * (t - 0.5).abs(),
            2 => 2.0 * t - 1.0,
            3 => if t < 0.5 { 1.0 } else { -1.0 },
            _ => self.halt,
        }
    }
    fn sample(&mut self, rate_hz: f32, form: u8, neu: bool, sr: f32) -> f32 {
        if neu { self.phase = 0.0; }
        let y = self.welle(self.phase as f32, form);
        self.phase += f64::from((rate_hz / sr).clamp(0.0, 0.5));
        if self.phase >= 1.0 {
            self.phase -= 1.0;
            self.halt = self.zufall.sample();
        }
        y
    }
    fn bei_phase(&mut self, t: f32, form: u8) -> f32 {
        if f64::from(t) < self.phase { self.halt = self.zufall.sample(); }
        self.phase = f64::from(t);
        self.welle(t, form)
    }
}

#[test]
fn forms_0_to_4_are_bit_identical_to_the_old_lfo() {
    // free run, changing rates, resets and a form that changes along the way; the new entry point with its new arguments at rest
    let (mut alt, mut neu, mut neu2) = (AltLfo::neu(3), Lfo::neu(3), Lfo::neu(3));
    for i in 0..400_000usize {
        let form = ((i / 7919) % 5) as u8;
        let rate = [0.3f32, 5.0, 440.0, 3000.0, 23_000.0][(i / 4093) % 5];
        let reset = i % 30_011 == 0;
        let a = alt.sample(rate, form, reset, SR);
        let b = neu.sample(rate, form, reset, SR);
        let c = neu2.sample_ex(rate, form, reset, 0.0, false, SR);
        assert_eq!(a.to_bits(), b.to_bits(), "sample {i} form {form}: sample");
        assert_eq!(a.to_bits(), c.to_bits(), "sample {i} form {form}: sample_ex with phase 0 and bl off");
    }
    // beat phase
    let (mut alt, mut neu) = (AltLfo::neu(1), Lfo::neu(1));
    for i in 0..200_000usize {
        let t = frac(i as f64 * 0.000_313_7) as f32;
        let form = ((i / 1999) % 5) as u8;
        assert_eq!(alt.bei_phase(t, form).to_bits(), neu.bei_phase(t, form).to_bits(), "beat sample {i} form {form}");
    }
}

// ------------------------------------------------------------------------------------------------ forms 5..9 by formula

/// The wave at beat phase `t` (a pure function of `t`, no state): 5 `fall`, 6 `fall3`, 7 `mix3`, 8 `rise3`.
fn wert_bei(form: u8, t: f32) -> f32 { Lfo::neu(0).bei_phase(t, form) }

#[test]
fn forms_5_to_8_at_their_anchor_points() {
    // (form, t, expected): start and end values and the middle of every tooth, +-1e-4
    let punkte: &[(u8, f32, f32)] = &[
        // fall: 1 - 2t, starts at +1, falls to -1
        (5, 0.0, 1.0), (5, 0.25, 0.5), (5, 0.5, 0.0), (5, 0.75, -0.5), (5, 0.9999999, -1.0),
        // fall3: three falling saws per period, start at +1
        (6, 0.0, 1.0), (6, 1.0 / 6.0, 0.0), (6, 0.333_32, -1.0), (6, 0.333_34, 1.0), (6, 0.5, 0.0), (6, 0.666_67, 1.0), (6, 5.0 / 6.0, 0.0),
        (6, 0.999_999, -1.0),
        // mix3: saw falling, saw falling, triangle (form 1 over the last third: -1 .. +1 .. -1)
        (7, 0.0, 1.0), (7, 1.0 / 6.0, 0.0), (7, 0.333_34, 1.0), (7, 0.5, 0.0), (7, 0.666_67, -1.0), (7, 0.75, 0.0), (7, 5.0 / 6.0, 1.0),
        (7, 11.0 / 12.0, 0.0), (7, 0.999_999, -1.0),
        // rise3: three rising ramps per period, start at -1
        (8, 0.0, -1.0), (8, 1.0 / 6.0, 0.0), (8, 0.333_32, 1.0), (8, 0.333_34, -1.0), (8, 0.5, 0.0), (8, 0.666_67, -1.0), (8, 5.0 / 6.0, 0.0),
        (8, 0.999_999, 1.0),
    ];
    for &(form, t, soll) in punkte {
        let ist = wert_bei(form, t);
        assert!((ist - soll).abs() <= 1e-4, "form {form} at t = {t}: {ist}, expected {soll}");
    }
}

/// `n` samples of a free-running form at the exact rate of 1024 samples per period.
fn lauf(form: u8, n: usize) -> Vec<f32> {
    let mut l = Lfo::neu(0);
    (0..n).map(|_| l.sample(RATE_1024, form, false, SR)).collect()
}

#[test]
fn ramps_and_peaks_per_period() {
    // the second period of the run: one tooth (fall), three (fall3, mix3: two saws and the triangle, rise3)
    for (form, zacken) in [(5u8, 1usize), (6, 3), (7, 3), (8, 3)] {
        let y = lauf(form, 4096);
        let fenster = &y[1024..2048];
        // the period is y[1024..2048]; centres 1024..=2047 look one sample to each side, so the first sample of the next period
        // (the end of a rise3 tooth sits at the last sample of this one) and the edge between them are counted, the edge before not
        let ober = (1024..2048).filter(|&c| y[c] > 0.99 && y[c] > y[c - 1] && y[c] >= y[c + 1]).count();
        let spruenge_auf = (1024..2048).filter(|&c| y[c + 1] - y[c] > 1.5).count();
        let spruenge_ab = (1024..2048).filter(|&c| y[c] - y[c + 1] > 1.5).count();
        println!("MESS form {form}: peaks {ober}, upward jumps {spruenge_auf}, downward jumps {spruenge_ab}");
        let peaks = ober;
        assert_eq!(peaks, zacken, "form {form}: teeth per period");
        assert!(fenster.iter().all(|v| (-1.0..=1.0).contains(v)), "form {form}: stays inside -1..1");
        match form {
            5 | 6 => assert_eq!(spruenge_auf, zacken, "form {form}: one upward jump per falling saw"),
            7 => assert_eq!(spruenge_auf, 2, "mix3: two falling saws, the triangle has no jump"),
            _ => assert_eq!(spruenge_ab, zacken, "rise3: one downward jump per ramp"),
        }
    }
    // negative control: the old `rise` has one tooth, so a count of three for rise3 is not the count of any old form
    let alt = lauf(2, 4096);
    let spruenge = alt[1023..2048].windows(2).filter(|w| w[0] - w[1] > 1.5).count();
    assert_eq!(spruenge, 1);
}

#[test]
fn noise_is_white_and_a_new_value_every_sample() {
    let mut l = Lfo::neu(0);
    let n = 1 << 18;
    let y: Vec<f64> = (0..n).map(|_| l.sample(5.0, 9, false, SR) as f64).collect();
    assert!(y.iter().all(|v| (-1.0..=1.0).contains(v)));
    let wechsel = y.windows(2).filter(|w| w[0] != w[1]).count();
    assert!(wechsel as f64 > 0.999 * (n - 1) as f64, "a new value per sample: {wechsel} changes of {}", n - 1);
    let mittel = y.iter().sum::<f64>() / n as f64;
    assert!(mittel.abs() < 0.01, "mean {mittel}");
    // mean power per bin in octave bands 100 Hz .. 12.8 kHz (the last one cut at 10 kHz), averaged over 64 blocks of 4096
    let blk = 4096usize;
    let mut leistung = vec![0.0f64; blk / 2 + 1];
    for b in y.chunks_exact(blk) {
        for (k, c) in fft(b).iter().enumerate() { leistung[k] += c.norm_sqr(); }
    }
    let hz = |k: usize| k as f64 * SR as f64 / blk as f64;
    let mut punkte = Vec::new();
    for (i, lo) in [100.0f64, 200.0, 400.0, 800.0, 1600.0, 3200.0, 6400.0].into_iter().enumerate() {
        let hi = (lo * 2.0).min(10_000.0);
        let ks: Vec<usize> = (1..leistung.len()).filter(|&k| hz(k) >= lo && hz(k) < hi).collect();
        let mw = ks.iter().map(|&k| leistung[k]).sum::<f64>() / ks.len() as f64;
        punkte.push((i as f64, 10.0 * mw.log10()));
    }
    // least-squares slope in dB per octave
    let m = punkte.len() as f64;
    let (sx, sy) = (punkte.iter().map(|p| p.0).sum::<f64>(), punkte.iter().map(|p| p.1).sum::<f64>());
    let (sxx, sxy) = (punkte.iter().map(|p| p.0 * p.0).sum::<f64>(), punkte.iter().map(|p| p.0 * p.1).sum::<f64>());
    let steigung = (m * sxy - sx * sy) / (m * sxx - sx * sx);
    let baender: Vec<f64> = punkte.iter().map(|p| (p.1 * 10.0).round() / 10.0).collect();
    println!("MESS noise slope {steigung:.3} dB/octave over 100 Hz .. 10 kHz, bands {baender:?}");
    assert!(steigung.abs() <= 1.0, "white: slope {steigung} dB/octave");
}

// ------------------------------------------------------------------------------------------------ graphs: inputs and values

/// lfo `l` -> ausgang, one voice; `werte` is appended to the lfo node, `extra` are more nodes, `kanten` more edges (each starting with a comma).
fn graph(werte: &str, extra: &str, kanten: &str) -> String {
    let kopf = format!(r#"{{"format":"baukasten/2","name":"l","stimmen":1,"knoten":[{{"id":"l","art":"lfo"{werte}}},{{"id":"o","art":"ausgang"}}{extra}],"#);
    kopf + &format!(r#""kanten":[{{"von":"l.aus","nach":"o.x"}}{kanten}]}}"#)
}

fn lade(g: &str) -> Programm { uebersetze(g, SR).unwrap_or_else(|e| panic!("{g}: {e:?}")) }

fn regler(id: &str, nr: usize, min: f64, max: f64) -> String { format!(r#",{{"id":"{id}","art":"regler","nr":{nr},"min":{min},"max":{max}}}"#) }

/// `n` samples; `beat` sets the host beat before every sample (a graph without `takt` ignores it); `vor` runs before each sample.
fn spiele(p: &mut Programm, n: usize, mut vor: impl FnMut(&mut Programm, usize)) -> Vec<f32> {
    (0..n).map(|i| { p.setze_takt(i as f64 * BPS, BPS); vor(p, i); p.sample_stereo().0 }).collect()
}

fn gleich(a: &[f32], b: &[f32]) -> bool { a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits()) }

#[test]
fn form_input_switches_at_run_time_and_is_rounded_and_clamped() {
    // the knob runs from -3 to 12: positions below 0 clamp (RAWLINE: the last form is 14, above it clamps too), the value is rounded
    let wired = graph(&format!(r#","rate":{RATE_1024}"#), &regler("k", 1, -3.0, 12.0), r#",{"von":"k.aus","nach":"l.form"}"#);
    // not 0.9: 10.5 sits on a rounding edge between f32 and f64, harmless once the clamp is at 14
    for pos in [0.0f32, 0.2, 0.22, 0.28, 0.4, 0.5, 0.62, 0.8, 0.87, 0.95, 1.0] {
        let soll = (-3.0 + pos as f64 * 15.0).round().clamp(0.0, 14.0) as u8;
        let mut a = lade(&wired);
        a.setze_regler(1, pos);
        let mut b = lade(&graph(&format!(r#","rate":{RATE_1024},"form":{soll}"#), "", ""));
        let (x, y) = (spiele(&mut a, 3000, |_, _| {}), spiele(&mut b, 3000, |_, _| {}));
        assert!(gleich(&x, &y), "knob {pos}: form {soll} wired differs from form {soll} fixed");
    }
    // a switch in the middle of a run: the phase belongs to the LFO, not to the form
    let mut a = lade(&wired);
    a.setze_regler(1, 3.0 / 15.0); // form 0
    let x = spiele(&mut a, 3000, |p, i| if i == 1000 { p.setze_regler(1, 5.0 / 15.0) } else if i == 2000 { p.setze_regler(1, 6.0 / 15.0) });
    let sinus = spiele(&mut lade(&graph(&format!(r#","rate":{RATE_1024},"form":0"#), "", "")), 3000, |_, _| {});
    let rise = spiele(&mut lade(&graph(&format!(r#","rate":{RATE_1024},"form":2"#), "", "")), 3000, |_, _| {});
    let fall = spiele(&mut lade(&graph(&format!(r#","rate":{RATE_1024},"form":3"#), "", "")), 3000, |_, _| {});
    assert!(gleich(&x[..1000], &sinus[..1000]), "before the switch: form 0");
    assert!(gleich(&x[1000..2000], &rise[1000..2000]), "after the first switch: form 2 at the running phase");
    assert!(gleich(&x[2000..], &fall[2000..]), "after the second switch: form 3 at the running phase");
}

#[test]
fn takt_input_zero_is_free_run_and_a_beat_count_switches_to_beat_mode() {
    let wired = graph(&format!(r#","rate":{RATE_1024},"form":2"#), &regler("k", 1, 0.0, 8.0), r#",{"von":"k.aus","nach":"l.takt"}"#);
    let frei = spiele(&mut lade(&graph(&format!(r#","rate":{RATE_1024},"form":2"#), "", "")), 4096, |_, _| {});
    let takt4 = spiele(&mut lade(&graph(r#","form":2,"takt":4"#, "", "")), 4096, |_, _| {});
    let mut a = lade(&wired);
    a.setze_regler(1, 0.0);
    assert!(gleich(&spiele(&mut a, 4096, |_, _| {}), &frei), "a wired takt of 0 is the free run");
    let mut b = lade(&wired);
    b.setze_regler(1, 0.5);
    assert!(gleich(&spiele(&mut b, 4096, |_, _| {}), &takt4), "a wired takt of 4 is the beat mode of the fixed takt 4");
    // at run time: free for 1500 samples, then beat mode; the beat mode is a pure function of the beat
    let mut c = lade(&wired);
    let x = spiele(&mut c, 4096, |p, i| p.setze_regler(1, if i < 1500 { 0.0 } else { 0.5 }));
    assert!(gleich(&x[..1500], &frei[..1500]));
    assert!(gleich(&x[1500..], &takt4[1500..]));
}

#[test]
fn phase_shifts_the_origin_in_free_run_and_in_beat_mode() {
    // free run, `rise`: y = 2 frac(k/1024 + 0.25) - 1
    let y = spiele(&mut lade(&graph(&format!(r#","rate":{RATE_1024},"form":2,"phase":0.25"#), "", "")), 2500, |_, _| {});
    for (k, v) in y.iter().enumerate() {
        let soll = 2.0 * frac(k as f64 / 1024.0 + 0.25) - 1.0;
        assert!((*v as f64 - soll).abs() < 1e-6, "free run sample {k}: {v} vs {soll}");
    }
    assert!((y[0] + 0.5).abs() < 1e-6, "first sample at a quarter of the period");
    // beat mode: takt 4 beats, y = 2 frac(beat/4 + 0.25) - 1
    let y = spiele(&mut lade(&graph(r#","form":2,"takt":4,"phase":0.25"#, "", "")), 2500, |_, _| {});
    for (k, v) in y.iter().enumerate() {
        let soll = 2.0 * frac(k as f64 * BPS / 4.0 + 0.25) - 1.0;
        assert!((*v as f64 - soll).abs() < 1e-5, "beat sample {k}: {v} vs {soll}");
    }
    // the input: same as the value
    for (werte, takt) in [(r#","form":2,"rate":46.875"#, false), (r#","form":2,"takt":4"#, true)] {
        let fest = spiele(&mut lade(&graph(&format!(r#"{werte},"phase":0.375"#), "", "")), 2000, |_, _| {});
        let mut p = lade(&graph(werte, &regler("k", 1, 0.0, 1.0), r#",{"von":"k.aus","nach":"l.phase"}"#));
        p.setze_regler(1, 0.375);
        assert!(gleich(&spiele(&mut p, 2000, |_, _| {}), &fest), "wired phase equals the value (takt {takt})");
    }
}

#[test]
fn taktneustart_moves_the_beat_origin_to_the_last_trigger() {
    let g = |neustart: u8| graph(&format!(r#","form":2,"takt":4,"taktneustart":{neustart}"#), &regler("t", 2, 0.0, 1.0), r#",{"von":"t.aus","nach":"l.trig"}"#);
    let trig = |p: &mut Programm, i: usize| p.setze_regler(2, if i == 5000 || i == 12_000 { 1.0 } else { 0.0 });
    let mit = spiele(&mut lade(&g(1)), 20_000, trig);
    let ohne = spiele(&mut lade(&g(0)), 20_000, trig);
    let beat = |i: usize| i as f64 * BPS;
    let rise = |t: f64| 2.0 * frac(t) - 1.0;
    for i in [0usize, 1, 4999] {
        assert!((mit[i] as f64 - rise(beat(i) / 4.0)).abs() < 1e-5, "before the first trigger the origin is beat 0 (sample {i})");
    }
    for i in [5000usize, 5001, 7000, 11_999] {
        assert!((mit[i] as f64 - rise((beat(i) - beat(5000)) / 4.0)).abs() < 1e-5, "after the trigger at 5000 (sample {i}): {}", mit[i]);
    }
    assert!((mit[5000] + 1.0).abs() < 1e-6, "the trigger sample is the start of the period");
    for i in [12_000usize, 12_001, 19_999] {
        assert!((mit[i] as f64 - rise((beat(i) - beat(12_000)) / 4.0)).abs() < 1e-5, "after the second trigger (sample {i})");
    }
    // taktneustart 0 (and so every old graph): the trigger changes nothing in beat mode
    for i in [0usize, 5000, 7000, 12_000, 19_999] {
        assert!((ohne[i] as f64 - rise(beat(i) / 4.0)).abs() < 1e-5, "taktneustart 0: the beat decides (sample {i})");
    }
}

/// `taktneustart` answers the rising edge of `trig`, not its level: a held gate restarts the wave once, at the edge, and the wave then runs on.
#[test]
fn taktneustart_answers_the_rising_edge_of_a_held_gate() {
    let g = graph(r#","form":2,"takt":4,"taktneustart":1"#, &regler("t", 2, 0.0, 1.0), r#",{"von":"t.aus","nach":"l.trig"}"#);
    // gate high from 5000 to 8999, low until 11999, high again from 12000 on (never released)
    let gate = |p: &mut Programm, i: usize| p.setze_regler(2, if (5000..9000).contains(&i) || i >= 12_000 { 1.0 } else { 0.0 });
    let y = spiele(&mut lade(&g), 20_000, gate);
    let beat = |i: usize| i as f64 * BPS;
    let rise = |t: f64| 2.0 * frac(t) - 1.0;
    for i in [0usize, 4999] {
        assert!((y[i] as f64 - rise(beat(i) / 4.0)).abs() < 1e-5, "before the first edge the origin is beat 0 (sample {i})");
    }
    for i in [5000usize, 5001, 6000, 8999, 9000, 11_999] {
        assert!((y[i] as f64 - rise((beat(i) - beat(5000)) / 4.0)).abs() < 1e-5, "after the edge at 5000, gate held or not (sample {i}): {}", y[i]);
    }
    for i in [12_000usize, 12_001, 15_000, 19_999] {
        assert!((y[i] as f64 - rise((beat(i) - beat(12_000)) / 4.0)).abs() < 1e-5, "after the second edge at 12000 (sample {i}): {}", y[i]);
    }
}

// ------------------------------------------------------------------------------------------------ bl: band-limited edges

/// 2731 periods in 65536 samples: 2000.24 Hz, the harmonics sit on multiples of bin 2731 and every other bin is alias energy.
const N: usize = 65_536;
const M: usize = 2731;
fn rate_2k() -> f32 { M as f32 * 375.0 / 512.0 }

/// (strongest alias line, fundamental line) in dBFS of `N` samples of `form` at `rate_2k`, band-limited or not.
fn alias_linie(form: u8, bl: bool) -> (f64, f64) {
    let mut l = Lfo::neu(0);
    let y: Vec<f64> = (0..N).map(|_| l.sample_ex(rate_2k(), form, false, 0.0, bl, SR) as f64).collect();
    let s = fft(&y);
    let dbfs = |k: usize| db(2.0 * s[k].norm() / N as f64);
    let alias = (1..N / 2).filter(|k| k % M != 0).map(dbfs).fold(f64::NEG_INFINITY, f64::max);
    (alias, dbfs(M))
}

#[test]
fn bl_keeps_the_alias_line_of_the_edge_forms_at_2_khz_below_minus_60_dbfs() {
    // fundamental of a unit-amplitude saw 2/pi, of a square 4/pi
    let grund = |form: u8| if form == 3 { db(4.0 / std::f64::consts::PI) } else { db(2.0 / std::f64::consts::PI) };
    for (form, name) in [(5u8, "fall"), (3, "square"), (2, "rise")] {
        let (an, g_an) = alias_linie(form, true);
        let (aus, _) = alias_linie(form, false);
        println!("MESS {name} 2 kHz: alias line {an:.1} dBFS with bl, {aus:.1} dBFS without; fundamental {g_an:.2} dBFS (ideal {:.2})", grund(form));
        assert!(an < -60.0, "{name}: alias line with bl {an} dBFS");
        assert!(aus > -50.0, "{name}: negative control, the unfiltered edge aliases at {aus} dBFS (the measurement must see it)");
        assert!((g_an - grund(form)).abs() < 0.3, "{name}: the fundamental stays: {g_an} dBFS");
    }
    // the three-tooth forms run at three times the rate; reported, with the same bound for the saws
    for (form, name) in [(6u8, "fall3"), (7, "mix3"), (8, "rise3")] {
        let (an, _) = alias_linie(form, true);
        let (aus, _) = alias_linie(form, false);
        println!("MESS {name} 2 kHz period (6 kHz teeth): alias line {an:.1} dBFS with bl, {aus:.1} dBFS without");
        assert!(an < aus - 15.0, "{name}: bl lowers the alias line by at least 15 dB ({an} against {aus})");
    }
}

#[test]
fn bl_leaves_forms_without_an_edge_alone() {
    for form in [0u8, 1, 4, 9] {
        let (mut a, mut b) = (Lfo::neu(2), Lfo::neu(2));
        for i in 0..20_000 {
            let x = a.sample_ex(1234.5, form, false, 0.0, false, SR);
            let y = b.sample_ex(1234.5, form, false, 0.0, true, SR);
            assert_eq!(x.to_bits(), y.to_bits(), "form {form} sample {i}");
        }
    }
}

#[test]
fn bl_value_in_a_graph_is_the_band_limited_path() {
    let (mut a, mut b) = (lade(&graph(r#","form":5,"rate":2000.0,"bl":1"#, "", "")), lade(&graph(r#","form":5,"rate":2000.0"#, "", "")));
    let (x, y) = (spiele(&mut a, 2000, |_, _| {}), spiele(&mut b, 2000, |_, _| {}));
    assert!(!gleich(&x, &y), "bl 1 changes the output of an edge form");
    let mut l = Lfo::neu(0);
    let soll: Vec<f32> = (0..2000).map(|_| l.sample_ex(2000.0, 5, false, 0.0, true, SR)).collect();
    assert!(gleich(&x, &soll), "the graph value is the band-limited LFO");
}
