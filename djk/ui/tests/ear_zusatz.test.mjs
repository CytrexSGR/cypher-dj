// Wave 28 K4: stream 10 in the envelope ring. The kern writes it into an extension channel (slot 16) behind the 16-channel block; the 16 channels keep their
// layout, so an old reader reads the same ring. These tests pin the page side: the reader reads slot 16 (also across the wrap of the ring), the 16 channels are
// the same with and without the extension, a ring from before or one whose header names an extension this reader does not know gives no data for slot 16
// (never another channel's), and ringKanal() names slot 16 only when the kern's capability file says so. Temp files in /dev/shm, no kern.
import { pultEnvelopeSlotOfName } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OhrLeser, OSZI_KANAELE, ringKanal } from '../ear.ts';
import { schreibeRing } from './support/ring.mjs';
import { stapel } from './support/media_library.mjs';

const reihe = (n, spitze, off = 0) => Array.from({ length: n }, (_, i) => ({ sample: (off + i) * 48 + 47, beat: (off + i) / 500, quell: NaN, band: [spitze(off + i), 0, 0, 0, 0, 0], k: 0.25, spitze: spitze(off + i) }));
const ordner = (t) => { const o = fs.mkdtempSync('/dev/shm/djk-zusatz-'); t.after(() => fs.rmSync(o, { recursive: true, force: true })); return o; };
const CAP = 2048;

