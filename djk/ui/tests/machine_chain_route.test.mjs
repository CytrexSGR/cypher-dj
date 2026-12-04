// Groovebox plan 2 task 7: a pattern chain per machine and per unit, against the stand-in core. The clock is a parameter (uhr(beat) with a fixed wall
// clock, 120 bpm unless said otherwise), the mirror is reported by hand. Cells of 4 beats (pass 4); both units hold patterns 1..3 and 6.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }], ...extra });
const warte = (ms = 25) => new Promise((ok) => setTimeout(ok, ms));

async function aufbau(t, { schritte } = {}) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.status(kern.gesendet.find((g) => g.id === id)); },
    kiGestoppt: () => false, quelle: () => 'andreas' };
  const verteilt = [];
  ctx.verteile = (e) => verteilt.push(e);
  const log = [];
  ctx.log = (x) => log.push(x);
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  for (const n of ['neu', 'zelle', 'start', 'stopp', 'muster']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id)
    .sort((a, b) => a.nr - b.nr); };
  const uhr = (beat, bpm = 120) => bereich.ereignis('/uhr', { beat, bpm });
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1,
    wartend_ab: 0, ...f });
  const spielt = (muster, ab) => { for (const sp of [1, 2]) zelleEv(sp, { zelle: muster, ab_beat: ab }); };
  const bereit = async () => {
    assert.equal((await bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
    for (const spur of [1, 2]) for (const slot of [1, 2, 3, 6]) {
      assert.equal((await bereich.zelle({ platz: 1, spur, slot, zelle: Z(schritte ? { laenge_beats: schritte / 4 } : {}) }, 'andreas')).code, 200);
    }
  };
  const starts = (adresse = '/k/arr/zelle_start') => kern.gesendet.filter((g) => g.adresse === adresse);
  const ketten = () => bereich.stand().j[1];
  const verlauf = () => bereich.verlaufLesen(new URL('http://x/maschine/verlauf?platz=1')).j.laeufe;
  return { ...z, bereich, kern, verteilt, log, spuren, uhr, zelleEv, spielt, bereit, starts, ketten, verlauf };
}

test('machine chain queues the next run when the current one starts', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  const a = await z.bereich.start({ platz: 1, kette: [1, 1, 2, 3] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.ab_beat, 8);
  assert.equal(z.starts().length, 2, 'run 0 is the launch of pattern 1');
  assert.deepEqual(z.starts().map((g) => g.felder.zelle), [1, 1]);
  z.kern.gesendet.length = 0;
  z.uhr(8.5); z.spielt(1, 8); await warte();
  const q = z.starts();
  assert.equal(q.length, 2);
  assert.deepEqual(q.map((g) => [g.felder.spur, g.felder.zelle, g.felder.ab_beat]), z.spuren().map((s) => [s.id, 2, 16]));
  assert.equal(z.ketten().kette.pos, 0);
  z.kern.gesendet.length = 0;
  z.uhr(16.5); z.spielt(2, 16); await warte();
  assert.deepEqual(z.starts().map((g) => [g.felder.zelle, g.felder.ab_beat]), [[3, 20], [3, 20]]);
  assert.equal(z.ketten().kette.pos, 2);
  z.kern.gesendet.length = 0;
  z.uhr(20.5); z.spielt(3, 20); await warte();
  assert.deepEqual(z.starts().map((g) => [g.felder.zelle, g.felder.ab_beat]), [[1, 24], [1, 24]], 'after the last run comes run 0 again');
  assert.equal(z.ketten().kette.pos, 3);
  assert.ok(z.verteilt.some((e) => e.f?.kette?.maschine?.pos === 2), 'the event carries the chain');
});

test('unit chain launches only its unit', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  assert.equal((await z.bereich.start({ platz: 1, spur: 2, kette: [2, 3] }, 'andreas')).code, 200);
  z.kern.gesendet.length = 0;
  z.zelleEv(2, { zelle: 2, ab_beat: 8 }); z.uhr(8.5); await warte();
  assert.equal(z.starts().length, 1);
  assert.equal(z.starts()[0].felder.spur, z.spuren()[1].id);
  assert.equal(z.starts()[0].felder.zelle, 3);
  const s = z.ketten().spuren;
  assert.equal(s[0].kette, null);
  assert.deepEqual(s[1].kette, { muster: [2, 3], pos: 0 });
  assert.equal(z.ketten().kette, null);
});

