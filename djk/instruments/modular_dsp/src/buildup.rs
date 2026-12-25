//! `buildup` block (appended after `mangler`): one move that builds to a drop. A switch (`fire`) starts a build on the next bar line of
//! the host beat that runs for 1 to 32 bars: the input thins from below (a 24 dB high-pass climbing to a chosen top), a noise or tone
//! riser grows beside it, levelled under what went in, the running material is rolled ever faster in the last part and a reverb grows.
//! Then a gap, and on the beat the build ends the output is the input again, bit for bit.
//!
//! The switch works as a tap and as a hold: tap it and the build runs to its end; hold it for a beat or longer into the build and letting
//! go drops on the next beat (the hold counts from the start of the build, so a press ahead of the bar line is never lost to a slow
//! finger). A press while a build runs drops on the next beat too (the same pad stops it); a press while it still waits for its bar line
//! takes it back; a press in the last beat before the end arms the next build on that very line. A press or a release up to a sixteenth
//! after its line counts for that line. A switch that is already on when the block starts fires nothing: a build needs a press.
//!
//! Everything hangs on the beat: a tempo change moves nothing off the grid (inside one repeat of the roll the slice is read sample by
//! sample, so a changing tempo does not crackle). When the host beat jumps (the transport starts anew, a loop wraps) a running build
//! keeps what it has done and ends on a bar line of the new clock. A bar is four beats.
//!
//! While nothing runs the output is the input bit for bit; only the level follower and the roll's listening run.
use crate::fdn::{FdnBlock, FdnParam};
use crate::osz::Rauschen;
use crate::svf::{Stufe, Svf};

/// Inputs of the node: audio x, l, r, then the controls
pub const EIN: [&str; 13] = ["x", "l", "r", "fire", "bars", "filter", "riser", "roll", "space", "gap", "mix", "curve", "tone"];
/// Values of the controls without an edge. `bars`, `roll` and `gap` are positions of `BARS`, `ROLL_DIVS` and `GAPS`.
pub const FREI: [(&str, f32); 10] = [("fire", 0.0), ("bars", 2.0), ("filter", 0.5), ("riser", 0.5), ("roll", 3.0), ("space", 0.35), ("gap", 1.0),
    ("mix", 1.0), ("curve", 0.5), ("tone", 0.0)];

/// Lengths of a build in bars
pub const BARS: [u32; 6] = [1, 2, 4, 8, 16, 32];
/// Gap before the drop, in beats (never more than half the build)
pub const GAPS: [f64; 5] = [0.0, 0.25, 0.5, 1.0, 4.0];
/// Repeat lengths of the roll in beats (1/4, 1/8, 1/16, 1/32 note); position 0 of the `roll` control is off, 1..3 the fastest it gets
pub const ROLL_DIVS: [f64; 4] = [1.0, 0.5, 0.25, 0.125];

const BAR: f64 = 4.0;
/// a press or a release this far after its line still counts for it (a sixteenth)
const LATE: f64 = 0.25;
/// a switch let go sooner than this after the press or the start of the build is a tap; a press this close to the end arms the next one
const TAP: f64 = 1.0;
/// a step of the host beat beyond this is a jump of the clock
const JUMP: f64 = 0.01;
/// the way back to the dry signal, ending on the drop (2 ms)
const FADE_OUT: f64 = 96.0;
/// the way in at the start (20 ms)
const FADE_IN: u32 = 960;
/// into and out of the gap (3 ms)
const GAP_FADE: f32 = 144.0;
/// roll slice: one beat down to 30 BPM
const SLICE: usize = 96_000;
/// a beat whose first thirty-second is below this is a rest: the roll does not repeat it
const SILENT: f32 = 1e-3;
/// high-pass corner at the start of a build; the top the Filter control sets is `HP_TOP * HP_SPAN ^ filter` (300 Hz .. 4 kHz)
const HP_FROM: f32 = 20.0;
const HP_TOP: f32 = 300.0;
const HP_SPAN: f32 = 4000.0 / 300.0;
/// riser RMS against the RMS of the loudest the input has been lately, at the top with the Riser control full (-6 dB)
const RISER_SHARE: f32 = 0.5;
/// the bars (this one and the ones before) whose loudest moment the riser is levelled against
const HEARD_BARS: usize = 4;
/// a change of the roll's source (switched on or off, another repeat length) is faded over this (2 ms)
const DECLICK: u32 = 96;
/// the built signal never goes above this (-1.2 dBFS); the knee starts at `KNEE`
const CEILING: f32 = 0.87;
const KNEE: f32 = 0.7;

