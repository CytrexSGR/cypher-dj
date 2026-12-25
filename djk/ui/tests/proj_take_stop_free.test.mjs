// Stopping a long recording converts the raw take to WAV. The page server keeps answering meanwhile, and an edit made during the conversion survives.
// Real session (ausgabe_aufbau), the take conversion of areas/proj/recording.ts on a synthetic raw file; no core, no sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { Aufnahme } from '../areas/proj/recording.ts';

test('the take conversion does not block the event loop and keeps an edit made while it runs', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const frames = 8 * 48000;   // 3 MiB: several chunks
  fs.mkdirSync(a.arbeitsordner, { recursive: true });
  fs.writeFileSync(path.join(a.arbeitsordner, 'aufnahme-1-7.f32'), Buffer.alloc(frames * 8));
  let loopWasFree = false, freeAtSave = null, edit = null;
  const zugang = { ...a.zugang, uebernimm: (w, meta) => { freeAtSave ??= loopWasFree; return a.zugang.uebernimm(w, meta); } };
  const aufnahme = new Aufnahme({ log: () => {}, sende: () => 0, warteQuittung: async () => null }, zugang, 30000,
    path.join(a.arbeitsordner, 'devices.json'));
  setImmediate(() => { loopWasFree = true; edit = a.vorbei([{ befehl: 'spur_aendern', spur_id: 's2', name: 'Edited meanwhile' }]); });
  const lauf = { kennung: 7, quelle: 'andreas', startBeat: 4, bpm: 120, nachlauf: 0, punch: null, karte: null, ordner: a.offen().ordner,
    spuren: [{ id: 's1', nr: 1, name: 'Kick', versatz_samples: 0 }] };
  const r = await aufnahme.uebernehmen(lauf, [{ status: 0, luecken: 0 }]);
  await edit;
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.takes[0].frames, frames, JSON.stringify(r.j));
  assert.equal(freeAtSave, true, 'other work ran before the take was saved');
  const p = a.projekt();
  assert.equal(p.spuren.find((s) => s.id === 's2').name, 'Edited meanwhile');
  assert.ok(p.spuren.find((s) => s.id === 's1').clips.some((c) => c.name === 'Take 7'), 'the take clip is on the track');
  assert.equal(r.j.rev, p.rev);
});
