//! Gate (Slice 4c, D5): öffnet, wenn die Hüllkurve von max(|L|, |R|) über die Schwelle steigt, und schließt erst, wenn
//! sie `hyst` dB darunter fällt (Hysterese gegen Flattern). Geschlossen senkt es um `tiefe` dB ab. Die Verstärkung folgt
//! dem Ziel mit `attack` (öffnen) und `release` (schließen), beides EinPol. Die Hüllkurve hält Spitzen und fällt mit
//! 10 ms, damit Nulldurchgänge das Gate nicht schließen. Frisch und nach dem Zurücksetzen ist es geschlossen.

/// Abfall der Hüllkurve in ms
const HUELLE_MS: f32 = 10.0;
/// kleiner als das wird die Hüllkurve 0 (D11)
const NULL: f32 = 1e-30;

pub struct Gate {
    auf: f32,
    zu: f32,
    tief: f32,
    k_att: f32,
    k_rel: f32,
    a_huelle: f32,
    huelle: f32,
    offen: bool,
    g: f32,
}

impl Gate {
    pub fn neu(schwelle_db: f32, hyst_db: f32, tiefe_db: f32, attack_ms: f32, release_ms: f32, sr: f32) -> Self {
        let k = |ms: f32| 1.0 - (-1.0 / (ms.max(0.01) * sr / 1000.0)).exp();
        let lin = |db: f32| 10f32.powf(db / 20.0);
        let tief = lin(-tiefe_db);
        Gate { auf: lin(schwelle_db), zu: lin(schwelle_db - hyst_db), tief, k_att: k(attack_ms), k_rel: k(release_ms),
               a_huelle: (-1.0 / (HUELLE_MS * sr / 1000.0)).exp(), huelle: 0.0, offen: false, g: tief }
    }

    pub fn offen(&self) -> bool {
        self.offen
    }

    /// aktuelle Verstärkung (linear)
    pub fn verstaerkung(&self) -> f32 {
        self.g
    }

    /// aktuelle Hüllkurve (linear)
    pub fn huelle(&self) -> f32 {
        self.huelle
    }

    /// Same as `prozess_key(l, r, l, r)`: the gate detects on its own input.
    #[inline]
    pub fn prozess(&mut self, l: f32, r: f32) -> (f32, f32) {
        self.prozess_key(l, r, l, r)
    }

    /// Detects on the key (`kl`, `kr`) instead of on the audio; the key is never heard (S9, D4). A non-finite key level
    /// counts as silence, otherwise +Inf would hold the envelope open forever.
    #[inline]
    pub fn prozess_key(&mut self, l: f32, r: f32, kl: f32, kr: f32) -> (f32, f32) {
        let p = kl.abs().max(kr.abs());
        let p = if p.is_finite() { p } else { 0.0 };
        self.huelle = p.max(self.huelle * self.a_huelle);
        if self.huelle < NULL {
            self.huelle = 0.0;
        }
        if !self.offen && self.huelle > self.auf {
            self.offen = true;
        } else if self.offen && self.huelle < self.zu {
            self.offen = false;
        }
        let ziel = if self.offen { 1.0 } else { self.tief };
        let k = if ziel > self.g { self.k_att } else { self.k_rel };
        self.g += k * (ziel - self.g);
        (l * self.g, r * self.g)
    }

    pub fn zuruecksetzen(&mut self) {
        self.huelle = 0.0;
        self.offen = false;
        self.g = self.tief;
    }

    /// The device slept `n` samples of silence (key and audio zero): advances envelope, hysteresis and gain by the slept time with the
    /// block's own laws, in O(1), so the first block after the sleep equals the one that ran through the silence. The envelope decays
    /// by `a_huelle^n`; an open gate closes at the first sample whose envelope is below the closing threshold (the samples before
    /// it still pull the gain towards 1 with the attack, the ones from it on towards the floor with the release).
    pub fn nach_stille(&mut self, n: u64) {
        if n == 0 { return; }
        let a = self.a_huelle as f64;
        let h0 = self.huelle as f64;
        // 1-based index of the first silent sample at which the open gate closes (n + 1: it stays open)
        let schliesst = if !self.offen {
            0
        } else if !(h0 > 0.0) || h0 * a < self.zu as f64 {
            1
        } else {
            let m = ((self.zu as f64 / h0).ln() / a.ln()).floor() as u64 + 1;
            m.min(n + 1)
        };
        let (mut g, tief) = (self.g as f64, self.tief as f64);
        // `cnt` samples towards `ziel`: the coefficient is the one the per-sample code picks (attack upwards, release otherwise)
        let folge = |g: f64, ziel: f64, cnt: u64| -> f64 {
            if cnt == 0 { return g; }
            let k = if ziel > g { self.k_att } else { self.k_rel } as f64;
            ziel + (g - ziel) * (1.0 - k).clamp(0.0, 1.0).powf(cnt as f64)
        };
        if self.offen {
            let offene = schliesst - 1;
            g = folge(g, 1.0, offene);
            g = folge(g, tief, n - offene);
        } else {
            g = folge(g, tief, n);
        }
        self.g = g as f32;
        self.offen = self.offen && schliesst > n;
        let h = (h0 * a.powf(n as f64)) as f32;
        self.huelle = if h < NULL { 0.0 } else { h };
    }
}
