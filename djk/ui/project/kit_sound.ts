// Set the static sound parameters of one pad (kit.json schema 2, 8E-4d): pitch, window, envelope, hold, choke group, key-follow range; and since W2-E the
// schema 3 keys of the rack (filter, drive, amp, pan, sends, loop; project/kit_schema3.ts).
// Only kit.json is rewritten (temp file plus rename); the audio files stay untouched. The kit is edited in place; a version a saved project names is
// frozen first (kit_rendition.ts) and the edit is one step of the undo stack (kit_history.ts).
// The schema follows the content (kitSchemaVon): schema 1 stays 1 until the first parameter is set, a schema 2 kit stays 2 after a pitch edit, 3 comes only
// with a schema 3 key; when the last key of a level is removed again the file goes back to the level below.
import fs from 'node:fs';
import path from 'node:path';
import { KIT_NAME } from './model.ts';
import { KitFehler, kitSchemaVon, pruefeKlangParameter, pruefeTasten, type VerwaltungsOpt } from './kit_storage.ts';
import { SCHEMA3_SCHLUESSEL } from './kit_schema3.ts';
import { brauchtKeineFassung, friereEin } from './kit_rendition.ts';
import { merkeSchritt, verwirfLetzten } from './kit_history.ts';
import { inReihe } from './kit_reihe.ts';
import { leseKit } from '../areas/proj/kits.ts';
import { kitsOrdnerVon } from './kit_storage.ts';
import { kitSchreibGrund } from '../sampler/bk_schutz.ts';
import { schreibeAtomar } from '../atomar.ts';

export const KIT_KLANG_RATE = 48000;
export type KlangEin = {
  name: string; pad: number; halbton?: number | null; start_ms?: number | null; ende_ms?: number | null; attack_ms?: number | null; release_ms?: number | null;
  halten?: boolean | null; choke?: number | null; tasten?: [number, number] | null;
} & { [schema3: string]: unknown };   // the schema 3 keys (SCHEMA3_SCHLUESSEL): a number, a bool or the ftype text; null removes the key
export type KlangErgebnis = { name: string; kopie: false; fassung: string | null; pad: number; schema: 1 | 2 | 3; klang: Record<string, unknown> };

const bad = (text: string): KitFehler => new KitFehler(400, 'argument_ungueltig', text);
const FELDER = ['halbton', 'start_ms', 'ende_ms', 'attack_ms', 'release_ms', 'halten', 'choke', 'tasten'] as const;

function finde(name: string, o: VerwaltungsOpt): { ordner: string; wurzel: string } {
  const wurzeln = { global: kitsOrdnerVon(o), projekt: o.projektOrdner ? path.join(o.projektOrdner, 'kits') : null };
  const erst = o.quelle ?? 'global', zweit = erst === 'global' ? 'projekt' : 'global';
  for (const q of o.quelle ? [erst] : [erst, zweit]) {
    const w = wurzeln[q];
    if (w !== null && leseKit(path.join(w, name)) !== null) return { ordner: path.join(w, name), wurzel: w };
  }
  if (o.quelle === 'projekt' && !o.projektOrdner) throw new KitFehler(409, 'kein_projekt');
  throw new KitFehler(404, 'kit_unbekannt');
}

/** `ohneSchritt`: the edit leaves no undo step of its own (a later value of one knob movement belongs to the step of its first value). */
export async function stelleKlangEin(d: KlangEin, o: VerwaltungsOpt, ohneSchritt = false): Promise<KlangErgebnis> {
  if (typeof d.name !== 'string' || !KIT_NAME.test(d.name)) throw new KitFehler(400, 'kit_name_ungueltig');
  if (!Number.isInteger(d.pad) || d.pad < 0 || d.pad > 127) throw bad('pad must be a note number from 0 to 127');
  if (![...FELDER, ...SCHEMA3_SCHLUESSEL].some((f) => (d as Record<string, unknown>)[f] !== undefined)) {
    throw bad(`give at least one of ${FELDER.join(', ')} or a schema 3 key (null removes a field)`);
  }
  const fund = finde(d.name, o);
  return inReihe(fund.ordner, () => aendereKlang(d, o, fund, ohneSchritt));
}

