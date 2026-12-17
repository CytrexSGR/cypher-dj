// node --test tests/live_einspielen.test.mjs: the live capture addresses in the stand-in core (INTERFACES §4.7 `/k/live/klick`, `/k/live/pads`, §5.8 `/e/pad`).
// The stand-in keeps the state and answers like the core. It sends `/e/pad` only for the test hook `K.padTreffer`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fahre } from '../sequences_fast.mjs';
import { neuerKern } from '../module.mjs';
import { kodiere } from '../osc.mjs';
import { sende, erwarte, q } from './help.mjs';

const gruen = (r) => assert.ok(r.ok, r.fehler.join('\n'));
const klick = (id, an, ab, takte, quelle = 'andreas') => ['/k/live/klick', 'hsidi', id, quelle, an, ab, takte];
const pads = (id, port, kanal, tripel, quelle = 'andreas') => ['/k/live/pads', 'hsii' + 'iii'.repeat(tripel.length / 3), id, quelle, port, kanal, ...tripel];

// a bare stand-in core with an event log (no abonnent: the log gets every event)
function kern() {
  const log = [];
  const K = neuerKern({ sende: (m) => log.push(m) });
  const schick = (osc) => { K.empfange(kodiere(osc[0], osc[1], osc.slice(2)), { port: 1 }); K.block(); };
  const q3 = (id) => log.filter((m) => m.adresse === '/q' && m.werte[0] === BigInt(id)).map((m) => m.werte[2]);
  return { K, log, schick, q3, pad: () => log.filter((m) => m.adresse === '/e/pad').map((m) => m.werte) };
}

test('klick: accepted with receipts 1 and 3, the continuous click and the count-in are kept apart', () => {
  const { K, schick, q3 } = kern();
  schick(klick(1, 1, 8, 0));
  schick(klick(2, 1, 32, 2));
  assert.deepEqual(q3(1).map(Number), [1, 2, 3]);
  assert.deepEqual(K.liveKlick, { abBeat: 8 });
  assert.deepEqual(K.liveVorzaehl, { abBeat: 32, takte: 2 });
  schick(klick(3, 0, 0, 0));   // off: only the continuous click
  assert.equal(K.liveKlick, null);
  assert.ok(K.liveVorzaehl);
  schick(klick(4, 0, 0, 2));   // off with takte > 0: only the count-in
  assert.equal(K.liveVorzaehl, null);
});

test('klick: out of range is 6 ausserhalb_bereich and changes nothing', () => {
  const r = fahre([
    sende(1000, klick(1, 2, 8, 0)),      // an
    sende(1000, klick(2, 1, -1, 0)),     // ab_beat negative
    sende(1000, klick(3, 1, 8, 17)),     // takte
    sende(1000, klick(4, 1, 8, -1)),     // takte
    sende(1000, klick(5, 1, NaN, 0)),    // ab_beat not finite
    sende(1000, klick(6, 1, 8, 16)),     // the edge is fine
    sende(1000, klick(7, 0, 0, 0)),
    ...[1, 2, 3, 4, 5].map((i) => erwarte(1600, q(i, 'andreas', 6, null, 'ausserhalb_bereich'))),
    erwarte(1600, q(6, 'andreas', 3)),
    erwarte(1600, q(7, 'andreas', 3)),
  ]);
  gruen(r);
});

test('klick: Stop Cypher refuses cypher with ki_gestoppt, andreas still clicks', () => {
  const r = fahre([
    sende(1000, ['/k/ki/stopp', 'hs', 9, 'leitstand']),
    sende(2000, klick(10, 1, 8, 0, 'cypher')),
    sende(2000, klick(11, 1, 8, 0)),
    erwarte(4000, q(10, 'cypher', 6, null, 'ki_gestoppt')),
    erwarte(4000, q(11, 'andreas', 3)),
  ]);
  gruen(r);
});

test('pads: a map replaces the map of its (port, kanal), an empty tail clears it, other places stay', () => {
  const { K, schick, q3 } = kern();
  schick(pads(1, 2, 10, [36, 5, 36, 38, 6, 38]));
  schick(pads(2, 3, 10, [36, 7, 60]));
  assert.deepEqual(q3(1).map(Number), [1, 2, 3]);
  assert.deepEqual(K.padKarten.get('2:10'), [{ ton: 36, spur: 5, tonZiel: 36 }, { ton: 38, spur: 6, tonZiel: 38 }]);
  schick(pads(3, 2, 10, [40, 8, 41]));   // replaces
  assert.deepEqual(K.padKarten.get('2:10'), [{ ton: 40, spur: 8, tonZiel: 41 }]);
  assert.equal(K.padKarten.get('3:10').length, 1);
  schick(pads(4, 2, 10, []));            // an empty tail clears
  assert.equal(K.padKarten.has('2:10'), false);
  assert.equal(K.padKarten.has('3:10'), true);
});

