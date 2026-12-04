// The Controllers window names the target of a project track by the track's name ("synth-mono"), not by the core slot ("Track 2"): the slot is the
// running number among the Baukasten tracks (bkSlot), the project shows the track as number 5. Without a project the old text stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { modulVon, spurSlotNamen, setzeSpurNamen } from '../public/register_view.js';

const bk = (id, nr, name) => ({ id, nr, name, art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono' } });
const PROJEKT = { spuren: [bk('s6', 6, 'Pad'), { id: 's2', nr: 2, name: 'Drums', art: 'audio' }, bk('s5', 5, 'synth-mono'), bk('s4', 4, 'Bass')] };

test('slot names: the n-th Baukasten track by ascending nr owns spur/<n>; audio tracks have no slot', () => {
  assert.deepEqual([...spurSlotNamen(PROJEKT)], [['1', 'Bass'], ['2', 'synth-mono'], ['3', 'Pad']]);
  assert.deepEqual([...spurSlotNamen(null)], []);
  assert.deepEqual([...spurSlotNamen({ spuren: [bk('s1', 1, '')] })], [], 'a track without a name falls back');
});

test('modulVon names a track target by the project track name when known, else "Track <slot>"; the id stays', (t) => {
  t.after(() => setzeSpurNamen(null));
  assert.equal(modulVon('spur/2/bk/11').name, 'Track 2', 'no project known: today\'s text');
  setzeSpurNamen(PROJEKT);
  assert.deepEqual(modulVon('spur/2/bk/11'), { id: 'spur/2', name: 'synth-mono' });
  assert.equal(modulVon('spur/4/bk/1').name, 'Track 4', 'no track owns slot 4');
  setzeSpurNamen(null);
  assert.equal(modulVon('spur/2/bk/11').name, 'Track 2');
});

test('registerProjekt: a project event with a revision reads the track names again (rename, other project); an event without one does not', async (t) => {
  const { registerProjekt } = await import('../public/register_view.js');
  const echt = globalThis.fetch;
  let projekt = PROJEKT, abrufe = 0;
  globalThis.fetch = async (u) => { if (u === '/proj/aktuell') { abrufe++; return { ok: true, json: async () => ({ projekt }) }; } return { ok: false }; };
  t.after(() => { globalThis.fetch = echt; setzeSpurNamen(null); });
  await registerProjekt({ slug: 'a', rev: 1 });
  assert.equal(modulVon('spur/2/bk/1').name, 'synth-mono');
  projekt = { spuren: PROJEKT.spuren.map((s) => (s.id === 's5' ? { ...s, name: 'Renamed' } : s)) };
  await registerProjekt({ inhalt: { laeuft: true } });
  assert.equal(abrufe, 1, 'the content analysis is no project change');
  assert.equal(modulVon('spur/2/bk/1').name, 'synth-mono');
  await registerProjekt({ slug: 'a', rev: 2, label: 'Rename track' });
  assert.equal(modulVon('spur/2/bk/1').name, 'Renamed');
  projekt = null;
  await registerProjekt({ slug: 'a', rev: 3 });
  assert.equal(modulVon('spur/2/bk/1').name, 'Track 2', 'no project: the slot text');
});
