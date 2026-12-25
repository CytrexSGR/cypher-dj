// Groove machines S5 + M0: the routes /maschine/* of MaschinenBereich. The core side (send, receipts, events) is a double: every command is recorded and
// answered by the test; the live container is the real proj session of support/live_modul.mjs. The clock is a parameter.
import { pultPlaces, pultPlaceNumbers } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { RB_VORGABE_NORM7 } from '../project/rb_mapping.ts';

const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], ...extra });

async function aufbau(t, opt = {}) {
  const z = await liveAufbau(t);
  // the TAKT voice graph does not exist in the repo yet: an instrument graph of that name in an own graph folder lets takt16 be built
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  // the graph of the DELAY return
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000, ki: false, quelle: 'andreas' };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.status(kern.gesendet.find((g) => g.id === id)); },
    kiGestoppt: () => kern.ki, quelle: () => kern.quelle };
  const verteilt = [];
  ctx.verteile = (e) => verteilt.push(e);
  let wand = 5000;
  const flags = { deck: false, kanal: false };
  const roh = maschinenBereich(ctx, z.zugang, { jetzt: () => wand, deckLaeuft: () => flags.deck, kanalOffen: () => flags.kanal, ...opt });
  // the methods throw refusals (the routes turn them into answers); the tests read the answer the route would send
  const bereich = roh;
  for (const n of ['neu', 'leeren', 'raster', 'zelle', 'noten', 'muster', 'zufall', 'mutiere', 'text', 'befehle', 'start', 'stopp', 'fuelle', 'live',
    'kanal']) {
    const orig = roh[n].bind(roh);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const gesendet = (adresse) => kern.gesendet.filter((g) => g.adresse === adresse);
  const uhr = (beat, bpm = 120) => bereich.ereignis('/uhr', { beat, bpm });
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a,
    b) => a.nr - b.nr); };
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1,
    wartend_ab: 0, ...f });
  const neu = async (platz = 1, typ = 'rb338') => { const a = await bereich.neu({ platz, typ }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j));
    return a; };
  const zelle = async (platz, spur, slot, extra) => { const a = await bereich.zelle({ platz, spur, slot, zelle: Z(extra) }, 'andreas'); assert.equal(a.code,
    200, JSON.stringify(a.j)); return a; };
  return { ...z, bereich, kern, ctx, verteilt, flags, gesendet, uhr, spuren, zelleEv, neu, zelle, zeit: (ms) => { wand = ms; } };
}
const fehler = (a) => a.j.fehler;

test('neu rb338 builds the machine; stand shows it with 16 slots, run state empty and fill 0; the write answers like /seq/* and sends {platz, rev}',
  async (t) => {
  const z = await aufbau(t);
  assert.deepEqual(z.bereich.stand().j, Object.fromEntries(pultPlaceNumbers.map((n) => [n, null])));
  const a = await z.neu(2, 'rb338');
  assert.equal(typeof a.j.rev, 'number');
  assert.ok(a.j.projekt && a.j.kern !== undefined || a.j.projekt, 'projekt in the answer');
  const g = z.projekt().gruppen.find((x) => x.maschine);
  assert.equal(a.j.gruppe_id, g.id);
  assert.deepEqual(z.verteilt.at(-1), { a: 'maschine', f: { platz: 2, rev: a.j.rev } });
  const e = z.bereich.stand().j[2];
  assert.deepEqual([e.gruppe_id, e.typ, e.raster, e.swing, e.perform, e.laenge_steps, e.fill], [g.id, 'rb338', 'takt', 50, false, null, 0]);
  assert.equal(e.spuren.length, 2, 'an RB-338 has two units');
  assert.ok(e.spuren.every((u) => u.zellen.length === 16 && u.zellen.every((c) => c === null)));
  assert.deepEqual(e.lauf, { muster: null, ab_beat: 0, wartend: null, durchlauf: null, aendert: false });
  assert.equal(fehler(await z.bereich.neu({ platz: 2, typ: 'rb338' }, 'andreas')), 'platz_belegt');
});

test('zelle writes one cell (whole replace, null empties); the stand carries the summary; one undo step each', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  const a = await z.zelle(1, 1, 3, { name: 'Acid', tempo_faktor: 2 });
  assert.deepEqual(z.verteilt.at(-1), { a: 'maschine', f: { platz: 1, rev: a.j.rev } });
  const c = z.bereich.stand().j[1].spuren[0].zellen[2];
  assert.deepEqual([c.name, c.farbe, c.laenge_beats, c.tempo_faktor, typeof c.id], ['Acid', 3, 4, 2, 'string']);
  assert.equal(z.bereich.stand().j[1].spuren[0].zellen[0], null);
  const b = await z.bereich.zelle({ platz: 1, spur: 1, slot: 3, zelle: null }, 'andreas');
  assert.equal(b.code, 200);
  assert.equal(z.bereich.stand().j[1].spuren[0].zellen[2], null);
  assert.equal(fehler(await z.bereich.zelle({ platz: 1, spur: 3, slot: 1, zelle: Z() }, 'andreas')), 'argument_ungueltig', 'rb338 has two units');
  assert.equal(fehler(await z.bereich.zelle({ platz: 1, spur: 1, slot: 1 }, 'andreas')), 'argument_ungueltig', 'zelle is required (null or an object)');
  assert.equal(fehler(await z.bereich.zelle({ platz: 3, spur: 1, slot: 1, zelle: null }, 'andreas')), 'maschine_fehlt');
});

test('start on rb338: one zelle_start with the computed beat and the track id; answer {ok, ab_beat, gestartet, gestoppt}', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2);
  z.uhr(10.3);   // wall 5000 = now, 120 bpm, grid takt: next bar after 10.3 + 0.16 is 12
  const a = await z.bereich.start({ platz: 1, muster: 2 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j, { ok: true, ab_beat: 12, gestartet: [1], gestoppt: [2] });
  const s = z.gesendet('/k/arr/zelle_start');
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].felder, { quelle: 'andreas', spur: z.spuren()[0].id, zelle: 2, ab_beat: 12, versatz_beats: 0 });
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 1, 'the empty unit 2 stops');
  // the request raster wins over the machine's
  const b = await z.bereich.start({ platz: 1, muster: 2, raster: '1/2' }, 'andreas');
  assert.equal(b.j.ab_beat, 10.5);
});

test('C5 stand names the sound (klang) of each takt16 track; a rb338 track has none', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  await z.neu(2, 'rb338');
  const j = z.bereich.stand().j;
  assert.deepEqual(j[1].spuren.map((x) => x.klang), Array(16).fill('takt-stimme'));
  assert.deepEqual(j[2].spuren.map((x) => x.klang), [null, null]);
});

test('start on takt16: 16 messages with ONE shared ab_beat; filled slots start, empty slots stop', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  for (const sp of [1, 5, 16]) await z.zelle(1, sp, 4, { name: `T${sp}` });
  z.uhr(10.3);
  const a = await z.bereich.start({ platz: 1, muster: 4 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.ab_beat, a.j.gestartet, a.j.gestoppt.length], [12, [1, 5, 16], 13]);
  const alle = z.kern.gesendet.filter((g) => g.adresse.startsWith('/k/arr/zelle_'));
  assert.equal(alle.length, 16);
  assert.deepEqual([...new Set(alle.map((g) => g.felder.ab_beat))], [12], 'one shared ab_beat');
  assert.deepEqual(alle.map((g) => g.felder.spur), z.spuren().map((s) => s.id), 'machine order');
  assert.deepEqual(alle.filter((g) => g.adresse === '/k/arr/zelle_start').map((g) => g.felder.zelle), [4, 4, 4]);
  assert.deepEqual(alle.find((g) => g.adresse === '/k/arr/zelle_stopp').felder, { quelle: 'andreas', spur: z.spuren()[1].id, ab_beat: 12 });
});

