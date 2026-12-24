// The parts of a stream's kit target and what lies in them (drum rack, W1-C). A target is `<base>` or `<base>+<extra>`; the notes of the extra kit count
// from 128 (kit_verbund.ts ZUSATZ_NOTE), exactly as the stream and the core resolve them. The stream reads the global kit folder only.
import fs from 'node:fs';
import path from 'node:path';
import { KitFehler } from '../../project/kit_storage.ts';
import { KIT_NAME } from '../../project/model.ts';
import { teileVon, ZUSATZ_NOTE } from '../proj/kit_verbund.ts';

export type Teil = { kit: string; ordner: string; versatz: number };
/** One sound of a kit.json as the rack reads it. */
export type RohKlang = { note: number; name: string; datei: string; frames: number } & Record<string, unknown>;
export type RohKit = { schema: 1 | 2 | 3; klaenge: RohKlang[] } & Record<string, unknown>;

/** The parts of a target (1 or 2); a malformed name is 400 `kit_name_ungueltig`, a part that is no kit of the folder 404 `kit_unbekannt`. An extra kit
 *  that is not there yet (the recordings kit before the first recording) is left out, unless `alle` asks for every part (a choice that names it). */
export function teileDes(ziel: string, wurzel: string, alle = false): Teil[] {
  const namen = teileVon(ziel) ?? [ziel];
  if (namen.length > 2 || namen.some((n) => !KIT_NAME.test(n))) throw new KitFehler(400, 'kit_name_ungueltig');
  return namen.flatMap((kit, i) => {
    const ordner = path.join(wurzel, kit);
    if (!fs.existsSync(path.join(ordner, 'kit.json'))) {
      if (i > 0 && !alle) return [];
      throw new KitFehler(404, 'kit_unbekannt', `the kit ${kit} is not in the kit folder`);
    }
    return [{ kit, ordner, versatz: i === 0 ? 0 : ZUSATZ_NOTE }];
  });
}

/** The part a rack note lies in and its note inside that kit. A note of the extra kit without an extra kit is `kit_voll` (a kit has 128 notes). */
export function loeseNote(teile: Teil[], note: number): { teil: Teil; lokal: number } {
  if (!Number.isInteger(note) || note < 0 || note > 255) throw new KitFehler(400, 'ausserhalb_bereich', 'note must be a whole number from 0 to 255');
  const teil = note >= ZUSATZ_NOTE ? teile[1] : teile[0];
  if (!teil) throw new KitFehler(409, 'kit_voll', 'a kit holds 128 notes (0..127); the stream has no extra kit for the notes from 128');
  return { teil, lokal: note - teil.versatz };
}

/** kit.json of a folder, null when it is missing or not an object with a list of sounds. */
export function liesRohKit(ordner: string): RohKit | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8')) as RohKit;
    return typeof j === 'object' && j !== null && Array.isArray(j.klaenge) ? j : null;
  } catch { return null; }
}
