// Live play-in S5 (plan 2026-12-16-live-einspielen): the pads follow the focus.
//  - padKarte (areas/controller/pads.ts): the pad map per machine type and device; the machine comes before a drum track; a synth in front sets no map.
//  - sequences.ts sends /k/live/pads on a focus change (with the tail), again after a core restart, and holds keys and map while a take is open.
//  - the take distributes /e/pad: pad 5 of a TAKT-16 lands in unit 5 with REC ALL, is only heard with REC; an off after a focus change closes the right note.
// The Launchkey pad notes are the maker's, not measured on the unit (catalogue `geprueft: false`); the tests pin the assumption, not the hardware.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { lernenBereich } from '../areas/learn/area.ts';
import { controllerBereich } from '../areas/controller/sequences.ts';
import { KATALOG } from '../areas/controller/catalog.ts';
import { padKarte, schwanzVon, PADS_MAX } from '../areas/controller/pads.ts';
import { neuerTastenArm } from '../areas/controller/tasten.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { TROMMEL_KARTEN } from '../project/trommel_map.ts';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { ruf } from './support/proj_stack.mjs';

const LK = 'Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)', LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)';
const flaeche = (id) => KATALOG.find((k) => k.id === id).pads;
const LKP = flaeche('launchkey-mini-mk4'), LPD8P = flaeche('lpd8');

// ---------- the map itself (pure) ----------

const geraet = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const spur = (id, nr, extra = {}) => ({ id, nr, name: id, farbe: '#888', art: 'instrument', fader_db: 0, pan: 0, mute: false, solo: false, clips: [], ...extra });
const einheiten = (n, g, { graph = 'takt-stimme', nr0 = 3 } = {}) => Array.from({ length: n }, (_, i) => spur(`m${i + 1}`, nr0 + i, { geraet: geraet(graph), ausgang: { id: g }, mzellen: Array(16).fill(null) }));
const maschine = (typ, n, o = {}) => ({ spuren: [spur('synth', 1, { geraet: geraet('synth-poly') }), spur('audio', 2, { art: 'audio' }), ...einheiten(n, 'g1', o)],
  gruppen: [{ id: 'g1', name: 'M', maschine: { typ, raster: '1/16' } }] });

test('catalogue: LPD8 pads are program 1 on channel 1 (measured), the Launchkey pads are the maker\'s drum layout on channel 10 (not measured)', () => {
  assert.deepEqual([LPD8P.kanal, LPD8P.noten, LPD8P.geprueft], [1, [36, 37, 38, 39, 40, 41, 42, 43], true]);
  assert.deepEqual([LKP.kanal, LKP.geprueft, new Set(LKP.noten).size], [10, false, 16]);
  assert.deepEqual(LKP.noten.slice(0, 8), [36, 37, 38, 39, 44, 45, 46, 47], 'bottom row from the left');
  assert.deepEqual(LKP.noten.slice(8), [40, 41, 42, 43, 48, 49, 50, 51], 'top row from the left');
  assert.equal(KATALOG.filter((k) => k.pads).map((k) => k.id).join(), 'lpd8,launchkey-mini-mk4');
});

test('TAKT-16: pad k plays unit k of the touched machine, whichever unit is touched; the Launchkey has 16 pads, the LPD8 eight', () => {
  const p = maschine('takt16', 16);
  for (const fokus of ['m1', 'm5', 'm16']) {
    const k = padKarte(p, fokus, LKP);
    assert.equal(k.art, 'einheiten');
    assert.equal(k.eintraege.length, 16);
    assert.deepEqual(k.eintraege[4], { ton: 44 + 0, spur: 7, ton_ziel: 60 }, 'pad 5: the first note of the second block, unit 5 = track 7');
    assert.deepEqual(k.eintraege.map((e) => e.spur), Array.from({ length: 16 }, (_, i) => 3 + i));
    assert.deepEqual(k.eintraege.map((e) => e.ton), LKP.noten);
  }
  const l = padKarte(p, 'm5', LPD8P);
  assert.equal(l.eintraege.length, 8);
  assert.deepEqual(l.eintraege[4], { ton: 40, spur: 7, ton_ziel: 60 });
  assert.deepEqual(schwanzVon(l).slice(0, 6), [36, 3, 60, 37, 4, 60]);
});

