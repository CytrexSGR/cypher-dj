// TAKT voice S1 T4: the demo project. `node tool/bar_demo.ts [--name "TAKT demo"] [--trocken]` picks 16 library one-shots (one per role), makes a cut and the
// derived graph `tk-<cut id>` for each (sampler/bar.ts), and saves a plain project with 16 TAKT instrument tracks that play a 1-bar beat (tempo 128, loop 0..4).
// `--trocken` prints the 16 picks and writes nothing. Exit 0 ok, 1 error, 2 a role found no one-shot or bad arguments (nothing written).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Katalog, SEITE_MAX, katalogVorgabe, type Zeile } from '../catalog.ts';
import { mediathekVorgabe } from '../media_library.ts';
import { instanz } from '../paths.ts';
import { Projekte, projektWurzelVorgabe } from '../project/storage.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { MAX_BK_SPUREN } from '../project/model_types.ts';
import { dekodiereDatei } from '../sampler/file.ts';
import { legeSchnitt, type Schnitt } from '../sampler/schnitt.ts';
import { schreibeTakt } from '../sampler/bar.ts';

export const TEMPO = 128;
export const LOOP_BEATS = 4;
const DAUER_MAX_S = 4;
/** A pick must peak at least this loud (dBFS); quieter one-shots are low velocity layers and make the demo inaudible. */
export const PEGEL_MIN_DB = -12;
/** Names of low velocity layers ("V1" .. "V59"): only a tie-breaker, such a name sorts behind the others of its group. */
const LEISE_NAME = /\bV(?:[1-5]?\d)\b/;

type Schritt = { s: number; vel: number; ton?: number };
export type Rolle = { name: string; instrument: string; filter?: RegExp; schritte: Schritt[]; laenge?: number };
const reihe = (steps: number[], vel: number, ton?: number): Schritt[] => steps.map((s) => ({ s, vel, ...(ton === undefined ? {} : { ton }) }));

/** The 16 roles, in track order (the plan's table, T4). */
export const ROLLEN: readonly Rolle[] = [
  { name: 'Kick', instrument: 'kick', schritte: reihe([0, 4, 8, 12], 110) },
  { name: 'Kick ghost', instrument: 'kick', filter: /soft|low|sub/i, schritte: reihe([14], 60) },
  { name: 'Snare', instrument: 'snare', filter: /^snare|^snr|\bsnare\b/i, schritte: reihe([4, 12], 105) },
  { name: 'Clap', instrument: 'clap', schritte: reihe([12], 90) },
  { name: 'Closed hat', instrument: 'hihat', filter: /clos|chh|ch /i, schritte: [...reihe([0, 2, 4, 6, 8, 10, 12, 14], 85), ...reihe([3, 7, 11, 15], 55)] },
  { name: 'Open hat', instrument: 'hihat', filter: /open|ohh|oh /i, schritte: reihe([2, 6, 10, 14], 80), laenge: 0.5 },
  { name: 'Ride', instrument: 'ride', schritte: reihe([0, 4, 8, 12], 60) },
  { name: 'Crash', instrument: 'crash', schritte: reihe([0], 75), laenge: 2 },
  { name: 'Tom low', instrument: 'tom', filter: /low|\blo\b|floor/i, schritte: reihe([13], 80) },
  { name: 'Tom high', instrument: 'tom', filter: /high|\bhi\b/i, schritte: reihe([15], 75) },
  { name: 'Perc 1', instrument: 'perc', schritte: reihe([3, 11], 75) },
  { name: 'Perc 2', instrument: 'perc', schritte: reihe([6, 9], 70) },
  { name: 'Perc 3', instrument: 'perc', schritte: reihe([1, 5], 55) },
  { name: 'Bass', instrument: 'bass', filter: /bass|\bsub\b|808|reese/i, schritte: [{ s: 0, vel: 100, ton: 48 }, { s: 3, vel: 100, ton: 48 }, { s: 6, vel: 100, ton: 55 }, { s: 10, vel: 100, ton: 51 }], laenge: 0.5 },
  { name: 'Stab', instrument: 'synth', filter: /stab|chord|pluck/i, schritte: [{ s: 7, vel: 85, ton: 60 }, { s: 15, vel: 85, ton: 63 }], laenge: 0.5 },
  { name: 'FX', instrument: 'fx', filter: /riser|sweep|noise|uplift|impact/i, schritte: reihe([0], 70), laenge: 4 },
];

