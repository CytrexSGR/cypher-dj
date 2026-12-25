// Set journal (set to project, step 1): the writer of <name>.set.jsonl, with a fake clock and fake stream folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SetBuch, journalPfad, REGLER_ZEILEN_MAX } from '../areas/mitschnitt/set_buch.ts';

function aufbau(extra = {}) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'setbuch-'));
  const ordner = (st) => path.join(wurzel, `strom${st}`);
  for (const st of [1, 5]) fs.mkdirSync(ordner(st), { recursive: true });
  const schreibeMuster = (st, text, nr, ab_beat, versatz = 0) => {
    fs.writeFileSync(path.join(ordner(st), 'strom1.js'), `${text}\n`);
    fs.writeFileSync(path.join(ordner(st), 'strom1.von.json'), JSON.stringify({ von: 'cypher', zeit: 1, versatz }));
    fs.writeFileSync(path.join(ordner(st), 'status.json'), JSON.stringify({ nr, ab_beat }));
  };
  schreibeMuster(1, 's("bd")', 1, 0);
  schreibeMuster(5, 'note("c2")', 1, 0, 2);
  const uhr = { beat: 100, bpm: 120, sample: 48000 };
  let ms = 1_000_000;
  const zeilen = [];
  const buch = new SetBuch({
    uhr: () => uhr, jetztMs: () => ms, stroeme: () => [1, 5], musterOrdner: ordner,
    kopfStand: () => ({ taktart: [4, 4], live: { slug: 'live', rev: 7 }, graphen: { 'erz/5': 'bass1' }, regler: { 'spur/1/fader': -3 }, kit: { name: 'minikit' }, maschinen: [] }),
    schreibe: (d, t) => { for (const z of t.trim().split('\n')) zeilen.push(JSON.parse(z)); void d; },
    ...extra,
  });
  return { buch, uhr, zeilen, schreibeMuster, tick: (d) => { ms += d; }, wurzel };
}

test('journalPfad: the stem of the recording plus .set.jsonl', () => {
  assert.equal(journalPfad('/a/b/set1.wav'), '/a/b/set1.set.jsonl');
});

test('head line: state at the start per stream, graphs, controls, kit', () => {
  const t = aufbau();
  t.buch.beginne('/a/set1.wav');
  assert.equal(t.zeilen.length, 1);
  const k = t.zeilen[0];
  assert.equal(k.art, 'kopf'); assert.equal(k.v, 1); assert.equal(k.datei, '/a/set1.wav');
  assert.deepEqual(k.uhr, { beat: 100, bpm: 120, sample: 48000 });
  assert.deepEqual(k.taktart, [4, 4]);
  assert.deepEqual(k.live, { slug: 'live', rev: 7 });
  assert.deepEqual(k.graphen, { 'erz/5': 'bass1' });
  assert.deepEqual(k.regler, { 'spur/1/fader': -3 });
  assert.deepEqual(k.kit, { name: 'minikit' });
  const s5 = k.stroeme.find((s) => s.strom === 5);
  assert.equal(s5.text, 'note("c2")'); assert.equal(s5.versatz, 2); assert.equal(s5.nr, 1); assert.equal(s5.ab_beat, 0);
});

test('a regler replay within 2 s after /k/willkommen writes nothing, a later move does', () => {
  const t = aufbau();
  t.buch.ereignis('/k/willkommen', { generation: 1 });
  t.buch.beginne('/a/s.wav');
  t.buch.ereignis('/e/regler', { pfad: 'master/pegel', wert: -2, halter: 'frei', beat: 101 });
  t.buch.flush();
  assert.equal(t.zeilen.filter((z) => z.art === 'regler').length, 0);
  t.tick(2500);
  t.buch.ereignis('/e/regler', { pfad: 'master/pegel', wert: -4, halter: 'mensch', beat: 110 });
  t.buch.flush();
  const r = t.zeilen.filter((z) => z.art === 'regler');
  assert.deepEqual(r.map((z) => [z.pfad, z.wert, z.beat, z.halter]), [['master/pegel', -4, 110, 'mensch']]);
});

