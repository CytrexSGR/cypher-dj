// GET /rack/zustand (drum rack, W1-C): the grid of a stream's kit as the rack draws it: one cell per sound with its name, variant, peaks hash and
// parameters, the names of the pattern that no sound answers to, and how many edits can still be undone.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { VERLAUF_MAX, zaehleSchritte } from '../../project/kit_history.ts';
import { SCHEMA3_SCHLUESSEL } from '../../project/kit_schema3.ts';
import { fassungVon, type ProjektZugriff } from '../../project/kit_rendition.ts';
import { liesUnbekannte } from './target.ts';
import { liesRohKit, teileDes, type RohKlang, type Teil } from './part.ts';
import type { PadParameter, RackPad, RackStrom, RackZustand } from './contract.ts';

const RATE = 48000;
const SCHEMA2 = ['halbton', 'attack_ms', 'release_ms', 'halten', 'choke'] as const;
const ms = (frames: number): number => Math.round(frames * 1000 / RATE * 100) / 100;

/** The parameters of a sound as the request side names them (frames of kit.json become milliseconds); only keys that are set. */
export function paramsVon(kl: Record<string, unknown>): PadParameter {
  const p: Record<string, unknown> = {};
  for (const k of SCHEMA2) if (Object.hasOwn(kl, k)) p[k] = kl[k];
  if (typeof kl.start === 'number') p.start_ms = ms(kl.start);
  if (typeof kl.ende === 'number') p.ende_ms = ms(kl.ende);
  if (Array.isArray(kl.tasten)) p.tasten = kl.tasten;
  for (const k of SCHEMA3_SCHLUESSEL) if (Object.hasOwn(kl, k)) p[k] = kl[k];
  return p as PadParameter;
}

// "bd:3" is the variant 3 of the bank bd; a name without a colon is a bank of one variant
const bankVon = (name: string): string => name.split(':')[0];
const varianteVon = (name: string): number => { const n = Number(name.split(':')[1]); return Number.isInteger(n) && n >= 0 ? n : 0; };

function zelle(teil: Teil, kl: RohKlang): RackPad {
  let stamp = '';
  try { const st = fs.statSync(path.join(teil.ordner, kl.datei)); stamp = `${st.size}/${st.mtimeMs}`; } catch { /* a missing file hashes as empty */ }
  const welle = crypto.createHash('sha1').update(`${kl.datei}\0${kl.frames}\0${stamp}`).digest('hex').slice(0, 12);
  return { note: teil.versatz + kl.note, name: bankVon(kl.name), variante: varianteVon(kl.name), welle, params: paramsVon(kl) };
}

export type ZustandsQuelle = { wurzel: string; muster: string; ziel: string; strom: RackStrom; zugriff?: ProjektZugriff | null };

export function baueZustand(q: ZustandsQuelle): RackZustand {
  const teile = teileDes(q.ziel, q.wurzel);
  const pads: RackPad[] = [];
  let schema: 1 | 2 | 3 = 1;
  for (const teil of teile) {
    const kit = liesRohKit(teil.ordner);
    if (kit === null) continue;
    if (kit.schema > schema) schema = kit.schema;
    for (const kl of kit.klaenge) pads.push(zelle(teil, kl));
  }
  pads.sort((a, b) => a.note - b.note);
  // the frozen version the open project plays: its recorded kit of the stream when that is a freeze of the base kit
  const eingetragen = q.zugriff?.stromKit?.(q.strom) ?? null;
  const fassung = eingetragen !== null && eingetragen !== teile[0].kit && fassungVon(path.join(q.wurzel, eingetragen)) === teile[0].kit ? eingetragen : null;
  return { ok: true, strom: q.strom, kit: q.ziel, teile: teile.map((t) => t.kit), fassung, schema, pads, unbekannt: liesUnbekannte(q.muster),
    rueckgaengig: Math.min(VERLAUF_MAX, teile.reduce((s, t) => s + zaehleSchritte(t.ordner), 0)), auswahl: null /* the route fills in the selected pad (learn.ts) */ };
}
