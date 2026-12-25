//! `schwarm` block: unison of 1..7 band-limited saws with detune and stereo spread; outputs `l` and `r`. One state per voice.
//!
//! The saws are `osz::Osz::saege` (the table band limit of `saege`, no copy). With n = `stimmen` (rounded, 1..7), voice i sits at the position
//! pos = 2i/(n-1) - 1 (0 for n = 1): its pitch is offset by `verstimmung` x pos cents (the outer voices get the full spread) and its pan is
//! `breite` x pos. The pan law is linear, gain (1 -+ pan), and every voice is scaled by 1/sqrt(sum of the squared gains), so the incoherent sum
//! keeps the level of one saw for every width and count. At width 0 that is 1/sqrt(n) per voice and L = R bit for bit **[D17]**
//! (default [D17], not measured at a device); n = 1 is one saw at `hz`, on both outputs.
//!
//! `retrig` 1: all phases are set to 0 at a rising `trig`. `retrig` 0: the phases are seeded once from `saat` (voice 0 starts at 0) and run on.
//! Sleep class: a tone source like `saege` (`ruhe.rs` `TON`): it has no gate and its saws run on after the release, so the voice sleeps
//! through the product with the envelope. Output is exactly 0 for `pegel` 0 or `hz` <= 0 (no note).

use crate::osz::Osz;

/// most voices of the unison
pub const MAX_STIMMEN: usize = 7;

#[derive(Clone)]
pub struct Schwarm {
    sr: f32,
    retrig: bool,
    saat: u32,
    osz: [Osz; MAX_STIMMEN],
    /// the last `trig` was high (edge detection)
    trig_hoch: bool,
    /// key of the cached tables: (count, detune bits, width bits)
    schluessel: (usize, u32, u32),
    /// pitch ratio of each voice
    verhaeltnis: [f32; MAX_STIMMEN],
    /// gains towards L and R
    gl: [f32; MAX_STIMMEN],
    gr: [f32; MAX_STIMMEN],
}

/// seed phase of voice `i`, a hash of the seed: voice 0 starts at 0, so one voice equals one plain saw
fn saat_phase(saat: u32, i: usize) -> f32 {
    if i == 0 {
        return 0.0;
    }
    let mut x = saat.wrapping_add(1).wrapping_mul(0x9E37_79B1) ^ (i as u32).wrapping_mul(0x85EB_CA6B);
    x ^= x >> 15;
    x = x.wrapping_mul(0x2C1B_3C6D);
    x ^= x >> 12;
    x = x.wrapping_mul(0x297A_2D39);
    x ^= x >> 15;
    (x >> 8) as f32 / (1u32 << 24) as f32
}

fn frische_saegen(saat: u32) -> [Osz; MAX_STIMMEN] { std::array::from_fn(|i| Osz::mit_phase(saat_phase(saat, i))) }

fn endlich(x: f32, sonst: f32) -> f32 { if x.is_finite() { x } else { sonst } }

impl Schwarm {
    pub fn neu(sr: f32, retrig: bool, saat: u32) -> Self {
        Schwarm {
            sr,
            retrig,
            saat,
            osz: frische_saegen(saat),
            trig_hoch: false,
            schluessel: (0, 0, 0),
            verhaeltnis: [1.0; MAX_STIMMEN],
            gl: [0.0; MAX_STIMMEN],
            gr: [0.0; MAX_STIMMEN],
        }
    }

    /// pitch ratios and gains for `n` voices; recomputed only when count, detune or width change
    fn tabellen(&mut self, n: usize, verstimmung: f32, breite: f32) {
        let schluessel = (n, verstimmung.to_bits(), breite.to_bits());
        if schluessel == self.schluessel {
            return;
        }
        self.schluessel = schluessel;
        let mut summe = 0.0f32;
        for i in 0..n {
            let pos = if n > 1 { 2.0 * i as f32 / (n - 1) as f32 - 1.0 } else { 0.0 };
            let pan = breite * pos;
            self.verhaeltnis[i] = (verstimmung * pos / 1200.0).exp2();
            self.gl[i] = 1.0 - pan;
            self.gr[i] = 1.0 + pan;
            summe += self.gl[i] * self.gl[i];
        }
        let norm = 1.0 / summe.sqrt();
        for i in 0..n {
            self.gl[i] *= norm;
            self.gr[i] *= norm;
        }
    }

