// What the XY pad can move: the two beat FX units and the effects in the chains of the DJ channels. Each target offers parameters (the choice of X and
// Y, with a good pair to start with), reads them as positions 0..1 and writes them the way the page's own controls do (/k/fx, /k/teil). No HTTP here.
import fs from 'node:fs';
import path from 'node:path';
import { chainSlotOf, orderDecode, orderRow, slotName } from '../../chain.ts';
import { geraetePanel } from '../../devices_parameter.ts';
import { CONTAINER } from '../../public/kanaele.js';
import { graphTitel, graphenOrdner, panelOrdner, reglerVonGraph } from '../../graphs.ts';
import { shortTitle } from '../../public/device_names.js';
import { fxBeatsFuer } from '../../project/taktart_live.ts';
import { FX_ARTEN, beatText } from '../../public/beat_fx_model.js';
import type { PadTarget } from './engine.ts';

export type Quelle = 'andreas' | 'cypher';
/** One thing a pad axis can move. `steps`: the names of its positions (the pad snaps to them). */
export interface PadParam { key: string; label: string; steps?: string[] }
/** A target the pad offers, with the pair of axes it starts with. `short` stands on its chip. */
export interface TargetInfo { id: string; short: string; label: string; params: PadParam[]; x: string; y: string }

/** What the targets need from the page server. */
export interface PadZugang {
  fx(einheit: 1 | 2): Record<string, unknown> | null;
  fxSchreiben(einheit: 1 | 2, felder: Record<string, unknown>, quelle: Quelle): void;
  graphen(): Record<string, string>;
  regler(pfad: string): number | undefined;
  reglerSchreiben(pfad: string, nach: number, quelle: Quelle): void;
  proTakt(): number;
  bpm(): number;
  /** The knobs of an effect graph and where they start; default: its panel and graph files. */
  graphKnoepfe?(graph: string): { params: PadParam[]; vorgaben: Record<string, number> };
}

/** The channels with an effect chain: every place strip, the loop player and the master; `chip` is the short name on the pad's chips. */
export const CHANNELS: readonly { kanal: string; buchstabe: string; chip: string }[] = [
  ...CONTAINER.map((c) => ({ kanal: c.pfad, buchstabe: c.id, chip: c.id })), { kanal: 'master', buchstabe: 'MASTER', chip: 'M' },
];

const FX_VORGABE = { art: 1, beats: 1, wet: 0.5, param1: 0.5, param2: 0.5, param3: 0.5, an: false };   // the page's and the server's start stand
const ECHO_ARTEN = [1, 7, 12];           // their repeats go on by feedback
const SWEEP_ARTEN = [2, 3, 4];           // the BEAT length is the period of their sweep
const nahe = (liste: readonly number[], v: number) => liste.reduce((best, x, i) => (Math.abs(x - v) < Math.abs(liste[best]! - v) ? i : best), 0);
const stufe = (p: number, n: number) => Math.round(Math.min(1, Math.max(0, p)) * (n - 1));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

const fxStand = (z: PadZugang, e: 1 | 2) => {
  const f = z.fx(e) ?? {};
  const zahl = (k: keyof typeof FX_VORGABE) => (typeof f[k] === 'number' && Number(f.art) >= 1 ? Number(f[k]) : Number(FX_VORGABE[k]));
  return { art: zahl('art'), beats: zahl('beats'), wet: zahl('wet'), param1: zahl('param1'), param2: zahl('param2'), param3: zahl('param3'), an: f.an === 1 || f.an === true };
};