test('an empty slot on every track sends only stops; a refused track is listed, all refused throws the first refusal', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 1);
  z.uhr(10);
  const a = await z.bereich.start({ platz: 1, muster: 7 }, 'andreas');
  assert.deepEqual([a.j.gestartet, a.j.gestoppt, z.gesendet('/k/arr/zelle_start').length, z.gesendet('/k/arr/zelle_stopp').length], [[], [1, 2], 0, 2]);
  z.kern.status = () => ({ status: 6, grund: 'nicht_geladen' });
  const b = await z.bereich.start({ platz: 1, muster: 1 }, 'andreas');
  assert.deepEqual([b.code, fehler(b)], [409, 'nicht_geladen']);
  z.kern.status = () => null;
  assert.equal(fehler(await z.bereich.start({ platz: 1, muster: 1 }, 'andreas')), 'kein_kern');
});

test('stopp sends one zelle_stopp per track with one ab_beat and answers {ok, ab_beat}', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  z.uhr(10.3);
  const a = await z.bereich.stopp({ platz: 1 }, 'andreas');
  assert.deepEqual(a.j, { ok: true, ab_beat: 12 });
  const s = z.gesendet('/k/arr/zelle_stopp');
  assert.equal(s.length, 16);
  assert.deepEqual([...new Set(s.map((g) => g.felder.ab_beat))], [12]);
  const b = await z.bereich.stopp({ platz: 1, raster: '1' }, 'andreas');
  assert.equal(b.j.ab_beat, 11);
});

test('raster `ende` aims at the end of the running pass of the mirrored anchor; `laenge_steps` sets the pass length; nothing playing acts as takt',
  async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 1, { laenge_beats: 4 });
  z.uhr(10.3);
  const leer = await z.bereich.start({ platz: 1, muster: 1, raster: 'ende' }, 'andreas');
  assert.equal(leer.j.ab_beat, 12, 'nothing plays: takt');
  z.zelleEv(1, { zelle: 1, ab_beat: 8 });
  const a = await z.bereich.start({ platz: 1, muster: 1, raster: 'ende' }, 'andreas');
  assert.equal(a.j.ab_beat, 12, '8 + ceil((10.3 + 0.16 - 8) / 4) * 4');
  // a pass of 3 beats (laenge 4, tempo_faktor 4/3 is not a factor: use laenge_steps 12 = 3 beats)
  await z.bereich.befehle({ platz: 1, befehle: [{ befehl: 'maschine_aendern', platz: 1, laenge_steps: 12 }] }, 'andreas');
  const b = await z.bereich.start({ platz: 1, muster: 1, raster: 'ende' }, 'andreas');
  assert.equal(b.j.ab_beat, 11, '8 + ceil(2.46 / 3) * 3');
  // the machine's own raster is used without a request raster
  await z.bereich.raster({ platz: 1, raster: 'ende' }, 'andreas');
  assert.equal(z.bereich.stand().j[1].raster, 'ende');
  assert.equal((await z.bereich.stopp({ platz: 1 }, 'andreas')).j.ab_beat, 11);
  // without laenge_steps the longest pass of the playing row counts: cell of 2 beats at tempo_faktor 1/2 = 4 beats
  await z.bereich.befehle({ platz: 1, befehle: [{ befehl: 'maschine_aendern', platz: 1, laenge_steps: null }] }, 'andreas');
  await z.zelle(1, 1, 1, { laenge_beats: 2, tempo_faktor: 0.5 });
  assert.equal((await z.bereich.stopp({ platz: 1 }, 'andreas')).j.ab_beat, 12);
});

test('start with spur launches one unit only', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 3); await z.zelle(1, 2, 3);
  z.uhr(10.3);
  const a = await z.bereich.start({ platz: 1, muster: 3, spur: 2 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j, { ok: true, ab_beat: 12, gestartet: [2], gestoppt: [] });
  const s = z.gesendet('/k/arr/zelle_start');
  assert.equal(s.length, 1);
  assert.equal(s[0].felder.spur, z.spuren()[1].id);
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 0, 'unit 1 is not touched');
  // an empty slot of that unit stops that unit only
  const b = await z.bereich.start({ platz: 1, muster: 5, spur: 1 }, 'andreas');
  assert.deepEqual([b.j.gestartet, b.j.gestoppt], [[], [1]]);
  const c = await z.bereich.stopp({ platz: 1, spur: 2 }, 'andreas');
  assert.deepEqual(c.j, { ok: true, ab_beat: 12, replaced: [{ platz: 1, muster: 3, takt: 4, spuren: [2] }] }, 'the start unit 2 still waited for');
  const st = z.gesendet('/k/arr/zelle_stopp');
  assert.deepEqual(st.map((g) => g.felder.spur), [z.spuren()[0].id, z.spuren()[1].id]);
});

test("ende per unit uses the unit's own pass", async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 1, { laenge_beats: 2 }); await z.zelle(1, 2, 1, { laenge_beats: 4 });
  z.uhr(9);
  z.zelleEv(1, { zelle: 1, ab_beat: 8 }); z.zelleEv(2, { zelle: 1, ab_beat: 8 });
  const a = await z.bereich.start({ platz: 1, muster: 1, spur: 1, raster: 'ende' }, 'andreas');
  assert.equal(a.j.ab_beat, 10, '8 + ceil((9 + 0.16 - 8) / 2) * 2');
  const b = await z.bereich.start({ platz: 1, muster: 1, spur: 2, raster: 'ende' }, 'andreas');
  assert.equal(b.j.ab_beat, 12, '8 + ceil(1.16 / 4) * 4');
  // unit 2 silent: ende acts as takt
  z.zelleEv(2, { zelle: 0, ab_beat: 8 });
  const c = await z.bereich.stopp({ platz: 1, spur: 2, raster: 'ende' }, 'andreas');
  assert.equal(c.j.ab_beat, 12, 'takt after 9.16');
});

test('stand and event carry the run state per track', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2); await z.zelle(1, 2, 4);
  z.uhr(10.3);
  const lauf = () => z.verteilt.filter((e) => e.a === 'maschine' && 'lauf' in e.f);
  z.zelleEv(1, { zelle: 2, ab_beat: 8 });
  z.zelleEv(2, { zelle: 4, ab_beat: 8 });
  const e = z.bereich.stand().j[1];
  assert.deepEqual(e.spuren.map((s) => s.lauf.muster), [2, 4]);
  assert.equal(e.lauf.muster, 2, 'the machine lauf stays: the first playing track');
  const l = lauf().at(-1).f;
  assert.equal(l.spuren.length, 2);
  assert.deepEqual(l.spuren.map((s) => s.muster), [2, 4]);
  assert.deepEqual(l.lauf, e.lauf);
  const n = lauf().length;
  z.zelleEv(2, { zelle: 4, ab_beat: 8 });
  assert.equal(lauf().length, n, 'never twice the same pair');
  // unit 2 stops: unit 1 keeps its lauf, only the pair changes
  z.zelleEv(2, { zelle: 0, ab_beat: 8 });
  assert.equal(lauf().length, n + 1);
  assert.deepEqual(lauf().at(-1).f.spuren.map((s) => s.muster), [2, null]);
});

test('spur 3 on an rb338 is refused', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  z.uhr(10.3);
  for (const [n, d] of [['start', { platz: 1, muster: 1, spur: 3 }], ['stopp', { platz: 1, spur: 3 }], ['start', { platz: 1, muster: 1, spur: 0 }]]) {
    const a = await z.bereich[n](d, 'andreas');
    assert.equal(a.code, 400); assert.equal(fehler(a), 'argument_ungueltig');
  }
  assert.equal(z.kern.gesendet.length, 0, 'nothing sent');
});

