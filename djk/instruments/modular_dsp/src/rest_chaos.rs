//! May a `chaos` source walk on alone while the rest of its instrument is skipped? An attractor has no closed form, so a sleep cannot
//! move it on in one step like an LFO. But it is a small part of a graph: the host keeps only the attractor running
//! (`Programm::rest_block`), and at the wake it stands bit for bit where the twin has it. That holds while its rate stands still
//! during the rest, and while everything that listens to it is computed anew from the present value: filter cutoffs, table positions,
//! shaper drives. A pitch, a glide, a clock or a modulation slot would need the whole curve of the slept stretch: such a
//! source keeps the device awake as long as someone hears it.
use crate::format::Graph;
use crate::ruhe::{art_von, getaintet, oberhalb, EXACT_FILTERS, TON};

/// Steps that pass a value on without keeping any of it
const PASS: &[&str] = &["mul", "add", "wahl", "transponiere"];
/// What may set the rate: values that stand still while no voice is held and no knob turns
const STILL: &[&str] = &["regler", "konst", "mul", "add", "transponiere", "note"];
/// Ports of a tone source through which its phase, not only its colour, would follow the attractor
const PHASE_PORTS: &[&str] = &["hz", "fm", "verstimmung", "sync", "trig", "hart"];

/// `id` is a `chaos` node of the instrument graph `g`: can the rest move it on alone?
pub(crate) fn walks_alone(g: &Graph, id: &str) -> bool {
    if !["rate", "trig"].iter().all(|p| oberhalb(g, id, p).iter().all(|a| STILL.contains(a))) {
        return false;
    }
    let sources = getaintet(g);
    let mut open = vec![id];
    let mut seen = vec![id];
    while let Some(x) = open.pop() {
        let from_x = |s: &str| s.split_once('.').map_or(s, |(n, _)| n) == x;
        if g.modulation.iter().any(|s| from_x(&s.quelle) || s.via.as_deref().is_some_and(from_x)) {
            return false;
        }
        for e in g.kanten.iter().filter(|e| from_x(&e.von)) {
            let Some((node, port)) = e.nach.split_once('.') else { return false };
            let kind = art_von(g, node);
            // a product with the voice is silent during the rest: nothing of the attractor gets past it
            if kind == "mul" && !sources.contains(node) {
                continue;
            }
            if PASS.contains(&kind) {
                if !seen.contains(&node) {
                    seen.push(node);
                    open.push(node);
                }
            } else if !(EXACT_FILTERS.contains(&kind) || matches!(kind, "pan" | "kamm") || (TON.contains(&kind) && !PHASE_PORTS.contains(&port))) {
                return false;
            }
        }
    }
    true
}
