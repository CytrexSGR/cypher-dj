// Stems link back, live module path (content model slice 2, task 8): the module's own placement (areas/live/export.ts) writes quelle.json of every
// stem with abgeleitet_von {sha: the module loop, art: stem, name}. The separation is the stand-in child (support/stems_mock.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { warteBis } from './support/proj_context.mjs';
import { Stems } from '../areas/proj/stems.ts';
import { liveBereich } from '../areas/live/export.ts';
import { InhaltAblage } from '../inhalt/storage.ts';
import { REPO_PFADE } from '../paths.ts';

const RATE = 24000;
const ATTRAPPE = path.join(import.meta.dirname, 'support', 'stems_mock.mjs');

async function modul(t, ablage) {
  const r = await aufbau(t, { mitKick: false });
  const d = path.join(r.tmp, 'deckdaten');
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'basis.f32'), Buffer.alloc(12 * RATE * 8));
  const python = path.join(d, 'python');
  fs.writeFileSync(python, `#!/bin/sh\nexec ${process.execPath} ${ATTRAPPE} "$@"\n`, { mode: 0o755 });
  const stems = new Stems(r.ctx, r.zugang, { python, cwd: REPO_PFADE.werkstatt, killMs: 2000, ...(ablage ? { inhalt: () => ablage } : {}) });
  t.after(() => stems.schliesse());
  stems.ereignis('/zustand/kern', { generation: 1, quantum: 256, ki_gestoppt: 0 });
  const deck = { deck: 1, material_id: 'a'.repeat(16), basis_bpm: 120, fassung: 1, basisDatei: path.join(d, 'basis.f32'), startFrame: 3 * RATE + 17,
    frames: 4 * RATE, laenge_beats: 4, von_beat: 5 };
  const b = liveBereich(r.ctx, r.zugang, stems, { kanalOffen: () => false, deckLoop: () => ({ ...deck }),
    herkunft: () => ({ sha: 'a'.repeat(64), typ: 'track', titel: 'Song', kuenstler: 'Art', bpm: 120, camelot: '8A' }) });
  assert.equal((await r.s.liveOeffnen('andreas')).code, 200);
  assert.equal((await b.modul.exportiere({ deck: 1, slot: 'A' }, 'andreas')).code, 200);
  const stand = () => b.modul.stand().A.stems;
  assert.ok(await warteBis(() => stand().stems !== 'wartet' && stand().stems !== 'laeuft', 30000), JSON.stringify(stand()));
  assert.equal(stand().stems, 'fertig', JSON.stringify(stand()));
  return { ...r, projekt: () => r.s.aktuell().j.projekt };
}

test('module stems link back to the module loop in the store', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stems-modul-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const ablage = new InhaltAblage({ ordner: d });
  const z = await modul(t, ablage);
  const p = z.projekt();
  const loop = p.spuren.find((s) => s.name === 'Loop').clips[0].quelle.sha256;
  const stemClips = p.spuren.filter((s) => s.name.endsWith(' original')).map((s) => s.clips[0]);
  assert.equal(stemClips.length, 4);
  const namen = [];
  for (const c of stemClips) {
    const q = await ablage.liesDatei(c.quelle.sha256, 'quelle.json');
    assert.deepEqual([q.abgeleitet_von.sha, q.abgeleitet_von.art], [loop, 'stem']);
    assert.equal(q.frames, 4 * RATE);
    namen.push(q.abgeleitet_von.name);
  }
  assert.deepEqual(namen.sort(), ['bass', 'drums', 'other', 'vocals']);
});

test('module stems without a store hook place as before and write no link', async (t) => {
  const z = await modul(t, null);
  assert.equal(z.projekt().spuren.filter((s) => s.name.endsWith(' original')).length, 4);
});
