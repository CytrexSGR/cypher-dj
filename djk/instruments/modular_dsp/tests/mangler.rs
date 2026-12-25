//! The `mangler` block (beat-locked capture buffer): sample-exact grid, transparency, click-free changes, silence, extremes.
//! Most tests run at 120 BPM and 48 kHz: one beat is 24000 samples, one sixteenth 6000, one bar 96000.
use baukasten_dsp::mangler::{Mangler, Params, GATE, HALF, REPEAT, REVERSE, START, STOP};

const SR: f32 = 48_000.0;
const BEAT: usize = 24_000;
const HOLD_HALF: usize = 0;
const HOLD_REPEAT: usize = 1;
const HOLD_REVERSE: usize = 2;

fn bps(bpm: f64) -> f64 { bpm / 60.0 / SR as f64 }

/// A slow signal whose value identifies its time: two sines with unrelated periods
fn x(n: f64) -> f32 { (0.3 * (n * 0.0031).sin() + 0.2 * (n * 0.00047).sin()) as f32 }

fn run(samples: usize, bpm: f64, input: impl Fn(usize) -> f32, params: impl Fn(usize) -> Params) -> Vec<f32> {
    let mut m = Mangler::new(SR, 1);
    let step = bps(bpm);
    (0..samples).map(|n| {
        let v = input(n);
        m.process(v, -v, &params(n), n as f64 * step, step).0
    }).collect()
}

fn near(out: &[f32], at: usize, want: f32, what: &str) {
    assert!((out[at] - want).abs() < 2e-3, "{what}: sample {at} is {} and should be {want}", out[at]);
}

fn latched(action: f32, size: f32) -> Params { Params { action, size, ..Params::default() } }

fn held(i: usize, size: f32) -> Params {
    let mut p = Params { size, ..Params::default() };
    p.hold[i] = 1.0;
    p
}

#[test]
fn thru_is_bit_for_bit() {
    // nothing held, no action, no pattern: every other knob may stand anywhere, the output is the input, both sides
    let mut m = Mangler::new(SR, 1);
    let step = bps(170.0);
    let p = Params { size: 1.0, pitch: -12.0, decay: 1.0, chance: 0.3, filter: 0.1, mix: 0.7, speed: 1.0, ..Params::default() };
    let mut seed = 1u32;
    for n in 0..200_000 {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let l = (seed >> 8) as f32 / (1u32 << 24) as f32 - 0.5;
        let r = if n % 7 == 0 { -0.0 } else { -l };
        let (a, b) = m.process(l, r, &p, n as f64 * step, step);
        assert_eq!((a.to_bits(), b.to_bits()), (l.to_bits(), r.to_bits()), "sample {n}");
    }
}

#[test]
fn half_time_plays_each_window_at_half_speed_from_its_own_start() {
    // size 0.5 is half a bar for half time: 48000 samples. Window 1 reads 0..24000, window 2 starts again on its own downbeat
    let out = run(3 * BEAT + 100, 120.0, |n| x(n as f64), |_| latched(HALF as f32, 0.5));
    for m in [500usize, 10_000, 33_333, 47_000] {
        near(&out, m, x(m as f64 / 2.0), "window 1");
    }
    for m in [500usize, 10_000, 23_000] {
        near(&out, 2 * BEAT + m, x((2 * BEAT) as f64 + m as f64 / 2.0), "window 2");
    }
}

#[test]
fn repeat_plays_the_first_slice_live_and_then_repeats_it_on_the_grid() {
    // held from beat 1 to beat 3, size 0.5 = a sixteenth (6000 samples). The repeats pass a DC blocker: the high test tones, within 1e-2
    let out = run(5 * BEAT, 120.0, |n| y(n as f64), |n| if (BEAT..3 * BEAT).contains(&n) { held(HOLD_REPEAT, 0.5) } else { Params::default() });
    for m in [300usize, 3000, 5700] {
        near(&out, BEAT + m, y((BEAT + m) as f64), "first pass is the live hit");
        for k in 1..8 {
            let (got, want) = (out[BEAT + k * 6000 + m], y((BEAT + m) as f64));
            assert!((got - want).abs() < 1e-2, "repeat {k}, sample {m}: {got} should be {want}");
        }
    }
    // released on beat 3: the dry signal is back, bit for bit, after the crossfade
    for n in 3 * BEAT + 400..5 * BEAT {
        assert_eq!(out[n].to_bits(), y(n as f64).to_bits(), "dry after release, sample {n}");
    }
}

