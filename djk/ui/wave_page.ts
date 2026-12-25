// Command line of one page waveform (vorbereitung stage `welle_seite`): the same compute and cache code as the page route, without a server.
//   node wave_page.ts --datei <audio file> --sha <content sha> [--cache DIR] [--python FILE] [--dauer SECONDS]
// The entry is `<cache>/datei-v2-<sha>.welle` (name from dateiQuelle, format from waveform.py), written atomically by WelleCache; an existing entry is
// left alone. Default cache: the page's waveform folder of the instance (CYPHERDJ_INSTANZ). Default python: the server's pythonVorgabe().
// Exit 0 and one JSON line {ziel, neu} on success, 1 with the reason on stderr, 2 for a bad call.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { WelleCache, WelleFehler, dateiQuelle } from './wave_cache.ts';
import { REPO_PFADE, instanz, welleCacheVorgabe } from './paths.ts';

export interface WelleSeiteOptionen { datei: string; sha: string; cache?: string; python?: string; dauerS?: number }
export interface WelleSeiteErgebnis { ziel: string; neu: boolean }

// The sha becomes part of a file name: hex only, 16 to 64 characters (content sha of the media library).
export const SHA_FORM = /^[0-9a-f]{16,64}$/;

export async function welleSeite(o: WelleSeiteOptionen): Promise<WelleSeiteErgebnis> {
  if (!SHA_FORM.test(o.sha)) throw new WelleFehler(400, 'sha_ungueltig');
  const cache = o.cache ?? welleCacheVorgabe(instanz());
  const ziel = path.join(cache, `${dateiQuelle('/', o.sha).schluessel}.welle`);
  // the key stays the sha, so an entry that exists needs neither the source file nor a start of any process
  if ((fs.statSync(ziel, { throwIfNoEntry: false })?.size ?? 0) > 0) return { ziel, neu: false };
  const python = o.python ?? (await import('./server_kopf.ts')).pythonVorgabe();
  const c = new WelleCache(cache, python, REPO_PFADE.welleSkript);
  const fertig = await c.hole(dateiQuelle(o.datei, o.sha, o.dauerS));
  return { ziel: fertig, neu: true };
}

const AUFRUF = 'Aufruf: wave_page.ts --datei <audio> --sha <hex 16..64> [--cache DIR] [--python FILE] [--dauer SECONDS]';

export async function main(argv: string[]): Promise<number> {
  let v;
  try {
    v = parseArgs({ args: argv, strict: true, allowPositionals: false, options: {
      datei: { type: 'string' }, sha: { type: 'string' }, cache: { type: 'string' }, python: { type: 'string' }, dauer: { type: 'string' },
    } }).values;
  } catch (e) { process.stderr.write(`${(e as Error).message}\n${AUFRUF}\n`); return 2; }
  const dauerS = v.dauer === undefined ? undefined : Number(v.dauer);
  if (!v.datei || !v.sha || !SHA_FORM.test(v.sha) || (dauerS !== undefined && !(Number.isFinite(dauerS) && dauerS > 0))) {
    process.stderr.write(`${AUFRUF}\n`); return 2;
  }
  try {
    const r = await welleSeite({ datei: v.datei, sha: v.sha, cache: v.cache, python: v.python, dauerS });
    process.stdout.write(`${JSON.stringify(r)}\n`);
    return 0;
  } catch (e) { process.stderr.write(`${(e as Error).message}\n`); return 1; }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((rc) => process.exit(rc));
}
