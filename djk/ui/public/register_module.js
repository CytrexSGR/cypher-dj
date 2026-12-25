// What a controller target is called: the module of the studio it belongs to, its name inside it, and the project track names behind the core slots
// (split out of register_view.js for its size).
import { bkSpuren } from './bk_slot.js';
import { chainSlotOf } from './chain_names.js';
import { containerName, playerKanal, stromAbgriff, stromKanal, stromName } from './kanaele.js';
import { pultContainerPfad, pultContainerPlayer } from './pult.js';

let spurNamenVonSlot = new Map();   // core slot ("2") -> name of the project track that owns it, set from the open project (setzeSpurNamen)
/** {slot -> track name} of the Baukasten tracks of a project: the n-th bk track of the playback by ascending nr owns the core rows spur/<n>/ (bkSlot in project/model.ts; parked tracks have none). A track without a name is left out. */
export function spurSlotNamen(projekt) {
  const alle = bkSpuren(projekt);
  return new Map(alle.flatMap((s, i) => (s.name ? [[String(i + 1), String(s.name)]] : [])));
}
/** Tell the page which project track owns which core slot (null: unknown, targets read "Track <slot>" again). */
export function setzeSpurNamen(projekt) { spurNamenVonSlot = spurSlotNamen(projekt); }

/** The effect slot 2 and up a target sits on ("master.3/bk/1" or "pad/1.2/bk/1"): {strip, slot, rest}, else null. Slot 1 is the strip itself. */
export function effektSlot(ziel) {
  const t = String(ziel).split('/');
  for (const n of [1, 2]) {
    const s = chainSlotOf(t.slice(0, n).join('/'));
    if (s && s.slot > 1) return { strip: s.strip, slot: s.slot, rest: t.slice(n) };
  }
  return null;
}

const streamName = (n) => (stromName(Number(n)) === `S${n}` ? `Stream ${n}` : { 1: 'Drums', 2: 'Bass', 3: 'Melody' }[n]);

/** The module of the studio a target belongs to, by its path: {id, name}. An effect slot belongs to its strip, a player to the container it plays in. */
export function modulVon(ziel) {
  const slot = effektSlot(ziel);
  if (slot) return modulVon([slot.strip, ...slot.rest].join('/'));
  const t = String(ziel).split('/'), n = t[1];
  const spieler = t[0] === 'deck' && !containerName(playerKanal(n)) ? pultContainerPfad[pultContainerPlayer.indexOf(Number(n))] : undefined;
  if (spieler) return modulVon(`${spieler}/fader`);
  const letter = containerName(`${t[0]}/${n}`);   // a container strip (deck/1, deck/2, pad/1, pad/2) is named by its place letter
  if (letter) return { id: `${t[0]}/${n}`, name: `Container ${letter}` };
  if (t[0] === 'erz') return { id: stromKanal(n), name: streamName(n) };
  if (t[0] === 'strom') return { id: stromAbgriff(n), name: `${streamName(n)} instrument` };   // the core rows of a stream's instrument
  if (t[0] === 'plug') return { id: `plug/${n}`, name: `Plugin ${n}` };
  if (t[0] === 'plugi') return { id: `plugi/${n}`, name: `Plugin instrument ${n}` };
  if (t[0] === 'fx') return { id: `fx/${n}`, name: n === '3' ? 'FX3 Remix' : `FX${n}` };
  if (t[0] === 'spur') return { id: `spur/${n}`, name: spurNamenVonSlot.get(n) ?? `Track ${n}` };
  if (t[0] === 'rack') return { id: `rack/${n}`, name: `Rack ${n}` };   // a rack macro row rack/<slot>/m1..m4
  if (t[0] === 'steuermakro') return { id: 'steuermakro', name: 'Controller macros' };
  if (t[0] === 'grp') return { id: `grp/${n}`, name: `Group ${n}` };
  if (t[0] === 'ret') return { id: `ret/${n}`, name: `Return ${n}` };
  if (t[0] === 'bus') return { id: `bus/${n}`, name: `Bus ${n}` };
  if (t[0] === 'modul' && n === 'desk') return { id: 'modul/desk', name: 'Dub desk and morph' };
  if (t[0] === 'modul' && n === 'snap') return { id: 'modul/snap', name: 'Snap back' };   // held keys of tweak and snap back (areas/snap_back)
  if (t[0] === 'modul' && n === 'throw') return { id: 'modul/throw', name: 'Send throws' };   // held send throws (areas/lernziele/send_throw.ts)
  if (t[0] === 'modul' && n === 'practice') return { id: 'modul/practice', name: 'Practice room' };
  if (t[0] === 'modul' && n) return { id: `modul/${n}`, name: `Module ${n}` };
  if (t[0] === 'seite' || t[0] === '<kanal>') return { id: 'graph', name: 'Graph knobs (Maschine)' };
  const fest = { color: 'Color FX', duck: 'Ducking', xfader: 'Crossfader', master: 'Master', ansicht: 'S8 screens', cue: 'Cue', keylock: 'Keylock', aufnahme: 'Live recorder', ins: 'Inserts', pm: 'Project master', spektrum: 'Spectrum', arr: 'Arrangement' }[t[0]];
  return { id: t[0], name: fest ?? t[0] };
}

