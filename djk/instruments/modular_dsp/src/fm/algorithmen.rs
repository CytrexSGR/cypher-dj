//! The routing tables of the `fm` block (16 legacy, 32 DX7) and the guard and feedback limit tables that belong to them.
//! Split from `fm.rs`; everything is re-exported there.

use super::*;

/// A routing: `mods[i]` has bit `j` set when operator `j + 1` modulates operator `i + 1` (always `j > i`); `traeger` has
/// bit `i` set for every carrier; `rueck` is the operator (0-based) that receives the global feedback; `quelle` the operator
/// whose output the global feedback reads (equal to `rueck`: a self loop; different: the loop of DX7 #4 and #6); `ops` is 4 or 6.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Algorithmus {
    pub name: &'static str,
    pub ops: usize,
    pub mods: [u8; OPERATOREN],
    pub traeger: u8,
    pub rueck: usize,
    pub quelle: usize,
}

const fn b(ops: &[usize]) -> u8 {
    let mut m = 0u8;
    let mut i = 0;
    while i < ops.len() {
        m |= 1 << (ops[i] - 1);
        i += 1;
    }
    m
}

/// The sixteen legacy algorithms (index = value `algo`). Notation: `a>b` means operator a modulates operator b.
pub const ALGORITHMEN: [Algorithmus; 16] = [
    // 4-operator algorithms
    Algorithmus { name: "4>3>2>1", ops: 4, mods: [b(&[2]), b(&[3]), b(&[4]), 0, 0, 0], traeger: b(&[1]), rueck: 3, quelle: 3 },
    Algorithmus { name: "(4+3)>2>1", ops: 4, mods: [b(&[2]), b(&[3, 4]), 0, 0, 0, 0], traeger: b(&[1]), rueck: 3, quelle: 3 },
    Algorithmus { name: "4>3>1, 2>1", ops: 4, mods: [b(&[2, 3]), 0, b(&[4]), 0, 0, 0], traeger: b(&[1]), rueck: 3, quelle: 3 },
    Algorithmus { name: "2>1, 4>3", ops: 4, mods: [b(&[2]), 0, b(&[4]), 0, 0, 0], traeger: b(&[1, 3]), rueck: 3, quelle: 3 },
    Algorithmus { name: "(4+3+2)>1", ops: 4, mods: [b(&[2, 3, 4]), 0, 0, 0, 0, 0], traeger: b(&[1]), rueck: 3, quelle: 3 },
    Algorithmus { name: "4>(3,2,1)", ops: 4, mods: [b(&[4]), b(&[4]), b(&[4]), 0, 0, 0], traeger: b(&[1, 2, 3]), rueck: 3, quelle: 3 },
    Algorithmus { name: "4>3>2, 1", ops: 4, mods: [0, b(&[3]), b(&[4]), 0, 0, 0], traeger: b(&[1, 2]), rueck: 3, quelle: 3 },
    Algorithmus { name: "1, 2, 3, 4", ops: 4, mods: [0; OPERATOREN], traeger: b(&[1, 2, 3, 4]), rueck: 3, quelle: 3 },
    // 6-operator algorithms
    Algorithmus { name: "6>5>4>3>2>1", ops: 6, mods: [b(&[2]), b(&[3]), b(&[4]), b(&[5]), b(&[6]), 0], traeger: b(&[1]), rueck: 5, quelle: 5 },
    Algorithmus { name: "3>2>1, 6>5>4", ops: 6, mods: [b(&[2]), b(&[3]), 0, b(&[5]), b(&[6]), 0], traeger: b(&[1, 4]), rueck: 5, quelle: 5 },
    Algorithmus { name: "2>1, 4>3, 6>5", ops: 6, mods: [b(&[2]), 0, b(&[4]), 0, b(&[6]), 0], traeger: b(&[1, 3, 5]), rueck: 5, quelle: 5 },
    Algorithmus { name: "2>1, 6>5>4>3", ops: 6, mods: [b(&[2]), 0, b(&[4]), b(&[5]), b(&[6]), 0], traeger: b(&[1, 3]), rueck: 5, quelle: 5 },
    Algorithmus { name: "2>1, (6+5+4)>3", ops: 6, mods: [b(&[2]), 0, b(&[4, 5, 6]), 0, 0, 0], traeger: b(&[1, 3]), rueck: 5, quelle: 5 },
    Algorithmus { name: "2>1, 6>(5,4,3)", ops: 6, mods: [b(&[2]), 0, b(&[6]), b(&[6]), b(&[6]), 0], traeger: b(&[1, 3, 4, 5]), rueck: 5, quelle: 5 },
    Algorithmus { name: "6>5>4, 3, 2, 1", ops: 6, mods: [0, 0, 0, b(&[5]), b(&[6]), 0], traeger: b(&[1, 2, 3, 4]), rueck: 5, quelle: 5 },
    Algorithmus { name: "1, 2, 3, 4, 5, 6", ops: 6, mods: [0; OPERATOREN], traeger: b(&[1, 2, 3, 4, 5, 6]), rueck: 5, quelle: 5 },
];

