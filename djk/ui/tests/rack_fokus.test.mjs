// Rack W3-C, page side: the drum rack of stream 1 tells the controller focus which page of pads is shown (public/rack/rack_fokus.js), so the pads of a controller
// play that page (areas/controller/pads_stream.ts). It speaks on a touch of the rack, and afterwards on a change of page or of the kit's notes, but only while the
// rack is the source that spoke last (another synth in front is never pulled back) and while it is shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuerFokusSender } from '../public/controller_fokus.js';
import { bindeRackFokus, rackSeitenId } from '../public/rack/rack_fokus.js';

const warte = () => new Promise((r) => setImmediate(r));
function bereit(opt = {}) {
  const gesendet = [];
  const fokus = neuerFokusSender({ senden: async (d) => { gesendet.push(d); return { status: 200 }; } });
  const ereignisse = {};
  const wurzel = { isConnected: true, hidden: false, offsetParent: {}, addEventListener(n, f) { ereignisse[n] = f; } };
  const zustand = { seite: 0, noten: [36, 38, 42], ...opt.zustand };
  const rf = bindeRackFokus({ wurzel, strom: opt.strom ?? 1, pro: opt.pro ?? 16, seite: () => zustand.seite, noten: () => zustand.noten, fokus });
  return { fokus, gesendet, wurzel, zustand, rf, tippe: () => ereignisse.pointerdown?.({}) };
}

test('page id: rack-<pads per page>-<page from 1>', () => {
  assert.equal(rackSeitenId(16, 0), 'rack-16-1');
  assert.equal(rackSeitenId(8, 2), 'rack-8-3');
});

test('a touch of the rack of stream 1 tells the page; again on a touch although nothing changed (the focus may have moved elsewhere)', async () => {
  const x = bereit();
  x.tippe();
  await warte();
  assert.deepEqual(x.gesendet, [{ kanal: 'erz/1', seite: 'rack-16-1' }]);
  x.tippe();
  await warte();
  assert.equal(x.gesendet.length, 2, 'a touch forces the message');
});

test('afterwards a page change and a change of the kit notes are told, the same state is not', async () => {
  const x = bereit();
  x.tippe();
  x.rf.pruefe();
  await warte();
  assert.equal(x.gesendet.length, 1, 'nothing changed since the touch');
  x.zustand.seite = 1;
  x.rf.pruefe();
  await warte();
  assert.deepEqual(x.gesendet.at(-1), { kanal: 'erz/1', seite: 'rack-16-2' });
  x.zustand.noten = [36, 38, 42, 44];
  x.rf.pruefe();
  await warte();
  assert.equal(x.gesendet.length, 3, 'a new kit under the same page is told again (the server takes the notes from the kit)');
  x.rf.pruefe();
  await warte();
  assert.equal(x.gesendet.length, 3);
});

test('without a touch nothing is told; once another source spoke last the rack stays quiet, and a hidden rack too', async () => {
  const x = bereit();
  x.zustand.seite = 1;
  x.rf.pruefe();
  await warte();
  assert.deepEqual(x.gesendet, [], 'never touched: another synth may be in front');
  x.tippe();
  x.fokus.melde({ kanal: 'erz/5' }, 'strudel');   // the player moved on to a synth
  await warte();
  const n = x.gesendet.length;
  x.zustand.seite = 0;
  x.rf.pruefe();
  await warte();
  assert.equal(x.gesendet.length, n, 'the rack does not pull the focus back');
  x.tippe();
  await warte();
  x.wurzel.hidden = true;
  x.zustand.seite = 1;
  x.rf.pruefe();
  await warte();
  assert.equal(x.gesendet.at(-1).kanal, 'erz/1');
  assert.equal(x.gesendet.length, n + 1, 'a hidden rack tells nothing');
});

test('the window focus asks the rack as a source: its page while it is shown and was touched, nothing before or when hidden', async () => {
  const x = bereit();
  assert.equal(x.fokus.erneut(), false, 'not touched: no source has anything to say');
  x.tippe();
  await warte();
  x.gesendet.length = 0;
  assert.equal(x.fokus.erneut(), true);
  await warte();
  assert.deepEqual(x.gesendet, [{ kanal: 'erz/1', seite: 'rack-16-1' }]);
  x.wurzel.hidden = true;
  assert.equal(x.fokus.erneut(), false);
});

test('only stream 1 plays from the pads: the rack of another stream binds nothing', async () => {
  const x = bereit({ strom: 2 });
  x.tippe();
  x.rf.pruefe();
  await warte();
  assert.deepEqual(x.gesendet, []);
  assert.equal(x.fokus.erneut(), false);
});

test('the drums tab and row call the rack like a touch (_rackFokus): it tells the page shown; a hidden rack answers false and tells nothing', async () => {
  const x = bereit({ zustand: { seite: 1 } });
  assert.equal(x.wurzel._rackFokus(), true);
  await warte();
  assert.deepEqual(x.gesendet, [{ kanal: 'erz/1', seite: 'rack-16-2' }]);
  x.wurzel.hidden = true;
  assert.equal(x.wurzel._rackFokus(), false);
  await warte();
  assert.equal(x.gesendet.length, 1);
});
