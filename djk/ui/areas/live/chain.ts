// Effect chains of the page server (methods of Oberflaeche): the state of a chain as one record, POST /graph/chain (order, on, mix, remove), and the
// reports of the core (/zustand/chain, /e/chain_overload). The graphs of the slots are loaded like every graph (graph_fx.ts graphSetzen, the slot name is
// the channel); order, on and mix are ordinary control rows written like POST /regler. Names and the order code: ../../chain.ts.
import type { Felder } from '../../../conductor/src/addresses.ts';
import { CHAIN_NUMBERS, CHAIN_STRIPS, chainSlotOf, mixRow, onRow, orderDecode, orderEncode, orderRow, slotName } from '../../chain.ts';
import { rowHands, rowSlots, type ChainRow, type RowSlot } from '../../chain_rows.ts';
import { findeGraph } from '../../graphs.ts';
import { CHAIN_ROWS, chainRowById } from '../../public/live_dock/chain_rows.js';
import { latenzMaxVonKanal } from '../../graph_slots.ts';
import { quittungAbgelehnt } from '../proj/core_path.ts';
import { barsLeft, type BuildChange } from './build_run.ts';
import type { Oberflaeche } from '../../server.ts';

/** The core sends /zustand/chain about twice a second while a chain holds a graph: a report older than this is not shown. */
export const CHAIN_REPORT_MS = 2000;

export interface ChainReport { asleep: boolean; leaving: boolean; cost: number; time: number }
export interface ChainOverload { cost: number; load: number }

export interface ChainSlot {
  slot: number; id: string; graph: string | null; on: boolean; mix: number; latency: number;
  asleep: boolean; leaving: boolean;
  /** per cent of the audio period, null without a fresh report of the core */
  cost: number | null;
  /** only while the overload protection holds the slot off: why */
  switched_off?: string;
  /** only while a Build Up in this slot waits or runs: beats of the studio clock, and the bars of four beats still to come */
  build?: { state: 'waiting' | 'building'; start_beat: number; drop_beat: number; bars_left: number; next?: true };
}
export interface Chain {
  strip: string;
  /** the slot numbers in playing order, e.g. [2,1,3,4] */
  order: number[];
  latency: number; latency_max: number;
  /** the slots that hold a graph or still ring out, in playing order */
  slots: ChainSlot[];
}

export function chainReport(this: Oberflaeche, f: Felder): void {
  const strip = String(f.strip), n = Number(f.slot);
  if (!CHAIN_STRIPS.includes(strip) || !CHAIN_NUMBERS.includes(n)) return;
  this.stand.chains[slotName(strip, n)] = { asleep: Number(f.asleep) === 1, leaving: Number(f.leaving) === 1, cost: Math.round(Number(f.cost) * 100) / 100, time: Date.now() };
}

export function chainOverload(this: Oberflaeche, f: Felder): void {
  const strip = String(f.strip), n = Number(f.slot);
  if (!CHAIN_STRIPS.includes(strip) || !CHAIN_NUMBERS.includes(n)) return;
  const id = slotName(strip, n);
  this.stand.chain_overload[id] = { cost: Math.round(Number(f.cost) * 10) / 10, load: Math.round(Number(f.load) * 10) / 10 };
  this.opt.log?.({ typ: 'chain_overload', slot: id, graph: this.stand.graphen_geladen[id] ?? null, ...this.stand.chain_overload[id] });
  tellBuilds(this, this.buildRuns.cut(id));
}

