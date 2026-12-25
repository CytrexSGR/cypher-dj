// The step models of the hand controllers (Launchpad grid, Launchkey key entry): one adapter per kind of unit, so the routes of machine_rawline_hand.ts
// work the same for every machine that has steps. An adapter reads the cell of a pattern into the common step view {an, ton, okt, acc, slide} and turns ONE
// press into the commands that write it; it uses the step model of the full view of that unit (public/maschine/*.js), so a press means what the same
// press means in the housing.
//
//   rawline, lowline  the bass voices: note or rest, accent, slide (both points on the latched knobs k25 / k26), octave step, pitch. One whole-cell write.
//   rb                an RB-338 unit (also a 303 unit of a free box): gate note or rest, accent, slide, octave step (normal, up, down), pitch = key + octave
//                     of the step. One whole-cell write, like the unit does. A tied step (`halten`) reads as a rest; a press on it makes it a note.
//   takt              a TAKT-16 track (also every other track of a free box): a trig is a note of the step. `an` adds or removes the trig, `ton` sets its pitch
//                     (the NOTE field of the housing, 0..127, the default of a new trig is 60 = c3), `acc` toggles a loud trig (velocity 127 against 100).
//                     Slide and octave do not exist on a TAKT trig (refused `art_nicht_unterstuetzt`). Notes are written as a diff (like the housing's trig
//                     edit), so a take that records at the same time is not overwritten. A cell with a euclid row generates its trigs: refused `euklid_an`.
// `arten` of a model names the presses it understands; a bridge draws only those rows.
import type { Spur } from '../../project/model.ts';
import { ProjFehler } from '../proj/session.ts';
import * as rawline from '../../public/maschine/rawline.js';
import * as lowline from '../../public/maschine/lowline.js';
import * as rb from '../../public/maschine/rb_schritte.js';
import * as takt from '../../public/maschine/bar_model.js';
import { euklidSchluessel } from '../../public/maschine/bar_euklid.js';
import { laufSchritt } from '../../public/maschine/model.js';
import { schrittBeats, zellSchritte } from '../../public/maschine/schritt_grid.js';

export type Art = 'an' | 'acc' | 'slide' | 'okt' | 'ton';
export interface Sicht { an: boolean; ton: number; okt: number; acc: 0 | 1; slide: 0 | 1 }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Zelle = any;
export type Befehle = Record<string, unknown>[];
export interface SchrittModell {
  /** Which model: the key of MODELLE. */
  readonly name: 'rawline' | 'lowline' | 'rb' | 'takt';
  /** The presses this unit understands. */
  readonly arten: readonly Art[];
  laenge(zelle: Zelle | null): number;
  lesen(zelle: Zelle | null, l: number): Sicht[];
  /** The step the playing pass is at (0-based) or null. */
  laeufer(st: { muster: number; ab_beat: number }, zelle: Zelle, beat: number | null): number | null;
  /** One press on step `schritt` (1-based): the commands to run (empty: nothing changes) and the step as it is afterwards. */
  aendere(a: { spur: Spur; slot: number; zelle: Zelle | null; l: number; schritt: number; art: Art; ton?: number; vorgabeTon?: number }):
    { befehle: Befehle; jetzt: Sicht };
}

const klemme = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Fold a pitch by whole octaves into lo..hi (the key stays, only the octave moves; clamping would change the key). */
export function oktavFalten(x: number, lo: number, hi: number): number {
  let t = x;
  while (t > hi) t -= 12;
  while (t < lo) t += 12;
  return t;
}

/** The octave of a step cycles normal, up, down, normal (a step further than one octave from normal goes back to normal first). Pitch stays 0..127. */
export function oktWeiter(ton: number): number {
  const o = tonOkt(ton);
  const ziel = o === 0 ? 1 : o === 1 ? -1 : 0;
  const neu = ton + 12 * (ziel - o);
  return neu < 0 || neu > 127 ? ton : neu;
}
const { tonOkt } = rawline;   // the octave of a pitch counts from 36 in both bass housings (the pitch of a new note without a note before it)