export type Wahl = { rolle: Rolle; sha: string; datei: string; peak_db: number };
/** Sample peak of a file in dBFS, measured on the audio the sampler cut path decodes (ffmpeg, 48 kHz stereo f32, first DAUER_MAX_S). Unreadable or silent: -Infinity. */
export function peakDb(pfad: string): number {
  let m = 0;
  try { const d = dekodiereDatei(pfad, DAUER_MAX_S); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > m) m = a; } } catch { return -Infinity; }
  return m > 0 ? 20 * Math.log10(m) : -Infinity;
}
const nameVon = (z: Zeile): string => z.name ?? path.basename(z.pfad ?? '', path.extname(z.pfad ?? ''));

/** Every usable one-shot of an instrument (no `schutz`, `dauer_s` <= 4, file on disk), the lowest sha first. */
function kandidaten(k: Katalog, instrument: string): Zeile[] {
  const alle: Zeile[] = [];
  for (let seite = 0; ; seite++) {
    const r = k.seite('oneshot', { facette: { feld: 'instrument', wert: instrument }, ohneSchutz: true }, 'name', false, seite, SEITE_MAX);
    alle.push(...r.zeilen);
    if (r.zeilen.length < SEITE_MAX) break;
  }
  return alle.filter((z) => z.typ === 'oneshot' && !z.schutz && typeof z.dauer_s === 'number' && z.dauer_s <= DAUER_MAX_S && !!z.pfad)
    .sort((a, b) => (a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : 0));
}

/** Picks one one-shot per role. Candidates in order: the name matches (lowest sha first), then the rest of the instrument; within each group a low velocity
 *  name (V1..V59) sorts behind the others. The first candidate whose peak reaches PEGEL_MIN_DB wins; if none does, the loudest of the matches, else the loudest of
 *  the instrument. Never the same sha twice. `peak` measures one file in dBFS (injectable for tests). Returns the picks and the roles that found none
 *  (the caller refuses the run before anything is written). */
export function waehle(k: Katalog, rollen: readonly Rolle[] = ROLLEN, peak: (pfad: string) => number = peakDb): { wahl: Wahl[]; fehlt: Rolle[] } {
  const cache = new Map<string, Zeile[]>();
  const pegel = new Map<string, number>();
  const messe = (z: Zeile): number => { let p = pegel.get(z.sha); if (p === undefined) { p = peak(z.pfad as string); pegel.set(z.sha, p); } return p; };
  const leiseZuletzt = (l: Zeile[]): Zeile[] => [...l.filter((z) => !LEISE_NAME.test(nameVon(z))), ...l.filter((z) => LEISE_NAME.test(nameVon(z)))];
  const benutzt = new Set<string>();
  const wahl: Wahl[] = [], fehlt: Rolle[] = [];
  for (const r of rollen) {
    if (!cache.has(r.instrument)) cache.set(r.instrument, kandidaten(k, r.instrument).filter((z) => fs.existsSync(z.pfad as string)));
    const frei = (cache.get(r.instrument) as Zeile[]).filter((z) => !benutzt.has(z.sha));
    const treffer = leiseZuletzt(r.filter ? frei.filter((x) => r.filter!.test(nameVon(x))) : []);
    const rest = leiseZuletzt(frei.filter((z) => !treffer.includes(z)));
    const alle = [...treffer, ...rest];
    let z = alle.find((x) => messe(x) >= PEGEL_MIN_DB);
    if (!z) {   // none loud enough: the loudest of the matches, else of the instrument (the first of equals, so deterministic)
      const gruppe = treffer.length > 0 ? treffer : rest;
      z = gruppe.reduce<Zeile | undefined>((b, x) => (b === undefined || messe(x) > messe(b) ? x : b), undefined);
    }
    if (!z) { fehlt.push(r); continue; }
    benutzt.add(z.sha);
    wahl.push({ rolle: r, sha: z.sha, datei: path.basename(z.pfad as string), peak_db: messe(z) });
  }
  return { wahl, fehlt };
}

