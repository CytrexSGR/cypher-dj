//! audit U37: the LFO phase accumulates in f64. An f32 sum rounds a small increment to whole ulps (5.96e-8 in [0.5, 1)): a slow
//! LFO ran at the wrong speed and below about 0.0014 Hz the phase stopped at 0.5 for good (drift.rs moved to f64 for the same reason).
use baukasten_dsp::lfo::Lfo;

const SR: f32 = 48_000.0;

/// The f32 accumulator the LFO had before (reference for the size of the change).
struct AltLfo {
    phase: f32,
}
impl AltLfo {
    fn sample(&mut self, rate_hz: f32, form: u8, sr: f32) -> f32 {
        let t = self.phase;
        let y = match form {
            0 => (std::f32::consts::TAU * t).sin(),
            1 => 1.0 - 4.0 * (t - 0.5).abs(),
            _ => 2.0 * t - 1.0,
        };
        self.phase += (rate_hz / sr).clamp(0.0, 0.5);
        if self.phase >= 1.0 {
            self.phase -= 1.0;
        }
        y
    }
}

#[test]
fn slow_lfo_keeps_running() {
    // 0.001 Hz: a 1000 s period. After 1200 s the saw (form 2) is at 0.2 of its second period: 2 * 0.2 - 1.0
    let mut l = Lfo::neu(0);
    let mut y = 0.0;
    for _ in 0..(1200 * 48_000) {
        y = l.sample(0.001, 2, false, SR);
    }
    assert!((y - (-0.6)).abs() < 2e-3, "saw after 1200 s at 0.001 Hz: {y} (stuck phase 0.5 gives 0.0)");
}

#[test]
fn first_wrap_of_a_100_s_sweep_is_at_100_s() {
    // 0.01 Hz, saw: the output falls from near +1 to -1 at the wrap. The f32 sum wrapped at 108.19 s.
    let mut l = Lfo::neu(0);
    let mut davor = -1.0f32;
    let mut wrap = None;
    for i in 0..(120 * 48_000usize) {
        let y = l.sample(0.01, 2, false, SR);
        if y < davor - 1.0 {
            wrap = Some(i);
            break;
        }
        davor = y;
    }
    let wrap = wrap.expect("no wrap in 120 s");
    println!("first wrap of 0.01 Hz at sample {wrap} (4 800 000 expected)");
    assert!((wrap as i64 - 4_800_000).abs() <= 2, "first wrap at sample {wrap}");
}

#[test]
fn size_of_the_change_at_audible_rates() {
    // not an assertion on the old behaviour: the maximum sample difference between the old f32 accumulator and the new one over 60 s
    for (rate, form) in [(0.5f32, 0u8), (1.0, 0), (5.0, 0), (5.0, 1), (0.1, 2), (0.02, 0), (0.005, 2)] {
        let (mut neu, mut alt) = (Lfo::neu(0), AltLfo { phase: 0.0 });
        let mut dmax = 0.0f32;
        for _ in 0..(60 * 48_000) {
            let a = neu.sample(rate, form, false, SR);
            let b = alt.sample(rate, form, SR);
            dmax = dmax.max((a - b).abs());
        }
        println!("rate {rate} Hz form {form}: max sample difference f32 vs f64 over 60 s = {dmax:.3e}");
    }
}