test('fill writes the row maschine/<platz>/fill through /k/teil (switch, no ramp) and the stand mirrors it', async (t) => {
  const z = await aufbau(t);
  await z.neu(3, 'rb338');
  const a = await z.bereich.fuelle({ platz: 3, an: 1 }, 'andreas');
  assert.deepEqual(a, { code: 200, j: { ok: true } });
  const s = z.gesendet('/k/teil');
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].felder.pfad, s[0].felder.nach, s[0].felder.dauer_beats, s[0].felder.form], ['maschine/3/fill', 1, 0, 0]);
  assert.equal(z.bereich.stand().j[3].fill, 1);
  await z.bereich.fuelle({ platz: 3, an: 0 }, 'andreas');
  assert.equal(z.bereich.stand().j[3].fill, 0);
  for (const an of [2, true, undefined, '1']) assert.equal(fehler(await z.bereich.fuelle({ platz: 3, an }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.fuelle({ platz: 1, an: 1 }, 'andreas')), 'maschine_fehlt');
  z.kern.status = () => ({ status: 6, grund: 'platz_ungueltig' });
  assert.equal(fehler(await z.bereich.fuelle({ platz: 3, an: 1 }, 'andreas')), 'platz_ungueltig');
  assert.equal(z.bereich.stand().j[3].fill, 0, 'a refused write is not mirrored');
});

test('live: a step of a ramp of the hand (rampe) is refused once anybody else turned that knob since the ramp started', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  const live = (d, q, param = 'cutoff') => z.bereich.live({ platz: 1, spur: 1, param, ...d }, q);
  const erste = await live({ wert: 0.1, rampe: 0 }, 'cypher');
  assert.equal(erste.code, 200, JSON.stringify(erste.j));
  const rampe = erste.j.rampe;
  assert.ok(rampe > 0, 'the first step names the ramp');
  await live({ wert: 0.5 }, 'andreas', 'decay');                                    // another knob does not count
  assert.deepEqual(await live({ wert: 0.2, rampe }, 'cypher'), { code: 200, j: { ok: true, rampe } });
  await live({ wert: 0.9 }, 'andreas');                                             // the human turns against it
  const n = z.gesendet('/k/arr/geraet_wert').length;
  const x = await live({ wert: 0.3, rampe }, 'cypher');
  assert.deepEqual([x.code, x.j.fehler], [409, 'knopf_gedreht']);
  assert.equal(z.gesendet('/k/arr/geraet_wert').length, n, 'nothing is sent over the hand of the human');
  assert.equal((await live({ wert: 0.4, rampe: 0 }, 'cypher')).code, 200, 'a new ramp starts');
});

test('live: a knob write sends /k/arr/geraet_wert with the parameter index, no project write, no event; refusals', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.neu(2, 'takt16');
  const rev = z.projekt().rev, ev = z.verteilt.length;
  const von = (typ) => { const g = z.projekt().gruppen.find((x) => x.maschine?.typ === typ);
    return z.projekt().spuren.filter((s) => s.ausgang?.id === g.id).sort((a, b) => a.nr - b.nr).map((s) => s.id); };
  const rb = von('rb338'), ids = von('takt16');
  const a = await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.5 }, 'andreas');
  assert.deepEqual(a, { code: 200, j: { ok: true } });
  const s = z.gesendet('/k/arr/geraet_wert');
  assert.deepEqual([s[0].felder.spur, s[0].felder.param, s[0].felder.wert, s[0].felder.quelle], [rb[0], 2, 0.5, 'andreas']);
  assert.equal((await z.bereich.live({ platz: 2, spur: 3, param: 'k7', wert: 1 }, 'andreas')).code, 200);
  assert.deepEqual([s.length + 1, z.gesendet('/k/arr/geraet_wert')[1].felder.spur, z.gesendet('/k/arr/geraet_wert')[1].felder.param], [2, ids[2], 6]);
  assert.equal((await z.bereich.live({ platz: 2, spur: 1, param: 'k64', wert: 0 }, 'andreas')).code, 200);
  assert.equal(z.gesendet('/k/arr/geraet_wert')[2].felder.param, 63);
  assert.equal(z.projekt().rev, rev, 'no project write');
  assert.equal(z.verteilt.filter((e) => !('werte' in e.f)).length, ev, 'no other event than the knob read-back');
  const bad = async (d) => fehler(await z.bereich.live(d, 'andreas'));
  assert.equal(await bad({ platz: 1, spur: 1, param: 'k1', wert: 0.5 }), 'argument_ungueltig');       // k<n> on an rb338
  assert.equal(await bad({ platz: 2, spur: 1, param: 'cutoff', wert: 0.5 }), 'argument_ungueltig');   // a name on a takt16
  assert.equal(await bad({ platz: 2, spur: 1, param: 'k65', wert: 0.5 }), 'argument_ungueltig');
  assert.equal(await bad({ platz: 2, spur: 1, param: 'k0', wert: 0.5 }), 'argument_ungueltig');
  assert.equal(await bad({ platz: 1, spur: 1, param: 'cutoff', wert: 1.1 }), 'argument_ungueltig');
  assert.equal(await bad({ platz: 1, spur: 1, param: 'cutoff', wert: '0.5' }), 'argument_ungueltig');
  assert.equal(await bad({ platz: 1, spur: 17, param: 'cutoff', wert: 0.5 }), 'argument_ungueltig');
  assert.equal(await bad({ platz: 1, spur: 99, param: 'cutoff', wert: 0.5 }), 'argument_ungueltig');
  assert.equal(await bad({ platz: 1, spur: 1, param: 'cutoff', wert: 0.5, extra: 1 }), 'argument_unbekannt');
  assert.equal(await bad({ platz: 3, spur: 1, param: 'cutoff', wert: 0.5 }), 'maschine_fehlt');
  z.kern.ki = true;
  assert.equal(fehler(await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.5 }, 'cypher')), 'ki_gestoppt');
  assert.equal((await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.5 }, 'andreas')).code, 200, 'Andreas is never stopped');
  z.kern.ki = false;
  assert.equal(z.gesendet('/k/arr/geraet_wert').length, 4);
  z.kern.status = () => ({ status: 6, grund: 'spur_bereich' });
  assert.equal(await bad({ platz: 1, spur: 1, param: 'cutoff', wert: 0.5 }), 'spur_bereich');
});

