// Device faces, the peak history (face/history.js): points carry their arrival time, holes stay holes, a change of stage drops the old points, nothing is drawn while
// hidden and at most 30 pictures a second; the compressor, limiter and multiband faces carry it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HISTORY_MS, GAP_MS, createHistory, collect, segments, buildHistory } from '../public/face/history.js';
import { baueKompFace, kompParameterTabelle } from '../public/face/comp.js';
import { baueLimiterFace, limParameterTabelle } from '../public/face/limiter.js';
import { baueMultibandFace, mbParameterTabelle, mbParameterListe } from '../public/face/multiband.js';
import { KOMP_PARAMETER, LIM_PARAMETER } from '../public/production/inserts.js';
import { neuesDokument } from './support/face_dom.mjs';

const pegel = (t, ein = -10, aus = -14) => ({ ein, aus, t });

test('collect: one point per report at its arrival time; the same report twice and a stale one add nothing', () => {
  const h = createHistory();
  collect(h, { pegel: pegel(1000), gr: { db: 4, t: 1010 } }, 1020);
  collect(h, { pegel: pegel(1000), gr: { db: 4, t: 1010 } }, 1040);
  collect(h, { pegel: pegel(1100, -8, -13), gr: null }, 1110);
  assert.deepEqual(h.series('level').map((p) => [p.t, p.in, p.out]), [[1000, -10, -14], [1100, -8, -13]]);
  assert.deepEqual(h.series('gr'), [{ t: 1010, db: 4 }]);
  collect(h, { pegel: pegel(1200) }, 5000);
  assert.equal(h.series('level').length, 2, 'a reading older than 500 ms is not new data');
});

test('the window holds 8 seconds; a hole stays a hole', () => {
  const h = createHistory();
  for (let t = 0; t <= 12000; t += 100) collect(h, { pegel: pegel(t) }, t);
  assert.equal(HISTORY_MS, 8000);
  assert.ok(h.series('level')[0].t >= 12000 - HISTORY_MS - GAP_MS);
  const pts = [{ t: 0 }, { t: 100 }, { t: 200 }, { t: 200 + GAP_MS + 1 }, { t: 300 + GAP_MS + 1 }];
  assert.deepEqual(segments(pts).map((s) => s.length), [3, 2]);
});

test('multiband readings are per band; the stage value is used only while no band reports; another stage drops the old points', () => {
  const h = createHistory();
  collect(h, { key: 1, bands: [{ db: 3, t: 10 }, { db: -2, t: 10 }, null], gr: { db: 3, t: 10 } }, 20);
  assert.deepEqual([h.series('b1'), h.series('b2'), h.series('b3'), h.series('gr')].map((s) => s.map((p) => p.db)), [[3], [-2], [], []]);
  collect(h, { key: 2, pegel: pegel(30) }, 40);
  assert.equal(h.series('b1').length, 0);
  assert.equal(h.series('level').length, 1);
});

/** a canvas double: counts the pictures and notes every text */
function canvasDok() {
  const dok = neuesDokument(), stand = { pictures: 0, texts: [] };
  const ctx = new Proxy({}, { get: (_o, k) => (k === 'clearRect' ? () => { stand.pictures++; stand.texts = []; } : k === 'fillText' ? (s) => stand.texts.push(s) : () => {}), set: () => true });
  const create = dok.createElement;
  dok.createElement = (tag) => {
    const e = create(tag);
    if (tag === 'canvas') e.getContext = () => ctx;
    e.after = (x) => { const list = e.eltern.kinder; x.eltern = e.eltern; list.splice(list.indexOf(e) + 1, 0, x); };   // the fake DOM has no after()
    return e;
  };
  return { dok, stand };
}

test('the picture: at most 30 a second, none while hidden, quiet without data, threshold named', () => {
  const { dok, stand } = canvasDok(), host = dok.createElement('div'), h = createHistory();
  const view = buildHistory(host, { line: () => ({ db: -18, label: 'THR' }) });
  const canvas = host.finde('fa-history-canvas')[0];
  view.draw(h, 1000);
  assert.equal(stand.pictures, 1);
  assert.ok(stand.texts.includes('NO SIGNAL'));
  assert.ok(stand.texts.includes('THR −18'));
  view.draw(h, 1020);
  assert.equal(stand.pictures, 1, 'not before 33 ms');
  canvas.offsetParent = null;
  view.draw(h, 2000);
  assert.equal(stand.pictures, 1, 'hidden: no picture');
  canvas.offsetParent = host;
  collect(h, { pegel: pegel(2000), gr: { db: 4.2, t: 2000 } }, 2000);
  view.draw(h, 2040);
  assert.equal(stand.pictures, 2);
  assert.ok(!stand.texts.includes('NO SIGNAL'));
  assert.match(host.finde('fa-history-title')[0].textContent, /PEAK HISTORY · LAST 8 S/);
  view.destroy();
  assert.equal(host.kinder.length, 0);
});

test('the compressor, limiter and multiband faces carry the history and feed it in live()', () => {
  const values = (list) => Object.fromEntries(list.map((q) => [q.name, q.vorgabe]));
  const cases = [
    [baueKompFace, KOMP_PARAMETER, kompParameterTabelle(KOMP_PARAMETER), { knie: 'regler' }],
    [baueLimiterFace, LIM_PARAMETER, limParameterTabelle(LIM_PARAMETER), {}],
    [baueMultibandFace, mbParameterListe(), mbParameterTabelle(), {}],
  ];
  for (const [build, list, table, extra] of cases) {
    const { dok, stand } = canvasDok(), host = dok.createElement('div'), v = values(list);
    let t = 100;
    const face = build(host, { ...extra, parameter: table, get: (n) => v[n], set: () => true, an: { get: () => true, set() {} }, readings: () => ({ key: 1, pegel: pegel(t) }) });
    assert.equal(host.finde('fa-history').length, 1, build.name);
    t = 5000;
    face.live(5000);
    assert.ok(stand.pictures > 0 && !stand.texts.includes('NO SIGNAL'), `${build.name} draws its reading`);
    face.zerstoere();
  }
});
