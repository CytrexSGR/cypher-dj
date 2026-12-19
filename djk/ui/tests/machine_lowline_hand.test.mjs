// LOWLINE step grid of the hand controllers: the same two routes as for RAWLINE (machine_rawline_hand.ts), with the step model of the LOWLINE housing (lowline.js).
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { schritteAusZelle, LL_BAHNEN } from '../public/maschine/lowline.js';

async function maschine(t) {
  const bk = maschinenGraphen(t);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/lowline-stimme.json', import.meta.url), path.join(bk, 'lowline-stimme.json'));
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  const z = await liveAufbau(t);
  const ctx = { ...z.ctx, sende: () => 1, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => null, geraeteVersatz: () => 0 });
  for (const n of ['neu', 'zelle', 'schrittAendern']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  assert.equal((await bereich.neu({ platz: 1, typ: 'lowline' }, 'andreas')).code, 200);
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const lies = (slot = 1) => bereich.schritteLesen(new URL(`http://x/maschine/schritte_lesen?platz=1&slot=${slot}`)).j;
  const aendere = (b) => bereich.schrittAendern({ platz: 1, slot: 1, ...b }, 'andreas');
  const verlauf = async () => (await z.s.verlaufListe()).j.length;
  return { ...z, bereich, spuren, lies, aendere, verlauf };
}

test('read: an empty LOWLINE slot is 16 rests with the typ in the answer', async (t) => {
  const m = await maschine(t);
  const l = m.lies(1);
  assert.deepEqual([l.typ, l.laenge, l.belegt, l.schritte.length, l.schritte.every((s) => !s.an)], ['lowline', 16, false, 16, true]);
});

test('change: note, accent, slide and octave like the LOWLINE housing, one press = one undo step, the six lanes get a point on the note start', async (t) => {
  const m = await maschine(t);
  const vor = await m.verlauf();
  assert.equal((await m.aendere({ schritt: 3, art: 'slide' })).code, 200);
  assert.equal(await m.verlauf(), vor, 'a rest takes no slide and writes no undo step');
  const a = await m.aendere({ schritt: 3, art: 'an' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(await m.verlauf(), vor + 1);
  assert.deepEqual([m.lies().schritte[2].an, m.lies().schritte[2].ton], [true, 36]);
  await m.aendere({ schritt: 3, art: 'acc' });
  await m.aendere({ schritt: 3, art: 'slide' });
  assert.deepEqual([m.lies().schritte[2].acc, m.lies().schritte[2].slide], [1, 1]);
  await m.aendere({ schritt: 3, art: 'okt' });
  assert.deepEqual([m.lies().schritte[2].ton, m.lies().schritte[2].okt], [48, 1]);
  await m.aendere({ schritt: 3, art: 'okt' });
  assert.deepEqual([m.lies().schritte[2].ton, m.lies().schritte[2].okt], [24, -1]);
  await m.aendere({ schritt: 3, art: 'okt' });
  assert.equal(m.lies().schritte[2].okt, 0);
  assert.deepEqual([m.lies().schritte[2].acc, m.lies().schritte[2].slide], [1, 1], 'accent and slide stayed');
  const zelle = m.spuren()[0].mzellen[0];
  for (const b of LL_BAHNEN) assert.equal(zelle.huellkurven.find((h) => h.ziel === `geraet.k${b.k}`)?.punkte.length, 1, `lane k${b.k} has its point`);
  assert.equal(schritteAusZelle(zelle).filter((s) => s.an).length, 1);
  await m.aendere({ schritt: 3, art: 'an' });
  assert.deepEqual([m.lies().schritte[2].an, m.lies().schritte[2].acc], [false, 0]);
});

test('slide on a LOWLINE step leaves the gate of the note before it alone (the LOWLINE housing does not change it)', async (t) => {
  const m = await maschine(t);
  await m.aendere({ schritt: 1, art: 'an' });
  await m.aendere({ schritt: 2, art: 'an' });
  const gate = () => m.spuren()[0].mzellen[0].noten.find((n) => n.beat === 0).laenge;
  const vorher = gate();
  await m.aendere({ schritt: 2, art: 'slide' });
  assert.equal(gate(), vorher);
});

test('ton and refusals: a key sets the pitch and switches the step on; another machine type is still refused', async (t) => {
  const m = await maschine(t);
  assert.equal((await m.aendere({ schritt: 5, art: 'ton', ton: 45 })).code, 200);
  assert.deepEqual([m.lies().schritte[4].an, m.lies().schritte[4].ton], [true, 45]);
  assert.equal((await m.aendere({ schritt: 5, art: 'ton', ton: 200 })).code, 400);
  assert.equal((await m.aendere({ schritt: 99, art: 'an' })).code, 400);
  const host = m.bereich.rawlineHost();
  assert.equal(host.typ(m.projekt(), 1), 'lowline');
});
