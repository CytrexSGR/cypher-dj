//! Beat mangler (appended after `dichte`): a beat-locked capture buffer with crossfaded read heads. Actions: thru, half time, repeat,
//! reverse, tape stop, tape start, gate. Three sources choose the action, the first that has one wins: a held control (the one pressed
//! last), the latched Action knob, the 16-step lane of the chosen pattern.
//!
//! Positions are samples in the ring, grid points are beats of the host clock, so every restart lands on the grid at any tempo. The
//! dry path has no latency and no processing: while no head but thru sounds, the output is the input bit for bit.

/// Action codes, the values of the Action knob and of the step knobs
pub const THRU: u8 = 0;
pub const HALF: u8 = 1;
pub const REPEAT: u8 = 2;
pub const REVERSE: u8 = 3;
pub const STOP: u8 = 4;
pub const START: u8 = 5;
pub const GATE: u8 = 6;

/// The action of each held control, in the order of the hold inputs
pub const HOLD_ACTIONS: [u8; 6] = [HALF, REPEAT, REVERSE, STOP, START, GATE];
pub const STEPS: usize = 16;

/// Size knob positions of `repeat` and `gate`, in beats: 1/64, 1/32, 1/16, 1/8, 1/4 note
const SHORT: [f64; 5] = [0.0625, 0.125, 0.25, 0.5, 1.0];
/// Size knob positions of half time, reverse and the tape, in beats: 1/8, 1/4, 1/2, 1, 2 bars
const LONG: [f64; 5] = [0.5, 1.0, 2.0, 4.0, 8.0];
/// reverse never takes more than one bar
const REVERSE_MAX: f64 = 4.0;
/// lane step length in beats per Lane knob position: the 16 steps last 1, 2, 4 or 8 bars
const LANE_STEP: [f64; 4] = [0.25, 0.5, 1.0, 2.0];
/// presses and latched changes take effect on this grid (beats), a press up to this share of a step late counts for the step begun
const PRESS_GRID: f64 = 0.25;
const PRESS_LATE: f64 = 0.5;

const T: u8 = THRU;
const H: u8 = HALF;
const R: u8 = REPEAT;
const V: u8 = REVERSE;
const S: u8 = STOP;
const G: u8 = GATE;
/// The factory lanes of Pattern 1..6 (0 is off, 7 the step knobs)
const PATTERNS: [[u8; STEPS]; 6] = [
    [T, T, T, T, T, T, T, T, H, H, H, H, H, H, H, H], // half: the second half of the lane
    [T, T, T, T, T, T, T, T, T, T, T, T, R, R, R, R], // roll: the last quarter
    [T, T, T, T, T, T, T, T, T, T, T, T, V, V, V, V], // reverse: the last quarter
    [T, T, T, T, T, T, T, T, T, T, T, T, S, S, S, S], // stop: the last quarter
    [T, T, T, T, T, T, R, R, T, T, V, V, T, R, T, R], // chops
    [T, R, T, T, G, G, T, V, T, T, R, R, H, H, S, S], // broken
];
pub const PATTERN_STEPS: u8 = 7;

/// ring length in samples (power of two): 10.9 s at 48 kHz, more than two bars at 60 BPM and the longest reach of a head
const RING: usize = 1 << 19;
/// slice length: one beat at 60 BPM, the longest repeat
const SLICE: usize = 1 << 16;
/// crossfade lengths in samples: when the action changes, and at a restart of the same action
const FADE_CHANGE: u32 = 192;
const FADE_RESTART: u32 = 96;

/// The knob values of one sample, in the units of the graph knobs
#[derive(Clone, Copy, Debug)]
pub struct Params {
    pub action: f32,
    /// 0..1, five positions
    pub size: f32,
    /// semitones -12..12
    pub pitch: f32,
    pub decay: f32,
    pub chance: f32,
    /// 0..1, the middle is off, below low-pass, above high-pass
    pub filter: f32,
    pub mix: f32,
    pub pattern: f32,
    /// repeat speed-up 0..1
    pub speed: f32,
    /// lane length 0..3
    pub lane: f32,
    /// held controls in the order of `HOLD_ACTIONS`, on above 0.5
    pub hold: [f32; 6],
    pub step: [f32; STEPS],
}