test('free box: the units in order, a bass voice plays 36 and a drum graph its first drum from a pad, the rest 60; at most 16 pads', () => {
  const p = maschine('frei', 3);
  p.spuren[3].geraet = geraet('lowline-stimme');   // unit 2: a bass voice graph is recognised by name (istBassGraph)
  p.spuren[4].geraet = geraet('drums-909');         // unit 3: a drum graph
  const k = padKarte(p, 'm1', LKP);
  assert.equal(k.eintraege.length, 3, 'only the units that exist');
  assert.deepEqual(k.eintraege.map((e) => [e.spur, e.ton_ziel]), [[3, 60], [4, 36], [5, TROMMEL_KARTEN['drums-909'][0].ton]]);
  const gross = maschine('takt16', 16);
  assert.ok(padKarte(gross, 'm1', LKP).eintraege.length <= PADS_MAX);
});

test('a synth in front sets no map: single voice, RB-338, LOWLINE, RAWLINE, audio track, no focus, no project, no device', () => {
  const p = maschine('takt16', 16);
  assert.deepEqual(padKarte(p, 'synth', LKP), { eintraege: [], grund: 'synth' });
  for (const typ of ['rb338', 'lowline', 'rawline']) {
    const q = maschine(typ, typ === 'rb338' ? 2 : 1);
    assert.deepEqual(padKarte(q, 'm1', LKP), { eintraege: [], grund: 'synth' }, typ);
  }
  assert.equal(padKarte(p, 'audio', LKP).grund, 'kein_instrument');
  assert.equal(padKarte(p, 'gibtsnicht', LKP).grund, 'kein_instrument');
  assert.equal(padKarte(p, null, LKP).grund, 'kein_fokus');
  assert.equal(padKarte(null, 'm1', LKP).grund, 'kein_projekt');
  assert.equal(padKarte(p, 'm1', null).grund, 'kein_geraet');
  assert.equal(padKarte(p, 'm1', { ...LKP, noten: [] }).grund, 'kein_geraet');
});

test('a drum track (opt-in `trommel`): the pads play the drums of THAT track in the order of its drum map; a kit track takes the notes of the kit folder', () => {
  const p = { spuren: [spur('d', 5, { geraet: geraet('drums-909') }), spur('k', 6, { geraet: { art: 'intern', name: 'kit', kit: 'techno' } }), spur('k2', 7, { geraet: { art: 'intern', name: 'kit', kit: 'weg' } })], gruppen: [] };
  const d = padKarte(p, 'd', LKP, { trommel: true });
  assert.equal(d.art, 'trommel');
  assert.deepEqual(d.eintraege.map((e) => e.ton_ziel), TROMMEL_KARTEN['drums-909'].map((k) => k.ton).slice(0, 13));
  assert.ok(d.eintraege.every((e) => e.spur === 5));
  assert.deepEqual(d.eintraege[0], { ton: 36, spur: 5, ton_ziel: 36 }, 'bottom left is the kick');
  assert.equal(padKarte(p, 'd', LPD8P, { trommel: true }).eintraege.length, 8);
  const kitNoten = (k) => (k === 'techno' ? [36, 38, 42, 46, 49] : null);
  assert.deepEqual(padKarte(p, 'k', LKP, { kitNoten, trommel: true }).eintraege.map((e) => [e.spur, e.ton_ziel]), [[6, 36], [6, 38], [6, 42], [6, 46], [6, 49]]);
  assert.equal(padKarte(p, 'k2', LKP, { kitNoten, trommel: true }).grund, 'kein_kit');
  assert.equal(padKarte(p, 'k', LKP, { trommel: true }).grund, 'kein_kit', 'no kit lookup: no map');
});

test('a drum graph or a kit on a UNIT of a TAKT-16 is still a unit: the same map whichever unit is touched (machine first)', () => {
  const p = maschine('takt16', 4);
  p.spuren[3].geraet = geraet('drums-909');                                  // unit 2
  p.spuren[4].geraet = { art: 'intern', name: 'kit', kit: 'techno' };        // unit 3
  p.spuren[5].geraet = { art: 'intern', name: 'kit', kit: 'weg' };           // unit 4: unknown kit
  const kitNoten = (k) => (k === 'techno' ? [38, 42, 46] : null);
  const erste = padKarte(p, 'm1', LKP, { kitNoten });
  assert.equal(erste.art, 'einheiten');
  assert.deepEqual(erste.eintraege.map((e) => e.spur), [3, 4, 5, 6]);
  assert.deepEqual(erste.eintraege.map((e) => e.ton_ziel), [60, TROMMEL_KARTEN['drums-909'][0].ton, 38, 60], 'a kit unit plays the first note of its kit, an unknown kit 60');
  for (const fokus of ['m2', 'm3', 'm4']) {
    assert.deepEqual(padKarte(p, fokus, LKP, { kitNoten }), erste, `the map does not depend on the touched unit (${fokus})`);
    assert.deepEqual(padKarte(p, fokus, LKP, { kitNoten, trommel: true }), erste, `also with the drum track card switched on (${fokus})`);
  }
  assert.deepEqual(padKarte(p, 'm3', LKP).eintraege.map((e) => e.ton_ziel), [60, TROMMEL_KARTEN['drums-909'][0].ton, 60, 60], 'no kit lookup: 60');
});