test('manual launch ends the chain', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  await z.bereich.start({ platz: 1, kette: [1, 2] }, 'andreas');
  z.spielt(1, 8); z.uhr(8.5); await warte();
  assert.ok(z.ketten().kette);
  assert.equal((await z.bereich.start({ platz: 1, muster: 6 }, 'andreas')).code, 200);
  assert.equal(z.ketten().kette, null);
  z.kern.gesendet.length = 0;
  z.spielt(6, 16); z.uhr(16.5); await warte();
  assert.equal(z.starts().length, 0, 'no further queued launch');
});

test('a unit launch ends that unit chain and the machine chain; stopp too', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  await z.bereich.start({ platz: 1, kette: [1, 2] }, 'andreas');
  await z.bereich.start({ platz: 1, spur: 1, kette: [2, 3] }, 'andreas');
  assert.equal(z.ketten().kette, null, 'the unit launch ended the machine chain');
  assert.ok(z.ketten().spuren[0].kette);
  assert.equal((await z.bereich.stopp({ platz: 1 }, 'andreas')).code, 200);
  assert.equal(z.ketten().spuren[0].kette, null);
});

test('late report never targets the past', async (t) => {
  const z = await aufbau(t, { schritte: 2 });   // cells of 0.5 beat; 180 bpm
  await z.bereit();
  z.uhr(7.0, 180);
  await z.bereich.start({ platz: 1, kette: [1, 2] }, 'andreas');
  z.kern.gesendet.length = 0;
  z.uhr(8.9, 180); z.spielt(1, 8); await warte();   // the run ended at 8.5, the report is late
  const ab = z.starts().map((g) => g.felder.ab_beat);
  assert.equal(ab.length, 2);
  assert.ok(ab[0] >= 8.9 + 0.24 - 1e-9, `ab_beat ${ab[0]} is ahead of now plus the lead`);
  assert.equal((ab[0] - 8) % 0.5, 0, 'on a pass end');
  assert.ok(ab[0] - 8.9 - 0.24 < 0.5, 'the next one ahead, not a later one');
});

test('refused queued launch ends the chain with its reason', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  await z.bereich.start({ platz: 1, kette: [1, 2] }, 'andreas');
  z.kern.status = (g) => (g.felder.zelle === 2 ? { status: 6, grund: 'abgelehnt' } : { status: 1, grund: '' });
  z.verteilt.length = 0;
  z.spielt(1, 8); z.uhr(8.5); await warte();
  assert.equal(z.ketten().kette, null);
  const e = z.verteilt.find((x) => x.f?.fehler === 'kette_abgelehnt');
  assert.ok(e, JSON.stringify(z.verteilt));
  assert.equal(e.f.platz, 1);
  assert.deepEqual(e.f.kette, { maschine: null, spuren: [null, null] });
  assert.match(e.f.text, /chain stopped/);
  assert.equal(z.log.filter((x) => x.ereignis === 'maschine_kette_abgelehnt').length, 1);
  z.uhr(8.7); z.spielt(1, 8); await warte();
  assert.equal(z.log.filter((x) => x.ereignis === 'maschine_kette_abgelehnt').length, 1, 'logged once');
});

