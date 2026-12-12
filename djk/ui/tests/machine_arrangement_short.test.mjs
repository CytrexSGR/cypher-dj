// Finding 6 (demo song production): machine to arrangement answers what changed, not the whole project. ?antwort=kurz on /proj/maschine_arrangement is
// kurzeArrangementAntwort: rev, group id, the tracks of the report with their ids and clip ids, the report, the core's receipt. Without the query the
// answer is the whole project as before (the page reads it). Sizes are measured on the same call and printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { maschineArrangementSchreiben, kurzeArrangementAntwort, KURZ_CLIP_IDS } from '../areas/proj/machine_arrangement.ts';

const note = (beat, ton) => ({ beat, laenge: 0.5, ton, vel: 100 });
const vier = (ton = 36) => [0, 1, 2, 3].map((b) => note(b, ton));
const bytes = (j) => Buffer.byteLength(JSON.stringify(j));

async function aufbau(t) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  let id = 1000;
  const ctx = { ...z.ctx, sende() { return ++id; }, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  for (const n of ['neu', 'zelle']) { const orig = bereich[n].bind(bereich); bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } }; }
  return { ...z, bereich };
}

test('arrangement answer kurz: ids and report instead of the whole project, and much smaller', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 2, typ: 'rb338' }, 'andreas')).code, 200);
  for (const slot of [1, 2]) assert.equal((await z.bereich.zelle({ platz: 2, spur: 1, slot, zelle: { name: `A0${slot}`, farbe: 3, art: 'midi', laenge_beats: 4, noten: vier(36 + slot) } }, 'andreas')).code, 200);
  assert.equal((await z.s.neu('Prod', 'andreas')).code, 200);
  // a project that already holds a lot (10000 notes), as a production does
  const gross = await z.s.aendern({ rev: z.zugang.offen().projekt.rev, label: 'Bulk', befehle: [{ befehl: 'spur_neu', art: 'instrument' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 512, noten: Array.from({ length: 10000 }, (_, i) => ({ beat: (i % 4000) / 8, laenge: 0.1, ton: 36 + (i % 48), vel: 90 })) }] }, 'andreas');
  assert.equal(gross.code, 200, JSON.stringify(gross.j).slice(0, 300));
  const o = z.zugang.offen();
  const voll = await maschineArrangementSchreiben(z.zugang, { rev: o.projekt.rev, quelle: { art: 'live', platz: 2 }, kette: [1, 2, 1] }, 'andreas');
  assert.equal(voll.code, 200, JSON.stringify(voll.j));
  assert.ok(voll.j.projekt, 'the full answer (the page) still carries the project');
  const k = kurzeArrangementAntwort(voll);
  assert.equal(k.code, 200);
  assert.equal(k.j.projekt, undefined, 'no project in the short answer');
  assert.equal(k.j.rev, voll.j.rev);
  assert.equal(k.j.gruppe_id, z.zugang.offen().projekt.gruppen.find((g) => g.name === 'RB-338 Live M2').id);
  const rb1 = k.j.spuren.find((s) => s.name === 'RB1');
  assert.equal(rb1.clips_zahl, 3);
  assert.deepEqual(rb1.clip_ids, z.zugang.offen().projekt.spuren.find((s) => s.name === 'RB1').clips.map((c) => c.id));
  assert.deepEqual(k.j.bericht, voll.j.bericht);
  console.log(`arrangement answer size: voll ${bytes(voll.j)} B, kurz ${bytes(k.j)} B`);
  assert.ok(bytes(k.j) < bytes(voll.j) / 100, 'smaller than the whole project');
  assert.ok(bytes(k.j) < 3000);
  // an error stays an error
  assert.deepEqual(kurzeArrangementAntwort({ code: 409, j: { fehler: 'rev_veraltet' } }), { code: 409, j: { fehler: 'rev_veraltet' } });
  assert.ok(KURZ_CLIP_IDS > 3);
});

test('clip ids of a long track are cut at KURZ_CLIP_IDS with the count and a flag', () => {
  const clips = Array.from({ length: 60 }, (_, i) => ({ id: `c${i + 1}` }));
  const r = { code: 200, j: { rev: 9, projekt: { gruppen: [{ id: 'g1', name: 'G' }], spuren: [{ id: 's1', nr: 1, name: 'T', ausgang: { id: 'g1' }, clips }, { id: 's2', nr: 2, name: 'Other', clips: [] }] },
    bericht: { gruppe_name: 'G', spuren: [{ name: 'T', clips: 60, verbunde: 0 }] } } };
  const k = kurzeArrangementAntwort(r).j;
  assert.equal(k.spuren.length, 1, 'only the tracks of the report');
  assert.equal(k.spuren[0].clips_zahl, 60);
  assert.equal(k.spuren[0].clip_ids.length, KURZ_CLIP_IDS);
  assert.equal(k.spuren[0].clip_ids_gekuerzt, true);
});
