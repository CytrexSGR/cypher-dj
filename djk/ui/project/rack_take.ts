// Rack take (drum rack play-in, plan 2026-12-16 W3-D): the pad hits of one stream as a step grid per pad, and that grid as ONE marked block at the end of the
// stream's pattern text. Pure: no clock, no I/O; the live side (areas/live/rack_recording.ts) collects the hits and writes the text.
//
// The block (the rest of the text is never changed; only the lines between the two markers belong to the rack. The code in front is not parsed either, it
// is only scanned for its end, with strings and comments told apart, to see whether it ends in `;`):
//
//     <the user's own code, byte for byte>
//     // rack-take begin grid=4 bars=1 meter=4 (generated: the rack rewrites this block)
//     .stack(
//       s("bd ~ ~ ~ bd ~ ~ ~").velocity("0.79 ~ ~ ~ 0.5 ~ ~ ~").slow(2), // note 36
//       s("hh:1 ~ ...").velocity("...").slow(2) // note 42
//     )
//     // rack-take end
//
// With code in front the block is a `.stack(...)` chained onto it; with an empty text (or comments only) it is a plain `stack(...)`. A chained `stack` needs
// the user's expression to be open at its end, so code ending in `;` is refused (`strichpunkt`). The generator evaluates ONE expression, so the plan's
// `$take:` label cannot be used; the markers are comments and cost nothing.
//
// Grid. `grid` = steps per beat, `bars` bars of `meter` beats; the pattern cycle is one bar, so a take of B bars is `.slow(B)` over B*meter*grid steps.
// A velocity is the whole number 1..127 in the grid and `v / 127` with two decimals in the text (`kanon` makes the grid hold what the text says, so a block
// reads back exactly as it was written).
import { einspielTake, rasterId, type EinspielEinstellung, type EinspielZelle, type RohEreignis } from './einspiel.ts';

export type EinspielArt = 'odub' | 'repl';
export const EINSPIEL_ARTEN: readonly EinspielArt[] = ['odub', 'repl'];

export type TakeGrund = 'block_veraendert' | 'strichpunkt' | 'raster_zu_fein' | 'raster_unbekannt';
export class TakeFehler extends Error {
  readonly grund: TakeGrund;
  constructor(grund: TakeGrund, text: string) { super(text); this.name = 'TakeFehler'; this.grund = grund; }
}

/** One pad row: the MIDI note, the word the pattern plays it with (`bd` or `hh:1`) and the velocity per step (0 = rest, else 1..127). */
export interface TakeReihe { ton: number; name: string; vel: number[] }
export interface TakeGitter { teilung: number; takte: number; proTakt: number; reihen: TakeReihe[] }
/** A hit on the grid: `durchlauf` = the pass it belongs to (counted from the anchor; a hit rounded to the next pass start belongs to that pass). */
export interface Treffer { schritt: number; durchlauf: number; ton: number; vel: number; name: string; i: number }   // i: the index of the raw hit it came from

export const TEILUNG_MAX = 24;                 // steps per beat the grid may take (lcm of the 1/16 and the 1/8 triplet grids is 12, with 1/32 it is 24)
export const TAKTE_WAHL: readonly number[] = [1, 2, 4];
export const TAKE_BEGIN = '// rack-take begin';
export const TAKE_END = '// rack-take end';

/** The raster chips of the rack play-in bar and the steps per beat each one puts on the grid. */
export const RACK_RASTER: Readonly<Record<string, number>> = { '1/4': 1, '1/8': 2, '1/8T': 3, '1/16': 4, '1/16T': 6, '1/32': 8 };

export function rasterTeilung(raster: unknown): number {
  const id = rasterId(raster);
  const t = id === null ? undefined : RACK_RASTER[id];
  if (t === undefined) throw new TakeFehler('raster_unbekannt', `raster ${String(raster)}: one of ${Object.keys(RACK_RASTER).join(', ')} expected`);
  return t;
}

const ggt = (a: number, b: number): number => (b === 0 ? a : ggt(b, a % b));
const kgv = (a: number, b: number): number => (a / ggt(a, b)) * b;

export const schritteJe = (g: Pick<TakeGitter, 'teilung' | 'takte' | 'proTakt'>): number => g.takte * g.proTakt * g.teilung;

/** The velocity as the text says it, and back; `kanon` = what the grid holds after one trip through the text. */
const kodeVel = (v: number): string => String(Math.round(Math.min(127, Math.max(1, v)) / 127 * 100) / 100);
const dekodeVel = (s: string): number => Math.min(127, Math.max(1, Math.round(Number(s) * 127)));
const kanon = (v: number): number => dekodeVel(kodeVel(v));

