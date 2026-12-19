// The ONE exception table of the controller presets (areas/controller/werk/ausnahmen.json, ADR 046), read by the controller tests.
// Before it, the same lists stood in build_pages.py and in two tests, each with its own copy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PFAD = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'areas', 'controller', 'werk', 'ausnahmen.json');
const tabelle = JSON.parse(fs.readFileSync(PFAD, 'utf8'));

export const AUSNAHMEN_PFAD = PFAD;
// presets whose program order is a decision made by hand: no run overwrites them (a Set of graph names)
export const HAND_GEPFLEGT = new Set(Object.keys(tabelle.hand_gepflegt));
// knobs a panel shows but a hand does not drive (graph -> Set of knob numbers)
export const HAND_GESPERRT = Object.fromEntries(Object.entries(tabelle.hand_gesperrt).map(([g, e]) => [g, new Set(e.knoepfe)]));
// panel knobs that are meant to be in no program (graph -> {knob: {grund, seit}}); empty on purpose
export const OHNE_PROGRAMM = tabelle.ohne_programm;
// every entry of every class as [graph, entry]; each entry must have a reason and a date (see pruefeEintrag)
export function eintraege() {
  const knoepfe = Object.entries(OHNE_PROGRAMM).flatMap(([g, k]) => Object.values(k).map((e) => [g, e]));
  return [...Object.entries(tabelle.hand_gepflegt), ...Object.entries(tabelle.hand_gesperrt), ...knoepfe];
}
// what is wrong with one entry: a reason of more than 20 characters and a date yyyy-mm-dd
export function pruefeEintrag(e) {
  const f = [];
  if (!(e && typeof e.grund === 'string' && e.grund.length > 20)) f.push('a reason');
  if (!(e && typeof e.seit === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.seit))) f.push('a date');
  return f;
}