// ---------- RAWLINE, LOWLINE ----------
interface BassSchritt { an: boolean; ton: number; gate: number; acc: number; slide: number }
const bassSicht = (s: BassSchritt): Sicht => ({ an: s.an, ton: s.ton, okt: tonOkt(s.ton), acc: s.acc ? 1 : 0, slide: s.slide ? 1 : 0 });
function bassModell(name: 'rawline' | 'lowline', m: typeof rawline | typeof lowline): SchrittModell {
  return {
    name, arten: ['an', 'acc', 'slide', 'okt', 'ton'],
    laenge: (z) => m.zellenLaenge(z ?? undefined) as number,
    lesen: (z, l) => (m.schritteAusZelle(z ?? undefined, l) as BassSchritt[]).map(bassSicht),
    laeufer: (st, z, beat) => m.laeuferSchritt(st, z, beat) as number | null,
    aendere({ spur, slot, zelle, l, schritt, art, ton }) {
      const alt = m.schritteAusZelle(zelle ?? undefined, l) as BassSchritt[], cur = alt[schritt - 1];
      let aenderung: Partial<BassSchritt> | null;
      if (art === 'an') aenderung = { an: !cur.an };
      else if (art === 'ton') aenderung = { an: true, ton };
      else if (!cur.an) aenderung = null;   // accent, slide and octave belong to a note: a rest has none
      else if (art === 'okt') aenderung = { ton: oktWeiter(cur.ton) };
      else aenderung = { [art]: cur[art as 'acc' | 'slide'] ? 0 : 1 };
      if (aenderung === null) return { befehle: [], jetzt: bassSicht(cur) };
      const neu = m.setzeSchritt(alt, schritt - 1, aenderung) as BassSchritt[];
      const z = m.zelleAusSchritten(neu, zelle ?? undefined, { name: `P${slot}`, farbe: slot - 1 });
      return { befehle: [{ befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot, zelle: z }], jetzt: bassSicht(neu[schritt - 1]) };
    },
  };
}

// ---------- RB-338 ----------
interface RbSchritt { gate: 'pause' | 'note' | 'halten'; taste: number; oktave: number; akzent: boolean; slide: boolean }
const rbSicht = (s: RbSchritt): Sicht => ({ an: s.gate === 'note', ton: rb.RB_BASIS + 12 * s.oktave + s.taste, okt: klemme(s.oktave, -1, 1), acc: s.akzent ? 1 : 0, slide: s.slide ? 1 : 0 });
const RB_MAX = 64;   // the longest cell the unit shows (rb_unit.js)
const RB_TON_MIN = rb.RB_BASIS - 12, RB_TON_MAX = rb.RB_BASIS + 35;   // octave -1 .. 2, key 0..11: what the unit shows without the "outside" mark
const rbModell: SchrittModell = {
  name: 'rb', arten: ['an', 'acc', 'slide', 'okt', 'ton'],
  laenge: (z) => Math.min(RB_MAX, Math.max(2, Math.round((z?.laenge_beats ?? 4) / schrittBeats(z)))),
  lesen: (z, l) => (rb.schritteAusZelle(z ?? undefined, l) as RbSchritt[]).map(rbSicht),
  laeufer: (st, z, beat) => laufSchritt(st, z, beat) as number | null,
  aendere({ spur, slot, zelle, l, schritt, art, ton }) {
    const alt = rb.schritteAusZelle(zelle ?? undefined, l) as RbSchritt[], cur = alt[schritt - 1];
    let aenderung: Partial<RbSchritt> | null;
    if (art === 'an') aenderung = { gate: cur.gate === 'note' ? 'pause' : 'note' };
    else if (art === 'ton') {
      const rel = oktavFalten(ton as number, RB_TON_MIN, RB_TON_MAX) - rb.RB_BASIS, oktave = Math.floor(rel / 12);
      aenderung = { gate: 'note', oktave, taste: rel - 12 * oktave };
    } else if (cur.gate !== 'note') aenderung = null;
    else if (art === 'okt') aenderung = { oktave: cur.oktave === 0 ? 1 : cur.oktave === 1 ? -1 : 0 };
    else aenderung = art === 'acc' ? { akzent: !cur.akzent } : { slide: !cur.slide };
    if (aenderung === null) return { befehle: [], jetzt: rbSicht(cur) };
    const neu = rb.setzeSchritt(alt, schritt - 1, aenderung) as RbSchritt[];
    const z = rb.zelleAusSchritten(neu, zelle ?? undefined, { name: `P${slot}`, farbe: slot - 1 });
    return { befehle: [{ befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot, zelle: z }], jetzt: rbSicht(neu[schritt - 1]) };
  },
};