/// The 32 DX7 algorithms (`algo = 16 + n - 1` for DX7 algorithm `n`). Generated from the MIT-licensed
/// `plaits/dsp/fm/algorithms.cc` (see the module doc); `rueck`/`quelle` are the DX7 feedback destination and source (DX7 #4:
/// operator 4 feeds back into operator 6, #6: operator 5 into operator 6; elsewhere a self loop).
pub const DX7: [Algorithmus; 32] = [
    Algorithmus { name: "2>1, 6>5>4>3", ops: 6, mods: [b(&[2]), 0, b(&[4]), b(&[5]), b(&[6]), 0], traeger: b(&[1, 3]), rueck: 5, quelle: 5 }, // DX7 #1
    Algorithmus { name: "2>1, 6>5>4>3", ops: 6, mods: [b(&[2]), 0, b(&[4]), b(&[5]), b(&[6]), 0], traeger: b(&[1, 3]), rueck: 1, quelle: 1 }, // DX7 #2
    Algorithmus { name: "3>2>1, 6>5>4", ops: 6, mods: [b(&[2]), b(&[3]), 0, b(&[5]), b(&[6]), 0], traeger: b(&[1, 4]), rueck: 5, quelle: 5 }, // DX7 #3
    Algorithmus { name: "3>2>1, 6>5>4 [fb 4>6]", ops: 6, mods: [b(&[2]), b(&[3]), 0, b(&[5]), b(&[6]), 0], traeger: b(&[1, 4]), rueck: 5, quelle: 3 }, // DX7 #4
    Algorithmus { name: "2>1, 4>3, 6>5", ops: 6, mods: [b(&[2]), 0, b(&[4]), 0, b(&[6]), 0], traeger: b(&[1, 3, 5]), rueck: 5, quelle: 5 }, // DX7 #5
    Algorithmus { name: "2>1, 4>3, 6>5 [fb 5>6]", ops: 6, mods: [b(&[2]), 0, b(&[4]), 0, b(&[6]), 0], traeger: b(&[1, 3, 5]), rueck: 5, quelle: 4 }, // DX7 #6
    Algorithmus { name: "2>1, (4+(6>5))>3", ops: 6, mods: [b(&[2]), 0, b(&[4, 5]), 0, b(&[6]), 0], traeger: b(&[1, 3]), rueck: 5, quelle: 5 }, // DX7 #7
    Algorithmus { name: "2>1, (4+(6>5))>3", ops: 6, mods: [b(&[2]), 0, b(&[4, 5]), 0, b(&[6]), 0], traeger: b(&[1, 3]), rueck: 3, quelle: 3 }, // DX7 #8
    Algorithmus { name: "2>1, (4+(6>5))>3", ops: 6, mods: [b(&[2]), 0, b(&[4, 5]), 0, b(&[6]), 0], traeger: b(&[1, 3]), rueck: 1, quelle: 1 }, // DX7 #9
    Algorithmus { name: "3>2>1, (5+6)>4", ops: 6, mods: [b(&[2]), b(&[3]), 0, b(&[5, 6]), 0, 0], traeger: b(&[1, 4]), rueck: 2, quelle: 2 }, // DX7 #10
    Algorithmus { name: "3>2>1, (5+6)>4", ops: 6, mods: [b(&[2]), b(&[3]), 0, b(&[5, 6]), 0, 0], traeger: b(&[1, 4]), rueck: 5, quelle: 5 }, // DX7 #11
    Algorithmus { name: "2>1, (4+5+6)>3", ops: 6, mods: [b(&[2]), 0, b(&[4, 5, 6]), 0, 0, 0], traeger: b(&[1, 3]), rueck: 1, quelle: 1 }, // DX7 #12
    Algorithmus { name: "2>1, (4+5+6)>3", ops: 6, mods: [b(&[2]), 0, b(&[4, 5, 6]), 0, 0, 0], traeger: b(&[1, 3]), rueck: 5, quelle: 5 }, // DX7 #13
    Algorithmus { name: "2>1, ((5+6)>4)>3", ops: 6, mods: [b(&[2]), 0, b(&[4]), b(&[5, 6]), 0, 0], traeger: b(&[1, 3]), rueck: 5, quelle: 5 }, // DX7 #14
    Algorithmus { name: "2>1, ((5+6)>4)>3", ops: 6, mods: [b(&[2]), 0, b(&[4]), b(&[5, 6]), 0, 0], traeger: b(&[1, 3]), rueck: 1, quelle: 1 }, // DX7 #15
    Algorithmus { name: "(2+(4>3)+(6>5))>1", ops: 6, mods: [b(&[2, 3, 5]), 0, b(&[4]), 0, b(&[6]), 0], traeger: b(&[1]), rueck: 5, quelle: 5 }, // DX7 #16
    Algorithmus { name: "(2+(4>3)+(6>5))>1", ops: 6, mods: [b(&[2, 3, 5]), 0, b(&[4]), 0, b(&[6]), 0], traeger: b(&[1]), rueck: 1, quelle: 1 }, // DX7 #17
    Algorithmus { name: "(2+3+(6>5>4))>1", ops: 6, mods: [b(&[2, 3, 4]), 0, 0, b(&[5]), b(&[6]), 0], traeger: b(&[1]), rueck: 2, quelle: 2 }, // DX7 #18
    Algorithmus { name: "3>2>1, 6>4, 6>5", ops: 6, mods: [b(&[2]), b(&[3]), 0, b(&[6]), b(&[6]), 0], traeger: b(&[1, 4, 5]), rueck: 5, quelle: 5 }, // DX7 #19
    Algorithmus { name: "3>1, 3>2, (5+6)>4", ops: 6, mods: [b(&[3]), b(&[3]), 0, b(&[5, 6]), 0, 0], traeger: b(&[1, 2, 4]), rueck: 2, quelle: 2 }, // DX7 #20
    Algorithmus { name: "3>1, 3>2, 6>4, 6>5", ops: 6, mods: [b(&[3]), b(&[3]), 0, b(&[6]), b(&[6]), 0], traeger: b(&[1, 2, 4, 5]), rueck: 2, quelle: 2 }, // DX7 #21
    Algorithmus { name: "2>1, 6>3, 6>4, 6>5", ops: 6, mods: [b(&[2]), 0, b(&[6]), b(&[6]), b(&[6]), 0], traeger: b(&[1, 3, 4, 5]), rueck: 5, quelle: 5 }, // DX7 #22
    Algorithmus { name: "1, 3>2, 6>4, 6>5", ops: 6, mods: [0, b(&[3]), 0, b(&[6]), b(&[6]), 0], traeger: b(&[1, 2, 4, 5]), rueck: 5, quelle: 5 }, // DX7 #23
    Algorithmus { name: "1, 2, 6>3, 6>4, 6>5", ops: 6, mods: [0, 0, b(&[6]), b(&[6]), b(&[6]), 0], traeger: b(&[1, 2, 3, 4, 5]), rueck: 5, quelle: 5 }, // DX7 #24
    Algorithmus { name: "1, 2, 3, 6>4, 6>5", ops: 6, mods: [0, 0, 0, b(&[6]), b(&[6]), 0], traeger: b(&[1, 2, 3, 4, 5]), rueck: 5, quelle: 5 }, // DX7 #25
    Algorithmus { name: "1, 3>2, (5+6)>4", ops: 6, mods: [0, b(&[3]), 0, b(&[5, 6]), 0, 0], traeger: b(&[1, 2, 4]), rueck: 5, quelle: 5 }, // DX7 #26
    Algorithmus { name: "1, 3>2, (5+6)>4", ops: 6, mods: [0, b(&[3]), 0, b(&[5, 6]), 0, 0], traeger: b(&[1, 2, 4]), rueck: 2, quelle: 2 }, // DX7 #27
    Algorithmus { name: "2>1, 5>4>3, 6", ops: 6, mods: [b(&[2]), 0, b(&[4]), b(&[5]), 0, 0], traeger: b(&[1, 3, 6]), rueck: 4, quelle: 4 }, // DX7 #28
    Algorithmus { name: "1, 2, 4>3, 6>5", ops: 6, mods: [0, 0, b(&[4]), 0, b(&[6]), 0], traeger: b(&[1, 2, 3, 5]), rueck: 5, quelle: 5 }, // DX7 #29
    Algorithmus { name: "1, 2, 5>4>3, 6", ops: 6, mods: [0, 0, b(&[4]), b(&[5]), 0, 0], traeger: b(&[1, 2, 3, 6]), rueck: 4, quelle: 4 }, // DX7 #30
    Algorithmus { name: "1, 2, 3, 4, 6>5", ops: 6, mods: [0, 0, 0, 0, b(&[6]), 0], traeger: b(&[1, 2, 3, 4, 5]), rueck: 5, quelle: 5 }, // DX7 #31
    Algorithmus { name: "1, 2, 3, 4, 5, 6", ops: 6, mods: [0, 0, 0, 0, 0, 0], traeger: b(&[1, 2, 3, 4, 5, 6]), rueck: 5, quelle: 5 }, // DX7 #32
];