// Build Up (build_run.ts): what the core says goes in, and a change of a run goes to every page as `build_run` and into the start frame.
function tellBuilds(server: Oberflaeche, changes: BuildChange[]): void {
  for (const c of changes) {
    if (c.run) server.stand.build_runs[c.slot] = c.run; else delete server.stand.build_runs[c.slot];
    server.verteile({ a: 'build_run', f: c });
  }
}
export function buildFromKern(this: Oberflaeche, adresse: string, f: Felder): void {
  tellBuilds(this, adresse === '/uhr' ? this.buildRuns.clock(Number(f.beat), Number(f.sample), Number(f.bpm), Number(f.bpm_pro_s))
    : this.buildRuns.control(String(f.pfad), Number(f.wert), Number(f.beat)));
}
/** The loaded graphs changed: `graphs` is the new map (slot -> graph). */
export function buildSync(this: Oberflaeche, graphs: Record<string, string>): void {
  tellBuilds(this, this.buildRuns.sync(graphs, (path) => this.stand.regler[path]));
}
/** A graph was loaded into a slot by this server (also the same one again, which is a new instance in the core). */
export function buildLoaded(this: Oberflaeche, slot: string, graph: string): void {
  tellBuilds(this, this.buildRuns.loaded(slot, graph, (path) => this.stand.regler[path]));
}

/** The latency the OTHER slots of the chain of `kanal` hold (0 for a channel without a chain): the core bounds the sum. */
export function chainLatenzAndere(this: Oberflaeche, kanal: string): number {
  const s = chainSlotOf(kanal);
  if (!s) return 0;
  return CHAIN_NUMBERS.map((n) => slotName(s.strip, n)).filter((id) => id !== kanal)
    .reduce((sum, id) => { const g = this.stand.graphen_geladen[id]; return sum + (g ? findeGraph(g)?.latenz ?? 0 : 0); }, 0);
}

export function chainView(this: Oberflaeche, strip: string): Chain {
  const regler = this.stand.regler, order = orderDecode(regler[orderRow(strip)] ?? 0), jetzt = Date.now();
  const slots: ChainSlot[] = [];
  for (const n of order) {
    const id = slotName(strip, n), graph = this.stand.graphen_geladen[id] || null;
    const r = this.stand.chains[id], frisch = r && jetzt - r.time < CHAIN_REPORT_MS ? r : null;
    const leaving = frisch?.leaving ?? false;
    if (!graph && !leaving) continue;
    const on = (regler[onRow(id)] ?? 1) >= 0.5, o = on ? undefined : this.stand.chain_overload[id];
    const run = graph ? this.buildRuns.run(id) : null;
    slots.push({ slot: n, id, graph, on, mix: Math.round((regler[mixRow(id)] ?? 1) * 1000) / 1000, latency: graph ? findeGraph(graph)?.latenz ?? 0 : 0,
      asleep: Boolean(graph && frisch?.asleep), leaving, cost: frisch ? frisch.cost : null,
      ...(run ? { build: { state: run.state, start_beat: run.start_beat, drop_beat: run.drop_beat, bars_left: barsLeft(run, this.buildRuns.now),
        ...(run.next ? { next: true as const } : {}) } } : {}),
      ...(o ? { switched_off: `switched off by the overload protection: it took ${Math.round(o.cost)} % of the audio period while the whole callback took ${Math.round(o.load)} %; switch it on again with on true` } : {}) });
  }
  return { strip, order, latency: slots.reduce((sum, s) => sum + s.latency, 0), latency_max: latenzMaxVonKanal(strip), slots };
}

/** Every strip that has a chain (a graph in a slot, or one still ringing out). */
export function chainViews(this: Oberflaeche): Chain[] {
  return CHAIN_STRIPS.map((s) => this.chainView(s)).filter((c) => c.slots.length > 0);
}

export function chainGet(this: Oberflaeche, channel: string | null): { code: number; j: Record<string, unknown> } {
  if (channel === null) return { code: 200, j: { ok: true, chains: this.chainViews() } };
  const s = chainSlotOf(channel);
  if (!s) return { code: 400, j: { fehler: 'ausserhalb_bereich', text: `channel: one of ${CHAIN_STRIPS.join(', ')}` } };
  return { code: 200, j: { ok: true, ...this.chainView(s.strip) } };
}

/** A ready row (chain_rows.js) onto a strip: slots the row does not use are emptied (their tails ring out), the order becomes slot order, and every
 *  slot of the row is loaded with all its knob rows, on and mix in the batch right behind the load. */
