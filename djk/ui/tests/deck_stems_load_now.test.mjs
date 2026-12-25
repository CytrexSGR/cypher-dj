// LOAD NOW of a deck's stem row takes the stems version just made: the highest one of this track at the deck's tempo, not the first in the library list
// (the list is ordered oldest first, and older stems versions stay in it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

const MID = 'aaaaaaaaaaaaaaaa';
installiere({ antworten: { 'GET /deck/stems': { j: { ok: true, deck: 1, material_id: MID, fassung: 3, stems: false, ready: true, fallback: false, job: null, levels: null } } } });
const { zustand } = await import('../public/page_state.js');
const { buildStemRow, setStemHooks, showStemRow } = await import('../public/deck_stems.js');
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((ok) => setImmediate(ok)); };

test('LOAD NOW loads the newest stems version at the tempo of the deck', async () => {
  const section = document.createElement('section'), node = document.createElement('div');
  node.setAttribute('data-stemrow', ''); section.append(node); document.body.append(section);
  const loaded = [];
  setStemHooks({ load: (n, e) => { loaded.push([n, e.basis_bpm, e.fassung]); }, reload: async () => {} });
  const v = (basis_bpm, fassung, stems, material_id = MID) => ({ material_id, basis_bpm, fassung, stems });
  zustand.bestand = [v(128, 2, true), v(128, 3, false), v(128, 4, true), v(130, 9, true), v(128, 8, true, 'bbbbbbbbbbbbbbbb')];
  buildStemRow(1, section);
  zustand.decks[1] = { material_id: MID, basis_bpm: 128, fassung: 3, status: 1 };
  showStemRow(1);
  await settle();
  node.querySelector('.st-now').click();
  await settle();
  assert.deepEqual(loaded, [[1, 128, 4]]);
});