test('a ride of 100 events at 10 ms spacing is thinned to at most 51 lines and keeps the last value', () => {
  const t = aufbau();
  t.tick(5000);
  t.buch.beginne('/a/s.wav');
  const beatMs = 0.002;   // 120 BPM: one ms is 0.002 beats
  for (let i = 0; i < 100; i++) t.buch.ereignis('/e/regler', { pfad: 'spur/1/fader', wert: -10 - i * 0.1, halter: 'mensch', beat: 200 + i * 10 * beatMs });
  t.buch.flush();
  const r = t.zeilen.filter((z) => z.art === 'regler');
  assert.ok(r.length <= 51 && r.length >= 40, `lines: ${r.length}`);
  assert.equal(r.at(-1).wert, -10 - 99 * 0.1);
});

test('an unchanged value writes nothing, also not after the head copy of the same value', () => {
  const t = aufbau();
  t.tick(5000);
  t.buch.beginne('/a/s.wav');
  t.buch.ereignis('/e/regler', { pfad: 'spur/1/fader', wert: -3, halter: 'frei', beat: 150 });   // the head said -3
  t.buch.ereignis('/e/regler', { pfad: 'spur/1/fader', wert: -5, halter: 'frei', beat: 151 });
  t.buch.ereignis('/e/regler', { pfad: 'spur/1/fader', wert: -5, halter: 'frei', beat: 152 });
  t.buch.flush();
  assert.equal(t.zeilen.filter((z) => z.art === 'regler').length, 1);
});

test('status.json: a new nr with a landing beat writes a muster line with that beat and the text; ab_beat null writes nothing', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  t.buch.pruefeMuster();
  assert.equal(t.zeilen.filter((z) => z.art === 'muster').length, 0);
  t.schreibeMuster(5, 'note("e2 g2")', 2, 128, 1);
  t.buch.pruefeMuster();
  t.schreibeMuster(1, 's("bd*4")', 2, null);   // the write failed: the old pattern stays
  t.buch.pruefeMuster();
  t.buch.flush();
  const m = t.zeilen.filter((z) => z.art === 'muster');
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].strom, m[0].nr, m[0].beat, m[0].text, m[0].versatz], [5, 2, 128, 'note("e2 g2")', 1]);
  t.buch.pruefeMuster();   // the same nr again: no second line
  t.buch.flush();
  assert.equal(t.zeilen.filter((z) => z.art === 'muster').length, 1);
});

test('status.json: the first pattern of a generator without a clock (ab_beat null, fehler null) is a muster line at the beat of the poll; a real error is not', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  const schreibe = (nr, fehler) => {
    fs.writeFileSync(path.join(t.wurzel, 'strom1', 'strom1.js'), 's("hh*8")\n');
    fs.writeFileSync(path.join(t.wurzel, 'strom1', 'status.json'), JSON.stringify({ nr, ab_beat: null, fehler }));
  };
  schreibe(2, 'parse error');
  t.buch.pruefeMuster();
  schreibe(3, null);
  t.buch.pruefeMuster();
  t.buch.flush();
  const m = t.zeilen.filter((z) => z.art === 'muster');
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].strom, m[0].nr, m[0].beat, m[0].text], [1, 3, 100, 's("hh*8")']);
});

test('graph: only a changed name; tempo, ansage and klang get lines; a restart of the kern is a neustart line', () => {
  const t = aufbau();
  t.tick(5000);
  t.buch.ereignis('/k/willkommen', { generation: 1 });
  t.tick(3000);
  t.buch.beginne('/a/s.wav');
  t.buch.ereignis('/e/graph', { kanal: 'erz/5', name: 'bass1' });   // as in the head
  t.buch.ereignis('/e/graph', { kanal: 'erz/5', name: 'pad2' });
  t.buch.ereignis('/e/tempo', { bpm: 130, ab_beat: 160, dauer_beats: 8 });
  t.buch.vermerke('ansage', { text: 'drop' });
  t.buch.vermerke('klang', { gruppe: 'bass', klang: 'Deep' });
  t.buch.ereignis('/e/neustart', { generation: 2 });
  t.buch.flush();
  const arten = t.zeilen.slice(1).map((z) => z.art);
  assert.deepEqual(arten, ['graph', 'tempo', 'ansage', 'klang', 'neustart']);
  assert.equal(t.zeilen[1].name, 'pad2');
  assert.equal(t.zeilen[2].beat, 160);
});

