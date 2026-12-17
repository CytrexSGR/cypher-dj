// Learn page targets, live recorder (plan 2026-12-16-live-einspielen, S6): a press of a learned `aufnahme/*` key runs the routes of the machine area.
// Part 1: the executor and the forwarder against a fake machine area (no sockets). Part 2: the real machine area (focus, held take).
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { AufnahmeAktionen, folgend, START_FOLGE } from '../areas/lernziele/recording.ts';
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { RASTER_IDS } from '../project/einspiel.ts';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

const still = () => new Promise((r) => setTimeout(r, 15));
const ok = { code: 200, j: { ok: true } };

// A fake machine area: records the calls, the unit in front can be set, a refusal can be scripted per call.
function falsch({ einheit, verweigere = () => null, wirf = false } = {}) {
  const aufrufe = [];
  const e = einheit === undefined ? { platz: 1, nr: 2, spur_id: 's2', typ: 'takt16', offen: false, maschineOffen: false, spielt: true, einspiel: { quant: { raster: 'zelle' }, start: 'sofort', klick: false } } : einheit;
  const route = (name) => async (d, q) => {
    aufrufe.push([name, d, q]);
    const v = verweigere(name, d);
    if (v && wirf) throw Object.assign(new Error(v.fehler), v);
    if (v) return { code: v.code, j: { fehler: v.fehler } };
    return ok;
  };
  return { z: { aufnahmeEinheit: () => e, aufnahme: route('aufnahme'), aufnahmeQuant: route('aufnahmeQuant'), aufnahmeZurueck: route('aufnahmeZurueck') }, aufrufe, e };
}
const ziel = (z, wert = 1) => ['/e/seitenziel', { ziel: z, wert, quelle: 1, sample: 0, beat: 0 }];
function mitWeiterleitung(opt) {
  const x = falsch(opt), log = [];
  const w = new LernzielWeiterleitung({ aufnahme: () => x.z, log: (l) => log.push(l) });
  return { ...x, w, log };
}

test('cycle helper: next value first, the current one last, an unknown one starts at the front', () => {
  assert.deepEqual(folgend(['a', 'b', 'c'], 'b'), ['c', 'a', 'b']);
  assert.deepEqual(folgend(['a', 'b', 'c'], 'c'), ['a', 'b', 'c']);
  assert.deepEqual(folgend(['a', 'b'], 'x'), ['a', 'b']);
  assert.deepEqual(START_FOLGE, ['sofort', 'loop', 'vorz']);
});

test('rec arms the unit in front, as Andreas; an open take is ended', async () => {
  const x = falsch();
  const a = new AufnahmeAktionen(() => x.z);
  assert.deepEqual(await a.fuehreAus('rec'), { stand: 'ausgefuehrt' });
  assert.deepEqual(x.aufrufe, [['aufnahme', { platz: 1, spur: 2, an: true }, 'andreas']]);
  const y = falsch({ einheit: { ...falsch().e, offen: true, maschineOffen: true } });
  await new AufnahmeAktionen(() => y.z).fuehreAus('rec');
  assert.deepEqual(y.aufrufe, [['aufnahme', { platz: 1, spur: 2, an: false }, 'andreas']]);
});

test('rec_alle arms every unit, or ends all when any unit holds a take', async () => {
  const x = falsch();
  await new AufnahmeAktionen(() => x.z).fuehreAus('rec_alle');
  assert.deepEqual(x.aufrufe[0][1], { platz: 1, spur: 2, an: true, alle: true });
  const y = falsch({ einheit: { ...falsch().e, offen: false, maschineOffen: true } });
  await new AufnahmeAktionen(() => y.z).fuehreAus('rec_alle');
  assert.deepEqual(y.aufrufe[0][1], { platz: 1, spur: 2, an: false, alle: true });
});

test('undo and click', async () => {
  const x = falsch();
  const a = new AufnahmeAktionen(() => x.z);
  await a.fuehreAus('undo');
  await a.fuehreAus('klick');
  assert.deepEqual(x.aufrufe.map(([n, d]) => [n, d]), [['aufnahmeZurueck', { platz: 1, spur: 2 }], ['aufnahmeQuant', { platz: 1, spur: 2, klick: true }]]);
  const y = falsch({ einheit: { ...falsch().e, einspiel: { quant: { raster: 'zelle' }, start: 'sofort', klick: true } } });
  await new AufnahmeAktionen(() => y.z).fuehreAus('klick');
  assert.deepEqual(y.aufrufe[0][1], { platz: 1, spur: 2, klick: false });
});

