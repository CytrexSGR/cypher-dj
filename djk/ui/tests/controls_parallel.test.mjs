// W25 F6: four ramps to four stream faders sent at once must all reach the core on their own rows (no shared row, no refusal of the server).
// Real in-process page server, the core is a log: acks come from the test (pattern of controls_alias_route.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { stromSpur } from '../project/model.ts';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const teile = (s) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil');
const ack = (o, f) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: 2, ist_sample: 0, ist_beat: 0, grund: '' } });

// sends all bodies at once; the core double acks every part that arrives while a call waits
async function parallel(s, koerper) {
  const n0 = teile(s).length;
  const ps = koerper.map((b) => s.post('/regler', b, CYPHER));
  let fertig = 0;
  for (const p of ps) void p.then(() => { fertig++; });
  let quittiert = n0;
  for (let i = 0; i < 1500 && fertig < ps.length; i++) {
    while (teile(s).length > quittiert) { ack(s.o, teile(s)[quittiert].felder); quittiert++; }
    await warte(20);
  }
  return Promise.all(ps);
}
const aendere = async (s, befehle) => {
  const r = await s.o.proj.sitzung.aendern({ rev: s.projekt().rev, label: 'test', befehle }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
};
const RAMPEN = [1, 2, 3, 5].map((n) => ({ pfad: `erz/${n}/fader`, nach: -12, takte: 4, ab: 'takt' }));

test('four parallel ramps to four stream faders: all 200, four different rows, one /k/teil each (tracks exist)', async (t) => {
  const s = await echterServer(t, 'rp', 31);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  await aendere(s, [1, 2, 3, 5].map((strom) => ({ befehl: 'strom_spur_neu', strom })));
  s.log.length = 0;
  const r = await parallel(s, RAMPEN);
  assert.deepEqual(r.map((x) => x.code), [200, 200, 200, 200], JSON.stringify(r.map((x) => x.j)));
  const erwartet = [1, 2, 3, 5].map((n) => `spur/${stromSpur(s.projekt(), n).nr}/fader`);
  assert.deepEqual(teile(s).map((z) => z.felder.pfad).sort(), [...erwartet].sort());
  assert.deepEqual(r.map((x) => x.j.verschoben_auf), [undefined, undefined, undefined, undefined], 'different paths: nothing is shifted');
});

test('four parallel ramps to streams without a strom track: the tracks are made one by one, every ramp lands on its own row', async (t) => {
  const s = await echterServer(t, 'rp', 32);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  await aendere(s, [{ befehl: 'strom_spur_neu', strom: 2 }]);   // the strudel module is placed with one track, the others come on first use (R9)
  s.log.length = 0;
  const r = await parallel(s, RAMPEN);
  assert.deepEqual(r.map((x) => x.code), [200, 200, 200, 200], JSON.stringify(r.map((x) => x.j)));
  const nrn = [1, 2, 3, 5].map((n) => stromSpur(s.projekt(), n)?.nr);
  assert.ok(nrn.every((n) => n !== undefined) && new Set(nrn).size === 4, `four tracks with four numbers: ${nrn}`);
  const rampen = teile(s).filter((z) => z.felder.dauer_beats > 0);   // the made tracks send their own set parts (dauer 0) too
  assert.deepEqual(rampen.map((z) => z.felder.pfad).sort(), nrn.map((n) => `spur/${n}/fader`).sort());
});