test('past the cap one voll line and no more regler lines', () => {
  const t = aufbau({ zeilenMax: 1000 });
  t.tick(5000);
  t.buch.beginne('/a/s.wav');
  for (let i = 0; i < 1020; i++) t.buch.ereignis('/e/regler', { pfad: `p/${i % 50}`, wert: i + 1, halter: 'frei', beat: 100 + i });
  t.buch.flush();
  assert.equal(t.zeilen.filter((z) => z.art === 'regler').length, 1000);
  assert.equal(t.zeilen.filter((z) => z.art === 'voll').length, 1);
});

test('a whole night of dense rides fits: the cap covers 12 hours, and moves past 200000 lines are still written', () => {
  // four rows ramping all the time at the 20 Hz the core reports, for 12 hours
  assert.ok(REGLER_ZEILEN_MAX >= 12 * 3600 * 20 * 4, `cap ${REGLER_ZEILEN_MAX}`);
  let geschrieben = 0, letzter = '';
  const t = aufbau({ schreibe: (_d, text) => { geschrieben += text.split('\n').length - 1; letzter = text; } });
  t.tick(5000);
  t.buch.beginne('/a/s.wav');
  const n = 260_000;
  for (let i = 0; i < n; i++) {
    t.buch.ereignis('/e/regler', { pfad: `p/${i % 4}`, wert: i + 1, halter: 'frei', beat: 100 + i * 0.03 });
    if (i % 1000 === 999) t.buch.flush();   // the server flushes every 250 ms: nothing piles up in memory
  }
  assert.equal(geschrieben, n + 1, 'head and every move are on disk');
  assert.ok(letzter.includes(`"wert":${n}`));
});

test('beende writes the end line with the extra fields and nothing after it', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  assert.equal(t.buch.laeuft(), true);
  const d = t.buch.beende({ maschinen_verlauf: { 1: [] } });
  assert.equal(d, '/a/s.set.jsonl');
  const e = t.zeilen.at(-1);
  assert.equal(e.art, 'ende'); assert.deepEqual(e.maschinen_verlauf, { 1: [] }); assert.deepEqual(e.uhr, { beat: 100, bpm: 120, sample: 48000 });
  const n = t.zeilen.length;
  t.buch.vermerke('ansage', { text: 'late' });
  t.buch.ereignis('/e/regler', { pfad: 'a', wert: 1, halter: 'frei', beat: 1 });
  t.buch.flush();
  assert.equal(t.zeilen.length, n);
  assert.equal(t.buch.beende(), null);
  assert.equal(t.buch.laeuft(), false);
});

test('fortsetze (restart of the page server) appends a weiter line without a second head', () => {
  const t = aufbau();
  t.buch.fortsetze('/a/s.wav');
  assert.deepEqual(t.zeilen.map((z) => z.art), ['weiter']);
});

test('graph: the empty-name replay of the kern for a channel without a graph is no line; clearing a known graph is', () => {
  const t = aufbau();
  t.tick(5000);
  t.buch.ereignis('/k/willkommen', { generation: 1 });
  t.tick(3000);
  t.buch.beginne('/a/s.wav');
  t.buch.ereignis('/e/graph', { kanal: 'strom/2', name: '' });
  t.buch.ereignis('/e/graph', { kanal: 'strom/3', name: '' });
  t.buch.ereignis('/e/graph', { kanal: 'erz/5', name: '' });   // a known graph is cleared: a line
  t.buch.flush();
  const g = t.zeilen.slice(1).filter((z) => z.art === 'graph');
  assert.deepEqual(g.map((z) => [z.kanal, z.name]), [['erz/5', '']]);
});

test('a tempo the poll sees changing is a tempo line (the kern sends no tempo event)', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  t.buch.pruefeUhr();
  Object.assign(t.uhr, { beat: 101, bpm: 140, sample: 72000 });
  t.tick(250);
  t.buch.pruefeUhr(); t.buch.pruefeUhr();
  t.buch.flush();
  const tempo = t.zeilen.filter((z) => z.art === 'tempo');
  assert.deepEqual(tempo.map((z) => [z.beat, z.bpm]), [[101, 140]]);
});
