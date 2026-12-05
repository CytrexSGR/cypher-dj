// graphen {name}: what a graph brings with it, read from the graph file alone. (1) Delays and reverbs built into the graph: a delay whose time
// is a fixed value or a knob (milliseconds) is not tied to the tempo and puts every note beside the beat; only `takt` > 0 (beats at the current
// tempo, the engine's `takt` of the delay block) ties it. (2) An amplitude envelope whose default attack makes short notes soft. Defaults are
// the engine's own (instruments/modular_dsp/src/uebersetzen/arten.rs, `frei`); keep them in step. Pure functions, nothing is guessed: a value
// that comes from a block other than a knob is named by that block's kind.
import fs from 'node:fs';
import path from 'node:path';
import { GRAPH_NAME, graphenOrdner, reglerBereiche } from './graphs.ts';
import { anzeigeWert, type Parameter } from './devices_parameter.ts';

type Zeile = Record<string, unknown>;
const istZeile = (x: unknown): x is Zeile => x !== null && typeof x === 'object' && !Array.isArray(x);
const r6 = (x: number): number => Number(x.toPrecision(6));
const r1 = (x: number): number => Math.round(x * 10) / 10;

export type KnopfRef = { nr: number; name: string; vorgabe: number; min?: number; max?: number; einheit?: string };
export type Eingebaut = { art: 'delay' | 'hall'; baustein: string; block: string; tempo_gebunden?: boolean; takt_schlaege?: number; zeit_s?: number; zeit_knopf?: KnopfRef;
  zeit_quelle?: string; mix_knopf?: KnopfRef; mix_fest?: number; mix_quelle?: string };
export type LeiseVorgabe = { was: 'attack'; attack_s: number; kurze_note_s: number; spitze_db: number; knopf?: KnopfRef; text: string };
export type EingebautAntwort = { eingebaut?: Eingebaut[]; leise_vorgaben?: LeiseVorgabe[] };

// block kind -> [art in the answer, name of the time input (ms) or null, engine default of that time, engine default of mix]
const BAUSTEINE: Record<string, { art: 'delay' | 'hall'; zeit: string | null; zeitVorgabe: number; mix: number }> = {
  delay: { art: 'delay', zeit: 'zeit', zeitVorgabe: 375, mix: 0.3 },
  multitap: { art: 'delay', zeit: 'laenge', zeitVorgabe: 1000, mix: 0.5 },
  rueckwaerts: { art: 'delay', zeit: 'zeit', zeitVorgabe: 500, mix: 0.5 },
  hall: { art: 'hall', zeit: null, zeitVorgabe: 0, mix: 0.3 },
  fdn: { art: 'hall', zeit: null, zeitVorgabe: 0, mix: 0.3 },
  feder: { art: 'hall', zeit: null, zeitVorgabe: 0, mix: 0.3 },
  faltung: { art: 'hall', zeit: null, zeitVorgabe: 0, mix: 1 },   // convolution reverb: the engine default mix is 1.0 (modmatrix.rs)
};
/** One note this short (a 16th at 120 BPM) is the test of an attack. */
const KURZE_NOTE_S = 0.125;
/** An attack that lets the short note reach at most a quarter of the level (-12 dB) is worth a word. */
const LEISE_AB_DB = -12;

const knopfNr = (n: Zeile): number | null => (n.art === 'regler' && typeof n.nr === 'number' ? n.nr : null);

function knopfRef(knoten: Zeile, namen: Zeile, mitBereich: boolean): { ref: KnopfRef; param: Parameter } | null {
  const nr = knopfNr(knoten);
  if (nr === null) return null;
  const b = reglerBereiche({ knoten: [knoten] })[String(nr)];
  if (!b) return null;
  const name = typeof namen[String(nr)] === 'string' && namen[String(nr)] ? (namen[String(nr)] as string) : `Knob ${nr}`;
  const param: Parameter = { name: `k${nr}`, label: name, min: b.min, max: b.max, log: b.log, vorgabe: b.vorgabe, ...(b.mitte !== undefined ? { mitte: b.mitte } : {}) };
  const ref: KnopfRef = { nr, name, vorgabe: r6(anzeigeWert(param, b.vorgabe)) };
  if (mitBereich) { ref.min = r6(Math.min(b.min, b.max)); ref.max = r6(Math.max(b.min, b.max)); }
  return { ref, param };
}

