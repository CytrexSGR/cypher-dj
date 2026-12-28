// node --test tests/generator.test.mjs: I3b (Schuss auf offenes Pad) und I3c (Muster auf offenem Erzeuger-Kanal),
// Fenster ersetzen mit Zählern in /erz/quittung (INTERFACES §4.6, §4.8, §17)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fahre } from '../sequences_fast.mjs';
import { kodiere, kodiereBundle } from '../osc.mjs';
import { S, ID, inhalt, arbeitsbestand, sende, erwarte, teil, hoerschein, q } from './help.mjs';

const gruen = (r) => assert.ok(r.ok, r.fehler.join('\n'));
const AB = arbeitsbestand({ materialien: [{ beats: 400, schuesse: [3] }] });
const cfg = { arbeitsbestand: AB };

test('pad_ungehoert (I3b): Schuss auf offenes Pad nur mit Hörschein genau dieses Schusses; Andreas frei', () => {
  const schuss = (id, quelle, ab) => ['/k/schuss', 'hsdsiiifi', id, quelle, ab, ID, 1, 3, 1, 0, 0];
  const padOffen = [
    sende(1000, hoerschein(1, 'hp', 'deck/3', 'muster/0')),
    sende(1000, teil(2, 'cypher', 'p1', 0, 'pad/1/fader', 4, 0, 0, { hs: 'hp' })),
  ];
  const ohne = fahre([
    ...padOffen,
    sende(2000, schuss(3, 'cypher', 8)),
    sende(2000, schuss(4, 'andreas', 9)),
    erwarte(S(8), q(3, 'cypher', 6, S(8), 'kein_hoerschein')),
    erwarte(S(9), q(4, 'andreas', 3, S(9))),
  ], { cfg });
  gruen(ohne);
  const mit = fahre([
    ...padOffen,
    sende(2000, hoerschein(5, 'hs3', 'pad/1', `${inhalt()}/s3`)),
    sende(2000, schuss(6, 'cypher', 10)),
    erwarte(S(10), q(6, 'cypher', 3, S(10))),
  ], { cfg });
  gruen(mit);
});

test('muster_ungehoert (I3c): Ereignisse eines Musters ohne Hörschein auf offenem Erzeuger-Kanal zählen als ungehoert', () => {
  const r = fahre([
    sende(500, ['/k/container/quelle', 'hsii', 9, 'andreas', 1, 2]),   // the mock applies I3c to the first container with art 2 (C6)
    sende(1000, hoerschein(1, 'hm5', 'deck/1', 'muster/5')),
    sende(1000, ['/erz/strom', 'hsis', 2, 'erzeuger', 1, 'midi:1:1']),
    sende(1000, teil(3, 'erzeuger', 'p1', 0, 'deck/1/fader', 2, 0, 0, { hs: 'hm5' })),
    erwarte(S(2), q(3, 'erzeuger', 3, S(2))),
  ], { cfg });
  gruen(r);
  const K = r.kern;
  const erg = [];
  K.sendeFn = (m) => { if (m.adresse === '/erz/quittung') erg.push(m.werte); };
  const ev = (muster, i, beat) => ['/erz/ev', 'iiiiddf', [1, muster, i, 60, beat, 0.25, 0.8]];
  K.empfange(kodiereBundle([['/erz/fenster', 'iiiiddh', [1, 1, 66, 0, 8, 12, 0n]], ev(7, 1, 8), ev(7, 2, 9), ev(5, 3, 10), ev(5, 4, 0.5)]));
  assert.deepEqual(erg[0], [1, 1, 0, 0, 1, 1, 2, 0]);            // eingefuegt 1 (Muster 5), zu_spaet 1, ungehoert 2 (Muster 7)
  K.empfange(kodiereBundle([['/erz/fenster', 'iiiiddh', [1, 2, 66, 0, 8, 12, 0n]], ev(5, 5, 11)]));
  assert.deepEqual(erg[1], [1, 2, 1, 0, 1, 0, 0, 0]);            // das alte Ereignis von Muster 5 ersetzt
});

test('/erz/strom: four arguments are accepted, the old fifth kanal string is a protokoll error, pad:1 is out of range, bk:name is accepted', () => {
  const strom = (id, ziel) => ['/erz/strom', 'hsis', id, 'erzeuger', 1, ziel];
  const r = fahre([
    sende(1000, strom(1, 'midi:1:1')),
    erwarte(3000, q(1, 'erzeuger', 3)),
    sende(3500, strom(2, 'pad:1')),
    erwarte(5000, q(2, 'erzeuger', 6, null, 'ausserhalb_bereich')),
    sende(5500, strom(3, 'bk:bass')),
    erwarte(7000, q(3, 'erzeuger', 3)),
    sende(7500, ['/erz/strom', 'hsiss', 4, 'erzeuger', 1, 'midi:1:1', 'erz/1']),
  ], { cfg });
  gruen(r);
  assert.ok(r.log.some((m) => m.adresse === '/e/protokollfehler' && m.werte[0] === '/erz/strom'), 'old five-argument form is a protocol error');
});