test('gates and refusals: kein_liveprojekt, ki_gestoppt, maschine_fehlt, keine_uhr, kanal_offen, deck_laeuft, argument_unbekannt, platz', async (t) => {
  const z = await aufbau(t);
  z.kern.ki = true; z.kern.quelle = 'cypher';
  for (const f of [() => z.bereich.neu({ platz: 1, typ: 'rb338' }, 'cypher'), () => z.bereich.start({ platz: 1, muster: 1 }, 'cypher'),
    () => z.bereich.fuelle({ platz: 1, an: 1 }, 'cypher'),
    () => z.bereich.leeren({ platz: 1 }, 'cypher'), () => z.bereich.stopp({ platz: 1 }, 'cypher')]) assert.equal(fehler(await f()), 'ki_gestoppt');
  assert.equal(z.kern.gesendet.length, 0);
  z.kern.ki = false;
  assert.equal(fehler(await z.bereich.start({ platz: 1, muster: 1 }, 'andreas')), 'maschine_fehlt');
  assert.equal(fehler(await z.bereich.leeren({ platz: 1 }, 'andreas')), 'maschine_fehlt');
  z.flags.kanal = true;
  const k = await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas');
  assert.deepEqual([k.code, fehler(k)], [409, 'kanal_offen']);
  z.flags.kanal = false; z.flags.deck = true;
  assert.equal(fehler(await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')), 'deck_laeuft');
  z.flags.deck = false;
  await z.neu(1, 'rb338');
  const u = await z.bereich.start({ platz: 1, muster: 1 }, 'andreas');   // no /uhr yet
  assert.deepEqual([u.code, fehler(u)], [409, 'keine_uhr']);
  assert.equal(z.kern.gesendet.length, 0);
  z.uhr(10);
  for (const [f, g] of [
    [() => z.bereich.start({ platz: 1, muster: 17 }, 'andreas'), 'argument_ungueltig'], [() => z.bereich.start({ platz: 1 }, 'andreas'), 'argument_ungueltig'],
    [() => z.bereich.start({ platz: pultPlaces + 1, muster: 1 }, 'andreas'), 'argument_ungueltig'], [() => z.bereich.start({ platz: 1, muster: 1, raster: '7' },
      'andreas'), 'argument_ungueltig'],
    [() => z.bereich.start({ platz: 1, muster: 1, x: 1 }, 'andreas'), 'argument_unbekannt'], [() => z.bereich.neu({ platz: 2, typ: 'x' }, 'andreas'),
      'argument_ungueltig'],
    [() => z.bereich.raster({ platz: 1, raster: 'x' }, 'andreas'), 'argument_ungueltig'], [() => z.bereich.fuelle({ platz: 1, an: 1, y: 1 }, 'andreas'),
      'argument_unbekannt'],
  ]) assert.equal(fehler(await f()), g);
  assert.equal(z.kern.gesendet.length, 0, 'nothing refused reached the core');
  // the text routes are real since S7 (machine_text.test.mjs)
});

test('leeren removes the machine (the place becomes empty again)', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  const a = await z.bereich.leeren({ platz: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(z.verteilt.at(-1), { a: 'maschine', f: { platz: 1, rev: a.j.rev } });
  assert.equal(z.bereich.stand().j[1], null);
  assert.deepEqual(z.projekt().plaetze[0], { typ: 'leer' });
});

test('befehle: one undo step; only maschine_aendern (this place) and maschine_zelle_setzen (a track of this machine) with their fields', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  const id = z.spuren()[0].id;
  const rev0 = z.projekt().rev;
  const a = await z.bereich.befehle({ platz: 1, label: 'Perform', befehle: [{ befehl: 'maschine_aendern', platz: 1, perform: true },
    { befehl: 'maschine_aendern', swing: 60 },
    { befehl: 'maschine_zelle_setzen', spur_id: id, slot: 1, zelle: Z() }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.rev, rev0 + 1, 'one revision for the whole list');
  const e = z.bereich.stand().j[1];
  assert.deepEqual([e.perform, e.swing, e.spuren[0].zellen[0].name], [true, 60, 'A01']);
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200);
  assert.deepEqual([z.bereich.stand().j[1].perform, z.bereich.stand().j[1].swing], [false, 50]);
  const bad = (befehle) => z.bereich.befehle({ platz: 1, befehle }, 'andreas');
  assert.equal(fehler(await bad([{ befehl: 'maschine_neu', platz: 2, typ: 'rb338' }])), 'argument_ungueltig');
  assert.equal(fehler(await bad([{ befehl: 'maschine_aendern', platz: 2, perform: true }])), 'argument_ungueltig');
  assert.equal(fehler(await bad([{ befehl: 'maschine_zelle_setzen', spur_id: 'sp-nope', slot: 1, zelle: null }])), 'argument_ungueltig');
  assert.equal(fehler(await bad([{ befehl: 'maschine_aendern', perform: true, extra: 1 }])), 'argument_unbekannt');
  assert.equal(fehler(await bad([])), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.befehle({ platz: 4, befehle: [{ befehl: 'maschine_aendern', perform: true }] }, 'andreas')), 'maschine_fehlt');
});

test('routes: the table of the area, writes are fremdePost, the reads are offen', async (t) => {
  const z = await aufbau(t);
  const r = z.bereich.routen().map((x) => `${x.methode} ${x.pfad} ${x.schutz}`);
  assert.deepEqual(r, ['GET /maschine/stand offen', 'POST /maschine/neu fremdePost', 'POST /maschine/leeren fremdePost', 'POST /maschine/start fremdePost',
    'POST /maschine/stopp fremdePost', 'POST /maschine/fill fremdePost', 'POST /maschine/raster fremdePost', 'POST /maschine/zelle fremdePost',
    'POST /maschine/noten fremdePost', 'POST /maschine/schritt fremdePost',
    'POST /maschine/muster fremdePost', 'POST /maschine/zufall fremdePost', 'POST /maschine/mutiere fremdePost',
    'POST /maschine/midi_hinaus fremdePost', 'POST /maschine/midi_herein fremdePost', 'POST /maschine/note fremdePost',
    'POST /maschine/aufnahme fremdePost', 'POST /maschine/aufnahme_zurueck fremdePost', 'POST /maschine/aufnahme_quant fremdePost',
    'POST /maschine/aufnahme_nachquant fremdePost', 'POST /maschine/aufnahme_taste fremdePost', 'POST /maschine/schritt_aendern fremdePost', 'GET /maschine/schritte_lesen offen', 'GET /maschine/vorn offen', 'GET /maschine/schritt_tasten offen', 'POST /maschine/schritt_tasten fremdePost',
    'POST /maschine/befehle fremdePost', 'POST /maschine/live fremdePost', 'GET /maschine/knoepfe offen', 'POST /maschine/knopf fremdePost', 'GET /maschine/pads offen',
    'POST /maschine/kanal fremdePost', 'POST /maschine/text fremdePost',
    'POST /maschine/modul fremdePost',
      'POST /maschine/ins_studio fremdePost', 'POST /maschine/werkboxen fremdePost', 'POST /maschine/klang fremdePost', 'POST /maschine/kit fremdePost',
    'POST /maschine/spur fremdePost', 'POST /maschine/satz fremdePost', 'GET /maschine/saetze offen', 'GET /maschine/werkboxen offen',
    'GET /maschine/klang offen', 'GET /maschine/kits offen', 'GET /maschine/boxen offen', 'GET /maschine/verlauf offen', 'GET /maschine/text offen']);
});

// M0: the run state event of a machine
test('M0: the mirror of /zustand/zelle sends {a: maschine, f: {platz, lauf}} once per change of the machine; a repeat sends nothing; a new generation sends '
  + 'lauf null', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  await z.zelle(1, 1, 2);
  z.uhr(10.3);
  const lauf = () => z.verteilt.filter((e) => e.a === 'maschine' && 'lauf' in e.f);
  assert.equal(lauf().length, 0);
  assert.equal((await z.bereich.start({ platz: 1, muster: 2 }, 'andreas')).code, 200);
  assert.equal(lauf().length, 0, 'the launch itself reports nothing: the core does');
  // receipt 3 and the first state reports: the machine waits, then plays; 16 tracks report in one block
  for (let sp = 1; sp <= 16; sp++) z.zelleEv(sp, { wartend: sp === 1 ? 2 : 0, wartend_ab: 12 });
  // the event carries the pair {lauf, spuren}: the machine `lauf` changes once (a plain stop does not outrank a pattern), but every track that reports
  // changes its own entry of `spuren`, so each of the 16 reports is one new pair
  assert.equal(lauf().length, 16, 'one event per changed pair');
  for (let i = 1; i < 16; i++) assert.notDeepEqual(lauf()[i].f, lauf()[i - 1].f, 'never twice the same pair');
  const maschinenLauf = lauf().map((e) => JSON.stringify(e.f.lauf)).filter((x, i, l) => i === 0 || x !== l[i - 1]);
  assert.equal(maschinenLauf.length, 1, 'the machine lauf did not change');
  const ohneSpuren = (e) => ({ a: e.a, f: { platz: e.f.platz, lauf: e.f.lauf } });   // `spuren` (per track) is checked in its own test
  assert.deepEqual(ohneSpuren(lauf()[0]),
    { a: 'maschine', f: { platz: 1, lauf: { muster: null, ab_beat: 0, wartend: { muster: 2, ab_beat: 12 }, durchlauf: null, aendert: false } } });
  z.zeit(5000 + 2000);   // 2 s later at 120 bpm: beat 14.3, still the first pass
  for (let sp = 1; sp <= 16; sp++) z.zelleEv(sp, { zelle: sp === 1 ? 2 : 0, ab_beat: 12 });
  const l2 = lauf();
  // while the 16 reports of one block arrive the machine may show a transient state (the first track already plays, the others still wait); the last event is
  //   the final state and none repeats
  assert.ok(l2.length >= 2);
  for (let i = 1; i < l2.length; i++) assert.notDeepEqual(l2[i], l2[i - 1], 'never twice the same lauf in a row');
  assert.deepEqual(ohneSpuren(l2.at(-1)).f, { platz: 1, lauf: { muster: 2, ab_beat: 12, wartend: null, durchlauf: 0, aendert: false } });
  const stand = z.bereich.stand().j[1].lauf;
  assert.deepEqual([stand.muster, stand.ab_beat, stand.wartend], [2, 12, null]);
  // the same report again (2 Hz repeat) and a track that reports the same machine state again: nothing
  const n2 = l2.length;
  z.zelleEv(1, { zelle: 2, ab_beat: 12 });
  z.zelleEv(2, { zelle: 0, ab_beat: 12 });
  assert.equal(lauf().length, n2);
  // a new core generation clears the mirror: lauf null for the machine, once
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  assert.equal(lauf().length, n2 + 1);
  assert.deepEqual(lauf()[n2], { a: 'maschine', f: { platz: 1, lauf: null } });
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  assert.equal(lauf().length, n2 + 1, 'same generation again: nothing');
  assert.equal(z.bereich.stand().j[1].lauf.muster, null);
  // a track of no machine (a loop deck track) reports: ignored
  z.bereich.ereignis('/zustand/zelle', { spur: 'nope', zelle: 1, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  assert.equal(lauf().length, n2 + 1);
});

test('a fill that is already on when a run starts is recorded from the run start', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 1);
  z.uhr(10);
  await z.bereich.fuelle({ platz: 1, an: 1 }, 'andreas');   // no run open: nothing recorded yet
  const a = await z.bereich.start({ platz: 1, muster: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const l = z.bereich.verlaufLesen(new URL('http://x/maschine/verlauf?platz=1')).j.laeufe;
  assert.deepEqual(l[0].fill, [{ an: 1, beat: a.j.ab_beat }]);
});

// ---- knob read-back (plan groovebox-housing-1 task 3) ----
const werteEv = (z) => z.verteilt.filter((e) => e.a === 'maschine' && e.f.werte);
const werte = (z, platz, spur) => z.bereich.stand().j[platz].spuren[spur - 1].werte;

test('live write shows in the stand and as an event', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  assert.equal((await z.bereich.live({ platz: 1, spur: 2, param: 'cutoff', wert: 0.8 }, 'andreas')).code, 200);
  assert.equal(werte(z, 1, 2).cutoff, 0.8);
  assert.notEqual(werte(z, 1, 1).cutoff, 0.8, 'the other unit is untouched');
  assert.deepEqual(werteEv(z).map((e) => e.f), [{ platz: 1, spur: 2, werte: { cutoff: 0.8 } }]);
  // a refused write changes nothing
  z.kern.status = () => ({ status: 6, grund: 'spur_bereich' });
  await z.bereich.live({ platz: 1, spur: 2, param: 'decay', wert: 0.1 }, 'andreas');
  assert.notEqual(werte(z, 1, 2).decay, 0.1);
});

test('default values without a live write', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  const w = werte(z, 1, 1);
  assert.deepEqual(Object.keys(w).sort(), Object.keys(RB_VORGABE_NORM7).sort());
  assert.equal(w.lautstaerke, RB_VORGABE_NORM7.lautstaerke);
  assert.notEqual(w.lautstaerke, 0.5);
  assert.ok(Math.abs(w.resonanz - 0.3) < 1e-9);
});

test('launch applies the kit to the map unless perform', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 1, { regler: { cutoff: 0.2 } });
  z.uhr(10.3);
  assert.equal((await z.bereich.start({ platz: 1, muster: 1, spur: 1 }, 'andreas')).code, 200);
  assert.equal(werte(z, 1, 1).cutoff, 0.2);
  assert.deepEqual(werteEv(z).at(-1).f, { platz: 1, spur: 1, werte: { cutoff: 0.2 } });
  // perform: the earlier live value stays
  await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.9 }, 'andreas');
  assert.equal((await z.bereich.raster({ platz: 1, raster: 'takt' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.befehle({ platz: 1, befehle: [{ befehl: 'maschine_aendern', perform: true }] }, 'andreas')).code, 200);
  assert.equal((await z.bereich.start({ platz: 1, muster: 1, spur: 1 }, 'andreas')).code, 200);
  assert.equal(werte(z, 1, 1).cutoff, 0.9);
});

