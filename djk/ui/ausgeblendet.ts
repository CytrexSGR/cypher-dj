// Library health (library plan task 21): the list of hidden tracks. Hiding never touches a file or the media library: it is this small file in the
// state folder of the preparation (`{"ausgeblendet": [material id, ...]}`, ids are the first 16 characters of a file sha). The browser query reads it
// (`Filter.ausgeblendet`), the area /vorbereitung writes it.
import fs from 'node:fs';
import path from 'node:path';

export const AUSGEBLENDET_DATEI = 'ausgeblendet.json';
const MID = /^[0-9a-f]{16}$/;

let gemerkt: { datei: string; sig: string; liste: string[] } | null = null;

function lies(datei: string): string[] {
  try {
    const j = JSON.parse(fs.readFileSync(datei, 'utf8')) as unknown;
    const l = j && typeof j === 'object' && !Array.isArray(j) ? (j as { ausgeblendet?: unknown }).ausgeblendet : null;
    return Array.isArray(l) ? [...new Set(l.filter((x): x is string => typeof x === 'string' && MID.test(x)))].sort() : [];
  } catch { return []; }
}

/** The hidden ids of the state folder, sorted. No folder, no file or a damaged file: empty (a damaged list must not take the browser down). */
export function leseAusgeblendet(ordner: string): string[] {
  if (ordner === '') return [];
  const datei = path.join(ordner, AUSGEBLENDET_DATEI);
  let sig = '';
  try { const st = fs.statSync(datei); sig = `${st.ino}:${st.size}:${st.mtimeMs}`; } catch { return []; }
  if (gemerkt && gemerkt.datei === datei && gemerkt.sig === sig) return gemerkt.liste;
  const liste = lies(datei);
  gemerkt = { datei, sig, liste };
  return liste;
}

/** Hides (`an`) or shows the given ids and writes the list whole. `geaendert` counts the ids whose state changed; ids that are no material id are ignored. */
export function aendereAusgeblendet(ordner: string, ids: readonly string[], an: boolean): { ausgeblendet: string[]; geaendert: number } {
  const datei = path.join(ordner, AUSGEBLENDET_DATEI);
  const jetzt = new Set(lies(datei));
  let geaendert = 0;
  for (const id of new Set(ids.filter((x) => MID.test(x)))) {
    if (an && !jetzt.has(id)) { jetzt.add(id); geaendert++; } else if (!an && jetzt.delete(id)) geaendert++;
  }
  const liste = [...jetzt].sort();
  if (geaendert > 0) {
    fs.mkdirSync(ordner, { recursive: true });
    const tmp = `${datei}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ausgeblendet: liste }));
    fs.renameSync(tmp, datei);
    gemerkt = null;
  }
  return { ausgeblendet: liste, geaendert };
}
