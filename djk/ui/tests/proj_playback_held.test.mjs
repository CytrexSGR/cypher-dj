// A long offline run (analysis, A/B, mix assistant, per-track export) renders from a playback file it wrote at its start. Edits made meanwhile write newer
// playbacks and sweep old ones; the run's own file must survive until the run is over. Real session (ausgabe_aufbau), render double, no core, no sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort, exportSicht } from '../areas/proj/output.ts';
import { rendereMixVarianten } from '../areas/proj/output_mix.ts';
import { rendereStreifen } from '../areas/proj/output_streifen.ts';
import { exportiereSpuren } from '../areas/proj/output_export.ts';
import { BEHALTE } from '../project/playback.ts';

const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };

async function neu(t) {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([{ befehl: 'spur_aendern', spur_id: 's3', mute: true }], 'Lead mute');   // an unfrozen Surge track would need a freeze
  return a;
}
// before the second render of a run: as many new playbacks as edits of the playing set would write, one more than are kept
function editsBeforeSecondRender(a) {
  const echt = a.ausgabe.rendereTeil.bind(a.ausgabe);
  const lauf = { renders: 0 };
  a.ausgabe.rendereTeil = async (x) => {
    if (++lauf.renders === 2) for (let i = 0; i <= BEHALTE; i++) a.zugang.schreibeWiedergabe(exportSicht(a.projekt()));
    return echt(x);
  };
  return lauf;
}

test('strip analysis (serial): edits during the run do not remove the playback it renders from', async (t) => {
  const a = await neu(t);
  const lauf = editsBeforeSecondRender(a);
  const r = await ruf(() => rendereStreifen(a.ausgabe, [{ art: 'spur', id: 's2' }, { art: 'master' }], 0, 8, true, async (x) => x.teile.length));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.ok(lauf.renders >= 2);
});

test('master A/B: edits between the two renders do not remove the playback', async (t) => {
  const a = await neu(t);
  const lauf = editsBeforeSecondRender(a);
  const r = await ruf(() => a.ausgabe.rendereMasterAB(0, 8));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(lauf.renders, 2);
});

test('mix assistant: edits after the master render of a model do not remove the playback of its strips', async (t) => {
  const a = await neu(t);
  const lauf = editsBeforeSecondRender(a);
  const p = structuredClone(a.projekt());
  const r = await ruf(() => rendereMixVarianten(a.ausgabe, a.zugang, [p], 0, 8, async (x) => x.streifen.length, [{ art: 'spur', id: 's2' }]));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(lauf.renders, 2);
});

test('per-track export: edits during the export do not remove the playback it renders from', async (t) => {
  const a = await neu(t);
  const lauf = editsBeforeSecondRender(a);
  const r = await ruf(() => exportiereSpuren(a.ausgabe, {}));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.ok(lauf.renders >= 2);
});