const norm = (g: TakeGitter): TakeGitter => ({ ...g, reihen: g.reihen.filter((r) => r.vel.some((v) => v > 0)).sort((a, b) => a.ton - b.ton) });
const kopie = (g: TakeGitter): TakeGitter => ({ ...g, reihen: g.reihen.map((r) => ({ ...r, vel: [...r.vel] })) });

export function leeresGitter(o: { teilung: number; takte: number; proTakt: number }): TakeGitter {
  if (!Number.isInteger(o.teilung) || o.teilung < 1 || o.teilung > TEILUNG_MAX) {
    throw new TakeFehler('raster_zu_fein', `grid: 1..${TEILUNG_MAX} steps per beat expected`);
  }
  return { teilung: o.teilung, takte: o.takte, proTakt: o.proTakt, reihen: [] };
}

/** The same grid on `teilung` steps per beat (a multiple of the old one): every step moves to its place, the rest are rests. */
export function bringeAufTeilung(g: TakeGitter, teilung: number): TakeGitter {
  if (!Number.isInteger(teilung) || teilung < 1 || teilung > TEILUNG_MAX) {
    throw new TakeFehler('raster_zu_fein', `at most ${TEILUNG_MAX} steps per beat; that raster does not fit the grid of this take`);
  }
  if (teilung % g.teilung !== 0) throw new TakeFehler('raster_zu_fein', `${teilung} steps per beat is no multiple of ${g.teilung}`);
  const f = teilung / g.teilung;
  if (f === 1) return kopie(g);
  const n = schritteJe({ ...g, teilung });
  return {
    ...g, teilung,
    reihen: g.reihen.map((r) => { const vel = new Array<number>(n).fill(0); r.vel.forEach((v, i) => { vel[i * f] = v; }); return { ...r, vel }; }),
  };
}

/** The same grid over `takte` bars: longer repeats what was there (the loop keeps sounding the same), shorter cuts. */
export function bringeAufTakte(g: TakeGitter, takte: number): TakeGitter {
  if (takte === g.takte) return kopie(g);
  const n = schritteJe({ ...g, takte });
  return { ...g, takte, reihen: g.reihen.map((r) => ({ ...r, vel: Array.from({ length: n }, (_, i) => r.vel[i % r.vel.length] ?? 0) })) };
}

/**
 * One pass into the grid. ODUB: the hits are added, on the same pad and step the later one wins. REPL: first the range from the first to the last played
 * step is cleared on every pad, then the hits go in; a pass without hits changes nothing.
 */
export function mischePass(g: TakeGitter, treffer: readonly Treffer[], art: EinspielArt): TakeGitter {
  const neu = kopie(g);
  if (treffer.length === 0) return norm(neu);
  const n = schritteJe(neu);
  if (art === 'repl') {
    const von = Math.min(...treffer.map((t) => t.schritt)), bis = Math.max(...treffer.map((t) => t.schritt));
    for (const r of neu.reihen) for (let i = von; i <= bis && i < n; i++) r.vel[i] = 0;
  }
  for (const t of treffer) {
    if (t.schritt < 0 || t.schritt >= n) continue;
    let r = neu.reihen.find((x) => x.ton === t.ton);
    if (!r) { r = { ton: t.ton, name: t.name, vel: new Array<number>(n).fill(0) }; neu.reihen.push(r); }
    r.name = t.name;
    r.vel[t.schritt] = kanon(t.vel);
  }
  return norm(neu);
}

export interface PassOpt {
  anker: number;                                         // core beat where pass 0 starts (a bar line: the pattern cycles count from beat 0)
  name: (ton: number) => string | null;                  // the word the pattern plays a pad with; null = unknown pad, the hit is dropped
  latenz?: { rate: number; bpm: number; vorhalt_samples: number };
}

