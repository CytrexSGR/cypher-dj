// The production sheet: the project field `sheet`, the command sheet_set, its limits, undo, and old projects without the field.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { kopie, tmpOrdner } from './support/project.mjs';
import path from 'node:path';
import { installiere, El } from './helpers/pages_mock.mjs';
import { bindeMarker } from '../public/production/marker_operation.js';
import { sheetFlag, sheetLines, sheetPartLine } from '../public/production/sheet.js';

const set = (args) => ({ befehl: 'sheet_set', ...args });
const lauf = (p, ...befehle) => fuehreListeAus(kopie(p), befehle).projekt;
const grund = (p, args) => { try { lauf(p, set(args)); return null; } catch (e) { return e.grund; } };
const PARTS = [{ name: 'intro', lead: 'kick', bed: ['noise'], level_db: -6, bright_db: -10 },
  { name: 'drop', lead: 'acid', support: ['kick', 'hats'], level_db: 0, bright_db: 0 }];

test('sheet_set creates the sheet with pass 1, replaces only the given fields and appends the sentences of the human', () => {
  const p = neuesProjekt('x');
  assert.equal('sheet' in p, false);
  const a = lauf(p, set({ genre: 'acid techno', say: '  one figure, the filter tells the story  ' }));
  assert.deepEqual(a.sheet, { genre: 'acid techno', pass: 1, words: ['one figure, the filter tells the story'] });
  const b = lauf(a, set({ pass: 3, parts: PARTS, reference: 'my set of last week', open: ['bass too long'] }), set({ say: 'harder' }));
  assert.equal(b.sheet.genre, 'acid techno');
  assert.equal(b.sheet.pass, 3);
  assert.deepEqual(b.sheet.parts, PARTS);
  assert.deepEqual(b.sheet.words, ['one figure, the filter tells the story', 'harder']);
  assert.equal(pruefeFehler(b), null);
  const c = lauf(b, set({ reference: '', open: [], parts: [] }));
  assert.deepEqual(Object.keys(c.sheet).sort(), ['genre', 'pass', 'words']);
  assert.equal('sheet' in lauf(c, set({ remove: true })), false);
});

test('one role per track and part, limits and unknown fields are refused; a refusal changes nothing', () => {
  const p = lauf(neuesProjekt('x'), set({ genre: 'techno' }));
  assert.equal(grund(neuesProjekt('x'), { pass: 2 }), 'argument_ungueltig', 'genre is needed the first time');
  for (const bad of [{ colour: 1 }, { words: ['x'] }]) assert.equal(grund(p, bad), 'argument_unbekannt', JSON.stringify(bad));
  for (const bad of [{}, { pass: 0 }, { pass: 8 }, { genre: '' }, { say: '' }, { remove: true, pass: 2 },
    { parts: [{ name: 'a' }] }, { parts: [{ name: 'a', lead: 'k', support: ['k'] }] }, { parts: [{ name: 'a', lead: 'k', support: ['h'], bed: ['h'] }] },
    { parts: [{ name: 'a', lead: 'k', level_db: 1 }] }, { parts: [{ name: 'a', lead: 'k', loud: 1 }] }, { open: [7] }]) {
    assert.equal(grund(p, bad), 'argument_ungueltig', JSON.stringify(bad));
  }
  assert.deepEqual(p.sheet, { genre: 'techno', pass: 1 });
});

test('the words of the human are never replaced or lost: a full list refuses another sentence', () => {
  let p = lauf(neuesProjekt('x'), set({ genre: 'techno' }));
  for (let i = 0; i < 64; i += 1) p = lauf(p, set({ say: `sentence ${i}` }));
  assert.equal(p.sheet.words.length, 64);
  assert.equal(grund(p, { say: 'one more' }), 'argument_ungueltig');
});

test('a project with a sheet checks; the field is refused in the live container and when damaged', () => {
  const p = lauf(neuesProjekt('x'), set({ genre: 'techno', parts: PARTS }));
  assert.equal(pruefeFehler(p), null);
  assert.match(String(pruefeFehler({ ...kopie(p), sheet: { genre: 'techno' } })), /sheet/);
  assert.match(String(pruefeFehler({ ...kopie(p), live: true })), /sheet|live/);
  assert.throws(() => lauf({ ...neuesProjekt('x'), live: true }, set({ genre: 'techno' })), (e) => e.grund === 'tracker_live');
});

test('one undo step takes the sheet back', (t) => {
  const v = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { zeitgeber: false });
  const eins = aendere(v, neuesProjekt('x'), [set({ genre: 'techno' })], { quelle: 'cypher', label: 'Production sheet' });
  assert.equal(eins.projekt.sheet.genre, 'techno');
  assert.equal('sheet' in rueckgaengig(v, eins.projekt, { quelle: 'andreas' }).projekt, false);
});

test('the lines of the page: parts with their roles, open points and the sentences of the human', () => {
  const s = { genre: 'acid techno', pass: 3, reference: 'r', parts: PARTS, open: ['o'], words: ['w'] };
  assert.equal(sheetFlag(s), 'SHEET 3/7');
  assert.equal(sheetPartLine(PARTS[1]), 'drop: lead acid · support kick, hats · level 0 dB, bright 0 dB');
  assert.deepEqual(sheetLines(s).map((l) => l.text), ['acid techno · pass 3 of 7: arrangement', 'Reference: r',
    'intro: lead kick · bed noise · level -6 dB, bright -10 dB', 'drop: lead acid · support kick, hats · level 0 dB, bright 0 dB', 'Open: o', 'You said: w']);
});

test('the page shows one flag at the right end of the marker strip, only when the project has a sheet', () => {
  const baue = (extra) => {
    installiere();
    const leiste = new El('div'), neu = new El('button');
    const projekt = { tempo_bpm: 134, taktart: [4, 4], loop: { an: false, von_beat: 0, bis_beat: 16 }, rev: 1, spuren: [], ...extra };
    const ctx = { st: { projekt, slug: 'p', ansicht: { beat0: 0, pxProBeat: 10 }, raster: 'beat', start: 0, sichtbar: true },
      $: (n) => ({ 'marker-leiste': leiste, 'marker-neu': neu })[n], melde: () => {}, aendere: async () => true, springeZu: () => {}, breite: () => 800,
      beimBild: [], beimProjekt: [] };
    bindeMarker(ctx);
    for (const f of ctx.beimProjekt) f(projekt, false);
    for (const f of ctx.beimBild) f(0);
    return leiste.querySelectorAll('[data-p="sheet"]').filter((b) => b.style.display !== 'none');
  };
  assert.equal(baue({}).length, 0);
  assert.equal(baue({ sheet: { genre: 'g', pass: 2 }, live: true }).length, 0);
  assert.deepEqual(baue({ sheet: { genre: 'g', pass: 2 } }).map((b) => b.textContent), ['SHEET 2/7']);
});