/// The control values of one sample
#[derive(Clone, Copy, Debug)]
pub struct Params {
    /// the switch: on above 0.5
    pub fire: f32,
    pub bars: f32,
    /// 0..1, top of the high-pass, 300 Hz .. 4 kHz
    pub filter: f32,
    pub riser: f32,
    pub roll: f32,
    pub space: f32,
    pub gap: f32,
    pub mix: f32,
    /// 0 rises early, 1 late
    pub curve: f32,
    /// riser colour: 0 noise, 1 tone
    pub tone: f32,
}

impl Default for Params {
    fn default() -> Self {
        let v = |i: usize| FREI[i].1;
        Params { fire: v(0), bars: v(1), filter: v(2), riser: v(3), roll: v(4), space: v(5), gap: v(6), mix: v(7), curve: v(8), tone: v(9) }
    }
}

/// One build, from the press to the drop
#[derive(Clone, Copy)]
struct Run {
    /// bar line it starts on
    start: f64,
    /// beats from the start to the end
    len: f64,
    /// beats of gap before the end; follows the control until the last bar
    gap: f64,
    /// the beat an early drop was asked for
    early: Option<f64>,
    /// the press that fired it may still drop it by being let go
    held: bool,
}

impl Run {
    /// A build fired now with the controls as they stand, starting on the bar line `start`
    fn armed(p: &Params, start: f64) -> Self {
        let len = f64::from(BARS[position(p.bars, BARS.len() - 1)]) * BAR;
        Run { start, len, gap: gap_of(p, len), early: None, held: true }
    }

    #[inline]
    fn end(&self) -> f64 {
        let end = self.start + self.len;
        self.early.map_or(end, |e| e.min(end))
    }
}

/// The roll: the beat it repeats and the beat it is hearing. It hears every beat from its start, also while nothing runs, and each
/// step of the roll takes the newest beat that has sound.
struct Roll {
    play_l: Box<[f32]>,
    play_r: Box<[f32]>,
    /// samples of the beat being repeated (0: none taken)
    have: usize,
    hear_l: Box<[f32]>,
    hear_r: Box<[f32]>,
    got: usize,
    /// peak of the first thirty-second of the beat being heard
    head: f32,
    /// whether the beat being heard was heard from its start and has not been taken
    open: bool,
    /// whole beat of the host being heard
    beat: i64,
    stage: usize,
    /// the repeat that is playing (stage, count) and the sample of the slice it reads
    seg: (usize, i64),
    at: f64,
}

impl Roll {
    fn new() -> Self {
        let zero = || vec![0.0f32; SLICE].into_boxed_slice();
        Roll { play_l: zero(), play_r: zero(), have: 0, hear_l: zero(), hear_r: zero(), got: 0, head: 0.0, open: false, beat: i64::MIN,
               stage: 0, seg: (0, 0), at: 0.0 }
    }

    /// Drops the slice that repeats; the listening goes on (no allocation: only the counters)
    fn forget(&mut self) {
        self.have = 0;
        self.stage = 0;
        self.seg = (0, 0);
        self.at = 0.0;
    }

    /// One sample of the input, kept as part of the whole beat it belongs to
    fn hear(&mut self, l: f32, r: f32, beat: f64, bps: f64) {
        let whole = (beat + bps * 0.5).floor() as i64;
        if whole != self.beat {
            // a beat heard only in part would repeat off the grid
            self.open = beat - (whole as f64) < bps * 2.0;
            self.beat = whole;
            self.got = 0;
            self.head = 0.0;
        }
        if self.open && self.got < SLICE {
            self.hear_l[self.got] = l;
            self.hear_r[self.got] = r;
            if (self.got as f64) < ROLL_DIVS[3] / bps { self.head = self.head.max(l.abs()).max(r.abs()); }
            self.got += 1;
        }
    }

    /// The beat being heard becomes the one that repeats, if it has sound and at least `need` samples
    fn take(&mut self, need: f64) {
        if !self.open || self.head <= SILENT || (self.got as f64) < need { return; }
        std::mem::swap(&mut self.play_l, &mut self.hear_l);
        std::mem::swap(&mut self.play_r, &mut self.hear_r);
        self.have = self.got;
        self.open = false;
    }

