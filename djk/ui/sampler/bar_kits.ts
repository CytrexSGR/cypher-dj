// The sounds of a TAKT-16 by role. Track n of the machine has role n. A factory kit is one folder `djk/starter/takt/<slug>/` with `kit.json`
// ({schema: 1, name, sounds: [{role, file, name}]}) and its audio files; a new kit is a new folder, no code. A folder of the user's own drum
// sounds is sorted into the same roles by the file name and the folder names around it.
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from '../paths.ts';

export type Role = { id: string; name: string };
/** Track order of a TAKT-16. */
export const TAKT_ROLES: readonly Role[] = [
  { id: 'kick', name: 'Kick' }, { id: 'kick2', name: 'Kick 2' }, { id: 'snare', name: 'Snare' }, { id: 'clap', name: 'Clap' },
  { id: 'closed_hat', name: 'Closed hat' }, { id: 'open_hat', name: 'Open hat' }, { id: 'ride', name: 'Ride' }, { id: 'crash', name: 'Crash' },
  { id: 'tom_low', name: 'Tom low' }, { id: 'tom_high', name: 'Tom high' }, { id: 'perc1', name: 'Perc 1' }, { id: 'perc2', name: 'Perc 2' },
  { id: 'rim', name: 'Rim' }, { id: 'bass', name: 'Bass' }, { id: 'stab', name: 'Stab' }, { id: 'fx', name: 'FX' },
];
export const STANDARD_KIT = 'techno';
export const factoryFolder = (): string => path.join(REPO, 'djk', 'starter', 'takt');

export type FactorySound = { role: string; file: string; name: string };
export type FactoryKit = { slug: string; name: string; sounds: FactorySound[] };
const SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const AUDIO = /\.(wav|aif|aiff|flac|ogg|mp3|m4a|aac|opus)$/i;

/** The factory kits, the standard kit first, then by slug. A folder without a readable kit.json is left out. */
export function factoryKits(folder: string = factoryFolder()): FactoryKit[] {
  let namen: string[] = [];
  try { namen = fs.readdirSync(folder); } catch { return []; }
  const kits: FactoryKit[] = [];
  for (const slug of namen.filter((n) => SLUG.test(n))) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(folder, slug, 'kit.json'), 'utf8')) as { schema?: number; name?: string; sounds?: FactorySound[] };
      if (j.schema !== 1 || typeof j.name !== 'string' || !Array.isArray(j.sounds)) continue;
      const sounds = j.sounds.filter((s) => typeof s?.role === 'string' && typeof s.file === 'string' && typeof s.name === 'string' && path.basename(s.file) === s.file);
      kits.push({ slug, name: j.name, sounds });
    } catch { /* not a kit */ }
  }
  return kits.sort((a, b) => Number(b.slug === STANDARD_KIT) - Number(a.slug === STANDARD_KIT) || (a.slug < b.slug ? -1 : 1));
}

/** The sounds of a factory kit per track (index 0 = track 1); a role the kit does not have is null. */
export function factorySlots(kit: FactoryKit): (FactorySound | null)[] {
  return TAKT_ROLES.map((r) => kit.sounds.find((s) => s.role === r.id) ?? null);
}

