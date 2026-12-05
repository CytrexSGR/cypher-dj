// Wave 31 S3: a composite kit, `<base>+<extra>`. A stream can play a kit that no folder of the kit folder holds: djk-start starts the drum stream
// with the base kit (--strudel-kit, default techno) and the extra kit `rec` (the recordings the sampler and the recorder add, `rec-<instance letter>`
// on a test instance), and the stream process says `kit:techno+rec` in its heartbeat. This file answers such a name the way the stream resolves it
// (generator/src/kit.mjs ladeKits): the sounds of the base kit keep their notes, the sounds of the extra kit count from ZUSATZ_NOTE, and a sound
// name both parts hold is the one of the later part. Pure apart from reading the kit.json of the parts; the kit folder is handed in so the tests
// need no real one.
import fs from 'node:fs';
import path from 'node:path';
import { KIT_NAME } from '../../project/model.ts';
import { kitsOrdnerVorgabe } from '../../paths.ts';

/** The note of the first sound of the extra kit: the stream and the core count the extra kit from here (generator/src/kit.mjs ZUSATZ_NOTE). */
export const ZUSATZ_NOTE = 128;

export type VerbundKlang = { note: number; name: string; aus: string; ueberdeckt?: string };
export type VerbundName = { name: string; varianten: number; sekunden: (number | null)[]; aus: string[]; ring?: number };
export type Verbund = { name: string; teile: string[]; klaenge: VerbundKlang[]; namen: VerbundName[]; text: string };
export type VerbundFehler = { code: number; grund: string; text: string };

/** The parts of a composite name ("techno+rec" -> ["techno", "rec"]); null for a name without a plus (a plain kit). */
export const teileVon = (name: string): string[] | null => (name.includes('+') ? name.split('+') : null);

type Roh = { name: string; note: number; frames: number | null };
type KlangRoh = { name: string; note: number; frames?: unknown };
const istKlang = (k: unknown): k is KlangRoh => {
  const o = k as { name?: unknown; note?: unknown } | null;
  return typeof o === 'object' && o !== null && typeof o.name === 'string' && Number.isInteger(o.note);
};

function leseTeil(wurzel: string, name: string): Roh[] | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(wurzel, name, 'kit.json'), 'utf8')) as { klaenge?: unknown };
    if (!Array.isArray(j.klaenge)) return null;
    return j.klaenge.filter(istKlang)
      .map((k) => ({ name: k.name, note: k.note, frames: typeof k.frames === 'number' && k.frames >= 0 ? k.frames : null }));
  } catch { return null; }
}

/**
 * The sounds of a composite as the stream resolves them, each with the part it comes from. A part that is no kit of the folder is named in the
 * refusal (404 kit_unbekannt): the stream process started with a missing extra kit plays the base kit alone, so the text says that too.
 */
export function verbundZeige(name: string, wurzel: string = kitsOrdnerVorgabe()): Verbund | VerbundFehler {
  const teile = teileVon(name) ?? [name];
  if (teile.length !== 2 || teile.some((t) => !KIT_NAME.test(t))) {
    const text = `${name}: a composite kit is <base>+<extra>, two kit names (a-z, 0-9, _ and -) joined by one plus`;
    return { code: 400, grund: 'argument_ungueltig', text };
  }
  const roh = teile.map((t) => leseTeil(wurzel, t));
  const fehlt = teile.filter((_, i) => roh[i] === null);
  if (fehlt.length > 0) {
    const nur = roh[0] !== null ? ` A stream started with it plays ${teile[0]} alone.` : '';
    return { code: 404, grund: 'kit_unbekannt', text: `${name}: the part ${fehlt.join(' and ')} is not in the kit folder.${nur}` };
  }
  const aufgeloest = new Map<string, VerbundKlang & { frames: number | null }>();
  const zahl = new Map<string, number>();
  teile.forEach((teil, i) => {
    for (const k of roh[i]!) {
      const alt = aufgeloest.get(k.name);
      const note = i === 0 ? k.note : ZUSATZ_NOTE + k.note;
      aufgeloest.set(k.name, { note, name: k.name, aus: teil, frames: k.frames, ...(alt ? { ueberdeckt: alt.aus } : {}) });
      const stamm = k.name.split(':')[0];
      zahl.set(stamm, (zahl.get(stamm) ?? 0) + 1);
    }
  });
  const klaenge = [...aufgeloest.values()].map(({ frames: _f, ...k }) => k);
  const jeStamm = new Map<string, { sekunden: (number | null)[]; aus: Set<string> }>();
  for (const k of aufgeloest.values()) {
    const stamm = k.name.split(':')[0];
    const e = jeStamm.get(stamm) ?? jeStamm.set(stamm, { sekunden: [], aus: new Set() }).get(stamm)!;
    e.sekunden.push(k.frames === null ? null : Math.round(k.frames / 48000 * 100) / 100);
    e.aus.add(k.aus);
  }
  // the stream wraps the variant number over the variants of BOTH parts together (the count of a sound name adds up),
  // so a name both parts hold has a ring that is longer than its variants
  const namen = [...jeStamm].map(([n, e]): VerbundName => ({
    name: n, varianten: e.sekunden.length, sekunden: e.sekunden, aus: [...e.aus],
    ...(zahl.get(n) !== e.sekunden.length ? { ring: zahl.get(n)! } : {}),
  }));
  const ueber = klaenge.filter((k) => k.ueberdeckt !== undefined).length;
  const ring = namen.filter((n) => n.ring !== undefined).map((n) => n.name);
  const kopf = `${name}: ${teile[0]} (${roh[0]!.length} sounds) and ${teile[1]} (${roh[1]!.length} sounds) as a stream plays them; `
    + `the sounds of ${teile[1]} count from note ${ZUSATZ_NOTE}. `;
  const beide = ueber > 0
    ? `${ueber} sound name${ueber === 1 ? ' is' : 's are'} in both parts: the later part (${teile[1]}) wins, as the stream resolves it `
      + `(ueberdeckt names the part it hides). `
    : 'No sound name is in both parts, so every name is as its own part has it. ';
  const ringText = ring.length > 0
    ? `The variant number of ${ring.join(', ')} wraps over the variants of both parts together (ring), `
      + 'so a variant number past the real ones is dropped silently.'
    : '';
  return { name, teile, klaenge, namen, text: (kopf + beide + ringText).trim() };
}

/** The stream facts of a kit stream: `kit_teile` names the parts when the target the stream reports (`kit:techno+rec`) is a composite. */
export function kitTeileFeld(ziel: unknown): { kit_teile?: string[] } {
  const teile = typeof ziel === 'string' && ziel.startsWith('kit:') ? teileVon(ziel.slice(4)) : null;
  return teile ? { kit_teile: teile } : {};
}
