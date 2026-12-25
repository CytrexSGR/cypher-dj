// strudel-clip: the events of a Strudel pattern (generator/src/pattern_ereignisse.mjs) become the notes and envelopes of a MIDI clip on a given track.
// Pure: no Strudel, no file except the mapping table, no clock. The command clip_aus_muster (commands.ts) calls it; the Strudel side runs in a child process
// (areas/proj/pattern_run.ts). Spec: docs/superpowers/specs/2026-11-10-strudel-clip.md.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { HK_BEREICH, hkZielErlaubt, type Huellkurve } from './envelope.ts';
import { rbNorm } from './rb_mapping.ts';
import { MAX_LANE_PUNKTE, type MidiClip, type Spur } from './model.ts';
import type { Punkt } from './lane.ts';

// --- what the Strudel side delivers -------------------------------------------------------------------------------------------------
export interface MusterEreignis { beat: number; laenge: number; ton: number | null; werte: Record<string, number | string | boolean> }
export interface MusterErgebnis {
  ok: true; takte: number; laenge_beats: number; loop_beats: number | null; periode_takte: number | null;
  ereignisse: MusterEreignis[]; stetig: string[]; komplex: string[]; hinweise: string[];
}
export interface MusterFehlschlag { ok: false; grund: string; fehler: string }
/** Takes the events a track does not play out of an evaluation before the notes are made. */
export type EreignisSieb = (ereignisse: readonly MusterEreignis[]) => MusterEreignis[];
export interface KitKlang { note: number; name: string; tasten?: [number, number] }

// --- the mapping table (muster_zuordnung.json) --------------------------------------------------------------------------------------
export type Umrechnung =
  | { art: 'rb_norm'; parameter: string }
  | { art: 'linear'; von: [number, number]; nach: [number, number] }
  | { art: 'gain_db'; min_db: number }
  | { art: 'log'; min: number; max: number };
// basis_start: the base of an untouched knob (the graph's start position); absent = the track's value
export interface Zuordnung { ziel: string; umrechnung: Umrechnung; basis?: 'spur'; basis_ziel?: string; basis_start?: number; nur_stetig?: boolean;
  /** A note for the answer when the target was chosen among several candidates (a role on several knobs). */ hinweis?: string }
// The resolver of a track (project/pattern_targets.ts): a target, a refusal with its reason, or undefined = the table row
export type ZielAblehnung = { grund: 'kein_filter' | 'kein_send' | 'kein_knopf'; text: string };
/** `strict` is off: without strictNullChecks the `in` check does not narrow the other branch, so the refusal is told apart by a type guard. */
export const istZielAblehnung = (w: Zuordnung | ZielAblehnung | undefined): w is ZielAblehnung => w !== undefined && 'grund' in w;
export type MusterZiele = (feld: string) => Zuordnung | ZielAblehnung | undefined;
export interface Tabelle { schema: 1; felder: Record<string, Zuordnung> }

let tabelleGeladen: Tabelle | null = null;
export function ladeZuordnung(): Tabelle {
  if (!tabelleGeladen) tabelleGeladen = JSON.parse(fs.readFileSync(new URL('./muster_zuordnung.json', import.meta.url), 'utf8')) as Tabelle;
  return tabelleGeladen;
}

// --- result -----------------------------------------------------------------------------------------------------------------------------
export interface MusterNote { beat: number; laenge: number; ton: number; vel: number }
export type OhneZielGrund = 'kein_filter' | 'kein_send' | 'kein_knopf' | 'kein_kit_parameter';
export interface MusterClip {
  noten: MusterNote[]; huellkurven: Huellkurve[]; ohne_ziel: string[]; hinweise: string[];
  ohne_ziel_gruende?: Record<string, OhneZielGrund>;   // only the fields of ohne_ziel that have a reason
}
export interface MusterAblehnung { grund: string; text: string }

