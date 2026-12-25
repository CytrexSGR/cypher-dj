// What the core says about the effect chains and the control rows do not carry: per slot asleep, ringing out and cost (/zustand/chain, about twice a
// second), why the overload protection switched a slot off (/e/chain_overload), and which graph a slot held just before it was taken out (the tail that
// rings out). stream.js and graphs_view.js feed it, the chip row of the dock reads it. No DOM.
import { slotName } from '../chain_names.js';

/** A report older than this is not shown (the page server uses the same span for GET /graph/chain). */
export const CHAIN_REPORT_MS = 2000;
/** After a removal the chip stays this long as "ringing out" until the next report of the core says whether there is a tail. */
export const TAIL_GRACE_MS = 1200;

export const chainState = { reports: {}, overload: {}, tails: {} };
const leere = (o) => { for (const k of Object.keys(o)) delete o[k]; };
export function chainReset() { leere(chainState.reports); leere(chainState.overload); leere(chainState.tails); }

const report = (asleep, leaving, cost, at) => ({ asleep: Number(asleep) === 1, leaving: Number(leaving) === 1, cost: Math.round(Number(cost) * 10) / 10, at });
export function chainReport(f, now = Date.now()) { chainState.reports[slotName(String(f.strip), Number(f.slot))] = report(f.asleep, f.leaving, f.cost, now); }
export function chainOverload(f) { chainState.overload[slotName(String(f.strip), Number(f.slot))] = { cost: Number(f.cost), load: Number(f.load) }; }

/** The start frame of the event stream: the page server's last report per slot and the reasons that still hold. */
export function chainFromStand(f, now = Date.now()) {
  chainReset();
  for (const [id, r] of Object.entries(f?.chains ?? {})) chainState.reports[id] = report(r.asleep, r.leaving, r.cost, now);
  for (const [id, o] of Object.entries(f?.chain_overload ?? {})) chainState.overload[id] = { cost: Number(o.cost), load: Number(o.load) };
}

/** The loaded graphs changed from `alt` to `neu`: a reason belongs to the graph that was in the slot; a graph taken out leaves its name for the tail. */
export function chainGraphs(neu, alt, now = Date.now()) {
  for (const id of new Set([...Object.keys(alt ?? {}), ...Object.keys(neu ?? {})])) {
    if (neu?.[id] === alt?.[id]) continue;
    if (alt?.[id]) delete chainState.overload[id];
    if (neu?.[id]) delete chainState.tails[id];
    else chainState.tails[id] = { name: alt[id], at: now };
  }
}

/** A control row arrived: a slot that is on again needs no reason any more. */
export function chainRowValue(pfad, wert) {
  if (pfad.endsWith('/on') && wert >= 0.5) delete chainState.overload[pfad.slice(0, -'/on'.length)];
}
