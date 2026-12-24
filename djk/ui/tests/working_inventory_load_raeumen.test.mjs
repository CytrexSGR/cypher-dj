// LN-2: loading a track over a loaded one has to clean the working stock too (no deck goes empty on the way), and never a copy that was made just now.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { fassungsOrdner } from '../working_inventory.ts';

belegeTestInstanz();

// a version folder whose fassung.json carries the mtime `alter` seconds ago
function lege(ab, mid, alter) {
  const ordner = fassungsOrdner(ab, mid, 128, 1);
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(`${ordner}/basis.f32`, Buffer.alloc(1024));
  fs.writeFileSync(`${ordner}/fassung.json`, '{}');
  const t = new Date(Date.now() - alter * 1000);
  fs.utimesSync(`${ordner}/fassung.json`, t, t);
}

test('a load over a loaded deck drops the replaced copy; held versions and a copy still on its way to a deck stay', async (t) => {
  const s = await echterServer(t, 'ln2', 25);
  s.o.opt.fassungenDeckel = 0;
  clearTimeout(s.o.fassungsFrist); s.o.fassungsFrist = null;   // the clean-up of the start would do the job on its own, later
  const ab = s.o.opt.arbeitsbestand;
  for (const [mid, alter] of [['alt', 3000], ['neu', 3000], ['anderes', 3000], ['unterwegs', 1]]) lege(ab, mid, alter);
  const zustand = (deck, material_id) => s.o.vomKern({ adresse: '/zustand/deck', felder: { deck, status: material_id ? 2 : 0, material_id: material_id ?? '', basis_bpm: 128, fassung: 1 } });
  zustand(1, 'alt'); zustand(2, 'anderes'); zustand(3); zustand(4);
  s.o.vomKern({ adresse: '/e/geladen', felder: { deck: 1, material_id: 'neu', basis_bpm: 128, fassung: 1 } });
  zustand(1, 'neu');
  const da = (mid) => fs.existsSync(fassungsOrdner(ab, mid, 128, 1));
  for (let i = 0; i < 300 && da('alt'); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(['alt', 'neu', 'anderes', 'unterwegs'].map(da), [false, true, true, true]);
});