test('device parameter write drops the live value', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.8 }, 'andreas');
  assert.equal(werte(z, 1, 1).cutoff, 0.8);
  const id = z.spuren()[0].id;
  await z.aendern([{ befehl: 'spur_aendern', spur_id: id, geraet: { art: 'intern', name: 'rb338', parameter: { cutoff: 0.3 } } }], 'device');
  assert.equal(werte(z, 1, 1).cutoff, 0.3);
  // a live write on another key survives a device write that does not change it
  await z.bereich.live({ platz: 1, spur: 1, param: 'decay', wert: 0.7 }, 'andreas');
  await z.aendern([{ befehl: 'spur_aendern', spur_id: id, geraet: { art: 'intern', name: 'rb338', parameter: { cutoff: 0.4 } } }], 'device 2');
  assert.equal(werte(z, 1, 1).decay, 0.7);
  assert.equal(werte(z, 1, 1).cutoff, 0.4);
});

test('new core generation clears the map', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.8 }, 'andreas');
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  assert.equal(werte(z, 1, 1).cutoff, RB_VORGABE_NORM7.cutoff);
});

test('the real restart order willkommen -> neustart (same generation) clears the map', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.8 }, 'andreas');
  z.bereich.ereignis('/k/willkommen', { generation: 2 });
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  assert.equal(werte(z, 1, 1).cutoff, RB_VORGABE_NORM7.cutoff);
});

test('device value A -> B -> A does not bring the old live value back', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  const id = z.spuren()[0].id;
  const geraet = (v) => [{ befehl: 'spur_aendern', spur_id: id, geraet: { art: 'intern', name: 'rb338', parameter: { cutoff: v } } }];
  await z.aendern(geraet(0.3), 'A');
  await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.8 }, 'andreas');
  await z.aendern(geraet(0.5), 'B');
  await z.aendern(geraet(0.3), 'A again');
  assert.equal(werte(z, 1, 1).cutoff, 0.3);
});

