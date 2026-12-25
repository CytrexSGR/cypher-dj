// Fixtures of the LIFE tests: one project per kind of track a machine can hold, with the patterns the rules are about.
import { fuehreListeAus } from '../../project/commands.ts';
import { livePlayer } from './project.mjs';

export const ALL_KNOBS = new Set(Array.from({ length: 64 }, (_, i) => i));
export const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
export const run = (p, ...b) => fuehreListeAus(p, b).projekt;
export const members = (p) => { const g = p.gruppen.find((x) => x.maschine); return { g, spuren: p.spuren.filter((s) => s.ausgang?.id === g.id) }; };

let nr = 0;
export const note = (beat, ton, vel = 100, laenge = 0.25, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel, ...extra });
export const cell = (noten, extra = {}) => ({ name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const steps = (pattern, ton, vel = 100) => [...pattern].flatMap((c, i) => (c === '.' ? [] : [note(i / 4, ton, c === 'X' ? 127 : c === 'o' ? 60 : vel)]));

/** A techno drum pattern on a drum graph: four on the floor, clap on 2 and 4, 16th hats, a syncopated perc. */
export const TECHNO = () => cell([
  ...steps('x...x...x...x...', 36), ...steps('....x.......x...', 39), ...steps('xoxoxoxoxoxoxoxo', 42, 90), ...steps('..x..x....x..x..', 50, 80),
]);
/** An acid line in A minor: sixteenths with one figure. */
export const ACID = () => cell([0, 1, 3, 4, 6, 7, 8, 10, 11, 12, 14].map((i) => note(i / 4, [33, 33, 45, 33, 36, 33, 40, 33, 43, 33, 38][[0, 1, 3, 4, 6, 7, 8, 10, 11, 12, 14].indexOf(i)], 100, 0.125)));
/** Am, F, C, G as stabs: a synth track with chords. */
export const CHORDS = () => cell([[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]].flatMap((c, i) => c.map((t) => note(i, t, 90, 0.5))));
/** A sliced two-step break: the pitch names the slice. */
export const BREAK = () => cell([0, 2, 4, 6, 7, 9, 10, 12, 14, 15].map((i) => note(i / 4, i, 100, 0.25)));

export function freeBox(graphs, cells) {
  let p = run(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: graphs });
  members(p).spuren.forEach((s, i) => { if (cells[i]) p = run(p, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: cells[i] }); });
  return p;
}
export function machine(typ, cells) {
  let p = run(live(), { befehl: 'maschine_neu', platz: 1, typ });
  members(p).spuren.forEach((s, i) => { if (cells[i]) p = run(p, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: cells[i] }); });
  return p;
}