test('quant_weiter steps through the rasters in order and wraps', async () => {
  const mit = (raster) => falsch({ einheit: { ...falsch().e, einspiel: { quant: { raster }, start: 'sofort', klick: false } } });
  for (const [von, nach] of [['zelle', 'off'], ['off', '1/4'], ['1/16', '1/16T'], ['1/32', 'zelle']]) {
    const x = mit(von);
    assert.equal((await new AufnahmeAktionen(() => x.z).fuehreAus('quant_weiter')).stand, 'ausgefuehrt');
    assert.deepEqual(x.aufrufe.map(([, d]) => d), [{ platz: 1, spur: 2, raster: nach }], von);
  }
  assert.deepEqual(RASTER_IDS.slice(0, 2), ['zelle', 'off']);
});

test('quant_weiter skips a raster the cell cannot carry; when nothing else fits there is no effect', async () => {
  const einheit = { ...falsch().e, einspiel: { quant: { raster: '1/16' }, start: 'sofort', klick: false } };
  const x = falsch({ einheit, verweigere: (n, d) => (d.raster === '1/16T' || d.raster === '1/32' ? { code: 409, fehler: 'raster_nicht_tragbar' } : null) });
  assert.equal((await new AufnahmeAktionen(() => x.z).fuehreAus('quant_weiter')).stand, 'ausgefuehrt');
  assert.deepEqual(x.aufrufe.map(([, d]) => d.raster), ['1/16T', '1/32', 'zelle']);
  const y = falsch({ einheit, verweigere: () => ({ code: 409, fehler: 'raster_nicht_tragbar' }), wirf: true });
  const r = await new AufnahmeAktionen(() => y.z).fuehreAus('quant_weiter');
  assert.equal(r.stand, 'ohne_wirkung');
  assert.equal(y.aufrufe.length, RASTER_IDS.length - 1, 'every other raster was tried, the current one not');
});

test('start_weiter steps sofort, loop, vorz and skips what needs a playing cell', async () => {
  const x = falsch();
  await new AufnahmeAktionen(() => x.z).fuehreAus('start_weiter');
  assert.deepEqual(x.aufrufe.map(([, d]) => d), [{ platz: 1, spur: 2, start: 'loop' }]);
  const y = falsch({ verweigere: (n, d) => (d.start !== 'sofort' ? { code: 409, fehler: 'kein_muster_laeuft' } : null) });
  const r = await new AufnahmeAktionen(() => y.z).fuehreAus('start_weiter');
  assert.equal(r.stand, 'ohne_wirkung');
  assert.deepEqual(y.aufrufe.map(([, d]) => d.start), ['loop', 'vorz']);
});

test('start_weiter does nothing while a take is open: a new start mode would move the gate of the take in flight', async () => {
  const x = falsch({ einheit: { ...falsch().e, offen: true, maschineOffen: true } });
  const r = await new AufnahmeAktionen(() => x.z).fuehreAus('start_weiter');
  assert.equal(r.stand, 'ohne_wirkung');
  assert.equal(x.aufrufe.length, 0, 'nothing is sent to the area');
  // the other settings are not touched by this: the raster and the click still step during a take
  await new AufnahmeAktionen(() => x.z).fuehreAus('quant_weiter');
  assert.equal(x.aufrufe.length, 1);
});

test('start_weiter on a unit with nothing playing offers SOFORT only: LOOP and VORZ would make the next REC refuse silently', async () => {
  const still_ = falsch({ einheit: { ...falsch().e, spielt: false } });
  const r = await new AufnahmeAktionen(() => still_.z).fuehreAus('start_weiter');
  assert.equal(r.stand, 'ohne_wirkung');
  assert.equal(still_.aufrufe.length, 0);
  // a mode left over from when something played is put back to SOFORT
  const alt = falsch({ einheit: { ...falsch().e, spielt: false, einspiel: { quant: { raster: 'zelle' }, start: 'loop', klick: false } } });
  assert.deepEqual(await new AufnahmeAktionen(() => alt.z).fuehreAus('start_weiter'), { stand: 'ausgefuehrt' });
  assert.deepEqual(alt.aufrufe.map(([, d]) => d), [{ platz: 1, spur: 2, start: 'sofort' }]);
});

test('another refusal ends the press and is handed on with its code (answer or throw)', async () => {
  for (const wirf of [false, true]) {
    const x = falsch({ wirf, verweigere: () => ({ code: 400, fehler: 'argument_ungueltig' }) });
    assert.deepEqual(await new AufnahmeAktionen(() => x.z).fuehreAus('rec'), { stand: 'abgelehnt', code: 400, fehler: 'argument_ungueltig' }, `wirf=${wirf}`);
    const y = falsch({ wirf, einheit: { ...falsch().e, einspiel: { quant: { raster: 'zelle' }, start: 'sofort', klick: false } }, verweigere: () => ({ code: 400, fehler: 'argument_ungueltig' }) });
    assert.equal((await new AufnahmeAktionen(() => y.z).fuehreAus('quant_weiter')).stand, 'abgelehnt');
    assert.equal(y.aufrufe.length, 1, 'no skipping on an unrelated refusal');
  }
});