    /// One sample of a running roll; it hears the input as `hear` does. `from` is the whole beat the roll starts on, `starts` the
    /// beats after it at which each repeat length begins, `fastest` the position of the Roll control, `playing` whether the sample
    /// before was a repeat. Returns the source (0 live, 1 the first beat, 2 + stage a repeat) with the sample.
    #[allow(clippy::too_many_arguments)]
    fn sample(&mut self, l: f32, r: f32, beat: f64, bps: f64, from: f64, starts: [f64; 4], fastest: usize, playing: bool) -> (usize, (f32, f32)) {
        let eps = bps * 0.5;
        let since = beat - from;
        let stage = (1..=fastest).rev().find(|&i| since + eps >= starts[i]).unwrap_or(0);
        let beats = ROLL_DIVS[stage];
        let need = beats / bps - 2.0;
        let whole = (since + eps).floor() as i64;
        // before this sample is heard: on a whole beat the beat being held is still the one just finished. A step of the roll takes
        // the newest; otherwise the first beat of the roll is taken when it ends, and another one only if there is none or what
        // there is no longer fills a repeat (the tempo fell)
        let turn = (beat + eps).floor() as i64 != self.beat;
        if whole >= 1 && (stage != self.stage || (turn && (whole == 1 || self.have == 0 || (self.have as f64) < need))) { self.take(need); }
        self.stage = stage;
        self.hear(l, r, beat, bps);
        if fastest == 0 { return (0, (l, r)); }
        if whole == 0 {
            // the first beat is heard live; one with sound at its head hands over to its repeat with a short fade
            let out = if self.head > SILENT { (((1.0 - since) / bps) / 48.0).clamp(0.0, 1.0) as f32 } else { 1.0 };
            return (1, (l * out, r * out));
        }
        // nothing with sound heard yet: the running material is never muted
        if self.have == 0 { return (0, (l, r)); }
        let phase = ((since + eps).rem_euclid(beats) - eps).max(0.0);
        let seg = (stage, ((since + eps) / beats).floor() as i64);
        if seg != self.seg || !playing {
            self.seg = seg;
            self.at = phase / bps;
        } else {
            self.at += 1.0;
        }
        let at = self.at;
        let i = (at + 0.5) as usize;
        if i >= self.have { return (2 + stage, (0.0, 0.0)); }
        // in and out at the seam of the repeat, and out where a slice taken at a faster tempo ends
        let fade = (at / 32.0).min((beats - phase) / bps / 48.0).min((self.have as f64 - at) / 48.0).clamp(0.0, 1.0) as f32;
        (2 + stage, (self.play_l[i] * fade, self.play_r[i] * fade))
    }
}

pub struct BuildUp {
    sr: f32,
    /// the beat expected next
    expect: Option<f64>,
    /// the switch as it was (true at the start: a switch that loads in the on position is no press)
    down: bool,
    press_at: f64,
    run: Option<Run>,
    /// the build armed in the last beat of the running one, starting where that one ends
    queued: Option<Run>,
    /// samples the running build has sounded
    engaged: u32,
    /// mean square of the input, averaged over about half a second
    level: f32,
    /// the loudest `level` of each of the last bars
    heard: [f32; HEARD_BARS],
    heard_bar: i64,
    /// mean square the riser of the running build is levelled against: the loudest of `heard`, and louder input after it
    riser_ref: f32,
    k_level: f32,
    k_knob: f32,
    k_raw: f32,
    /// smoothed filter, riser, space, mix, curve, tone
    s: [f32; 6],
    /// how far the rise is, smoothed
    rise: f32,
    hp: [Svf; 2],
    noise: [Rauschen; 2],
    band: [Stufe; 2],
    saw: f32,
    raw: f32,
    low_cut: [Stufe; 2],
    reverb: Box<FdnBlock>,
    gap_gain: f32,
    roll: Roll,
    /// what the roll played last: its source (see `Roll::sample`), its output, and the fade of a change
    source: usize,
    rolled: (f32, f32),
    step: (f32, f32),
    fading: u32,
}

#[inline]
fn position(v: f32, top: usize) -> usize { (v.max(0.0) + 0.5).min(top as f32) as usize }

#[inline]
fn unit(v: f32, fallback: f32) -> f32 { if v.is_finite() { v.clamp(0.0, 1.0) } else { fallback } }

/// The gap of a build of `len` beats: what the control says, at most half the build
#[inline]
fn gap_of(p: &Params, len: f64) -> f64 { GAPS[position(p.gap, GAPS.len() - 1)].min(len * 0.5) }

/// The bar line a press at `beat` fires on: the one just begun up to a sixteenth, otherwise the next
fn bar_line(beat: f64, eps: f64) -> f64 {
    let line = ((beat + eps) / BAR).floor() * BAR;
    if beat - line <= LATE + eps { line } else { line + BAR }
}