// ---------- TAKT-16 ----------
interface Trig { ton: number; vel: number; laenge: number; note: Record<string, unknown> & { id?: string } }
const TAKT_ZELLE = (slot: number) => ({ name: `P${slot}`, farbe: slot - 1, art: 'midi', laenge_beats: 4, noten: [] as unknown[] });   // what the housing starts an empty slot with
const TAKT_LAUT = 127, TAKT_NORMAL = 100;
const taktSicht = (t: Trig | null): Sicht => ({ an: t !== null, ton: t?.ton ?? takt.TRIG_VORGABE.ton, okt: 0, acc: t && t.vel >= TAKT_LAUT ? 1 : 0, slide: 0 });
const taktModell: SchrittModell = {
  name: 'takt', arten: ['an', 'acc', 'ton'],
  laenge: (z) => zellSchritte(z, 128) as number,
  lesen: (z, l) => (takt.trigsAusZelle(z ?? undefined, l) as (Trig | null)[]).map(taktSicht),
  laeufer: (st, z, beat) => laufSchritt(st, z, beat) as number | null,
  aendere({ spur, slot, zelle, l, schritt, art, ton, vorgabeTon }) {
    if (art === 'okt' || art === 'slide') throw new ProjFehler(409, 'art_nicht_unterstuetzt', { text: `a TAKT trig has no ${art}` });
    const z = zelle ?? TAKT_ZELLE(slot);
    if (euklidSchluessel(z) !== null) throw new ProjFehler(409, 'euklid_an', { text: 'euclid is on for this track: switch it off to edit trigs' });
    const i = schritt - 1, trig = (takt.trigsAusZelle(z, l) as (Trig | null)[])[i];
    const sb = schrittBeats(z);
    const neu = { beat: i * sb, ...takt.trigVorgabe(z), ...(vorgabeTon === undefined ? {} : { ton: vorgabeTon }) };
    // the commands: a trig that goes is removed, a trig that changes is replaced by the same note with the new field (the id is new), a new trig is added
    const setze = (felder: Record<string, unknown>): { befehle: Befehle; jetzt: Sicht } => {
      const basis = trig ? { ...trig.note } : neu;
      delete (basis as { id?: string }).id;
      const note = { ...basis, ...felder };
      const jetzt = taktSicht({ ton: note.ton as number, vel: note.vel as number, laenge: note.laenge as number, note });
      if (!zelle) return { befehle: [{ befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot, zelle: { ...z, noten: [note] } }], jetzt };
      return { befehle: [{ befehl: 'maschine_noten_setzen', spur_id: spur.id, slot, weg: trig?.note.id ? [trig.note.id] : [], dazu: [note] }], jetzt };
    };
    if (art === 'an') {
      if (!trig) return setze({});
      const weg = (zelle?.noten ?? []).filter((n: { beat: number; id: string }) => n.beat >= i * sb - 1e-9 && n.beat < (i + 1) * sb - 1e-9).map((n: { id: string }) => n.id);
      return { befehle: weg.length ? [{ befehl: 'maschine_noten_setzen', spur_id: spur.id, slot, weg, dazu: [] }] : [], jetzt: taktSicht(null) };
    }
    if (art === 'ton') {
      if (trig && trig.ton === ton) return { befehle: [], jetzt: taktSicht(trig) };
      return setze({ ton: klemme(ton as number, 0, 127) });
    }
    if (!trig) return { befehle: [], jetzt: taktSicht(null) };   // accent belongs to a trig
    return setze({ vel: trig.vel >= TAKT_LAUT ? TAKT_NORMAL : TAKT_LAUT });
  },
};

const BASS = { rawline: bassModell('rawline', rawline), lowline: bassModell('lowline', lowline) };
export const MODELLE = { rawline: BASS.rawline, lowline: BASS.lowline, rb: rbModell, takt: taktModell } as const;

/** The step model of a unit, or null when its machine type has none. A free box mixes units: an RB-338 track is a 303 unit, every other track a TAKT track. */
export function modellFuer(typ: string, spur?: Pick<Spur, 'geraet'>): SchrittModell | null {
  if (typ === 'rawline') return MODELLE.rawline;
  if (typ === 'lowline') return MODELLE.lowline;
  if (typ === 'rb338') return MODELLE.rb;
  if (typ === 'takt16') return MODELLE.takt;
  if (typ === 'frei') return spur?.geraet?.art === 'intern' && spur.geraet.name === 'rb338' ? MODELLE.rb : MODELLE.takt;
  return null;
}
/** The machine types that have a step model (the cross-machine test reads this list). */
export const SCHRITT_TYPEN = ['rawline', 'lowline', 'rb338', 'takt16', 'frei'] as const;
