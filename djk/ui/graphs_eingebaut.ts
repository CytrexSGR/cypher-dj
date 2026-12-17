// graphen {name}: what a graph brings with it, read from the graph file alone. (1) Delays and reverbs built into the graph: a delay whose time
// is a fixed value or a knob (milliseconds) is not tied to the tempo and puts every note beside the beat; only `takt` > 0 (beats at the current
// tempo, the engine's `takt` of the delay block) ties it. (2) An amplitude envelope whose default attack makes short notes soft. (3) Wave 28 G1:
// modulators (lfo, sample and hold, chaos, an oscillator used as a modulator) whose rate is a fixed value or a knob in Hz: they pulse at their own
// speed whatever the tempo is; with `takt` > 0 they count beats and are listed as tempo bound. Defaults are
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
export type Eingebaut = { art: 'delay' | 'hall' | 'lfo' | 'sh' | 'chaos'; baustein: string; block: string; tempo_gebunden?: boolean; takt_schlaege?: number; zeit_s?: number; zeit_knopf?: KnopfRef;
  zeit_quelle?: string; mix_knopf?: KnopfRef; mix_fest?: number; mix_quelle?: string;
  form?: string; rate_hz?: number; rate_knopf?: KnopfRef; ziel?: 'pegel' | 'filter' | 'tonhoehe'; tiefe?: number; tiefe_knopf?: KnopfRef; tiefe_einheit?: 'semitones' };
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