async function loadRow(server: Oberflaeche, strip: string, row: ChainRow, quelle: string): Promise<{ code: number; j: Record<string, unknown> }> {
  if (quelle === 'cypher' && server.kiGestoppt) return { code: 409, j: { fehler: 'ki_gestoppt' } };
  let slots: RowSlot[], hands: ReturnType<typeof rowHands>;
  try { slots = rowSlots(row, strip); hands = rowHands(row, strip); }   // nothing is touched when a device or knob of the row is missing here
  catch (e) { return { code: 409, j: { fehler: 'row_geraet', row: row.id, text: `row ${row.id} does not fit the graph folder: ${(e as Error).message}` } }; }
  const need = slots.reduce((sum, s) => sum + (findeGraph(s.graph)?.latenz ?? 0), 0), room = latenzMaxVonKanal(strip);
  if (need > room) return { code: 409, j: { fehler: 'latenz_zu_hoch', row: row.id, kanal: strip, latenz_samples: need, latenz_max: room,
    text: `row ${row.id} needs ${need} samples of latency, ${strip} takes ${room}: nothing was changed` } };
  let loaded = 0;
  const broken = (r: { code: number; j: Record<string, unknown> }) => {
    const q = r.j.quittung as { status: number; grund: string } | null | undefined;
    if (r.code === 200 && q?.status !== 6) return null;
    return { code: r.code === 200 ? 409 : r.code, j: { fehler: r.j.fehler ?? q?.grund ?? 'abgelehnt', row: row.id,
      text: `row ${row.id} is only partly loaded (${loaded} of ${slots.length} effects): ${String(r.j.text ?? q?.grund ?? r.j.fehler)}` } };
  };
  // first out: what the row does not use, and what would take latency room from the new effects
  for (const n of CHAIN_NUMBERS) {
    const id = slotName(strip, n), da = server.stand.graphen_geladen[id];
    if (!da || (n <= slots.length && !findeGraph(da)?.latenz)) continue;
    const r = broken(await server.graphSetzen({ kanal: id, name: '' }, quelle));
    if (r) return r;
  }
  if ((server.stand.regler[orderRow(strip)] ?? 0) !== 0) {
    const a = server.innenAntwort();
    await server.regler({ pfad: orderRow(strip), nach: 0, takte: 0, ab: 'jetzt' }, a as unknown as Parameters<Oberflaeche['regler']>[1]);
    const r = broken({ code: a.code, j: a.j() });
    if (r) return r;
  }
  for (const s of slots) {
    const r = broken(await server.graphSetzen({ kanal: s.id, name: s.graph, vorgaben: false }, quelle, { zeilen: s.rows }));
    if (r) return r;
    loaded++;
  }
  // the answer shows what was just written, also where the core's report of it is still on its way
  const chain = server.chainView(strip);
  chain.order = orderDecode(0);
  chain.slots.sort((a, b) => a.slot - b.slot);
  for (const s of chain.slots) if (s.slot <= slots.length) { s.on = true; s.mix = row.slots[s.slot - 1].mix; delete s.switched_off; }
  return { code: 200, j: { ok: true, ...chain, row: row.id, title: row.title, moment: row.moment, hands } };
}

/** POST /graph/chain {channel, order?, slot?, on?, mix?, remove?} or {channel, row}. `channel` is a strip or a slot name (which then says the slot);
 *  remove takes the graph out of the slot, its tail rings out. Loading one effect stays POST /graph with the slot name; `row` loads a whole chain. */
