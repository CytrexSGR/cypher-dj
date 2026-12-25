// The cell writer and the UNDO history of the compact deck (maschine/deck_bearbeiten.js, no DOM): the routes of the large faces (POST /maschine/noten for an edit
// of notes only, POST /maschine/zelle for anything else), the cell shown at once, the drawn-ahead cell dropped when the project has the server's version,
// and a page-local history per cell (UNDO / REDO) that a refused write does not fill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baueBearbeiter } from '../public/maschine/deck_bearbeiten.js';
import { schalte, markiere } from '../public/maschine/deck_gesten.js';
import * as LL from '../public/maschine/lowline.js';
import { neuerDeckServer } from './helpers/deck_server.mjs';

const note = (beat, ton, vel = 100, laenge = 0.25) => ({ id: `n${beat}`, beat, ton, vel, laenge });
const zelle = (noten = []) => ({ id: 'z', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten });
const spur = (nr, mzellen) => ({ id: `s${nr}`, nr, ausgang: { art: 'gruppe', id: 'g' }, mzellen });
const warte = async () => { for (let i = 0; i < 10; i++) await new Promise((ok) => setImmediate(ok)); };

function bau({ antwort, spuren } = {}) {
  const k = { posts: [], projekt: { spuren: spuren ?? [spur(1, [zelle([note(0, 36)])]), spur(2, [null])] }, zeichnet: 0, serverZellen: new Map() };
  const echt = neuerDeckServer(k);
  antwort ??= echt;
  k.sende = (pfad, daten) => { k.posts.push([pfad, daten]); return Promise.resolve(antwort(pfad, daten)); };
  k.ed = baueBearbeiter({ platz: 2, sende: k.sende, projekt: () => k.projekt, stand: () => ({ gruppe_id: 'g' }), beiAenderung: () => { k.zeichnet++; } });
  return k;
}

test('a note-only edit of a cell the project has goes out as a note diff (POST /maschine/noten), the cell is shown at once', async () => {
  const k = bau();
  const alt = k.ed.zelle(1, 1);
  k.ed.schreibe(1, 1, schalte('takt16', alt, 4, 1));
  assert.equal(k.ed.zelle(1, 1).noten.length, 2, 'drawn ahead');
  await warte();
  assert.equal(k.posts.length, 1);
  assert.equal(k.posts[0][0], '/maschine/noten');
  assert.equal(k.posts[0][1].platz, 2);
  assert.equal(k.posts[0][1].spur, 1);
  assert.equal(k.posts[0][1].slot, 1);
  assert.deepEqual(k.posts[0][1].weg, []);
  assert.equal(k.posts[0][1].dazu.length, 1);
  assert.equal(k.posts[0][1].dazu[0].beat, 1);
});

test('a slot without a cell is written as a whole cell (POST /maschine/zelle)', async () => {
  const k = bau();
  k.ed.schreibe(2, 1, schalte('takt16', null, 2, 1));
  await warte();
  assert.equal(k.posts.length, 1);
  assert.equal(k.posts[0][0], '/maschine/zelle');
  assert.deepEqual([k.posts[0][1].platz, k.posts[0][1].spur, k.posts[0][1].slot], [2, 2, 1]);
  assert.equal(k.posts[0][1].zelle.name, 'P1');
  assert.equal(k.posts[0][1].zelle.noten.length, 1);
});

test('an edit that changes more than the notes (LOWLINE lanes) is a whole-cell write', async () => {
  const k = bau({ spuren: [spur(1, [zelle([note(0, 40)])])] });
  k.ed.schreibe(1, 1, markiere('lowline', k.ed.zelle(1, 1), 0, 1, 'akzent'));
  await warte();
  assert.equal(k.posts[0][0], '/maschine/zelle');
  assert.ok(LL.schritteAusZelle(k.posts[0][1].zelle, 16)[0].acc > 0);
});

test('the project overlay shows the drawn-ahead cell; it goes when the project has another version and nothing is in flight', async () => {
  const k = bau();
  k.ed.schreibe(1, 1, schalte('takt16', k.ed.zelle(1, 1), 4, 1));
  const mit = k.ed.projektMit(k.projekt);
  assert.notEqual(mit, k.projekt);
  assert.equal(mit.spuren[0].mzellen[0].noten.length, 2);
  assert.equal(k.projekt.spuren[0].mzellen[0].noten.length, 1, 'the project object is never changed');
  await warte();
  k.ed.abgleich();
  assert.equal(k.ed.zelle(1, 1).noten.length, 2, 'the project is still the old object: keep the cell shown');
  k.projekt = { spuren: [spur(1, [zelle([note(0, 36), note(1, 36)])]), spur(2, [null])] };   // the server's version
  k.ed.abgleich();
  assert.equal(k.ed.projektMit(k.projekt), k.projekt, 'nothing drawn ahead any more');
});