    /// One sample for the inputs `hz`, `trig`, `stimmen`, `verstimmung` (cent), `breite` and `pegel`: (`l`, `r`).
    #[inline]
    pub fn schritt(&mut self, hz: f32, trig: f32, stimmen: f32, verstimmung: f32, breite: f32, pegel: f32) -> (f32, f32) {
        let hoch = trig >= 0.5;
        let anschlag = hoch && !self.trig_hoch;
        self.trig_hoch = hoch;
        let (hz, pegel) = (endlich(hz, 0.0), endlich(pegel, 0.0).clamp(0.0, 1.0));
        if anschlag && self.retrig {
            self.osz = [Osz::mit_phase(0.0); MAX_STIMMEN];
        }
        if pegel == 0.0 || hz <= 0.0 {
            return (0.0, 0.0);
        }
        let n = endlich(stimmen, 1.0).round().clamp(1.0, MAX_STIMMEN as f32) as usize;
        self.tabellen(n, endlich(verstimmung, 0.0).clamp(0.0, 50.0), endlich(breite, 0.0).clamp(0.0, 1.0));
        let (mut l, mut r) = (0.0f32, 0.0f32);
        for i in 0..n {
            let (y, _) = self.osz[i].saege((hz * self.verhaeltnis[i] / self.sr).clamp(0.0, 0.5), 0.0);
            l += y * self.gl[i];
            r += y * self.gr[i];
        }
        (l * pegel, r * pegel)
    }

    /// One sample inside a skipped branch (`zweige.rs`, `Wirkung::Phase`): the same trigger edge and phase advance as `schritt`, no waveform and no
    /// output, so a branch that is read again finds the phases where the audible run has them.
    #[inline]
    pub fn phase_weiter(&mut self, hz: f32, trig: f32, stimmen: f32, verstimmung: f32, breite: f32, pegel: f32) {
        let hoch = trig >= 0.5;
        let anschlag = hoch && !self.trig_hoch;
        self.trig_hoch = hoch;
        let (hz, pegel) = (endlich(hz, 0.0), endlich(pegel, 0.0).clamp(0.0, 1.0));
        if anschlag && self.retrig {
            self.osz = [Osz::mit_phase(0.0); MAX_STIMMEN];
        }
        if pegel == 0.0 || hz <= 0.0 {
            return;
        }
        let n = endlich(stimmen, 1.0).round().clamp(1.0, MAX_STIMMEN as f32) as usize;
        self.tabellen(n, endlich(verstimmung, 0.0).clamp(0.0, 50.0), endlich(breite, 0.0).clamp(0.0, 1.0));
        for i in 0..n {
            self.osz[i].phase_nur((hz * self.verhaeltnis[i] / self.sr).clamp(0.0, 0.5), 0.0);
        }
    }

    /// The graph slept `n` samples: the saws move on as in `schritt` (not at all for `pegel` 0 or no note), O(1).
    pub(crate) fn ueberspringe(&mut self, n: u64, hz: f32, stimmen: f32, verstimmung: f32, breite: f32, pegel: f32) {
        let (hz, pegel) = (endlich(hz, 0.0), endlich(pegel, 0.0).clamp(0.0, 1.0));
        if pegel == 0.0 || hz <= 0.0 {
            return;
        }
        let zahl = endlich(stimmen, 1.0).round().clamp(1.0, MAX_STIMMEN as f32) as usize;
        self.tabellen(zahl, endlich(verstimmung, 0.0).clamp(0.0, 50.0), endlich(breite, 0.0).clamp(0.0, 1.0));
        for i in 0..zahl {
            self.osz[i].ueberspringe(n, (hz * self.verhaeltnis[i] / self.sr).clamp(0.0, 0.5));
        }
    }

    /// Phases (0..1) of the seven saws, for the retrig test.
    pub fn phasen(&self) -> [f32; MAX_STIMMEN] { std::array::from_fn(|i| self.osz[i].phase()) }

    pub fn zuruecksetzen(&mut self) {
        self.osz = frische_saegen(self.saat);
        self.trig_hoch = false;
        self.schluessel = (0, 0, 0);
    }
}
