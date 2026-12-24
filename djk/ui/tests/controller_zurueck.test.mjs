// Controller write-back on project tracks: only a controller grip (halter mensch) on spur/<slot>/bk/<k> reaches the project, once per knob after the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ReglerZurueck, laneTreibt, rackLaneTreibt } from '../areas/controller/zurueck.ts';
import { BK_LIVE_SLOTS } from '../project/model.ts';
import { REV_JETZT } from '../areas/proj/session.ts';

const bk = (id, nr, extra = {}) => ({ id, nr, geraet: { art: 'intern', name: 'bk', graph: 'x', parameter: {} }, clips: [], ...extra });
const projekt = (spuren, rev = 7) => ({ rev, spuren });
function bau(p, ruheMs = 25) {
  const gesendet = [], log = [], aendern = [];
  let offen = p === null ? null : { slug: 'a', projekt: p };
  const haken = { beiFrei: null };
  const ctx = { sende: (a, f) => { gesendet.push({ a, f }); return gesendet.length; }, warteQuittung: async () => { haken.beiFrei?.(); return { status: 3, grund: '' }; }, log: (z) => log.push(z) };
  const slugs = [];
  const zugang = { offen: () => offen, aendern: async (d, q, slug) => { aendern.push({ d, q }); slugs.push(slug); if (zugang.wirf) throw new Error('rev_veraltet'); return { code: 200, j: {} }; } };
  const z = new ReglerZurueck(ctx, zugang, ruheMs);
  return { z, gesendet, log, aendern, slugs, zugang, haken, setze: (n, slug = 'a') => { offen = n === null ? null : { slug, projekt: n }; } };
}
const ev = (pfad, wert, halter = 'mensch') => ({ pfad, wert, halter });
const warte = (ms = 120) => new Promise((r) => setTimeout(r, ms));

test('a controller grip on spur/3/bk/2 becomes ONE geraet_param_setzen for the third bk track after the rest, label Controller, source andreas; the hold is released first', async () => {
  const x = bau(projekt([bk('s1', 1), { id: 'a1', nr: 2, geraet: null, clips: [] }, bk('s5', 5), bk('s9', 9)]));
  x.z.ereignis(ev('spur/3/bk/2', 0.2));
  x.z.ereignis(ev('spur/3/bk/2', 0.3));
  x.z.ereignis(ev('spur/3/bk/2', 0.75));
  assert.equal(x.aendern.length, 0, 'nothing before the rest');
  await warte();
  assert.deepEqual(x.gesendet, [{ a: '/k/hand/frei', f: { quelle: 'andreas', pfade: 'spur/3/bk/2' } }]);
  assert.equal(x.aendern.length, 1);
  assert.deepEqual(x.aendern[0], { d: { rev: REV_JETZT, label: 'Controller', befehle: [{ befehl: 'geraet_param_setzen', spur_id: 's9', param: 'k2', wert: 0.75 }] }, q: 'andreas' });
});

// The session applies changes one after the other and refuses a stale rev: a rev read before the write's turn loses the knob
test('a write-back that waits behind another project change still lands', async () => {
  const x = bau(projekt([bk('s1', 1)]));
  let rev = 7, kette = Promise.resolve();
  const geschrieben = [];
  x.zugang.aendern = (d) => {
    const lauf = kette.then(async () => {
      if (d.rev !== REV_JETZT && d.rev !== rev) throw new Error('rev_veraltet');
      rev++; geschrieben.push(d.befehle[0].param);
      return { code: 200, j: {} };
    });
    kette = lauf.catch(() => {});
    return lauf;
  };
  x.z.ereignis(ev('spur/1/bk/1', 0.9)); x.z.ereignis(ev('spur/1/bk/2', 0.1));   // both read rev 7
  await warte();
  assert.deepEqual(geschrieben.sort(), ['k1', 'k2']);
  assert.deepEqual(x.log, []);
});

test('two knobs give two commands; a knob that moves again after the rest gives a second one', async () => {
  const x = bau(projekt([bk('s1', 1)]));
  x.z.ereignis(ev('spur/1/bk/1', 0.1)); x.z.ereignis(ev('spur/1/bk/2', 0.9));
  await warte();
  assert.deepEqual(x.aendern.map((a) => a.d.befehle[0].param).sort(), ['k1', 'k2']);
  x.z.ereignis(ev('spur/1/bk/1', 0.4));
  await warte();
  assert.equal(x.aendern.length, 3);
});