test('a cleared machine forgets its live values; events of one track are throttled, the last value goes out', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  for (const v of [0.1, 0.2, 0.3]) await z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: v }, 'andreas');
  assert.equal(werteEv(z).length, 1, 'within 50 ms only the first goes out at once');
  await new Promise((ok) => setTimeout(ok, 120));
  assert.deepEqual(werteEv(z).at(-1).f, { platz: 1, spur: 1, werte: { cutoff: 0.3 } });
  assert.equal((await z.bereich.leeren({ platz: 1 }, 'andreas')).code, 200);
  await z.neu(1, 'rb338');
  assert.equal(werte(z, 1, 1).cutoff, RB_VORGABE_NORM7.cutoff);
});

// --- the mixer strip (task 5, POST /maschine/kanal) ---
const kanalStand = (z, platz = 1) => z.bereich.stand().j[platz].kanal;

test('kanal writes one strip in one undo step, the stand reads it back, the event carries {platz, rev}', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  assert.deepEqual(Object.keys(kanalStand(z)), ['1', '2', 'master']);
  assert.equal(kanalStand(z)['1'].delay, -200);
  const rev0 = z.projekt().rev;
  const a = await z.bereich.kanal({ platz: 1, ziel: 1, dist: 0.5, pcf: { an: true, modus: 'bp', freq: 900, reso: 0.5 }, delay: -6, fader_db: -2 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.rev, rev0 + 1, 'one undo step');
  assert.deepEqual([typeof a.j.gruppe_id, a.j.abgelehnt], ['string', undefined]);
  assert.deepEqual(z.verteilt.at(-1), { a: 'maschine', f: { platz: 1, rev: a.j.rev } });
  const k = kanalStand(z)['1'];
  assert.deepEqual([k.dist, k.pcf, k.delay, k.fader_db, k.delay_frei], [0.5, { an: true, modus: 'bp', freq: 900, reso: 0.5 }, -6, -2, true]);
  assert.equal(kanalStand(z)['2'].dist, 0);
  const m = await z.bereich.kanal({ platz: 1, ziel: 'master', fader_db: -3, delay: -10, delay_fb: 0.5 }, 'andreas');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.deepEqual([kanalStand(z).master.fader_db, kanalStand(z).master.delay, kanalStand(z).master.delay_fb], [-3, -10, 0.5]);
  // nothing to change: answered, no revision
  const n = await z.bereich.kanal({ platz: 1, ziel: 1, dist: 0.5 }, 'andreas');
  assert.equal(n.code, 200);
  assert.equal(z.projekt().rev, m.j.rev);
});