/// The beat an early drop falls on: the one just begun up to a sixteenth (at once, with the fade), otherwise the next
fn early_drop(beat: f64, bps: f64) -> f64 {
    let eps = bps * 0.5;
    let line = (beat + eps).floor();
    let line = if beat - line <= LATE + eps { line } else { line + 1.0 };
    line.max(beat + FADE_OUT * bps)
}

/// When each repeat length of the roll begins, in beats after its start, for a roll of nominally `length` beats that has `span`
/// beats until the gap: the three fast ones keep their share at the end, each starting on its own grid
fn roll_starts(span: f64, length: f64) -> [f64; 4] {
    let at = |share: f64, stage: usize| ((span - length * share) / ROLL_DIVS[stage] + 1e-9).floor().max(0.0) * ROLL_DIVS[stage];
    [0.0, at(0.5, 1), at(0.25, 2), at(0.125, 3)]
}

/// Soft ceiling of the built signal: unchanged up to the knee, never above the ceiling
#[inline]
fn ceiling(x: f32) -> f32 {
    let a = x.abs();
    if a <= KNEE { x } else { (KNEE + (CEILING - KNEE) * ((a - KNEE) / (CEILING - KNEE)).tanh()).copysign(x) }
}

impl BuildUp {
    pub fn new(sr: f32) -> Self {
        let k = |seconds: f32| 1.0 - (-1.0 / (seconds * sr)).exp();
        BuildUp {
            sr, expect: None, down: true, press_at: 0.0, run: None, queued: None, engaged: 0, level: 0.0, heard: [0.0; HEARD_BARS],
            heard_bar: i64::MIN, riser_ref: 0.0, k_level: k(0.4), k_knob: k(0.01), k_raw: k(0.01), s: [0.0; 6], rise: 0.0, hp: Default::default(),
            noise: [Rauschen::neu(701), Rauschen::neu(911)], band: Default::default(), saw: 0.0, raw: 0.1, low_cut: Default::default(),
            reverb: Box::new(FdnBlock::neu(sr, 1.2, false, 1.0)), gap_gain: 1.0, roll: Roll::new(), source: 0, rolled: (0.0, 0.0),
            step: (0.0, 0.0), fading: 0,
        }
    }

    /// Back to the state after the translation
    pub fn reset(&mut self) {
        self.expect = None;
        self.down = true;
        self.press_at = 0.0;
        self.run = None;
        self.queued = None;
        self.level = 0.0;
        self.heard = [0.0; HEARD_BARS];
        self.heard_bar = i64::MIN;
        self.noise = [Rauschen::neu(701), Rauschen::neu(911)];
        self.hp = Default::default();
        self.roll.beat = i64::MIN;
        self.clear();
    }

    /// The device slept: the beat moved on without samples, which is no jump of the transport
    pub fn slept(&mut self) { self.expect = None; }

    /// What a build leaves behind: filters, tail, slice
    fn clear(&mut self) {
        self.engaged = 0;
        self.band = Default::default();
        self.saw = 0.0;
        self.raw = 0.1;
        self.low_cut = Default::default();
        self.reverb.zuruecksetzen();
        self.gap_gain = 1.0;
        self.roll.forget();
        self.source = 0;
        self.fading = 0;
    }

    fn switch(&mut self, p: &Params, beat: f64, bps: f64) {
        let on = p.fire > 0.5;
        if on == self.down { return; }
        self.down = on;
        let eps = bps * 0.5;
        if on {
            self.press_at = beat;
            // a second press takes a build that waits behind the running one back
            if self.queued.take().is_some() { return; }
            match &mut self.run {
                None => {
                    self.run = Some(Run::armed(p, bar_line(beat, eps)));
                    self.hp = Default::default();
                    self.engaged = 0;
                }
                // still waiting for its bar line: taken back
                Some(run) if beat + eps < run.start => self.run = None,
                // the last beat before the end: the next build starts on the line this one ends on
                Some(run) if run.early.is_none() && run.end() - beat <= TAP + eps => self.queued = Some(Run::armed(p, bar_line(run.end(), eps))),
                Some(run) => {
                    run.early.get_or_insert(early_drop(beat, bps));
                    run.held = false;
                }
            }
        } else if let Some(run) = self.queued.as_mut().or(self.run.as_mut()) {
            // the hold counts from the start of the build: let go earlier and it was a tap
            let held = run.held && beat - self.press_at.max(run.start) >= TAP - eps;
            run.held = false;
            if held { run.early.get_or_insert(early_drop(beat, bps)); }
        }
    }

