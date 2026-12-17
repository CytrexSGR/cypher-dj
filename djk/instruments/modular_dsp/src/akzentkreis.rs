//! `akzentkreis` block: accent circuit of the RAWLINE voice. Main envelope `meg` (attack, decay or accent decay), sweep capacitor `sweep` that keeps
//! its charge between notes, accent pulse `puls`, gate with a gate time `tor`, and `legato`. One state per voice.
//!
//! Equations (spec 2.3, written from the spec):
//! * Attack: a rising `trig` or `gate` with the gate low in the previous sample starts a note. `meg` rises linearly to 1 in `attack` seconds (0 = one
//!   sample, from the current value so that a stolen voice does not click), then falls as e^(-t/tau) with tau = `decay`, or `acc_decay` when `akzent` was
//!   at least 0.5 at the attack (the accent is latched there). The fall runs on whatever the gate does.
//! * Legato: a rising `trig` while the gate was high in the previous sample starts nothing (`meg` runs on). `legato` is 1 while such a note sounds
//!   (gate high or `meg` above 0), like `rchuelle`. With the input `slide` WIRED only a slide note is legato: a rising `trig` on a held gate with
//!   `slide` >= 0.5. A rising `trig` on a held gate with `slide` < 0.5 is an ordinary new attack (`meg` restarts, the accent is latched again, the gate
//!   time restarts, `legato` 0): notes that touch without a slide each sound anew. `slide` unwired: the behaviour above, bit for bit.
//! * Sweep capacitor `v`: while the note is accented and the gate is high it moves toward `meg` with tau_L = 2 ms + `sweep` x 145 ms, otherwise toward 0
//!   with tau_E = 2 ms + `sweep` x 98 ms. A note never resets `v`: the charge of the last accent is the start of the next ([D4]).
//! * Pulse: accented, RC toward `meg` with tau 1.55 ms (47 k x 33 nF); otherwise it falls with the same tau.
//! * Gate time: `tor` is `gate`, but a `torzeit` > 0 (seconds here; the program step converts beats at the host tempo when `takt` is 1) closes it that
//!   long after a non-legato attack. A legato note starts no gate time of its own and releases the running one: the held gate stays open ([D6]).
//!   A slide or legato note never attacks anew and stays audible: a legato `trig` after `tor` has already closed opens it again, as a
//!   continuation, and `legato` is 1 meanwhile, so that circuits behind it (the amplifier envelope, task 4) read it as no new attack.
//! * Every output snaps to exactly 0 below 1e-6, so a silent circuit is at rest (sleep class: voice-gated like `adsr`, `ruhe.rs` `STIMMGEBUNDEN`).
//!
//! The coefficients are recomputed only when the parameter that sets them changed. No allocation, no panic.

/// Pulse time constant (47 kOhm x 33 nF), default [D4], not measured at a device
const TAU_PULS_S: f32 = 0.00155;
/// Sweep capacitor: fixed part and span of the charge time (2 ms + `sweep` x 145 ms), default [D4], not measured at a device
const TAU_LADEN_BASIS_S: f32 = 0.002;
const TAU_LADEN_SPANNE_S: f32 = 0.145;
/// Discharge time (2 ms + `sweep` x 98 ms), default [D4], not measured at a device
const TAU_ENTLADEN_BASIS_S: f32 = 0.002;
const TAU_ENTLADEN_SPANNE_S: f32 = 0.098;
/// Below this an output is exactly 0 (a silent circuit is at rest)
pub const AK_SCHNITT: f32 = 1e-6;

/// The five outputs of one sample: `meg`, `sweep`, `puls`, `tor`, `legato`
pub type Ausgaenge = (f32, f32, f32, f32, f32);

#[derive(Clone, Debug)]
pub struct Akzentkreis {
    sr: f32,
    meg: f32,
    /// charge of the sweep capacitor, kept between notes
    v: f32,
    puls: f32,
    gate_vorher: bool,
    trig_vorher: bool,
    /// accent latched at the attack
    akzent: bool,
    /// `meg` is rising (attack ramp)
    anstieg: bool,
    legato: bool,
    /// gate time of the running note in samples (0 = none) and the samples since its attack
    tor_n: u32,
    tor_t: u32,
    /// cached coefficients and the parameters they were computed from
    tau_meg: f32,
    k_meg: f32,
    k_puls: f32,
    sweep_k: f32,
    k_laden: f32,
    k_entladen: f32,
    attack_k: f32,
    attack_schritt: f32,
}

/// One-pole coefficient 1 - e^(-1/(tau sr)) for `tau` seconds, in f64 so that a very long tau still gives a defined value
fn koeff(tau: f32, sr: f32) -> f32 {
    (1.0 - (-1.0 / (tau.max(1e-6) as f64 * sr as f64)).exp()) as f32
}