#[test]
fn a_press_just_after_the_grid_counts_for_it_and_an_early_press_waits() {
    // late by 500 samples: anchored on beat 1, so the second pass starts exactly a sixteenth after beat 1
    let out = run(2 * BEAT, 120.0, |n| y(n as f64), |n| if n >= BEAT + 500 { held(HOLD_REPEAT, 0.5) } else { Params::default() });
    let (got, want) = (out[BEAT + 6000 + 2000], y((BEAT + 2000) as f64));
    assert!((got - want).abs() < 1e-2, "late press is anchored on the beat: {got} should be {want}");
    // early by 2000 samples (a third of a sixteenth before beat 1): nothing happens before the beat
    let out = run(2 * BEAT, 120.0, |n| x(n as f64), |n| if n >= BEAT - 2000 { held(HOLD_REVERSE, 0.25) } else { Params::default() });
    for n in 0..BEAT {
        assert_eq!(out[n].to_bits(), x(n as f64).to_bits(), "waits for the grid, sample {n}");
    }
    near(&out, BEAT + 5000, x((BEAT - 5000) as f64), "then reverses from the beat");
}

#[test]
fn a_tap_that_ends_before_the_grid_does_nothing() {
    let out = run(2 * BEAT, 120.0, |n| x(n as f64), |n| if (BEAT - 3000..BEAT - 1000).contains(&n) { held(HOLD_REVERSE, 0.25) } else { Params::default() });
    for n in 0..2 * BEAT {
        assert_eq!(out[n].to_bits(), x(n as f64).to_bits(), "sample {n}");
    }
}

#[test]
fn reverse_plays_what_was_just_heard_backwards() {
    // size 0.25 = a quarter bar = one beat, held for two beats from beat 2
    let out = run(5 * BEAT, 120.0, |n| x(n as f64), |n| if (2 * BEAT..4 * BEAT).contains(&n) { held(HOLD_REVERSE, 0.25) } else { Params::default() });
    for m in [400usize, 9000, 23_000] {
        near(&out, 2 * BEAT + m, x((2 * BEAT - m) as f64), "first window backwards");
        near(&out, 3 * BEAT + m, x((3 * BEAT - m) as f64), "second window reverses the beat before it");
    }
}

#[test]
fn tape_stop_slows_down_over_its_size_and_stays_silent() {
    // size 0.25 = one beat: the read position is E + t - t^2/2T
    let out = run(3 * BEAT, 120.0, |n| x(n as f64), |_| latched(STOP as f32, 0.25));
    let t = 12_000.0f64;
    near(&out, 12_000, x(t - t * t / (2.0 * BEAT as f64)), "half way through the stop");
    for n in BEAT + 400..3 * BEAT {
        assert_eq!(out[n], 0.0, "stopped, sample {n}");
    }
}

#[test]
fn tape_start_spins_up_and_lands_on_the_live_signal() {
    // the first 192 samples are the crossfade from the dry signal; just after it the tape barely moves and is quiet
    let still = run(BEAT, 120.0, |_| 0.5, |_| latched(START as f32, 0.25));
    assert!(still[200] > 0.0 && still[200] < 0.1, "starts from nothing, got {}", still[200]);
    let out = run(3 * BEAT, 120.0, |n| x(n as f64), |_| latched(START as f32, 0.25));
    let u = 0.5f64;
    near(&out, BEAT / 2, x(BEAT as f64 * (2.0 * u * u - u * u * u)), "spinning up");
    for n in BEAT + 400..3 * BEAT {
        assert_eq!(out[n].to_bits(), x(n as f64).to_bits(), "live again, sample {n}");
    }
}

#[test]
fn gate_chops_the_live_signal_on_the_grid() {
    // size 0.5 = sixteenth, decay 1: open for a tenth of each period
    let out = run(BEAT, 120.0, |_| 0.5, |_| Params { decay: 1.0, ..latched(GATE as f32, 0.5) });
    for k in 0..4 {
        assert!((out[k * 6000 + 300] - 0.5).abs() < 1e-3, "open at the start of period {k}: {}", out[k * 6000 + 300]);
        assert!(out[k * 6000 + 3000].abs() < 1e-6, "closed in the middle of period {k}: {}", out[k * 6000 + 3000]);
    }
}

