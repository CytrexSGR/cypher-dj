// The page place lists, letters and production limits come from pult.js (strand one-source-page, task T10).
// Value assertions hold before and after the rewrite. Modules that touch the DOM when they are imported (stems_view.js, seq_view.js,
// snap/snap_state.js, maschine/platz.js, werkbank/*_runde.js) and the files that only need a line check are read as source text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = (rel) => readFileSync(fileURLToPath(new URL(`../public/${rel}`, import.meta.url)), 'utf8');
const lines = (rel) => src(rel).split('\n').map((l) => l.trim());

test('PLAETZE of module_after_seq.js lists the places', async () => {
  const { PLAETZE } = await import('../public/module_after_seq.js');
  // U3: the places a SEQ deck can go to, so without the loop player place, which takes no other type
  assert.deepEqual([...PLAETZE], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(src('module_after_seq.js').includes('export const PLAETZE = WAHL_PLAETZE;'));
});

// These modules touch the DOM at import: the test reads their source.
for (const rel of ['stems_view.js', 'seq_view.js', 'snap/snap_state.js', 'maschine/platz.js']) {
  test(`${rel}: PLAETZE comes from pult.js`, () => {
    assert.ok(lines(rel).includes('const PLAETZE = pultPlaceNumbers;'), rel);
    assert.match(src(rel), /import \{[^}]*\bpultPlaceNumbers\b[^}]*\} from '\.{1,2}\/pult\.js';/);
  });
}

for (const rel of ['werkbank/mix_runde.js', 'werkbank/sound_runde.js']) {
  test(`${rel}: the place letters come from pult.js`, () => {
    assert.ok(lines(rel).includes('const PLAETZE = [...pultPlaceIds];'), rel);
    assert.match(src(rel), /import \{[^}]*\bpultPlaceIds\b[^}]*\} from '\.\.\/pult\.js';/);
  });
}

test('the machine place check of rawline.js is isPlace', () => {
  assert.ok(lines('maschine/rawline.js').includes('const platzOk = (platz) => isPlace(platz);'));
  assert.match(src('maschine/rawline.js'), /import \{[^}]*\bisPlace\b[^}]*\} from '\.\.\/pult\.js';/);
});

test('ladeMini keeps the place numbers only', async () => {
  const { ladeMini } = await import('../public/platz_mini.js');
  const set = ladeMini({ getItem: () => '[0,1,2,3,4,10,"1"]' });
  assert.deepEqual([...set].sort(), [1, 2, 3, 4]);
  assert.deepEqual([...ladeMini({ getItem: () => '[2,10]' })], [2]);
  assert.deepEqual([...ladeMini({ getItem: () => 'x' })], []);
  assert.ok(lines('platz_mini.js').includes('for (const p of pultPlaceNumbers) {'));
});

test('ANSCHLUSS_DECKS are the players of the deck places and frozen', async () => {
  const { ANSCHLUSS_DECKS } = await import('../public/anschluss/connection_model.js');
  assert.deepEqual([...ANSCHLUSS_DECKS], [1, 2]);
  assert.ok(Object.isFrozen(ANSCHLUSS_DECKS));
  assert.ok(lines('anschluss/connection_model.js').includes('export const ANSCHLUSS_DECKS = Object.freeze(pultDeckPlaces.map(playerOfPlace));'));
});

test('production limits come from pult.js', async () => {
  const g = await import('../public/production/limits.js');
  const pult = await import('../public/pult.js');
  assert.equal(g.MAX_SPUREN, 128);
  assert.equal(g.MAX_GRUPPEN, 16);
  assert.equal(g.MAX_RETURNS, 8);
  assert.equal(g.MAX_SPUREN, pult.pultArrTracks);
  assert.equal(g.MAX_GRUPPEN, pult.pultGroups);
  assert.equal(g.MAX_RETURNS, pult.pultArrReturns);
  const l = lines('production/limits.js');
  for (const name of ['MAX_SPUREN = pultArrTracks;', 'MAX_GRUPPEN = pultGroups;', 'MAX_RETURNS = pultArrReturns;']) {
    assert.ok(l.some((x) => x.startsWith(`export const ${name}`)), name);
  }
});

test('seq_field.js and snap_model.js iterate over the place numbers of pult.js', () => {
  assert.ok(lines('seq_field.js').some((l) => l.startsWith('const gilt = pultPlaceNumbers.filter((n) =>')));
  assert.ok(lines('snap/snap_model.js').some((l) => l.startsWith('return pultPlaceNumbers.filter((n) =>')));
});

// Decision D: a colour table keyed by places stays literal (payload) and its key set is tied to the generated place list here.
test('place colour tables have exactly the keys of the place list', async () => {
  const { pultPlaceNumbers } = await import('../public/pult.js');
  // U2: the three tables are gone, their colours come from the pult table through the page model
  for (const rel of ['stems_view.js', 'seq_view.js', 'maschine/gross.js']) assert.ok(!/const (FARBE|PLATZ_FARBE) = \{/.test(src(rel)), `${rel} holds no literal colour table`);
  assert.ok(/pultPlaceNumbers\.map\(\(n\) => \[n, platzKoerperFarbe\(SEITE, n\)\]\)/.test(src('seq_view.js')));
});