    /// The host beat stepped by `by`: a running build keeps what it has done and ends on a bar line of the new clock
    fn jumped(&mut self, by: f64, expected: f64, beat: f64, bps: f64) {
        self.press_at += by;
        if let Some(run) = &mut self.run {
            let done = expected - run.start;
            // the next bar line that leaves no less to run (a jump by whole bars keeps the place exactly)
            run.start = if done >= 0.0 { ((beat - done) / BAR - 0.01).ceil() * BAR } else { bar_line(beat, bps * 0.5) };
            if run.early.is_some() { run.early = Some(early_drop(beat, bps)); }
            if let Some(next) = &mut self.queued { next.start = bar_line(run.end(), bps * 0.5); }
            self.roll.forget();
        }
    }

    /// One sample. `beat` is the beat of this sample, `bps` beats per sample.
    pub fn process(&mut self, l: f32, r: f32, p: &Params, beat: f64, bps: f64) -> (f32, f32) {
        let bps = if bps > 0.0 { bps } else { 128.0 / 60.0 / f64::from(self.sr) };
        let eps = bps * 0.5;
        if let Some(e) = self.expect {
            if (beat - e).abs() > JUMP { self.jumped(beat - e, e, beat, bps); }
        }
        self.expect = Some(beat + bps);
        let clean = |v: f32| if v.is_finite() { v.clamp(-8.0, 8.0) } else { 0.0 };
        let (x, y) = (clean(l), clean(r));
        self.level += self.k_level * (0.5 * (x * x + y * y) - self.level);
        if self.level < 1e-10 { self.level = 0.0; }
        let bar = (beat / BAR).floor() as i64;
        let slot = bar.rem_euclid(HEARD_BARS as i64) as usize;
        if bar != self.heard_bar {
            self.heard_bar = bar;
            self.heard[slot] = 0.0;
        }
        self.heard[slot] = self.heard[slot].max(self.level);
        self.switch(p, beat, bps);

        let Some(mut run) = self.run else {
            self.roll.hear(x, y, beat, bps);
            return (l, r);
        };
        if beat + eps >= run.end() {
            // the drop; a build armed in the last beat starts on this very line
            self.run = self.queued.take();
            let Some(next) = self.run else {
                self.roll.hear(x, y, beat, bps);
                return (l, r);
            };
            run = next;
            self.hp = Default::default();
            self.engaged = 0;
        }
        let sr = self.sr;
        if beat + eps < run.start {
            // waiting for the bar line: the high-pass runs along at its start, so it is settled when the build begins
            self.hp[0].prozess(x, HP_FROM, 0.2, true, sr);
            self.hp[1].prozess(y, HP_FROM, 0.2, true, sr);
            self.roll.hear(x, y, beat, bps);
            return (l, r);
        }
        let knobs = [unit(p.filter, 0.5), unit(p.riser, 0.5), unit(p.space, 0.0), unit(p.mix, 1.0), unit(p.curve, 0.5), unit(p.tone, 0.0)];
        // the gap follows its control until the last bar begins; from there on it is fixed
        if beat + eps < run.start + run.len - BAR || self.engaged == 0 {
            run.gap = gap_of(p, run.len);
            if let Some(r) = &mut self.run { r.gap = run.gap; }
        }
        let build_end = run.start + run.len - run.gap;
        let in_gap = beat + eps >= build_end;
        if self.engaged == 0 {
            self.clear();
            self.s = knobs;
            self.gap_gain = if in_gap { 0.0 } else { 1.0 };
            self.riser_ref = self.heard.iter().fold(0.0, |m, v| m.max(*v));
        }
        self.engaged = self.engaged.saturating_add(1);
        for (s, k) in self.s.iter_mut().zip(knobs) { *s += self.k_knob * (k - *s); }
        let [filter, riser, space, mix, curve, tone] = self.s;

        let done = if build_end > run.start { ((beat - run.start) / (build_end - run.start)).clamp(0.0, 1.0) as f32 } else { 1.0 };
        // smoothed like the knobs: a gap or curve turned in the middle of a build moves the filter, it does not jump it
        let target = done.powf(0.5 * 6.0f32.powf(curve));
        if self.engaged == 1 { self.rise = target; }
        self.rise += self.k_knob * (target - self.rise);
        let rise = self.rise;

        // the roll takes the last quarter of the build (4 to 16 beats) before the gap, from a whole beat on
        let fastest = position(p.roll, ROLL_DIVS.len() - 1);
        let (mut source, (mut a, mut b)) = (0, (x, y));
        let length = (run.len / 4.0).clamp(4.0, 16.0).min(build_end - run.start);
        let from = (build_end - length + 1e-9).floor().max(run.start);
        let span = build_end - from;
        if span >= 1.0 && beat + eps >= from {
            (source, (a, b)) = self.roll.sample(x, y, beat, bps, from, roll_starts(span, length), fastest, self.source >= 2);
        } else {
            self.roll.hear(x, y, beat, bps);
        }
        // a change of the source (the knob turned, the next repeat length) starts from where the last one stood
        if source != self.source && self.engaged > 1 {
            self.step = (self.rolled.0 - a, self.rolled.1 - b);
            self.fading = DECLICK;
        }
        self.source = source;
        if self.fading > 0 {
            self.fading -= 1;
            let share = self.fading as f32 / DECLICK as f32;
            a += self.step.0 * share;
            b += self.step.1 * share;
        }
        self.rolled = (a, b);

        // the input thins from below
        let corner = HP_FROM * (HP_TOP * HP_SPAN.powf(filter) / HP_FROM).powf(rise);
        let a = self.hp[0].prozess(a, corner, 0.2, true, sr).2;
        let b = self.hp[1].prozess(b, corner, 0.2, true, sr).2;

        // the riser: noise through a climbing band or a climbing saw, levelled against what the input has been lately, so that a
        // sparse break does not make it pump
        let g = (std::f32::consts::PI * (300.0 * (rise * 4.6).exp2()).min(0.4 * sr) / sr).tan() as f64;
        let n: [f32; 2] = std::array::from_fn(|i| {
            let white = self.noise[i].sample();
            self.band[i].prozess(f64::from(white), g, 0.6).1 as f32
        });
        let step = 220.0 * (rise * 3.0).exp2() / sr;
        self.saw = (self.saw + step).fract();
        let mut saw = 2.0 * self.saw - 1.0;
        // polyBLEP at the wrap, so the climbing tone does not whistle
        if self.saw < step { let t = self.saw / step; saw -= t + t - t * t - 1.0; }
        else if self.saw > 1.0 - step { let t = (self.saw - 1.0) / step; saw -= t * t + t + t + 1.0; }
        let raw = [n[0] * (1.0 - tone) + saw * tone, n[1] * (1.0 - tone) + saw * tone];
        self.raw += self.k_raw * (0.5 * (raw[0] * raw[0] + raw[1] * raw[1]) - self.raw);
        self.riser_ref = self.riser_ref.max(self.level);
        let gain = (RISER_SHARE * riser * rise * (self.riser_ref / self.raw.max(1e-6)).sqrt()).min(16.0);
        let (ra, rb) = (raw[0] * gain, raw[1] * gain);

        // the gap: only the reverb tail is left
        let want = if in_gap { 0.0 } else { 1.0 };
        self.gap_gain += (want - self.gap_gain).clamp(-1.0 / GAP_FADE, 1.0 / GAP_FADE);
        let gap = self.gap_gain;
        let (a, b) = ((a + ra) * gap, (b + rb) * gap);

        // the room grows with the build; it takes no lows
        let send = space * rise;
        let cut = (std::f64::consts::PI * 300.0 / f64::from(sr)).tan();
        let ha = self.low_cut[0].prozess(f64::from(a * send), cut, std::f64::consts::SQRT_2).2 as f32;
        let hb = self.low_cut[1].prozess(f64::from(b * send), cut, std::f64::consts::SQRT_2).2 as f32;
        let room = FdnParam { mix: 1.0, decay: 1.0 + 2.5 * space, groesse: 1.2, hoch: 6000.0, tief: 0.6, modul: 0.3, pre: 10.0 };
        let (wa, wb) = self.reverb.prozess(ha, hb, &room);
        let (a, b) = (ceiling(a + wa), ceiling(b + wb));

        // in over 20 ms, out over 2 ms ending on the drop
        let left = ((run.end() - beat) / bps / FADE_OUT).clamp(0.0, 1.0) as f32;
        let weight = (self.engaged.min(FADE_IN) as f32 / FADE_IN as f32).min(left);
        let wet = mix * weight;
        if wet <= 0.0 { return (l, r); }
        (x * (1.0 - wet) + a * wet, y * (1.0 - wet) + b * wet)
    }
}