async function aendereKlang(d: KlangEin, o: VerwaltungsOpt, fund: { ordner: string; wurzel: string }, ohneSchritt: boolean): Promise<KlangErgebnis> {
  const num = (v: unknown, f: string): number | null | undefined => {
    if (v === undefined || v === null) return v as null | undefined;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(`${f} must be a number`);
    return v;
  };
  { const g = kitSchreibGrund(fund.wurzel); if (g !== null) throw new KitFehler(409, 'kit_ordner_fehlt', g); }
  const lies0 = JSON.parse(fs.readFileSync(path.join(fund.ordner, 'kit.json'), 'utf8')) as { klaenge?: { note: number }[] };
  if (!(lies0.klaenge ?? []).some((k) => k.note === d.pad)) throw new KitFehler(404, 'pad_unbekannt');

  brauchtKeineFassung(fund.ordner, d.name);
  const ziel = fund, name = d.name;
  let gemerkt = false;
  try {
    const jDatei = path.join(ziel.ordner, 'kit.json');
    const text = fs.readFileSync(jDatei, 'utf8');
    const j = JSON.parse(text) as { schema: number; klaenge: Record<string, unknown>[] };
    const kl = j.klaenge.find((k) => k.note === d.pad);
    if (!kl) throw new KitFehler(404, 'pad_unbekannt');
    const setze = (key: string, v: unknown): void => { if (v === null) delete kl[key]; else if (v !== undefined) kl[key] = v; };
    const ms = (v: number | null | undefined, f: string): number | null | undefined => {
      const n = num(v, f);
      return n === undefined || n === null ? n : Math.round(n * KIT_KLANG_RATE / 1000);
    };
    setze('halbton', num(d.halbton, 'halbton'));
    setze('start', ms(d.start_ms, 'start_ms'));
    setze('ende', ms(d.ende_ms, 'ende_ms'));
    setze('attack_ms', num(d.attack_ms, 'attack_ms'));
    setze('release_ms', num(d.release_ms, 'release_ms'));
    if (d.halten !== undefined && d.halten !== null && typeof d.halten !== 'boolean') throw bad('halten must be true or false');
    setze('halten', d.halten);
    if (d.choke !== undefined && d.choke !== null && !Number.isInteger(d.choke)) throw bad('choke must be an integer 0..255');
    setze('choke', d.choke);
    if (d.tasten !== undefined && d.tasten !== null && !(Array.isArray(d.tasten) && d.tasten.length === 2)) throw bad('tasten must be [lo, hi]');
    setze('tasten', d.tasten);
    for (const key of SCHEMA3_SCHLUESSEL) setze(key, d[key]);   // the type and the range are checked by pruefeKlangParameter below
    // the schema follows the content: a schema 3 key anywhere in the kit means 3, else a schema 2 key means 2, none means schema 1 again
    j.schema = kitSchemaVon(j as Parameters<typeof kitSchemaVon>[0]);
    const frames = kl.frames as number;
    const g = pruefeKlangParameter(kl, d.pad, frames, j.schema) ?? pruefeTasten(j.klaenge as { note: number; tasten?: unknown }[]);
    if (g !== null) throw bad(g);
    // keep the layout of the file (compact or indented, final newline) so that an undone edit is byte-equal to the original
    const rueck = JSON.stringify(j, null, text.includes('\n') ? 1 : undefined) + (text.endsWith('\n') ? '\n' : '');
    const fassung = await friereEin(d.name, fund, o);   // a version a saved project names is frozen first; the edit lands on the kit itself
    merkeSchritt(ziel.ordner); gemerkt = true;
    schreibeAtomar(jDatei, rueck, { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true });
    if (ohneSchritt) verwirfLetzten(ziel.ordner);
    return { name, kopie: false, fassung, pad: d.pad, schema: j.schema as 1 | 2 | 3, klang: kl };
  } catch (e) {
    if (gemerkt) verwirfLetzten(ziel.ordner);
    throw e;
  }
}
