// Set journal wiring (set to project, step 2): start hook, events, stop hook through baueSetBuch and the area.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setBuchBereich } from '../areas/mitschnitt/set_buch.ts';
import { baueSetBuch } from '../areas/mitschnitt/set_buch_server.ts';

function aufbau() {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'setbuch-b-'));
  const ordner = (st) => path.join(wurzel, `strom${st}`);
  fs.mkdirSync(ordner(1), { recursive: true });
  fs.writeFileSync(path.join(ordner(1), 'strom1.js'), 's("bd")\n');
  fs.writeFileSync(path.join(ordner(1), 'strom1.von.json'), JSON.stringify({ von: 'cypher', zeit: 1, versatz: 0 }));
  fs.writeFileSync(path.join(ordner(1), 'status.json'), JSON.stringify({ nr: 1, ab_beat: 0 }));
  fs.writeFileSync(path.join(ordner(1), 'lebt.json'), JSON.stringify({ zeit: 1, strom: 1, ziel: 'kit:techno+rec' }));
  const live = { live: true, rev: 3, plaetze: [{ typ: 'leer' }, { typ: 'maschine' }], spuren: [] };
  const teile = baueSetBuch({
    uhr: () => ({ beat: 8, bpm: 128, sample: 0 }), stroeme: () => [1], musterOrdner: ordner,
    regler: () => ({}), graphen: () => ({}), wirt: () => ({}), taktart: () => [4, 4],
    liveProjekt: () => live, liveOrdner: () => null,
    zustandsDatei: path.join(wurzel, 'zustand.json'), instanz: 'x', jetztMs: () => 5000,
  });
  return { teile, wurzel };
}

test('start hook, an event and the stop hook write head, event and end beside the WAV; a live copy is saved', () => {
  const { teile, wurzel } = aufbau();
  const wav = path.join(wurzel, 'set1.wav');
  teile.beiStart(wav);
  const b = setBuchBereich({ log() {} }, { buch: teile.buch, aufnahme: () => null, intervallMs: 100000 });
  b.ereignis('/e/ansage', { text: 'hello' });
  teile.beiStopp(wav);
  const zeilen = fs.readFileSync(path.join(wurzel, 'set1.set.jsonl'), 'utf8').trim().split('\n').map((z) => JSON.parse(z));
  assert.equal(zeilen[0].art, 'kopf');
  assert.deepEqual(zeilen[0].kit, { name: 'techno+rec' });
  assert.deepEqual(zeilen[0].maschinen, [{ platz: 2 }]);
  assert.equal(zeilen.at(-1).art, 'ende');
  assert.equal(JSON.parse(fs.readFileSync(path.join(wurzel, 'set1.set.live.json'), 'utf8')).rev, 3);
});

test('a kit change while recording is a line of the journal', async () => {
  const { teile, wurzel } = aufbau();
  const wav = path.join(wurzel, 'set1.wav');
  teile.beiStart(wav);
  setBuchBereich({ log() {} }, { buch: teile.buch, aufnahme: () => null, intervallMs: 5 });
  const warte = () => new Promise((f) => setTimeout(f, 40));
  await warte();
  fs.writeFileSync(path.join(wurzel, 'strom1', 'kit_ziel'), 'kit:battery\n');
  await warte();
  teile.beiStopp(wav);
  const kits = fs.readFileSync(path.join(wurzel, 'set1.set.jsonl'), 'utf8').trim().split('\n').map((z) => JSON.parse(z)).filter((z) => z.art === 'kit');
  assert.deepEqual(kits.map((z) => [z.strom, z.name, typeof z.beat]), [[1, 'battery', 'number']]);
});

test('a second recording gets its own journal and the stop hook without a book is a no-op', () => {
  const { teile, wurzel } = aufbau();
  teile.beiStopp(path.join(wurzel, 'nie.wav'));
  assert.ok(!fs.existsSync(path.join(wurzel, 'nie.set.jsonl')));
  for (const n of ['a', 'b']) { teile.beiStart(path.join(wurzel, `${n}.wav`)); teile.beiStopp(path.join(wurzel, `${n}.wav`)); }
  assert.ok(fs.existsSync(path.join(wurzel, 'a.set.jsonl')) && fs.existsSync(path.join(wurzel, 'b.set.jsonl')));
  assert.equal(fs.readFileSync(path.join(wurzel, 'b.set.jsonl'), 'utf8').split('\n').filter(Boolean).length >= 2, true);
});

test('a mark that cannot be written to the journal is not answered as set', () => {
  const { teile, wurzel } = aufbau();
  assert.equal(teile.beiMarke('here', path.join(wurzel, 'set.wav')), true);
  const t = aufbau();
  assert.throws(() => t.teile.beiMarke('here', path.join(t.wurzel, 'no-such-folder', 'set.wav')), /set journal/);
});