test('kanal with if_fader_db writes the level only while the strip still holds it; the rest lands and the held level is named', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  const eins = () => kanalStand(z)['1'];
  assert.equal((await z.bereich.kanal({ platz: 1, ziel: 1, fader_db: -12, if_fader_db: eins().fader_db }, 'andreas')).code, 200);
  assert.equal(eins().fader_db, -12);
  // a write that is still in progress when the next one arrives: the second one is judged when its turn comes, not when it was sent
  const [page, desk] = await Promise.all([z.bereich.kanal({ platz: 1, ziel: 1, fader_db: -30 }, 'andreas'),
    z.bereich.kanal({ platz: 1, ziel: 1, fader_db: -6, if_fader_db: -12 }, 'andreas')]);
  assert.equal(eins().fader_db, -30);
  assert.deepEqual([page.code, desk.code, desk.j.moved, desk.j.rev], [200, 200, { fader_db: -30 }, page.j.rev]);
  const both = await z.bereich.kanal({ platz: 1, ziel: 1, fader_db: -6, mute: true, if_fader_db: -12 }, 'andreas');
  assert.deepEqual([eins().fader_db, eins().mute, both.j.moved], [-30, true, { fader_db: -30 }]);
  assert.equal(fehler(await z.bereich.kanal({ platz: 1, ziel: 1, mute: true, if_fader_db: -30 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.kanal({ platz: 1, ziel: 1, fader_db: -6, if_fader_db: 'x' }, 'andreas')), 'argument_ungueltig');
});

test('kanal refusals: unknown field, range, ziel, no machine, Stop Cypher', async (t) => {
  const z = await aufbau(t);
  assert.equal(fehler(await z.bereich.kanal({ platz: 1, ziel: 1, dist: 1 }, 'andreas')), 'maschine_fehlt');
  await z.neu(1, 'rb338');
  assert.equal(fehler(await z.bereich.kanal({ platz: 1, ziel: 1, gain: 1 }, 'andreas')), 'argument_unbekannt');
  assert.equal(fehler(await z.bereich.kanal({ platz: 1, ziel: 1, dist: 2 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.kanal({ platz: 1, ziel: 3, dist: 1 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.kanal({ platz: 1, dist: 1 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.kanal({ platz: pultPlaces + 1, ziel: 1, dist: 1 }, 'andreas')), 'argument_ungueltig');
  z.kern.ki = true;
  assert.equal(fehler(await z.bereich.kanal({ platz: 1, ziel: 1, dist: 1 }, 'cypher')), 'ki_gestoppt');
  assert.equal(z.projekt().spuren.some((s) => s.inserts?.some((i) => i.an)), false, 'nothing was written: every stage is still off');
});

test('kanal without a free return (an old machine): only delay is refused, the rest of the request lands', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  const g = z.projekt().gruppen.find((x) => x.maschine).id;
  assert.equal(z.projekt().returns.length, 1, 'a new machine owns its DELAY return');
  await z.aendern([{ befehl: 'return_loeschen', return_id: z.projekt().returns[0].id },
    ...Array.from({ length: 8 }, (_, i) => ({ befehl: 'return_neu', name: `R${i}`, gruppe_id: g }))], 'fill the returns');
  assert.equal(z.projekt().returns.length, 8);
  const a = await z.bereich.kanal({ platz: 1, ziel: 1, delay: -6, fader_db: -2 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.abgelehnt, ['delay']);
  assert.equal(z.projekt().spuren.find((s) => s.name === 'A.1').fader_db, -2);
  assert.equal(z.projekt().returns.length, 8);
  const k = kanalStand(z)['1'];
  assert.deepEqual([k.delay_frei, k.delay, k.fader_db], [false, -200, -2]);
  // delay alone: nothing to write, still answered with the refusal listed
  const b = await z.bereich.kanal({ platz: 1, ziel: 2, delay: -6 }, 'andreas');
  assert.equal(b.code, 200);
  assert.deepEqual(b.j.abgelehnt, ['delay']);
});

test('neu with all 8 returns used: the machine is made without its DELAY return and the answer says so', async (t) => {
  const z = await aufbau(t);
  await z.neu(2, 'rb338');
  const g = z.projekt().gruppen.find((x) => x.maschine).id;
  await z.aendern(Array.from({ length: 7 }, (_, i) => ({ befehl: 'return_neu', name: `R${i}`, gruppe_id: g })), 'fill the returns');
  assert.equal(z.projekt().returns.length, 8);
  const a = await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.kanal_ausgelassen, ['delay']);
  const m = z.projekt().gruppen.find((x) => x.maschine && x.name === 'MACHINE A');
  assert.ok(m, 'the machine exists');
  assert.equal(z.projekt().returns.length, 8);
  assert.deepEqual(z.projekt().spuren.filter((x) => x.ausgang?.id === m.id).map((x) => x.inserts.length), [3, 3]);
  assert.equal(kanalStand(z)['1'].delay_frei, false);
  const ok = await z.bereich.neu({ platz: 3, typ: 'takt16' }, 'andreas');
  assert.equal(ok.j.kanal_ausgelassen, undefined);
});

// ---------- plan 2 task 1: note diffs into a playing cell ----------
const NOTE = { beat: 0.5, laenge: 0.125, ton: 40, vel: 100 };
const notenVon = (z, spur, slot) => z.spuren()[spur - 1].mzellen[slot - 1].noten;

test('noten route writes one undo step and sends no launch', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2);
  z.uhr(9);
  z.zelleEv(1, { zelle: 2, ab_beat: 8 });
  const vor = (await z.s.verlaufListe()).j.length;
  const a = await z.bereich.noten({ platz: 1, spur: 1, slot: 2, dazu: [NOTE] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(z.verteilt.filter((e) => e.f.rev !== undefined).at(-1), { a: 'maschine', f: { platz: 1, rev: a.j.rev } });
  assert.equal(z.gesendet('/k/arr/zelle_start').length + z.gesendet('/k/arr/zelle_stopp').length, 0, 'no launch');
  const liste = (await z.s.verlaufListe()).j;
  assert.equal(liste.length, vor + 1);
  assert.equal(liste.at(-1).label, 'Edit pattern notes');
  assert.equal(notenVon(z, 1, 2).length, 2);
});

test('slim answers: zelle, noten, muster and text answer rev plus the changed cells, never the project; the cells equal the project', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  const zelleImProjekt = (spur, slot) => z.spuren()[spur - 1].mzellen[slot - 1];
  const schlank = (a, erwartet, mehr = []) => {
    assert.equal(a.code, 200, JSON.stringify(a.j));
    assert.equal(a.j.projekt, undefined, 'no project in the answer');
    assert.deepEqual(Object.keys(a.j).sort(), ['gruppe_id', 'ok', 'rev', 'zellen', ...mehr].sort());
    assert.equal(a.j.ok, true);
    assert.equal(a.j.rev, z.projekt().rev);
    assert.ok(JSON.stringify(a.j).length < 3000, 'a few hundred bytes, not 50 KB');
    assert.deepEqual(a.j.zellen.map((c) => [c.spur, c.slot]), erwartet);
    for (const c of a.j.zellen) assert.deepEqual(c.zelle, zelleImProjekt(c.spur, c.slot), 'the answer cell is the project cell');
  };
  schlank(await z.bereich.zelle({ platz: 1, spur: 2, slot: 3, zelle: Z() }, 'andreas'), [[2, 3]]);
  schlank(await z.bereich.noten({ platz: 1, spur: 2, slot: 3, dazu: [NOTE] }, 'andreas'), [[2, 3]]);
  schlank(await z.bereich.muster({ platz: 1, aktion: 'kopieren', muster: 3, nach: 5, spur: 2 }, 'andreas'), [[2, 5]]);
  schlank(await z.bereich.muster({ platz: 1, aktion: 'leeren', muster: 5, spur: 2 }, 'andreas'), [[2, 5]]);
  const t1 = await z.bereich.text({ platz: 1, text: 'muster 7  1bar\nspur 1  1bar\nnoten bass 1/16 c1 . d1 .\n' }, 'andreas');
  schlank(t1, [[1, 7]], ['patterns', 'tracks', 'notes', 'warnings']);   // the text write also says what it wrote
  // a write that changes nothing: 200, same shape, no cells
  const rev = z.projekt().rev;
  const leer = await z.bereich.noten({ platz: 1, spur: 2, slot: 3, weg: ['gone'] }, 'andreas');
  assert.equal(leer.code, 200);
  assert.deepEqual(leer.j, { ok: true, rev, gruppe_id: leer.j.gruppe_id, zellen: [] });
  // the machine route that is not slim keeps the project
  assert.ok((await z.bereich.raster({ platz: 1, raster: 'takt' }, 'andreas')).j.projekt, 'raster still answers the project');
});

test('noten route: a diff another writer already made answers 200 without a write; an empty slot is muster_leer', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2);
  const rev = z.projekt().rev;
  const a = await z.bereich.noten({ platz: 1, spur: 1, slot: 2, weg: ['gone'] }, 'andreas');
  assert.equal(a.code, 200);
  assert.equal(z.projekt().rev, rev, 'nothing written');
  const b = await z.bereich.noten({ platz: 1, spur: 1, slot: 9, dazu: [NOTE] }, 'andreas');
  assert.equal(b.code, 409);
  assert.equal(fehler(b), 'muster_leer');
  assert.equal(fehler(await z.bereich.noten({ platz: 1, spur: 1, slot: 2 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.noten({ platz: 1, spur: 1, slot: 2, dazu: [NOTE], extra: 1 }, 'andreas')), 'argument_unbekannt');
});

test('aendert marks only the edited playing track until its pass ends', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2); await z.zelle(1, 2, 2);
  z.uhr(9);
  z.zelleEv(1, { zelle: 2, ab_beat: 8, verwaist: 1 }); z.zelleEv(2, { zelle: 2, ab_beat: 8, verwaist: 1 });
  const aend = () => z.bereich.stand().j[1].spuren.map((s) => s.lauf.aendert);
  assert.deepEqual(aend(), [false, false]);
  const a = await z.bereich.noten({ platz: 1, spur: 1, slot: 2, dazu: [NOTE] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(aend(), [true, false], 'unit 2 did not change');
  assert.equal(z.bereich.stand().j[1].lauf.aendert, true, 'the machine lauf takes it from its first playing track');
  const laufEv = () => z.verteilt.filter((e) => e.a === 'maschine' && 'lauf' in e.f);
  assert.equal(laufEv().at(-1).f.spuren[0].aendert, true);
  const n = laufEv().length;
  z.uhr(10);
  assert.equal(laufEv().length, n, 'still inside the pass: no event');
  z.uhr(12.0);
  assert.deepEqual(aend(), [false, false]);
  assert.equal(laufEv().length, n + 1, 'one event for the flip');
  assert.equal(laufEv().at(-1).f.spuren[0].aendert, false);
  // a write to a slot that does not play marks nothing
  await z.zelle(1, 1, 7);
  z.uhr(13);
  const b = await z.bereich.noten({ platz: 1, spur: 1, slot: 7, dazu: [NOTE] }, 'andreas');
  assert.equal(b.code, 200);
  assert.deepEqual(aend(), [false, false]);
});

test('aendert ends on another slot and on a new core generation', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2); await z.zelle(1, 1, 3);
  z.uhr(9);
  z.zelleEv(1, { zelle: 2, ab_beat: 8 });
  await z.bereich.noten({ platz: 1, spur: 1, slot: 2, dazu: [NOTE] }, 'andreas');
  assert.equal(z.bereich.stand().j[1].spuren[0].lauf.aendert, true);
  z.zelleEv(1, { zelle: 3, ab_beat: 12 });
  assert.equal(z.bereich.stand().j[1].spuren[0].lauf.aendert, false, 'another slot');
  z.zelleEv(1, { zelle: 3, ab_beat: 12 });
  await z.bereich.noten({ platz: 1, spur: 1, slot: 3, dazu: [NOTE] }, 'andreas');
  assert.equal(z.bereich.stand().j[1].spuren[0].lauf.aendert, true);
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  z.bereich.ereignis('/k/willkommen', { generation: 2 });
  assert.equal(z.bereich.stand().j[1].spuren[0].lauf.aendert, false, 'a new generation');
});

// ---------- plan 2 task 9: copy, paste and clear ----------
test('clear on the playing pattern keeps it playing', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2, { laenge_beats: 8 });
  z.uhr(9);
  z.zelleEv(1, { zelle: 2, ab_beat: 8 });
  const a = await z.bereich.muster({ platz: 1, aktion: 'leeren', muster: 2, spur: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 0, 'the unit is never stopped');
  const c = z.spuren()[0].mzellen[1];
  assert.deepEqual([c.noten, c.laenge_beats], [[], 8]);
  assert.equal(z.bereich.stand().j[1].spuren[0].lauf.muster, 2, 'still the playing pattern');
  assert.deepEqual(z.verteilt.filter((e) => e.f.rev !== undefined).at(-1), { a: 'maschine', f: { platz: 1, rev: a.j.rev } });
});

test('copy is one undo step', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2); await z.zelle(1, 2, 2);
  const vor = (await z.s.verlaufListe()).j.length;
  const a = await z.bereich.muster({ platz: 1, aktion: 'kopieren', muster: 2, nach: 5 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(z.spuren().map((s) => s.mzellen[4]?.name), ['P5', 'P5']);
  const liste = (await z.s.verlaufListe()).j;
  assert.equal(liste.length, vor + 1);
  assert.equal(liste.at(-1).label, 'Copy pattern 2 to 5');
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 0, 'a copy launches nothing');
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200);
  assert.deepEqual(z.spuren().map((s) => s.mzellen[4]), [null, null]);
  const l = await z.bereich.muster({ platz: 1, aktion: 'leeren', muster: 2 }, 'andreas');
  assert.equal((await z.s.verlaufListe()).j.at(-1).label, 'Clear pattern 2');
  assert.equal(l.code, 200);
});