test('a drum track that is no unit of a machine gets no map by default (nothing would record it), the production recorder keeps its pads', () => {
  const p = { spuren: [spur('d', 5, { geraet: geraet('drums-909') }), spur('k', 6, { geraet: { art: 'intern', name: 'kit', kit: 'techno' } })], gruppen: [] };
  assert.deepEqual(padKarte(p, 'd', LKP), { eintraege: [], grund: 'synth' });
  assert.deepEqual(padKarte(p, 'k', LKP, { kitNoten: () => [36, 38] }), { eintraege: [], grund: 'synth' });
});

// ---------- the area: sending, holding ----------

async function aufbau(t) {
  maschinenGraphen(t);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(process.env.CYPHERDJ_BK_ORDNER, 'takt-stimme.json'));
  const z = await liveAufbau(t);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-pads-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller');
  new GeraeteSpeicher(konfigPfad).schreibe({ ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [{ platz: 4, port: LK, folgen: false }] });
  const kern = { gesendet: [], id: 1000, status: 3 };
  const ctx = { ...z.ctx, projekt: () => z.projekt(), kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {}, log: () => {},
    baukasten: { geladen: () => ({ 'erz/5': 'synth-mono' }) },
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: kern.status, grund: '' }; } };
  const tastenArm = neuerTastenArm();
  let cb = null;
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => tastenArm.spur(),
    beiAufnahme: () => { void cb?.aufnahmeAnstoss(); } });
  for (const n of ['neu', 'zelle', 'noten', 'aufnahme']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (a, q) => { try { return await orig(a, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });
  cb = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk: path.join(d, 'werk'), tasten: tastenArm, haltSpuren: () => bereich.offeneSpuren() });
  const router = new Router();
  router.melde(lern); router.melde(cb);
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const r = router.finde(q.method ?? '', new URL(q.url ?? '/', 'http://127.0.0.1').pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, new URL(q.url ?? '/', 'http://127.0.0.1'));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const url = `http://127.0.0.1:${port}`;
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const uhr = (beat) => bereich.ereignis('/uhr', { beat, bpm: 120 });
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...f });
  const noten = (sp, slot = 1) => spuren()[sp - 1].mzellen[slot - 1].noten;
  const pads = () => kern.gesendet.filter((g) => g.adresse === '/k/live/pads');
  const fokus = (b) => ruf(url, 'POST', '/controller/fokus', b);
  const lage = () => ruf(url, 'GET', '/controller/fokus');
  return { ...z, ctx, url, kern, bereich, cb, tastenArm, spuren, uhr, zelleEv, noten, pads, fokus, lage };
}
const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [], ...extra });
/** a TAKT-16 on place 1 whose units 1 and 5 play slot 1 from anchor 8 */
async function takt(t) {
  const x = await aufbau(t);
  assert.equal((await x.bereich.neu({ platz: 1, typ: 'takt16' }, 'andreas')).code, 200);
  for (const u of [1, 3, 5]) assert.equal((await x.bereich.zelle({ platz: 1, spur: u, slot: 1, zelle: Z() }, 'andreas')).code, 200);
  x.uhr(8.5);
  for (const u of [1, 3, 5]) x.zelleEv(u, { zelle: 1, ab_beat: 8 });
  return x;
}
const letzte = (x, platz) => x.pads().filter((g) => g.felder.port === platz).at(-1)?.felder;