#[test]
fn pattern_steps_act_on_their_sixteenth_and_chance_decides() {
    // own lane: step 5 (beat 2) reverses
    let lane = |chance: f32| {
        let mut p = Params { pattern: 7.0, chance, size: 0.0, ..Params::default() };
        p.step[4] = REVERSE as f32;
        p
    };
    let never = run(4 * BEAT, 120.0, |n| x(n as f64), |_| lane(0.0));
    for n in 0..4 * BEAT {
        assert_eq!(never[n].to_bits(), x(n as f64).to_bits(), "chance 0, sample {n}");
    }
    let always = run(4 * BEAT, 120.0, |n| x(n as f64), |_| lane(1.0));
    near(&always, BEAT + 3000, x((BEAT - 3000) as f64), "step 5 reverses");
    for n in (0..BEAT).chain(BEAT + 6400..4 * BEAT) {
        assert_eq!(always[n].to_bits(), x(n as f64).to_bits(), "other steps are thru, sample {n}");
    }
    // a middle chance fires in some bars and not in others, and the same bars every time
    let bars = 16;
    let some = run(bars * 4 * BEAT, 480.0, |n| x(n as f64), |_| lane(0.5));
    let again = run(bars * 4 * BEAT, 480.0, |n| x(n as f64), |_| lane(0.5));
    assert_eq!(some, again, "same position, same throw of the dice");
    let fired = (0..bars).filter(|b| (some[b * BEAT + BEAT / 4 + 700] - x((b * BEAT + BEAT / 4 + 700) as f64)).abs() > 1e-4).count();
    assert!(fired > 2 && fired < bars - 2, "chance 0.5 fired in {fired} of {bars} bars");
}

#[test]
fn a_hold_wins_over_the_latched_action_and_gives_it_back() {
    let out = run(6 * BEAT, 120.0, |n| x(n as f64), |n| {
        let mut p = latched(STOP as f32, 0.25);
        if (2 * BEAT..3 * BEAT).contains(&n) { p.hold[HOLD_REVERSE] = 1.0; }
        p
    });
    near(&out, 2 * BEAT + 5000, x((2 * BEAT - 5000) as f64), "the hold plays");
    assert_eq!(out[4 * BEAT], 0.0, "back to the latched stop");
}

#[test]
fn the_last_pressed_hold_wins() {
    let out = run(5 * BEAT, 120.0, |n| x(n as f64), |n| {
        let mut p = Params { size: 0.25, ..Params::default() };
        if n >= BEAT { p.hold[HOLD_HALF] = 1.0; }
        if (2 * BEAT..3 * BEAT).contains(&n) { p.hold[HOLD_REVERSE] = 1.0; }
        p
    });
    near(&out, 2 * BEAT + 5000, x((2 * BEAT - 5000) as f64), "reverse pressed later");
    // the older hold comes back with its own anchor (beat 1), restarting on its quarter-bar grid
    near(&out, 3 * BEAT + 5000, x((3 * BEAT) as f64 + 2500.0), "half time again");
}

#[test]
fn silence_in_gives_silence_out_for_every_action() {
    for action in 0..=6 {
        for pattern in 0..=7 {
            let out = run(3 * BEAT, 170.0, |_| 0.0, |_| Params { pattern: pattern as f32, size: 0.5, filter: 0.1, pitch: 7.0, ..latched(action as f32, 0.5) });
            assert!(out.iter().all(|v| *v == 0.0), "action {action} pattern {pattern}");
        }
    }
}

#[test]
fn the_tail_ends_when_the_input_stops() {
    // two beats of sound, then silence; a latched repeat takes a new slice every bar, so it runs out too
    for action in 1..=6 {
        let out = run(12 * BEAT, 120.0, |n| if n < 2 * BEAT { x(n as f64) } else { 0.0 }, |_| latched(action as f32, 0.75));
        let tail = out[10 * BEAT..].iter().fold(0.0f32, |m, v| m.max(v.abs()));
        assert!(tail < 1e-9, "action {action} still sounds: {tail}");
    }
}