test('slot 16 is erz/10 in the channel list, behind the 16 slots of before', () => {
  assert.equal(OSZI_KANAELE['erz/10'], 16);
  assert.deepEqual(Object.values(OSZI_KANAELE).slice(0, 16), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.equal(Object.keys(OSZI_KANAELE).length, Object.keys(pultEnvelopeSlotOfName).length);
  assert.deepEqual(['place/5', 'place/6', 'place/7', 'place/8', 'loops/1'].map((k) => OSZI_KANAELE[k]), [17, 18, 19, 20, 21], 'the later places behind it');
});

test('the reader reads the extension channel; the 16 channels read the same with and without the extension', (t) => {
  const o = ordner(t);
  const mit = path.join(o, 'mit'), ohne = path.join(o, 'ohne');
  const saetze = { 14: reihe(500, (i) => 0.5), 5: reihe(500, (i) => 0.2 + (i % 7) / 100) };
  schreibeRing(ohne, saetze, { cap: CAP });
  schreibeRing(mit, { ...saetze, 16: reihe(500, (i) => 0.05 + i / 10000) }, { cap: CAP, zusatz: 1 });
  const a = new OhrLeser(ohne, [5, 14]), b = new OhrLeser(mit, [5, 14, 16]);
  assert.equal(a.lies(), 500);
  assert.equal(b.lies(), 500);
  assert.deepEqual(b.alle(5), a.alle(5), 'channel 5 is the same ring bytes');
  assert.deepEqual(b.alle(14), a.alle(14));
  const z = b.alle(16);
  assert.equal(z.length, 500);
  assert.ok(Math.abs(z[0].spitze - 0.05) < 1e-6 && Math.abs(z[499].spitze - (0.05 + 499 / 10000)) < 1e-6, `${z[0].spitze} ${z[499].spitze}`);
  assert.equal(z[10].sample, 10 * 48 + 47);
});

test('the extension channel survives the wrap of the ring (records across the end)', (t) => {
  const o = ordner(t);
  const p = path.join(o, 'ring');
  const n = CAP + 700;   // more than one lap: the newest 1000 records straddle the end of the block
  schreibeRing(p, { 16: reihe(n, (i) => (i % 1000) / 2000 + 0.001), 14: reihe(n, () => 0.3) }, { cap: CAP, zusatz: 1 });
  const l = new OhrLeser(p, [14, 16], 1000);
  assert.equal(l.lies(1000), 1000);
  const z = l.alle(16);
  assert.equal(z.length, 1000);
  for (let i = 0; i < 1000; ++i) {
    const r = n - 1000 + i;
    assert.ok(Math.abs(z[i].spitze - ((r % 1000) / 2000 + 0.001)) < 1e-6, `record ${r}`);
    assert.equal(z[i].sample, r * 48 + 47);
  }
});

test('a ring from before has no slot 16: no data, never another channel; the other channels still read', (t) => {
  const o = ordner(t);
  const p = path.join(o, 'alt');
  schreibeRing(p, { 14: reihe(300, () => 0.5), 15: reihe(300, () => 0.9) }, { cap: CAP });
  assert.equal(new OhrLeser(p, [16]).lies(), 0);
  assert.equal(new OhrLeser(p, [14, 16]).lies(), 0, 'one unavailable channel: no data at all, not half an answer');
  assert.equal(new OhrLeser(p, [14, 15]).lies(), 300);
});

test('a header that names an extension this reader does not know, or a file too short for it, gives no slot 16', (t) => {
  const o = ordner(t);
  const luege = path.join(o, 'zwei'), kurz = path.join(o, 'kurz');
  schreibeRing(luege, { 14: reihe(300, () => 0.5), 16: reihe(300, () => 0.7) }, { cap: CAP, zusatz: 1, zusatzFlag: 2 });
  assert.equal(new OhrLeser(luege, [16]).lies(), 0, 'n_zusatz 2: the stride is unknown, the reader refuses it');
  assert.equal(new OhrLeser(luege, [14]).lies(), 300);
  schreibeRing(kurz, { 14: reihe(300, () => 0.5) }, { cap: CAP, zusatz: 0, zusatzFlag: 1 });   // flag set but the block is not in the file
  assert.equal(new OhrLeser(kurz, [16]).lies(), 0);
  assert.equal(new OhrLeser(kurz, [14]).lies(), 300);
});

test('ringKanal names slot 16 for erz/10 only when the capability file says so', (t) => {
  const o = ordner(t);
  const p = path.join(o, 'huellen');
  assert.deepEqual(ringKanal('erz/10', p), { fehler: 'kein_ring_kanal' }, 'no capability file: an old kern');
  const kf = path.join(o, 'kern-faehigkeiten.json');
  fs.writeFileSync(kf, JSON.stringify({ huellen_slots: { 'erz/5': 8, 'erz/6': 9, 'erz/7': 10, 'erz/9': 11 } }));
  assert.deepEqual(ringKanal('erz/10', p), { fehler: 'kein_ring_kanal' }, 'a kern of before the extension');
  fs.writeFileSync(kf, JSON.stringify({ huellen_slots: { 'erz/5': 8, 'erz/6': 9, 'erz/7': 10, 'erz/9': 11, 'erz/10': 16 } }));
  assert.deepEqual(ringKanal('erz/10', p), { slot: 16 });
  assert.deepEqual(ringKanal('erz/9', p), { slot: 11 });
  fs.writeFileSync(kf, JSON.stringify({ huellen_slots: { 'erz/10': Math.max(...Object.values(pultEnvelopeSlotOfName)) + 1 } }));
  assert.deepEqual(ringKanal('erz/10', p), { fehler: 'kein_ring_kanal' }, 'a slot beyond what this reader knows');
});

test('GET /oszi?kanal=erz/10 reads the extension channel; a ring from before answers kein_ring', async (t) => {
  const { url, optionen } = await stapel(t);
  const kf = path.join(path.dirname(optionen.huellen), 'kern-faehigkeiten.json');
  fs.writeFileSync(kf, JSON.stringify({ huellen_slots: { 'erz/5': 8, 'erz/6': 9, 'erz/7': 10, 'erz/9': 11, 'erz/10': 16 } }));
  const hol = async (q) => { const r = await fetch(`${url}/oszi${q}`); return { code: r.status, j: await r.json() }; };
  // the new kern's capability file with a ring that has no extension (a ring file of the old size): the stream is not readable, the answer says no ring
  schreibeRing(optionen.huellen, { 14: reihe(3000, () => 0.5) }, {});
  assert.deepEqual(await hol('?kanal=erz/10&sek=2'), { code: 409, j: { fehler: 'kein_ring' } });
  assert.equal((await hol('?kanal=master&sek=2')).code, 200, 'the other channels read as before');
  schreibeRing(optionen.huellen, { 14: reihe(3000, () => 0.5), 16: reihe(3000, () => 0.25) }, { zusatz: 1 });
  const r = await hol('?kanal=erz/10&sek=2');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.kanal, 'erz/10');
  assert.equal(r.j.n, 2000);
  assert.ok(Math.abs(r.j.spitze_db - 20 * Math.log10(0.25)) < 0.2, String(r.j.spitze_db));
  const m = await hol('?kanal=master&sek=2');
  assert.ok(Math.abs(m.j.spitze_db - 20 * Math.log10(0.5)) < 0.2, 'master is not the extension channel');
});

