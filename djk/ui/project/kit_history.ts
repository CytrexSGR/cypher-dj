// Undo stack of one kit (drum rack, plan 2026-12-16 W1-C): before every edit the kit folder keeps the previous kit.json, byte for byte, in
// `<kit>/.verlauf/<step>/kit.json`, plus a hard link of every sound file the edit takes out of the kit. 50 steps; the oldest falls off. The folder is
// a dot folder: it is never part of the kit (kitInhaltHash, copies, exports and the core skip dot entries). Undoing restores kit.json and the files it
// names; files only the undone version knew go to the kit bin, nothing is deleted.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../atomar.ts';
import { KitFehler } from './kit_storage.ts';

export const VERLAUF_MAX = 50;
const ORDNER = '.verlauf';
const SCHRITT = /^[0-9]{8}$/;

const verlaufOrdner = (kit: string): string => path.join(kit, ORDNER);
function schritte(kit: string): string[] {
  try { return fs.readdirSync(verlaufOrdner(kit)).filter((n) => SCHRITT.test(n)).sort(); } catch { return []; }
}

/** How many steps `macheRueckgaengig` can still undo for the kit folder. */
export const zaehleSchritte = (kit: string): number => schritte(kit).length;

/** When the newest step of the kit was made (ms since the epoch), 0 without a step: the rack undoes the part that was edited last. */
export function letzterSchritt(kit: string): number {
  const alle = schritte(kit);
  try { return alle.length === 0 ? 0 : fs.statSync(path.join(verlaufOrdner(kit), alle[alle.length - 1])).mtimeMs; } catch { return 0; }
}

/** Keeps the state before an edit: kit.json as it is, and a hard link of each `behalte` file (sound files the edit moves away from the kit). Call it
 *  after the edit is validated and before the first write. */
export function merkeSchritt(kit: string, behalte: string[] = []): void {
  const alle = schritte(kit);
  const nr = alle.length === 0 ? 1 : Number(alle[alle.length - 1]) + 1;
  const ziel = path.join(verlaufOrdner(kit), String(nr).padStart(8, '0'));
  const roh = fs.readFileSync(path.join(kit, 'kit.json'));
  fs.mkdirSync(ziel, { recursive: true });
  try {
    for (const d of behalte) {
      const von = path.join(kit, d);
      if (!fs.existsSync(von)) continue;
      try { fs.linkSync(von, path.join(ziel, d)); } catch { fs.copyFileSync(von, path.join(ziel, d)); }
    }
    // kit.json last: a step without it is no step
    schreibeAtomar(path.join(ziel, 'kit.json'), roh, { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true });
  } catch (e) { fs.rmSync(ziel, { recursive: true, force: true }); throw e; }
  for (const alt of schritte(kit).slice(0, -VERLAUF_MAX)) fs.rmSync(path.join(verlaufOrdner(kit), alt), { recursive: true, force: true });
}

/** The newest step is dropped again (an edit that failed after `merkeSchritt`). */
export function verwirfLetzten(kit: string): void {
  const alle = schritte(kit);
  if (alle.length > 0) fs.rmSync(path.join(verlaufOrdner(kit), alle[alle.length - 1]), { recursive: true, force: true });
}

const dateienVon = (roh: Buffer | string): string[] => {
  try {
    const j = JSON.parse(roh.toString()) as { klaenge?: { datei?: unknown }[] };
    return (j.klaenge ?? []).map((k) => k.datei).filter((d): d is string => typeof d === 'string');
  } catch { return []; }
};

/** Moves a sound file out of a kit into `<kits>/.papierkorb/<name>-<time>/` (what the pad edits do with the file they replace). Returns the folder. */
export function parkeDatei(wurzel: string, name: string, ordner: string, datei: string): string {
  const korb = path.join(wurzel, '.papierkorb', `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(korb, { recursive: true });
  fs.renameSync(path.join(ordner, datei), path.join(korb, datei));
  return korb;
}

/** Undoes the newest step: kit.json goes back byte for byte, the files it names come back, files only the undone version names go to the kit bin.
 *  Everything is checked before the first write; 409 `nichts_rueckgaengig` without a step. Returns the steps that are left. */
export function macheRueckgaengig(kit: string, wurzel: string, name: string): number {
  const alle = schritte(kit);
  if (alle.length === 0) throw new KitFehler(409, 'nichts_rueckgaengig');
  const schritt = path.join(verlaufOrdner(kit), alle[alle.length - 1]);
  let alt: Buffer;
  try { alt = fs.readFileSync(path.join(schritt, 'kit.json')); } catch {
    fs.rmSync(schritt, { recursive: true, force: true });
    throw new KitFehler(409, 'nichts_rueckgaengig');
  }
  const brauche = dateienVon(alt);
  const zurueck = brauche.filter((d) => !fs.existsSync(path.join(kit, d)));
  for (const d of zurueck) {
    if (!fs.existsSync(path.join(schritt, d))) {
      throw new KitFehler(409, 'nichts_rueckgaengig', `the sound file ${d} of the earlier version is gone; the edit cannot be undone`);
    }
  }
  const jetzt = dateienVon(fs.readFileSync(path.join(kit, 'kit.json')));
  for (const d of zurueck) fs.renameSync(path.join(schritt, d), path.join(kit, d));
  schreibeAtomar(path.join(kit, 'kit.json'), alt, { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true });
  for (const d of new Set(jetzt)) if (!brauche.includes(d) && fs.existsSync(path.join(kit, d))) parkeDatei(wurzel, `${name}-rueckgaengig`, kit, d);
  fs.rmSync(schritt, { recursive: true, force: true });
  return alle.length - 1;
}