impl Akzentkreis {
    pub fn neu(sr: f32) -> Self {
        Akzentkreis {
            sr,
            meg: 0.0,
            v: 0.0,
            puls: 0.0,
            gate_vorher: false,
            trig_vorher: false,
            akzent: false,
            anstieg: false,
            legato: false,
            tor_n: 0,
            tor_t: 0,
            tau_meg: f32::NAN,
            k_meg: 1.0,
            k_puls: koeff(TAU_PULS_S, sr),
            sweep_k: f32::NAN,
            k_laden: 1.0,
            k_entladen: 1.0,
            attack_k: f32::NAN,
            attack_schritt: 1.0,
        }
    }

    /// One sample for the inputs `gate`, `trig`, `akzent`, `decay`, `acc_decay`, `sweep`, `attack` and `torzeit` (the gate time in SECONDS: the
    /// program step turns beats into seconds when `takt` is 1), the input `slide` not wired (every `trig` on a held gate is legato).
    #[inline]
    #[allow(clippy::too_many_arguments)]
    pub fn schritt(&mut self, gate: f32, trig: f32, akzent: f32, decay: f32, acc_decay: f32, sweep: f32, attack: f32, torzeit: f32) -> Ausgaenge {
        self.schritt_slide(gate, trig, akzent, decay, acc_decay, sweep, attack, torzeit, None)
    }

    /// Like `schritt` with the input `slide` (0..1, held per note): `None` = not wired (the behaviour of `schritt`), `Some(s)` = wired.
    #[inline]
    #[allow(clippy::too_many_arguments)]
    pub fn schritt_slide(&mut self, gate: f32, trig: f32, akzent: f32, decay: f32, acc_decay: f32, sweep: f32, attack: f32, torzeit: f32,
        slide: Option<f32>) -> Ausgaenge {
        let hoch = gate > 0.5;
        let trig_flanke = trig > 0.5 && !self.trig_vorher;
        // `slide` wired: only a `trig` on a held gate WITH slide >= 0.5 is legato; without it the note touches the last one and still attacks anew
        let ohne_slide = matches!(slide, Some(s) if s < 0.5);
        let neu_angeschlagen = ((trig_flanke || hoch) && !self.gate_vorher) || (trig_flanke && self.gate_vorher && ohne_slide);
        // coefficients: only when the parameter changed
        let sweep = sweep.clamp(0.0, 1.0);
        if sweep != self.sweep_k {
            self.sweep_k = sweep;
            self.k_laden = koeff(TAU_LADEN_BASIS_S + sweep * TAU_LADEN_SPANNE_S, self.sr);
            self.k_entladen = koeff(TAU_ENTLADEN_BASIS_S + sweep * TAU_ENTLADEN_SPANNE_S, self.sr);
        }
        if attack != self.attack_k {
            self.attack_k = attack;
            self.attack_schritt = if attack > 0.0 { (1.0 / (attack as f64 * self.sr as f64)).min(1.0) as f32 } else { 1.0 };
        }
        if neu_angeschlagen {
            self.akzent = akzent >= 0.5;
            self.anstieg = true;
            self.legato = false;
            self.tor_n = if torzeit > 0.0 { ((torzeit as f64 * self.sr as f64).round() as u32).max(1) } else { 0 };
            self.tor_t = 0;
        } else if trig_flanke {
            // a trigger on a held gate: the note continues, the gate time of the earlier note is released
            self.legato = true;
            self.tor_n = 0;
        }
        self.gate_vorher = hoch;
        self.trig_vorher = trig > 0.5;

        // main envelope
        if self.anstieg {
            self.meg += self.attack_schritt;
            if self.meg >= 1.0 {
                self.meg = 1.0;
                self.anstieg = false;
            }
        } else {
            let tau = if self.akzent { acc_decay } else { decay };
            if tau != self.tau_meg {
                self.tau_meg = tau;
                self.k_meg = (-1.0 / (tau.max(1e-6) as f64 * self.sr as f64)).exp() as f32;
            }
            self.meg *= self.k_meg;
            if self.meg < AK_SCHNITT {
                self.meg = 0.0;
            }
        }
        // sweep capacitor: never reset by a note
        if self.akzent && hoch {
            self.v += (self.meg - self.v) * self.k_laden;
        } else {
            self.v -= self.v * self.k_entladen;
        }
        if self.v < AK_SCHNITT {
            self.v = 0.0;
        }
        // accent pulse
        let ziel = if self.akzent { self.meg } else { 0.0 };
        self.puls += (ziel - self.puls) * self.k_puls;
        if self.puls < AK_SCHNITT {
            self.puls = 0.0;
        }
        // gate time
        let tor_offen = hoch && (self.tor_n == 0 || self.tor_t < self.tor_n);
        if hoch {
            self.tor_t = self.tor_t.saturating_add(1);
        }
        let klingt = hoch || self.meg > 0.0;
        (self.meg, self.v, self.puls, tor_offen as u8 as f32, if self.legato && klingt { 1.0 } else { 0.0 })
    }

    pub fn zuruecksetzen(&mut self) {
        let sr = self.sr;
        *self = Akzentkreis::neu(sr);
    }
}