test('focus on a unit of a TAKT-16 sends the map to both places that carry pads: port, channel and the tail of triples', async (t) => {
  const x = await takt(t);
  const u = x.spuren();
  assert.equal((await x.fokus({ spur_id: u[4].id })).code, 200);
  const lpd = letzte(x, 1), lk = letzte(x, 4);
  assert.deepEqual([lpd.kanal, lpd.schwanz.length / 3], [1, 8]);
  assert.deepEqual([lk.kanal, lk.schwanz.length / 3], [10, 16]);
  assert.deepEqual(lk.schwanz.slice(12, 15), [44, u[4].nr, 60], 'pad 5 of the Launchkey = unit 5');
  assert.deepEqual(lpd.schwanz.slice(12, 15), [40, u[4].nr, 60], 'pad 5 of the LPD8 = unit 5');
  const n = x.pads().length;
  await x.fokus({ spur_id: u[1].id });
  assert.equal(x.pads().length, n, 'another unit of the same machine: the same map, nothing sent again');
  const pl = (await x.lage()).j.pads;
  assert.deepEqual(pl.map((p) => [p.platz, p.kanal, p.art, p.anzahl, p.geprueft]), [[1, 1, 'einheiten', 8, true], [4, 10, 'einheiten', 16, false]]);
});

test('a synth in front sets no map: the map of the machine is cleared (an empty tail), and a core restart sends the current map again', async (t) => {
  const x = await takt(t);
  await x.fokus({ spur_id: x.spuren()[0].id });
  assert.ok(letzte(x, 4).schwanz.length > 0);
  await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual([letzte(x, 4).schwanz, letzte(x, 1).schwanz], [[], []], 'a live channel with a synth: no pads');
  assert.equal((await x.lage()).j.pads[1].grund, 'kein_fokus');
  const n = x.pads().length;
  await x.fokus({ spur_id: x.spuren()[0].id });
  x.cb.ereignis('/e/neustart', { generation: 2 });
  await x.cb.anstoss();
  assert.equal(x.pads().length, n + 2 + 2, 'the machine map out again, then once more for both places after the restart');
  assert.equal(letzte(x, 4).schwanz.length, 48);
});

test('a refused map is logged and not sent again until something changes; no receipt means the next pass tries again', async (t) => {
  const x = await takt(t);
  x.kern.status = 6;
  await x.fokus({ spur_id: x.spuren()[0].id });
  const n = x.pads().length;
  await x.cb.anstoss();
  assert.equal(x.pads().length, n, 'refused once, the same map is not hammered at the core');
});

test('REC holds keys and map where they are while the focus wanders; without REC they switch with the focus', async (t) => {
  const x = await takt(t);
  const u = x.spuren();
  await x.fokus({ spur_id: u[2].id });
  assert.equal(x.tastenArm.spur(), u[2].id);
  assert.equal((await x.bereich.aufnahme({ platz: 1, spur: 3, an: true }, 'andreas')).code, 200);
  await x.cb.aufnahmeAnstoss();
  assert.equal((await x.lage()).j.tasten.gehalten, u[2].id);
  const n = x.pads().length;
  // the focus wanders to a synth and to a unit that is not armed: keys and map stay
  await x.fokus({ kanal: 'erz/5' });
  assert.equal(x.tastenArm.spur(), u[2].id, 'the keys stay on the armed unit');
  assert.equal(x.pads().length, n, 'the map stays');
  await x.fokus({ spur_id: u[4].id });
  assert.equal(x.tastenArm.spur(), u[2].id);
  assert.equal(x.pads().length, n);
  // the take ends: the focus decides again (a unit that is not armed has the keys, the map is the machine's)
  assert.equal((await x.bereich.aufnahme({ platz: 1, spur: 3, an: false }, 'andreas')).code, 200);
  await x.cb.aufnahmeAnstoss();
  assert.equal(x.tastenArm.spur(), u[4].id, 'without REC the keys switch');
  assert.equal((await x.lage()).j.tasten.gehalten, undefined);
  await x.fokus({ kanal: 'erz/5' });
  assert.equal(x.tastenArm.spur(), null);
  assert.deepEqual(letzte(x, 4).schwanz, [], 'without REC the map follows the focus away from the machine');
});

test('the take ending while the focus is on a synth gives the keys back and clears the map', async (t) => {
  const x = await takt(t);
  const u = x.spuren();
  await x.fokus({ spur_id: u[0].id });
  await x.bereich.aufnahme({ platz: 1, spur: 1, an: true }, 'andreas');
  await x.cb.aufnahmeAnstoss();
  await x.fokus({ kanal: 'erz/5' });
  assert.equal(x.tastenArm.spur(), u[0].id);
  assert.ok(letzte(x, 4).schwanz.length > 0, 'held: the pads still play the machine');
  await x.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  await x.cb.aufnahmeAnstoss();
  assert.equal(x.tastenArm.spur(), null);
  assert.deepEqual(letzte(x, 4).schwanz, []);
});