test('kette with an empty pattern is refused, kette and muster together too', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  const a = await z.bereich.start({ platz: 1, kette: [1, 9] }, 'andreas');
  assert.equal(a.j.fehler, 'argument_ungueltig');
  assert.match(a.j.text, /pattern 9 is empty/);
  assert.equal((await z.bereich.start({ platz: 1, kette: [1], muster: 1 }, 'andreas')).j.fehler, 'argument_ungueltig');
  assert.equal((await z.bereich.start({ platz: 1 }, 'andreas')).j.fehler, 'argument_ungueltig');
  assert.equal((await z.bereich.start({ platz: 1, kette: [] }, 'andreas')).j.fehler, 'argument_ungueltig');
  assert.equal((await z.bereich.start({ platz: 1, kette: [17] }, 'andreas')).j.fehler, 'argument_ungueltig');
  assert.equal(z.starts().length, 0, 'nothing was launched');
});

test('machine chain writes the history', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  await z.bereich.start({ platz: 1, kette: [1, 2] }, 'andreas');
  z.spielt(1, 8); z.uhr(8.5); await warte();
  assert.deepEqual(z.verlauf()[0].eintraege, [{ muster: 1, ab_beat: 8 }, { muster: 2, ab_beat: 12 }]);
});

test('a new core generation ends the chain', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  await z.bereich.start({ platz: 1, kette: [1, 2] }, 'andreas');
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  z.bereich.ereignis('/k/willkommen', { generation: 2 });
  assert.equal(z.ketten().kette, null);
});

test('a pattern emptied while the chain runs ends it quietly, the unit keeps playing', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  await z.bereich.start({ platz: 1, kette: [1, 2] }, 'andreas');
  for (const spur of [1, 2]) assert.equal((await z.bereich.zelle({ platz: 1, spur, slot: 2, zelle: null }, 'andreas')).code, 200);
  z.kern.gesendet.length = 0; z.verteilt.length = 0;
  z.spielt(1, 8); z.uhr(8.5); await warte();
  assert.equal(z.kern.gesendet.length, 0, 'nothing is sent: pattern 1 plays on, no stop, no launch');
  assert.equal(z.ketten().kette, null);
  assert.deepEqual(z.verteilt.filter((e) => e.f?.kette).map((e) => [e.f.kette.maschine, e.f.fehler]), [[null, undefined]], 'one event, no error');
  assert.deepEqual(z.log.filter((x) => x.ereignis === 'maschine_kette_ende').map((x) => x.text), ['pattern 2 is empty']);
  assert.equal(z.ketten().lauf.muster, 1, 'the mirror still shows pattern 1 playing');
});

test('a pattern cleared with muster leeren keeps its cell: the chain goes on through the silent pattern', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  await z.bereich.start({ platz: 1, kette: [1, 2] }, 'andreas');
  assert.equal((await z.bereich.muster({ platz: 1, aktion: 'leeren', muster: 2 }, 'andreas')).code, 200);
  z.kern.gesendet.length = 0;
  z.spielt(1, 8); z.uhr(8.5); await warte();
  assert.deepEqual(z.starts().map((g) => g.felder.zelle), [2, 2], 'the silent cell is still a pattern: run 2 is queued');
  assert.ok(z.ketten().kette, 'the chain goes on');
});

test('a manual unit stop after the next run was queued ends the chain, nothing is launched afterwards', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(7.0);
  await z.bereich.start({ platz: 1, spur: 1, kette: [1, 2] }, 'andreas');
  z.zelleEv(1, { zelle: 1, ab_beat: 8 }); z.uhr(8.5); await warte();
  assert.equal(z.starts().filter((g) => g.felder.zelle === 2).length, 1, 'run 2 is queued');
  z.kern.gesendet.length = 0;
  assert.equal((await z.bereich.stopp({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.equal(z.starts('/k/arr/zelle_stopp').length, 1, 'the stop is sent to the core (it replaces the queued launch there)');
  assert.equal(z.ketten().spuren[0].kette, null);
  z.kern.gesendet.length = 0;
  z.zelleEv(1, { zelle: 2, ab_beat: 12 }); z.uhr(12.5); await warte();
  assert.equal(z.kern.gesendet.length, 0, 'the chain is gone: no further launch');
});