export function eingebautVon(graph: unknown): EingebautAntwort {
  const aus: EingebautAntwort = {};
  try {
    if (!istZeile(graph) || !Array.isArray(graph.knoten)) return aus;
    const knoten = graph.knoten.filter(istZeile).filter((k) => typeof k.id === 'string');
    const kanten = (Array.isArray(graph.kanten) ? graph.kanten : []).filter(istZeile).filter((k) => typeof k.von === 'string' && typeof k.nach === 'string') as { von: string; nach: string }[];
    const namen = istZeile(graph.regler_namen) ? graph.regler_namen : {};
    if (knoten.some((k) => k.art === 'eingang')) return aus;   // an effect graph: the effect is its point, nothing is built in
    const id = new Map(knoten.map((k) => [k.id as string, k]));
    const quelle = (ziel: string, tor: string): Zeile | undefined => {
      const e = kanten.find((k) => k.nach === `${ziel}.${tor}`);
      return e ? id.get(e.von.split('.')[0] as string) : undefined;
    };
    const eingebaut: Eingebaut[] = [];
    for (const k of knoten) {
      const def = typeof k.art === 'string' ? BAUSTEINE[k.art] : undefined;
      if (!def) continue;
      const wert = (n: string, vorgabe: number): number => (typeof k[n] === 'number' ? (k[n] as number) : vorgabe);
      const e: Eingebaut = { art: def.art, baustein: k.art as string, block: k.id as string };
      const mq = quelle(k.id as string, 'mix');
      const mk = mq ? knopfRef(mq, namen, false) : null;
      if (mk) {
        e.mix_knopf = mk.ref;
        const lo = Math.min(mk.param.min, mk.param.max);
        if (lo > 0) e.mix_knopf.min = r6(lo);   // the knob cannot reach 0: setting it to 0 gives this value
      } else if (mq) e.mix_quelle = String(mq.art);
      else {
        e.mix_fest = r6(wert('mix', def.mix));
        if (e.mix_fest <= 0) continue;   // dry only: nothing is added
      }
      if (def.art === 'delay') {
        const takt = k.art === 'delay' ? wert('takt', 0) : 0;
        e.tempo_gebunden = takt > 0;
        if (takt > 0) e.takt_schlaege = r6(takt);   // beats at the current tempo; a time edge or value is ignored by the engine then
        else {
          const zq = quelle(k.id as string, def.zeit as string);
          const zk = zq ? knopfRef(zq, namen, false) : null;
          if (zk) { e.zeit_knopf = { ...zk.ref, einheit: 'ms' }; e.zeit_s = Number((zk.ref.vorgabe / 1000).toFixed(4)); }
          else if (zq) e.zeit_quelle = String(zq.art);
          else e.zeit_s = r6(wert(def.zeit as string, def.zeitVorgabe) / 1000);
        }
      }
      // keep the answer's key order: art, baustein, block, tempo, time, mix
      const geordnet: Eingebaut = { art: e.art, baustein: e.baustein, block: e.block };
      for (const f of ['tempo_gebunden', 'takt_schlaege', 'zeit_s', 'zeit_knopf', 'zeit_quelle', 'mix_knopf', 'mix_fest', 'mix_quelle'] as const) if (e[f] !== undefined) (geordnet as Zeile)[f] = e[f];
      eingebaut.push(geordnet);
    }
    if (eingebaut.length) aus.eingebaut = eingebaut;
    const leise = leiseAttacks(knoten, kanten, id, namen);
    if (leise.length) aus.leise_vorgaben = leise;
  } catch { /* an unreadable graph says nothing */ }
  return aus;
}

// ports that carry audio on the way to the output: a path that enters any other port (cutoff, hz, fm, antrieb, ...) is a modulation path
const AUDIO_TOR = new Set(['x', 'l', 'r', 'a', 'b', 'c', 'd']);

/** The adsr blocks that scale the sound itself: a path from the envelope to an `ausgang` that only passes audio ports (mul/add inputs, x, l, r). */
function huellenDerLautstaerke(knoten: Zeile[], kanten: { von: string; nach: string }[], id: Map<string, Zeile>): Zeile[] {
  const erreicht = (start: string): boolean => {
    const gesehen = new Set<string>(), stapel = [start];
    while (stapel.length) {
      const n = stapel.pop() as string;
      if (gesehen.has(n)) continue;
      gesehen.add(n);
      for (const e of kanten) {
        if (e.von.split('.')[0] !== n) continue;
        const [ziel, tor] = e.nach.split('.') as [string, string];
        const z = id.get(ziel);
        if (!z) continue;
        if (z.art === 'ausgang') return true;
        if (AUDIO_TOR.has(tor)) stapel.push(ziel);
      }
    }
    return false;
  };
  return knoten.filter((k) => k.art === 'adsr' && erreicht(k.id as string));
}

function leiseAttacks(knoten: Zeile[], kanten: { von: string; nach: string }[], id: Map<string, Zeile>, namen: Zeile): LeiseVorgabe[] {
  const aus: LeiseVorgabe[] = [];
  for (const h of huellenDerLautstaerke(knoten, kanten, id)) {
    const q = kanten.find((k) => k.nach === `${h.id}.a`);
    const qk = q ? id.get(q.von.split('.')[0] as string) : undefined;
    let a: number, knopf: KnopfRef | undefined;
    if (q) {
      const k = qk ? knopfRef(qk, namen, true) : null;
      if (!k) continue;   // driven by something else: no default to read
      a = anzeigeWert(k.param, k.param.vorgabe); knopf = { ...k.ref, einheit: 's' };
    } else if (typeof h.a === 'number') a = h.a;
    else continue;
    const spitze = Math.min(1, KURZE_NOTE_S / Math.max(a, 0.0005));   // the attack is linear (adsr.rs): a note of T seconds reaches T / a
    const db = r1(20 * Math.log10(spitze));
    if (db > LEISE_AB_DB) continue;
    const text = `The amplitude attack takes ${r6(a)} s at the default${knopf ? ` (knob ${knopf.nr} ${knopf.name}, ${knopf.min} to ${knopf.max} s)` : ''}: a note of ${KURZE_NOTE_S} s reaches only ${r1(spitze * 100) / 100} of the level (${db} dB) so it comes out soft and may read as a click. `
      + (knopf ? `For short notes set the knob lower (regler <channel>/bk/${knopf.nr} 0.05); at 0 the attack is ${knopf.min} s.` : 'For short notes use longer notes or another graph.');
    aus.push({ was: 'attack', attack_s: r6(a), kurze_note_s: KURZE_NOTE_S, spitze_db: db, ...(knopf ? { knopf } : {}), text });
  }
  return aus;
}

/** `eingebautVon` of the graph file `<name>.json` in the graph folder; {} for a bad name or an unreadable file. */
export function eingebautVonDatei(name: string, ordner: string = graphenOrdner()): EingebautAntwort {
  if (!GRAPH_NAME.test(name)) return {};
  try { return eingebautVon(JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8'))); } catch { return {}; }
}