/** The raw hits as grid hits: latency corrected and quantised by the play-in engine on a cell whose step is one grid step. The grid may get finer for it. */
export function rohZuTreffern(roh: readonly RohEreignis[], g: TakeGitter, einst: EinspielEinstellung, o: PassOpt): { gitter: TakeGitter; treffer: Treffer[] } {
  const teilung = kgv(g.teilung, rasterTeilung(einst.raster));
  const gitter = bringeAufTeilung(g, teilung);
  // a cell of one grid step; schritt is typed for the machine steps, the engine takes any positive number (the cast is the whole trick)
  const zelle = { laenge_beats: gitter.takte * gitter.proTakt, tempo_faktor: 1, schritt: 1 / teilung, richtung: 'fwd' } as unknown as EinspielZelle;
  const idx = roh.flatMap((r, i) => { const w = o.name(r.ton); return w !== null && /^[\w:.-]+$/.test(w) ? [i] : []; });
  const noten = einspielTake(idx.map((i) => roh[i]), { ...einst, swing: 50 }, { anker: o.anker, zelle, ...(o.latenz ? { latenz: o.latenz } : {}) });
  return {
    gitter,
    treffer: noten.map((nt, k) => ({ schritt: nt.schritt, durchlauf: nt.durchlauf, ton: nt.ton, vel: nt.vel, name: o.name(roh[idx[k]].ton)!, i: idx[k] })),
  };
}

/** Grid hits into the grid, pass by pass (oldest first); each pass follows the rule of `art`. */
export function mischeTreffer(g: TakeGitter, treffer: readonly Treffer[], art: EinspielArt): TakeGitter {
  let neu = norm(g);
  for (const p of [...new Set(treffer.map((t) => t.durchlauf))].sort((a, b) => a - b)) neu = mischePass(neu, treffer.filter((t) => t.durchlauf === p), art);
  return neu;
}

/** Raw hits into the grid: quantised, then merged pass by pass. */
export function spielePass(g: TakeGitter, roh: readonly RohEreignis[], einst: EinspielEinstellung, o: PassOpt, art: EinspielArt): TakeGitter {
  const { gitter, treffer } = rohZuTreffern(roh, g, einst, o);
  return mischeTreffer(gitter, treffer, art);
}

// ---------- the text ----------

const zeile = (r: TakeReihe, takte: number, komma: boolean): string => {
  const s = r.vel.map((v) => (v > 0 ? r.name : '~')).join(' '), v = r.vel.map((x) => (x > 0 ? kodeVel(x) : '~')).join(' ');
  return `  s("${s}").velocity("${v}")${takte > 1 ? `.slow(${takte})` : ''}${komma ? ',' : ''} // note ${r.ton}`;
};

/** The block with its markers and a closing newline. `kette`: chained onto code in front (`.stack(`), else a plain `stack(`.
 *  A grid without a played pad gives ''. */
export function renderBlock(g: TakeGitter, kette: boolean): string {
  const n = norm(g);
  if (n.reihen.length === 0) return '';
  const kopf = `${TAKE_BEGIN} grid=${n.teilung} bars=${n.takte} meter=${n.proTakt} (generated: the rack rewrites this block)`;
  return [kopf, kette ? '.stack(' : 'stack(', ...n.reihen.map((r, i) => zeile(r, n.takte, i < n.reihen.length - 1)), ')', TAKE_END].join('\n') + '\n';
}