export function fxInfo(z: PadZugang, e: 1 | 2): TargetInfo {
  const art = fxStand(z, e).art, a = FX_ARTEN.find((x: { art: number }) => x.art === art) ?? FX_ARTEN[0]!;
  const laenge = ECHO_ARTEN.includes(art) || art === 6 ? 'TIME' : SWEEP_ARTEN.includes(art) ? 'SWEEP' : 'LENGTH';
  const params: PadParam[] = [{ key: 'beats', label: laenge, steps: fxBeatsFuer(z.proTakt()).map((b) => `${beatText(b)} beat${b > 1 ? 's' : ''}`) }];
  if (a.param1 !== '-') params.push({ key: 'param1', label: a.param1 });
  params.push({ key: 'wet', label: 'WET' });
  return { id: `fx${e}`, short: `FX${e}`, label: `FX${e} ${a.name}`, params, x: 'beats', y: a.param1 !== '-' ? 'param1' : 'wet' };
}

export function fxTarget(z: PadZugang, e: 1 | 2, quelle: Quelle): PadTarget {
  const laengen = () => fxBeatsFuer(z.proTakt());
  return {
    id: `fx${e}`,
    read: (k) => { const s = fxStand(z, e); return k === 'beats' ? nahe(laengen(), s.beats) / (laengen().length - 1) : (s as unknown as Record<string, number>)[k]!; },
    power: () => fxStand(z, e).an,
    write(values, on) {
      const s = fxStand(z, e), felder: Record<string, unknown> = { ...s, ...values, an: (on ?? s.an) ? 1 : 0 };
      if (values.beats !== undefined) felder.beats = laengen()[stufe(values.beats, laengen().length)];
      for (const k of ['wet', 'param1', 'param2', 'param3']) felder[k] = round3(Number(felder[k]));
      z.fxSchreiben(e, felder, quelle);
    },
    // a dry unit would leave the pad without a sound: WET comes up for the gesture, unless the pad moves it itself
    extra: (x, y): Record<string, number> => (x !== 'wet' && y !== 'wet' && fxStand(z, e).wet < 0.25 ? { wet: 0.5 } : {}),
    settles: (k, v) => (k === 'beats' ? stufe(v, laengen().length) / (laengen().length - 1) : round3(v)),
    // no upper limit: a new BEAT length empties the line in the core, so it goes back only when nothing is left to hear
    tailMs(values) {
      const s = fxStand(z, e), schlag = 60000 / (z.bpm() > 0 ? z.bpm() : 120);
      const laenge = values.beats === undefined ? s.beats : laengen()[stufe(values.beats, laengen().length)]!;
      let beats = 0.5;
      if (ECHO_ARTEN.includes(s.art)) {
        const fb = (s.art === 12 ? 0.95 : 0.9) * (values.param1 ?? s.param1);
        beats = laenge * (fb > 0.01 ? Math.ceil(Math.log(0.001) / Math.log(fb)) + 1 : 2);   // repeats until -60 dB
      } else if (s.art === 6) beats = 1.5 * laenge;
      else if (s.art === 5) beats = laenge;
      return beats * schlag + 200;
    },
  };
}

type Knoepfe = { params: PadParam[]; vorgaben: Record<string, number> };
const knopfMemo = new Map<string, { stand: string; knoepfe: Knoepfe }>();
const dateiStand = (datei: string): string => { try { const s = fs.statSync(datei); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; } };

/** The knobs of a graph as its panel shows them (selectors with their option names), and the positions the graph starts at. A moving pad asks many
 *  times a second for every chain effect, so they are kept until the graph or its panel file changes. */
export function graphKnoepfeAusDateien(graph: string): Knoepfe {
  const ordner = graphenOrdner(), datei = path.join(ordner, `${graph}.json`);
  const stand = `${dateiStand(datei)}|${dateiStand(path.join(panelOrdner(ordner), `${graph}.json`))}`, da = knopfMemo.get(datei);
  if (da?.stand === stand) return da.knoepfe;
  const knoepfe = leseKnoepfe(graph);
  knopfMemo.set(datei, { stand, knoepfe });
  return knoepfe;
}

