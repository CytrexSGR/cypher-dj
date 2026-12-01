// Set the static sound parameters of one pad (kit.json schema 2, 8E-4d): pitch, window, envelope, hold, choke group, key-follow range.
// Only kit.json is rewritten (temp file plus rename); the audio files stay untouched. A kit that a project names is copied first (like kit_pad.ts).
// Schema 1 stays schema 1 until the first parameter is set; when the last one is removed again the file goes back to schema 1.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_NAME } from './model.ts';
import { KitFehler, SCHEMA2_SCHLUESSEL, kitBenutzer, kopiereKit, pruefeKlangParameter, pruefeTasten, type VerwaltungsOpt } from './kit_storage.ts';
import { leseKit } from '../areas/proj/kits.ts';
import { kitsOrdnerVon } from './kit_storage.ts';
import { kitSchreibGrund } from '../sampler/bk_schutz.ts';

export const KIT_KLANG_RATE = 48000;
export type KlangEin = {
  name: string; pad: number; halbton?: number | null; start_ms?: number | null; ende_ms?: number | null; attack_ms?: number | null; release_ms?: number | null;
  halten?: boolean | null; choke?: number | null; tasten?: [number, number] | null;
};
export type KlangErgebnis = { name: string; kopie: boolean; pad: number; schema: 1 | 2; klang: Record<string, unknown> };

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

export async function stelleKlangEin(d: KlangEin, o: VerwaltungsOpt): Promise<KlangErgebnis> {
  if (typeof d.name !== 'string' || !KIT_NAME.test(d.name)) throw new KitFehler(400, 'kit_name_ungueltig');
  if (!Number.isInteger(d.pad) || d.pad < 0 || d.pad > 127) throw bad('pad must be a note number from 0 to 127');
  if (!FELDER.some((f) => (d as Record<string, unknown>)[f] !== undefined)) throw bad(`give at least one of ${FELDER.join(', ')} (null removes a field)`);
  const num = (v: unknown, f: string): number | null | undefined => {
    if (v === undefined || v === null) return v as null | undefined;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(`${f} must be a number`);
    return v;
  };
  const fund = finde(d.name, o);
  { const g = kitSchreibGrund(fund.wurzel); if (g !== null) throw new KitFehler(409, 'kit_ordner_fehlt', g); }
  const lies0 = JSON.parse(fs.readFileSync(path.join(fund.ordner, 'kit.json'), 'utf8')) as { klaenge?: { note: number }[] };
  if (!(lies0.klaenge ?? []).some((k) => k.note === d.pad)) throw new KitFehler(404, 'pad_unbekannt');

  let ziel = fund, name = d.name, kopie = false;
  if (o.projekteWurzel && kitBenutzer(d.name, o.projekteWurzel).length > 0) {
    const k = await kopiereKit(d.name, null, o);
    name = k.name; kopie = true;
    ziel = { ordner: path.join(fund.wurzel, k.name), wurzel: fund.wurzel };
  }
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
    // the schema follows the content: any parameter anywhere in the kit means schema 2, none means schema 1 again
    const braucht = j.klaenge.some((k) => SCHEMA2_SCHLUESSEL.some((key) => Object.hasOwn(k, key)));
    j.schema = braucht ? 2 : 1;
    const frames = kl.frames as number;
    const g = pruefeKlangParameter(kl, d.pad, frames, j.schema) ?? pruefeTasten(j.klaenge as { note: number; tasten?: unknown }[]);
    if (g !== null) throw bad(g);
    // keep the layout of the file (compact or indented, final newline) so that an undone edit is byte-equal to the original
    const rueck = JSON.stringify(j, null, text.includes('\n') ? 1 : undefined) + (text.endsWith('\n') ? '\n' : '');
    const tmp = `${jDatei}.${crypto.randomBytes(5).toString('hex')}.tmp`;
    try { fs.writeFileSync(tmp, rueck); fs.renameSync(tmp, jDatei); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    return { name, kopie, pad: d.pad, schema: j.schema as 1 | 2, klang: kl };
  } catch (e) {
    if (kopie) fs.rmSync(ziel.ordner, { recursive: true, force: true });
    throw e;
  }
}
