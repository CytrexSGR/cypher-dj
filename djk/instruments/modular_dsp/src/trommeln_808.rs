//! 808-only voicing of the `trommeln` kit, measured against the hardware (sound test bench, djk/testbench/klang): per-drum output
//! trims and the shorter ring of the higher toms. Kept apart from trommeln.rs, which must not grow (djk/tools/grosse_dateien.txt).
use crate::trommeln::{Art, I_TOMHI, I_TOMMID};

/// Gain factor of the per-drum trim for `modell` (1 = 808); 1.0 for the 909.
pub fn trim(modell: u8, art: Art, tom: u8) -> f32 {
    if modell == 1 { 10f32.powf(trim_db(art, tom) * 0.05) } else { 1.0 }
}

/// Parameter index and decay factor of the mid (1) and high (2) tom. The 808 toms ring shorter the higher they are (measured on the
/// hardware: -40 dB at 390, 262 and 220 ms at 12 o'clock); the 909 keeps 0.85 and 0.7.
pub fn tom_dauer(tom: u8, m808: bool) -> (usize, f32) {
    if tom == 1 { (I_TOMMID, if m808 { 0.68 } else { 0.85 }) } else { (I_TOMHI, if m808 { 0.57 } else { 0.7 }) }
}

/// Per-drum output trim of the 808 in dB, applied on top of the group level (`lv_*`, which stay 0 dB). It sets the relative levels of
/// the service table (kick = reference, clap +4.7 dB, hats and cymbals about the kick, snare, toms and rim a little below), measured
/// as peaks after the bus at its default drive, with the 808 graph's level knob at 1.5. The 909 has no such table and is not trimmed.
/// `tom` is 0 low, 1 mid, 2 high.
fn trim_db(art: Art, tom: u8) -> f32 {
    match art {
        Art::Kick | Art::Boom => -8.5,
        Art::Snare => -7.55,
        Art::Clap => 2.75,
        Art::Rim => -2.85,
        Art::Tom => match tom { 0 => -6.9, 1 => -8.3, _ => -6.7 },
        Art::HatZu | Art::HatPedal => 0.75,
        Art::HatOffen => -2.6,
        Art::Crash | Art::Ride => -1.3,
        Art::Cow => -5.25,
        Art::Clave => -5.65,
        Art::Still => 0.0,
    }
}

