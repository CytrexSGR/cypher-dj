// Where a graph starts: ONE answer for every place that needs the start values of graph <name> (live push after a load, ride base of a take, a new insert stage).
// A device starts as its panel says. Per knob: the default of the panel control bound to it (public/panel.js `vorgaben`, the pure function the page uses
// after it loaded a graph), else the graph's own `vorgabe`, else 0.5. A graph without a panel, a panel that does not validate and an unknown graph never throw.
import fs from 'node:fs';
import path from 'node:path';
import { BK_REGLER_ZAHL } from './project/modular.ts';
import { stromVonKanal } from '../contract/streams.ts';
import { GRAPH_NAME, graphenOrdner, ladePanel, reglerVonGraph } from './graphs.ts';
import { vorgaben as panelVorgaben } from './public/panel.js';

interface Eintrag { stempel: string; werte: number[] | null }
const zwischen = new Map<string, Eintrag>();

const stempelVon = (datei: string): string => {
  try { const s = fs.statSync(datei); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; }
};

/** The start values of graph `name`, index 0 = knob 1, BK_REGLER_ZAHL entries; null when the graph is unknown. The panel is read once and kept until a file changes. */
export function startwerteVon(name: string, ordner: string = graphenOrdner()): number[] | null {
  if (!GRAPH_NAME.test(name)) return null;
  const graphDatei = path.join(ordner, `${name}.json`), panelDatei = path.join(ordner, 'panels', `${name}.json`);
  const stempel = `${stempelVon(graphDatei)}|${stempelVon(panelDatei)}`;
  const schluessel = `${ordner}\0${name}`;
  const da = zwischen.get(schluessel);
  if (da && da.stempel === stempel) return da.werte === null ? null : [...da.werte];
  const werte = rechne(name, ordner);
  zwischen.set(schluessel, { stempel, werte });
  return werte === null ? null : [...werte];
}

/**
 * The `anfang` map of a graph file (knob name -> knob position 0..1), by knob number: what the graph takes when a person or the agent puts it FRESH on a
 * channel, a SEQ, a machine or a project track. Loading anything stored (scene, box, setup, project, preset, restart) never reads it: there a knob
 * without a stored value stays at its start value. {} for a graph without the map and for an unknown graph.
 */
export function anfangVon(name: string, ordner: string = graphenOrdner()): Record<number, number> {
  const aus: Record<number, number> = {};
  if (!GRAPH_NAME.test(name)) return aus;
  let g: { anfang?: Record<string, unknown>; regler_namen?: Record<string, unknown> } | null = null;
  try { g = JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')); } catch { return aus; }
  for (const [nr, knopf] of Object.entries(g?.regler_namen ?? {})) {
    const w = typeof knopf === 'string' && g?.anfang && Object.hasOwn(g.anfang, knopf) ? g.anfang[knopf] : undefined;
    if (typeof w === 'number' && w >= 0 && w <= 1 && Number(nr) >= 1 && Number(nr) <= BK_REGLER_ZAHL) aus[Number(nr)] = w;
  }
  return aus;
}

/** `anfangVon` as the parameters of a track device ({k<n>: value}), for the commands of a placing gesture. */
export const anfangParameter = (name: string): Record<string, number> =>
  Object.fromEntries(Object.entries(anfangVon(name)).map(([nr, w]) => [`k${nr}`, w]));

/** Where a graph that is put fresh on a channel starts: the start values with the graph's `anfang` map over them; null when the graph is unknown. */
export function frischwerteVon(name: string, ordner: string = graphenOrdner()): number[] | null {
  const werte = startwerteVon(name, ordner);
  if (werte) for (const [nr, w] of Object.entries(anfangVon(name, ordner))) werte[Number(nr) - 1] = w;
  return werte;
}

// ---- stored states and the knobs of `anfang` ---------------------------------------------------------------------------------------------------------------
// A knob that came to a graph later (Velocity) has a row on the channel that was there before: it holds the kern's default 0.5, or what an earlier graph left
// at that number. A state saved then must not turn the knob on: whoever writes stored rows back takes these knobs only from a value saved as theirs.

/** The `anfang` knobs of graph `name` as [knob number, the value of a stored state that does not know the knob (the graph's start value)]. */
export function anfangKnoepfe(name: string, ordner: string = graphenOrdner()): [number, number][] {
  const nummern = Object.keys(anfangVon(name, ordner)).map(Number);
  if (nummern.length === 0) return [];
  const regler = reglerVonGraph(name, ordner);
  return nummern.map((nr) => [nr, regler?.[String(nr)]?.vorgabe ?? 0.5]);
}

/** The core rows of the `anfang` knobs of the graphs on `graphen` (channel -> graph name): the row, its page alias (streams only) and the start value. */
export function anfangZeilen(graphen: Readonly<Record<string, string>>): { pfad: string; alias: string | null; vorgabe: number }[] {
  return Object.entries(graphen).flatMap(([kanal, name]) => {
    const strom = stromVonKanal(kanal);
    return anfangKnoepfe(name).map(([nr, vorgabe]) => ({
      pfad: `${strom !== null ? `strom/${strom}` : kanal}/bk/${nr}`, alias: strom !== null ? `${kanal}/bk/${nr}` : null, vorgabe }));
  });
}

function rechne(name: string, ordner: string): number[] | null {
  const regler = reglerVonGraph(name, ordner);
  if (!regler) return null;
  const aus = Array.from({ length: BK_REGLER_ZAHL }, (_, i) => regler[String(i + 1)]?.vorgabe ?? 0.5);
  let panel: unknown = null;
  try { panel = ladePanel(name, ordner)?.panel ?? null; } catch { /* a panel that cannot be read: the graph's own values */ }
  if (!panel) return aus;
  let p: Record<string, number> = {};
  try { p = panelVorgaben(panel); } catch { /* same */ }
  for (const [param, wert] of Object.entries(p)) {
    const m = /^k(\d+)$/.exec(param);
    if (!m || !(m[1] in regler) || typeof wert !== 'number' || !Number.isFinite(wert)) continue;   // not a knob the graph defines
    if (Math.abs(aus[Number(m[1]) - 1] - wert) > 1e-6) aus[Number(m[1]) - 1] = wert;   // a panel that only rounds the graph's value keeps the graph's exact one
  }
  return aus;
}