test('pads: range errors, a note twice and more than 16 triples are 6 ausserhalb_bereich and keep the old map', () => {
  const { K, schick, q3 } = kern();
  schick(pads(1, 1, 1, [36, 1, 36]));
  const zu = [];
  for (let i = 0; i < 17; ++i) zu.push(i, 1, i);
  const falsch = [pads(2, 0, 1, [36, 1, 36]), pads(3, 9, 1, [36, 1, 36]), pads(4, 1, 0, [36, 1, 36]), pads(5, 1, 17, [36, 1, 36]),
    pads(6, 1, 1, [128, 1, 36]), pads(7, 1, 1, [36, 0, 36]), pads(8, 1, 1, [36, 145, 36]), pads(9, 1, 1, [36, 1, 128]),
    pads(10, 1, 1, [36, 1, 36, 36, 2, 37]), pads(11, 1, 1, zu)];
  for (const m of falsch) schick(m);
  for (let i = 2; i <= 11; ++i) assert.deepEqual(q3(i).map(Number), [6], `id ${i}`);
  assert.deepEqual(K.padKarten.get('1:1'), [{ ton: 36, spur: 1, tonZiel: 36 }]);
  schick(pads(12, 1, 1, zu.slice(0, 48)));   // 16 triples are fine
  assert.equal(K.padKarten.get('1:1').length, 16);
});

test('pads: a spur 129..144 is the kit of stream 1..16 and takes a pad note 0..255; a track still takes 0..127 (rack W3-C)', () => {
  const { K, schick, q3 } = kern();
  schick(pads(1, 1, 1, [36, 129, 200, 37, 144, 255, 38, 1, 127]));
  assert.deepEqual(q3(1).map(Number).slice(0, 1), [1]);
  assert.deepEqual(K.padKarten.get('1:1'), [{ ton: 36, spur: 129, tonZiel: 200 }, { ton: 37, spur: 144, tonZiel: 255 }, { ton: 38, spur: 1, tonZiel: 127 }]);
  for (const [id, tripel] of [[2, [36, 145, 36]], [3, [36, 129, 256]], [4, [36, 1, 128]]]) {
    schick(pads(id, 1, 1, tripel));
    assert.deepEqual(q3(id).map(Number), [6], `id ${id}`);
  }
  assert.equal(K.padKarten.get('1:1').length, 3, 'a refused map keeps the old one');
  K.padTreffer(1, 1, 36, 100);
  assert.equal(K.padBuch.get('1:1:36').spur, 129, 'the hit on a stream target is a pad hit with the spur of the stream');
});

test('pads: a tail that is not whole triples of i is falsche_typen (protocol error), the map stays', () => {
  const { K, log, schick } = kern();
  schick(['/k/live/pads', 'hsiiii', 1, 'andreas', 1, 1, 36, 1]);        // an incomplete triple
  schick(['/k/live/pads', 'hsiiiff', 2, 'andreas', 1, 1, 36, 1, 0.5]);   // a float in the tail
  const fehler = log.filter((m) => m.adresse === '/e/protokollfehler').map((m) => m.werte);
  // each protocol error goes to the subscribers and to the sender port, so four events for two messages
  assert.ok(fehler.length >= 2 && fehler.every((f) => f[0] === '/k/live/pads' && f[1] === 'falsche_typen'), JSON.stringify(fehler));
  assert.equal(K.padKarten.size, 0);
});

test('pads: Stop Cypher refuses cypher with ki_gestoppt', () => {
  const { K, schick, q3 } = kern();
  schick(['/k/ki/stopp', 'hs', 1, 'leitstand']);
  schick(pads(2, 1, 1, [36, 1, 36], 'cypher'));
  assert.deepEqual(q3(2).map(Number), [6]);
  assert.equal(K.padKarten.size, 0);
});

test('padTreffer: a hit on a mapped note emits /e/pad (and nothing else), a miss emits nothing', () => {
  const { K, log, schick, pad } = kern();
  schick(pads(1, 2, 10, [36, 5, 48]));
  assert.equal(K.padTreffer(2, 10, 36, 100), true);
  assert.equal(K.padTreffer(2, 10, 37, 100), false);   // not in the map
  assert.equal(K.padTreffer(2, 9, 36, 100), false);    // another channel
  assert.equal(K.padTreffer(3, 10, 36, 100), false);   // another port
  assert.equal(pad().length, 1);
  const [quelle, kanal, ton, vel, spur, tonZiel] = pad()[0];
  assert.deepEqual([quelle, kanal, ton, vel, spur, tonZiel], [2, 10, 36, 100, 5, 48]);
  assert.equal(log.filter((m) => m.adresse === '/e/note').length, 0);
});

test('padTreffer: the note off follows the note book after the map changed, and a stray off is nothing', () => {
  const { K, schick, pad } = kern();
  schick(pads(1, 1, 1, [36, 5, 48]));
  K.padTreffer(1, 1, 36, 90);
  schick(pads(2, 1, 1, [36, 9, 50]));        // a card change while the pad is held
  assert.equal(K.padTreffer(1, 1, 36, 0), true);
  assert.deepEqual(pad().map((e) => e.slice(3, 6)), [[90, 5, 48], [0, 5, 48]]);   // the off ends track 5 note 48, not track 9
  assert.equal(K.padTreffer(1, 1, 36, 0), false);   // nothing held any more
  assert.equal(K.padTreffer(1, 1, 36, 80), true);   // the next hit uses the new card
  assert.deepEqual(pad().at(-1).slice(3, 6), [80, 9, 50]);
});
