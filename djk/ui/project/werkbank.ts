// Loop workbench (stage 1): the module marker of a project and its limits. A module is an ordinary production project with the marker
// `werkbank: {schema: 1}`; the marker is never set together with `live`.
import type { Note, Projekt } from './model.ts';

// laenge_beats: the module length in whole beats, remembered by werkbank_bereich while a loop range is set; absent otherwise (never written when absent)
// jam_szenen: the saved scenes of the jam (at most MAX_JAM_SZENEN), absent when there is none (never written empty)
export type WerkbankMarke = { schema: 1; laenge_beats?: number; jam_szenen?: JamSzene[] };
// What one track plays in a scene: a pattern text, hand notes (without ids) with their loop in bars, or nothing
export type SzenenStand = { quelle: 'strudel'; code: string } | { quelle: 'hand'; noten: Omit<Note, 'id'>[]; loop_takte: number } | { quelle: 'stumm' };
export type JamSzene = { id: string; name: string; spuren: Record<string, SzenenStand> };
export const MAX_MODUL_BEATS = 100_000;   // the model's MAX_BEAT (not imported: model.ts imports this file)

// at most this many instrument tracks in a module
export const MAX_WERKBANK_SPUREN = 8;

// scenes of the jam: how many, how long a name, how long a pattern text (the model's MUSTER_CODE_MAX), how many tracks one scene names
export const MAX_JAM_SZENEN = 16;
export const JAM_SZENE_NAME_MAX = 32;
const SZENE_CODE_MAX = 8192, SZENE_SPUREN_MAX = 64, SZENE_NOTEN_MAX = 65536, MAX_LOOP_TAKTE = MAX_MODUL_BEATS / 4;
const NOTEN_FELDER = ['beat', 'laenge', 'ton', 'vel', 'chance', 'wdh', 'versatz', 'spalte', 'platz'];
const objekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const zahlIn = (x: unknown, min: number, max: number, ganz: boolean): boolean =>
  typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max && (!ganz || Number.isInteger(x));

// The check of one track state of a scene (null = fine): the fields of I-M, notes without ids, each note as the model takes it.
export function szenenStandFehler(x: unknown): string | null {
  if (!objekt(x)) return 'an object {quelle: strudel|hand|stumm, ...} expected';
  const nur = (...k: string[]): string | null => (Object.keys(x).every((n) => n === 'quelle' || k.includes(n)) ? null : 'unknown field');
  if (x.quelle === 'stumm') return nur();
  if (x.quelle === 'strudel') {
    const gut = typeof x.code === 'string' && x.code.trim() !== '' && x.code.length <= SZENE_CODE_MAX;
    return nur('code') ?? (gut ? null : `code: text of 1..${SZENE_CODE_MAX} characters expected`);
  }
  if (x.quelle !== 'hand') return 'quelle: strudel, hand or stumm expected';
  const f = nur('noten', 'loop_takte');
  if (f) return f;
  if (!(typeof x.loop_takte === 'number' && x.loop_takte > 0 && x.loop_takte <= MAX_LOOP_TAKTE)) {
    return `loop_takte: a number > 0 and <= ${MAX_LOOP_TAKTE} expected`;
  }
  if (!Array.isArray(x.noten) || x.noten.length < 1 || x.noten.length > SZENE_NOTEN_MAX) return `noten: a list of 1..${SZENE_NOTEN_MAX} notes expected`;
  for (const n of x.noten) {
    if (!objekt(n) || Object.keys(n).some((k) => !NOTEN_FELDER.includes(k))) return 'noten: notes without id expected';
    if (!(zahlIn(n.beat, 0, MAX_MODUL_BEATS, false) && zahlIn(n.laenge, 0, MAX_MODUL_BEATS, false) && (n.laenge as number) > 0
      && zahlIn(n.ton, 0, 127, true) && zahlIn(n.vel, 1, 127, true))) return 'noten: beat, laenge, ton (0..127) and vel (1..127) expected';
    for (const k of NOTEN_FELDER.slice(4)) if (k in n && !zahlIn(n[k], -MAX_MODUL_BEATS, MAX_MODUL_BEATS, true)) return `noten: ${k} is a whole number`;
  }
  return null;
}

// The check of the scene list (null = fine): ids j<n> without doubles, names 1..32 characters unique ignoring case, 1..16 scenes
function szenenListeFehler(x: unknown): string | null {
  if (!Array.isArray(x) || x.length < 1 || x.length > MAX_JAM_SZENEN) {
    return `werkbank.jam_szenen: a list of 1..${MAX_JAM_SZENEN} scenes expected (absent when there is none)`;
  }
  const ids = new Set<string>(), namen = new Set<string>();
  for (const [i, z] of x.entries()) {
    const wo = `werkbank.jam_szenen[${i}]`;
    if (!objekt(z) || Object.keys(z).some((k) => k !== 'id' && k !== 'name' && k !== 'spuren')) return `${wo}: {id, name, spuren} expected`;
    if (typeof z.id !== 'string' || !/^j[1-9][0-9]{0,8}$/.test(z.id) || ids.has(z.id)) return `${wo}.id: unique id j<n> expected`;
    if (typeof z.name !== 'string' || z.name.trim() === '' || z.name.length > JAM_SZENE_NAME_MAX || namen.has(z.name.toLowerCase())) {
      return `${wo}.name: unique text with 1..${JAM_SZENE_NAME_MAX} characters expected (ignoring case)`;
    }
    ids.add(z.id); namen.add(z.name.toLowerCase());
    const ks = objekt(z.spuren) ? Object.keys(z.spuren) : [];
    if (ks.length < 1 || ks.length > SZENE_SPUREN_MAX) return `${wo}.spuren: an object of 1..${SZENE_SPUREN_MAX} track states expected`;
    for (const k of ks) { const f = szenenStandFehler((z.spuren as Record<string, unknown>)[k]); if (f) return `${wo}.spuren.${k}: ${f}`; }
  }
  return null;
}

