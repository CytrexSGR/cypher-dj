// RAWLINE step grid of the hand controllers: GET /maschine/schritte_lesen and POST /maschine/schritt_aendern change ONE step like the housing does.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { oktWeiter, schritteLesen } from '../areas/live/machine_rawline_hand.ts';
import { schritteAusZelle } from '../public/maschine/rawline.js';

async function maschine(t, typ = 'rawline') {
  const bk = maschinenGraphen(t);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/rawline-stimme.json', import.meta.url), path.join(bk, 'rawline-stimme.json'));
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  const z = await liveAufbau(t);
  const ctx = { ...z.ctx, sende: () => 1, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => null, geraeteVersatz: () => 0 });
  for (const n of ['neu', 'zelle', 'schrittAendern']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  assert.equal((await bereich.neu({ platz: 1, typ }, 'andreas')).code, 200);
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const lies = (slot = 1) => bereich.schritteLesen(new URL(`http://x/maschine/schritte_lesen?platz=1&slot=${slot}`)).j;
  const aendere = (b) => bereich.schrittAendern({ platz: 1, slot: 1, ...b }, 'andreas');
  const verlauf = async () => (await z.s.verlaufListe()).j.length;
  return { ...z, bereich, spuren, lies, aendere, verlauf };
}

test('octave cycle: normal, up, down, normal; a note far out goes back to normal first', () => {
  assert.equal(oktWeiter(36), 48);
  assert.equal(oktWeiter(48), 24);
  assert.equal(oktWeiter(24), 36);
  assert.equal(oktWeiter(40), 52);
  assert.equal(oktWeiter(72), 72 - 24 * 0 - 36, 'two octaves up (okt 3) is brought back to okt 0');
});

test('read: an empty slot is 16 rests; a RAWLINE only', async (t) => {
  const m = await maschine(t);
  const l = m.lies(1);
  assert.deepEqual([l.laenge, l.belegt, l.schritte.length, l.schritte.every((s) => !s.an)], [16, false, 16, true]);
  const k = await maschine(t, 'takt16');
  const kl = k.lies(1);
  assert.deepEqual([kl.modell, kl.arten, kl.schritte.length], ['takt', ['an', 'acc', 'ton'], 16], 'TAKT-16 has a step model: trigs');
  const r = await maschine(t, 'rb338');
  assert.equal(r.lies(1).modell, 'rb');
  const host = { ...m.bereich.rawlineHost(), typ: () => 'unbekannt' };
  assert.throws(() => schritteLesen(m.projekt(), host, { platz: 1, slot: 1, spur: 1 }), (e) => e.fehler === 'kein_rawline' && e.code === 409, 'a type without a step model is refused');
});

