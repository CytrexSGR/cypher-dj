// graphen {name} (wave 28 G2): does the graph play the notes it is given? A percussion graph often sounds ONE pitch whatever the pattern writes, until its
// key-follow knob is opened (percussion-conga, -tom, -rim, -metallic). Read from the graph file alone by evaluating the pitch inputs at two notes: the
// control blocks that carry a pitch (note.hz, regler, konst, mul, add, transponiere, glatt) are computed, a block that does not depend on note.hz stands
// in as a constant, a block that does and cannot be computed makes the answer null (no claim). The default knob positions are the graph's own.
import { GRAPH_NAME, graphenOrdner, reglerBereiche } from './graphs.ts';
import { anzeigeWert, type Parameter } from './devices_parameter.ts';
import { knopfRef, type KnopfRef } from './graphs_eingebaut.ts';
import fs from 'node:fs';
import path from 'node:path';

type Zeile = Record<string, unknown>;
const istZeile = (x: unknown): x is Zeile => x !== null && typeof x === 'object' && !Array.isArray(x);

export type TonhoeheAntwort = { folgt_noten: false; knopf?: Pick<KnopfRef, 'nr' | 'name' | 'vorgabe'> };

// the pitch input of a sound maker: what the note has to reach for the sound to follow it
const TON_EINGANG: Record<string, string> = { saege: 'hz', puls: 'hz', dreieck: 'hz', sinus: 'hz', wavetable: 'hz', fm: 'hz', resonator: 'hz', saite: 'hz', kamm: 'hz', sampler: 'hz', granular: 'hz' };
const FILTER_ARTEN = new Set(['ladder', 'svf', 'ms20', 'sem', 'diode']);   // a graph without a sound maker (noise) follows through its cutoff
const NOTEN_HZ = [220, 440];
const SCHLUESSEL = /key.?follow|follow|track|tast|keyboard/i;

