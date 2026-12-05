// Wave 28 S6 on the real page server: POST /gewissen `lassen` (the counter of a voice stands still, the row reads `gelassen`, the hints skip it),
// the sound ride of the knobs of a graph (`regler` events) resets a frame or bass voice and no other, and the group write carries the counter's hint (S6d).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer, hol } from './support/echter_server.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const T = { timeout: 300_000 };
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }], kanten: [] };
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'eff.json'), JSON.stringify(EFF));
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  s.bar = (n) => { s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: (n - 1) * 4, bpm: 128, bpm_pro_s: 0 }; };
  s.gewissen = async () => (await hol(`${s.url}/gewissen`)).json();
  s.zeile = async (n) => (await s.gewissen()).stand.find((z) => z.strom === n);
  s.schreib = async (strom, text) => { const r = await s.post('/strudel', { strom, text }); assert.equal(r.code, 200, JSON.stringify(r)); return r.j; };
  return s;
};

test('S6a: lassen freezes the counter of stream 3, the row says gelassen until the bar it names, the hint skips it, and afterwards it counts on', T, async (t) => {
  const s = await live(t, 'ls1', 81);
  s.bar(1);
  await s.schreib(2, 'note("c3 c3")');
  await s.schreib(3, 'note("c4*4")');
  s.bar(90);
  assert.equal((await s.zeile(3)).urteil, 'ueberfaellig');
  const r = await s.post('/gewissen', { aktion: 'lassen', strom: 3, takte: 16 });
  assert.equal(r.code, 200, JSON.stringify(r));
  const z = r.j.stand.find((x) => x.strom === 3);
  assert.deepEqual([z.urteil, z.gelassen_bis, z.takte_alt], ['gelassen', 106, 89]);
  assert.equal(r.j.stand.find((x) => x.strom === 2).gelassen_bis, undefined, 'the field is only there for a voice that is left alone');
  s.bar(100);
  assert.equal((await s.zeile(3)).takte_alt, 89, 'stands still');
  const h = (await s.schreib(1, 's("bd*4")')).hinweise;
  assert.deepEqual(h.filter((x) => /^stream 3 \(/.test(x)), [], 'a voice that is left alone is not named');
  s.bar(130);
  const danach = await s.zeile(3);
  assert.deepEqual([danach.urteil, danach.gelassen_bis, danach.takte_alt], ['ueberfaellig', undefined, 130 - 1 - 16], 'the 16 bars of the window never counted');
  let f = await s.post('/gewissen', { aktion: 'lassen', strom: 3, takte: 0 });
  assert.deepEqual([f.code, f.j.fehler], [400, 'takte']);
  f = await s.post('/gewissen', { aktion: 'lassen', strom: 6 });
  assert.deepEqual([f.code, f.j.fehler], [409, 'strom_still']);
  f = await s.post('/gewissen', { aktion: 'lassen', strom: 3 });
  assert.equal(f.j.stand.find((x) => x.strom === 3).gelassen_bis, 130 + 32, 'the default is 32 bars');
});

test('S6b: a ramp on a knob of the graph resets a frame or bass voice and no other voice', T, async (t) => {
  const s = await live(t, 'ls2', 82);
  s.bar(1);
  await s.schreib(2, 'note("c2 c2")');
  await s.schreib(3, 'note("c4*4")');
  s.bar(60);
  s.o.bewegung.vermerke('erz/3', 'regler');
  let z = await s.zeile(3);
  assert.deepEqual([z.material_seit_takt, z.takte_alt], [1, 59], 'a figure is not renewed by a ride');
  s.o.bewegung.vermerke('erz/2', 'regler');
  z = await s.zeile(2);
  assert.deepEqual([z.material_seit_takt, z.quelle, z.takte_alt], [60, 'klang', 0], 'the bass is');
  s.bar(70);
  assert.equal((await s.zeile(2)).takte_alt, 10);
});

// Found on instance i: the kern names the knobs of a stream strom/<n>/bk/<k> (the page keeps erz/<n>/... as an alias), and the book only knew the alias
test('S6b: the real word of the kern for a knob of a stream (strom/<n>/bk/<k>) is a sound ride too', T, async (t) => {
  const s = await live(t, 'ls2b', 84);
  s.bar(1);
  await s.schreib(2, 'note("c2 c2")');
  await s.schreib(3, 'note("c4*4")');
  s.bar(60);
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'strom/3/bk/1', wert: 0.2 } });
  assert.equal((await s.zeile(3)).takte_alt, 59, 'a figure is not renewed by a ride');
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'strom/2/bk/1', wert: 0.2 } });
  const z = await s.zeile(2);
  assert.deepEqual([z.material_seit_takt, z.quelle, z.takte_alt], [60, 'klang', 0], 'the bass is');
});

test('S6d: the group write carries the hint of the counter for a stream outside the group, once', T, async (t) => {
  const s = await live(t, 'ls3', 83);
  s.bar(1);
  await s.schreib(2, 'note("c3 c3")');
  await s.schreib(3, 'note("c4*4")');
  s.bar(90);
  const r = await s.post('/strudel/gruppe', { muster: [{ strom: 1, text: 's("bd*4")' }, { strom: 2, text: 'note("c3 e3")' }] });
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.equal(r.j.hinweise.length, 1, JSON.stringify(r.j.hinweise));
  assert.match(r.j.hinweise[0], /^stream 3 \(figur\) has played the same material for 89 bars \(200\): its turn before a new colour; /);
});