impl Default for Params {
    fn default() -> Self {
        Params { action: 0.0, size: 0.5, pitch: 0.0, decay: 0.0, chance: 1.0, filter: 0.5, mix: 1.0, pattern: 0.0, speed: 0.0, lane: 0.0,
                 hold: [0.0; 6], step: [0.0; STEPS] }
    }
}

/// What should sound now: an action and the grid point it started on
#[derive(Clone, Copy, PartialEq)]
struct Wish {
    act: u8,
    anchor: f64,
    /// the beat the current window, pass or run started on
    start: f64,
    /// Size position the head was started with: a change starts a new head, so it is crossfaded
    size: u8,
}

const DRY: Wish = Wish { act: THRU, anchor: 0.0, start: 0.0, size: 0 };

#[derive(Clone, Copy)]
struct Head {
    wish: Wish,
    /// repeats since the anchor (`repeat`); pass 0 is the live hit
    pass: u32,
    /// absolute sample position in the ring, or the offset into the slice for a repeat pass
    pos: f64,
    /// which of the two slice buffers a repeat reads
    slot: usize,
    /// a faster repeat has run through its slice at least once
    looped: bool,
    /// speed of this repeat pass, taken when it started: a knob thrown inside a pass would make a tick
    speed: f64,
}

impl Head {
    /// a repeated piece (pass 0 is the live hit)
    fn repeats(&self) -> bool { self.wish.act == REPEAT && self.pass > 0 }
}

const IDLE: Head = Head { wish: DRY, pass: 0, pos: 0.0, slot: 0, looped: false, speed: 1.0 };

/// A control that takes effect on the grid
#[derive(Clone, Copy, Default)]
struct Press {
    /// the value wanted (0 = released)
    want: u8,
    /// waiting for this beat
    wait: Option<f64>,
    /// what is in effect: the value and its anchor
    on: u8,
    anchor: f64,
    /// press order
    order: u64,
}

impl Press {
    #[inline]
    fn update(&mut self, want: u8, beat: f64, eps: f64, count: &mut u64) {
        if want != self.want {
            self.want = want;
            if want == 0 {
                self.wait = None;
                self.on = 0;
            } else {
                let step = ((beat + eps) / PRESS_GRID).floor();
                let late = (beat - step * PRESS_GRID) / PRESS_GRID;
                self.wait = Some(if late < PRESS_LATE { step * PRESS_GRID } else { (step + 1.0) * PRESS_GRID });
            }
        }
        if let Some(at) = self.wait {
            if beat + eps >= at {
                self.wait = None;
                self.on = self.want;
                self.anchor = at;
                *count += 1;
                self.order = *count;
            }
        }
    }
}

struct Slice {
    l: Box<[f32]>,
    r: Box<[f32]>,
    /// ring position of the first sample
    from: u64,
    len: usize,
    /// anchor (beat) of the hold this piece was grabbed for
    anchor: f64,
}

#[derive(Clone, Copy, Default)]
struct Svf {
    s1: f32,
    s2: f32,
}

impl Svf {
    #[inline]
    fn run(&mut self, x: f32, g: f32, k: f32, high: bool) -> f32 {
        let a = 1.0 / (1.0 + g * (g + k));
        let v1 = a * (self.s1 + g * (x - self.s2));
        let v2 = self.s2 + g * v1;
        self.s1 = 2.0 * v1 - self.s1;
        self.s2 = 2.0 * v2 - self.s2;
        if high { x - k * v1 - v2 } else { v2 }
    }
}

pub struct Mangler {
    sr: f32,
    seed: u32,
    l: Box<[f32]>,
    r: Box<[f32]>,
    slices: [Slice; 2],
    /// absolute count of samples written
    at: u64,
    /// the beat expected next; a jump of the transport starts over
    expect: Option<f64>,
    holds: [Press; 6],
    latch: Press,
    count: u64,
    head: Head,
    old: Head,
    fade: u32,
    fade_len: u32,
    filter_pos: f32,
    mix_now: f32,
    decay_now: f32,
    /// false until the first sample: the smoothers then jump to their knobs
    settled: bool,
    k_smooth: f32,
    /// DC blocker of the repeats, a high-pass at 15 Hz
    k_dc: f32,
    dc: [f32; 2],
    svf: [Svf; 2],
    spitze: crate::spitze::Spitze,
}