// ---------- recording: /e/pad into the takes ----------

const pad = (x, spurNr, ton, vel, beat) => { x.uhr(beat); x.bereich.ereignis('/e/pad', { quelle: 4, kanal: 10, ton: 44, vel, spur: spurNr, ton_ziel: ton, beat }); };
const tonIn = (x, sp, t) => x.noten(sp).filter((n) => n.ton === t);

test('REC ALL: pad 5 of the TAKT-16 lands in unit 5 (and pad 1 in unit 1), each at its own pitch; the focus does not matter', async (t) => {
  const x = await takt(t);
  const u = x.spuren();
  assert.equal((await x.bereich.aufnahme({ platz: 1, spur: 1, an: true, alle: true }, 'andreas')).code, 200);
  await x.fokus({ kanal: 'erz/5' });
  pad(x, u[4].nr, 60, 100, 9.0); pad(x, u[4].nr, 60, 0, 9.3);
  pad(x, u[0].nr, 60, 90, 10.0); pad(x, u[0].nr, 60, 0, 10.2);
  x.uhr(11.0); await x.bereich.aufn.ruhe();
  assert.equal(tonIn(x, 5, 60).length, 1, 'unit 5 has the pad 5 note');
  assert.equal(tonIn(x, 1, 60).length, 1, 'unit 1 has the pad 1 note');
  assert.equal(tonIn(x, 3, 60).length, 0, 'unit 3 was not hit');
  assert.equal(x.kern.gesendet.filter((g) => g.adresse === '/k/arr/note').length, 0, 'the kern played the pads already');
});

test('REC (one unit): the other pads are only heard, never recorded; the armed unit records its own pad', async (t) => {
  const x = await takt(t);
  const u = x.spuren();
  assert.equal((await x.bereich.aufnahme({ platz: 1, spur: 1, an: true }, 'andreas')).code, 200);
  const vorher = JSON.stringify(x.noten(5));
  pad(x, u[4].nr, 60, 100, 9.0); pad(x, u[4].nr, 60, 0, 9.3);
  pad(x, u[0].nr, 60, 100, 10.0); pad(x, u[0].nr, 60, 0, 10.2);
  x.uhr(11.0); await x.bereich.aufn.ruhe();
  assert.equal(JSON.stringify(x.noten(5)), vorher, 'pad 5: heard only');
  assert.equal(tonIn(x, 1, 60).length, 1, 'pad 1 on the armed unit: recorded');
});

test('an off after a focus change closes the note of the take that holds it, not another one', async (t) => {
  const x = await takt(t);
  const u = x.spuren();
  await x.bereich.aufnahme({ platz: 1, spur: 1, an: true, alle: true }, 'andreas');
  pad(x, u[4].nr, 60, 100, 9.0);
  pad(x, u[2].nr, 60, 100, 9.0);
  await x.fokus({ spur_id: u[2].id }); await x.fokus({ kanal: 'erz/5' });   // the focus wanders while both pads are held
  pad(x, u[2].nr, 60, 0, 9.5);   // the off of pad 3 only
  x.uhr(11.0); await x.bereich.aufn.ruhe();
  const n5 = tonIn(x, 5, 60), n3 = tonIn(x, 3, 60);
  assert.equal(n3.length, 1);
  assert.equal(n5.length, 1);
  assert.equal(n3[0].laenge, 0.375, 'unit 3 was closed by ITS off at 9.5: two steps, gated');
  assert.ok(n5[0].laenge > 1.5, 'unit 5 got no off: it is held to the end of the pass, not closed by the off of unit 3');
});

test('a pad hit of an unknown track or with a pitch out of range records nothing and does not throw', async (t) => {
  const x = await takt(t);
  await x.bereich.aufnahme({ platz: 1, spur: 1, an: true, alle: true }, 'andreas');
  const vorher = JSON.stringify([1, 3, 5].map((n) => x.noten(n)));
  assert.doesNotThrow(() => { pad(x, 99, 60, 100, 9.0); pad(x, 99, 60, 0, 9.2); pad(x, 17, 60, 100, 9.4); pad(x, 1, 200, 100, 9.6); pad(x, 1, 60, 300, 9.8); });
  x.uhr(11.0); await x.bereich.aufn.ruhe();
  assert.equal(JSON.stringify([1, 3, 5].map((n) => x.noten(n))), vorher);
});