// Role rules, the first that matches wins: the more special name before the general one ("bass drum" is a kick, an "open hat" is no closed hat).
const REGELN: readonly (readonly [string, RegExp])[] = [
  ['kick', /\b(kicks?|kik|bd|bass ?drums?|bassdrums?)\b|\bkick/],
  ['open_hat', /\b(open ?(hi ?)?(hats?|hihats?|hh)|ohh?|hh ?open|(hats?|hihats?) ?open)\b/],
  ['closed_hat', /\b(closed ?(hi ?)?(hats?|hihats?|hh)|chh?|clhh|clsd ?hat|hh|hats?|hihats?|hi ?hats?)\b/],
  ['clap', /\b(claps?|clp|cp|handclaps?)\b|\bclap/],
  ['rim', /\b(rims?|rimshots?|side ?sticks?|rs)\b|\brim ?shot/],
  ['snare', /\b(snares?|snr|sd|sn)\b|\bsnare/],
  ['ride', /\b(rides?|rd)\b|\bride/],
  ['crash', /\b(crash(es)?|cymbals?|cym|cr)\b|\bcrash/],
  ['tom_low', /\b(floor ?toms?|low ?toms?|lo ?toms?|toms? ?(low|lo|floor)|lt)\b/],
  ['tom_high', /\b(high ?toms?|hi ?toms?|mid ?toms?|toms? ?(high|hi|mid)|ht|mt)\b/],
  ['tom', /\btoms?\b/],
  ['fx', /\b(fx|sfx|effects?|sweeps?|risers?|impacts?|noises?|zaps?|uplifters?|downlifters?)\b/],
  ['stab', /\b(stabs?|chords?|plucks?|hits? ?synth)\b|\bchord/],
  ['bass', /\b(bass|basses|sub|reese|808 ?bass)\b/],
  ['perc', /\b(percs?|percussions?|shakers?|congas?|bongos?|claves?|cowbells?|tambs?|tambourines?|cabasas?|maracas?|blocks?|woodblocks?|clicks?|guiros?)\b/],
];
const worte = (s: string): string => s.replace(/\.[a-z0-9]+$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const treffer = (s: string): string | null => REGELN.find(([, re]) => re.test(s))?.[0] ?? null;

/** The role of a file (path relative to the drum folder): its name decides, else the folders around it, nearest first. `tom` and `perc` are role
 *  families (two tracks each); null: no role. */
export function roleOf(rel: string): string | null {
  const teile = rel.split(/[\\/]/).filter(Boolean);
  for (let i = teile.length - 1; i >= 0; i--) {
    const r = treffer(worte(teile[i]));
    if (r) return r;
  }
  return null;
}
// which tracks a role family fills, in order
const PLAETZE: Record<string, readonly string[]> = { kick: ['kick', 'kick2'], tom: ['tom_low', 'tom_high'], perc: ['perc1', 'perc2'] };
const SORT = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const DATEIEN_MAX = 4000, TIEFE_MAX = 4;

/** Every audio file of a folder (hidden ones left out, 4 levels deep, at most 4000), in natural order of the relative path. */
export function audioFiles(dir: string): string[] {
  const aus: string[] = [];
  const geh = (d: string, tiefe: number): void => {
    if (aus.length >= DATEIEN_MAX) return;
    let eintraege: fs.Dirent[];
    try { eintraege = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of eintraege) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory() && tiefe < TIEFE_MAX) geh(path.join(d, e.name), tiefe + 1);
      else if (e.isFile() && AUDIO.test(e.name) && aus.length < DATEIEN_MAX) aus.push(path.join(d, e.name));
    }
  };
  geh(dir, 0);
  return aus.sort((a, b) => SORT.compare(a, b));
}

/** A drum folder as sixteen tracks: the absolute file per track, null where no file has the role. The first file of a role (natural order) wins;
 *  kick, tom and perc fill two tracks. A plain "tom" fills the low then the high track. */
export function kitFromFolder(dir: string): (string | null)[] {
  const nach = new Map<string, string[]>();
  for (const f of audioFiles(dir)) {
    const r = roleOf(path.relative(dir, f));
    if (!r) continue;
    const l = nach.get(r);
    if (l) l.push(f); else nach.set(r, [f]);
  }
  const slots = new Map<string, string>();
  for (const [r, dateien] of nach) {
    const ziele = PLAETZE[r] ?? [r];
    let i = 0;
    for (const z of ziele) if (!slots.has(z) && i < dateien.length) slots.set(z, dateien[i++]);
  }
  return TAKT_ROLES.map((r) => slots.get(r.id) ?? null);
}