const KOPF_RE = /^\/\/ rack-take begin grid=(\d+) bars=(\d+) meter=(\d+)(?: \(.*\))?$/;
const REIHE_RE = /^ {2}s\("([^"]*)"\)\.velocity\("([^"]*)"\)(?:\.slow\((\d+)\))?,? \/\/ note (\d+)$/;
const kaputt = (text: string): TakeFehler => new TakeFehler('block_veraendert',
  `the rack-take block was edited by hand (${text}); delete the block (the lines from "${TAKE_BEGIN}" to "${TAKE_END}") or restore it`);

/** The block's text apart from the rest, without parsing the block: `vor` and `nach` are returned untouched. */
export function teileText(text: string): { vor: string; block: string | null; nach: string } {
  const anfaenge = [...text.matchAll(/^\/\/ rack-take begin.*$/gm)];
  const enden = [...text.matchAll(/^\/\/ rack-take end[ \t]*$/gm)];
  if (anfaenge.length === 0) return { vor: text, block: null, nach: '' };
  if (anfaenge.length > 1 || enden.length !== 1 || enden[0].index! < anfaenge[0].index!) throw kaputt('markers missing or twice');
  const von = anfaenge[0].index!;
  let bis = enden[0].index! + enden[0][0].length;
  if (text[bis] === '\n') bis++;
  return { vor: text.slice(0, von), block: text.slice(von, bis), nach: text.slice(bis) };
}

function liesBlock(block: string): { gitter: TakeGitter; kette: boolean } {
  const zeilen = block.replace(/\n$/, '').split('\n');
  const kopf = KOPF_RE.exec(zeilen[0] ?? '');
  if (!kopf) throw kaputt('header');
  const g: TakeGitter = { teilung: Number(kopf[1]), takte: Number(kopf[2]), proTakt: Number(kopf[3]), reihen: [] };
  if (g.teilung < 1 || g.teilung > TEILUNG_MAX || g.takte < 1 || g.proTakt < 1) throw kaputt('header');
  const kette = zeilen[1] === '.stack(';
  if (!kette && zeilen[1] !== 'stack(') throw kaputt('stack');
  if (zeilen.at(-1) !== TAKE_END || zeilen.at(-2) !== ')') throw kaputt('end');
  const n = schritteJe(g);
  for (const z of zeilen.slice(2, -2)) {
    const m = REIHE_RE.exec(z);
    if (!m) throw kaputt('row');
    const s = m[1].split(' '), v = m[2].split(' ');
    const slow = m[3] === undefined ? 1 : Number(m[3]);
    if (s.length !== n || v.length !== n || slow !== g.takte) throw kaputt('row length');
    const namen = [...new Set(s.filter((x) => x !== '~'))];
    if (namen.length !== 1 || !/^[\w:.-]+$/.test(namen[0])) throw kaputt('row name');
    const vel = s.map((x, i) => {
      if ((x === '~') !== (v[i] === '~') || (x !== '~' && !(Number(v[i]) > 0 && Number(v[i]) <= 1))) throw kaputt('velocity');
      return x === '~' ? 0 : dekodeVel(v[i]);
    });
    g.reihen.push({ ton: Number(m[4]), name: namen[0], vel });
  }
  if (new Set(g.reihen.map((r) => r.ton)).size !== g.reihen.length) throw kaputt('pad twice');
  return { gitter: g, kette };
}

/** The text split into the code before the block, the block, the rest after it, and the grid the block holds (null without a block).
 *  A block that no longer reads is refused. */
export function leseText(text: string): { vor: string; block: string | null; nach: string; gitter: TakeGitter | null } {
  const t = teileText(text);
  return { ...t, gitter: t.block === null ? null : liesBlock(t.block).gitter };
}

// the code in front without comments (a scan that knows strings: "//" inside "..." , '...' or `...` is no comment): is there any, and does it end in `;`
function ohneKommentare(code: string): string {
  let aus = '', i = 0;
  while (i < code.length) {
    const c = code[i], d = code[i + 1];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < code.length && code[j] !== c) j += code[j] === '\\' ? 2 : 1;
      aus += code.slice(i, j + 1); i = j + 1;
    } else if (c === '/' && d === '/') { const j = code.indexOf('\n', i); i = j < 0 ? code.length : j; }
    else if (c === '/' && d === '*') { const j = code.indexOf('*/', i + 2); i = j < 0 ? code.length : j + 2; aus += ' '; }
    else { aus += c; i++; }
  }
  return aus;
}
function codeDavor(vor: string): { hat: boolean; strichpunkt: boolean } {
  const rein = ohneKommentare(vor).trim();
  return { hat: rein !== '', strichpunkt: rein.endsWith(';') };
}
const mitZeilenende = (vor: string): string => (vor === '' || vor.endsWith('\n') ? vor : `${vor}\n`);

/** The text with the block of `g` in place of the old one (or at the end when there was none); nothing but the block changes.
 *  A grid without a played pad takes the block away. */
export function schreibeBlock(text: string, g: TakeGitter | null): string {
  const t = teileText(text);
  if (t.block !== null) liesBlock(t.block);   // a block that was edited by hand is never overwritten
  const vor = t.block === null && g === null ? t.vor : mitZeilenende(t.vor);
  const block = g === null ? '' : renderBlock(g, codeDavor(vor).hat);
  if (block !== '') {
    const c = codeDavor(vor);
    if (c.hat && c.strichpunkt) {
      throw new TakeFehler('strichpunkt', 'the code before the take ends in ";": the rack-take block is chained onto it, so remove the ";"');
    }
  }
  return block === '' && t.block === null ? text : vor + block + t.nach;
}

/**
 * UNDO PASS: the block text of before (from `teileText`) back in place; null removes the block. Byte for byte when the form still fits the code in front
 * (a chain after code, a plain stack without); else the same grid is written in the form that fits.
 */
export function ersetzeBlockText(text: string, block: string | null): string {
  const t = teileText(text);
  if (t.block !== null) liesBlock(t.block);   // a block that was edited by hand is never replaced
  if (block === null) return t.block === null ? text : t.vor + t.nach;
  const vor = mitZeilenende(t.vor), c = codeDavor(vor);
  const alt = liesBlock(block);
  if (alt.kette === c.hat) return vor + block + t.nach;
  return vor + renderBlock(alt.gitter, c.hat) + t.nach;
}