test('change: a rest becomes a note, a second press a rest; accent, slide and octave need a note', async (t) => {
  const m = await maschine(t);
  const vor = await m.verlauf();
  assert.equal((await m.aendere({ schritt: 3, art: 'acc' })).code, 200);
  assert.equal(m.lies().schritte[2].acc, 0, 'accent on a rest changes nothing');
  assert.equal(await m.verlauf(), vor, 'and writes no undo step');
  const a = await m.aendere({ schritt: 3, art: 'an' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(await m.verlauf(), vor + 1, 'one press, one undo step');
  assert.deepEqual([m.lies().schritte[2].an, m.lies().schritte[2].ton], [true, 36]);
  await m.aendere({ schritt: 3, art: 'acc' });
  assert.equal(m.lies().schritte[2].acc, 1);
  await m.aendere({ schritt: 3, art: 'okt' });
  assert.deepEqual([m.lies().schritte[2].ton, m.lies().schritte[2].okt], [48, 1]);
  await m.aendere({ schritt: 3, art: 'okt' });
  assert.equal(m.lies().schritte[2].okt, -1);
  await m.aendere({ schritt: 3, art: 'okt' });
  assert.equal(m.lies().schritte[2].okt, 0);
  assert.equal(m.lies().schritte[2].acc, 1, 'the accent stayed');
  await m.aendere({ schritt: 3, art: 'an' });
  assert.deepEqual([m.lies().schritte[2].an, m.lies().schritte[2].acc], [false, 0], 'a rest again, nothing left of the note');
});

test('slide on a step sets the gate of the note before it to 100, like the housing', async (t) => {
  const m = await maschine(t);
  await m.aendere({ schritt: 1, art: 'an' });
  await m.aendere({ schritt: 2, art: 'an' });
  await m.aendere({ schritt: 2, art: 'slide' });
  assert.equal(m.lies().schritte[1].slide, 1);
  const zelle = m.spuren()[0].mzellen[0];
  assert.ok(zelle.noten.find((n) => n.beat === 0).laenge > 0.25, 'the note before reaches over the next start');
  assert.equal(schritteAusZelle(zelle).filter((s) => s.an).length, 2);
});

test('ton: a key sets the pitch of the step and switches it on; refusals', async (t) => {
  const m = await maschine(t);
  assert.equal((await m.aendere({ schritt: 5, art: 'ton', ton: 45 })).code, 200);
  assert.deepEqual([m.lies().schritte[4].an, m.lies().schritte[4].ton], [true, 45]);
  assert.equal((await m.aendere({ schritt: 5, art: 'ton', ton: 200 })).code, 400);
  assert.equal((await m.aendere({ schritt: 99, art: 'an' })).code, 400, 'beyond the steps of the cell');
  assert.equal((await m.aendere({ schritt: 1, art: 'gibtsnicht' })).code, 400);
  assert.equal((await m.aendere({ schritt: 1, art: 'an', extra: 1 })).code, 400);
  const k = await maschine(t, 'takt16');
  assert.equal((await k.aendere({ schritt: 1, art: 'okt' })).code, 409, 'TAKT has no octave step');
  assert.equal((await k.aendere({ schritt: 1, art: 'slide' })).code, 409, 'TAKT has no slide step');
  assert.equal((await k.aendere({ schritt: 1, art: 'an' })).code, 200);
  assert.equal(k.lies(1).schritte[0].an, true);
  assert.equal((await k.aendere({ schritt: 1, art: 'ton', ton: 67 })).code, 200);
  assert.equal(k.lies(1).schritte[0].ton, 67, 'a key sets the trig pitch');
  assert.equal((await k.aendere({ schritt: 3, art: 'ton', ton: 55 })).code, 200);
  assert.deepEqual([k.lies(1).schritte[2].an, k.lies(1).schritte[2].ton], [true, 55], 'a key on a rest sets the step on');
  assert.equal((await k.aendere({ schritt: 1, art: 'an' })).code, 200);
  assert.equal(k.lies(1).schritte[0].an, false, 'second press: rest');
  const r = await maschine(t, 'rb338');
  assert.equal((await r.aendere({ schritt: 2, art: 'ton', ton: 43 })).code, 200);
  assert.deepEqual([r.lies(1).schritte[1].an, r.lies(1).schritte[1].ton], [true, 43], 'RB-338: note per step');
  assert.equal((await r.aendere({ schritt: 2, art: 'acc' })).code, 200);
  assert.equal(r.lies(1).schritte[1].acc, 1);
});

test('read: `lauf` is the playing step of THIS slot, null for another slot or a stopped machine', async (t) => {
  const m = await maschine(t);
  assert.equal(m.lies(1).lauf, null, 'nothing plays');
  await m.aendere({ schritt: 1, art: 'an' });
  const host = m.bereich.rawlineHost();
  const lies = (slot, st, beat) => schritteLesen(m.projekt(), { ...host, laeufer: () => st, beat: () => beat }, { platz: 1, slot, spur: 1 }).j.lauf;
  assert.equal(lies(1, { muster: 1, ab_beat: 8 }, 8), 0, 'at the pass start');
  assert.equal(lies(1, { muster: 1, ab_beat: 8 }, 9.3), 5, '1.3 beats in = step 5 of a 1/16 grid');
  assert.equal(lies(2, { muster: 1, ab_beat: 8 }, 9.3), null, 'another slot is dark');
  assert.equal(lies(1, null, 9.3), null, 'stopped');
  assert.equal(lies(1, { muster: 1, ab_beat: 8 }, null), null, 'no clock');
});
