// Controller bridges: GET /maschine/vorn names the machine unit in front and its pattern slots, POST /maschine/aufnahme_taste presses the live recorder key.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

async function maschine(t) {
  const bk = maschinenGraphen(t);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  const z = await liveAufbau(t);
  const ctx = { ...z.ctx, sende: () => 1, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const fokus = { id: null };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => fokus.id, geraeteVersatz: () => 0 });
  for (const n of ['neu', 'zelle', 'aufnahme', 'aufnahmeTaste']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  assert.equal((await bereich.neu({ platz: 1, typ: 'takt16' }, 'andreas')).code, 200);
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  return { ...z, bereich, fokus, spuren };
}

test('vorn: nothing in front gives null; the unit in front lists its slots', async (t) => {
  const m = await maschine(t);
  assert.equal(m.bereich.vorn().j, null);
  m.fokus.id = m.spuren()[0].id;
  const z = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] };
  assert.equal((await m.bereich.zelle({ platz: 1, spur: 1, slot: 3, zelle: z }, 'andreas')).code, 200);
  const v = m.bereich.vorn().j;
  assert.deepEqual([v.platz, v.nr, v.typ], [1, 1, 'takt16']);
  assert.equal(v.belegt.length, 16);
  assert.deepEqual(v.belegt.map((b, i) => (b ? i + 1 : 0)).filter(Boolean), [3]);
  assert.ok(v.muster === null || v.muster === 0, "nothing plays");
  assert.equal(v.wartend, null);
});

test('aufnahme_taste: rec arms the unit in front; only Andreas; unknown action is refused; no unit is without effect', async (t) => {
  const m = await maschine(t);
  assert.equal((await m.bereich.aufnahmeTaste({ aktion: 'rec' }, 'andreas')).j.stand, 'ohne_wirkung');
  m.fokus.id = m.spuren()[0].id;
  const r = await m.bereich.aufnahmeTaste({ aktion: 'rec' }, 'andreas');
  assert.equal(r.j.stand, 'ausgefuehrt', JSON.stringify(r));
  assert.equal(m.bereich.aufnahmeEinheit().offen, true);
  assert.equal((await m.bereich.aufnahmeTaste({ aktion: 'rec' }, 'agent')).code, 403);
  assert.equal((await m.bereich.aufnahmeTaste({ aktion: 'gibtsnicht' }, 'andreas')).code, 400);
});