// Phase 3 (P4): the header's reserve[0] is the number of extension channels and the stride of the block. A reader takes 1 up to its bound; 6 is the
// target source (slots 16 to 21), the bound of today's table is 1. The pult.json bound is the fourth constructor argument in these tests.
test('six extension channels: every channel reads its own records at stride six', (t) => {
  const o = ordner(t);
  const p = path.join(o, 'sechs');
  const n = CAP + 300;   // across the wrap
  const saetze = { 14: reihe(n, () => 0.5) };
  for (let x = 0; x < 6; ++x) saetze[16 + x] = reihe(n, (i) => 0.01 * (x + 1) + (i % 10) / 10000);
  schreibeRing(p, saetze, { cap: CAP, zusatz: 6 });
  const l = new OhrLeser(p, [14, 16, 17, 18, 19, 20, 21], 500, 6);
  assert.equal(l.lies(500), 500);
  for (let x = 0; x < 6; ++x) {
    const z = l.alle(16 + x);
    assert.equal(z.length, 500);
    for (let i = 0; i < 500; ++i) {
      const r = n - 500 + i;
      assert.ok(Math.abs(z[i].spitze - (0.01 * (x + 1) + (r % 10) / 10000)) < 1e-6, `channel ${16 + x} record ${r}`);
    }
  }
  assert.ok(Math.abs(l.alle(14)[0].spitze - 0.5) < 1e-6, 'the 16 channels are the same bytes');
});

test('a reader with a bound of six reads today\'s ring of one extension channel; a reader with a bound of one refuses a ring of six, above the bound none', (t) => {
  const o = ordner(t);
  const eins = path.join(o, 'eins'), sechs = path.join(o, 'sechs'), sieben = path.join(o, 'sieben');
  schreibeRing(eins, { 14: reihe(300, () => 0.5), 16: reihe(300, () => 0.7) }, { cap: CAP, zusatz: 1 });
  const a = new OhrLeser(eins, [16], 1000, 6);
  assert.equal(a.lies(), 300);
  assert.ok(Math.abs(a.alle(16)[0].spitze - 0.7) < 1e-6, 'the stride of the header is one');
  assert.equal(new OhrLeser(eins, [16]).lies(), 300, 'today\'s bound: today\'s ring reads as before');
  schreibeRing(sechs, { 14: reihe(300, () => 0.5), 16: reihe(300, () => 0.7) }, { cap: CAP, zusatz: 6 });
  assert.equal(new OhrLeser(sechs, [16]).lies(), 300, 'today\'s bound is six: the ring of six reads without naming a bound');
  assert.equal(new OhrLeser(sechs, [16], 1000, 1).lies(), 0, 'bound one: a ring of six is refused, not guessed');
  assert.equal(new OhrLeser(sechs, [14]).lies(), 300);
  assert.equal(new OhrLeser(sechs, [21], 1000, 6).lies(), 300);
  assert.equal(new OhrLeser(sechs, [22], 1000, 6).lies(), 0, 'a channel behind the extension: no data');
  schreibeRing(sieben, { 14: reihe(300, () => 0.5), 16: reihe(300, () => 0.7) }, { cap: CAP, zusatz: 6, zusatzFlag: 7 });
  assert.equal(new OhrLeser(sieben, [16], 1000, 6).lies(), 0, 'above the bound of six: none');
});