fn hash(seed: u32, slot: i64) -> f32 {
    // splitmix64 over the slot number: the same place in the song throws the same dice
    let mut z = (slot as u64).wrapping_add((seed as u64) << 40).wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    ((z ^ (z >> 31)) >> 40) as f32 / (1u32 << 24) as f32
}

/// Four-point cubic read between `y[1]` and `y[2]`: a slowed tape keeps its highs clean; on a whole sample it is that sample
#[inline]
fn hermite(y: [f32; 4], f: f32) -> f32 {
    let c1 = 0.5 * (y[2] - y[0]);
    let c2 = y[0] - 2.5 * y[1] + 2.0 * y[2] - 0.5 * y[3];
    let c3 = 0.5 * (y[3] - y[0]) + 1.5 * (y[1] - y[2]);
    ((c3 * f + c2) * f + c1) * f + y[1]
}

#[inline]
fn index(v: f32, top: usize) -> usize { (v.max(0.0) + 0.5).min(top as f32) as usize }

#[inline]
fn knob_position(v: f32) -> usize { (v.clamp(0.0, 1.0) * 4.0 + 0.5) as usize }

impl Mangler {
    pub fn new(sr: f32, seed: u32) -> Self {
        let zero = |n: usize| vec![0.0f32; n].into_boxed_slice();
        let slice = || Slice { l: zero(SLICE), r: zero(SLICE), from: 0, len: 0, anchor: 0.0 };
        Mangler {
            sr, seed, l: zero(RING), r: zero(RING), slices: [slice(), slice()], at: RING as u64, expect: None, holds: Default::default(),
            latch: Press::default(), count: 0, head: IDLE, old: IDLE, fade: 0, fade_len: 0, filter_pos: 0.5, mix_now: 1.0, decay_now: 0.0, settled: false,
            k_smooth: 1.0 - (-1.0 / (0.008 * sr)).exp(), k_dc: 1.0 - (-std::f32::consts::TAU * 15.0 / sr).exp(), dc: [0.0; 2], svf: Default::default(), spitze: Default::default(),
        }
    }

    pub fn reset(&mut self) {
        self.l.fill(0.0);
        self.r.fill(0.0);
        for s in self.slices.iter_mut() {
            s.l.fill(0.0);
            s.r.fill(0.0);
            s.len = 0;
        }
        self.at = RING as u64;
        self.settled = false;
        self.forget();
    }

    /// The device slept: the beat moved on without samples, which is no jump of the transport. A latched tape stays stopped.
    pub fn slept(&mut self) { self.expect = None; }

    /// Everything that hangs on the grid: after a reset or a jump of the transport
    pub fn forget(&mut self) {
        self.expect = None;
        self.holds = Default::default();
        self.latch = Press::default();
        self.head = IDLE;
        self.old = IDLE;
        self.fade = 0;
        self.fade_len = 0;
        self.svf = Default::default();
        self.dc = [0.0; 2];
    }

    /// Which action the step knobs or the factory lane name at step `i`
    fn lane_action(p: &Params, pattern: u8, i: usize) -> u8 {
        if pattern == PATTERN_STEPS { index(p.step[i], GATE as usize) as u8 } else { PATTERNS[pattern as usize - 1][i] }
    }

    /// The window of `act` with the Size knob, in beats
    fn length(act: u8, size: usize) -> f64 {
        match act {
            REPEAT | GATE => SHORT[size],
            REVERSE => LONG[size].min(REVERSE_MAX),
            _ => LONG[size],
        }
    }

    /// The largest Size position of `act` that still does something inside a lane run of `run` beats: a repeat needs room for the live
    /// hit and one repeat (half the run), a gate for one of its periods
    fn size_within(act: u8, run: f64) -> usize {
        let room = match act {
            REPEAT => run * 0.5,
            GATE => run,
            _ => return SHORT.len() - 1,
        };
        SHORT.iter().rposition(|l| *l <= room).unwrap_or(0)
    }