test('UNDO writes the cell before the last edit back; REDO writes the edit again; a new edit empties REDO', async () => {
  const k = bau();
  const vorher = k.ed.zelle(1, 1);
  assert.equal(k.ed.kannZurueck(), false);
  k.ed.schreibe(1, 1, schalte('takt16', vorher, 4, 1));
  await warte();
  assert.equal(k.ed.kannZurueck(), true);
  assert.equal(k.ed.kannVor(), false);
  k.posts.length = 0;
  k.ed.zurueck();
  assert.equal(k.ed.zelle(1, 1).noten.length, 1, 'the cell before is shown at once');
  await warte();
  assert.equal(k.posts.length, 1);
  assert.deepEqual(k.posts[0][1].weg.length, 1, 'the added note is taken out again');
  assert.equal(k.ed.kannZurueck(), false);
  assert.equal(k.ed.kannVor(), true);
  k.ed.vor();
  assert.equal(k.ed.zelle(1, 1).noten.length, 2);
  await warte();
  assert.equal(k.ed.kannVor(), false);
  k.ed.zurueck(); await warte();
  k.ed.schreibe(1, 1, schalte('takt16', k.ed.zelle(1, 1), 8, 1)); await warte();
  assert.equal(k.ed.kannVor(), false, 'a new edit empties REDO');
});

test('UNDO belongs to the cell edited last: two tracks are taken back in the order they were edited', async () => {
  const k = bau({ spuren: [spur(1, [zelle([note(0, 36)])]), spur(2, [zelle([note(0, 38)])])] });
  k.ed.schreibe(1, 1, schalte('takt16', k.ed.zelle(1, 1), 4, 1)); await warte();
  k.ed.schreibe(2, 1, schalte('takt16', k.ed.zelle(2, 1), 5, 1)); await warte();
  k.posts.length = 0;
  k.ed.zurueck(); await warte();
  assert.equal(k.posts[0][1].spur, 2);
  k.ed.zurueck(); await warte();
  assert.equal(k.posts[1][1].spur, 1);
  assert.equal(k.ed.kannZurueck(), false);
});

// Audit G2: what a recording or an agent wrote into the cell after the edit stays.
test('UNDO writes nothing over a note recorded after the edit', async () => {
  const k = bau();
  k.ed.schreibe(1, 1, schalte('takt16', k.ed.zelle(1, 1), 4, 1)); await warte();
  k.projekt = { spuren: [spur(1, [zelle([...k.ed.zelle(1, 1).noten, note(2, 50)])]), spur(2, [null])] };
  k.ed.abgleich();
  k.posts.length = 0;
  k.ed.zurueck(); await warte();
  assert.deepEqual(k.posts, []);
  assert.equal(k.ed.zelle(1, 1).noten.length, 3);
});

test('a refused write takes its history step back out and drops the drawn-ahead cell', async () => {
  const k = bau({ antwort: () => ({ ok: false, j: { text: 'no' } }) });
  k.ed.schreibe(1, 1, schalte('takt16', k.ed.zelle(1, 1), 4, 1));
  await warte();
  assert.equal(k.ed.kannZurueck(), false, 'nothing to take back');
  assert.equal(k.ed.zelle(1, 1).noten.length, 1, 'the project cell again');
});

test('a drag preview shows the cell without a write; the write at the end keeps the cell BEFORE the gesture for UNDO', async () => {
  const k = bau();
  const alt = k.ed.zelle(1, 1);
  k.ed.vorschau(1, 1, schalte('takt16', alt, 4, 1));
  k.ed.vorschau(1, 1, schalte('takt16', alt, 5, 1));
  assert.equal(k.posts.length, 0);
  assert.equal(k.ed.zelle(1, 1).noten.length, 2);
  assert.equal(k.ed.kannZurueck(), false);
  k.ed.schreibe(1, 1, schalte('takt16', alt, 5, 1), { alt });
  await warte();
  assert.equal(k.posts.length, 1);
  assert.deepEqual(k.posts[0][1].dazu.map((n) => n.beat), [1.25], 'the diff is against the project cell, not the preview');
  k.ed.zurueck(); await warte();
  assert.equal(k.ed.zelle(1, 1).noten.length, 1);
});

test('listeners are told when the history changes (the UNDO / REDO keys follow)', async () => {
  const k = bau();
  let n = 0;
  const ab = k.ed.abonniere(() => { n++; });
  k.ed.schreibe(1, 1, schalte('takt16', k.ed.zelle(1, 1), 4, 1)); await warte();
  assert.ok(n >= 1);
  const vorher = n;
  ab();
  k.ed.zurueck(); await warte();
  assert.equal(n, vorher, 'stopped');
});