function leseKnoepfe(graph: string): Knoepfe {
  const bereiche = reglerVonGraph(graph) ?? {};
  const vorgaben: Record<string, number> = {};
  for (const [nr, r] of Object.entries(bereiche)) vorgaben[`k${nr}`] = r.vorgabe;
  const params: PadParam[] = [], gesehen = new Set<string>();
  const nimm = (bind: unknown, label: string, steps?: unknown) => {
    const key = (bind as { param?: unknown } | null)?.param;
    if (typeof key !== 'string' || !/^k\d+$/.test(key) || gesehen.has(key)) return;
    gesehen.add(key);
    params.push({ key, label, ...(Array.isArray(steps) && steps.length > 1 ? { steps: steps.map(String) } : {}) });
  };
  const sections = (geraetePanel({ art: 'bk', graph }).panel as { sections?: { controls?: Record<string, unknown>[] }[] } | null)?.sections ?? [];
  for (const c of sections.flatMap((s) => s.controls ?? [])) {
    const label = String(c.label ?? c.id ?? '');
    const bind = c.bind as Record<string, unknown> | undefined;
    if (bind && 'x' in bind) { const [a, b] = label.split('/'); nimm(bind.x, (a ?? label).trim()); nimm(bind.y, (b ?? label).trim()); }
    else if (bind) nimm(bind, label, c.options);
  }
  return { params, vorgaben };
}

const knoepfe = (z: PadZugang, graph: string) => (z.graphKnoepfe ?? graphKnoepfeAusDateien)(graph);
const erster = (params: PadParam[], muster: RegExp[], ohne = '') => {
  for (const m of muster) { const p = params.find((q) => q.key !== ohne && m.test(q.label)); if (p) return p.key; }
  return params.find((q) => q.key !== ohne)?.key ?? '';
};

/** The slot names of a chain that hold a graph, in playing order. */
const slotsBelegt = (z: PadZugang, strip: string) => orderDecode(z.regler(orderRow(strip)) ?? 0).map((n) => ({ n, id: slotName(strip, n) }));

/** The effect in a chain slot (a strip name is its first slot) as a pad target; null when it holds none or it has no knobs. */
export function channelInfo(z: PadZugang, kanal: string): TargetInfo | null {
  const slot = chainSlotOf(kanal), zug = CHANNELS.find((x) => x.kanal === slot?.strip), graph = z.graphen()[kanal];
  if (!slot || !zug || !graph) return null;
  const { params } = knoepfe(z, graph);
  if (!params.length) return null;
  const x = erster(params, [/cut|freq/i, /time|zeit/i, /delay|rate/i]);
  const y = erster(params, [/^res|resonance|feedback|^q$/i], x) || x;
  // several effects on a channel are told apart by their place in the chain, numbered like the chips of its card
  const kette = slotsBelegt(z, slot.strip), nr = kette.filter((k) => z.graphen()[k.id]).length > 1 ? String(kette.findIndex((k) => k.id === kanal) + 1) : '';
  const short = `${zug.chip}${nr}`;
  return { id: kanal, short, label: `${nr ? short : zug.buchstabe} ${shortTitle(graphTitel(graph))}`, params, x, y };
}

/** Every effect the pad can play now: channel by channel, in the order the chain plays. */
export function chainInfos(z: PadZugang): TargetInfo[] {
  return CHANNELS.flatMap((c) => slotsBelegt(z, c.kanal).map((k) => channelInfo(z, k.id)).filter((i): i is TargetInfo => i !== null));
}

export function channelTarget(z: PadZugang, kanal: string, quelle: Quelle): PadTarget {
  const graph = z.graphen()[kanal] ?? '', { vorgaben } = knoepfe(z, graph);
  const pfad = (k: string) => `${kanal}/bk/${k.slice(1)}`;
  return {
    id: kanal,
    read: (k) => z.regler(pfad(k)) ?? vorgaben[k] ?? 0.5,
    power: () => null,
    write(values) { for (const [k, v] of Object.entries(values)) z.reglerSchreiben(pfad(k), round3(v), quelle); },
    settles: (_k, v) => round3(v),
    tailMs: () => 0,
    alive: () => z.graphen()[kanal] === graph,   // another graph on the channel: its knobs are not ours to put back
  };
}
