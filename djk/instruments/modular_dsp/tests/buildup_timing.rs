//! Build Up against the shared table `daten/buildup-timing.json`: the real block runs sample by sample, and the start and the drop are read from
//! the sound (the first and the last sample that differ from the input). The page server's countdown is held to the same table
//! (djk/ui/tests/build_run.test.mjs), so what the page announces and what sounds cannot drift apart.
use baukasten_dsp::buildup::{BuildUp, Params, BARS};
use serde_json::Value;

const SR: f64 = 48_000.0;
const TABLE: &str = include_str!("daten/buildup-timing.json");
/// how far the sound may lie from the table: 2 ms (the first and the last sample of a fade are very small)
const TOLERANCE_S: f64 = 0.002;

fn position(bars: u64) -> f32 { BARS.iter().position(|&b| u64::from(b) == bars).expect("a length of the device") as f32 }

/// Broadband input that is never silent, with low end for the high-pass to take
fn input(i: usize) -> (f32, f32) {
    let t = i as f64 / SR;
    let v = 0.4 * (t * 55.0 * std::f64::consts::TAU + 0.3).sin() + 0.2 * (t * 997.0 * std::f64::consts::TAU + 0.7).sin();
    (v as f32, v as f32)
}

/// (beat first heard, beat the input is back) of one case, on the clock of that moment; None when the output stayed the input
fn run(case: &Value) -> Option<(f64, f64)> {
    let bps = case["bpm"].as_f64().unwrap() / 60.0 / SR;
    let events = case["events"].as_array().unwrap();
    let loaded_on = case["loaded_on"].as_bool().unwrap_or(false);
    let mut p = Params { fire: if loaded_on { 1.0 } else { 0.0 }, bars: position(case["bars"].as_u64().unwrap()), filter: 1.0, riser: 0.0, roll: 0.0,
        space: 0.0, gap: case["gap"].as_u64().unwrap_or(0) as f32, mix: 1.0, curve: 0.5, tone: 0.0 };
    let mut block = BuildUp::new(SR as f32);
    let (mut next, mut offset, mut heard, mut drop, mut i) = (0, 0.0f64, None, None, 0usize);
    // until four beats after the last event with nothing changed for four beats, or well past the longest build of the table
    let mut last_change = 0usize;
    loop {
        let mut beat = offset + i as f64 * bps;
        while next < events.len() && beat >= events[next]["at"].as_f64().unwrap() - 1e-9 {
            let e = &events[next];
            if let Some(v) = e["fire"].as_f64() { p.fire = v as f32; }
            if let Some(v) = e["bars"].as_u64() { p.bars = position(v); }
            if let Some(v) = e["gap"].as_u64() { p.gap = v as f32; }
            if let Some(to) = e["jump_to"].as_f64() {
                offset += to - e["at"].as_f64().unwrap();
                beat = offset + i as f64 * bps;
            }
            next += 1;
        }
        let (l, r) = input(i);
        let (a, b) = block.process(l, r, &p, beat, bps);
        if a.to_bits() != l.to_bits() || b.to_bits() != r.to_bits() {
            if heard.is_none() { heard = Some(beat); }
            drop = Some(beat + bps);
            last_change = i;
        }
        i += 1;
        let done_events = next == events.len();
        let quiet = heard.is_some() && (i - last_change) as f64 * bps > 8.0;
        if done_events && (quiet || (heard.is_none() && i as f64 * bps > 48.0)) { break; }
        assert!(i < 8_000_000, "the case does not end");
    }
    heard.zip(drop)
}

#[test]
fn start_and_drop_in_the_sound_are_those_of_the_table() {
    let table: Value = serde_json::from_str(TABLE).unwrap();
    let cases = table["cases"].as_array().unwrap();
    assert!(cases.len() >= 20);
    let mut wrong = Vec::new();
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let tolerance = TOLERANCE_S * case["bpm"].as_f64().unwrap() / 60.0;
        let got = run(case);
        let want = case["expect"].as_object().map(|e| (e["heard"].as_f64().unwrap(), e["drop"].as_f64().unwrap()));
        let same = match (got, want) {
            (None, None) => true,
            (Some((h, d)), Some((wh, wd))) => (h - wh).abs() <= tolerance && (d - wd).abs() <= tolerance,
            _ => false,
        };
        if !same { wrong.push(format!("{name}: table {want:?}, sound {got:?}")); }
    }
    assert!(wrong.is_empty(), "{} of {} cases differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}
