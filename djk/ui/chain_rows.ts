// Ready effect rows on the server side: the data of public/live_dock/chain_rows.js turned into the control rows of the slots. A row names its knobs
// by their names and in their own units; here they become knob positions 0..1 with the ranges of the graph file and the options of its panel.
import type { Row } from './areas/desk/ledger.ts';
import { slotName } from './chain.ts';
import { findeGraph, graphenOrdner, ladePanel, reglerVonGraph } from './graphs.ts';
import { startwerteVon } from './graph_startwerte.ts';
import { CHAIN_ROWS } from './public/live_dock/chain_rows.js';
import { diskretWert, entskaliere } from './public/panel_skala.js';

export type ChainRow = (typeof CHAIN_ROWS)[number];
export type KnobValue = number | string | boolean;

interface Control { type?: string; options?: unknown[]; scale?: { labels?: unknown[] }; bind?: { param?: string } }

function controls(graph: string, folder: string): Map<string, Control> {
  const out = new Map<string, Control>();
  const panel = ladePanel(graph, folder)?.panel as { sections?: { controls?: Control[] }[] } | undefined;
  for (const s of panel?.sections ?? []) for (const c of s.controls ?? []) if (c.bind?.param) out.set(c.bind.param, c);
  return out;
}

/** The knob positions 0..1 of one graph, by knob number. Throws with the knob and value that do not fit the graph in this folder. */
export function knobPositions(graph: string, knobs: Readonly<Record<string, KnobValue>>, folder: string = graphenOrdner()): Record<string, number> {
  const entry = findeGraph(graph, folder), ranges = reglerVonGraph(graph, folder);
  if (!entry || !ranges) throw new Error(`no effect graph ${graph}`);
  const numberOf = new Map(Object.entries(entry.regler_namen).map(([nr, name]) => [name, nr]));
  const byParam = controls(graph, folder), out: Record<string, number> = {};
  for (const [name, value] of Object.entries(knobs)) {
    const nr = numberOf.get(name);
    if (nr === undefined) throw new Error(`${graph} has no knob ${name}`);
    const c = byParam.get(`k${nr}`), steps = c?.type === 'selector' ? c.options : c?.scale?.labels;
    if (typeof value === 'string') {
      const i = (steps ?? []).map(String).indexOf(value);
      if (i < 0) throw new Error(`${graph} ${name}: no option ${value}`);
      out[nr] = diskretWert(i, steps!.length);
    } else if (typeof value === 'boolean') out[nr] = value ? 1 : 0;
    else out[nr] = ranges[nr] ? entskaliere(value, ranges[nr]) : value;
  }
  return out;
}

export interface RowSlot { id: string; graph: string; rows: Row[] }

/** The slots of `row` on `strip` with every control row they start with: the graph's knobs, on and mix. */
export function rowSlots(row: ChainRow, strip: string, folder: string = graphenOrdner()): RowSlot[] {
  return row.slots.map((s, i) => {
    const id = slotName(strip, i + 1), positions = knobPositions(s.graph, s.knobs, folder), start = startwerteVon(s.graph, folder);
    const rows: Row[] = Object.keys(reglerVonGraph(s.graph, folder) ?? {}).map((nr) => ({ pfad: `${id}/bk/${nr}`, wert: positions[nr] ?? start?.[Number(nr) - 1] ?? 0.5 }));
    return { id, graph: s.graph, rows: [...rows, { pfad: `${id}/on`, wert: 1 }, { pfad: `${id}/mix`, wert: s.mix }] };
  });
}

/** The two played controls of a row on `strip`: where they are written (regler), their position now and what they do. */
export function rowHands(row: ChainRow, strip: string, folder: string = graphenOrdner()): { path: string; knob: string; position: number; does: string }[] {
  return row.hands.map(([slot, knob, does]) => {
    const s = row.slots[Number(slot) - 1], knobs = s.knobs as Record<string, KnobValue>;
    const [nr, position] = Object.entries(knobPositions(s.graph, { [knob]: knobs[String(knob)] }, folder))[0];
    return { path: `${slotName(strip, Number(slot))}/bk/${nr}`, knob: String(knob), position: Math.round(position * 1000) / 1000, does: String(does) };
  });
}