// Readable names of the path parts after the module ("deck/1/eq/tief" -> "EQ low"); unknown parts stay as they are.
const TEIL = { fader: 'fader', trim: 'trim', eq: 'EQ', tief: 'low', mitte: 'mid', hoch: 'high', filter: 'filter', send: 'send', xseite: 'crossfader side', ziel: 'target',
  komp: 'comp', schwelle: 'threshold', ratio: 'ratio', attack: 'attack', release: 'release', makeup: 'makeup', mix: 'mix', sc: 'sidechain', stem: 'stem', gate: 'gate',
  hysterese: 'hysteresis', bereich: 'range', hold: 'hold', util: 'utility', balance: 'balance', breite: 'width', bassmono: 'bass mono', mb: 'multiband',
  grenze_tief: 'split low', grenze_hoch: 'split high', knie: 'knee', lim: 'limiter', decke: 'ceiling', abklingen: 'decay', pan: 'pan', pegel: 'level', kleber: 'glue',
  notenwert: 'note length', rueckkopplung: 'feedback', rueckweg: 'return', tiefe: 'depth', art: 'type', param: 'parameter', pre: 'pre-delay', decay: 'decay',
  groesse: 'size', highcut: 'high cut', fahne: 'tail', hall: 'reverb', blend: 'blend', drums: 'drums', bass: 'bass', vocals: 'vocals', other: 'other',
  // switches and deck actions (a button or pad drives them)
  kill: 'kill', pfl: 'PFL', split: 'split', mute: 'mute', solo: 'solo', an: 'on', umgehen: 'bypass', phase_l: 'phase L', phase_r: 'phase R', tausch: 'swap', dc: 'DC filter', propq: 'proportional Q',
  play: 'play', cue: 'cue', hotcue: 'hotcue', hotcue_setzen: 'set hotcue', loop: 'loop', loop_laenge: 'loop length', sprung_plus: 'jump +', sprung_minus: 'jump -', nudge: 'nudge',
  tap: 'tap', slip: 'slip', laden: 'load', roll: 'roll', kanal: 'channel', start_stopp: 'play / stop',
  // the rows of the project's inserts
  schp: 'sidechain high-pass', typ: 'type', steil: 'slope', platz: 'placement', kurve: 'curve', dyn: 'dynamic', dyn_attack: 'dynamic attack',
  dyn_release: 'dynamic release', saett: 'saturator', trans: 'transient', angriff: 'attack', halten: 'sustain', bild: 'imager', breite_tief: 'width low',
  breite_mitte: 'width mid', breite_hoch: 'width high', mono_unter: 'mono below', bk: 'modular', q: 'Q' };
// numbered parts: EQ and multiband bands (b1, d1), the upward stages of the multiband, the knobs of an insert
const NUMBERED = { b: 'band', d: 'band', u: 'upward', k: 'knob' };
const teil = (x) => TEIL[x] ?? x.replace(/^([bduk])(\d+)$/, (_, c, n) => `${NUMBERED[c]} ${n}`);
const KNOPF_ORT = /^(?:(?:deck|pad|place|loops|bus|erz|fx)\/\d+|master)(?:\.\d+)? /;   // "deck/1 Hold Half": the module already says where
// the modules whose path has a number after the name (the strips of the console among them): both parts name the module, not the control
const MIT_NUMMER = new Set([...pultContainerPfad.map((p) => p.split('/')[0]), 'erz', 'fx', 'spur', 'grp', 'ret', 'bus', 'modul', 'rack', 'strom', 'plug', 'plugi']);
const EFFECT_ROWS = new Set(['bk', 'on', 'mix']);   // rows of the first effect of a strip: its slot has no number in the path (deck/1/bk/6)
/** What a target is called inside its module: the knob name of a graph where one is known, "Param n" for a graph knob without one, else the path parts in words. The rows of an
 *  effect slot say which effect ("Effect 1: Filter"), so the Filter of an effect does not read like the Filter of its strip. */
export function zielLabel(pfad, knopfName) {
  const slot = effektSlot(pfad);
  if (slot) return `Effect ${slot.slot}: ${rowLabel([slot.strip, ...slot.rest].join('/'), knopfName)}`;
  const t = String(pfad).split('/'), rest = chainSlotOf(t.slice(0, 2).join('/')) ? t.slice(2) : chainSlotOf(t[0]) ? t.slice(1) : [];
  return `${EFFECT_ROWS.has(rest[0]) ? 'Effect 1: ' : ''}${rowLabel(pfad, knopfName)}`;
}
function rowLabel(pfad, knopfName) {
  if (knopfName) return knopfName.replace(KNOPF_ORT, '');
  const t = String(pfad).split('/');
  const rest = MIT_NUMMER.has(t[0]) ? t.slice(2) : t.slice(1);
  if (rest.length === 0) return modulVon(pfad).name;
  if (rest[0] === 'bk' && rest.length === 2) return `Param ${rest[1]}`;
  if (t[0] === 'rack' && /^m[1-4]$/.test(rest[0])) return `Macro ${rest[0][1]}`;
  if ((t[0] === 'plug' || t[0] === 'plugi') && /^k\d+$/.test(rest[0])) return `Knob ${rest[0].slice(1)}`;
  const text = rest.map(teil).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
