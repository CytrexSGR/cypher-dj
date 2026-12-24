//! Exact sleep of a graph handle. A graph at rest (silent input, output and inner peak exactly zero, knobs at their targets, no
//! event waiting, no glide) of a kind that `baukasten_dsp::ruhe::exact` admits is not computed: its blocks come out as zeros, and no
//! bit of what follows differs from a twin that computed them. The decision is taken per block, inside the block call: a note, an
//! input sample or a knob value that arrives with a block has that whole block computed, so it sounds at its sample.
//! No allocation, no lock, no system call.
use super::CypherBk;
use baukasten_dsp::je_breite;

/// Sleep state of one handle
#[derive(Default)]
pub(super) struct Sleep {
    /// samples of rest before the first skipped block, 0 = this graph is computed in every block
    hold: u64,
    /// the host may switch the sleep off (tests compare both)
    allowed: bool,
    /// samples at rest without a gap
    quiet: u64,
    /// the last block was skipped
    slept: bool,
    /// inner peak of the blocks since the host asked for it (the sleep reads it after every block, the host must still get it)
    inner: f32,
}

impl Sleep {
    pub(super) fn new(json: &str, fs: f32) -> Sleep {
        let hold = if baukasten_dsp::ruhe::exact(json, fs) { baukasten_dsp::ruhe::halte_samples(1, fs) } else { 0 };
        Sleep { hold, allowed: true, ..Sleep::default() }
    }

    /// Something changed the program's state from outside the queue: it has to show again that it is at rest.
    pub(super) fn disturb(&mut self) {
        self.quiet = 0;
    }
}

fn silent(x: &[f32]) -> bool {
    x.iter().all(|&v| v == 0.0)
}

impl CypherBk {
    /// Nothing waits, nothing glides, every knob is on its target: the graph moves only if its audio does.
    fn settled(&self) -> bool {
        self.n_warte == 0 && self.bend_rest == 0 && self.mod_rest == 0 && self.pegel_rest == 0 && self.ist == self.ziel
    }

    /// One block: skipped when the graph has been at rest for the hold time and nothing arrives, computed otherwise.
    pub(super) fn run_block(&mut self, input: Option<(&[f32], &[f32])>, l: &mut [f32], r: &mut [f32]) {
        self.sleep.slept = false;
        if self.sleep.hold == 0 {
            return self.block(input, l, r);
        }
        let at_rest = self.settled() && input.is_none_or(|(a, b)| silent(a) && silent(b));
        if at_rest && self.sleep.allowed && self.sleep.quiet >= self.sleep.hold {
            l.fill(0.0);
            r.fill(0.0);
            let n = l.len();
            je_breite!(mut self.p, p => p.takt_weiter(n));
            self.sleep.slept = true;
            return;
        }
        self.block(input, l, r);
        let peak = je_breite!(mut self.p, p => p.innere_spitze());
        if peak > self.sleep.inner || peak.is_nan() {
            self.sleep.inner = peak;
        }
        let quiet = at_rest && peak == 0.0 && silent(l) && silent(r) && self.settled();
        self.sleep.quiet = if quiet { self.sleep.quiet.saturating_add(l.len() as u64) } else { 0 };
    }

    /// The inner peak since the last call, for the host (`cypher_bk_innere_spitze`).
    pub(super) fn take_inner_peak(&mut self) -> f32 {
        if self.sleep.hold == 0 {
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
    }
}