/** The commands of one track: the instrument track on the derived graph and its one MIDI clip (one bar at beat 0, looped over four beats). */
const noteVon = (r: Rolle) => r.schritte.map((x) => ({ beat: x.s / 4, laenge: r.laenge ?? 0.25, ton: x.ton ?? 60, vel: x.vel }));

type Bau = { slug: string; zeilen: string[] };

/** Makes the cuts, graphs and the project. Throws on any error; the caller has checked that every role has a pick. */
export function baue(k: Katalog, wahl: Wahl[], name: string, wurzel: string, katalogPfade: (sha: string) => string | null): Bau {
  const zeilen: string[] = [];
  const graphen: string[] = [];
  for (const w of wahl) {
    const s: Schnitt = legeSchnitt({ quelle: { art: 'katalog', ref: w.sha }, methode: 'ganz', name: w.rolle.name }, { katalogPfad: katalogPfade });
    graphen.push(schreibeTakt(s).graph);
  }
  const store = new Projekte(wurzel);
  const { slug } = store.lege(name);
  let p = store.lies(slug);
  const lauf = (befehle: unknown[]): void => { p = fuehreListeAus(p, befehle).projekt; };
  if (wahl.length > MAX_BK_SPUREN) throw new Error(`${wahl.length} tracks exceed MAX_BK_SPUREN ${MAX_BK_SPUREN}`);
  lauf([{ befehl: 'tempo_setzen', bpm: TEMPO }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: LOOP_BEATS }]);
  wahl.forEach((w, i) => {
    lauf([{ befehl: 'spur_neu', art: 'instrument', name: w.rolle.name, geraet: { art: 'intern', name: 'bk', graph: graphen[i] } }]);
    const spur = p.spuren[p.spuren.length - 1];
    lauf([{ befehl: 'clip_neu', spur_id: spur.id, art: 'midi', start_beat: 0, laenge_beats: LOOP_BEATS, loop_beats: LOOP_BEATS, name: w.rolle.name, noten: noteVon(w.rolle) }]);
    zeilen.push(`${w.rolle.name}\t${w.datei}\t${graphen[i]}`);
  });
  store.speichere(slug, p);
  return { slug, zeilen };
}

export function main(argv: string[], aus: (z: string) => void = console.log, fehl: (z: string) => void = console.error): number {
  let name = 'TAKT demo', trocken = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--trocken') trocken = true;
    else if (argv[i] === '--name' && argv[i + 1] !== undefined) name = argv[++i];
    else { fehl('usage: node tool/bar_demo.ts [--name "TAKT demo"] [--trocken]'); return 2; }
  }
  try {
    const kat = new Katalog(katalogVorgabe(mediathekVorgabe()));
    const { wahl, fehlt } = waehle(kat);
    if (fehlt.length > 0) { for (const r of fehlt) fehl(`takt_demo: no one-shot for the role ${r.name} (instrument ${r.instrument})`); return 2; }
    if (trocken) { for (const w of wahl) aus(`${w.rolle.name}\t${w.datei}\t${w.sha.slice(0, 12)}\t${Number.isFinite(w.peak_db) ? w.peak_db.toFixed(1) : '-inf'} dB`); return 0; }
    const pfade = new Map<string, string>();
    for (const w of wahl) { const z = kat.eintrag(w.sha); if (z?.pfad) pfade.set(w.sha, z.pfad); }
    const r = baue(kat, wahl, name, projektWurzelVorgabe(instanz()), (sha) => pfade.get(sha) ?? null);
    for (const z of r.zeilen) aus(z);
    aus(r.slug);
    return 0;
  } catch (e) { fehl(`takt_demo: ${(e as Error).message}`); return 1; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