/// The largest sample-to-sample step of a 90 Hz sine run through `params`
fn jump(params: impl Fn(usize) -> Params, samples: usize) -> f32 {
    let sine = |n: usize| (0.8 * (n as f64 * 2.0 * std::f64::consts::PI * 90.0 / SR as f64).sin()) as f32;
    let out = run(samples, 170.0, sine, params);
    out.windows(2).fold(0.0f32, |m, w| m.max((w[1] - w[0]).abs()))
}

#[test]
fn pressing_releasing_and_restarting_do_not_click() {
    // the sine itself moves 0.0094 per sample; a hard switch would jump by up to 1.6
    for i in 0..6 {
        let j = jump(|n| if (n / 7001) % 2 == 1 { held(i, 0.5) } else { Params::default() }, 400_000);
        assert!(j < 0.03, "hold {i}: jump {j}");
    }
    for action in 1..=6 {
        for size in [0.0, 0.25, 0.5, 0.75, 1.0] {
            let j = jump(|_| latched(action as f32, size), 200_000);
            assert!(j < 0.03, "action {action} size {size}: jump {j}");
        }
    }
}

#[test]
fn riding_every_knob_end_to_end_does_not_click() {
    let ramp = |n: usize| (n as f32 / 200_000.0).min(1.0);
    for action in 1..=4 {
        let j = jump(|n| Params { pitch: -12.0 + 24.0 * ramp(n), ..latched(action as f32, 0.5) }, 200_000);
        // a repeat climbs up to three octaves, where the 90 Hz sine itself moves 0.075 per sample
        let limit = if action == REPEAT as usize { 0.09 } else { 0.05 };
        assert!(j < limit, "pitch with action {action}: {j}");
        let j = jump(|n| latched(action as f32, ramp(n)), 200_000);
        assert!(j < 0.05, "size with action {action}: {j}");
        let j = jump(|n| Params { filter: ramp(n), ..latched(action as f32, 0.5) }, 200_000);
        assert!(j < 0.05, "filter with action {action}: {j}");
        let j = jump(|n| Params { mix: ramp(n), ..latched(action as f32, 0.5) }, 200_000);
        assert!(j < 0.05, "mix with action {action}: {j}");
        // a knob thrown from one end to the other in one sample
        let j = jump(|n| Params { filter: if (n / 9000) % 2 == 0 { 0.0 } else { 1.0 }, mix: if (n / 13_000) % 2 == 0 { 0.0 } else { 1.0 }, ..latched(action as f32, 0.5) }, 200_000);
        assert!(j < 0.09, "thrown knobs with action {action}: {j}");
    }
}

#[test]
fn extremes_stay_finite_bounded_and_without_dc() {
    let mut m = Mangler::new(SR, 7);
    let mut seed = 5u32;
    let mut rand = move || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 8) as f32 / (1u32 << 24) as f32
    };
    let mut p = Params::default();
    let (mut beat, mut peak, mut sum, n) = (0.0f64, 0.0f32, 0.0f64, 1_500_000usize);
    for i in 0..n {
        if i % 997 == 0 {
            let pick = |r: f32| if r < 0.3 { 0.0 } else if r > 0.7 { 1.0 } else { r };
            p = Params { action: (rand() * 6.0).round(), size: pick(rand()), pitch: -12.0 + 24.0 * pick(rand()), decay: pick(rand()), chance: pick(rand()),
                         filter: pick(rand()), mix: pick(rand()), pattern: (rand() * 7.0).round(), speed: pick(rand()), lane: (rand() * 3.0).round(), ..p };
            p.hold = std::array::from_fn(|_| if rand() > 0.85 { 1.0 } else { 0.0 });
            p.step = std::array::from_fn(|_| (rand() * 6.0).round());
        }
        let bpm = 60.0 + 140.0 * ((i / 300_000) as f64 / 4.0);
        beat += bps(bpm);
        if i % 400_000 == 399_999 { beat -= 7.3; }   // the transport jumps back
        let v = (0.9 * (i as f64 * 0.0517).sin()) as f32;
        let (l, r) = m.process(v, v, &p, beat, bps(bpm));
        assert!(l.is_finite() && r.is_finite(), "sample {i}");
        peak = peak.max(l.abs()).max(r.abs());
        sum += l as f64;
    }
    assert!(peak < 1.6, "peak {peak}");
    assert!((sum / n as f64).abs() < 2e-3, "DC {}", sum / n as f64);
}

