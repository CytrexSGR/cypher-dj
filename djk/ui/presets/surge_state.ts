// The Surge state of a preset of the device `surge` (DECISIONS.md D30): a Surge patch file (.fxp, the format of Surge's
// factory patches and of the studio's own sounds) stored by its content, <root of the preset store>/surge/zustand/<sha256>.fxp.
// The preset names it by that hash, so renaming or deleting a preset never touches a second file, two presets may share one state,
// and what was heard and judged cannot change under the name. For playing, the file is copied into the Surge library of the
// studio (<klaenge>/preset/<slug>-<hash8>.fxp), where the hosts load it like any own sound.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SURGE_GERAET = 'surge';
export const ZUSTAND_MAX = 16 * 1024 * 1024;   // factory patches reach 549 KB, third party ones 8.4 MB (wavetables are inside)
export const ZUSTAND_SHA = /^[0-9a-f]{64}$/;
export interface Zustand { sha256: string }

export const zustandSha = (daten: Buffer): string => crypto.createHash('sha256').update(daten).digest('hex');

/** True when the bytes are a Surge patch file: the fxp header (CcnK, FPCh, cjs3) with the whole chunk, and a Surge patch ("sub3") in it. */
export function istSurgeFxp(b: Buffer): boolean {
  if (b.length < 92 || b.length > ZUSTAND_MAX) return false;
  if (b.toString('latin1', 0, 4) !== 'CcnK' || b.toString('latin1', 8, 12) !== 'FPCh' || b.toString('latin1', 16, 20) !== 'cjs3') return false;
  const n = b.readUInt32BE(56);
  return n >= 32 && 60 + n <= b.length && b.toString('latin1', 60, 64) === 'sub3';
}

/** A patch file around a Surge patch as a host hands it out (command `zustand`); the program name is at most 27 bytes. */
export function fxpAusPatch(patch: Buffer, name: string): Buffer {
  const kopf = Buffer.alloc(60);
  kopf.write('CcnK', 0, 'latin1'); kopf.writeUInt32BE(52 + patch.length, 4); kopf.write('FPCh', 8, 'latin1'); kopf.writeUInt32BE(1, 12);
  kopf.write('cjs3', 16, 'latin1'); kopf.writeUInt32BE(1, 20); kopf.writeUInt32BE(1, 24);
  Buffer.from(name, 'utf8').copy(kopf, 28, 0, 27);
  kopf.writeUInt32BE(patch.length, 56);
  return Buffer.concat([kopf, patch]);
}

/** The patch without its global volume and its program name: two states that differ only in those are the same sound at another level. */
export function klangOhnePegel(fxp: Buffer): string {
  const patch = fxp.subarray(60, 60 + fxp.readUInt32BE(56));
  const n = patch.readUInt32LE(4);
  const xml = patch.toString('latin1', 32, 32 + n).replace(/<volume [^>]*\/>/, '');
  return crypto.createHash('sha256').update(xml, 'latin1').update(patch.subarray(32 + n)).digest('hex');
}

export const zustandPfad = (wurzel: string, sha: string): string => path.join(wurzel, SURGE_GERAET, 'zustand', `${sha}.fxp`);

function schreibe(datei: string, daten: Buffer): void {
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  const tmp = `${datei}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const fd = fs.openSync(tmp, 'wx');
  try { fs.writeSync(fd, daten); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try { fs.renameSync(tmp, datei); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

const gleicht = (datei: string, daten: Buffer): boolean => {
  try { return fs.lstatSync(datei).isFile() && fs.readFileSync(datei).equals(daten); } catch { return false; }
};

/** Stores a state below a preset root and answers its hash; a file that already holds these bytes is left alone. */
export function legeZustandAb(wurzel: string, daten: Buffer): string {
  const sha = zustandSha(daten), datei = zustandPfad(wurzel, sha);
  if (!gleicht(datei, daten)) schreibe(datei, daten);
  return sha;
}

export const klangName = (slug: string, sha: string): string => `preset/${slug}-${sha.slice(0, 8)}`;

/** Puts a state into the Surge library of the studio and answers its library name (what `klang lade` and geraet.patch take). */
export function legeKlang(klaenge: string, slug: string, daten: Buffer): string {
  const name = klangName(slug, zustandSha(daten)), datei = path.join(klaenge, `${name}.fxp`);
  if (!gleicht(datei, daten)) schreibe(datei, daten);
  return name;
}

const PRESET_SOUND = /^preset\/[a-z0-9-]+-([0-9a-f]{8})$/;
const stateOf = (file: string, starts: string): Buffer | null => {
  try {
    const data = fs.readFileSync(file);
    return istSurgeFxp(data) && zustandSha(data).startsWith(starts) ? data : null;
  } catch { return null; }
};

/** A project names a preset's library file (klangName). Lays it back when it is gone or holds something else, from the state folder of
 *  one of the preset roots (a state is stored by its content, so renamed and deleted presets restore too).
 *  true: the file is there with the named state; false: no root holds that state any more; null: not the name of a preset sound. */
export function restoreKlang(klaenge: string, name: string, roots: readonly string[]): boolean | null {
  const short = PRESET_SOUND.exec(name)?.[1];
  if (!short) return null;
  const file = path.join(klaenge, `${name}.fxp`);
  if (stateOf(file, short)) return true;
  for (const root of roots) {
    const folder = path.dirname(zustandPfad(root, short));
    let states: string[];
    try { states = fs.readdirSync(folder); } catch { continue; }
    for (const state of states.filter((f) => f.startsWith(short) && f.endsWith('.fxp'))) {
      const data = stateOf(path.join(folder, state), state.slice(0, -4));
      if (!data) continue;
      try { schreibe(file, data); return true; } catch { return false; }   // the library cannot be written: the sound stays missing
    }
  }
  return false;
}
