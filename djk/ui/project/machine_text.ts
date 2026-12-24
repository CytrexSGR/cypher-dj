// Groove machines S7 (spec 2026-12-03-groove-machines-design section 5, plan 2026-12-03-maschine-s2s3-kern-server task S7): the text of a machine pattern.
// It extends the SEQ notation of seq_text.ts (note names, grids, lengths, `werte` lanes, `;` comments) with the tokens of machine cells. One pattern is the
// row `muster <r>` across the tracks of the machine; one `spur` block is the cell of one track in that row:
//   muster 3  2bar                                  ; pattern slot 3; the length is the default for the tracks without their own
//   spur 1  1bar  speed 1/2  kit cutoff .4 resonanz .2   ; track 1 (rb338: 1..2, takt16: 1..16); own length, tempo_faktor, kit
//     (regler: RB names or k1..k64, 0..1)
//   spur 1  shuffle 66                              ; the cell's own swing, whole percent 51..80 (absent: the machine swing)
//   schritt 1/8                                     ; step rate of the cell: 1/8 1/16 1/32 1/16t (1/16 = absent, never written); a line of the spur block
//   richtung pp2                                    ; play direction of the cell: fwd bwd rnd pp pp2 (fwd = absent, never written); a line of the spur block
//   noten bass  1/16  c1! ~ . c1^ d#1 . . c2        ; pitched lane: ! accent (vel 127), ^ slide into the next note, ~ tie, a+b chord
//                                                    ; L2 L3 L4 L8 L16 after the marks: loop roll of the note (c1!L4)
//   noten kick 36  1/16  x...x...x.o.x...           ; trigger lane of pitch 36: x 100, X 127, o 60
//   werte vel|len  1/16  ...                        ; velocity 1..127 / length in cells per cell (as SEQ; `werte vel@bass` names the lane)
//   werte k7  1/16  .2 . . .5                       ; lock lane (takt16, bass): the absolute knob position 0..1 from that cell on
//   werte acc|slide|penv|penvd|mod|tune  1/16  1 . 3 ; step lanes of the bass voice (k25..k30), in the unit of the knob (BASS_BAHNEN); a value needs a note
//   chance bass  1/16  50 . . 25 ...                ; 1..99 per cell
//   bed bass  1/16  1:2 . !fill . 3/8 ...           ; pre !pre nei !nei 1st !1st lst !lst fill !fill a:b !a:b n/8 (n = 1..7)
//   retrig bass  1/16  r9 . . r12v-32 ...           ; r<rate 0..16>[v<vfad -64..64>]
//   euklid c2 3 8  r1 1  tro 2  op xor              ; row euclid of the pitch: p1 p2 [r1 n] [r2 n] [tro n] [op or|xor|and|sub]
// A cell of the grid is one token (pitched, `werte`, chance, bed, retrig) or one character (trigger lane); `|` between cells is ignored; `.` is empty.
// A `spur` block replaces the cell of that track in that slot as a whole (name and colour of an existing cell stay); tracks that are not named stay.
// Machine rules the notation follows (spec 3.5, plan S3): on the RB-338 `^` is an overlap into the next note of ANOTHER pitch (the voice glides; the unroller
// ends the note with art 2 at that start), a tie `~` is ONE longer note (never two overlapping notes of one pitch); on a takt16 a new trig cuts the old note,
// so `^` is refused there. A slide note is held until the next note starts (it wraps over the pass seam into the first note). Lock lanes hold absolute knob
// positions 0..1 (a `sprung` point per written cell; cell 0 always carries a point, a lane that starts later takes the value of its last point there).
// A bass track (spec 3.5) has no step fields: accent, slide, pitch envelope, mod step and fine tune are the six lanes k25..k30, and the reader puts a
// `sprung` point on EVERY note start in each of them (the neutral value where the text says nothing), so no step inherits a value of the one before.
// Three jobs: `leseMaschinenText` (pure parse), `maschinenTextBefehle` (the command list that makes the project say what the text says: one
// `maschine_zelle_setzen` per named track, all or nothing) and `schreibeMusterText` (a row as text). Cell numbers in messages count from 0, lines from 1.
// The writer says what it cannot express (notes with wdh or versatz, off-grid notes, envelopes other than lock lanes) in `;` comment lines.
import { artenVon, graphenVon, artVonTyp, hatKnoepfe, haeltUeberlappung, SPUR_ART_WORT, type SpurArt } from './machine_kind.ts';
import { laneWert } from './lane.ts';
import { BASS_BAHNEN, BASS_PROFILE, bassProfilOderLowline, type BassProfil } from './machine_bass_punkte.ts';
import { ab } from './commands_helpers.ts';
import { laengeTextTakt, bandVon, type Urteil, type Befehl } from './seq_text.ts';
import { BED_FORMEN, EUKLID_OPS, MASCHINEN_ZELLEN, MZ_TEMPO_FAKTOREN, RB_PARAMETER, type Gruppe, type Maschine, type MaschinenTyp, type MaschinenZelle,
  type Note, type Projekt, type Spur } from './model.ts';
import { BED_BRUCH, RICHTUNGEN, SCHLEIFE_WERTE, type Richtung } from './model_types.ts';
import { SCHRITT_WERTE, SCHRITT_VORGABE, MZ_PASS_BEATS_MAX, passBeatsZelle } from './machine_direction.ts';
// @ts-ignore plain JS module of the piano roll
import { tonName } from '../public/production/pianoroll.js';

export type { Urteil, Befehl };
export interface TextSpur { nr: number; zelle: Omit<MaschinenZelle, 'id' | 'name' | 'farbe'>; zeile: number }
export interface TextMuster { nr: number; spuren: TextSpur[]; zeile: number }