    /// The action and the anchor the three sources ask for at `beat`, and the largest Size position it may take
    fn source(&self, p: &Params, beat: f64, eps: f64) -> (u8, f64, usize) {
        let size = knob_position(p.size);
        let free = SHORT.len() - 1;
        const DRY_SOURCE: (u8, f64, usize) = (THRU, 0.0, SHORT.len() - 1);
        if let Some(h) = self.holds.iter().filter(|h| h.on != 0).max_by_key(|h| h.order) {
            return (h.on, h.anchor, free);
        }
        if self.latch.on != 0 {
            let act = self.latch.on;
            let len = Self::length(act, size).max(1.0);
            let slot = ((beat + eps) / len).floor() as i64;
            if hash(self.seed, slot) >= p.chance { return DRY_SOURCE; }
            if act != REPEAT { return (act, self.latch.anchor, free); }
            // a latched repeat takes a new slice every bar, so it follows the music and ends when the music ends. With Chance, a throw
            // repeats its own beat: the slice starts where the run of thrown beats inside this bar starts
            let bar = (((beat + eps) / 4.0).floor() * 4.0 / len) as i64;
            let mut first = slot;
            while first > bar && hash(self.seed, first - 1) < p.chance { first -= 1; }
            return (act, self.latch.anchor.max(first as f64 * len), free);
        }
        let pattern = index(p.pattern, PATTERN_STEPS as usize) as u8;
        if pattern == 0 { return DRY_SOURCE; }
        let step = LANE_STEP[index(p.lane, 3)];
        let n = ((beat + eps) / step).floor() as i64;
        let i = n.rem_euclid(STEPS as i64) as usize;
        let act = Self::lane_action(p, pattern, i);
        if act == THRU { return DRY_SOURCE; }
        // the run of equal steps is one action: it starts on its first step and throws the dice once
        let mut first = i;
        while first > 0 && Self::lane_action(p, pattern, first - 1) == act { first -= 1; }
        let mut last = i;
        while last + 1 < STEPS && Self::lane_action(p, pattern, last + 1) == act { last += 1; }
        let start = n - (i - first) as i64;
        if hash(self.seed, start) >= p.chance { return DRY_SOURCE; }
        (act, start as f64 * step, Self::size_within(act, (last - first + 1) as f64 * step))
    }

    /// The head wanted at `beat`: the window, pass or run of the action
    fn wish(&self, p: &Params, beat: f64, eps: f64) -> Wish {
        let (act, anchor, max_size) = self.source(p, beat, eps);
        let size = knob_position(p.size).min(max_size);
        let len = Self::length(act, size);
        let start = match act {
            THRU => return DRY,
            HALF | REVERSE => anchor.max(((beat + eps) / len).floor() * len),
            REPEAT => {
                let halvings = (((beat - anchor).max(0.0) * p.speed.clamp(0.0, 1.0) as f64 * 2.0 + eps).floor() as i32).min(8);
                let len = (len * 0.5f64.powi(halvings)).max(SHORT[0]);
                anchor + ((beat - anchor + eps) / len).floor().max(0.0) * len
            }
            START if beat + eps >= anchor + len => return DRY,
            _ => anchor,
        };
        Wish { act, anchor, start, size: size as u8 }
    }

    #[inline]
    fn half_speed(p: &Params) -> f64 { (0.5 * (2.0f64).powf(p.pitch.clamp(-12.0, 12.0).round() as f64 / 12.0)).clamp(0.25, 1.0) }

    #[inline]
    fn reverse_speed(p: &Params) -> f64 { (2.0f64).powf(p.pitch.clamp(-12.0, 12.0).round() as f64 / 12.0) }

    #[inline]
    fn repeat_speed(p: &Params, pass: u32) -> f64 { (2.0f64).powf(p.pitch.clamp(-12.0, 12.0).round() as f64 * pass as f64 / 12.0).clamp(0.125, 8.0) }