test('/erz/cc: a lone CC is a protocol error; in a bundle it is counted, replaced like an event, and out of range refuses the bundle', () => {
  const r = fahre([
    sende(1000, ['/erz/strom', 'hsis', 1, 'erzeuger', 1, 'midi:1:1']),
    erwarte(3000, q(1, 'erzeuger', 3)),
  ], { cfg });
  gruen(r);
  const K = r.kern;
  const aus = [];
  K.sendeFn = (m) => aus.push(m);
  const quittungen = () => aus.filter((m) => m.adresse === '/erz/quittung').map((m) => m.werte);
  const fehler = () => aus.filter((m) => m.adresse === '/e/protokollfehler').map((m) => m.werte);
  const kopf = (sendung, ab, bis) => ['/erz/fenster', 'iiiiddh', [1, sendung, 66, 0, ab, bis, 0n]];
  const cc = (id, nr, beat, wert, strom = 1) => ['/erz/cc', 'iiidf', [strom, id, nr, beat, wert]];
  const ev = (id, beat) => ['/erz/ev', 'iiiiddf', [1, 1, id, 60, beat, 0.25, 0.8]];
  K.empfange(kodiere(...cc(1, 74, 9, 0.5)));
  assert.deepEqual(fehler(), [['/erz/cc', 'protokoll']], 'a lone /erz/cc is a protocol error');
  assert.deepEqual(quittungen(), []);
  K.empfange(kodiereBundle([kopf(1, 0, 12), cc(1, 74, 9, 0.5), ev(2, 10), cc(3, 71, 8.5, 1), cc(4, 1, 0, 0)]));   // the last one is behind "now"
  assert.deepEqual(quittungen()[0], [1, 1, 0, 0, 3, 1, 0, 0], 'two CCs and an event inserted, one CC too late');
  K.empfange(kodiereBundle([kopf(2, 8, 12), cc(5, 74, 9, 0.75)]));
  assert.deepEqual(quittungen()[1], [1, 2, 3, 1, 1, 0, 0, 0], 'the two CCs and the event of [8, 12) are replaced (the event is of another pattern)');
  const vorher = quittungen().length;
  const schlechte = [cc(6, 128, 9, 0.5), cc(6, -1, 9, 0.5), cc(6, 7, 9, 1.5), cc(6, 7, 9, -0.1), cc(6, 7, 9, NaN), cc(6, 7, 9, 0.5, 2), cc(6, 7, 13, 0.5)];
  for (const schlecht of schlechte) {
    K.empfange(kodiereBundle([kopf(3, 8, 12), schlecht]));
  }
  assert.equal(fehler().length, 1 + 7, 'each bad bundle is refused as protocol error');
  assert.equal(quittungen().length, vorher, 'a refused bundle gives no receipt');
  // the core caps a bundle at ERZ_FENSTER_CC = 64 CCs: the 65th is a protocol error and the whole bundle gives no receipt
  const viele = (n) => Array.from({ length: n }, (_, i) => cc(10 + i, 7, 9 + (i % 3) * 0.5, 0.5));
  K.empfange(kodiereBundle([kopf(4, 8, 12), ...viele(64)]));
  assert.equal(quittungen().length, vorher + 1, 'a bundle with 64 CCs is accepted');
  const fehlerVor = fehler().length;
  K.empfange(kodiereBundle([kopf(5, 8, 12), ...viele(65)]));
  assert.equal(fehler().length, fehlerVor + 1, 'a bundle with 65 CCs is refused as protocol error');
  assert.equal(quittungen().length, vorher + 1, 'the refused 65-CC bundle gives no receipt');
});

test('/erz/pad: a single message; strom 1..16, note 0..255 and velocity 0..1 are accepted, anything else is a protocol error', () => {
  const r = fahre([
    sende(1000, ['/erz/strom', 'hsis', 1, 'erzeuger', 1, 'midi:1:1']),
    erwarte(3000, q(1, 'erzeuger', 3)),
  ], { cfg });
  gruen(r);
  const K = r.kern;
  const aus = [];
  K.sendeFn = (m) => aus.push(m);
  const fehler = () => aus.filter((m) => m.adresse === '/e/protokollfehler').map((m) => m.werte);
  K.empfange(kodiere('/erz/pad', 'iif', [1, 36, 0.8]));
  K.empfange(kodiere('/erz/pad', 'iif', [16, 255, 0]));
  assert.deepEqual(fehler(), [], 'valid pad hits give no error');
  assert.equal(K.erz.pads.length, 2, 'the mock records both hits');
  for (const schlecht of [[0, 36, 0.5], [17, 36, 0.5], [1, -1, 0.5], [1, 256, 0.5], [1, 36, 1.5], [1, 36, -0.1], [1, 36, NaN]]) {
    K.empfange(kodiere('/erz/pad', 'iif', schlecht));
  }
  assert.equal(fehler().length, 7, 'each bad hit is a protocol error');
  assert.ok(fehler().every((w) => w[0] === '/erz/pad' && w[1] === 'protokoll'));
  assert.equal(K.erz.pads.length, 2, 'refused hits are not recorded');
});
