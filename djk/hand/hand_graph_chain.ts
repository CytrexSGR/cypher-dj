// Effect chains (container strips and DJ master): slot 1 is the strip, slot n is <strip>.<n>. The parts of the tools `graph` and `graph_plaetze` that
// know chains: graph loads into a slot (POST /graph) and plays the chain (POST /graph/chain), graph_plaetze leaves out the empty further slots.
import { fehlerAntwort, http } from './hand_core.ts';
import { CHAIN_NUMBERS, CHAIN_SLOT_NAMES, CHAIN_STRIPS, chainSlotOf, slotName } from '../ui/chain.ts';
import { CHAIN_ROWS } from '../ui/public/live_dock/chain_rows.js';

const ROW_LIST = CHAIN_ROWS.map((r) => `${r.id} (${r.for}: ${r.moment}; played by ${r.hands.map((h) => h[1]).join(' and ')})`).join('; ');

const DUB = ['fx-filter-regler', 'fx-bandecho', 'fx-federhall', 'fx-roehre'];   // filter, tape echo, spring reverb, tube saturation
const DUB_CHAIN = DUB.slice(0, CHAIN_NUMBERS.length).map((graph, i) => `${graph} on ${slotName(CHAIN_STRIPS[0], i + 1)}`).join(', ');

export const CHAIN_HINT = `Effect chains: every container strip and the DJ master hold up to ${CHAIN_NUMBERS.length} effects in series (slot 1 is the strip name, slot n is <strip>.<n>, e.g. ${slotName(CHAIN_STRIPS[0], 2)}); order, on and mix play the chain. A dub chain: load ${DUB_CHAIN}, then turn <slot>/bk/<k> with regler.`;

export const CHAIN_TEXT = `${CHAIN_HINT} order is the playing order of the slot numbers (e.g. [2,1,3,4]), on false bypasses one slot without a click, mix 0..1 is its dry/wet; they can be given with a name or without. name "" takes a slot's effect out and its tail rings out; another graph loaded over a running one keeps the tail too. A sleeping slot (silent input) costs nothing; the core switches an effect off, without its tail, when the audio callback runs out of time (graph_plaetze chains says so). The answer to order, on or mix is the chain {order, latency, latency_max, slots}. fx/3, fx/4 and the stream channels have no chain. row (with a strip as kanal, without name) loads a ready row and replaces the chain of that strip; the answer gives hands, the two regler paths that play it. The rows: ${ROW_LIST}.`;

export const CHAIN_PLACES_TEXT = 'Effect chains: the further slots <strip>.<n> are listed only when they hold a graph; chains (first in the answer: console strips with a chain) gives per strip order (the slot numbers in playing order), latency, latency_max and slots with slot, id, graph, on, mix, asleep (silent input, costs nothing), leaving (its tail still rings), cost (percent of the audio period, null = no report) and switched_off (why the overload protection switched it off).';

/** The slot names beyond slot 1 (slot 1 is the strip itself and already listed). */
export const CHAIN_FURTHER_SLOTS: readonly string[] = CHAIN_SLOT_NAMES.slice(CHAIN_STRIPS.length);

export const CHAIN_SCHEMA = {
  order: { type: 'array', items: { type: 'integer' }, description: `effect chain of a strip: the slot numbers ${CHAIN_NUMBERS.join(', ')} in playing order, e.g. [2,1,3,4]` },
  on: { type: 'boolean', description: 'effect chain: false bypasses this slot, true plays it' },
  mix: { type: 'number', description: 'effect chain: dry/wet of this slot, 0..1' },
  row: { type: 'string', enum: CHAIN_ROWS.map((r) => r.id), description: 'effect chain: load a whole ready row onto the strip (kanal), replacing its effects; without name, order, on and mix' },
};

export async function graphLauf(p: Record<string, unknown>) {
  if (p.row !== undefined) return rowLauf(p);
  const kette = Object.fromEntries(Object.keys(CHAIN_SCHEMA).filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
  const felder = Object.keys(kette), ziel = typeof p.kanal === 'string' ? chainSlotOf(p.kanal) : null;
  const one = CHAIN_STRIPS.find((s) => p.kanal === `${s}.1`);
  if (felder.length && !ziel) return fehlerAntwort(400, 'argument_ungueltig', `${felder.join(', ')}: only for effect chains (${CHAIN_STRIPS.join(', ')} and their further slots <strip>.${CHAIN_NUMBERS[1]} to <strip>.${CHAIN_NUMBERS.at(-1)}; slot 1 is the strip name itself${one ? ` (kanal "${one}")` : ''}), not for ${String(p.kanal)}`);
  if (!felder.length && p.name === undefined) return fehlerAntwort(400, 'argument_ungueltig', 'give name (a graph, "" removes) or order, on, mix of a chain; which effect is on, its mix and why one was switched off is read with graph_plaetze (chains)');
  const spiele = () => http('POST', '/graph/chain', { channel: ziel?.strip, ...(p.on !== undefined || p.mix !== undefined ? { slot: ziel?.slot } : {}), ...kette });
  if (p.name === undefined) return spiele();
  const geladen = await http('POST', '/graph', { kanal: p.kanal, name: p.name });
  const q = geladen.j.quittung as { status?: number } | null | undefined;
  if (!felder.length || geladen.code >= 400 || q?.status === 6) return geladen;
  if (q === null) return { ...geladen, j: { ...geladen.j, chain_not_sent: `the graph is still loading: order, on and mix were not sent; call graph again with them once graph_plaetze shows it on ${String(p.kanal)}` } };
  const r = await spiele();
  if (r.code >= 400) return { code: r.code, j: { ...r.j, text: `${String(p.name) || 'nothing'} is on ${String(p.kanal)}, but order, on and mix were refused: ${String(r.j.text ?? r.j.fehler)}` } };
  return { ...geladen, j: { ...geladen.j, chain: r.j } };
}

async function rowLauf(p: Record<string, unknown>) {
  const ziel = typeof p.kanal === 'string' ? chainSlotOf(p.kanal) : null;
  if (!ziel) return fehlerAntwort(400, 'argument_ungueltig', `row: only for effect chains (${CHAIN_STRIPS.join(', ')}), not for ${String(p.kanal)}`);
  if (['name', 'order', 'on', 'mix'].some((k) => p[k] !== undefined)) return fehlerAntwort(400, 'argument_ungueltig', 'row replaces the whole chain: give only kanal and row');
  return http('POST', '/graph/chain', { channel: ziel.strip, row: p.row });
}

export async function graphPlaetzeLauf(p: Record<string, unknown>) {
  const r = await http('GET', p.ebene ? `/graph/plaetze?ebene=${encodeURIComponent(String(p.ebene))}` : '/graph/plaetze');
  if (r.code !== 200 || !Array.isArray(r.j.plaetze)) return r;
  const { chains, plaetze, ...rest } = r.j as { chains?: unknown; plaetze: { slot?: number; graph?: unknown }[] };
  // the chains first: the state of the effect rows (on, mix, switched off) is what one looks for, behind tens of thousands of characters of knobs
  return { ...r, j: { ...(chains === undefined ? {} : { chains }), plaetze: plaetze.filter((x) => (x.slot ?? 1) === 1 || x.graph), ...rest } };
}
