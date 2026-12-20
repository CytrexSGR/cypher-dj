// Beat FX on a stream: POST /fx/zuweisung with a stream channel (erz/<n>) is the write of the alias row erz/<n>/fx/<u> (the core has no stream channels:
// the beat FX of a stream are the rows spur/<nr>/fx/<u> of its strom track); a core channel waits for the receipt and a refusal is a 409, never ok.
// Real in-process page server on its own project folders, the core is a log: the receipts come from the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { stromSpur } from '../project/model.ts';
import { Oberflaeche } from '../server.ts';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const an = (s, adr) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === adr);
const quittiere = (o, f, status, grund = '') => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status, ist_sample: 0, ist_beat: 0, grund } });

// POST /fx/zuweisung while the core double receipts every /k/teil and /k/fx/zuweisung that arrives (status 6 with the reason, else 2)
async function zuweisung(s, body, { refuse = '' } = {}, kopf = CYPHER) {
  const p = s.post('/fx/zuweisung', body, kopf);
  let fertig = false;
  void p.then(() => { fertig = true; });
  const gesehen = new Set();
  for (let i = 0; i < 1500 && !fertig; i++) {
    for (const adr of ['/k/teil', '/k/fx/zuweisung']) for (const z of an(s, adr)) {
      if (gesehen.has(z.felder.id)) continue;
      gesehen.add(z.felder.id);
      if (refuse) quittiere(s.o, z.felder, 6, refuse); else quittiere(s.o, z.felder, 2);
    }
    await warte(20);
  }
  return p;
}
async function aufbau(t) {
  const s = await echterServer(t, 'fxs', 3);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  const r = await s.o.proj.sitzung.aendern({ rev: s.projekt().rev, label: 'test', befehle: [{ befehl: 'strom_spur_neu', strom: 2 }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  s.log.length = 0;
  return s;
}

test('the lists of core channels are the contract lists (osc.json fx_kanal_12 and fx_kanal_3)', async () => {
  const { default: osc } = await import('../../contract/osc.json', { with: { type: 'json' } });
  assert.deepEqual(Oberflaeche.FX_ZUWEISUNG_KANAL, osc.werte.fx_kanal_12.liste);
  assert.deepEqual(Oberflaeche.FX3_ZUWEISUNG_KANAL, osc.werte.fx_kanal_3.liste);
});

test('a stream channel is the alias row: /k/teil spur/<nr>/fx/<u>, never /k/fx/zuweisung; on and off, every unit', async (t) => {
  const s = await aufbau(t);
  const nr = stromSpur(s.projekt(), 2).nr;
  for (const [einheit, an_] of [[1, true], [2, true], [3, true], [1, false]]) {
    const r = await zuweisung(s, { einheit, kanal: 'erz/2', an: an_ });
    assert.deepEqual([r.code, r.j.ok], [200, true], JSON.stringify(r.j));
    const z = an(s, '/k/teil').at(-1).felder;
    assert.deepEqual([z.pfad, z.nach], [`spur/${nr}/fx/${einheit}`, an_ ? 1 : 0]);
  }
  assert.equal(an(s, '/k/fx/zuweisung').length, 0, 'the core has no stream channel');
});

test('a stream without a strom track gets one (as every alias write); a stream outside the alias set and a non-stream channel are 400', async (t) => {
  const s = await aufbau(t);
  assert.ok(!stromSpur(s.projekt(), 5));
  assert.equal((await zuweisung(s, { einheit: 2, kanal: 'erz/5', an: true })).code, 200);
  assert.ok(stromSpur(s.projekt(), 5));
  for (const kanal of ['erz/4', 'erz/8', 'erz/17', 'erz/01', 'deck/3', 'bus/1']) assert.equal((await zuweisung(s, { einheit: 1, kanal, an: true })).code, 400, kanal);
  assert.equal((await zuweisung(s, { einheit: 4, kanal: 'erz/2', an: true })).code, 400);
  assert.equal((await zuweisung(s, { einheit: 1, kanal: 'erz/2', an: 1 })).code, 400);
});

test('a refusal of the core is a 409 with its reason, for a core channel and for a stream row', async (t) => {
  const s = await aufbau(t);
  let r = await zuweisung(s, { einheit: 1, kanal: 'deck/1', an: true }, { refuse: 'ausserhalb_bereich' });
  assert.deepEqual([r.code, r.j.fehler, r.j.ok], [409, 'ausserhalb_bereich', undefined], JSON.stringify(r.j));
  r = await zuweisung(s, { einheit: 1, kanal: 'erz/2', an: true }, { refuse: 'ausserhalb_bereich' });
  assert.deepEqual([r.code, r.j.fehler, r.j.ok], [409, 'ausserhalb_bereich', undefined], JSON.stringify(r.j));
  r = await zuweisung(s, { einheit: 1, kanal: 'deck/1', an: true });
  assert.deepEqual([r.code, r.j.ok], [200, true], JSON.stringify(r.j));
});

test('AUTO off holds a stream channel back for Cypher (the alias write checks the stream), the human is not held', async (t) => {
  const s = await aufbau(t);
  const { setzeAutonom } = await import('../../generator/src/pattern_state.mjs');
  setzeAutonom(s.muster + '2', false);
  const r = await zuweisung(s, { einheit: 1, kanal: 'erz/2', an: true }, {}, CYPHER);
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(an(s, '/k/teil').length, 0);
});

test('szene laden sends only assignments a unit accepts; a channel nobody takes is left out, a refusal of the core is listed, not counted done', async (t) => {
  const s = await echterServer(t, 'fxsz', 4);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  const ev = (kanal, a) => s.o.vomKern({ adresse: '/e/fx/zuweisung', felder: { einheit: 1, kanal, an: a } });
  ev('deck/1', 1); ev('deck/3', 1);   // deck/3 is no Beat FX channel of the core
  assert.equal((await s.post('/szene', { aktion: 'sichern', name: 'z' }, CYPHER)).code, 200);
  ev('deck/1', 0); ev('deck/3', 0);
  s.log.length = 0;
  const r = await s.post('/szene', { aktion: 'laden', name: 'z' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.fx, ['zuweisung:1:deck/1'], JSON.stringify(r.j));
  assert.deepEqual(r.j.ausgelassen.filter((x) => x.ziel.startsWith('fx_zuweisung')), [{ ziel: 'fx_zuweisung:1:deck/3', grund: 'kanal_nicht_zuweisbar' }]);
  s.o.kern.uhr = { beat: 4 * (r.j.anker_takt - 1), bpm: 128, mono_ns: 0 };
  let z;
  for (let i = 0; i < 300 && !(z = an(s, '/k/fx/zuweisung')[0]); i++) await warte(20);
  assert.ok(z, 'the accepted channel goes out at the anchor');
  quittiere(s.o, z.felder, 6, 'ausserhalb_bereich');
  for (let i = 0; i < 500 && !s.log.some((x) => x.typ === 'szene_fx'); i++) await warte(20);
  const log = s.log.find((x) => x.typ === 'szene_fx');
  assert.deepEqual(an(s, '/k/fx/zuweisung').map((x) => x.felder.kanal), ['deck/1'], 'deck/3 was never sent');
  assert.deepEqual(log.fx, [], 'a refused assignment is not done');
  assert.deepEqual(log.ausgelassen.map((x) => [x.ziel, x.grund]), [['fx_zuweisung:1:deck/1', 'ausserhalb_bereich'], ['fx_zuweisung:1:deck/3', 'kanal_nicht_zuweisbar']]);
});