test('muster refuses bad arguments and a copy of nothing writes nothing', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 2);
  assert.equal(fehler(await z.bereich.muster({ platz: 1, aktion: 'kopieren', muster: 2 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.muster({ platz: 1, aktion: 'leeren', muster: 2, spur: 3 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.muster({ platz: 1, aktion: 'weg', muster: 2 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.muster({ platz: 1, aktion: 'leeren', muster: 2, x: 1 }, 'andreas')), 'argument_unbekannt');
  assert.equal(fehler(await z.bereich.muster({ platz: 2, aktion: 'leeren', muster: 2 }, 'andreas')), 'maschine_fehlt');
  const rev = z.projekt().rev;
  const a = await z.bereich.muster({ platz: 1, aktion: 'kopieren', muster: 2, nach: 2 }, 'andreas');
  assert.deepEqual([a.code, z.projekt().rev], [200, rev]);
});

test('neu takes spuren for a free box', async (t) => {
  const z = await aufbau(t);
  const a = await z.bereich.neu({ platz: 3, typ: 'frei', spuren: ['rb338', 'bk:takt-stimme', 'bk:takt-stimme'] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const e = z.bereich.stand().j[3];
  assert.equal(e.typ, 'frei');
  assert.equal(e.spuren.length, 3);
  assert.deepEqual(e.spuren.map((s) => s.name), ['C.1', 'C.2', 'C.3']);
  assert.deepEqual(z.spuren().map((s) => s.geraet.name ?? 'rb338'), ['rb338', 'bk', 'bk']);
  assert.equal(fehler(await z.bereich.neu({ platz: 1, typ: 'rb338', spuren: ['rb338'] }, 'andreas')), 'argument_ungueltig');
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'frei' }, 'andreas')).code, 200);   // an empty box: tracks are added by hand
  assert.equal(z.bereich.stand().j[1].spuren.length, 0);
});

test('live refusals name the track kind on a free box and keep their wording on rb338 and takt16', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.neu(2, 'takt16');
  assert.equal((await z.bereich.neu({ platz: 3, typ: 'frei', spuren: ['rb338', 'bk:takt-stimme'] }, 'andreas')).code, 200);
  const text = async (d) => (await z.bereich.live(d, 'andreas')).j.text;
  assert.match(await text({ platz: 1, spur: 1, param: 'k1', wert: 0.5 }), /expected on an rb338 machine$/);
  assert.match(await text({ platz: 2, spur: 1, param: 'cutoff', wert: 0.5 }), /expected on a takt16 machine$/);
  assert.match(await text({ platz: 3, spur: 1, param: 'k1', wert: 0.5 }), /expected on an RB-338 unit$/);
  assert.match(await text({ platz: 3, spur: 2, param: 'cutoff', wert: 0.5 }), /expected on a Cypher Modular track$/);
  assert.equal((await z.bereich.live({ platz: 3, spur: 1, param: 'cutoff', wert: 0.5 }, 'andreas')).code, 200);
  assert.equal((await z.bereich.live({ platz: 3, spur: 2, param: 'k3', wert: 0.5 }, 'andreas')).code, 200);
});

// RAWLINE task 17: random and mutate through the routes
test('zufall and mutiere write one cell each (slim answer, one undo step each, labels), refuse bad input and other track kinds', async (t) => {
  const z = await aufbau(t);
  // the repo has no RAWLINE voice graph yet (stage 1): a graph of that name in the test's graph folder lets the machine be built
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/lowline-stimme.json', import.meta.url), path.join(z.tmp, 'baukasten', 'rawline-stimme.json'));
  await z.neu(1, 'rawline');
  const vor = (await z.s.verlaufListe()).j.length;
  const a = await z.bereich.zufall({ platz: 1, spur: 1, slot: 3, seed: 42, modus: 'alles' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(Object.keys(a.j).sort(), ['gruppe_id', 'ok', 'rev', 'zellen']);
  assert.deepEqual([a.j.zellen[0].spur, a.j.zellen[0].slot], [1, 3]);
  const zelle1 = JSON.stringify(a.j.zellen[0].zelle);
  assert.ok(a.j.zellen[0].zelle.noten.length > 0);
  const m = await z.bereich.mutiere({ platz: 1, spur: 1, slot: 3, seed: 42 }, 'andreas');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.notEqual(JSON.stringify(m.j.zellen[0].zelle), zelle1);
  const liste = (await z.s.verlaufListe()).j;
  assert.deepEqual(liste.slice(vor).map((x) => x.label), ['Random pattern', 'Mutate pattern']);
  assert.equal(fehler(await z.bereich.zufall({ platz: 1, spur: 1, slot: 3, seed: 1, modus: 'viel' }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.zufall({ platz: 1, spur: 1, slot: 3, seed: 1, modus: 'alles', x: 1 }, 'andreas')), 'argument_unbekannt');
  assert.equal(fehler(await z.bereich.mutiere({ platz: 1, spur: 1, slot: 4, seed: 1 }, 'andreas')), 'muster_leer');
  assert.equal(fehler(await z.bereich.zufall({ platz: 1, spur: 2, slot: 1, seed: 1, modus: 'alles' }, 'andreas')), 'argument_ungueltig');
});

test('neu and modul with ersetzen swap the machine of a place in ONE undo step; without it a machine place is still platz_belegt; the old patterns are boxed', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 1);
  const alt = z.projekt().gruppen.find((x) => x.maschine).id;
  assert.equal(fehler(await z.bereich.neu({ platz: 1, typ: 'takt16' }, 'andreas')), 'platz_belegt');
  assert.equal(fehler(await z.bereich.neu({ platz: 1, typ: 'takt16', ersetzen: 'ja' }, 'andreas')), 'argument_ungueltig');
  const vor = (await z.s.verlaufListe()).j.length;
  const a = await z.bereich.neu({ platz: 1, typ: 'takt16', ersetzen: true }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const maschinen = () => z.projekt().gruppen.filter((x) => x.maschine);
  assert.deepEqual(maschinen().map((g) => g.maschine.typ), ['takt16']);
  assert.ok(!z.projekt().gruppen.some((g) => g.id === alt), 'the old machine is gone, not parked');
  assert.equal((await z.s.verlaufListe()).j.length, vor + 1, 'one undo step for the whole swap');
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200);
  assert.deepEqual(maschinen().map((g) => [g.id, g.maschine.typ]), [[alt, 'rb338']], 'one undo brings the old machine back');
  // an empty place: ersetzen changes nothing
  const b = await z.bereich.neu({ platz: 2, typ: 'rb338', ersetzen: true }, 'andreas');
  assert.equal(b.code, 200, JSON.stringify(b.j));
});
