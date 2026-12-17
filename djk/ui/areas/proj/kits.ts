// 1.9 (L25): the kit folder as the project server sees it. A kit is a folder <kit folder>/<name>/ holding kit.json (core/src/kit.cpp lade_kit).
// The folder is kitsOrdnerVorgabe() (CYPHERDJ_KIT_ORDNER of a test instance, else the configured one), read at every call. The server only checks the
// JSON shape here; the core loads and validates the sound files itself and refuses the playback with `format` when a kit does not load.
import fs from 'node:fs';
import path from 'node:path';
import { KIT_NAME } from '../../project/model.ts';
import { kitsOrdnerVorgabe } from '../../paths.ts';

export interface KitEintrag { name: string; klaenge: number }

// The shape lade_kit demands first: an object, schema 1 or 2, klaenge an array with at least one entry that has an integer note.
export function leseKit(ordner: string): number | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8')) as { schema?: unknown; klaenge?: unknown };
    if (typeof j !== 'object' || j === null || (j.schema !== 1 && j.schema !== 2 && j.schema !== 3) || !Array.isArray(j.klaenge)
      || j.klaenge.length === 0) return null;
    if (!j.klaenge.every((k) => typeof k === 'object' && k !== null && Number.isInteger((k as { note?: unknown }).note))) return null;
    return j.klaenge.length;
  } catch { return null; }
}

// True for a frozen version (kit.json `fassung_von`, project/kit_rendition.ts): a saved project plays it by name, the pickers never list it.
export function istFassungsKit(ordner: string): boolean {
  try {
    return typeof (JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8')) as { fassung_von?: unknown }).fassung_von === 'string';
  } catch { return false; }
}

// Does the kit folder hold a kit of this name (the name rule first: no path leaves the folder)
export function kitDa(name: string): boolean {
  if (!KIT_NAME.test(name)) return false;
  try { return fs.statSync(path.join(kitsOrdnerVorgabe(), name, 'kit.json')).isFile(); } catch { return false; }
}

// The kits the picker offers: folder names that pass the name rule and hold a kit.json of the right shape, sorted by name
export function listeKits(): KitEintrag[] {
  const wurzel = kitsOrdnerVorgabe();
  let namen: string[];
  try { namen = fs.readdirSync(wurzel); } catch { return []; }
  const aus: KitEintrag[] = [];
  for (const name of namen.sort()) {
    if (!KIT_NAME.test(name)) continue;
    const n = leseKit(path.join(wurzel, name));
    if (n !== null && !istFassungsKit(path.join(wurzel, name))) aus.push({ name, klaenge: n });
  }
  return aus;
}

// strudel-clip: the sounds of a kit as clip_aus_muster resolves Strudel names against them: {note, name: "bd:0"}; null = no such kit or an unreadable kit.json.
export function kitKlaenge(name: string): { note: number; name: string; tasten?: [number, number] }[] | null {
  if (!KIT_NAME.test(name)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(kitsOrdnerVorgabe(), name, 'kit.json'), 'utf8')) as { klaenge?: unknown };
    if (!Array.isArray(j.klaenge)) return null;
    return j.klaenge.filter((k): k is { note: number; name: string; tasten?: unknown } =>
      typeof k === 'object' && k !== null && Number.isInteger((k as { note?: unknown }).note)
      && typeof (k as { name?: unknown }).name === 'string').map((k) => ({ note: k.note, name: k.name,
      ...(Array.isArray(k.tasten) && k.tasten.length === 2 ? { tasten: [k.tasten[0], k.tasten[1]] as [number, number] } : {}) }));
  } catch { return null; }
}

export interface KlangNameEintrag { name: string; varianten: number; sekunden: (number | null)[] }

// The sound names of one kit folder as a Strudel pattern says them: "bd:3" is the variant 3 of the sound bd. Per name the number of variants and the
// length in seconds of each (frames of kit.json at 48 kHz; null where kit.json carries no frame count).
// Order = first appearance in kit.json. null = unreadable.
export function klangNamenVon(ordner: string): KlangNameEintrag[] | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8')) as { klaenge?: unknown };
    if (!Array.isArray(j.klaenge)) return null;
    const karte = new Map<string, (number | null)[]>();
    for (const k of j.klaenge as { name?: unknown; frames?: unknown }[]) {
      if (typeof k !== 'object' || k === null || typeof k.name !== 'string') continue;
      const stamm = k.name.split(':')[0];
      const sek = typeof k.frames === 'number' && k.frames >= 0 ? Math.round(k.frames / 48000 * 100) / 100 : null;
      (karte.get(stamm) ?? karte.set(stamm, []).get(stamm) as (number | null)[]).push(sek);
    }
    return [...karte].map(([name, sekunden]) => ({ name, varianten: sekunden.length, sekunden }));
  } catch { return null; }
}