test('a real error (no code) goes on throwing; no machine area or no unit or an unknown name is no press', async () => {
  const z = { ...falsch().z, aufnahme: async () => { throw new Error('boom'); } };
  await assert.rejects(new AufnahmeAktionen(() => z).fuehreAus('rec'), /boom/);
  assert.equal(await new AufnahmeAktionen(() => undefined).fuehreAus('rec'), null);
  assert.equal(await new AufnahmeAktionen(() => falsch().z).fuehreAus('rec_all'), null);
  const leer = falsch({ einheit: null });
  assert.equal((await new AufnahmeAktionen(() => leer.z).fuehreAus('rec')).stand, 'ohne_wirkung');
  assert.equal(leer.aufrufe.length, 0);
});

test('presses run one after the other: the unit state is read after the earlier press finished', async () => {
  const lauf = [];
  let klick = false;
  const z = {
    aufnahmeEinheit: () => ({ platz: 1, nr: 1, spur_id: 's', typ: 'takt16', offen: false, maschineOffen: false, spielt: true, einspiel: { quant: { raster: 'zelle' }, start: 'sofort', klick } }),
    aufnahme: async () => ok, aufnahmeZurueck: async () => ok,
    aufnahmeQuant: async (d) => { lauf.push(`start ${d.klick}`); await new Promise((r) => setTimeout(r, 20)); klick = d.klick; lauf.push(`ende ${d.klick}`); return ok; },
  };
  const a = new AufnahmeAktionen(() => z);
  await Promise.all([a.fuehreAus('klick'), a.fuehreAus('klick')]);
  assert.deepEqual(lauf, ['start true', 'ende true', 'start false', 'ende false'], 'a double press toggles twice');
});

test('forwarder: a press runs the action, a release and an unknown name do nothing; counters and log', async () => {
  const x = mitWeiterleitung();
  x.w.ereignis(...ziel('aufnahme/rec'));
  await still();
  assert.equal(x.aufrufe.length, 1);
  x.w.ereignis(...ziel('aufnahme/rec', 0));
  x.w.ereignis(...ziel('aufnahme/unbekannt'));
  await still();
  assert.equal(x.aufrufe.length, 1, 'release and unknown name: no call');
  assert.equal(x.w.zaehler().ausgefuehrt, 1);
  assert.equal(x.w.zaehler().ohne_wirkung, 1, 'the unknown name counts as without effect');
});

test('forwarder: a refusal is counted and logged with its reason; no unit is without effect', async () => {
  const x = mitWeiterleitung({ verweigere: () => ({ code: 409, fehler: 'kein_muster_laeuft' }) });
  x.w.ereignis(...ziel('aufnahme/rec'));
  await still();
  assert.deepEqual([x.w.zaehler().ausgefuehrt, x.w.zaehler().abgelehnt], [0, 1]);
  assert.deepEqual(x.log.map((l) => [l.typ, l.ziel, l.code, l.fehler]), [['lernziel_abgelehnt', 'aufnahme/rec', 409, 'kein_muster_laeuft']]);
  const y = mitWeiterleitung({ einheit: null });
  y.w.ereignis(...ziel('aufnahme/undo'));
  await still();
  assert.equal(y.w.zaehler().ohne_wirkung, 1);
  assert.equal(y.aufrufe.length, 0);
  const z = new LernzielWeiterleitung({ log: () => {} });
  z.ereignis(...ziel('aufnahme/rec'));
  await still();
  assert.deepEqual(z.zaehler(), { ausgefuehrt: 0, abgelehnt: 0, ohne_wirkung: 0 }, 'no machine area at all: nothing to count, like a missing deck bridge');
});

// ---------- the real machine area: which unit a press acts on ----------

async function maschine(t, typ = 'takt16') {
  const bk = maschinenGraphen(t);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  const z = await liveAufbau(t);
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx, sende(adresse, felder) { kern.gesendet.push({ adresse, felder: { ...felder } }); return ++kern.id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const fokus = { id: null };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => fokus.id, geraeteVersatz: () => 0 });
  for (const n of ['neu', 'zelle', 'aufnahme', 'aufnahmeZurueck', 'aufnahmeQuant']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const n = await bereich.neu({ platz: 1, typ }, 'andreas');
  assert.equal(n.code, 200, JSON.stringify(n.j));
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  return { ...z, bereich, fokus, kern, spuren };
}