/// The algorithm of an `algo` value (clamped).
#[inline]
pub fn algorithmus(algo: usize) -> &'static Algorithmus {
    if algo < LEGACY_ALGOS { &ALGORITHMEN[algo] } else { &DX7[(algo - LEGACY_ALGOS).min(31)] }
}

/// Upper bound of the highest significant sideband order of a sine modulator with index `i` (radians): beyond it the
/// sideband power is below -80 dB of the total. Three lines fitted above the Bessel tail (unit test
/// `reichweite_liegt_ueber_dem_besselschwanz`); below 1e-4 the first sideband is itself under -86 dB.
#[inline]
pub fn reichweite(i: f32) -> f32 {
    if !(i >= 1e-4) {
        return 0.0;
    }
    (1.0 + 40.0 * i).min(2.0 + 8.0 * i).min(5.5 + 1.3 * i)
}

/// Largest index whose `reichweite` is at most `r` (0 below 1).
#[inline]
pub fn reichweite_umkehr(r: f32) -> f32 {
    if !(r >= 1.0) {
        return 0.0;
    }
    ((r - 1.0) / 40.0).max((r - 2.0) / 8.0).max((r - 5.5) / 1.3)
}

/// Largest feedback (radians) per pitch, measured at 48 kHz on the feedback operator alone so that its alias energy below
/// 20 kHz stays under -90 dB. Grid: 16 Hz * 2^(k/2), k = 0..20 (16 Hz .. 16.4 kHz); read with linear interpolation over
/// log2 of the pitch, as a fraction of the sample rate (the recursion only sees `f / sr`).
pub const FB_GRENZE: [f32; 21] = [
    1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.48, 1.43, 1.37, 1.29, 1.19, 1.08, 0.94, 0.75, 0.55, 0.34, 0.17, 0.08, 0.02, 0.0,
];

