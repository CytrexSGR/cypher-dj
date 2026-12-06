//! Inner peak of an audio-holding block (insert stage sleep, decision V1).
//!
//! A block with audio memory (delay line, loop, pitch window, reverb line, look-ahead) notes the absolute value of every sample it
//! writes into that memory. The host reads the largest value once per effect call (`take`), so a loop that rings on behind a closed mix
//! knob is seen although the block's output is silent. One compare per write, no allocation; a block that is not counted (its output
//! comes from a source that runs on its own, or the graph is not an effect) does not track at all (`an` false).
//!
//! A non-finite value counts as loud: NaN is sticky (once noted it stays until `nehmen`), infinity is larger than every finite value.

/// The peak is kept as the bit pattern of the absolute value: for non-negative floats the integer order is the float order, and every NaN
/// (0x7fc00000 and up) lies above infinity (0x7f800000), so an integer `max` is branch-free and keeps a NaN sticky.
const BETRAG: u32 = 0x7fff_ffff;

#[derive(Clone, Copy, Debug)]
pub struct Spitze {
    max: u32,
    /// the translation counts this block (an effect graph, and the node is not fed by a source)
    zaehlt: bool,
    /// the run-time switch (`Programm::setze_messen`), on by default
    schalter: bool,
    /// BETRAG when zaehlt && schalter, else 0: what `merke` masks the value with
    maske: u32,
}

impl Default for Spitze {
    fn default() -> Self { Spitze { max: 0, zaehlt: false, schalter: true, maske: 0 } }
}

impl Spitze {
    /// Notes one written sample (one mask, one integer max, no branch)
    #[inline(always)]
    pub fn merke(&mut self, v: f32) {
        self.max = self.max.max(v.to_bits() & self.maske);
    }

    /// Largest value noted since the last call (0 when none, NaN/inf when a non-finite value went in); starts over
    pub fn nehmen(&mut self) -> f32 {
        let m = f32::from_bits(self.max);
        self.max = 0;
        m
    }

    /// The peak is taken (counted and switched on): a block whose measure costs more than one compare asks before it computes it
    #[inline(always)]
    pub fn an(&self) -> bool { self.maske != 0 }

    fn setze_maske(&mut self) { self.maske = if self.zaehlt && self.schalter { BETRAG } else { 0 }; }

    /// Translation: this block counts (or not)
    pub fn zaehle(&mut self, ja: bool) {
        self.zaehlt = ja;
        self.setze_maske();
        self.max = 0;
    }

    /// Run-time switch for tests and cost measurement
    pub fn schalte(&mut self, an: bool) {
        self.schalter = an;
        self.setze_maske();
        self.max = 0;
    }
}

/// `max` of two peaks that keeps NaN
#[inline]
pub fn groesser(a: f32, b: f32) -> f32 {
    if a.is_nan() || b.is_nan() { f32::NAN } else if b > a { b } else { a }
}

/// What a block with audio memory offers the host (the default `Programm` code calls it through `Schritt`)
pub trait Gedaechtnis {
    /// largest value written into the block's audio memory since the last call; starts over
    fn spitze_nehmen(&mut self) -> f32;
    /// translation: count this block (true) or not
    fn spitze_zaehle(&mut self, ja: bool);
    /// run-time switch
    fn spitze_schalte(&mut self, an: bool);
}
