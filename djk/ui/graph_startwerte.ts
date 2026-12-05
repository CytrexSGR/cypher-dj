// Where a graph starts: ONE answer for every place that needs the start values of graph <name> (live push after a load, ride base of a take, a new insert stage).
// A device starts as its panel says. Per knob: the default of the panel control bound to it (public/panel.js `vorgaben`, the pure function the page uses
// after it loaded a graph), else the graph's own `vorgabe`, else 0.5. A graph without a panel, a panel that does not validate and an unknown graph never throw.
import fs from 'node:fs';
import path from 'node:path';
import { BK_REGLER_ZAHL } from './project/modular.ts';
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