/// Feedback limit for an operator with phase step `inc` (fraction of a period per sample).
#[inline]
pub fn fb_grenze(inc: f32) -> f32 {
    let f48 = inc * 48_000.0;
    if !(f48 > 16.0) {
        return FB_GRENZE[0];
    }
    let x = 2.0 * (f48 / 16.0).log2();
    if x >= (FB_GRENZE.len() - 1) as f32 {
        return FB_GRENZE[FB_GRENZE.len() - 1];
    }
    let k = x as usize;
    let t = x - k as f32;
    FB_GRENZE[k] + (FB_GRENZE[k + 1] - FB_GRENZE[k]) * t
}

/// Highest instantaneous frequency (Hz) of the feedback operator's output at pitch `f` and feedback `beta`. Up to beta 0.9
/// the continuous loop `y = sin(phi + beta y)` bounds it by `f / (1 - beta)`; above, the wave gets a smoothed step a few
/// samples wide (it turns saw-like), measured at 48 kHz as up to 2.2 kHz at 20 Hz and 3.4 kHz at 400 Hz for beta 1.5;
/// `4000 Hz * (beta - 0.9)` covers it (`REPORT-fm.md`).
#[inline]
pub fn fb_tempo(f: f32, beta: f32) -> f32 { f / (1.0 - beta.min(0.9)) + 4000.0 * (beta - 0.9).max(0.0) }

