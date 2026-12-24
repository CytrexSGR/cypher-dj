// The drum sounds of a project travel with it (project/project_zip.ts). A drum track names a graph `tk-<cut id>` of the graph folder, which is not part
// of the project folder, so the zip gets `drum-sounds/<cut id>/{sound.json, audio.f32}`. An import takes only the cut record and the audio and builds
// graph and panel itself from the shipped voice: nothing of a foreign zip is ever used as a graph. What is already there is never written over.
// A path of the exporting machine never travels.
import fs from 'node:fs';
import path from 'node:path';
import { graphenOrdner } from '../graphs.ts';
import { schreibeBkAtomar } from './bk_schutz.ts';
import { SCHNITT_ID, liesSchnitt, type Quelle, type Schnitt } from './schnitt.ts';
import { schreibeTakt, TAKT_FRAMES_MAX } from './bar.ts';
import { soundOf, taktStore, type KlangOrdner } from './bar_sound.ts';

export const SOUNDS_IN_ZIP = 'drum-sounds';
const ARTEN: Quelle['art'][] = ['loop', 'modul', 'datei', 'katalog', 'pfad', 'factory', 'cut', 'pad'];

const audioVon = (id: string, o: KlangOrdner): string => path.join(o.bk ?? graphenOrdner(), 'samples', `smp-${id}.f32`);
// a file source of this machine: only the file name stays, so arrows and trim answer "not there" elsewhere
const tragbar = (q: Quelle): Quelle => (q.art === 'pfad' ? { art: 'pfad', ref: `/not-on-this-computer/${path.basename(q.ref)}` } : q);

/** Writes the sounds that the text of a project.json names into `<ziel>/<cut id>/`; returns how many. A sound that is not on disk is left out. */
export function packSounds(projectText: string, ziel: string, o: KlangOrdner = {}): number {
  let n = 0;
  for (const graph of new Set(projectText.match(/\btk-[a-z0-9][a-z0-9-]{0,27}\b/g) ?? [])) {
    const s = soundOf(graph, o);
    if (!s || !fs.existsSync(audioVon(s.id, o))) continue;
    const ordner = path.join(ziel, s.id);
    fs.mkdirSync(ordner, { recursive: true });
    const { worte: _w, scheiben_text: _t, ...rest } = s;
    fs.writeFileSync(path.join(ordner, 'sound.json'), `${JSON.stringify({ ...rest, quelle: tragbar(s.quelle) }, null, 2)}\n`);
    fs.copyFileSync(audioVon(s.id, o), path.join(ordner, 'audio.f32'));
    n++;
  }
  return n;
}

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
const ganz = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0;

/** The cut record of a foreign zip, rebuilt field by field; null when it does not hold together with its folder name and audio. */
function geprueft(roh: unknown, id: string, bytes: number): Schnitt | null {
  const s = roh as Partial<Schnitt> | null;
  if (!s || s.schema !== 1 || s.id !== id || typeof s.name !== 'string' || s.name === '' || s.name.length > 60) return null;
  const q = s.quelle, frames = s.frames, g = s.grenzen;
  if (!q || !ARTEN.includes(q.art) || typeof q.ref !== 'string') return null;
  if (!ganz(frames) || frames < 4 || frames > TAKT_FRAMES_MAX || bytes !== frames * 8 || !zahl(s.bpm) || !zahl(s.beats)) return null;
  if (!Array.isArray(g) || g.length < 2 || g.length > 65 || !g.every((x, i) => ganz(x) && x <= frames && (i === 0 || x > g[i - 1]))) return null;
  const a = s.ausschnitt, teil = Array.isArray(a) && ganz(a[0]) && ganz(a[1]) && a[0] < a[1];
  return { schema: 1, id, name: s.name, quelle: tragbar({ art: q.art, ref: q.ref, ...(typeof q.stem === 'string' ? { stem: q.stem } : {}) }),
    bpm: s.bpm, beats: s.beats, frames, methode: 'ganz', grenzen: [...g], guete: g.slice(1).map(() => ({ staerke: 0, raster_abstand_beats: 0 })),
    erstellt: typeof s.erstellt === 'string' ? s.erstellt : new Date(0).toISOString(),
    ...(teil ? { ausschnitt: [a[0], a[1]] as [number, number] } : {}), ...(ganz(s.quelle_frames) ? { quelle_frames: s.quelle_frames } : {}) };
}

/** Installs the sounds of an unpacked `drum-sounds` folder: audio, cut record, graph and panel, each only where it is missing. An entry that does not
 *  hold together is skipped (its track then loads with the placeholder, as for any missing sound). */
export function installSounds(ordner: string, o: KlangOrdner = {}): void {
  let namen: string[];
  try { namen = fs.readdirSync(ordner); } catch { return; }
  for (const id of namen) {
    if (!SCHNITT_ID.test(id)) continue;
    try {
      const audio = path.join(ordner, id, 'audio.f32'), meta = path.join(ordner, id, 'sound.json');
      const st = fs.lstatSync(audio);
      if (!st.isFile() || !fs.lstatSync(meta).isFile()) continue;
      const s = geprueft(JSON.parse(fs.readFileSync(meta, 'utf8')), id, st.size);
      if (!s) continue;
      const ziel = audioVon(id, o), lager = taktStore(o);
      if (!fs.existsSync(ziel)) { fs.mkdirSync(path.dirname(ziel), { recursive: true }); schreibeBkAtomar(ziel, fs.readFileSync(audio)); }
      let da = soundOf(`tk-${id}`, o) ?? liesSchnitt(id, { ordner: lager });
      if (!da) {
        fs.mkdirSync(path.join(lager, id), { recursive: true });
        schreibeBkAtomar(path.join(lager, id, 'schnitt.json'), `${JSON.stringify(s, null, 2)}\n`);
        da = s;
      }
      if (!fs.existsSync(path.join(o.bk ?? graphenOrdner(), `tk-${id}.json`))) schreibeTakt(da, { bk: o.bk ?? graphenOrdner() });
    } catch { /* one broken sound does not stop the import */ }
  }
}