const KIT_FELDER = new Set(['begin', 'end', 'speed', 'cut', 'unit', 'attack', 'release']);
const MIN_LAENGE = 1 / 64;
const runde6 = (x: number): number => Math.round(x * 1e6) / 1e6;
const klemme = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function umrechnen(u: Umrechnung, v: number): number {
  if (u.art === 'rb_norm') return rbNorm(u.parameter, v);
  if (u.art === 'linear') {
    const [a, b] = u.von, [c, d] = u.nach;
    return klemme(c + ((v - a) / (b - a)) * (d - c), Math.min(c, d), Math.max(c, d));
  }
  if (u.art === 'log') return Math.log(klemme(v, u.min, u.max) / u.min) / Math.log(u.max / u.min);
  return v <= 0 ? u.min_db : Math.max(u.min_db, 20 * Math.log10(v));
}

// The names of a kit as Strudel writes them: bank ("bd") and number inside the bank; n runs in the ring of the bank like in the erzeuger (kit.mjs noteFuer).
function kitBaenke(klaenge: readonly KitKlang[]): Map<string, KitKlang[]> {
  const baenke = new Map<string, KitKlang[]>();
  for (const k of klaenge) {
    const s = k.name.split(':')[0];
    baenke.set(s, [...(baenke.get(s) ?? []), k]);
  }
  for (const l of baenke.values()) l.sort((a, b) => Number(a.name.split(':')[1] ?? 0) - Number(b.name.split(':')[1] ?? 0));
  return baenke;
}
const baenkeText = (b: Map<string, KitKlang[]>): string =>
  [...b.entries()].sort(([x], [y]) => (x < y ? -1 : 1)).map(([s, l]) => (l.length === 1 ? s : `${s}:0-${l.length - 1}`)).join(', ');

