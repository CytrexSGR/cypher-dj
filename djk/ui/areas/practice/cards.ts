// Practice room, the exercises as data: one JSON file per card in djk/starter/practice. A card names the two factory boxes it puts on two empty
// places and how strict its three levels are.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Exercise } from './judge.ts';

export interface Level { tol: number; count: boolean; lamp: boolean }   // tol in beats; which helps the level still gives
export interface Card {
  id: string; kind: Exercise; name: string; how: string;   // how: one sentence, {a} and {b} are the channel numbers
  bpm: number; fader_db: number;
  places: [{ werk: string }, { werk: string }];
  levels: [Level, Level, Level];
}

export const CARD_FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'starter', 'practice');
const ORDER = ['bass-one', 'bass-swap'];   // the order the one key steps through

function check(c: Card, name: string): Card {
  const ok = c.id === name && (c.kind === 'one' || c.kind === 'swap') && typeof c.name === 'string' && typeof c.how === 'string' && c.bpm >= 60 && c.bpm <= 200
    && Number.isFinite(c.fader_db) && c.places?.length === 2 && c.places.every((p) => typeof p.werk === 'string') && c.levels?.length === 3
    && c.levels.every((l) => l.tol > 0 && typeof l.count === 'boolean' && typeof l.lamp === 'boolean');
  if (!ok) throw new Error(`practice card ${name} is not usable`);
  return c;
}

export function loadCards(folder = CARD_FOLDER): Card[] {
  return ORDER.map((name) => check(JSON.parse(fs.readFileSync(path.join(folder, `${name}.json`), 'utf8')) as Card, name));
}