    /// Makes `wish` the sounding head
    fn switch(&mut self, p: &Params, wish: Wish, beat: f64, bps: f64) {
        let same = wish.act == self.head.wish.act;
        let again = wish.act == REPEAT && same && wish.anchor == self.head.wish.anchor;
        let elapsed = ((beat - wish.start) / bps).max(0.0);
        let from = self.at as f64 - elapsed;
        let mut head = Head { wish, slot: self.head.slot, ..IDLE };
        match wish.act {
            HALF => head.pos = from + elapsed * Self::half_speed(p),
            REVERSE => head.pos = from - elapsed * Self::reverse_speed(p),
            REPEAT => {
                if again {
                    head.pass = self.head.pass + 1;
                    head.speed = Self::repeat_speed(p, head.pass);
                    head.pos = elapsed * head.speed;
                    let len = Self::repeat_length(p, wish, bps).min((SLICE - 2) as f64);
                    if head.pos >= len {
                        head.pos %= len;
                        head.looped = true;
                    }
                } else {
                    let back = ((beat - wish.anchor) / bps).max(0.0).round() as u64;
                    let reach = RING as u64 / 2;
                    // held longer than `reach` the start of the hold cannot be taken from the ring any more: the slot that still has this
                    // piece (another action came between) takes over again, and with none the piece is the pass that runs now
                    let kept = [self.head.slot, 1 - self.head.slot].into_iter().find(|&i| {
                        let s = &self.slices[i];
                        back > reach && s.len > 0 && s.anchor == wish.anchor && (s.len >= SLICE || self.at.saturating_sub(s.from + s.len as u64) < reach)
                    });
                    head.slot = kept.unwrap_or(1 - self.head.slot);
                    if kept.is_none() {
                        let s = &mut self.slices[head.slot];
                        (s.anchor, s.len) = (wish.anchor, 0);
                        s.from = if back > reach { from.max(0.0).round() as u64 } else { self.at.saturating_sub(back) };
                    }
                }
            }
            STOP | START => {
                let len = Self::length(wish.act, wish.size as usize) / bps;
                let u = (elapsed / len).min(1.0);
                let travelled = if wish.act == STOP { u - u * u / 2.0 } else { 2.0 * u * u - u * u * u };
                head.pos = self.at as f64 - elapsed + len * travelled;
            }
            _ => {}
        }
        self.old = self.head;
        self.head = head;
        self.fade = 0;
        self.fade_len = if same { FADE_RESTART } else { FADE_CHANGE };
    }

    #[inline]
    fn ring(&self, pos: f64) -> (f32, f32) {
        let newest = self.at as f64;
        let pos = pos.clamp(newest - (RING - 4) as f64, newest);
        let i = pos as u64;
        let f = (pos - i as f64) as f32;
        let at = |k: u64| k.min(self.at) as usize & (RING - 1);
        let k = [at(i - 1), at(i), at(i + 1), at(i + 2)];
        (hermite(k.map(|k| self.l[k]), f), hermite(k.map(|k| self.r[k]), f))
    }

    #[inline]
    fn slice(&self, slot: usize, offset: f64) -> (f32, f32) {
        let s = &self.slices[slot];
        let i = offset as usize;
        if i >= 1 && i + 2 < s.len {
            let f = (offset - i as f64) as f32;
            let k = [i - 1, i, i + 1, i + 2];
            (hermite(k.map(|k| s.l[k]), f), hermite(k.map(|k| s.r[k]), f))
        } else {
            self.ring(s.from as f64 + offset)
        }
    }