/** what the track is: a kit (klaenge given) or a pitched instrument */
export function wendeMusterAn(erg: MusterErgebnis, spur: Spur, klaenge: readonly KitKlang[] | null, kitName: string | null,
  basisWert: (ziel: string) => number, tabelle: Tabelle = ladeZuordnung(), ziele?: MusterZiele): MusterClip | MusterAblehnung {
  const hinweise = [...erg.hinweise];
  const ohne = new Set<string>(erg.komplex);
  const kit = klaenge !== null;
  const stetig = new Set(erg.stetig);
  const quellEnde = erg.loop_beats ?? erg.laenge_beats;

  // which Strudel fields the notes consume; the rest goes through the table or into ohne_ziel
  // On a kit track the per-note sample settings (begin, end, speed, cut, unit, attack, release) play only on live streams: they are
  // refused with a reason, not mapped (P3-kit T3). note/freq become the key of a sound with `tasten`.
  const verbraucht = new Set<string>(kit ? ['s', 'n', 'velocity', 'gain', 'clip', 'note', 'freq'] : ['note', 'n', 'freq', 'velocity', 'gain', 'clip']);
  const gainAlsKurve = stetig.has('gain') && tabelle.felder.gain !== undefined && tabelle.felder.gain.nur_stetig === true;
  if (gainAlsKurve) verbraucht.delete('gain');

  const gruende: Record<string, OhneZielGrund> = {};
  const noten: MusterNote[] = [];
  let verworfen = 0;
  if (kit) {
    const baenke = kitBaenke(klaenge!);
    const fehlend = new Set<string>();
    for (const e of erg.ereignisse) {
      const s = e.werte.s;
      if (typeof s !== 'string') {
        return {
          grund: 'muster_ziel_passt_nicht',
          text: `kit track ${kitName ?? ''}: the pattern has events without a sound name `
            + '(use s("bd hh") on a kit track; note() and n() alone have nothing to play)',
        };
      }
      if (!baenke.has(s)) fehlend.add(s);
    }
    if (fehlend.size) {
      const namen = [...fehlend].map((x) => `"${x}"`).join(', ');
      return {
        grund: 'klang_unbekannt',
        text: `sound ${namen} is not in kit ${kitName}; the kit has: ${baenkeText(baenke)} (write bd, or bd:2 for the third of the bank)`,
      };
    }
    for (const e of erg.ereignisse) {
      const bank = baenke.get(e.werte.s as string)!;
      const n = Math.max(0, Math.floor(Number(e.werte.n ?? 0)) || 0) % bank.length;
      const klang = bank[n];
      // like the erzeuger on a kit target (planner.mjs)
      const g = !gainAlsKurve && zahl(e.werte.gain) ? e.werte.gain : zahl(e.werte.velocity) ? e.werte.velocity : 1;
      let ton = klang.note;
      const mitNote = e.ton !== null && (e.werte.note !== undefined || e.werte.freq !== undefined);
      if (mitNote) {
        // note c3 (MIDI 48) is 12 semitones above the sound's own pitch (36); with `tasten` that is the key (note + 12) of the sound's range
        if (klang.tasten) {
          const t = klang.note + (e.ton! - 36);
          if (t < klang.tasten[0] || t > klang.tasten[1]) {
            return {
              grund: 'klang_ausserhalb_tasten',
              text: `sound ${klang.name} of kit ${kitName ?? ''} plays the keys ${klang.tasten[0]}..${klang.tasten[1]}; `
                + `the note ${e.ton} asks for the key ${t}. `
                + 'Write a note inside that range, or widen tasten (kits klang_einstellen)',
            };
          }
          ton = t;
        } else {
          for (const f of ['note', 'freq']) if (e.werte[f] !== undefined) { ohne.add(f); gruende[f] = 'kein_kit_parameter'; }
        }
      }
      noten.push({ beat: e.beat, laenge: e.laenge * (zahl(e.werte.clip) ? e.werte.clip : 1), ton, vel: g });
    }
  } else {
    for (const e of erg.ereignisse) {
      if (e.ton === null) {
        if (typeof e.werte.s === 'string' && e.werte.note === undefined && e.werte.freq === undefined) {
          return {
            grund: 'muster_ziel_passt_nicht',
            text: `the pattern plays sounds (s("${e.werte.s}")) without notes; an instrument track needs note(...) or `
              + 'n(...).scale(...), or put the pattern on a kit track',
          };
        }
        verworfen += 1;
        continue;
      }
      // like the studio's MIDI path (Strudel midi.mjs): velocity (0.9) times gain
      const v = zahl(e.werte.velocity) ? e.werte.velocity : 0.9;
      const g = !gainAlsKurve && zahl(e.werte.gain) ? e.werte.gain : 1;
      noten.push({ beat: e.beat, laenge: e.laenge * (zahl(e.werte.clip) ? e.werte.clip : 1), ton: e.ton, vel: v * g });
    }
  }
  if (verworfen) hinweise.push(`${verworfen} event(s) dropped: no MIDI note 0..127`);
  for (const n of noten) {
    n.vel = klemme(Math.round(n.vel * 127), 1, 127);
    n.laenge = runde6(Math.max(MIN_LAENGE, Math.min(n.laenge, quellEnde - n.beat)));
  }

  // envelopes: every numeric field the notes do not consume
  const felder = new Set<string>();
  for (const e of erg.ereignisse) for (const k of Object.keys(e.werte)) if (!verbraucht.has(k)) felder.add(k);
  const huellkurven: Huellkurve[] = [];
  const belegt = new Set<string>();
  // in the order the fields first appear in the text, like the live stream (feldParameter): of two names for one knob the first one wins
  for (const feld of felder) {
    if (kit && KIT_FELDER.has(feld)) { ohne.add(feld); gruende[feld] = 'kein_kit_parameter'; continue; }
    const wahl = ziele?.(feld);
    if (istZielAblehnung(wahl)) { ohne.add(feld); gruende[feld] = wahl.grund; hinweise.push(wahl.text); continue; }
    const z = wahl ?? tabelle.felder[feld];
    if (!z || (z.nur_stetig && !stetig.has(feld))) { ohne.add(feld); continue; }
    if (!hkZielErlaubt(z.ziel, { art: 'midi', laenge_beats: erg.laenge_beats }, spur)) {
      ohne.add(feld);
      hinweise.push(`${feld} has the target ${z.ziel}, which this track does not have (modular graph tracks and Surge tracks only)`);
      continue;
    }
    if (belegt.has(z.ziel)) { ohne.add(feld); hinweise.push(`${feld}: the target ${z.ziel} is already taken by another field`); continue; }
    const basis = z.basis === 'spur' ? (z.basis_start ?? basisWert(z.basis_ziel ?? z.ziel)) : 0;
    const { min, max } = HK_BEREICH(z.ziel);
    const punkte: Punkt[] = [];
    let konflikte = 0;
    for (const e of erg.ereignisse) {
      const w = e.werte[feld];
      if (w === undefined) continue;
      if (!zahl(w)) { ohne.add(feld); punkte.length = 0; break; }
      const wert = runde6(klemme(umrechnen(z.umrechnung, w) - basis, min, max));
      const letzter = punkte[punkte.length - 1];
      if (letzter && letzter.beat === e.beat) { if (letzter.wert !== wert) konflikte += 1; continue; }
      punkte.push(stetig.has(feld) || punkte.length === 0 ? { beat: e.beat, wert } : { beat: e.beat, wert, form: 'sprung' });
    }
    if (konflikte) hinweise.push(`${feld}: ${konflikte} event(s) share a beat with a different value, the first value is kept`);
    if (!punkte.length) { ohne.add(feld); continue; }
    if (punkte.length > MAX_LANE_PUNKTE) return { grund: 'zu_gross', text: `${feld}: ${punkte.length} envelope points, at most ${MAX_LANE_PUNKTE}` };
    belegt.add(z.ziel);
    if (z.hinweis) hinweise.push(z.hinweis);
    huellkurven.push({ ziel: z.ziel, punkte });
  }
  const ohneZiel = [...ohne].sort();
  const gruendeJetzt = Object.fromEntries(Object.entries(gruende).filter(([f]) => ohne.has(f)));
  return { noten, huellkurven, ohne_ziel: ohneZiel, hinweise, ...(Object.keys(gruendeJetzt).length ? { ohne_ziel_gruende: gruendeJetzt } : {}) };
}