const EPS = 1e-9;
const GITTER: Record<string, number> = { '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/16t': 1 / 6 };
const BAND_VEL: Record<string, number> = { o: 60, x: 100, X: 127 };
const VEL_VORGABE = 100, AKZENT = 127;
const NOTE_RE = /^([a-gA-G])([#b]?)(-?\d+)$/;
const SEMITON: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const ZAHL = /^-?(\d+\.?\d*|\.\d+)$/;
const LAENGE = /^(\d+(?:\.\d+)?)(bar|b)$|^(\d+)\/(\d+)bar$/;
const TON_TOKEN = /^[a-gA-G][#b]?-?\d+(?:\+[a-gA-G][#b]?-?\d+)*[!^]{0,2}(?:L\d*)?$/;
const BED_AB = /^!?([1-8]):([1-8])$/;
const LANE_ID = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const TEXT_MAX = 262144;

export { BASS_BAHNEN };
// every alias of any profile (lowline first: its row is the whole list); a track's own profile decides which of them it takes
const BASS_ALIAS = [...new Set(Object.values(BASS_PROFILE).flatMap((p) => p.bahnen.map((b) => b.alias)))].join('|');
const LOWLINE_ALIAS = BASS_BAHNEN.map((b) => b.alias).join(' ');
const bassNachK = (p: BassProfil, k: number) => p.bahnen.find((b) => b.k === k);
const profilName = (graph: string | null | undefined): string => graph ?? 'lowline-stimme';
const rund6 = (x: number): number => Math.round(x * 1e6) / 1e6;
const positionVon = (b: (typeof BASS_BAHNEN)[number], wert: number): number => rund6((wert - b.lo) / (b.hi - b.lo));
const wertVon = (b: (typeof BASS_BAHNEN)[number], pos: number): number => {
  const w = b.lo + pos * (b.hi - b.lo);
  return b.ganz ? Math.round(w) : Math.round(w * 1e4) / 1e4;
};

class TextFehler extends Error {
  grund: string;
  constructor(text: string, grund = 'argument_ungueltig') { super(text); this.grund = grund; }
}
const wo = (zeile: number, zelle?: number): string => `line ${zeile}${zelle === undefined ? '' : `, cell ${zelle}`}`;
const fehler = (zeile: number, text: string, zelle?: number): never => { throw new TextFehler(`${wo(zeile, zelle)}: ${text}`); };

function zahl(t: string, zeile: number, was: string): number {
  if (!ZAHL.test(t)) return fehler(zeile, `${was}: a number expected, got ${t}`);
  return Number(t);
}
function ganz(t: string, zeile: number, was: string, von: number, bis: number): number {
  const x = /^-?\d+$/.test(t) ? Number(t) : NaN;
  if (!(x >= von && x <= bis)) return fehler(zeile, `${was}: an integer ${von}..${bis} expected, got ${t}`);
  return x;
}
function tonVon(t: string, zeile: number, zelle?: number): number {
  const m = NOTE_RE.exec(t);
  const ton = m ? (Number(m[3]) + 2) * 12 + SEMITON[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0)
    : /^\d+$/.test(t) ? Number(t) : NaN;
  if (!(ton >= 0 && ton <= 127)) return fehler(zeile, `${t}: a note name (c1, d#2) or a pitch 0..127 expected`, zelle);
  return ton;
}
function laengeVon(t: string, zeile: number): number {
  const m = LAENGE.exec(t);
  if (!m) return fehler(zeile, `${t}: a length like 2bar, 3/4bar or 6b expected`);
  const b = m[3] !== undefined ? 4 * Number(m[3]) / Number(m[4]) : Number(m[1]) * (m[2] === 'bar' ? 4 : 1);
  if (!(b >= 0.5 - EPS && b <= 32 + EPS) || Math.abs(b * 4 - Math.round(b * 4)) > EPS)
    return fehler(zeile, `${t}: a machine pattern is 0.5..32 beats long, in multiples of 0.25`);
  return b;
}
const gitterVon = (t: string, zeile: number): number => GITTER[t] ?? fehler(zeile, `${t}: a grid 1/4, 1/8, 1/16, 1/32 or 1/16t expected`);
const istGitter = (t: string | undefined): boolean => t !== undefined && Object.hasOwn(GITTER, t);
const zellenVon = (tokens: string[]): string[] => tokens.filter((t) => t !== '|');

// ---------- reading ----------
interface Entwurf {
  beat: number; laenge: number; ton: number; vel: number; chance?: number; bed?: string; retrig?: { rate: number; vfad: number }; schleife?: number
}
interface Bahn {
  id: string; grid: number; trigger: boolean; zeile: number;
  /** pitched lane: one entry per written note cell, in order */
  tokens: { cell: number; toene: number[]; vel: number; gleiten: boolean; bindung: number; zeile: number; schleife?: number }[];
  noten: Entwurf[];
}
interface SpurBlock {
  nr: number; zeile: number; laenge: number | null; speed: number | null; shuffle: number | null; richtung: Richtung | null; schritt: number | null;
  kit: [string, number][];
  bahnen: Bahn[]; sperr: { k: number; grid: number; werte: (number | null)[]; zeile: number }[];
    euklid: { ton: number; e: { p1: number; p2: number; r1: number; r2: number; tro: number; op: string }; zeile: number }[];
  attribute: { art: 'chance' | 'bed' | 'retrig'; bahn: string; grid: number; tokens: string[]; zeile: number }[];
  werte: { ziel: 'vel' | 'len'; bahn: string | null; grid: number; tokens: string[]; zeile: number }[];
}

function zeilenVon(text: string): { zeile: number; w: string[] }[] {
  const out: { zeile: number; w: string[] }[] = [];
  text.split(/\r?\n/).forEach((roh, i) => {
    const z = roh.replace(/;.*$/, '').trim();
    if (z !== '') out.push({ zeile: i + 1, w: z.split(/\s+/) });
  });
  return out;
}

function leseBahn(w: string[], zeile: number, L: number, haupt: SpurBlock): Bahn {
  // noten <id> [<ton>] <grid> cells...
  const id = w[1];
  if (id === undefined || !LANE_ID.test(id)) return fehler(zeile, 'noten: a lane name (letters, digits, _) expected');
  if (haupt.bahnen.some((b) => b.id === id)) return fehler(zeile, `noten ${id}: this lane exists already in the track`);
  let trigger = false, ton = 0, i = 2;
  if (!istGitter(w[2])) {
    if (w[2] === undefined || !istGitter(w[3])) return fehler(zeile, `noten ${id}: a grid (1/16) or a pitch and a grid expected`);
    trigger = true; ton = tonVon(w[2], zeile); i = 3;
  }
  const grid = gitterVon(w[i], zeile);
  const n = Math.max(1, Math.ceil(L / grid - EPS));
  const b: Bahn = { id, grid, trigger, zeile, tokens: [], noten: [] };
  if (trigger) {
    // one character per cell (. x X o); a hit may carry a loop roll right after it (xL4)
    const roh = w.slice(i + 1).join('').replace(/\|/g, '');
    const zellen: { c: string; schleife?: number }[] = [];
    const re = /([.xXo])(?:L(\d*))?|(.)/g;
    for (let m = re.exec(roh); m; m = re.exec(roh)) {
      if (m[3] !== undefined) return fehler(zeile, `${m[3]}: x, X, o or . expected in a trigger lane`, zellen.length);
      if (m[2] !== undefined && m[1] === '.') return fehler(zeile, 'a loop roll L needs a note right before it', zellen.length);
      let schleife: number | undefined;
      if (m[2] !== undefined) {
        schleife = Number(m[2]);
        if (!(SCHLEIFE_WERTE as readonly number[]).includes(schleife)) {
          return fehler(zeile, `L${m[2]}: a loop roll L${SCHLEIFE_WERTE.join(' L')} expected`, zellen.length);
        }
      }
      zellen.push({ c: m[1], schleife });
    }
    if (zellen.length > n) return fehler(zeile, `${zellen.length} cells, the pattern has ${n} at ${w[i]}`);
    zellen.forEach(({ c, schleife }, cell) => {
      if (c === '.') return;
      b.noten.push({ beat: cell * grid, laenge: grid / 2, ton, vel: BAND_VEL[c], ...(schleife !== undefined ? { schleife } : {}) });
    });
    return b;
  }
  const t = zellenVon(w.slice(i + 1));
  if (t.length > n) return fehler(zeile, `${t.length} cells, the pattern has ${n} at ${w[i]}`);
  let offen = -1;   // index in b.tokens of the note a tie extends
  t.forEach((tok, cell) => {
    if (tok === '.') { offen = -1; return; }
    if (tok === '~') {
      if (offen < 0) return fehler(zeile, 'a tie ~ needs a note right before it', cell);
      b.tokens[offen].bindung++;
      return;
    }
    if (!TON_TOKEN.test(tok)) return fehler(zeile, `${tok}: a note (c1, d#2, c1+e1, with ! or ^ and L2..L16), ~ or . expected`, cell);
    const m = /^(.*?)([!^]*)(?:L(\d*))?$/.exec(tok)!;
    const marken = m[2];
    let schleife: number | undefined;
    if (m[3] !== undefined) {
      schleife = Number(m[3]);
      if (!(SCHLEIFE_WERTE as readonly number[]).includes(schleife)) return fehler(zeile, `${tok}: a loop roll L${SCHLEIFE_WERTE.join(' L')} expected`, cell);
    }
    if ((marken.match(/!/g) ?? []).length > 1 || (marken.match(/\^/g) ?? []).length > 1) return fehler(zeile, `${tok}: ! and ^ once each at most`, cell);
    const toene = m[1].split('+').map((x) => tonVon(x, zeile, cell));
    b.tokens.push({ cell, toene, vel: marken.includes('!') ? AKZENT : VEL_VORGABE, gleiten: marken.includes('^'), bindung: 0, zeile, schleife });
    offen = b.tokens.length - 1;
  });
  return b;
}

/** The length of a note token without `werte len`: a tie holds (ties + 1) cells; a plain note is a whole cell, on a bass profile with `textGate` (rawline)
 *  that share of the cell, so two notes in a row do not touch. */
const standardLaenge = (bindung: number, grid: number, art: SpurArt, profil: BassProfil): number =>
  bindung === 0 && art === 'bass' && profil.textGate !== undefined ? grid * profil.textGate : (bindung + 1) * grid;

// lengths of a pitched lane once every token is read: tie = (ties + 1) cells; slide = until the next note starts plus half a cell (wraps over the seam)
function bahnNoten(b: Bahn, L: number, typ: MaschinenTyp, art: SpurArt, profil: BassProfil): void {
  b.tokens.forEach((k, j) => {
    let laenge = standardLaenge(k.bindung, b.grid, art, profil);
    if (k.gleiten) {
      if (!haeltUeberlappung(art)) {
        fehler(k.zeile, (typ as string) === 'frei'
          ? `a slide ^ exists on an ${SPUR_ART_WORT.rb} or a ${SPUR_ART_WORT.bass} only (on a ${SPUR_ART_WORT.bk} a new trig cuts the old note)`
          : 'a slide ^ exists on the RB-338 only (on a takt16 a new trig cuts the old note)', k.cell);
      }
      if (k.toene.length > 1) fehler(k.zeile, 'a chord cannot slide', k.cell);
      const weiter = b.tokens[j + 1];
      const ziel = weiter ?? b.tokens[0];
      if (ziel.toene.length === 1 && ziel.toene[0] === k.toene[0]) {
        fehler(k.zeile, `a slide goes into the next note of ANOTHER pitch (${k.toene[0]} follows ${k.toene[0]}); write a tie ~ for one longer note`, k.cell);
      }
      const naechster = weiter ? weiter.cell * b.grid : ziel.cell * b.grid + L;
      laenge = naechster - k.cell * b.grid + b.grid / 2;
    }
    for (const ton of k.toene) b.noten.push({ beat: k.cell * b.grid, laenge, ton, vel: k.vel, ...(k.schleife !== undefined ? { schleife: k.schleife } : {}) });
  });
}

const inZelle = (b: Bahn, grid: number, cell: number): Entwurf[] => b.noten.filter((n) => n.beat >= cell * grid - EPS && n.beat < (cell + 1) * grid - EPS);

function bahnVon(s: SpurBlock, name: string | null, zeile: number, was: string): Bahn {
  if (name !== null) return s.bahnen.find((b) => b.id === name) ?? fehler(zeile, `${was}: no note lane ${name} in this track`);
  if (s.bahnen.length !== 1) return fehler(zeile, `${was}: ${s.bahnen.length === 0 ? 'no note lane' : 'several note lanes, name one (vel@lane)'}`);
  return s.bahnen[0];
}

function bedPruefen(t: string, zeile: number, zelle: number): string {
  if (BED_FORMEN.includes(t) || BED_BRUCH.test(t)) return t;
  const m = BED_AB.exec(t);
  if (m && Number(m[1]) <= Number(m[2])) return t;
  return fehler(zeile, `${t}: pre !pre nei !nei 1st !1st lst !lst fill !fill, a:b or !a:b (1 <= a <= b <= 8) or n/8 (1 <= n <= 7) expected`, zelle);
}

// The six step lanes of a bass cell: one `sprung` point on every distinct note start in each of them. A written value applies to the notes that start in
// its cell, every other note carries the neutral value (spec 3.5: a step without a point would inherit the value of the one before). A value in a cell
// without a note is refused; a cell without notes has no lanes.
function bassBahnen(s: SpurBlock, geschrieben: SpurBlock['sperr'], L: number,
  profil: BassProfil): { ziel: string; punkte: { beat: number; wert: number; form: 'sprung' }[] }[] {
  const starts = [...new Set(s.bahnen.flatMap((b) => b.noten.map((x) => x.beat)))].sort((a, b) => a - b);
  for (const h of geschrieben) {
    const n = Math.max(1, Math.ceil(L / h.grid - EPS));
    if (h.werte.length > n) fehler(h.zeile, `${h.werte.length} cells, the pattern has ${n} at this grid`);
    h.werte.forEach((w, cell) => {
      if (w !== null && !starts.some((t) => t >= cell * h.grid - EPS && t < (cell + 1) * h.grid - EPS)) fehler(h.zeile, 'no note starts in this cell', cell);
    });
  }
  if (starts.length === 0) return [];
  // profile `slideZiel` (rawline): a `^` is the overlap AND the lock `slide` = 1 on the note it reaches into (the next token, the first one over the seam);
  // a value written with `werte slide` for that cell, 0 too, wins over it
  const ziele: number[] = [];
  if (profil.slideZiel) {
    for (const b of s.bahnen) {
      if (b.trigger) continue;
      b.tokens.forEach((k, j) => { if (k.gleiten) { const z = b.tokens[j + 1] ?? b.tokens[0]; ziele.push(z.cell * b.grid); } });
    }
  }
  return profil.bahnen.map((b) => {
    const h = geschrieben.find((x) => x.k === b.k);
    const neutral = positionVon(b, b.neutral);
    const abgeleitet = (t: number): number => (b.alias === 'slide' && ziele.some((z) => Math.abs(z - t) < EPS) ? positionVon(b, 1) : neutral);
    const wert = (t: number): number => (h ? h.werte[Math.floor(t / h.grid + EPS)] ?? abgeleitet(t) : abgeleitet(t));
    return { ziel: `geraet.k${b.k}`, punkte: starts.map((t) => ({ beat: t, wert: wert(t), form: 'sprung' as const })) };
  });
}

function baueZelle(s: SpurBlock, L: number, typ: MaschinenTyp, art: SpurArt, profil: BassProfil): Omit<MaschinenZelle, 'id' | 'name' | 'farbe'> {
  for (const b of s.bahnen) if (!b.trigger) bahnNoten(b, L, typ, art, profil);
  for (const w of s.werte) {
    const b = bahnVon(s, w.bahn, w.zeile, `werte ${w.ziel}`);
    const n = Math.max(1, Math.ceil(L / w.grid - EPS));
    if (w.tokens.length > n) fehler(w.zeile, `${w.tokens.length} cells, the pattern has ${n} at this grid`);
    w.tokens.forEach((t, cell) => {
      if (t === '.') return;
      const drin = inZelle(b, w.grid, cell);
      if (drin.length === 0) return fehler(w.zeile, 'no note starts in this cell', cell);
      const x = zahl(t, w.zeile, `werte ${w.ziel}`);
      if (w.ziel === 'vel') {
        const v = Math.round(x);
        if (v < 1 || v > 127) return fehler(w.zeile, 'velocity takes 1..127', cell);
        for (const e of drin) e.vel = v;
      } else {
        if (!(x > 0)) return fehler(w.zeile, 'length takes a number of cells above 0', cell);
        for (const e of drin) e.laenge = Math.round(x * w.grid * 1e6) / 1e6;
      }
    });
  }
  for (const a of s.attribute) {
    const b = bahnVon(s, a.bahn, a.zeile, a.art);
    const n = Math.max(1, Math.ceil(L / a.grid - EPS));
    if (a.tokens.length > n) fehler(a.zeile, `${a.tokens.length} cells, the pattern has ${n} at this grid`);
    a.tokens.forEach((t, cell) => {
      if (t === '.') return;
      const drin = inZelle(b, a.grid, cell);
      if (drin.length === 0) return fehler(a.zeile, 'no note starts in this cell', cell);
      if (a.art === 'chance') {
        const c = zahl(t, a.zeile, 'chance');
        if (!Number.isInteger(c) || c < 1 || c > 99) return fehler(a.zeile, 'chance takes an integer 1..99', cell);
        for (const e of drin) e.chance = c;
      } else if (a.art === 'bed') {
        const bd = bedPruefen(t, a.zeile, cell);
        for (const e of drin) e.bed = bd;
      } else {
        const m = /^r(\d{1,2})(?:v(-?\d{1,2}))?$/.exec(t);
        if (!m) return fehler(a.zeile, `${t}: r<rate>[v<vfad>] expected (r9, r12v-32)`, cell);
        const rate = Number(m[1]), vfad = m[2] === undefined ? 0 : Number(m[2]);
        if (rate > 16 || vfad < -64 || vfad > 64) return fehler(a.zeile, `${t}: rate 0..16 and vfad -64..64 expected`, cell);
        for (const e of drin) e.retrig = { rate, vfad };
      }
    });
  }
  const noten: Note[] = s.bahnen.flatMap((b) => b.noten).sort((a, c) => a.beat - c.beat || a.ton - c.ton).map((e) => {
    const n: Record<string, unknown> = { beat: e.beat, laenge: e.laenge, ton: e.ton, vel: e.vel };
    if (e.chance !== undefined) n.chance = e.chance;
    if (e.bed !== undefined) n.bed = e.bed;
    if (e.retrig) n.retrig = e.retrig;
    if (e.schleife !== undefined) n.schleife = e.schleife;
    return n as unknown as Note;
  });
  const z: Omit<MaschinenZelle, 'id' | 'name' | 'farbe'> = { art: 'midi', laenge_beats: L, noten };
  if (s.speed !== null && s.speed !== 1) z.tempo_faktor = s.speed;
  if (s.shuffle !== null) z.swing = s.shuffle;
  if (s.richtung !== null && s.richtung !== 'fwd') z.richtung = s.richtung;
  if (s.schritt !== null && s.schritt !== SCHRITT_VORGABE) z.schritt = s.schritt as MaschinenZelle['schritt'];
  // the pass limit of the core, named with its line here instead of only by the server after the write (pp and pp2 with a small speed)
  const passKern = passBeatsZelle(z) / (z.tempo_faktor ?? 1);
  if (passKern > MZ_PASS_BEATS_MAX + 1e-9) {
    throw new TextFehler(`${wo(s.zeile)}: a pass of ${Math.round(passKern * 1e3) / 1e3} beats (direction ${z.richtung ?? 'fwd'}, `
      + `speed ${z.tempo_faktor ?? 1}), at most ${MZ_PASS_BEATS_MAX}`, 'durchlauf_zu_lang');
  }
  const bassSperr = art === 'bass' ? s.sperr.filter((h) => bassNachK(profil, h.k)) : [];
  const sperr = s.sperr.filter((h) => !bassSperr.includes(h));
  const huell = sperr.map((h) => {
    const n = Math.max(1, Math.ceil(L / h.grid - EPS));
    if (h.werte.length > n) fehler(h.zeile, `${h.werte.length} cells, the pattern has ${n} at this grid`);
    const punkte: { beat: number; wert: number; form: 'sprung' }[] = [];
    h.werte.forEach((w, cell) => { if (w !== null) punkte.push({ beat: cell * h.grid, wert: w, form: 'sprung' }); });
    if (punkte.length === 0) fehler(h.zeile, `werte k${h.k}: at least one value expected`);
    if (punkte[0].beat > EPS) punkte.unshift({ beat: 0, wert: punkte[punkte.length - 1].wert, form: 'sprung' });   // seam rule: cell 0 carries a point
    return { ziel: `geraet.k${h.k}`, punkte };
  });
  if (art === 'bass') huell.push(...bassBahnen(s, bassSperr, L, profil));
  if (huell.length > 0) z.huellkurven = huell;
  const steps = Math.round(L / (s.schritt ?? SCHRITT_VORGABE));
  if (s.euklid.length > 0) {
    z.zeilen = {};
    for (const e of s.euklid) {
      if (e.e.p1 > steps || e.e.p2 > steps) fehler(e.zeile, `euklid: the pulses p1 and p2 are at most ${steps} (the pattern has ${steps} steps)`);
      z.zeilen[String(e.ton)] = { euklid: e.e as never };
    }
  }
  if (s.kit.length > 0) z.regler = Object.fromEntries(s.kit);
  return z;
}

function kitPruefen(art: SpurArt, k: string, zeile: number): void {
  if (art === 'rb' ? !RB_PARAMETER.includes(k) : !/^k([1-9]|[1-5]\d|6[0-4])$/.test(k)) {
    fehler(zeile, `kit ${k}: ${art === 'rb' ? `one of ${RB_PARAMETER.join(' ')}` : 'k1..k64'} expected on this machine`);
  }
}

/** Parses the text into patterns with their track cells (without id, name and colour); a Urteil names line and cell. Pure: no project. */
export function leseMaschinenText(text: string, typ: MaschinenTyp, spuren: number, arten?: SpurArt[], graphen?: (string | null)[]): TextMuster[] | Urteil {
  const artVon = (nr: number): SpurArt => arten?.[nr - 1] ?? artVonTyp({ typ });
  const graphVon = (nr: number): string | null => graphen?.[nr - 1] ?? null;
  const profilVon = (nr: number): BassProfil => bassProfilOderLowline(graphVon(nr), typ);
  try {
    if (text.length > TEXT_MAX) return { grund: 'argument_ungueltig', text: `the text is over ${TEXT_MAX} characters` };
    const muster: TextMuster[] = [];
    let cur: { m: TextMuster; laenge: number | null; bloecke: SpurBlock[] } | null = null;
    let blk: SpurBlock | null = null;
    const abschliessen = (): void => {
      if (!cur) return;
      for (const s of cur.bloecke) {
        const L = s.laenge ?? cur.laenge ?? 4;
        cur.m.spuren.push({ nr: s.nr, zeile: s.zeile, zelle: baueZelle(s, L, typ, artVon(s.nr), profilVon(s.nr)) });
      }
      cur.m.spuren.sort((a, b) => a.nr - b.nr);
      muster.push(cur.m);
      cur = null; blk = null;
    };
    for (const { zeile, w } of zeilenVon(text)) {
      const kw = w[0];
      if (kw === 'muster') {
        abschliessen();
        const nr = ganz(w[1] ?? '', zeile, 'muster', 1, MASCHINEN_ZELLEN);
        if (muster.some((m) => m.nr === nr)) return fehler(zeile, `muster ${nr}: written twice`);
        if (w.length > 3) return fehler(zeile, 'muster <slot> [length]');
        cur = { m: { nr, spuren: [], zeile }, laenge: w[2] !== undefined ? laengeVon(w[2], zeile) : null, bloecke: [] };
        blk = null;
        continue;
      }
      if (!cur) return fehler(zeile, `${kw}: the text starts with muster <slot>`);
      if (kw === 'spur') {
        const nr = ganz(w[1] ?? '', zeile, 'spur', 1, spuren);
        if (cur.bloecke.some((b) => b.nr === nr)) return fehler(zeile, `spur ${nr}: written twice in muster ${cur.m.nr}`);
        const s: SpurBlock = { nr, zeile, laenge: null, speed: null, shuffle: null, richtung: null, schritt: null, kit: [], bahnen: [], sperr: [], euklid: [],
          attribute: [], werte: [] };
        for (let i = 2; i < w.length; i++) {
          if (w[i] === 'speed') {
            const t = w[++i];
            if (t === undefined) return fehler(zeile, 'speed: a value expected (1/8 1/4 1/2 3/4 3/2 2)');
            const x = /^\d+\/\d+$/.test(t) ? Number(t.split('/')[0]) / Number(t.split('/')[1]) : zahl(t, zeile, 'speed');
            if (x !== 1 && !MZ_TEMPO_FAKTOREN.some((f) => Math.abs(f - x) < EPS)) return fehler(zeile, `speed ${t}: one of 1/8 1/4 1/2 3/4 1 3/2 2 expected`);
            s.speed = x;
          } else if (w[i] === 'shuffle') {
            const x = zahl(w[++i] ?? '', zeile, 'shuffle');
            if (!Number.isInteger(x) || x < 51 || x > 80) return fehler(zeile, `shuffle ${w[i]}: a whole number 51..80 expected`);
            s.shuffle = x;
          } else if (w[i] === 'kit') {
            if ((w.length - i - 1) % 2 !== 0 || w.length - i - 1 === 0) return fehler(zeile, 'kit: pairs of knob and value (0..1) expected');
            for (i++; i < w.length; i += 2) {
              kitPruefen(artVon(nr), w[i], zeile);
              const v = zahl(w[i + 1], zeile, `kit ${w[i]}`);
              if (v < 0 || v > 1) return fehler(zeile, `kit ${w[i]}: a value 0..1 expected`);
              if (s.kit.some(([k]) => k === w[i])) return fehler(zeile, `kit ${w[i]}: twice`);
              s.kit.push([w[i], v]);
            }
          } else if (s.laenge === null && LAENGE.test(w[i])) s.laenge = laengeVon(w[i], zeile);
          else return fehler(zeile, `spur: ${w[i]} is not a length, speed, shuffle or kit`);
        }
        cur.bloecke.push(s); blk = s;
        continue;
      }
      if (!blk) return fehler(zeile, `${kw}: a spur <track> line has to come first`);
      const s: SpurBlock = blk;
      const L = s.laenge ?? cur.laenge ?? 4;
      if (kw === 'schritt') {
        if (s.schritt !== null) return fehler(zeile, 'schritt: twice in the track');
        const v = w[1] === undefined ? undefined : SCHRITT_WERTE[w[1]];
        if (w.length !== 2 || v === undefined || w[1] === '1/4') {
          return fehler(zeile, `schritt: one of ${Object.keys(SCHRITT_WERTE).join(' ')} expected, got ${w.slice(1).join(' ')}`);
        }
        s.schritt = v;
      } else if (kw === 'richtung') {
        if (s.richtung !== null) return fehler(zeile, 'richtung: twice in the track');
        const r = w[1] as Richtung | undefined;
        if (w.length !== 2 || r === undefined || !RICHTUNGEN.includes(r)) {
          return fehler(zeile, `richtung: one of ${RICHTUNGEN.join(' ')} expected, got ${w.slice(1).join(' ')}`);
        }
        s.richtung = r;
      } else if (kw === 'noten') s.bahnen.push(leseBahn(w, zeile, L, s));
      else if (kw === 'werte') {
        const m = new RegExp(`^(vel|len)(?:@(.+))?$|^k([1-9]|[1-5]\\d|6[0-4])$|^(${BASS_ALIAS})$`).exec(w[1] ?? '');
        if (!m) return fehler(zeile, `werte: vel, len (vel@lane), k1..k64 or ${BASS_ALIAS.replaceAll('|', ' ')} expected`);
        const grid = gitterVon(w[2], zeile);
        const t = zellenVon(w.slice(3));
        if (m[4] !== undefined) {
          if (artVon(s.nr) !== 'bass') {
            return fehler(zeile, `werte ${m[4]}: the step lanes (${LOWLINE_ALIAS}) exist on a ${SPUR_ART_WORT.bass} only`);
          }
          const b = profilVon(s.nr).bahnen.find((x) => x.alias === m[4]);
          if (!b) {
            const hat = profilVon(s.nr).bahnen.map((x) => x.alias).join(' ');
            return fehler(zeile, `werte ${m[4]}: the profile ${profilName(graphVon(s.nr))} has the step lanes ${hat} only`);
          }
          if (s.sperr.some((h) => h.k === b.k)) return fehler(zeile, `werte ${b.alias}: twice in the track`);
          s.sperr.push({ k: b.k, grid, zeile, werte: t.map((x, cell) => {
            if (x === '.') return null;
            const v = zahl(x, zeile, `werte ${b.alias}`);
            if (v < b.lo || v > b.hi || (b.ganz && !Number.isInteger(v))) {
              return fehler(zeile, `${b.alias}: a ${b.ganz ? 'whole number' : 'number'} ${b.lo}..${b.hi} expected, got ${x}`, cell);
            }
            return positionVon(b, v);
          }) });
        } else if (m[3] !== undefined) {
          if (!hatKnoepfe(artVon(s.nr))) {
            const nur = (typ as string) === 'frei' ? `a ${SPUR_ART_WORT.bk} or a ${SPUR_ART_WORT.bass}` : 'a takt16';
            return fehler(zeile, `werte k<n>: lock lanes exist on ${nur} only`);
          }
          const k = Number(m[3]);
          if (artVon(s.nr) === 'bass' && k === profilVon(s.nr).gleitzeitKnopf) {
            return fehler(zeile, `werte k${k}: the slide time is written by the machine itself (derived from the gates), the text cannot set it`);
          }
          if (s.sperr.some((h) => h.k === k)) return fehler(zeile, `werte k${k}: twice in the track`);
          s.sperr.push({ k, grid, zeile, werte: t.map((x, cell) => {
            if (x === '.') return null;
            const v = zahl(x, zeile, `werte k${k}`);
            if (v < 0 || v > 1) return fehler(zeile, `a knob position 0..1 expected, got ${x}`, cell);
            return v;
          }) });
        } else s.werte.push({ ziel: m[1] as 'vel' | 'len', bahn: m[2] ?? null, grid, tokens: t, zeile });
      } else if (kw === 'chance' || kw === 'bed' || kw === 'retrig') {
        if (w[1] === undefined) return fehler(zeile, `${kw}: a lane name expected`);
        s.attribute.push({ art: kw, bahn: w[1], grid: gitterVon(w[2], zeile), tokens: zellenVon(w.slice(3)), zeile });
      } else if (kw === 'euklid') {
        if (w[1] === undefined) return fehler(zeile, 'euklid <note> <p1> <p2> [r1 n] [r2 n] [tro n] [op or|xor|and|sub]');
        const ton = tonVon(w[1], zeile);
        const e = { p1: ganz(w[2] ?? '', zeile, 'euklid p1', 0, 128), p2: ganz(w[3] ?? '', zeile, 'euklid p2', 0, 128), r1: 0, r2: 0, tro: 0, op: 'or' };
        for (let i = 4; i < w.length; i += 2) {
          const k = w[i], v = w[i + 1];
          if (v === undefined) return fehler(zeile, `euklid ${k}: a value expected`);
          if (k === 'r1' || k === 'r2' || k === 'tro') e[k] = ganz(v, zeile, `euklid ${k}`, -127, 127);
          else if (k === 'op') { if (!(EUKLID_OPS as readonly string[]).includes(v))
            return fehler(zeile, `euklid op: ${EUKLID_OPS.join(' | ')} expected`); e.op = v; }
          else return fehler(zeile, `euklid: ${k} is not r1, r2, tro or op`);
        }
        if (s.euklid.some((x) => x.ton === ton)) return fehler(zeile, `euklid ${w[1]}: twice in the track`);
        s.euklid.push({ ton, e, zeile });
      } else return fehler(zeile, `${kw}: unknown line (muster, spur, schritt, richtung, noten, werte, chance, bed, retrig, euklid)`);
    }
    abschliessen();
    if (muster.length === 0) return { grund: 'argument_ungueltig', text: 'the text holds no muster' };
    return muster;
  } catch (e) {
    if (e instanceof TextFehler) return { grund: e.grund, text: e.message };
    throw e;
  }
}

// ---------- the project side ----------
// The machine of a place: in the live container the group the place holds, in a workbench module (no places) its one machine as place 1 (as maschineAm does).
function maschineVon(p: Projekt, platz: number): { g: Gruppe; m: Maschine; spuren: Spur[] } | null {
  const e = p.live ? p.plaetze?.[platz - 1] : undefined;
  const g = p.werkbank && !p.live ? (platz === 1 ? (p.gruppen ?? []).find((x) => x.maschine) : undefined)
    : e && e.typ === 'maschine' ? (p.gruppen ?? []).find((x) => x.id === e.gruppe) : undefined;
  if (!g?.maschine) return null;
  return { g, m: g.maschine, spuren: p.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen) };
}

/** The commands that make the project say what the text says: one maschine_zelle_setzen per named track (all or nothing: the caller runs them as one list). */
export function maschinenTextBefehle(p: Projekt, platz: number, text: string): Befehl[] | Urteil {
  const e = maschineVon(p, platz);
  if (!e) return { grund: 'maschine_fehlt', text: `place ${platz} holds no machine` };
  const muster = leseMaschinenText(text, e.m.typ, e.spuren.length, artenVon(e.m, e.spuren), graphenVon(e.spuren));
  if ('grund' in muster) return muster;
  const out: Befehl[] = [];
  for (const m of muster) {
    for (const s of m.spuren) {
      const spur = e.spuren[s.nr - 1];
      const alt = spur.mzellen?.[m.nr - 1] ?? null;
      const zelle = { name: alt?.name ?? `A${String(m.nr).padStart(2, '0')}`, farbe: alt?.farbe ?? 0, ...s.zelle };
      out.push({ befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot: m.nr, zelle });
    }
  }
  if (out.length === 0) return { grund: 'argument_ungueltig', text: 'the text names no track: nothing to write' };
  return out;
}

/**
 * What a text write says it wrote, instead of the notes: the pattern and track numbers, the number of notes and the warnings (a track written without a
 * note; a track that plays the written pattern right now). `spuren`: the track ids of the machine in track order; `spielt`: the slot a track plays.
 */
export function textReport(befehle: readonly Befehl[], spuren: readonly string[], spielt: (spurId: string) => number | undefined):
  { patterns: number[]; tracks: number[]; notes: number; warnings: string[] } {
  const zellen = befehle.map((b) => ({ slot: Number(b.slot), id: String(b.spur_id), track: spuren.indexOf(String(b.spur_id)) + 1,
    z: b.zelle as { noten?: unknown[]; euklid?: unknown[] } }));
  const zahlen = (xs: number[]): number[] => [...new Set(xs)].sort((a, b) => a - b);
  const warnings = [
    ...zellen.filter((c) => !c.z.noten?.length && !c.z.euklid?.length).map((c) => `pattern ${c.slot} track ${c.track} is written without a note`),
    ...zellen.filter((c) => spielt(c.id) === c.slot).map((c) => `track ${c.track} plays pattern ${c.slot} now: the change is heard from its next pass`),
  ];
  const notes = zellen.reduce((a, c) => a + (c.z.noten?.length ?? 0), 0);
  return { patterns: zahlen(zellen.map((c) => c.slot)), tracks: zahlen(zellen.map((c) => c.track)), notes, warnings };
}

// ---------- writing ----------
function zahlText(x: number, stellen = 4): string {
  let s = (Math.round(x * 10 ** stellen) / 10 ** stellen).toFixed(stellen);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s.replace(/^(-?)0\./, '$1.');
}
const notenName = (ton: number): string => String(tonName(ton)).toLowerCase();
const GITTER_TEXT = (g: number): string => Object.entries(GITTER).find(([, v]) => v === g)![0];
const SPEED_TEXT = (f: number): string => (f === 2 ? '2' : f === 1.5 ? '3/2'
  : f === 0.75 ? '3/4' : f === 0.5 ? '1/2' : f === 0.25 ? '1/4' : f === 0.125 ? '1/8' : zahlText(f));

// compact: one character per cell in groups of four (trigger lane); else one token per cell, separated by a space; `|` between bars
function mitTakten(teile: string[], proTakt: number, kompakt: boolean): string {
  let s = '';
  teile.forEach((t, i) => {
    s += t;
    if (i === teile.length - 1) return;
    if ((i + 1) % proTakt === 0) s += ' | ';
    else if (!kompakt || (i + 1) % 4 === 0) s += ' ';
  });
  return s;
}

function schreibeSpur(nr: number, z: MaschinenZelle, art: SpurArt, musterLaenge: number, profil: BassProfil): string[] {
  const L = z.laenge_beats;
  const kopf = [`spur ${nr}`];
  if (Math.abs(L - musterLaenge) > EPS) kopf.push(laengeTextTakt(L, 4));
  if (z.tempo_faktor !== undefined && z.tempo_faktor !== 1) kopf.push(`speed ${SPEED_TEXT(z.tempo_faktor)}`);
  if (z.swing !== undefined) kopf.push(`shuffle ${z.swing}`);
  if (z.regler && Object.keys(z.regler).length > 0) kopf.push(`kit ${Object.entries(z.regler).map(([k, v]) => `${k} ${zahlText(v)}`).join(' ')}`);
  const zeilen: string[] = [kopf.join('  ')];
  if (z.schritt !== undefined) zeilen.push(`schritt ${GITTER_TEXT(z.schritt)}`);
  if (z.richtung !== undefined && z.richtung !== 'fwd') zeilen.push(`richtung ${z.richtung}`);
  const auslassen: string[] = [];

  // the notes the text can say: no wdh, no versatz, on the 1/16 grid (else the 1/32 grid when all of them sit on it)
  const alle = z.noten.filter((n) => n.beat < L - EPS);
  const ausdrueckbar = alle.filter((n) => (n.wdh === undefined || n.wdh <= 1) && (n.versatz === undefined || n.versatz === 0));
  const sperrig = alle.length - ausdrueckbar.length;
  const aufGitter = (g: number) => (n: Note): boolean => Math.abs(n.beat / g - Math.round(n.beat / g)) < 1e-6;
  const grid = z.schritt === 1 / 6 && ausdrueckbar.every(aufGitter(1 / 6)) ? 1 / 6
    : ausdrueckbar.every(aufGitter(0.25)) ? 0.25 : ausdrueckbar.every(aufGitter(0.125)) ? 0.125 : 0.25;
  const notenOk = ausdrueckbar.filter(aufGitter(grid));
  if (sperrig > 0) auslassen.push(`${sperrig} note(s) with wdh or versatz`);
  if (ausdrueckbar.length - notenOk.length > 0) auslassen.push(`${ausdrueckbar.length - notenOk.length} off-grid note(s)`);
  const n = Math.max(1, Math.ceil(L / grid - EPS));
  const proTakt = Math.max(1, Math.round(4 / grid));
  const gt = GITTER_TEXT(grid);
  const cell = (b: number): number => Math.min(n - 1, Math.round(b / grid));

  const tone = [...new Set(notenOk.map((x) => x.ton))].sort((a, b) => a - b);
  const gleitZiele = new Set<number>();   // cells that a written `^` reaches into (profile `slideZiel`: the reader sets their lock `slide` itself)
  const trigger = art === 'bk' && tone.length === 1;
  const id = trigger ? `t${tone[0]}` : haeltUeberlappung(art) ? 'bass' : 'notes';
  if (notenOk.length > 0) {
    // one entry per cell: its notes sorted by pitch
    const proZelle: Note[][] = Array.from({ length: n }, () => []);
    for (const x of notenOk) proZelle[cell(x.beat)].push(x);
    for (const l of proZelle) l.sort((a, b) => a.ton - b.ton);
    const unterste = (c: number): Note | undefined => proZelle[c][0];
    const starts = proZelle.flatMap((l, c) => (l.length > 0 ? [c] : []));
    const tokens: string[] = proZelle.map(() => '.');
    const velOk = (v: number): boolean => (trigger ? v === 60 || v === 100 || v === 127 : v === VEL_VORGABE || v === AKZENT);
    const laengen: (number | null)[] = proZelle.map(() => null);   // cells: set where the length is not the one the tokens give
    if (trigger) {
      const band = (v: number): string => bandVon(v);
      starts.forEach((c) => {
        const x = unterste(c)!;
        tokens[c] = band(x.vel) + (x.schleife !== undefined ? `L${x.schleife}` : '');
        if (Math.abs(x.laenge - grid / 2) > 1e-6) laengen[c] = x.laenge / grid;
      });
    } else {
      starts.forEach((c, si) => {
        const liste = proZelle[c];
        const x = liste[0];
        let marke = x.vel === AKZENT ? '!' : '';
        const naechsteC = starts[si + 1];
        const naechster = naechsteC !== undefined ? naechsteC * grid : starts[0] * grid + L;
        const ziel = naechsteC !== undefined ? proZelle[naechsteC] : proZelle[starts[0]];
        const ueber = x.beat + x.laenge > naechster + EPS;
        const gleitet = haeltUeberlappung(art) && liste.length === 1 && ueber && !(ziel.length === 1 && ziel[0].ton === x.ton);
        if (gleitet) { marke += '^'; gleitZiele.add(naechsteC ?? starts[0]); }
        let bindung = 0;
        if (!gleitet && x.laenge >= 1.5 * grid - EPS) {
          const soll = Math.round(x.laenge / grid) - 1;
          while (bindung < soll && c + bindung + 1 < n && proZelle[c + bindung + 1].length === 0) bindung++;
        }
        tokens[c] = liste.map((y) => notenName(y.ton)).join('+') + marke + (x.schleife !== undefined ? `L${x.schleife}` : '');
        for (let k = 1; k <= bindung; k++) tokens[c + k] = '~';
        if (!gleitet && Math.abs(x.laenge - standardLaenge(bindung, grid, art, profil)) > 1e-6) laengen[c] = x.laenge / grid;
      });
    }
    // a chord token carries the first note's velocity, length, chance, condition and retrig for all of its notes: say what the others had of their own
    const eigen = (x: Note): string => JSON.stringify([x.vel, x.laenge, x.chance, x.bed, x.retrig, x.schleife]);
    const akkordEigen = proZelle.reduce((k, l) => k + l.slice(1).filter((y) => eigen(y) !== eigen(l[0])).length, 0);
    if (akkordEigen > 0) auslassen.push(`${akkordEigen} chord note(s) with their own velocity, length, chance, condition or retrig`);
    zeilen.push(`noten ${id}${trigger ? ` ${tone[0]}` : ''}  ${gt}  ${mitTakten(tokens, proTakt, trigger)}`);
    const werteZeile = (ziel: string, werte: (string | null)[]): string => `werte ${ziel}  ${gt}  ${mitTakten(werte.map((w) => w ?? '.'), proTakt, false)}`;
    if (starts.some((c) => !velOk(unterste(c)!.vel))) zeilen.push(werteZeile('vel', proZelle.map((l) => (l.length > 0 ? String(Math.round(l[0].vel)) : null))));
    if (laengen.some((l) => l !== null)) zeilen.push(werteZeile('len', laengen.map((l) => (l === null ? null : zahlText(l)))));
    // lock lanes follow below; the cell attributes
    const attr = (name: string, hat: (x: Note) => boolean, text: (x: Note) => string): void => {
      if (!notenOk.some(hat)) return;
      const t = proZelle.map((l) => { const x = l.find(hat); return x ? text(x) : '.'; });
      zeilen.push(`${name} ${id}  ${gt}  ${mitTakten(t, proTakt, false)}`);
    };
    // placed after the werte lines of the knobs (below) so the order is stable: noten, werte vel/len, werte k, chance, bed, retrig
    zeilen.push(...sperrZeilen());
    attr('chance', (x) => x.chance !== undefined, (x) => String(x.chance));
    attr('bed', (x) => x.bed !== undefined, (x) => x.bed as string);
    attr('retrig', (x) => x.retrig !== undefined, (x) => `r${x.retrig!.rate}${x.retrig!.vfad !== 0 ? `v${x.retrig!.vfad}` : ''}`);
  } else zeilen.push(...sperrZeilen());

  function sperrZeilen(): string[] {
    const out: string[] = [];
    const noteZellen = new Set(notenOk.map((x) => cell(x.beat)));
    const bassZeilen: string[] = [];
    for (const h of z.huellkurven ?? []) {
      const m = /^geraet\.k([1-9]\d?)$/.exec(h.ziel);
      const b = art === 'bass' && m ? bassNachK(profil, Number(m[1])) : undefined;
      if (art === 'bass' && m && Number(m[1]) === profil.gleitzeitKnopf) { auslassen.push(`the envelope ${h.ziel} (the machine writes it)`); continue; }
      if (b) {   // a step lane of the bass voice: by its name and unit, at the cells that hold a note; neutral is a `.`, a neutral lane is left out
        const w: (string | null)[] = Array.from({ length: n }, () => null);
        for (const c of noteZellen) {
          const v = wertVon(b, laneWert(h.punkte as never, c * grid, h.ziel));
          // under a `^` the reader writes slide 1 itself: only another value (0 too) is said; a `.` says neutral
          const abgeleitet = b.alias === 'slide' && profil.slideZiel === true && gleitZiele.has(c);
          if (abgeleitet ? v !== 1 : v !== b.neutral) w[c] = String(v);
        }
        if (w.every((x) => x === null)) continue;
        bassZeilen.push(`werte ${b.alias}  ${gt}  ${mitTakten(w.map((x) => x ?? '.'), proTakt, false)}`);
        continue;
      }
      const ok = m && h.punkte.every((q) => Math.abs(q.beat / grid - Math.round(q.beat / grid)) < 1e-6 && q.beat < L - EPS)
        && h.punkte.slice(1).every((q) => (q.form ?? 'linear') === 'sprung');
      if (!ok) { auslassen.push(`the envelope ${h.ziel}`); continue; }
      const w: (string | null)[] = Array.from({ length: n }, () => null);
      for (const q of h.punkte) w[cell(q.beat)] = zahlText(q.wert);
      out.push(`werte k${m![1]}  ${gt}  ${mitTakten(w.map((x) => x ?? '.'), proTakt, false)}`);
    }
    return [...out, ...bassZeilen];
  }
  for (const [ton, zl] of Object.entries(z.zeilen ?? {})) {
    const e = zl.euklid;
    if (!e) continue;
    const opt = `${e.r1 ? `  r1 ${e.r1}` : ''}${e.r2 ? `  r2 ${e.r2}` : ''}${e.tro ? `  tro ${e.tro}` : ''}${e.op !== 'or' ? `  op ${e.op}` : ''}`;
    zeilen.push(`euklid ${notenName(Number(ton))} ${e.p1} ${e.p2}${opt}`);
  }
  if (auslassen.length > 0) zeilen.push(`; not written (the text cannot say it): ${auslassen.join(', ')}`);
  return zeilen;
}

/** The pattern (row) `muster` of the machine on `platz` as text. Throws BefehlFehler `maschine_fehlt` when the place holds no machine (a 409, never a 500). */
export function schreibeMusterText(p: Projekt, platz: number, muster: number): string {
  const e = maschineVon(p, platz);
  if (!e) return ab('maschine_fehlt', `place ${platz} holds no machine`);
  if (!Number.isInteger(muster) || muster < 1 || muster > MASCHINEN_ZELLEN) throw new Error(`muster: 1..${MASCHINEN_ZELLEN} expected`);
  const zellen = e.spuren.map((s) => s.mzellen?.[muster - 1] ?? null);
  const L = zellen.reduce((a, z) => Math.max(a, z?.laenge_beats ?? 0), 0) || 4;
  const arten = artenVon(e.m, e.spuren);
  const graphen = graphenVon(e.spuren);
  const zeilen = [`muster ${muster}  ${laengeTextTakt(L, 4)}`];
  zellen.forEach((z, i) => { if (z) zeilen.push(...schreibeSpur(i + 1, z, arten[i], L, bassProfilOderLowline(graphen[i], e.m.typ))); });
  return zeilen.join('\n') + '\n';
}