test('a key off closes only key notes: a pad hit held on the same pitch in another unit stays open (and the other way round)', async (t) => {
  const x = await takt(t);
  const u = x.spuren();
  await x.bereich.aufnahme({ platz: 1, spur: 1, an: true, alle: true }, 'andreas');
  await x.fokus({ spur_id: u[0].id });
  pad(x, u[4].nr, 60, 100, 9.0);                                              // a pad hit of unit 5 at pitch 60, still held
  x.uhr(9.1); x.bereich.ereignis('/e/note', { quelle: 4, ton: 60, vel: 100, beat: 9.1 });   // a key 60 into the focused unit 1
  x.uhr(9.5); x.bereich.ereignis('/e/note', { quelle: 4, ton: 60, vel: 0, beat: 9.5 });     // the key is released
  x.uhr(11.0); await x.bereich.aufn.ruhe();
  assert.equal(tonIn(x, 1, 60).length, 1);
  assert.ok(tonIn(x, 1, 60)[0].laenge < 1, 'the key note of unit 1 was closed by its off');
  assert.ok(tonIn(x, 5, 60)[0].laenge > 1.5, 'the held pad hit of unit 5 was not closed by the key off');
  // and a pad off never closes a key note of the same pitch in its own take
  const y = await takt(t);
  const v = y.spuren();
  await y.bereich.aufnahme({ platz: 1, spur: 1, an: true }, 'andreas');
  y.uhr(9.0); y.bereich.ereignis('/e/note', { quelle: 4, ton: 60, vel: 100, beat: 9.0 });
  pad(y, v[0].nr, 60, 0, 9.3);
  y.uhr(11.0); await y.bereich.aufn.ruhe();
  assert.ok(tonIn(y, 1, 60)[0].laenge > 1.5, 'the pad off did not close the key note');
});

test('keys switched off on purpose stay off while a take is open: nothing is held, the keys do not come back', async (t) => {
  const x = await takt(t);
  const u = x.spuren();
  await x.fokus({ spur_id: u[2].id });
  assert.equal((await ruf(x.url, 'POST', '/controller/fokus/tasten', { an: false })).code, 200);
  assert.equal(x.tastenArm.spur(), null);
  await x.bereich.aufnahme({ platz: 1, spur: 3, an: true }, 'andreas');
  await x.cb.aufnahmeAnstoss();
  assert.equal(x.tastenArm.spur(), null, 'the take does not switch the keys on again');
  assert.equal((await x.lage()).j.tasten.gehalten, undefined);
});

test('a core that never answers /k/live/pads is not asked on every pass (three misses, then a pause); a core restart asks again', async (t) => {
  const x = await takt(t);
  x.kern.stumm = true;
  const warte = x.ctx.warteQuittung;
  x.ctx.warteQuittung = async (id) => (x.kern.stumm ? null : warte(id));
  await x.fokus({ spur_id: x.spuren()[0].id });
  for (let i = 0; i < 6; i++) await x.cb.anstoss();
  const n = x.pads().filter((g) => g.felder.port === 4).length;
  assert.equal(n, 3, 'asked three times, then left alone');
  x.cb.ereignis?.('/e/neustart', { generation: 9 });
  await x.cb.anstoss();
  assert.ok(x.pads().filter((g) => g.felder.port === 4).length > n, 'a restart asks again');
});

test('wiring: the real server hands the controller area the open takes and the kit notes, and tells it when a take opens or closes', () => {
  const q = fs.readFileSync(new URL('../areas/server/areas.ts', import.meta.url), 'utf8');
  assert.match(q, /haltSpuren: \(\) => maschine\.offeneSpuren\(\)/);
  assert.match(q, /kitNoten: \(kit\) => /);
  assert.match(q, /beiAufnahme: \(\) => controllerAufnahme\(\)/);
  assert.match(q, /controllerAufnahme = \(\) => \{ void controller\.aufnahmeAnstoss\(\); \}/);
  const f = fs.readFileSync(new URL('../areas/controller/sequences.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(f, /trommel: true/, 'the drum track card is not switched on (see pads.ts): it would hide the pads from the production recorder');
});