    /// One sample of `head` (left, right, 1 when it is not the dry signal), and the head moves on
    fn sound(&self, head: &mut Head, dry: (f32, f32), p: &Params, beat: f64, bps: f64) -> (f32, f32, f32) {
        let w = head.wish;
        let elapsed = (beat - w.start).max(0.0);
        let decay = self.decay_now;
        // decay fades a half or reverse window by up to 6 dB per beat, the repeats by up to 24 dB per beat
        let fade = |db: f64| if decay > 0.0 { (10.0f64).powf(-db * decay as f64 / 20.0) as f32 } else { 1.0 };
        let ((l, r), gain) = match w.act {
            HALF => {
                let v = self.ring(head.pos);
                head.pos += Self::half_speed(p);
                (v, fade(6.0 * elapsed))
            }
            REVERSE => {
                let v = self.ring(head.pos);
                head.pos -= Self::reverse_speed(p);
                (v, fade(6.0 * elapsed))
            }
            REPEAT => {
                if head.pass == 0 {
                    (dry, 1.0)
                } else {
                    let speed = head.speed;
                    let len = Self::repeat_length(p, w, bps).min((SLICE - 2) as f64);
                    // a faster repeat runs through the slice more than once inside its pass and dips for 32 samples at that seam. Every other
                    // head reads on past the end of the slice, where the recording simply continues: the pass that fades out makes no step
                    let loops = speed > 1.0;
                    let offset = head.pos;
                    let to_end = len - offset;
                    let near = if head.looped { offset.min(to_end) } else { to_end };
                    let seam = if loops && to_end >= 0.0 { (near / (32.0 * speed)).min(1.0) as f32 } else { 1.0 };
                    head.pos += speed;
                    if loops && offset < len && head.pos >= len {
                        head.pos -= len;
                        head.looped = true;
                    }
                    let level = fade(24.0 * (w.start - w.anchor));
                    (self.slice(head.slot, offset), seam * level)
                }
            }
            STOP | START => {
                let len = Self::length(w.act, w.size as usize);
                let u = (elapsed / len).min(1.0);
                let speed = if w.act == STOP { 1.0 - u } else { u * (4.0 - 3.0 * u) };
                let v = if speed > 0.0 { self.ring(head.pos) } else { (0.0, 0.0) };
                head.pos += speed;
                // the slowest part fades out, so a standing tape leaves no offset
                (v, (speed * 4.0).min(1.0) as f32)
            }
            GATE => {
                let period = Self::length(GATE, w.size as usize);
                let duty = 0.75 - 0.65 * decay as f64;
                let t = (beat - ((beat + bps * 0.5) / period).floor() * period).max(0.0) / bps;
                let open = duty * period / bps;
                let env = (t / 96.0).min((open - t) / 144.0).clamp(0.0, 1.0) as f32;
                (dry, env)
            }
            _ => return (dry.0, dry.1, 0.0),
        };
        (l * gain, r * gain, 1.0)
    }

    /// Length of one repeat in samples, as its pass was started
    fn repeat_length(p: &Params, w: Wish, bps: f64) -> f64 {
        let halvings = (((w.start - w.anchor).max(0.0) * p.speed.clamp(0.0, 1.0) as f64 * 2.0 + 1e-6).floor() as i32).min(8);
        (SHORT[w.size as usize] * 0.5f64.powi(halvings)).max(SHORT[0]) / bps
    }

    fn capture(&mut self) {
        for s in self.slices.iter_mut() {
            // a few samples per call catch up with a start that lies behind
            for _ in 0..4 {
                let next = s.from + s.len as u64;
                if s.len >= SLICE || next > self.at || self.at - next >= (RING / 2) as u64 { break; }
                let i = next as usize & (RING - 1);
                s.l[s.len] = self.l[i];
                s.r[s.len] = self.r[i];
                s.len += 1;
            }
        }
    }