export function knopfRef(knoten: Zeile, namen: Zeile, mitBereich: boolean): { ref: KnopfRef; param: Parameter } | null {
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
    eingebaut.push(...freieModulation(knoten, kanten, id, namen));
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

// ---- Wave 28 G1: modulation that is not tied to the tempo -------------------------------------------------------------------------------------------------
const LFO_FORMEN = ['sine', 'triangle', 'saw', 'square', 'random', 'fall', 'fall3', 'mix3', 'rise3', 'noise', 'duck', 'duck_soft', 'chop4', 'chop4_fall',
  'curve'];
const FILTER_ARTEN = new Set(['ladder', 'svf', 'ms20', 'sem', 'diode', 'formant']);
const FILTER_TOR = new Set(['cutoff', 'reso', 'form', 'antrieb', 'bass', 'vokal', 'versatz', 'q']);
const OSZ_ARTEN = new Set(['saege', 'puls', 'dreieck', 'sinus']);
const TONHOEHE_TOR: Record<string, Set<string>> = { tonhoehe: new Set(['st', 'cent']), wavetable: new Set(['hz', 'pm']),
  fm: new Set(['hz']), resonator: new Set(['hz']), saite: new Set(['hz']), saege: new Set(['hz', 'fm']), puls: new Set(['hz']), dreieck: new Set(['hz']), sinus: new Set(['hz', 'fm']) };
const REGEL_ARTEN = new Set(['glatt', 'saett', 'leitung']);   // pass a control signal on
// `transponiere` scales a frequency by semitones: a modulator on its `st` or `cent` is a modulation in semitones of whatever the output feeds (a cutoff as often as a pitch)
/** A pitch modulation smaller than this many semitones (5 cent) is not counted as audible. */
const HOERBAR_ST = 0.05;
const FREI_ZIELE = ['pegel', 'filter', 'tonhoehe'] as const;

// control blocks: they never carry the sound themselves (a multiplier or adder is sound only when a sound source feeds it)
const STEUER_ARTEN = new Set(['note', 'konst', 'regler', 'lfo', 'sh', 'chaos', 'adsr', 'glatt', 'saett', 'leitung', 'transponiere', 'tonhoehe', 'mul', 'add']);
/** An oscillator slower than this (Hz) that the note does not drive is a modulator, not sound. */
const MOD_GRENZE_HZ = 30;

/**
 * The nodes that carry the sound: reached from a sound source and reaching an `ausgang` through audio ports. A `mul` or `add` that only combines control signals
 * (the depth multiplier of a tremolo, a sum of modulators) is not sound, even when it feeds an audio port of the amplifier.
 */
function klangKnoten(knoten: Zeile[], kanten: { von: string; nach: string }[], id: Map<string, Zeile>, namen: Zeile): Set<string> {
  // what the note pitch reaches (forward from note.hz)
  const ausNote = new Set<string>();
  const f0 = kanten.filter((e) => e.von.endsWith('.hz') && id.get(e.von.split('.')[0] as string)?.art === 'note').map((e) => e.nach.split('.')[0] as string);
  for (const n of f0) if (!ausNote.has(n)) { ausNote.add(n); f0.push(...kanten.filter((e) => e.von.split('.')[0] === n).map((e) => e.nach.split('.')[0] as string)); }
  const quellen: string[] = [];
  for (const k of knoten) {
    const art = k.art;
    if (typeof art !== 'string' || STEUER_ARTEN.has(art)) continue;
    if (OSZ_ARTEN.has(art) && !ausNote.has(k.id as string)) {
      const q = rateVon(k, 'hz', 0, kanten, id, namen);
      if (q && ('takt' in q || q.rate_hz < MOD_GRENZE_HZ)) continue;   // a slow free-running oscillator is a modulator
    }
    quellen.push(k.id as string);
  }
  const vor = new Set<string>(quellen);
  for (const n of vor) for (const e of kanten) if (e.von.split('.')[0] === n) vor.add(e.nach.split('.')[0] as string);
  const klang = new Set<string>(knoten.filter((k) => k.art === 'ausgang').map((k) => k.id as string)), stapel = [...klang];
  while (stapel.length) {
    const n = stapel.pop() as string;
    for (const e of kanten) {
      const [ziel, tor] = e.nach.split('.') as [string, string];
      const von = e.von.split('.')[0] as string;
      if (ziel === n && AUDIO_TOR.has(tor) && vor.has(von) && !klang.has(von)) { klang.add(von); stapel.push(von); }
    }
  }
  return klang;
}

type Tiefe = { tiefe: number; knopf?: KnopfRef; st?: boolean };
type Quelle = { rate_hz: number; rate_knopf?: KnopfRef } | { takt: number } | null;

/** The rate of a modulator block: `takt` > 0 = beats; else a fixed value or a knob read in Hz (`port` is the input that carries it); null = not a plain rate. */
function rateVon(k: Zeile, port: string, vorgabeHz: number, kanten: { von: string; nach: string }[], id: Map<string, Zeile>, namen: Zeile): Quelle {
  const takt = typeof k.takt === 'number' ? k.takt : 0;
  if (takt > 0 && (k.art === 'lfo' || k.art === 'sh')) return { takt };
  const e = kanten.find((x) => x.nach === `${k.id}.${port}`);
  if (!e) {
    const hz = typeof k[port] === 'number' ? (k[port] as number) : vorgabeHz;
    return hz > 0 ? { rate_hz: r6(hz) } : null;
  }
  const q = id.get(e.von.split('.')[0] as string);
  if (!q) return null;
  if (q.art === 'konst' && typeof q.wert === 'number') return q.wert > 0 ? { rate_hz: r6(q.wert) } : null;
  const kn = knopfRef(q, namen, false);
  if (!kn) return null;
  const hz = anzeigeWert(kn.param, kn.param.vorgabe);
  return hz > 0 ? { rate_hz: r6(hz), rate_knopf: { ...kn.ref, einheit: 'Hz' } } : null;
}

/** Follow the output of a modulator to what it moves: the targets with the depth (the product of the factors on the way, at the knob defaults). */
function wohinModuliert(start: string, kanten: { von: string; nach: string }[], id: Map<string, Zeile>, klang: Set<string>, namen: Zeile): Map<string, Tiefe> {
  const ziele = new Map<string, Tiefe>();
  const merke = (z: string, tiefe: number, knopf: KnopfRef | undefined, st: boolean): void => {
    const da = ziele.get(z);
    if (!da || Math.abs(tiefe) > Math.abs(da.tiefe)) ziele.set(z, { tiefe, ...(knopf ? { knopf } : {}), ...(st ? { st } : {}) });
  };
  const gesehen = new Set<string>();
  const gehe = (von: string, tiefe: number, knopf: KnopfRef | undefined, st: boolean, schritte: number): void => {
    if (schritte > 12) return;
    for (const e of kanten) {
      if (e.von.split('.')[0] !== von) continue;
      const [nid, tor] = e.nach.split('.') as [string, string];
      const n = id.get(nid);
      if (!n || typeof n.art !== 'string') continue;
      if (FILTER_ARTEN.has(n.art) && FILTER_TOR.has(tor)) { merke('filter', tiefe, knopf, st); continue; }
      if (TONHOEHE_TOR[n.art]?.has(tor)) { merke('tonhoehe', tiefe, knopf, st); continue; }
      const schluessel = `${nid}.${tor}<${von}`;
      if (n.art === 'mul' && (tor === 'a' || tor === 'b')) {
        if (klang.has(nid)) { merke('pegel', tiefe, knopf, st); continue; }
        // a control multiplier: the other input is a fixed value or a knob; anything else is left at 1 (unknown, not guessed)
        const andere = tor === 'a' ? 'b' : 'a';
        const ke = kanten.find((x) => x.nach === `${nid}.${andere}`);
        let faktor = 1, kn = knopf;
        if (!ke) faktor = typeof n[andere] === 'number' ? (n[andere] as number) : 0;
        else {
          const q = id.get(ke.von.split('.')[0] as string);
          const kk = q ? knopfRef(q, namen, false) : null;
          if (kk) { faktor = anzeigeWert(kk.param, kk.param.vorgabe); kn = kn ?? kk.ref; } else if (q?.art === 'konst' && typeof q.wert === 'number') faktor = q.wert;
        }
        if (faktor === 0) continue;
        if (gesehen.has(schluessel)) continue;
        gesehen.add(schluessel);
        gehe(nid, tiefe * Math.abs(faktor), kn, st, schritte + 1);
        continue;
      }
      if ((n.art === 'add' && !klang.has(nid)) || REGEL_ARTEN.has(n.art) || (n.art === 'transponiere' && (tor === 'st' || tor === 'cent' || tor === 'hz'))) {
        if (gesehen.has(schluessel)) continue;
        gesehen.add(schluessel);
        const semi = n.art === 'transponiere' && tor !== 'hz';
        gehe(nid, tor === 'cent' ? tiefe / 100 : tiefe, knopf, st || semi, schritte + 1);
      }
    }
  };
  gehe(start, 1, undefined, false, 0);
  return ziele;
}

/** LFOs, sample and hold, chaos blocks and oscillators used as modulators of the graph, one row per target they move (see the head of this file). */
function freieModulation(knoten: Zeile[], kanten: { von: string; nach: string }[], id: Map<string, Zeile>, namen: Zeile): Eingebaut[] {
  const aus: Eingebaut[] = [];
  const klang = klangKnoten(knoten, kanten, id, namen);
  for (const k of knoten) {
    const art = k.art as string;
    const modulator = art === 'lfo' || art === 'sh' || art === 'chaos' || OSZ_ARTEN.has(art);
    if (!modulator) continue;
    if (OSZ_ARTEN.has(art) && (klang.has(k.id as string) || kanten.some((e) => e.nach === `${k.id}.sync` || e.nach === `${k.id}.hart`))) continue;   // carries the sound
    if (art === 'sh' && kanten.some((e) => e.nach === `${k.id}.trig`)) continue;   // clocked by an edge of another block
    if (art === 'lfo' && kanten.some((e) => e.nach === `${k.id}.takt`)) continue;   // a wired takt may run in beats: not claimed as free running
    let q: Quelle;
    if (art === 'lfo') q = rateVon(k, 'rate', 0, kanten, id, namen);
    else if (art === 'sh') q = rateVon(k, 'rate', 8, kanten, id, namen);
    else if (art === 'chaos') q = rateVon(k, 'rate', 1, kanten, id, namen);
    else q = rateVon(k, 'hz', 0, kanten, id, namen);
    if (!q) continue;
    const ziele = wohinModuliert(k.id as string, kanten, id, klang, namen);
    for (const z of FREI_ZIELE) {
      const t = ziele.get(z);
      if (!t || !(t.tiefe > 1e-9) || (z === 'tonhoehe' && t.st && t.tiefe < HOERBAR_ST)) continue;   // a vibrato under 5 cent is not heard
      const e: Eingebaut = { art: art === 'sh' || art === 'chaos' ? art : 'lfo', baustein: art, block: k.id as string };
      // a wired form input changes the shape at run time: no single name then
      if (art === 'lfo' && !kanten.some((x) => x.nach === `${k.id}.form`)) {
        e.form = LFO_FORMEN[Math.min(LFO_FORMEN.length - 1, Math.max(0, Math.round(typeof k.form === 'number' ? k.form : 0)))];
      }
      if ('takt' in q) { e.tempo_gebunden = true; e.takt_schlaege = r6(q.takt); }
      else {
        e.tempo_gebunden = false; e.rate_hz = q.rate_hz;
        if (q.rate_knopf) e.rate_knopf = q.rate_knopf;
      }
      e.ziel = z; e.tiefe = r6(t.tiefe);
      if (t.knopf) e.tiefe_knopf = t.knopf;
      if (t.st) e.tiefe_einheit = 'semitones';   // the peak swing at the target is this many semitones (it went through a transpose block)
      aus.push(e);
    }
  }
  return aus;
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
