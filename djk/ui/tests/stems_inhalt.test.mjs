// Stems link back (content model slice 2, task 8): placing stems writes quelle.json of every stem with abgeleitet_von {sha: mix, art: stem, name}, so the
// store reads the mix's beats, tempo, bars, key and mood for a stem clip (D4) and the analysis job asks only for what is not inherited.
// The separation is a stand-in child (support/stems_mock.mjs): no torch, no GPU.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { warteBis } from './support/proj_context.mjs';
import { Stems } from '../areas/proj/stems.ts';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang, ERZEUGTE_ARTEN } from '../inhalt/access.ts';
import { bereichsSicht } from '../inhalt/area_view.ts';
import { REPO_PFADE } from '../paths.ts';

const MIX = 'a'.repeat(64);   // the kick clip of the aufbau
const ATTRAPPE = path.join(import.meta.dirname, 'support', 'stems_mock.mjs');
const umschlag = (art, eintraege) => ({ format: 'cypherdj-inhalt/1', art, quelle_sha: MIX, ara: ['tempo', 'takte', 'stimmung', 'tonarten'].includes(art),
  erzeuger: { name: 'test', version: '1' }, grad: 'erkannt', erzeugt: '2026-12-02T07:00:00Z', eintraege });
const beats = () => umschlag('beats', [0, 0.5, 1, 1.5].map((s) => ({ s, eins: s === 0, konf: null })));
const tempo = () => umschlag('tempo', [{ s: 0, viertel: 0 }, { s: 10, viertel: 20 }]);

async function lauf(t, { mixInhalt = true } = {}) {
  const r = await aufbau(t, {});
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stems-inhalt-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const python = path.join(d, 'python');
  fs.writeFileSync(python, `#!/bin/sh\nexec ${process.execPath} ${ATTRAPPE} "$@"\n`, { mode: 0o755 });
  const ablage = new InhaltAblage({ ordner: path.join(d, 'inhalt') });
  const zugang = new InhaltZugang({ ablage });
  if (mixInhalt) { await zugang.schreibeErkannt(beats()); await zugang.schreibeErkannt(tempo()); }
  const stems = new Stems(r.ctx, r.zugang, { python, cwd: REPO_PFADE.werkstatt, killMs: 2000, inhalt: () => ablage });
  t.after(() => stems.schliesse());
  stems.ereignis('/zustand/kern', { generation: 1, quantum: 256, ki_gestoppt: 0 });
  assert.equal(stems.starte({ clip_id: 'c1' }, 'andreas').code, 200);
  const stand = () => r.s.aktuell().j.stems;
  assert.ok(await warteBis(() => stand() && stand().zustand !== 'laeuft', 30000), JSON.stringify(stand()));
  assert.equal(stand().zustand, 'fertig', JSON.stringify(stand()));
  const stemClips = r.projekt().spuren.filter((s) => s.name.startsWith('kick ')).map((s) => s.clips[0]);
  return { ...r, ablage, zugang, stemClips };
}

test('placing stems writes quelle.json of every stem with abgeleitet_von {sha: mix, art: stem, name}', async (t) => {
  const z = await lauf(t);
  assert.equal(z.stemClips.length, 4, JSON.stringify(z.projekt().spuren.map((s) => [s.name, s.clips.length])));
  const namen = [];
  for (const c of z.stemClips) {
    const q = await z.ablage.liesDatei(c.quelle.sha256, 'quelle.json');
    assert.equal(q.abgeleitet_von.sha, MIX);
    assert.equal(q.abgeleitet_von.art, 'stem');
    assert.equal(q.frames, 24000);
    namen.push(q.abgeleitet_von.name);
  }
  assert.deepEqual(namen.sort(), ['bass', 'drums', 'other', 'vocals']);
});

test('the region view of a stem clip shows the mix beats with geerbt', async (t) => {
  const z = await lauf(t);
  const c = z.stemClips[0];
  const u = await z.zugang.lies(c.quelle.sha256, 'beats');
  assert.equal(u.geerbt, MIX);
  assert.equal(u.quelle_sha, c.quelle.sha256);
  const tempoU = await z.zugang.lies(c.quelle.sha256, 'tempo');
  const r = bereichsSicht(c, 120, u, tempoU);
  assert.ok(r.eintraege.length > 0, JSON.stringify(r));
  assert.equal(r.eintraege[0].quell_s, 0);
});

test('an analysis of a stem runs only the not inherited kinds (onsets, lautheit; noten and kurve as before)', async (t) => {
  const z = await lauf(t);
  const stem = z.stemClips[0].quelle.sha256;
  const fehlt = await z.zugang.fehlt(stem, ERZEUGTE_ARTEN);
  assert.ok(!fehlt.includes('beats') && !fehlt.includes('tempo'), JSON.stringify(fehlt));
  for (const a of ['onsets', 'lautheit', 'noten', 'kurve']) assert.ok(fehlt.includes(a), a);
  assert.ok((await z.zugang.fehlt(MIX, ERZEUGTE_ARTEN)).includes('onsets'));
});

test('a stem of a mix without content still links; its read is null until the mix is analysed', async (t) => {
  const z = await lauf(t, { mixInhalt: false });
  const stem = z.stemClips[0].quelle.sha256;
  assert.equal((await z.ablage.liesDatei(stem, 'quelle.json')).abgeleitet_von.sha, MIX);
  assert.equal(await z.zugang.lies(stem, 'beats'), null);
  await z.zugang.schreibeErkannt(beats());
  assert.equal((await z.zugang.lies(stem, 'beats')).geerbt, MIX);
});
