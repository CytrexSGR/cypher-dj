//! `pan` block: pan and width for one voice, stateless.
//!
//! Width works on mid/side: `M = (L + R) / 2`, `S = (L - R) / 2 * breite`. The pan law is -3 dB, normalised to unity at the centre:
//! `theta = (pan + 1) * pi / 4`, `gL = sqrt2 * cos(theta)`, `gR = sqrt2 * sin(theta)`, so a mono input keeps constant power over the whole
//! range and `pan -1` / `pan 1` silence the right / left side exactly. At `pan 0` and `breite 1` the node returns `L` and `R` unchanged
//! through an explicit branch (a product that merely rounds to 1 would not be bit-exact). No state, no buffer, no allocation.

/// Input names: `x` and `l`, `r` are summed per voice (`L = x + l`, `R = x + r`), then `pan` (-1..1) and `breite` (0..2).
pub const EIN: [&str; 5] = ["x", "l", "r", "pan", "breite"];
/// Defaults of the values (also the fallback when an input is not finite).
pub const FREI: [(&str, f32); 2] = [("pan", 0.0), ("breite", 1.0)];

pub const PAN_MIN: f32 = -1.0;
pub const PAN_MAX: f32 = 1.0;
pub const BREITE_MAX: f32 = 2.0;

/// One voice: left and right in, left and right out. `pan` is clamped to -1..1 and `breite` to 0..2 (non-finite values read as 0 and 1).
#[inline]
pub fn pan_breite(l: f32, r: f32, pan: f32, breite: f32) -> (f32, f32) {
    let pan = if pan.is_finite() { pan.clamp(PAN_MIN, PAN_MAX) } else { 0.0 };
    let breite = if breite.is_finite() { breite.clamp(0.0, BREITE_MAX) } else { 1.0 };
    if pan == 0.0 && breite == 1.0 {
        return (l, r);
    }
    let (m, s) = ((l + r) * 0.5, (l - r) * 0.5 * breite);
    let (gl, gr) = if pan <= PAN_MIN {
        (std::f32::consts::SQRT_2, 0.0)
    } else if pan >= PAN_MAX {
        (0.0, std::f32::consts::SQRT_2)
    } else {
        let theta = (pan + 1.0) * std::f32::consts::FRAC_PI_4;
        (std::f32::consts::SQRT_2 * theta.cos(), std::f32::consts::SQRT_2 * theta.sin())
    };
    ((m + s) * gl, (m - s) * gr)
}