    /// One sample. `beat` is the beat of this sample, `bps` beats per sample.
    pub fn process(&mut self, l: f32, r: f32, p: &Params, beat: f64, bps: f64) -> (f32, f32) {
        let bps = if bps > 0.0 { bps } else { 128.0 / 60.0 / self.sr as f64 };
        let clean = |v: f32| if v.is_finite() { v } else { 0.0 };
        self.at += 1;
        let w = self.at as usize & (RING - 1);
        (self.l[w], self.r[w]) = (clean(l), clean(r));
        self.spitze.merke(self.l[w]);
        self.spitze.merke(self.r[w]);
        if self.expect.is_some_and(|e| (beat - e).abs() > 0.01) { self.forget(); }
        self.expect = Some(beat + bps);
        let eps = bps * 0.5;
        for (i, h) in self.holds.iter_mut().enumerate() {
            // strictly above the middle: a graph loaded without its panel stands at 0.5 on every knob and must not hold everything
            h.update(if p.hold[i] > 0.5 { HOLD_ACTIONS[i] } else { 0 }, beat, eps, &mut self.count);
        }
        self.latch.update(index(p.action, GATE as usize) as u8, beat, eps, &mut self.count);
        if self.fade >= self.fade_len {
            let wish = self.wish(p, beat, eps);
            if wish != self.head.wish { self.switch(p, wish, beat, bps); }
        }
        if self.head.wish.act == REPEAT { self.capture(); }

        let mix = p.mix.clamp(0.0, 1.0);
        let filter = p.filter.clamp(0.0, 1.0);
        let decay = p.decay.clamp(0.0, 1.0);
        if !self.settled {
            self.settled = true;
            (self.mix_now, self.filter_pos, self.decay_now) = (mix, filter, decay);
        }
        self.decay_now += (decay - self.decay_now) * self.k_smooth;
        self.mix_now += (mix - self.mix_now) * self.k_smooth;
        self.filter_pos += (filter - self.filter_pos) * self.k_smooth;

        let fading = self.fade < self.fade_len;
        if !fading && self.head.wish.act == THRU {
            self.svf = Default::default();
            self.dc = [0.0; 2];
            return (l, r);
        }
        let dry = (clean(l), clean(r));
        let t = if fading { self.fade as f32 / self.fade_len as f32 } else { 1.0 };
        let mut head = self.head;
        let (mut a, mut b, mut wet) = self.sound(&mut head, dry, p, beat, bps);
        self.head = head;
        a *= t * wet;
        b *= t * wet;
        wet *= t;
        // what the repeated pieces put into the mix, and their share of it
        let (mut ra, mut rb, mut share) = if head.repeats() { (a, b, wet) } else { (0.0, 0.0, 0.0) };
        if fading {
            let mut old = self.old;
            let (c, d, was) = self.sound(&mut old, dry, p, beat, bps);
            self.old = old;
            let u = (1.0 - t) * was;
            a += c * u;
            b += d * u;
            wet += u;
            if old.repeats() { (ra, rb, share) = (ra + c * u, rb + d * u, share + u); }
            self.fade += 1;
        }
        if wet <= 0.0 { return (l, r); }
        // A piece of a wave repeated does not swing around zero (a slow repeat reads only its start), and neither does the crossfade at
        // each restart: a DC blocker over the sum of the repeats, weighted by their share, so it comes and goes without a step
        self.dc[0] += self.k_dc * (ra - share * self.dc[0]);
        self.dc[1] += self.k_dc * (rb - share * self.dc[1]);
        a -= share * self.dc[0];
        b -= share * self.dc[1];
        let (a, b) = self.tone(a, b);
        let m = self.mix_now;
        let keep = 1.0 - m * wet;
        (dry.0 * keep + a * m, dry.1 * keep + b * m)
    }

    /// The DJ filter of the mangled signal: the middle is off, left closes a low-pass, right opens a high-pass
    fn tone(&mut self, a: f32, b: f32) -> (f32, f32) {
        let side = self.filter_pos - 0.5;
        let amount = ((side.abs() - 0.005) / 0.03).clamp(0.0, 1.0);
        let far = (side.abs() * 2.0).min(1.0);
        let high = side > 0.0;
        let hz = if high { 20.0 * (300.0f32).powf(far) } else { 20_000.0 * (0.0075f32).powf(far) };
        let g = (std::f32::consts::PI * hz.min(0.45 * self.sr) / self.sr).tan();
        let fa = self.svf[0].run(a, g, 1.1, high);
        let fb = self.svf[1].run(b, g, 1.1, high);
        (a + (fa - a) * amount, b + (fb - b) * amount)
    }
}

impl crate::spitze::Gedaechtnis for Mangler {
    fn spitze_nehmen(&mut self) -> f32 { self.spitze.nehmen() }
    fn spitze_zaehle(&mut self, ja: bool) { self.spitze.zaehle(ja) }
    fn spitze_schalte(&mut self, an: bool) { self.spitze.schalte(an) }
}

/// Ring and slice lengths in samples, for the sleep verdict (ruhe.rs): (all audio memory, the longest buffer)
pub const MEMORY: (u64, u64) = ((2 * RING + 4 * SLICE) as u64, RING as u64);