export async function chainSet(this: Oberflaeche, d: Record<string, unknown>, quelle: string): Promise<{ code: number; j: Record<string, unknown> }> {
  const nein = (fehler: string, text: string) => ({ code: 400, j: { fehler, text } });
  const ziel = typeof d.channel === 'string' ? chainSlotOf(d.channel) : null;
  if (!ziel) return nein('ausserhalb_bereich', `channel: one of ${CHAIN_STRIPS.join(', ')} (or a slot name such as ${slotName(CHAIN_STRIPS[0], 2)})`);
  const genannt = d.channel !== ziel.strip;
  if (d.slot !== undefined && (!CHAIN_NUMBERS.includes(d.slot as number) || (genannt && d.slot !== ziel.slot))) return nein('slot', `slot: ${CHAIN_NUMBERS.join(', ')}${genannt ? ` (channel ${String(d.channel)} already names slot ${ziel.slot})` : ''}`);
  const slot = (d.slot as number | undefined) ?? (genannt ? ziel.slot : null);
  if (d.row !== undefined) {
    const row = typeof d.row === 'string' ? chainRowById(d.row) : null;
    if (!row) return nein('row', `row: one of ${CHAIN_ROWS.map((r) => r.id).join(', ')}`);
    if (['slot', 'order', 'on', 'mix', 'remove'].some((k) => d[k] !== undefined)) return nein('row', 'row replaces the whole chain: give only channel and row');
    return loadRow(this, ziel.strip, row, quelle);
  }
  if (d.order === undefined && d.on === undefined && d.mix === undefined && d.remove !== true) return nein('nichts', 'give order, on, mix, remove or row');
  const code = d.order === undefined ? null : orderEncode(d.order);
  if (d.order !== undefined && code === null) return nein('order', `order: the ${CHAIN_NUMBERS.length} slot numbers in playing order, e.g. [2,1,3,4]`);
  if (d.on !== undefined && typeof d.on !== 'boolean') return nein('on', 'on: true or false');
  if (d.mix !== undefined && !(typeof d.mix === 'number' && d.mix >= 0 && d.mix <= 1)) return nein('mix', 'mix: a number 0..1 (dry/wet)');
  if (d.remove !== undefined && typeof d.remove !== 'boolean') return nein('remove', 'remove: true or false');
  if (slot === null && (d.on !== undefined || d.mix !== undefined || d.remove === true)) return nein('slot', `on, mix and remove need a slot: ${CHAIN_NUMBERS.join(', ')}`);
  if (quelle === 'cypher' && this.kiGestoppt) return { code: 409, j: { fehler: 'ki_gestoppt' } };

  const id = slot === null ? null : slotName(ziel.strip, slot);
  if (d.remove === true) {   // also while the graph is still loading: the core takes the load first, then this
    const r = await this.graphSetzen({ kanal: id, name: '' }, quelle);
    const q = r.j.quittung as { status: number; grund: string } | null | undefined;
    if (r.code !== 200) return r;
    if (q?.status === 6) return { code: 409, j: { fehler: q.grund || 'abgelehnt', text: String(r.j.text ?? '') } };
  }
  const writes: { pfad: string; nach: number }[] = [
    ...(code === null ? [] : [{ pfad: orderRow(ziel.strip), nach: code }]),
    ...(d.on === undefined ? [] : [{ pfad: onRow(id!), nach: d.on ? 1 : 0 }]),
    ...(d.mix === undefined ? [] : [{ pfad: mixRow(id!), nach: d.mix as number }]),
  ];
  const geschrieben: Record<string, number> = {};
  for (const w of writes) {
    const a = this.innenAntwort();
    await this.regler({ pfad: w.pfad, nach: w.nach, takte: 0, ab: 'jetzt' }, a as unknown as Parameters<Oberflaeche['regler']>[1]);
    const j = a.j(), q = j.quittung as { status: number; grund: string } | null | undefined;
    if (a.code !== 200) return { code: a.code, j };
    if (q && quittungAbgelehnt(q)) return { code: 409, j: { fehler: q.grund || 'abgelehnt', pfad: w.pfad } };
    geschrieben[w.pfad] = w.nach;
  }
  // the answer shows the values just written, also where the core's report of them is still on its way
  const chain = this.chainView(ziel.strip);
  if (code !== null) {
    chain.order = orderDecode(code);
    chain.slots.sort((a, b) => chain.order.indexOf(a.slot) - chain.order.indexOf(b.slot));
  }
  for (const s of chain.slots) {
    const on = geschrieben[onRow(s.id)], mix = geschrieben[mixRow(s.id)];
    if (on !== undefined) { s.on = on >= 0.5; if (s.on) delete s.switched_off; }
    if (mix !== undefined) s.mix = mix;
  }
  return { code: 200, j: { ok: true, ...chain } };
}
