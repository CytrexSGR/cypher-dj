// A zip of plain sound files as a kit (rack plan W4-A): POST /kits/import with a zip that has no kit.json. The zip is unpacked with the safe helper
// (zipwerk.py: entry names, counts and bytes are checked) into a folder of its own below the upload folder, read like a folder import (with sub folders), and
// the folder is removed again. `name` makes a new kit (a taken name gets the next free one and is reported as `umbenannt`), `an` appends to a running kit.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { grundText } from '../../http/reasons.ts';
import { KIT_NAME } from '../../project/model.ts';
import { KitFehler, kitsOrdnerVon, type VerwaltungsOpt } from '../../project/kit_storage.ts';
import { haengeOrdnerAn, type AnhangErgebnis } from '../../project/kit_anhaengen.ts';
import { ZipFehler, entpacke } from '../../project/zipwerk.ts';
import { freierKitName } from '../../sampler/kit.ts';
import { legeKitAusOrdner, type AusOrdnerOpt } from '../../sampler/kit_ordner.ts';

const ZIP_BYTES_MAX = 2 ** 30;      // unpacked size of the zip
const ZIP_EINTRAEGE_MAX = 2000;
const AUDIO = /\.(wav|aif|aiff|flac|ogg|mp3|m4a|opus)$/i;

export type AudioZipErgebnis =
  | { art: 'neu'; name: string; pads: number; uebrig: string[]; umbenannt?: { alt: string; neu: string }; gain_db?: number[]; begrenzt?: string[] }
  | ({ art: 'an' } & AnhangErgebnis);

const hatAudio = (ordner: string): boolean => {
  for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory() ? hatAudio(path.join(ordner, e.name)) : AUDIO.test(e.name)) return true;
  }
  return false;
};

/** `zip` (a file below `arbeit`) as a new kit `name` or appended to the kit `an`; 400 `kit_json_fehlt` when the zip holds neither a kit nor a sound file. */
export async function importiereAudioZip(zip: string, a: { name: string | null; an: string | null; arbeit: string; normieren_db?: unknown }, o: VerwaltungsOpt & Pick<AusOrdnerOpt, 'dekodiere'>): Promise<AudioZipErgebnis> {
  const stage = path.join(a.arbeit, `zip-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.mkdirSync(stage, { recursive: true });
    const aus = path.join(stage, 'aus');
    try { await entpacke(zip, aus, { maxBytes: ZIP_BYTES_MAX, maxEintraege: ZIP_EINTRAEGE_MAX }); } catch (e) {
      if (e instanceof ZipFehler) throw e.grund === 'platte_voll' ? new KitFehler(507, 'platte_voll') : new KitFehler(400, 'zip_abgelehnt', grundText('zip_abgelehnt'), e.grund);
      throw e;
    }
    if (!hatAudio(aus)) throw new KitFehler(400, 'kit_json_fehlt');
    const lese: Pick<AusOrdnerOpt, 'erlaubt' | 'dekodiere'> = { erlaubt: () => [{ name: 'zip', pfad: fs.realpathSync(stage) }], ...(o.dekodiere ? { dekodiere: o.dekodiere } : {}) };
    if (a.an !== null) return { art: 'an', ...await haengeOrdnerAn({ an: a.an, pfad: aus, rekursiv: true, normieren_db: a.normieren_db }, { ...o, ...lese }) };
    const wunsch = a.name !== null && KIT_NAME.test(a.name) ? a.name : 'kit';
    const frei = fs.existsSync(path.join(kitsOrdnerVon(o), wunsch)) ? freierKitName(wunsch, { kits: kitsOrdnerVon(o) }) : wunsch;
    const r = await legeKitAusOrdner({ pfad: aus, name: frei, rekursiv: true, normieren_db: a.normieren_db }, { kitsOrdner: kitsOrdnerVon(o), ...lese });
    return { art: 'neu', ...r, ...(frei !== wunsch ? { umbenannt: { alt: wunsch, neu: frei } } : {}) };
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