// --- hand work -----------------------------------------------------------------------------------------------------------------------------
const kanon = (x: unknown): unknown => {
  if (Array.isArray(x)) return x.map(kanon);
  if (x !== null && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, kanon((x as Record<string, unknown>)[k])]));
  return x;
};
// The note fields a pattern never writes, so any of them is hand work. They count only where set: a fingerprint stored without them stays valid.
const HAND_FELDER = ['chance', 'wdh', 'versatz', 'bed', 'retrig', 'schleife'] as const;
/** Fingerprint of what a clip plays and automates (notes without their ids, envelopes): stored when a pattern makes the clip, compared before the next run. */
export function musterAbdruck(clip: Pick<MidiClip, 'noten' | 'huellkurven'>): string {
  const noten = clip.noten.map((n) => {
    const hand = HAND_FELDER.filter((k) => n[k] !== undefined).map((k) => [k, kanon(n[k])]);
    return [n.beat, n.laenge, n.ton, n.vel, ...(hand.length ? [hand] : [])];
  }).sort((a, b) => (a[0] as number) - (b[0] as number) || (a[2] as number) - (b[2] as number) || (a[1] as number) - (b[1] as number)
    || (a[3] as number) - (b[3] as number) || (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return createHash('sha256').update(JSON.stringify([noten, kanon(clip.huellkurven ?? [])])).digest('hex').slice(0, 32);
}
