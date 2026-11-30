// FIND MIX task T4: rendereMixVarianten renders the master of whole project models, one file each, from copies of the open project.
// Against the REAL S2 integration (tests/support/output_setup.mjs) with the render double tests/support/render_attrappe.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { rendereMixVarianten, MAX_MIX_MODELLE } from '../areas/proj/output_mix.ts';

const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const tmpOrdner = (a) => path.join(a.tmp, 'tmpdir');
const UMG = (a, extra = {}) => ({ TMPDIR: tmpOrdner(a), RENDER_ATTRAPPE_MISCHUNG: '1', ...extra });
const tmpReste = (a) => fs.readdirSync(tmpOrdner(a)).sort();
const gesehen = (r) => r;

async function neu(t) {
  const a = await aufbau(t, { tempo: 120 });
  fs.mkdirSync(tmpOrdner(a));
  await a.aendern([{ befehl: 'spur_aendern', spur_id: 's3', mute: true }], 'Lead mute');   // an unfrozen Surge track would need a freeze
  return a;
}
// the project with every track `db` louder (the double scales a track by its fader)
const lauter = (p, db) => { const q = structuredClone(p); for (const s of q.spuren) s.fader_db += db; return q; };
const lauf = (a, modelle, nimm = async (r) => gesehen(r), streifen, streifenA) =>
  mitUmgebung(UMG(a), () => ruf(() => rendereMixVarianten(a.ausgabe, a.zugang, modelle, 0, 8, nimm, streifen, streifenA)));

test('two models give two files, the louder model about 6 dB higher, files exist while nimm runs', async (t) => {
  const a = await neu(t);
  const p = structuredClone(a.projekt());
  let da = [];
  const r = await lauf(a, [p, lauter(p, 6)], async (x) => { da = x.teile.map((y) => fs.existsSync(y.datei)); return x; });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.teile.length, 2);
  assert.deepEqual(da, [true, true]);
  assert.ok(r.body.teile.every((x) => !x.stumm && x.frames > 0));
  const d = r.body.teile[1].spitze_db - r.body.teile[0].spitze_db;
  assert.ok(Math.abs(d - 6) < 0.2, `difference ${d}`);
  assert.equal(r.body.slug, a.offen().slug);
  assert.equal(r.body.rev, a.projekt().rev);
  assert.deepEqual(r.body.streifen, [], 'no strips asked for');
});

test('every playback file and temporary folder is deleted, also after a failing nimm; the open project is unchanged', async (t) => {
  const a = await neu(t);
  const vorher = structuredClone(a.projekt()), tmpVorher = tmpReste(a);
  a.protokoll.wiedergaben.length = 0;
  const ok = await lauf(a, [vorher, lauter(vorher, 3), lauter(vorher, -3)]);
  assert.equal(ok.code, 200, JSON.stringify(ok.body));
  assert.equal(a.protokoll.wiedergaben.length, 3);
  assert.ok(a.protokoll.wiedergaben.every((w) => !fs.existsSync(w.datei)));
  const f = await lauf(a, [vorher], async () => { throw new Error('nimm'); });
  assert.notEqual(f.code, 200);
  assert.ok(a.protokoll.wiedergaben.every((w) => !fs.existsSync(w.datei)));
  assert.deepEqual(tmpReste(a), tmpVorher);
  assert.deepEqual(a.projekt(), vorher);
  assert.equal(a.s.aktuell().j.ausgabe_lauf, null);
});

test('0 or 5 models are refused as argument_ungueltig, 4 are allowed', async (t) => {
  const a = await neu(t);
  const p = structuredClone(a.projekt());
  assert.equal(MAX_MIX_MODELLE, 4);
  for (const n of [0, 5]) {
    const r = await lauf(a, Array.from({ length: n }, () => p));
    assert.deepEqual([r.code, r.body.fehler], [400, 'argument_ungueltig']);
  }
  assert.equal((await lauf(a, Array.from({ length: 4 }, () => p))).code, 200);
  assert.equal(a.s.aktuell().j.ausgabe_lauf, null);
});

test('a silent master is {stumm: true}', async (t) => {
  const a = await neu(t);
  const p = structuredClone(a.projekt());
  const still = structuredClone(p);
  for (const s of still.spuren) s.mute = true;
  const r = await lauf(a, [still, p]);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.teile[0], { stumm: true });
  assert.ok(!r.body.teile[1].stumm);
});

test('streifen: one entry per model is required; a strip is rendered per model and in A for each model', async (t) => {
  const a = await neu(t);
  const p = structuredClone(a.projekt());
  const f = await lauf(a, [p, p], async (x) => x, [null]);
  assert.deepEqual([f.code, f.body.fehler], [400, 'argument_ungueltig']);
  const g = await lauf(a, [p, p], async (x) => x, [null, null], [null]);
  assert.deepEqual([g.code, g.body.fehler], [400, 'argument_ungueltig']);
  const leer = await lauf(a, [p, p], async (x) => x, [null, null]);
  assert.deepEqual([leer.body.streifen, leer.body.streifenA], [[null, null], []]);
  const s2 = { art: 'spur', id: 's2' }, weg = { art: 'spur', id: 'gibtsnicht' };
  let da = [];
  const r = await lauf(a, [p, lauter(p, 6)], async (x) => { da = [...x.streifen, ...x.streifenA].map((y) => !!y && !y.stumm && fs.existsSync(y.datei)); return x; },
    [null, s2], [null, s2]);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.streifen[0], null);
  assert.ok(r.body.streifen[1] && !r.body.streifen[1].stumm, JSON.stringify(r.body.streifen));
  assert.ok(r.body.streifenA[0] === null && r.body.streifenA[1] && !r.body.streifenA[1].stumm);
  assert.deepEqual(da, [false, true, false, true], 'the strip files exist while nimm runs');
  const u = await lauf(a, [p, p], async (x) => x, [null, weg], [null, weg]);
  assert.deepEqual([u.body.streifen, u.body.streifenA], [[null, null], [null, null]], 'a strip the model does not have is null');
});