export function tonhoeheVon(graph: unknown, stand: ReadonlyMap<number, number> = new Map()): TonhoeheAntwort | null {   // `stand`: the running knob positions (0..1) over the file's defaults
  try {
    if (!istZeile(graph) || !Array.isArray(graph.knoten)) return null;
    const knoten = graph.knoten.filter(istZeile).filter((k) => typeof k.id === 'string');
    if (knoten.some((k) => k.art === 'eingang')) return null;   // an effect graph has no notes
    const kanten = (Array.isArray(graph.kanten) ? graph.kanten : []).filter(istZeile).filter((k) => typeof k.von === 'string' && typeof k.nach === 'string') as { von: string; nach: string }[];
    const namen = istZeile(graph.regler_namen) ? graph.regler_namen : {};
    const id = new Map(knoten.map((k) => [k.id as string, k]));
    const rein = new Map<string, string>();   // `node.port` -> `node.port` of the source (the first edge wins, as in the engine's reading order)
    for (const e of kanten) if (!rein.has(e.nach)) rein.set(e.nach, e.von);
    const bereiche = reglerBereiche({ knoten });

    // does the node depend on note.hz (looking backwards through every input)?
    const abhaengig = new Map<string, boolean>();
    const haengtAn = (n: string, weg: Set<string>): boolean => {
      const da = abhaengig.get(n);
      if (da !== undefined) return da;
      if (weg.has(n)) return false;
      weg.add(n);
      let r = false;
      for (const e of kanten) {
        if (e.nach.split('.')[0] !== n) continue;
        if (e.von === 'note.hz' || (e.von.split('.')[0] !== n && haengtAn(e.von.split('.')[0] as string, weg))) { r = true; break; }
      }
      weg.delete(n);
      abhaengig.set(n, r);
      return r;
    };

    const gerechnet = (hz: number, lage: Map<number, number>) => {
      const cache = new Map<string, number | null>();
      const wertVon = (quelle: string, tiefe: number): number | null => {
        const [nid, tor] = quelle.split('.') as [string, string];
        const n = id.get(nid);
        if (!n || tiefe > 40) return null;
        if (n.art === 'note') return tor === 'hz' ? hz : 0.5;
        const sk = `${nid}.${tor}`;
        if (cache.has(sk)) return cache.get(sk) as number | null;
        cache.set(sk, null);   // a loop reads as unknown
        const r = rechne(n, tiefe);
        cache.set(sk, r);
        return r;
      };
      const eingang = (n: Zeile, tor: string, tiefe: number): number | null => {
        const q = rein.get(`${n.id}.${tor}`);
        if (q) return wertVon(q, tiefe + 1);
        return typeof n[tor] === 'number' ? (n[tor] as number) : 0;
      };
      const rechne = (n: Zeile, tiefe: number): number | null => {
        switch (n.art) {
          case 'konst': return typeof n.wert === 'number' ? n.wert : null;
          case 'regler': {
            const b = typeof n.nr === 'number' ? bereiche[String(n.nr)] : undefined;
            if (!b) return null;
            const p: Parameter = { name: 'k', label: 'k', min: n.min as number, max: n.max as number, log: n.log === 1 || n.log === true, vorgabe: b.vorgabe, ...(typeof n.mitte === 'number' ? { mitte: n.mitte } : {}) };
            return anzeigeWert(p, lage.get(n.nr as number) ?? b.vorgabe);
          }
          case 'mul': { const a = eingang(n, 'a', tiefe), b = eingang(n, 'b', tiefe); return a === null || b === null ? null : a * b; }
          case 'add': {
            let s = 0;
            for (const t of ['a', 'b', 'c', 'd']) { const v = eingang(n, t, tiefe); if (v === null) return null; s += v; }
            return s;
          }
          case 'transponiere': {
            const h = eingang(n, 'hz', tiefe), st = eingang(n, 'st', tiefe), c = eingang(n, 'cent', tiefe);
            return h === null || st === null || c === null ? null : h * 2 ** (st / 12 + c / 1200);
          }
          case 'glatt': return eingang(n, 'x', tiefe);   // the steady state of a glide is its input
          default: return haengtAn(n.id as string, new Set()) ? null : 0.5;   // not computable: constant when the note cannot reach it, unknown when it can
        }
      };
      return { wertVon, eingang };
    };

    // the pitch inputs that decide whether the sound follows: sound makers; without any, the cutoffs of the filters
    let verbraucher = knoten.filter((k) => typeof k.art === 'string' && TON_EINGANG[k.art]).map((k) => ({ k, tor: TON_EINGANG[k.art as string] as string }));
    if (verbraucher.length === 0) {
      // a sound maker outside the table (paula, phoenix, lfsr, drums, ...) that the note reaches carries the pitch through a port this reading does not know: no claim
      const LESBAR = new Set(['note', 'konst', 'regler', 'mul', 'add', 'transponiere', 'glatt', 'ausgang', ...FILTER_ARTEN]);
      const nimmtKlang = (n: string) => kanten.some((e) => e.nach.split('.')[0] === n && ['x', 'l', 'r'].includes(e.nach.split('.')[1] as string));   // an effect (hall, delay) has an audio input, a sound maker has none
      if (knoten.some((k) => typeof k.art === 'string' && !LESBAR.has(k.art) && !nimmtKlang(k.id as string) && haengtAn(k.id as string, new Set()))) return null;
      verbraucher = knoten.filter((k) => typeof k.art === 'string' && FILTER_ARTEN.has(k.art)).map((k) => ({ k, tor: 'cutoff' }));
    }
    if (verbraucher.length === 0) return null;
    // null = unknown; else whether the values at two notes differ
    const folgt = (lage: Map<number, number>): boolean | null => {
      let ja = false;
      const werte = NOTEN_HZ.map((hz) => { const g = gerechnet(hz, lage); return verbraucher.map(({ k, tor }) => g.eingang(k, tor, 0)); });
      for (let i = 0; i < verbraucher.length; i++) {
        const a = (werte[0] as (number | null)[])[i] as number | null, b = (werte[1] as (number | null)[])[i] as number | null;
        if (a === null || b === null) return null;
        if (Math.abs(a - b) > 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-12)) ja = true;
      }
      return ja;
    };
    if (folgt(new Map(stand)) !== false) return null;   // follows, or cannot be read

    // which knob opens it: a knob whose full or zero position makes the value depend on the note
    const offen: number[] = [];
    for (const nr of Object.keys(bereiche).map(Number)) {
      if ([1, 0].some((pos) => folgt(new Map([...stand, [nr, pos]])) === true)) offen.push(nr);
    }
    const ref = (nr: number): TonhoeheAntwort['knopf'] | undefined => {
      const k = knoten.find((x) => x.art === 'regler' && x.nr === nr);
      const r = k ? knopfRef(k, namen, false) : null;
      return r ? { nr: r.ref.nr, name: r.ref.name, vorgabe: r.ref.vorgabe } : undefined;
    };
    const refs = offen.map(ref).filter((x): x is NonNullable<TonhoeheAntwort['knopf']> => x !== undefined);
    const gewaehlt = refs.find((r) => SCHLUESSEL.test(r.name)) ?? (refs.length === 1 ? refs[0] : undefined);
    return { folgt_noten: false, ...(gewaehlt ? { knopf: gewaehlt } : {}) };
  } catch { return null; }
}

/** `tonhoeheVon` of the graph file `<name>.json` in the graph folder; null for a bad name or an unreadable file. */
export function tonhoeheVonDatei(name: string, ordner: string = graphenOrdner(), stand?: ReadonlyMap<number, number>): TonhoeheAntwort | null {
  if (!GRAPH_NAME.test(name)) return null;
  try { return tonhoeheVon(JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')), stand); } catch { return null; }
}

/** The key of the panel answer: `{tonhoehe}` or `{}` (only present when the graph plays one pitch). */
export function tonhoeheFeld(name: string, ordner?: string): { tonhoehe?: TonhoeheAntwort } {
  const t = tonhoeheVonDatei(name, ordner);
  return t ? { tonhoehe: t } : {};
}
