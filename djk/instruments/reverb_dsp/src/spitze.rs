//! Inner peak of the reverb for a host that lets the device sleep in silence (the modular host, `ruhe.rs`): the largest absolute value
//! any of the reverb's memories took in since the last `nehmen`. One mask and one integer max per value, no branch, no allocation;
//! off by default (a host that does not ask pays one `and`). Same scheme as the host's `spitze.rs`: for non-negative floats the integer
//! order of the bit pattern is the float order and every NaN lies above infinity, so a NaN stays until `nehmen`.

const BETRAG: u32 = 0x7fff_ffff;

#[derive(Clone, Copy, Debug)]
pub(crate) struct Spitze {
    max: u32,
    zaehlt: bool,
    schalter: bool,
    maske: u32,
}

impl Default for Spitze {
    fn default() -> Self { Spitze { max: 0, zaehlt: false, schalter: true, maske: 0 } }
}

impl Spitze {
    #[inline(always)]
    pub fn merke(&mut self, v: f32) { self.max = self.max.max(v.to_bits() & self.maske); }
    #[inline(always)]
    pub fn an(&self) -> bool { self.maske != 0 }
    fn maske(&mut self) { self.maske = if self.zaehlt && self.schalter { BETRAG } else { 0 }; self.max = 0; }
    pub fn zaehle(&mut self, ja: bool) { self.zaehlt = ja; self.maske(); }
    pub fn schalte(&mut self, an: bool) { self.schalter = an; self.maske(); }
    pub fn nehmen(&mut self) -> f32 { let m = f32::from_bits(self.max); self.max = 0; m }
}
