//! Leitung (Slice 4f): verzögert um 0 bis `max` Samples, mit Bruchteil. Unter einem Sample linear zwischen den zwei
//! jüngsten Werten, darüber Lagrange 3. Ordnung (`chorus::lagrange4`); ganzzahlige Verzögerungen sind in beiden Zweigen
//! exakt. Geschrieben wird höchstens ±GRENZE, nicht Endliches als 0 und Denormales als 0: eine Rückkopplung über 1 ohne
//! Sättigung bleibt so beschränkt. Der Puffer wird in `neu` angefordert, nie im Lauf.
use crate::chorus::lagrange4;

/// Betrag, auf den jeder geschriebene Wert begrenzt wird (+12 dBFS)
pub const GRENZE: f32 = 4.0;
/// kleiner als das wird 0
const NULL: f32 = 1e-30;

/// Glide of a delay time in samples: two cascaded one-poles (so the speed of the read head changes smoothly, not in a step, which
/// is what makes a knob turned while sound runs click). The first call takes the target as it is (no glide in from 0 samples).
#[derive(Clone, Copy, Default)]
pub struct Gleit {
    a: f64,
    z: f64,
    belegt: bool,
}

impl Gleit {
    /// Coefficient of one stage for a total glide time of `ms` (two stages of `ms / 2` each); 0 ms is 1 (no glide)
    pub fn koeffizient(ms: f64, sr: f64) -> f64 {
        if ms > 0.0 { 1.0 - (-2.0 / (ms * 1e-3 * sr)).exp() } else { 1.0 }
    }

    /// One sample: the smoothed delay for the target `ziel` (non-finite targets are taken as they are, the line clamps them)
    #[inline]
    pub fn schritt(&mut self, ziel: f64, k: f64) -> f64 {
        if !self.belegt || !ziel.is_finite() {
            (self.a, self.z, self.belegt) = (ziel, ziel, ziel.is_finite());
            return ziel;
        }
        self.a += k * (ziel - self.a);
        self.z += k * (self.a - self.z);
        self.z
    }

    pub fn zuruecksetzen(&mut self) {
        *self = Gleit::default();
    }

    /// After a sleep: the next sample takes its target as it is (the stage followed the knob while it slept)
    pub fn springen(&mut self) {
        self.belegt = false;
    }
}

pub struct Leitung {
    buf: Vec<f32>,
    maske: usize,
    pos: usize,
    max: f64,
    spitze: crate::spitze::Spitze,
}

impl Leitung {
    /// `max` größte Verzögerung in Samples
    pub fn neu(max: usize) -> Self {
        let laenge = (max + 4).next_power_of_two();
        Leitung { buf: vec![0.0; laenge], maske: laenge - 1, pos: 0, max: max as f64, spitze: Default::default() }
    }

    /// Schreibt `x` und liest den Wert von vor `verz` Samples (0 = `x` selbst); `verz` wird auf 0..max geklemmt,
    /// nicht Endliches gilt als `max`
    #[inline]
    pub fn prozess(&mut self, x: f32, verz: f64) -> f32 {
        self.spitze.merke(x);
        let x = if x.is_finite() { x.clamp(-GRENZE, GRENZE) } else { 0.0 };
        let x = if x.abs() < NULL { 0.0 } else { x };
        self.pos = (self.pos + 1) & self.maske;
        self.buf[self.pos] = x;
        let e = if verz.is_finite() { verz.clamp(0.0, self.max) } else { self.max };
        if e < 1.0 {
            let a = self.buf[self.pos] as f64;
            let b = self.buf[self.pos.wrapping_sub(1) & self.maske] as f64;
            (a + (b - a) * e) as f32
        } else {
            lagrange4(&self.buf, self.maske, self.pos, e)
        }
    }

    pub fn zuruecksetzen(&mut self) {
        self.buf.iter_mut().for_each(|v| *v = 0.0);
        self.pos = 0;
    }
}

impl crate::spitze::Gedaechtnis for Leitung {
    fn spitze_nehmen(&mut self) -> f32 { self.spitze.nehmen() }
    fn spitze_zaehle(&mut self, ja: bool) { self.spitze.zaehle(ja) }
    fn spitze_schalte(&mut self, an: bool) { self.spitze.schalte(an) }
}
