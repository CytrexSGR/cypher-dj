// Two loads into one deck: the newest one wins, even when the copy of the older one into the working stock finishes later.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { laden } from '../areas/bibliothek/browse.ts';
import { inArbeitsbestand } from '../working_inventory.ts';
import { baueBestand } from './support/inventory.mjs';

const SLOW = 'a'.repeat(16), FAST = 'b'.repeat(16);

function aufbau(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-lo-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const bestand = baueBestand(path.join(d, 'bestand'), [{ material_id: SLOW, titel: 'slow', frames: 48000 * 60 }, { material_id: FAST, titel: 'fast', frames: 480 }]);
  const gesendet = [];
  const o = { opt: { bestand, arbeitsbestand: path.join(d, 'arbeit') }, id: 0, gesendet: 0, stand: { geladen: {} },
    quelle: () => 'andreas', seqRampeLaeuft: () => false, kiste: { anlass() {} }, weiterTrimZurueck: async () => undefined,
    kern: { sende: (adr, f) => gesendet.push([adr, f.material_id, f.deck]) },
    json(res, code, j) { res.code = code; res.j = j; } };
  const load = async (deck, material_id) => { const res = {}; await laden.call(o, { deck, material_id }, res); return res; };
  return { o, load, gesendet, bestand };
}

test('a slow first load does not replace the faster second load of the same deck', async (t) => {
  const { o, load, gesendet } = aufbau(t);
  await inArbeitsbestand(o.opt.bestand, o.opt.arbeitsbestand, FAST, 128, 1);
  const [first, second] = await Promise.all([load(2, SLOW), load(2, FAST)]);
  assert.equal(second.code, 200, JSON.stringify(second.j));
  assert.deepEqual(gesendet, [['/k/deck/laden', FAST, 2]]);
  assert.equal(first.code, 409, JSON.stringify(first.j));
  assert.equal(first.j.fehler, 'superseded');
});

test('loads of two different decks do not supersede each other', async (t) => {
  const { load, gesendet } = aufbau(t);
  await Promise.all([load(1, SLOW), load(2, FAST)]);
  assert.deepEqual(gesendet.map((x) => x[2]).sort(), [1, 2]);
});

test('a track loaded by the hardware load key during a slow copy stays on the deck', async (t) => {
  const { o, load, gesendet } = aufbau(t);
  const slow = load(1, SLOW);
  o.stand.geladen['1'] = { deck: 1, material_id: 'c'.repeat(16) };   // the core reports another track: loaded without the page
  const res = await slow;
  assert.equal(res.j.fehler, 'superseded', JSON.stringify(res.j));
  assert.deepEqual(gesendet, []);
});
