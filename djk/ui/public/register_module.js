// The module of the studio a controller target belongs to, and the project track names behind the core slots (split out of register_view.js for its size).
import { containerName, stromKanal, stromName } from './kanaele.js';

let spurNamenVonSlot = new Map();   // core slot ("2") -> name of the project track that owns it, set from the open project (setzeSpurNamen)
/** {slot -> track name} of the Baukasten tracks of a project: the n-th bk track by ascending nr owns the core rows spur/<n>/ (bkSlot in project/model.ts). A track without a name is left out. */
export function spurSlotNamen(projekt) {
  const alle = (projekt?.spuren ?? []).filter((s) => s?.geraet?.art === 'intern' && s.geraet.name === 'bk').sort((a, b) => a.nr - b.nr);
  return new Map(alle.flatMap((s, i) => (s.name ? [[String(i + 1), String(s.name)]] : [])));
}
/** Tell the page which project track owns which core slot (null: unknown, targets read "Track <slot>" again). */
export function setzeSpurNamen(projekt) { spurNamenVonSlot = spurSlotNamen(projekt); }

/** The module of the studio a target belongs to, by its path: {id, name}. */
export function modulVon(ziel) {
  const t = String(ziel).split('/'), n = t[1];
  const letter = containerName(`${t[0]}/${n}`);   // a container strip (deck/1, deck/2, pad/1, pad/2) is named by its place letter
  if (letter) return { id: `${t[0]}/${n}`, name: `Container ${letter}` };
  if (t[0] === 'erz') return { id: stromKanal(n), name: stromName(Number(n)) === `S${n}` ? `Stream ${n}` : { 1: 'Drums', 2: 'Bass', 3: 'Melody' }[n] };
  if (t[0] === 'fx') return { id: `fx/${n}`, name: n === '3' ? 'FX3 Remix' : `FX${n}` };
  if (t[0] === 'spur') return { id: `spur/${n}`, name: spurNamenVonSlot.get(n) ?? `Track ${n}` };
  if (t[0] === 'rack') return { id: `rack/${n}`, name: `Rack ${n}` };   // a rack macro row rack/<slot>/m1..m4
  if (t[0] === 'steuermakro') return { id: 'steuermakro', name: 'Controller macros' };
  if (t[0] === 'grp') return { id: `grp/${n}`, name: `Group ${n}` };
  if (t[0] === 'ret') return { id: `ret/${n}`, name: `Return ${n}` };
  if (t[0] === 'bus') return { id: `bus/${n}`, name: `Bus ${n}` };
  if (t[0] === 'modul' && n) return { id: `modul/${n}`, name: `Module ${n}` };
  if (t[0] === 'seite' || t[0] === '<kanal>') return { id: 'graph', name: 'Graph knobs (Maschine)' };
  const fest = { color: 'Color FX', duck: 'Ducking', xfader: 'Crossfader', master: 'Master', ansicht: 'S8 screens', cue: 'Cue', keylock: 'Keylock', aufnahme: 'Live recorder', ins: 'Inserts', pm: 'Project master', spektrum: 'Spectrum' }[t[0]];
  return { id: t[0], name: fest ?? t[0] };
}
