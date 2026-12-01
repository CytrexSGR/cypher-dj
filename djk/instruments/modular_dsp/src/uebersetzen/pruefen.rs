//! Validation helpers of the translator (slot bank, slice table, zone errors, hall default); moved out of `uebersetzen.rs` unchanged.

use super::Fehler;
use crate::format::PaulaPlatz;

/// Einstellung des Bausteins `hall` ohne Knotenwerte: hall_dsp-Vorgabe, Werte aus D3 (Plan Slice 4a)
pub fn hall_vorgabe() -> hall_dsp::HallEinstellung {
    // Werte als f32 gecastet: der Bau-Arm liest die Knotenwerte als f32 (w() as f64); nur so sind Baustein und
    // Vergleichshall bitgleich (1.2f64 ≠ 1.2f32 as f64, Plan-Review gemessen)
    hall_dsp::HallEinstellung { mix: 0.3f32 as f64, decay_s: 2.0, groesse_ms: 60.0, pre_ms: 10.0, frueh: 0.5, breite: 1.0, tief_faktor: 1.2f32 as f64, hoch_faktor: 0.6f32 as f64, rahmen: 2, ..Default::default() }
}

pub(super) fn ganz(w: f32, von: f32, bis: f32) -> bool { w.fract() == 0.0 && (von..=bis).contains(&w) }

/// Slot bank of a `paula` node (stage 4): 1..=32 slots with plausible values. Everything that does not need the files; the loop is
/// checked against the data length when the file is read. The error is the name of the field (`plaetze[3].grund`) and the reason.
pub(super) fn pruefe_plaetze(p: &[PaulaPlatz]) -> Result<(), (String, &'static str)> {
    if !(1..=crate::paula::MAX_PLAETZE).contains(&p.len()) {
        return Err(("plaetze".to_string(), "1..32 slots"));
    }
    for (i, s) in p.iter().enumerate() {
        let f = |feld: &str, grund: &'static str| Err((format!("plaetze[{i}].{feld}"), grund));
        if let Some(n) = &s.name {
            if !(1..=22).contains(&n.chars().count()) {
                return f("name", "1..22 characters");
            }
        }
        if !(20.0..=2000.0).contains(&s.grund) {
            return f("grund", "20..2000 Hz");
        }
        if !(4000.0..=48_000.0).contains(&s.rate) {
            return f("rate", "4000..48000 Hz");
        }
        if s.schleife > 1 {
            return f("schleife", "0 or 1");
        }
        if s.schleife == 1 && s.s_laenge == 0 {
            return f("s_laenge", "a loop needs s_laenge of at least 1 frame");
        }
        if !(0.0..=1.0).contains(&s.pegel) {
            return f("pegel", "0..1");
        }
        if !(-8..=7).contains(&s.fein) {
            return f("fein", "-8..7 eighths of a semitone");
        }
    }
    Ok(())
}

/// Slice table of a `sampler` node (sampler A1, D1): 2..=65 entries, strictly rising, every slice at least 4 frames (the
/// Catmull-Rom read needs 4 points); with `frames` also the last entry at most `frames`.
pub(super) fn pruefe_grenzen(g: &[u64], frames: Option<u64>) -> Result<(), &'static str> {
    if !(2..=65).contains(&g.len()) {
        return Err("2..65 entries (1..64 slices)");
    }
    if g.windows(2).any(|p| p[1] <= p[0]) {
        return Err("entries must rise strictly");
    }
    if g.windows(2).any(|p| p[1] - p[0] < 4) {
        return Err("a slice must have at least 4 frames");
    }
    if let Some(f) = frames {
        if g[g.len() - 1] > f {
            return Err("the last entry must not exceed the number of frames of the file");
        }
    }
    Ok(())
}

pub(super) fn zonen_fehler(knoten: &str, e: crate::sampler::ZonenFehler) -> Fehler {
    let wert = match e.zone {
        Some(i) => format!("zonen[{i}].{}", e.feld),
        None => e.feld.to_string(),
    };
    Fehler::Zonen { knoten: knoten.to_string(), wert, grund: e.grund }
}