// The check of a marker (null = fine), as {grund, text}: grund names the field, text says what is expected.
export function werkbankPruefung(x: unknown): { grund: string; text: string } | null {
  const o = typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
  if (o === null) return { grund: 'werkbank', text: 'werkbank: an object {schema: 1} expected' };
  const extra = Object.keys(o).filter((k) => k !== 'schema' && k !== 'laenge_beats' && k !== 'jam_szenen');
  if (extra.length > 0) return { grund: 'werkbank', text: `werkbank: unknown field ${extra[0]}` };
  if (o.schema !== 1) return { grund: 'werkbank', text: 'werkbank.schema: 1 expected' };
  if ('laenge_beats' in o && !(Number.isInteger(o.laenge_beats) && (o.laenge_beats as number) >= 1 && (o.laenge_beats as number) <= MAX_MODUL_BEATS)) {
    return { grund: 'werkbank', text: `werkbank.laenge_beats: whole number of beats 1..${MAX_MODUL_BEATS} expected (absent when no range is set)` };
  }
  if ('jam_szenen' in o) { const f = szenenListeFehler(o.jam_szenen); if (f) return { grund: 'werkbank', text: f }; }
  return null;
}

// The module length in beats: the remembered one, else the end of the project loop (a module's loop starts at beat 0)
export const modulLaenge = (p: Projekt): number => p.werkbank?.laenge_beats ?? p.loop.bis_beat;

export const istWerkbank = (p: Projekt): boolean => p.werkbank !== undefined;

// ---- templates -------------------------------------------------------------------------------------------------------------------
export type VorlagenNote = Omit<Note, 'id'>;
export type WerkbankVorlage = {
  id: string; name: string; text: string; tempo_bpm: number; takte: number;
  spuren: { name: string; geraet: unknown; noten: VorlagenNote[] }[];
};

const bkGeraet = (graph: string) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const BEATS = 16;   // 4 bars; both patterns have loop_beats 16

function technoTrommeln(): VorlagenNote[] {
  const aus: VorlagenNote[] = [];
  for (let b = 0; b < BEATS; b++) {
    aus.push({ beat: b, laenge: 0.125, ton: 36, vel: 120 });                         // kick on every beat
    if (b % 2 === 1) aus.push({ beat: b, laenge: 0.125, ton: 39, vel: 105 });        // clap on beats 2 and 4 of every bar
    aus.push({ beat: b + 0.5, laenge: 0.125, ton: 42, vel: 90 });                    // closed hat on every off-beat eighth
  }
  return aus.sort((x, y) => x.beat - y.beat);
}

function technoBass(): VorlagenNote[] {
  const aus: VorlagenNote[] = [];
  const tonProTakt = [40, 40, 43, 38];                                               // E1, E1, G1, D1
  for (let b = 0; b < BEATS; b++) {
    const ton = tonProTakt[Math.floor(b / 4)];
    for (const [d, vel] of [[0.25, 96], [0.5, 112], [0.75, 96]] as const) aus.push({ beat: b + d, laenge: 0.25, ton, vel });
  }
  return aus;
}

export const WERKBANK_VORLAGEN: readonly WerkbankVorlage[] = [{
  id: 'techno-130-start', name: 'Techno 130 · Start', text: 'Drums 909 and Band Drive Bass, 4 bars, 130 BPM',
  tempo_bpm: 130, takte: 4,
  spuren: [
    { name: 'Drums', geraet: bkGeraet('drums-909'), noten: technoTrommeln() },
    { name: 'Bass', geraet: bkGeraet('bass-banddrive'), noten: technoBass() },
  ],
}];

export function vorlageVon(id: unknown): WerkbankVorlage | null {
  return typeof id === 'string' ? WERKBANK_VORLAGEN.find((v) => v.id === id) ?? null : null;
}

// The command list that turns an empty module into the template: tempo, loop over the module length, one werkbank_spur_neu per track
export function vorlageBefehle(v: WerkbankVorlage): unknown[] {
  return [
    { befehl: 'tempo_setzen', bpm: v.tempo_bpm },
    { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: v.takte * 4 },
    ...v.spuren.map((s) => ({ befehl: 'werkbank_spur_neu', name: s.name, geraet: s.geraet, loop_beats: BEATS, noten: s.noten })),
  ];
}

export const vorlagenListe = (): { id: string; name: string; text: string }[] => WERKBANK_VORLAGEN.map(({ id, name, text }) => ({ id, name, text }));