test('real area: no focus on a machine unit gives no unit; the focused unit is the one in front', async (t) => {
  const m = await maschine(t);
  assert.equal(m.bereich.aufnahmeEinheit(), null, 'nothing in front');
  m.fokus.id = m.spuren()[1].id;
  const e = m.bereich.aufnahmeEinheit();
  assert.deepEqual([e.platz, e.nr, e.typ, e.offen, e.maschineOffen, e.einspiel.quant.raster, e.einspiel.start, e.einspiel.klick], [1, 2, 'takt16', false, false, 'zelle', 'sofort', false]);
  m.fokus.id = 'keine-maschine';
  assert.equal(m.bereich.aufnahmeEinheit(), null, 'a track that is no machine unit');
});

test('real area: REC, REC ALL, click, quant and start presses act on the area', async (t) => {
  const m = await maschine(t);
  m.fokus.id = m.spuren()[0].id;
  const a = new AufnahmeAktionen(() => m.bereich);
  assert.equal((await a.fuehreAus('rec')).stand, 'ausgefuehrt');
  assert.equal(m.bereich.aufnahmeEinheit().offen, true, 'the first press arms the unit in front');
  assert.equal(m.bereich.aufnahmeEinheit().maschineOffen, true);
  assert.equal((await a.fuehreAus('rec')).stand, 'ausgefuehrt');
  assert.equal(m.bereich.aufnahmeEinheit().offen, false, 'the second press ends it');
  assert.equal((await a.fuehreAus('rec_alle')).stand, 'ausgefuehrt');
  assert.equal(m.bereich.aufnahmeEinheit().maschineOffen, true, 'rec_alle arms the machine');
  assert.equal((await a.fuehreAus('rec_alle')).stand, 'ausgefuehrt');
  assert.equal(m.bereich.aufnahmeEinheit().maschineOffen, false);
  assert.equal((await a.fuehreAus('klick')).stand, 'ausgefuehrt');
  assert.equal(m.bereich.aufnahmeEinheit().einspiel.klick, true);
  assert.equal((await a.fuehreAus('klick')).stand, 'ausgefuehrt');
  assert.equal(m.bereich.aufnahmeEinheit().einspiel.klick, false, 'the second press switches it off again');
  assert.equal((await a.fuehreAus('quant_weiter')).stand, 'ausgefuehrt');
  assert.equal(m.bereich.aufnahmeEinheit().einspiel.quant.raster, 'off');
  // nothing plays on the unit: the start mode stays SOFORT (LOOP and VORZ are not offered)
  assert.equal(m.bereich.aufnahmeEinheit().spielt, false);
  assert.equal((await a.fuehreAus('start_weiter')).stand, 'ohne_wirkung');
  assert.equal(m.bereich.aufnahmeEinheit().einspiel.start, 'sofort');
  // a cell plays: the mode steps sofort, loop, vorz, sofort
  m.bereich.ereignis('/zustand/zelle', { spur: m.fokus.id, zelle: 1, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  assert.equal(m.bereich.aufnahmeEinheit().spielt, true);
  const folge = [];
  for (let i = 0; i < 3; i++) { assert.equal((await a.fuehreAus('start_weiter')).stand, 'ausgefuehrt'); folge.push(m.bereich.aufnahmeEinheit().einspiel.start); }
  assert.deepEqual(folge, ['loop', 'vorz', 'sofort']);
  // start mode LOOP, then the pattern stops: REC is refused by the area and the press hands that on
  await a.fuehreAus('start_weiter');
  m.bereich.ereignis('/zustand/zelle', { spur: m.fokus.id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  assert.deepEqual(await a.fuehreAus('rec'), { stand: 'abgelehnt', code: 409, fehler: 'kein_muster_laeuft' });
  assert.equal(m.bereich.aufnahmeEinheit().offen, false);
});

test('real area: while a take is open the press acts on the unit that holds it, even when the focus moved to another unit', async (t) => {
  const m = await maschine(t);
  const [u1, u2] = m.spuren();
  m.fokus.id = u1.id;
  const a = new AufnahmeAktionen(() => m.bereich);
  assert.equal((await a.fuehreAus('rec')).stand, 'ausgefuehrt');
  m.fokus.id = u2.id;
  const e = m.bereich.aufnahmeEinheit();
  assert.deepEqual([e.nr, e.offen, e.maschineOffen], [1, true, true], 'unit 1 still holds the take');
  assert.equal((await a.fuehreAus('rec')).stand, 'ausgefuehrt');
  m.fokus.id = u1.id;
  assert.equal(m.bereich.aufnahmeEinheit().offen, false, 'the press ended the take of unit 1, not an arming of unit 2');
  m.fokus.id = u2.id;
  assert.equal(m.bereich.aufnahmeEinheit().offen, false);
});