/// Frequency above which the feedback operator holds less than -80 dB of its power, in multiples of its pitch, for beta
/// 0, 0.1, .. 1.5. Measured at 23 Hz; the multiple falls with the pitch (`REPORT-fm.md`).
pub const FB_SCHWANZ: [f32; 16] = [1.0, 4.0, 6.0, 7.0, 10.0, 13.0, 18.0, 27.0, 44.0, 79.0, 142.0, 234.0, 348.0, 480.0, 629.0, 776.0];

/// `FB_SCHWANZ` at `beta`, linear between the grid points (the curve is convex, so this lies above it).
#[inline]
pub fn fb_schwanz(beta: f32) -> f32 {
    let x = (beta.max(0.0) * 10.0).min((FB_SCHWANZ.len() - 1) as f32);
    let k = (x as usize).min(FB_SCHWANZ.len() - 2);
    FB_SCHWANZ[k] + (FB_SCHWANZ[k + 1] - FB_SCHWANZ[k]) * (x - k as f32)
}

/// Largest beta whose `fb_schwanz` is at most `k` multiples.
#[inline]
pub fn fb_schwanz_umkehr(k: f32) -> f32 {
    if !(k > FB_SCHWANZ[0]) {
        return 0.0;
    }
    for n in 1..FB_SCHWANZ.len() {
        if FB_SCHWANZ[n] >= k {
            return 0.1 * ((n - 1) as f32 + (k - FB_SCHWANZ[n - 1]) / (FB_SCHWANZ[n] - FB_SCHWANZ[n - 1]));
        }
    }
    FB_MAX
}

/// `reichweite` for the -60 dB guard (`waechter` 1): sideband power beyond the returned order is below -60 dB of the total.
/// Three lines fitted above the Bessel tail (unit test `reichweite60_liegt_ueber_dem_besselschwanz`).
#[inline]
pub fn reichweite60(i: f32) -> f32 {
    if !(i >= 1e-4) {
        return 0.0;
    }
    (1.5 + 10.0 * i).min(2.1 + 3.0 * i).min(4.8 + 1.2 * i)
}

/// `reichweite` of the guard level `w` (0: -80 dB, legacy; 1: -60 dB).
#[inline]
pub(super) fn reichweite_w(i: f32, w: u8) -> f32 { if w == 0 { reichweite(i) } else { reichweite60(i) } }
