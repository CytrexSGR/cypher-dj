// POST /rack/pad_setzen (drum rack, W1-C): a decoded sound onto a note of a kit. The kit is edited in place: the sound goes in as a new file
// `<note>-e<hex>.f32`, kit.json names it, the file it replaces goes to the kit bin; a version a saved project names is frozen first (kit_rendition.ts) and
// the edit is one step of the undo stack of the kit (kit_history.ts). The generator reloads the kit when kit.json changes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../../atomar.ts';
import { KIT_MAX_BYTES, KitFehler, braucheFreienPlatz, kitSchemaVon, type VerwaltungsOpt } from '../../project/kit_storage.ts';
import { brauchtKeineFassung, friereEin } from '../../project/kit_rendition.ts';
import { merkeSchritt, parkeDatei, verwirfLetzten } from '../../project/kit_history.ts';
import { inReihe } from '../../project/kit_reihe.ts';
import { AUSBLENDE_FRAMES, BANK, KLANG_MAX_FRAMES, baender, bankAusText, bankVorschlag } from '../../sampler/kit.ts';
import { kitSchreibGrund } from '../../sampler/bk_schutz.ts';
import { liesRohKit, type RohKlang, type Teil } from './part.ts';

/** `neutral`: a recording, which must sound as it was heard: the pad settings of the replaced sound do not carry over. */
export type SetzeAuftrag = { teil: Teil; lokal: number; daten: Float32Array; quelle: string; bank?: string; neutral?: boolean };

// the sound with the 5 ms end fade the sampler gives every kit sound (sampler/kit.ts klangDaten), as raw stereo float32
function mitAusblendung(daten: Float32Array): Buffer {
  const n = daten.length >> 1, aus = new Float32Array(daten);
  const a = Math.min(AUSBLENDE_FRAMES, Math.floor(n / 2));
  for (let j = 0; j < a; j++) {
    const g = (a - 1 - j) / a, f = n - a + j;
    for (const i of [2 * f, 2 * f + 1]) { const w = aus[i] * g; aus[i] = w === 0 ? 0 : w; }   // 0, never -0
  }
  return Buffer.from(aus.buffer, aus.byteOffset, aus.byteLength);
}

export const setzePad = (a: SetzeAuftrag, o: VerwaltungsOpt): Promise<{ name: string; fassung: string | null }> => inReihe(a.teil.ordner, () => schreibePad(a, o));

async function schreibePad(a: SetzeAuftrag, o: VerwaltungsOpt): Promise<{ name: string; fassung: string | null }> {
  const frames = a.daten.length >> 1, ordner = a.teil.ordner, wurzel = path.dirname(ordner), kit = a.teil.kit;
  if (frames < 1) throw new KitFehler(422, 'quelle_unlesbar', 'the file holds no audio');
  if (frames > KLANG_MAX_FRAMES) throw new KitFehler(422, 'ausserhalb_bereich', 'a kit sound is at most 60 s long');
  { const g = kitSchreibGrund(wurzel); if (g !== null) throw new KitFehler(409, 'kit_ordner_fehlt', g); }
  brauchtKeineFassung(ordner, kit);
  const jDatei = path.join(ordner, 'kit.json');
  const text = fs.readFileSync(jDatei, 'utf8');
  const j = JSON.parse(text) as { schema: number; klaenge: RohKlang[] };
  const alt = j.klaenge.find((k) => k.note === a.lokal);
  if (!alt && j.klaenge.length >= 128) throw new KitFehler(409, 'kit_voll', `kit ${kit} holds 128 sounds; replace one instead`);
  const abgedeckt = j.klaenge.find((k) => k.note !== a.lokal && Array.isArray(k.tasten) && a.lokal >= (k.tasten as number[])[0] && a.lokal <= (k.tasten as number[])[1]);
  if (abgedeckt) throw new KitFehler(409, 'kit_fremd', `the note ${a.lokal} lies in the key range of ${abgedeckt.name}`);
  const bytes = j.klaenge.reduce((s, k) => s + (k.note === a.lokal ? 0 : k.frames * 8), 0) + frames * 8;
  if (bytes > KIT_MAX_BYTES) throw new KitFehler(422, 'ausserhalb_bereich', 'the kit would hold more than 256 MiB');
  braucheFreienPlatz(wurzel, frames * 8);
  // a replaced pad keeps its name (and its schema 2 settings, except the window: start and ende count frames of the old audio) unless a bank is given
  let name = alt?.name;
  if (name === undefined || a.bank !== undefined) {
    const bank = a.bank !== undefined && BANK.test(a.bank) ? a.bank : a.bank !== undefined ? bankAusText(a.bank, 'perc') : bankVorschlag(baender(a.daten, 0, Math.min(frames, 4800)));
    const belegt = new Set(j.klaenge.filter((k) => k.note !== a.lokal).map((k) => k.name));
    let n = 0;
    while (belegt.has(`${bank}:${n}`)) n++;
    name = `${bank}:${n}`;
  }
  const fassung = await friereEin(kit, { ordner, wurzel }, o);
  const datei = `${a.lokal}-e${crypto.randomBytes(3).toString('hex')}.f32`;
  merkeSchritt(ordner, alt ? [alt.datei] : []);
  let geschrieben = false;
  try {
    const tmp = path.join(ordner, `.${datei}.tmp`);
    try { await fs.promises.writeFile(tmp, mitAusblendung(a.daten)); fs.renameSync(tmp, path.join(ordner, datei)); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    const { start: _s, ende: _e, ...behalten } = (alt ?? {}) as Partial<RohKlang>;
    // on a neutral pad only the key range stays: it says which notes play the pad, not how it sounds
    const bleibt = !a.neutral ? behalten : alt?.tasten !== undefined ? { tasten: alt.tasten } : {};
    const klang = { ...bleibt, note: a.lokal, name, datei, frames, quelle: a.quelle } as RohKlang;
    j.klaenge = (alt ? j.klaenge.map((k) => (k.note === a.lokal ? klang : k)) : [...j.klaenge, klang]).sort((x, y) => x.note - y.note);
    if (a.neutral) j.schema = kitSchemaVon(j);
    // the layout of the file stays (compact or indented, final newline) so that an undone edit is byte-equal to the original
    const roh = JSON.stringify(j, null, text.includes('\n') ? 1 : undefined) + (text.endsWith('\n') ? '\n' : '');
    try { schreibeAtomar(jDatei, roh, { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true }); } catch (e) { fs.rmSync(path.join(ordner, datei), { force: true }); throw e; }
    geschrieben = true;
    if (alt) parkeDatei(wurzel, kit, ordner, alt.datei);
  } catch (e) {
    if (!geschrieben) verwirfLetzten(ordner);
    throw e;
  }
  return { name, fassung };
}

// re-read helper for callers that need the sound after the write
export const klangAn = (ordner: string, lokal: number): RohKlang | undefined => liesRohKit(ordner)?.klaenge.find((k) => k.note === lokal);