test('what the project caused is never written back: holders andreas, cypher, plan and frei, and a value that equals the project value', async () => {
  const p = projekt([bk('s1', 1)]);
  p.spuren[0].geraet.parameter.k3 = 0.6;
  const x = bau(p);
  x.z.ereignis(ev('spur/1/bk/1', 0.2, 'andreas'));
  x.z.ereignis(ev('spur/1/bk/1', 0.3, 'cypher'));
  x.z.ereignis(ev('spur/1/bk/1', 0.4, 'plan:cypher'));
  x.z.ereignis(ev('spur/1/bk/1', 0.5, 'frei'));
  x.z.ereignis(ev('spur/1/bk/3', 0.6, 'mensch'));        // the controller sits on the value the project already holds
  x.z.ereignis(ev('spur/1/bk/4', 0.5, 'mensch'));        // the default 0.5 of an untouched knob
  await warte();
  assert.equal(x.aendern.length, 0);
  assert.equal(x.gesendet.length, 0, 'and the hold of nobody is released');
});

test('a touch without a move (halter mensch, the value seen before) writes nothing; the first move afterwards does', async () => {
  const x = bau(projekt([bk('s1', 1)]));
  x.z.ereignis(ev('spur/1/bk/1', 0.8, 'frei'));          // the row stands at 0.8 (a stale value of an earlier project)
  x.z.ereignis(ev('spur/1/bk/1', 0.8, 'mensch'));        // a touch: the holder changes, the value does not
  await warte();
  assert.equal(x.aendern.length, 0);
  x.z.ereignis(ev('spur/1/bk/1', 0.85, 'mensch'));
  await warte();
  assert.equal(x.aendern.length, 1);
});

test('a knob driven by a lane or a clip envelope of its track is never written back; other knobs of that track are', async () => {
  const lane = bk('s1', 1, { automation: [{ id: 'l1', ziel: 'geraet.k2', punkte: [] }] });
  const huell = bk('s2', 2, { clips: [{ id: 'c1', huellkurven: [{ ziel: 'geraet.k5', punkte: [] }] }] });
  const x = bau(projekt([lane, huell]));
  x.z.ereignis(ev('spur/1/bk/2', 0.9)); x.z.ereignis(ev('spur/2/bk/5', 0.9));
  x.z.ereignis(ev('spur/1/bk/3', 0.9)); x.z.ereignis(ev('spur/2/bk/6', 0.9));
  await warte();
  assert.deepEqual(x.aendern.map((a) => [a.d.befehle[0].spur_id, a.d.befehle[0].param]).sort(), [['s1', 'k3'], ['s2', 'k6']]);
  assert.equal(laneTreibt(lane, 'k2'), true);
  assert.equal(laneTreibt(lane, 'k3'), false);
});

test('rows without a bk track (slot beyond the tracks), channel rows, other rows and no open project write nothing', async () => {
  const x = bau(projekt([bk('s1', 1)]));
  for (const pfad of ['spur/2/bk/1', 'erz/5/bk/1', 'spur/1/fader', 'spur/1/bk/65', 'spur/10/bk/1']) x.z.ereignis(ev(pfad, 0.9));
  await warte();
  assert.equal(x.aendern.length, 0);
  const y = bau(null);
  y.z.ereignis(ev('spur/1/bk/1', 0.9));
  await warte();
  assert.equal(y.aendern.length, 0);
});

test('a slot beyond BK_LIVE_SLOTS has no core row: it gives nothing even if a row name is sent; the 32nd bk track writes back', async () => {
  const spuren = Array.from({ length: BK_LIVE_SLOTS + 1 }, (_, i) => bk(`s${i + 1}`, i + 1));
  const x = bau(projekt(spuren));
  x.z.ereignis(ev(`spur/${BK_LIVE_SLOTS + 1}/bk/1`, 0.9));
  await warte();
  assert.equal(x.aendern.length, 0);
  x.z.ereignis(ev(`spur/${BK_LIVE_SLOTS}/bk/1`, 0.9));
  await warte();
  assert.equal(BK_LIVE_SLOTS, 32);
  assert.equal(x.aendern.length, 1);
  assert.equal(x.aendern[0].d.befehle[0].spur_id, `s${BK_LIVE_SLOTS}`);
});

test('the project closes while the value waits: nothing is written; a refused change is logged and does not throw', async () => {
  const x = bau(projekt([bk('s1', 1)]));
  x.z.ereignis(ev('spur/1/bk/1', 0.9));
  x.setze(null);
  await warte();
  assert.equal(x.aendern.length, 0);
  x.setze(projekt([bk('s1', 1)]));
  x.zugang.wirf = true;
  x.z.ereignis(ev('spur/1/bk/1', 0.95));
  await warte();
  assert.equal(x.aendern.length, 1);
  assert.deepEqual(x.log.map((l) => l.typ), ['controller_zurueck_fehler']);
});

test('verwirf drops the waiting values', async () => {
  const x = bau(projekt([bk('s1', 1)]));
  x.z.ereignis(ev('spur/1/bk/1', 0.9));
  x.z.verwirf();
  await warte();
  assert.equal(x.aendern.length, 0);
});