/// Two tones far above the DC blocker: the value identifies its time, and the blocker of the repeats leaves it alone within 1e-2
fn y(n: f64) -> f32 { (0.3 * (n * 0.31).sin() + 0.2 * (n * 0.19).sin()) as f32 }

fn noise(n: usize) -> f32 {
    let z = (n as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    ((z ^ (z >> 29)).wrapping_mul(0xBF58_476D_1CE4_E5B9) >> 40) as f32 / (1u32 << 24) as f32 - 0.5
}

/// The own lane with one single step of `action` (step index 1)
fn one_step(action: u8, size: f32, lane: f32) -> Params {
    let mut p = Params { pattern: 7.0, size, lane, ..Params::default() };
    p.step[1] = action as f32;
    p
}

#[test]
fn a_single_step_of_every_action_is_heard() {
    let mut silent = Vec::new();
    for action in [HALF, REPEAT, REVERSE, STOP, START, GATE] {
        for size in [0.0, 0.25, 0.5, 0.75, 1.0] {
            for lane in 0..4 {
                let step = BEAT / 4 << lane;
                let out = run(2 * step, 120.0, noise, |_| one_step(action, size, lane as f32));
                let heard = (step..2 * step).any(|n| (out[n] - noise(n)).abs() > 0.05);
                if !heard { silent.push((action, size, lane)); }
            }
        }
    }
    assert!(silent.is_empty(), "single steps that change nothing (action, size, lane): {silent:?}");
}

#[test]
fn a_one_step_repeat_repeats_the_first_half_of_its_step() {
    // step 2 of a one bar lane is samples 6000..12000; the Size knob asks for a sixteenth, as long as the step itself
    let out = run(BEAT, 120.0, |n| y(n as f64), |_| one_step(REPEAT, 0.5, 0.0));
    for m in [300usize, 1500, 2700] {
        assert!((out[6000 + m] - y((6000 + m) as f64)).abs() < 1e-2, "first half live, sample {m}");
        assert!((out[9000 + m] - y((6000 + m) as f64)).abs() < 1e-2, "second half repeats it, sample {m}");
    }
}

/// A kick on every beat: a sine falling from 160 to 50 Hz that dies in about 150 ms
fn kick(n: usize, bpm: f64) -> f32 {
    let t = (n as f64 * bps(bpm)).fract() * 60.0 / bpm;
    let phase = std::f64::consts::TAU * (50.0 * t + 110.0 * 0.03 * (1.0 - (-t / 0.03).exp()));
    (0.8 * phase.sin() * (-t / 0.12).exp()) as f32
}

#[test]
fn repeats_of_a_kick_leave_no_offset() {
    let mut off = Vec::new();
    for (bpm, size) in [(170.0, 0.5f32), (170.0, 0.25), (200.0, 0.0), (132.0, 0.75)] {
        for pitch in [0.0f32, -2.0, -5.0, -12.0, 7.0] {
            let beat = (1.0 / bps(bpm)) as usize;
            let out = run(6 * beat, bpm, |n| kick(n, bpm), |n| if n >= beat { Params { pitch, ..held(HOLD_REPEAT, size) } } else { Params::default() });
            let held = &out[2 * beat..6 * beat];
            let mean = held.iter().map(|v| *v as f64).sum::<f64>() / held.len() as f64;
            if mean.abs() > 0.01 { off.push((bpm, size, pitch, mean)); }
        }
    }
    assert!(off.is_empty(), "offset on held repeats (bpm, size, pitch, mean): {off:?}");
}

#[test]
fn a_press_a_little_late_starts_on_the_grid() {
    // a sixteenth is 88 ms at 170 and 117 ms at 128: a press up to half of it late belongs to the grid point just passed
    for (bpm, late_ms) in [(170.0, 25.0), (170.0, 40.0), (128.0, 35.0), (128.0, 50.0)] {
        let beat = (1.0 / bps(bpm)).round() as usize;
        let press = beat + (late_ms * 48.0) as usize;
        let out = run(2 * beat, bpm, |n| y(n as f64), |n| if n >= press { held(HOLD_REPEAT, 0.5) } else { Params::default() });
        let sixteenth = 0.25 / bps(bpm);
        for m in [800usize, 2000, 3500] {
            let at = (beat as f64 + 2.0 * sixteenth).round() as usize + m;
            let from = y((beat + m) as f64);
            assert!((out[at] - from).abs() < 0.05, "{bpm} BPM, {late_ms} ms late, sample {m}: {} should be {from}", out[at]);
        }
    }
}

#[test]
fn a_latched_repeat_thrown_in_the_middle_of_a_bar_repeats_its_own_beat() {
    let chance = |_| Params { chance: 0.5, ..latched(REPEAT as f32, 0.5) };
    let bars = 8;
    let out = run(bars * 4 * BEAT, 120.0, |n| y(n as f64), chance);
    let thrown: Vec<bool> = (0..bars * 4).map(|b| (b * BEAT + 6500..(b + 1) * BEAT - 500).any(|n| (out[n] - y(n as f64)).abs() > 0.05)).collect();
    assert!(thrown.iter().enumerate().any(|(b, t)| *t && b % 4 > 0 && !thrown[b - 1]), "no throw in the middle of a bar to look at: {thrown:?}");
    for b in (0..bars * 4).filter(|b| thrown[*b]) {
        // the run of thrown beats within the bar shares one slice, taken at its first beat
        let mut first = b;
        while first % 4 > 0 && thrown[first - 1] { first -= 1; }
        for m in [700usize, 3000, 5000] {
            let want = y((first * BEAT + m) as f64);
            assert!((out[b * BEAT + 12_000 + m] - want).abs() < 0.05, "beat {b} (run from {first}): {} should be {want}", out[b * BEAT + 12_000 + m]);
        }
    }
}

#[test]
fn throwing_pitch_or_chance_during_a_repeat_does_not_tick() {
    let j = jump(|n| Params { pitch: if (n / 9000) % 2 == 0 { -12.0 } else { 12.0 }, ..latched(REPEAT as f32, 0.5) }, 400_000);
    assert!(j < 0.09, "pitch thrown: {j}");
    let j = jump(|n| Params { chance: (n as f32 / 7000.0).fract(), ..latched(REPEAT as f32, 0.5) }, 400_000);
    assert!(j < 0.05, "chance ridden: {j}");
}

#[test]
fn reset_and_non_finite_input_leave_no_trace() {
    let mut m = Mangler::new(SR, 1);
    let step = bps(120.0);
    for n in 0..30_000 {
        let v = if n % 5000 == 4999 { f32::NAN } else { x(n as f64) };
        let (l, _) = m.process(v, v, &latched(HALF as f32, 0.5), n as f64 * step, step);
        assert!(v.is_nan() || l.is_finite(), "sample {n}");
    }
    m.reset();
    for n in 0..BEAT {
        let (l, r) = m.process(0.0, 0.0, &latched(REPEAT as f32, 0.5), n as f64 * step, step);
        assert_eq!((l, r), (0.0, 0.0), "sample {n}");
    }
}

#[test]
fn a_long_held_repeat_comes_back_to_its_own_piece_after_another_hold() {
    // Repeat held from beat 1, a Reverse tap on beats 14 and 15, more than a ring half later: the piece grabbed on beat 1 is looped again,
    // on the grid, for as long as the pad is held (also after the ring has long passed it)
    let out = run(32 * BEAT, 120.0, |n| y(n as f64), |n| {
        let mut p = if n >= BEAT { held(HOLD_REPEAT, 0.5) } else { Params::default() };
        if (14 * BEAT..15 * BEAT).contains(&n) { p.hold[HOLD_REVERSE] = 1.0; }
        p
    });
    for beat in [16usize, 20, 24, 30] {
        for m in [300usize, 3000, 5700] {
            let (got, want) = (out[beat * BEAT + m], y((BEAT + m) as f64));
            assert!((got - want).abs() < 1e-2, "beat {beat}, sample {m}: {got} should be {want}");
        }
    }
}
