//! Sleep of a graph handle: a graph at rest is not computed. Two rules, one per graph, decided once at load; the decision to skip is
//! taken per block, inside the block call, so it is the same for live play, the arrangement and the export: a note, an input sample or
//! a knob value that arrives with a block has that whole block computed, so it sounds at its sample. No allocation, no lock, no system
//! call.
//!
//! * **Exact sleep** (kinds that `baukasten_dsp::ruhe::exact` admits: arithmetic, filters, shapers, the drum kit): input, output and
//!   inner peak exactly zero, and no bit of what follows differs from a twin that computed every block, whatever the block lengths.
//! * **Voice rest** (instrument graphs that `baukasten_dsp::ruhe::stimmruhe` admits: the synths): no held or releasing voice and
//!   everything behind the voice amplitude, the inner peak and the output below -140 dBFS for the hold time. The wake moves on what
//!   counts time (`Programm::schlaf_vorbei`: oscillator and LFO phases, drift, glides, beat-synced phases from the host beat); filter
//!   states ahead of the amplitude are the old ones. Not bit for bit, see `ruhe.rs`.
use super::CypherBk;
use baukasten_dsp::je_breite;
use baukasten_dsp::ruhe::SCHWELLE;

#[derive(Default, Clone, Copy, PartialEq)]
enum Rule {
    /// computed in every block
    #[default]
    Awake,
    Exact,
    VoiceRest,
}

/// Sleep state of one handle
#[derive(Default)]
pub(super) struct Sleep {
    rule: Rule,
    /// samples of rest before the first skipped block
    hold: u64,
    /// the host may switch the sleep off (tests compare both)
    allowed: bool,
    /// samples at rest without a gap
    quiet: u64,
    /// the last block was skipped
    slept: bool,
    /// inner peak of the blocks since the host asked for it (the sleep reads it after every block, the host must still get it)
    inner: f32,
    /// samples of voice rest the program has not been told about yet
    owed: u64,
}

impl Sleep {
    pub(super) fn new(json: &str, fs: f32) -> Sleep {
        let (rule, buffer) = if baukasten_dsp::ruhe::exact(json, fs) {
            (Rule::Exact, 1)
        } else {
            baukasten_dsp::ruhe::stimmruhe(json, fs).map_or((Rule::Awake, 0), |grenze| (Rule::VoiceRest, grenze))
        };
        Sleep { rule, hold: baukasten_dsp::ruhe::halte_samples(buffer, fs), allowed: true, ..Sleep::default() }
    }

    /// Something changed the program's state from outside the queue: it has to show again that it is at rest.
    pub(super) fn disturb(&mut self) {
        self.quiet = 0;
    }

    /// The program was reset: it starts over, nothing to catch up.
    pub(super) fn reset(&mut self) {
        (self.quiet, self.owed) = (0, 0);
    }

    /// The slept samples the program has not been told about, handed out once.
    pub(super) fn take_owed(&mut self) -> u64 {
        std::mem::take(&mut self.owed)
    }
}

fn silent(x: &[f32]) -> bool {
    x.iter().all(|&v| v == 0.0)
}

/// below the threshold (a NaN is not)
fn quiet(x: &[f32]) -> bool {
    x.iter().all(|v| v.abs() < SCHWELLE)
}

impl CypherBk {
    /// A graph that may rest as a whole (voice rest) also leaves out its single voices at rest (`Programm::setze_parken`).
    pub(super) fn park(&mut self, on: bool) {
        let on = on && self.sleep.rule == Rule::VoiceRest;
        je_breite!(mut self.p, p => p.setze_parken(on));
    }

    /// Nothing waits, nothing glides, every knob is on its target: the graph moves only if its audio does.
    fn settled(&self) -> bool {
        self.n_warte == 0 && self.bend_rest == 0 && self.mod_rest == 0 && self.pegel_rest == 0 && self.ist == self.ziel
    }

    /// One block: skipped when the graph has been at rest for the hold time and nothing arrives, computed otherwise.
    pub(super) fn run_block(&mut self, input: Option<(&[f32], &[f32])>, l: &mut [f32], r: &mut [f32]) {
        self.sleep.slept = false;
        let rule = self.sleep.rule;
        if rule == Rule::Awake {
            return self.block(input, l, r);
        }
        let at_rest = self.settled() && input.is_none_or(|(a, b)| silent(a) && silent(b));
        if at_rest && self.sleep.allowed && self.sleep.quiet >= self.sleep.hold
            && !(rule == Rule::Exact && je_breite!(self.p, p => p.hidden_ring()))
        {
            l.fill(0.0);
            r.fill(0.0);
            let n = l.len();
            je_breite!(mut self.p, p => p.takt_weiter(n));
            if rule == Rule::VoiceRest {
                self.sleep.owed = self.sleep.owed.saturating_add(n as u64);
                je_breite!(mut self.p, p => p.rest_block(n));
            }
            self.sleep.slept = true;
            return;
        }
        let owed = self.sleep.take_owed();
        if owed > 0 {
            // before the block: its events and knob values meet a program that has run through the rest
            je_breite!(mut self.p, p => p.schlaf_vorbei(owed));
        }
        self.block(input, l, r);
        let peak = je_breite!(mut self.p, p => p.innere_spitze());
        if peak > self.sleep.inner || peak.is_nan() {
            self.sleep.inner = peak;
        }
        let silence = match rule {
            Rule::Exact => peak == 0.0 && silent(l) && silent(r),
            // a glide on its way changes a pitch the wake could not move the oscillators on with
            _ => peak < SCHWELLE && quiet(l) && quiet(r) && !je_breite!(self.p, p => p.gleitet()),
        };
        let at_rest = at_rest && silence && self.settled();
        self.sleep.quiet = if at_rest { self.sleep.quiet.saturating_add(l.len() as u64) } else { 0 };
    }

    /// The inner peak since the last call, for the host (`cypher_bk_innere_spitze`).
    pub(super) fn take_inner_peak(&mut self) -> f32 {
        if self.sleep.rule == Rule::Awake {
            return je_breite!(mut self.p, p => p.innere_spitze());
        }
        std::mem::take(&mut self.sleep.inner)
    }
}

/// 1 when the last block of `h` was skipped because the graph was at rest; 0 otherwise and for h null. No allocation.
#[no_mangle]
pub extern "C" fn cypher_bk_slept(h: *const CypherBk) -> u32 {
    // SAFETY: h from cypher_bk_neu or null
    unsafe { h.as_ref() }.map_or(0, |b| u32::from(b.sleep.slept))
}

/// `allow` 0: the graph is computed in every block; anything else (the state after `cypher_bk_neu`): a graph at rest may be skipped.
/// h null: no effect. No allocation; not concurrent with block.
#[no_mangle]
pub extern "C" fn cypher_bk_allow_sleep(h: *mut CypherBk, allow: u32) {
    // SAFETY: h from cypher_bk_neu or null, no concurrent call (contract of the header)
    if let Some(b) = unsafe { h.as_mut() } {
        b.sleep.allowed = allow != 0;
        b.park(allow != 0);
    }
}