test('wartet: true from the grip until its write-back is done, false for other rows and after the project was replaced', async () => {
  const x = bau(projekt([bk('s1', 1)]));
  assert.equal(x.z.wartet('spur/1/bk/2'), false);
  x.z.ereignis(ev('spur/1/bk/2', 0.8));
  assert.equal(x.z.wartet('spur/1/bk/2'), true, 'waiting for the rest');
  assert.equal(x.z.wartet('spur/1/bk/3'), false);
  await warte();
  assert.equal(x.z.wartet('spur/1/bk/2'), false, 'written back');
  x.z.ereignis(ev('spur/1/bk/2', 0.1));
  x.z.verwirf();
  assert.equal(x.z.wartet('spur/1/bk/2'), false);
});

const rackSpur = (id, nr, slot, werte = [0, 0, 0, 0], extra = {}) => ({
  id, nr, name: id, clips: [], ...extra,
  rack: { slot, namen: ['', '', '', ''], makros: [{ ziel: [] }, { ziel: [] }, { ziel: [] }, { ziel: [] }], werte },
});

test('rack macro: three controller grips on rack/2/m1 give ONE rack_makro with the last value after the rest, the hold released first', async () => {
  const x = bau(projekt([bk('s1', 1), rackSpur('s2', 2, 2)]));
  x.z.ereignis(ev('rack/2/m1', 0.2));
  x.z.ereignis(ev('rack/2/m1', 0.3));
  x.z.ereignis(ev('rack/2/m1', 0.8));
  assert.equal(x.aendern.length, 0, 'nothing before the rest');
  assert.equal(x.z.wartet('rack/2/m1'), true);
  await warte();
  assert.deepEqual(x.gesendet, [{ a: '/k/hand/frei', f: { quelle: 'andreas', pfade: 'rack/2/m1' } }]);
  assert.deepEqual(x.aendern, [{ d: { rev: REV_JETZT, label: 'Controller', befehle: [{ befehl: 'rack_makro', strang_id: 's2', nr: 1, wert: 0.8 }] }, q: 'andreas' }]);
  assert.deepEqual(x.slugs, ['a'], 'the write names the project the knob was read in');
});

test('rack macro: holder andreas, a lane on the macro, a slot without a rack and the project value write nothing; bk rows still write', async () => {
  const lane = { automation: [{ id: 'l1', ziel: 'rack.m2', punkte: [] }] };
  const p = projekt([rackSpur('s1', 1, 2, [0.6, 0, 0, 0]), rackSpur('s2', 2, 3, [0, 0, 0, 0], lane), bk('s3', 3)]);
  const x = bau(p);
  x.z.ereignis(ev('rack/2/m3', 0.9, 'andreas'));
  x.z.ereignis(ev('rack/3/m2', 0.9));                    // the lane drives it
  x.z.ereignis(ev('rack/5/m1', 0.9));                    // no strip on slot 5
  x.z.ereignis(ev('rack/2/m1', 0.6));                    // the value the project holds
  await warte();
  assert.equal(x.aendern.length, 0);
  assert.equal(x.gesendet.length, 0, 'and no hold is released');
  x.z.ereignis(ev('rack/3/m1', 0.4));                    // another macro of the lane strip
  x.z.ereignis(ev('spur/1/bk/3', 0.9));
  await warte();
  assert.deepEqual(x.aendern.map((a) => a.d.befehle[0].befehl).sort(), ['geraet_param_setzen', 'rack_makro']);
  assert.equal(rackLaneTreibt(p.spuren[1], 2), true);
  assert.equal(rackLaneTreibt(p.spuren[1], 1), false);
  assert.equal(rackLaneTreibt({}, 1), false);
});

test('rack macro: a rack path outside m1..m4 or slot 0 is no row', async () => {
  const x = bau(projekt([rackSpur('s1', 1, 2)]));
  for (const pfad of ['rack/2/m5', 'rack/0/m1', 'rack/2/m0']) x.z.ereignis(ev(pfad, 0.9));
  await warte();
  assert.equal(x.aendern.length, 0);
});

test('a project switch while the hold is released drops the value although the strand id is the same (bk path and rack macro path)', async () => {
  const x = bau(projekt([bk('s1', 1), rackSpur('s2', 2, 2)]));
  let n = 0;   // every release is followed by another project with the same strand ids
  x.haken.beiFrei = () => x.setze(projekt([bk('s1', 1), rackSpur('s2', 2, 2)]), `b${++n}`);
  x.z.ereignis(ev('spur/1/bk/1', 0.8));
  x.z.ereignis(ev('rack/2/m1', 0.8));
  await warte();
  assert.equal(x.gesendet.length, 2, 'both holds were released');
  assert.deepEqual(x.aendern, [], 'a value for another project is dropped');
  x.haken.beiFrei = null;
  x.z.ereignis(ev('spur/1/bk/1', 0.3));
  await warte();
  assert.equal(x.aendern.length, 1, 'the same project still writes');
});
