// Controller focus of the live machines (public/maschine/fokus_source.js): the track a touch names, the memory "touched last" and the source 'maschine'.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spurDesPlatzes, neueMaschinenQuelle, meldeMaschine, registriereMaschinenQuelle, merkeSpurNr, merkeSpurId } from '../public/maschine/fokus_source.js';
import { neuerFokusSender } from '../public/controller_fokus.js';

const eintrag = (...ids) => ({ gruppe_id: 'g', typ: 'takt16', spuren: ids.map((spur_id) => ({ spur_id })) });
const stand = () => ({ 1: null, 2: eintrag('s1', 's2', 's3'), 3: eintrag('r1', 'r2'), 4: eintrag() });

test('spurDesPlatzes: the chosen track of the place', () => {
  assert.equal(spurDesPlatzes(stand(), 2, { spur: 2 }), 's2');
  assert.equal(spurDesPlatzes(stand(), 2, { spur: 3 }), 's3');
  assert.equal(spurDesPlatzes(stand(), 2, null), 's1', 'no page state: the first track');
  assert.equal(spurDesPlatzes(stand(), 2, { spur: 9 }), 's1', 'a track number that is not in the machine: the first track');
});

test('spurDesPlatzes: an RB-338 unit names its own track', () => {
  assert.equal(spurDesPlatzes(stand(), 3, { spur: 1 }, 2), 'r2');
  assert.equal(spurDesPlatzes(stand(), 3, { spur: 2 }, 1), 'r1', 'the unit wins over the selected track');
});

test('spurDesPlatzes: an empty place or a machine without tracks names nothing', () => {
  assert.equal(spurDesPlatzes(stand(), 1, { spur: 1 }), null);
  assert.equal(spurDesPlatzes(stand(), 4, { spur: 1 }), null);
  assert.equal(spurDesPlatzes({ 2: { spuren: [{ name: 'x' }] } }, 2, { spur: 1 }), null, 'a track without id');
  assert.equal(spurDesPlatzes(null, 2, { spur: 1 }), null);
});

function aufbau() {
  const st = stand(), zeigt = { 2: true, 3: true, werkbank: true };
  const q = neueMaschinenQuelle();
  q.anmelden(2, { stand: () => st[2], sichtbar: () => zeigt[2] });
  q.anmelden(3, { stand: () => st[3], sichtbar: () => zeigt[3] });
  q.anmelden('werkbank', { stand: () => ({ spuren: [{ spur_id: 'w1' }] }), sichtbar: () => zeigt.werkbank });
  return { st, zeigt, q };
}

test('quelle: nothing touched yet sends nothing', () => {
  assert.equal(aufbau().q.quelle(), null);
});

test('quelle: the track touched last, as a selection', () => {
  const { q } = aufbau();
  assert.equal(q.beruehre(2, 's2'), 's2');
  assert.deepEqual(q.quelle(), { spur_id: 's2' });
  q.beruehre(3, 'r1');
  assert.deepEqual(q.quelle(), { spur_id: 'r1' });
  q.beruehre('werkbank', 'w1');
  assert.deepEqual(q.quelle(), { spur_id: 'w1' });
});

test('quelle: a hidden place gives nothing (the machine is not in front)', () => {
  const { q, zeigt } = aufbau();
  q.beruehre(2, 's1');
  zeigt[2] = false;
  assert.equal(q.quelle(), null);
  zeigt[2] = true;
  assert.deepEqual(q.quelle(), { spur_id: 's1' }, 'visible again: the same track');
});

test('quelle: a track that left the stand gives nothing', () => {
  const { q, st } = aufbau();
  q.beruehre(2, 's3');
  st[2] = eintrag('s1', 's2');   // the machine lost its third track
  assert.equal(q.quelle(), null);
  st[2] = null;                  // the machine is gone
  assert.equal(q.quelle(), null);
});

test('quelle: a place that was never announced, or a stand that throws, gives nothing', () => {
  const q = neueMaschinenQuelle();
  q.beruehre(4, 's9');
  assert.equal(q.quelle(), null);
  q.anmelden(4, { stand: () => { throw new Error('x'); }, sichtbar: () => true });
  assert.equal(q.quelle(), null);
});

test('beruehre: a missing track id is not remembered', () => {
  const { q } = aufbau();
  q.beruehre(2, 's2');
  assert.equal(q.beruehre(2, null), null);
  assert.equal(q.beruehre(2, ''), null);
  assert.deepEqual(q.quelle(), { spur_id: 's2' }, 'the empty touch leaves the memory alone');
});

test('meldeMaschine: one focus message with the track, source maschine; an empty machine sends nothing', async () => {
  const gesendet = [];
  const sender = neuerFokusSender({ senden: async (b) => { gesendet.push(b); return { status: 200 }; } });
  const { q } = aufbau();
  assert.equal(meldeMaschine(sender, 2, spurDesPlatzes(stand(), 2, { spur: 2 }), q), true);
  assert.equal(meldeMaschine(sender, 2, spurDesPlatzes(stand(), 2, { spur: 2 }), q), false, 'same track again: nothing new goes out');
  assert.equal(meldeMaschine(sender, 4, spurDesPlatzes(stand(), 4, { spur: 1 }), q), false, 'empty machine');
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(gesendet, [{ spur_id: 's2' }]);
});

test('the window focus sends the machine touched last through the registered source', async () => {
  const gesendet = [];
  const sender = neuerFokusSender({ senden: async (b) => { gesendet.push(b); return { status: 200 }; } });
  const { q, zeigt } = aufbau();
  assert.equal(registriereMaschinenQuelle(sender, q), true);
  assert.equal(registriereMaschinenQuelle(sender, q), false, 'registered once per sender');
  assert.equal(sender.erneut(), false, 'nothing touched: nothing to send');
  meldeMaschine(sender, 3, 'r2', q);
  sender.vomServer({ fokus: null });   // the server lost its focus (restart)
  assert.equal(sender.erneut(), true);
  zeigt[3] = false;
  assert.equal(sender.erneut(), false, 'the place is hidden: the focus stays where it is');
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(gesendet, [{ spur_id: 'r2' }, { spur_id: 'r2' }]);
});

test('merkeSpurNr / merkeSpurId: the touched track becomes the chosen one of the place; unknown tracks change nothing', () => {
  const seite = { spur: 1 };
  assert.equal(merkeSpurNr(seite, stand(), 3, 2), true);
  assert.equal(seite.spur, 2);
  assert.equal(spurDesPlatzes(stand(), 3, seite), 'r2', 'the next touch elsewhere on the place names the same track');
  assert.equal(merkeSpurNr(seite, stand(), 3, 5), false);
  assert.equal(merkeSpurNr(seite, stand(), 1, 1), false, 'empty place');
  assert.equal(merkeSpurNr(seite, stand(), 3, null), false);
  assert.equal(seite.spur, 2);
  assert.equal(merkeSpurId(seite, stand(), 2, 's3'), true);
  assert.equal(seite.spur, 3);
  assert.equal(merkeSpurId(seite, stand(), 2, 'x9'), false);
  assert.equal(seite.spur, 3);
  assert.equal(merkeSpurNr(null, stand(), 2, 1), false);
});
