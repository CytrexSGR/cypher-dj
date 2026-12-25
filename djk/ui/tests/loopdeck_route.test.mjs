// Loop deck M4, loop player L-P3: GET /loopdeck/stand, POST /loopdeck/start, /stopp, /szene of LoopdeckBereich by {track} and {haelfte}. The core side (send, receipts, events) is a double: every
// command is recorded and answered by the test; the live container is the real proj session of support/live_modul.mjs. The clock is a parameter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { liveAufbau } from './support/live_module.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loopdeckBereich } from '../areas/live/loopdeck.ts';

// A stand-in for http.ServerResponse as far as the routes use it: the POST routes listen for 'close' on it (to stop a long job when the connection goes) and read
// writableFinished; a real response is always an EventEmitter, so no route guards against one that is not.
function antwortAttrappe() {
  return Object.assign(new EventEmitter(), { code: 0, text: '', writableFinished: false,
    writeHead(c) { this.code = c; }, end(s) { this.text = s; this.writableFinished = true; } });
}

const SHA = 'a'.repeat(64);
const Z = (extra = {}) => ({ name: 'Loop', farbe: 3, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0, ...extra });

// the same area without any open project
const ohneContainer = (z) => loopdeckBereich(z.ctx, { ...z.zugang, offen: () => null });

// ctx: the one of the live setup, but sende/warteQuittung answer from `kern` (default: accepted, status 1) and quelle/kiGestoppt are switchable
async function aufbau(t, { deck = true, zellen = [[1, 1], [1, 3], [2, 1], [3, 8]] } = {}) {
  const z = await liveAufbau(t);
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000, ki: false, quelle: 'andreas' };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.status(kern.gesendet.find((g) => g.id === id)); },
    kiGestoppt: () => kern.ki, quelle: () => kern.quelle };
  const verteilt = [];
  ctx.verteile = (e) => verteilt.push(e);
  let wand = 5000;
  const bereich = loopdeckBereich(ctx, z.zugang, { jetzt: () => wand, frames: (sha) => (sha === SHA ? 96000 : null) });
  if (deck) {
    const spuren = z.projekt().spuren.filter((s) => s.zellen);
    await z.aendern(zellen.map(([sp, zl]) => ({ befehl: 'zelle_setzen', spur_id: spuren[sp - 1].id, index: zl, zelle: Z({ name: `c${sp}.${zl}` }) })));
  }
  const spuren = () => z.projekt().spuren.filter((s) => s.zellen);
  const uhr = (beat, bpm = 120) => bereich.ereignis('/uhr', { beat, bpm });
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...f });
  const fehl = async (f) => { try { await f(); } catch (e) { assert.fail(`threw ${e}`); } };
  const gesendet = (adresse) => kern.gesendet.filter((g) => g.adresse === adresse);
  return { ...z, bereich, kern, ctx, verteilt, spuren, uhr, zelleEv, fehl, gesendet, zeit: (ms) => { wand = ms; }, wand: () => wand };
}
const grund = (a) => a.j.grund;

test('start sends /k/arr/zelle_start with the track id and the computed beat; answers ab_beat and status', async (t) => {
  const z = await aufbau(t);
  z.uhr(10.3);   // received at wall 5000, now 5000, 120 bpm, deck grid takt: next bar after 10.3 + 0.16 is 12
  const a = await z.bereich.start({ track: 2, zelle: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j, { ok: true, ab_beat: 12, status: 1 });
  const s = z.gesendet('/k/arr/zelle_start');
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].felder, { quelle: 'andreas', spur: z.spuren()[1].id, zelle: 1, ab_beat: 12, versatz_beats: 0 });
  // raster of the request, versatz, wall clock moves on
  z.zeit(5500);
  const b = await z.bereich.start({ track: 1, zelle: 3, raster: '1/2', versatz_beats: 1.5 }, 'andreas');
  assert.equal(b.j.ab_beat, 11.5, '10.3 + 1 beat (500 ms) + lead 0.16 -> next half beat');
  assert.deepEqual(z.gesendet('/k/arr/zelle_start')[1].felder, { quelle: 'andreas', spur: z.spuren()[0].id, zelle: 3, ab_beat: 11.5, versatz_beats: 1.5 });
});

test('empty cell is 409 zelle_leer and nothing is sent; an empty half sends nothing; no clock is refused', async (t) => {
  const z = await aufbau(t);
  z.uhr(10);
  const a = await z.bereich.start({ track: 4, zelle: 5 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, grund(a)], [409, false, 'zelle_leer']);
  assert.equal(z.kern.gesendet.length, 0);
  const b = await z.bereich.start({ track: 5, zelle: 1 }, 'andreas');   // half 2 of the player is there and empty
  assert.deepEqual([b.code, grund(b)], [409, 'zelle_leer']);
  for (const f of [() => z.bereich.stopp({ haelfte: 2}, 'andreas'), () => z.bereich.szene({ haelfte: 2, zeile: 1 }, 'andreas')]) assert.equal((await f()).code, 200);
  assert.equal(z.kern.gesendet.length, 0);
  const z2 = await aufbau(t);   // no /uhr yet
  const c = await z2.bereich.start({ track: 1, zelle: 1 }, 'andreas');
  assert.deepEqual([c.code, grund(c)], [409, 'keine_uhr']);
  z2.uhr(10, 0);   // bpm 0 is no clock either
  assert.equal(grund(await z2.bereich.stopp({ haelfte: 1}, 'andreas')), 'keine_uhr');
  assert.equal(z2.kern.gesendet.length, 0);
});

test('a refusal of the core (status 6) is 409 with the core reason', async (t) => {
  const z = await aufbau(t);
  z.uhr(10);
  z.kern.status = () => ({ status: 6, grund: 'nicht_geladen' });
  const a = await z.bereich.start({ track: 1, zelle: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, grund(a)], [409, false, 'nicht_geladen']);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 1, 'it was sent, the core refused');
  z.kern.status = () => null;   // no receipt at all
  assert.equal(grund(await z.bereich.start({ track: 1, zelle: 1 }, 'andreas')), 'kein_kern');
});

test('stopp without spur sends one stop per track that has a cell, with one beat; with spur one', async (t) => {
  const z = await aufbau(t);
  z.uhr(10.3);
  const a = await z.bereich.stopp({ haelfte: 1}, 'andreas');
  assert.deepEqual(a.j, { ok: true, ab_beat: 12 });
  const s = z.gesendet('/k/arr/zelle_stopp');
  assert.equal(s.length, 3, 'track 4 has no cell: unknown to the launcher, nothing is sent');
  assert.deepEqual(s.map((x) => x.felder.spur), z.spuren().slice(0, 3).map((x) => x.id));
  assert.deepEqual([...new Set(s.map((x) => x.felder.ab_beat))], [12]);
  const b = await z.bereich.stopp({ track: 3 }, 'andreas');
  assert.equal(b.code, 200);
  assert.deepEqual(z.gesendet('/k/arr/zelle_stopp').slice(3).map((x) => x.felder.spur), [z.spuren()[2].id]);
});

test('a loop that plays on a track whose last cell is gone is stopped by its track, by stop all and by a scene row', async (t) => {
  const z = await aufbau(t);   // track 4 has no cell: a set without a cell on it was loaded while its loop played
  z.uhr(10.3);
  z.zelleEv(4, { zelle: 2, verwaist: 1, ab_beat: 8 });
  const four = z.spuren()[3].id, stops = () => z.gesendet('/k/arr/zelle_stopp').map((x) => x.felder.spur);
  assert.deepEqual((await z.bereich.stopp({ track: 4 }, 'andreas')).j, { ok: true, ab_beat: 12 });
  assert.deepEqual(stops(), [four]);
  await z.bereich.stopp({ haelfte: 1 }, 'andreas');
  assert.deepEqual(stops().slice(1), z.spuren().slice(0, 4).map((x) => x.id));
  const row = await z.bereich.szene({ haelfte: 1, zeile: 1 }, 'andreas');
  assert.deepEqual([row.j.gestartet, row.j.gestoppt], [[1, 2], [3, 4]]);
  z.zelleEv(4, { zelle: 0 });   // the core: silent again
  await z.bereich.stopp({ track: 4 }, 'andreas');
  assert.equal(stops().length, 1 + 4 + 2, 'nothing plays there any more: nothing is sent');
});

test('szene mixes starts and stops with one beat (filled cell starts, empty stops, a track without cells gets nothing)', async (t) => {
  const z = await aufbau(t);   // row 1: tracks 1, 2 have a cell; row 3: track 1; row 8: track 3
  z.uhr(10.3);
  const a = await z.bereich.szene({ haelfte: 1, zeile: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j, { ok: true, ab_beat: 12, gestartet: [1, 2], gestoppt: [3] });
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 2);
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 1);
  const beats = z.kern.gesendet.map((g) => g.felder.ab_beat);
  assert.deepEqual([...new Set(beats)], [12]);
  assert.deepEqual(z.gesendet('/k/arr/zelle_start').map((g) => [g.felder.spur, g.felder.zelle]), [[z.spuren()[0].id, 1], [z.spuren()[1].id, 1]]);
  // every refusal answers 409; the three tracks with cells were sent
  z.kern.status = () => ({ status: 6, grund: 'nicht_geladen' });
  const b = await z.bereich.szene({ haelfte: 1, zeile: 8 }, 'andreas');
  assert.deepEqual([b.code, grund(b)], [409, 'nicht_geladen']);
  assert.equal(z.kern.gesendet.length, 6);
});

test('/zustand/zelle events update stand and emit one SSE each; an unchanged repeat emits none', async (t) => {
  const z = await aufbau(t);
  z.uhr(10);
  z.zelleEv(2, { zelle: 1, ab_beat: 8, versatz_beats: 0.5, wartend: 3, wartend_ab: 12 });
  assert.equal(z.verteilt.length, 1);
  assert.deepEqual(z.verteilt[0], { a: 'loopdeck', f: { track: 2, lauf: { zelle: 1, verwaist: false, ab_beat: 8, versatz_beats: 0.5,
    wartend: { zelle: 3, ab_beat: 12 }, zuletzt: 1 } } });
  z.zelleEv(2, { zelle: 1, ab_beat: 8, versatz_beats: 0.5, wartend: 3, wartend_ab: 12 });
  assert.equal(z.verteilt.length, 1, 'the 2 Hz repeat is no event');
  z.zelleEv(2, { zelle: 3, ab_beat: 12, verwaist: 1 });
  z.zelleEv(2, { zelle: 0, wartend: 0, wartend_ab: 16 });   // silent, a stop is pending
  assert.equal(z.verteilt.length, 3);
  const st = (await z.bereich.stand()).j;
  const sp = st.player.tracks[1];
  assert.deepEqual(sp.lauf, { zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: { zelle: null, ab_beat: 16 }, zuletzt: 3 });
  assert.deepEqual(st.player.tracks[0].lauf, { zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });
  // an event for an id that is no deck track updates the mirror but sends nothing
  z.bereich.ereignis('/zustand/zelle', { spur: 'nope', zelle: 1, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  assert.equal(z.verteilt.length, 3);
});

test('stand: track shape, cells with frames, null for a free place, beat and bpm from the clock', async (t) => {
  const z = await aufbau(t);
  z.uhr(10);
  z.zeit(5500);   // half a second after the /uhr: one beat further
  const st = (await z.bereich.stand()).j;
  assert.equal(st.beat, 11); assert.equal(st.bpm, 120);
  const gruppe = z.projekt().loopplayer;
  assert.deepEqual([st.player.group_id, st.player.place, st.player.raster, st.player.tracks.map((x) => x.track)], [gruppe, z.projekt().plaetze.length, 'takt', [1, 2, 3, 4, 5, 6, 7, 8]]);
  assert.deepEqual(st.player.tracks.map((x) => x.spur_id), z.spuren().map((x) => x.id));
  assert.deepEqual(Object.keys(st), ['player', 'beat', 'bpm'], 'no halves in the shape of the former decks');
  const d = st.player.tracks[0];
  assert.deepEqual(Object.keys(d), ['spur_id', 'nr', 'name', 'fader_db', 'mute', 'filter', 'eq', 'kill', 'fx', 'send', 'zellen', 'lauf', 'effekt', 'track']);
  assert.equal(d.zellen.length, 8);
  assert.equal(d.zellen[0].frames, 96000);
  assert.equal(d.zellen[0].name, 'c1.1');
  assert.equal(d.zellen[1], null);
  const k = (await ohneContainer(z).stand()).j;
  assert.deepEqual([k.player, k.beat, k.bpm], [null, null, null]);
});

test('core restart (new generation) clears the mirror and zuletzt; the same generation does not', async (t) => {
  const z = await aufbau(t);
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  z.zelleEv(1, { zelle: 2 });
  z.bereich.ereignis('/e/neustart', { generation: 1 });
  assert.equal((await z.bereich.stand()).j.player.tracks[0].lauf.zelle, 2, 'same generation keeps it');
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  assert.deepEqual((await z.bereich.stand()).j.player.tracks[0].lauf, { zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });
});

test('cypher under Stop Cypher is refused 409 ki_gestoppt before anything is sent; andreas is not', async (t) => {
  const z = await aufbau(t);
  z.uhr(10);
  z.kern.ki = true;
  for (const f of [(q) => z.bereich.start({ track: 1, zelle: 1 }, q), (q) => z.bereich.stopp({ haelfte: 1}, q), (q) => z.bereich.szene({ haelfte: 1, zeile: 1 }, q)]) {
    const a = await f('cypher');
    assert.deepEqual([a.code, a.j.ok, grund(a)], [409, false, 'ki_gestoppt']);
  }
  assert.equal(z.kern.gesendet.length, 0);
  assert.equal((await z.bereich.start({ track: 1, zelle: 1 }, 'andreas')).code, 200);
});

test('no live container: nothing is created by any route; bad arguments are 400', async (t) => {
  const z = await aufbau(t, { deck: false });
  const leer = ohneContainer(z);
  leer.ereignis('/uhr', { beat: 10, bpm: 120 });
  const vorher = JSON.stringify(z.projekt());
  for (const f of [() => leer.start({ track: 1, zelle: 1 }, 'andreas'), () => leer.stopp({ track: 1 }, 'andreas'),
    () => leer.szene({ zeile: 1 }, 'andreas')]) assert.equal(grund(await f()), 'kein_loopdeck');
  assert.equal(JSON.stringify(z.projekt()), vorher, 'the project is untouched');
  assert.equal(z.kern.gesendet.length, 0);
  const y = await aufbau(t);
  y.uhr(10);
  const bad = [[{ track: 9, zelle: 1 }], [{ track: 0, zelle: 1 }], [{ track: 1, zelle: 9 }], [{ track: 1, zelle: 1, versatz_beats: -1 }],
    [{ track: 1, zelle: 1, raster: 'x' }], [{ track: 1.5, zelle: 1 }]];
  for (const [d] of bad) { const a = await y.bereich.start(d, 'andreas'); assert.deepEqual([a.code, grund(a)], [400, 'argument_ungueltig'], JSON.stringify(d)); }
  assert.equal((await y.bereich.start({ track: 1, zelle: 1, x: 1 }, 'andreas')).code, 400);
  assert.equal(grund(await y.bereich.szene({ haelfte: 1, zeile: 0 }, 'andreas')), 'argument_ungueltig');
  assert.equal(y.kern.gesendet.length, 0);
});

test('HTTP: the routes answer JSON with the same bodies', async (t) => {
  const z = await aufbau(t);
  z.uhr(10.3);
  const routen = z.bereich.routen();
  assert.deepEqual(routen.map((r) => `${r.methode} ${r.pfad}`), ['GET /loopdeck/stand', 'POST /loopdeck/start', 'POST /loopdeck/sprung', 'POST /loopdeck/tausch', 'POST /loopdeck/stopp', 'POST /loopdeck/szene',
    'POST /loopdeck/laden', 'POST /loopdeck/zelle', 'POST /loopdeck/bewegen', 'POST /loopdeck/raster', 'POST /loopdeck/spur', 'POST /loopdeck/effekt', 'GET /loopdeck/effekte', 'POST /loopdeck/leeren', 'POST /loopdeck/mitschnitt', 'POST /loopdeck/mitschnitt_ende', 'GET /loopdeck/mitschnitt']);
  assert.ok(routen.filter((r) => r.methode === 'POST').every((r) => r.schutz === 'fremdePost'));
  const ruf = async (r, body) => {
    const q = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    const aus = antwortAttrappe();
    await r.handler(q, aus, new URL('http://x/'));
    return { code: aus.code, j: JSON.parse(aus.text) };
  };
  const a = await ruf(routen[1], { track: 1, zelle: 1 });
  assert.deepEqual([a.code, a.j], [200, { ok: true, ab_beat: 12, status: 1 }]);
  const b = await ruf(routen[1], { track: 4, zelle: 1 });
  assert.deepEqual([b.code, b.j.ok, b.j.grund, typeof b.j.text], [409, false, 'zelle_leer', 'string']);
  assert.equal((await ruf(routen[0])).j.player.tracks[0].track, 1);
});

// ---- review fixes (loop deck M4/M5 fixes) ----------------------------------------------------------------------------------------------------

test('a cell that is not decoded yet is zelle_laedt: not sent by start; a scene stops its track instead of starting it', async (t) => {
  const z = await aufbau(t);   // row 1: tracks 1, 2 have a cell with a known length
  const fremd = 'b'.repeat(64);   // the decode bookkeeping does not know this one
  await z.aendern([{ befehl: 'zelle_setzen', spur_id: z.spuren()[1].id, index: 1, zelle: Z({ name: 'loading', sha256: fremd }) }]);
  z.uhr(10.3);
  const a = await z.bereich.start({ track: 2, zelle: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, grund(a), a.j.text], [409, false, 'zelle_laedt', 'That cell is still loading.']);
  assert.equal(z.kern.gesendet.length, 0, 'nothing went to the core');
  const b = await z.bereich.szene({ haelfte: 1, zeile: 1 }, 'andreas');
  assert.deepEqual(b.j, { ok: true, ab_beat: 12, gestartet: [1], gestoppt: [2, 3], laedt: [2] });
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 1);
});

test('szene and stopp: one refused track is listed in abgelehnt (200); only when no track went out it is 409', async (t) => {
  const z = await aufbau(t);
  z.uhr(10.3);
  const nein = z.spuren()[1].id;
  z.kern.status = (g) => (g.felder.spur === nein ? { status: 6, grund: 'nicht_geladen' } : { status: 1, grund: '' });
  const a = await z.bereich.szene({ haelfte: 1, zeile: 1 }, 'andreas');
  assert.deepEqual(a.j, { ok: true, ab_beat: 12, gestartet: [1], gestoppt: [3], abgelehnt: [{ track: 2, grund: 'nicht_geladen' }] });
  const b = await z.bereich.stopp({ haelfte: 1}, 'andreas');
  assert.deepEqual([b.code, b.j.ok, b.j.abgelehnt], [200, true, [{ track: 2, grund: 'nicht_geladen' }]]);
  const c = await z.bereich.stopp({ track: 2 }, 'andreas');
  assert.deepEqual([c.code, grund(c)], [409, 'nicht_geladen']);
});

test('a new core generation forgets the clock and tells the page that every track has nothing playing (lauf null)', async (t) => {
  const z = await aufbau(t);
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  z.uhr(10);
  z.zelleEv(1, { zelle: 2 });
  z.zelleEv(3, { zelle: 1 });
  z.verteilt.length = 0;
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  assert.deepEqual(z.verteilt.map((e) => [e.a, e.f.track, e.f.lauf]), [['loopdeck', 1, null], ['loopdeck', 3, null]]);
  assert.equal((await z.bereich.stand()).j.beat, null, 'the old clock is gone');
  const a = await z.bereich.start({ track: 1, zelle: 1 }, 'andreas');
  assert.deepEqual([a.code, grund(a)], [409, 'keine_uhr']);
});

// channel strip MZ1: eq and kill through POST /loopdeck/spur and the stand
test('spur eq and kill: 200, the core got the EQ rows (kill as -200), stand keeps the knob value; bad types are 400', async (t) => {
  const z = await aufbau(t);
  const reihe = (pfad) => z.protokoll.gesendet.filter((g) => g.adresse === '/k/teil' && g.felder.pfad === pfad).map((g) => g.felder.nach);
  const nr = z.spuren()[0].nr;
  const a = await z.bereich.spurAendern({ track: 1, eq: { mitte: -6 } }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j, { ok: true });
  assert.deepEqual(reihe(`spur/${nr}/eq/mitte`).at(-1), -6);
  const b = await z.bereich.spurAendern({ track: 1, eq: { hoch: 3 }, kill: { hoch: true } }, 'andreas');
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.deepEqual(reihe(`spur/${nr}/eq/hoch`).at(-1), -200);
  const d = (await z.bereich.stand()).j.player.tracks[0];
  assert.deepEqual([d.eq, d.kill], [{ tief: 0, mitte: -6, hoch: 3 }, { tief: false, mitte: false, hoch: true }]);
  const c = await z.bereich.spurAendern({ track: 1, kill: { hoch: false } }, 'andreas');
  assert.equal(c.code, 200);
  assert.equal(reihe(`spur/${nr}/eq/hoch`).at(-1), 3, 'kill off returns the knob value');
  for (const bad of [{ eq: { mitte: 'x' } }, { eq: 5 }, { kill: { tief: 1 } }, { kill: { tief: 'true' } }, { eq: { mitte: 99 } }, { eq: { bass: 0 } }, { kill: [] }]) {
    const r = await z.bereich.spurAendern({ track: 1, ...bad }, 'andreas');
    assert.equal(r.code, 400, JSON.stringify(bad) + JSON.stringify(r.j));
    assert.equal(r.j.grund, 'argument_ungueltig');
  }
});

// lane strip: FX 1 2 3 through POST /loopdeck/spur, the translator rows and the stand
test('spur fx: 200, one undo step, the core got spur/<n>/fx/<u> 0/1, stand shows three booleans; bad input is 400', async (t) => {
  const z = await aufbau(t);
  const reihe = (pfad) => z.protokoll.gesendet.filter((g) => g.adresse === '/k/teil' && g.felder.pfad === pfad).map((g) => g.felder.nach);
  const nr = z.spuren()[0].nr;
  const s0 = (await z.bereich.stand()).j.player.tracks[0];
  assert.deepEqual(s0.fx, { 1: false, 2: false, 3: false });
  const rev = z.projekt().rev;
  const a = await z.bereich.spurAendern({ track: 1, fx: { 1: true, 3: true } }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j, { ok: true });
  assert.equal(z.projekt().rev, rev + 1, 'one undo step');
  assert.deepEqual([reihe(`spur/${nr}/fx/1`).at(-1), reihe(`spur/${nr}/fx/2`).at(-1), reihe(`spur/${nr}/fx/3`).at(-1)], [1, 0, 1]);
  assert.deepEqual((await z.bereich.stand()).j.player.tracks[0].fx, { 1: true, 2: false, 3: true });
  assert.deepEqual(z.projekt().spuren.find((x) => x.nr === nr).fx, { 1: true, 3: true }, 'stored sparse, true only');
  const b = await z.bereich.spurAendern({ track: 1, fx: { 1: false, 3: false } }, 'andreas');
  assert.equal(b.code, 200);
  assert.deepEqual([reihe(`spur/${nr}/fx/1`).at(-1), reihe(`spur/${nr}/fx/3`).at(-1)], [0, 0]);
  assert.ok(z.projekt().spuren.find((x) => x.nr === nr).fx === undefined, 'all off removes the field');
  for (const bad of [{ fx: { 1: 1 } }, { fx: { 4: true } }, { fx: { 2: 'true' } }, { fx: [] }, { fx: {} }, { fx: 5 }]) {
    const r = await z.bereich.spurAendern({ track: 1, ...bad }, 'andreas');
    assert.equal(r.code, 400, JSON.stringify(bad) + JSON.stringify(r.j));
    assert.equal(r.j.grund, 'argument_ungueltig');
  }
});

// channel strip MZ2: send through POST /loopdeck/spur
test('spur send: 200, the core got spur/<n>/send/<r> for the new return, stand shows it; eight production returns give 409 kein_platz', async (t) => {
  const z = await aufbau(t);
  const teile = (re) => z.protokoll.gesendet.filter((g) => g.adresse === '/k/teil' && re.test(g.felder.pfad));
  const nr = z.spuren()[0].nr;
  const rev = z.projekt().rev;
  const a = await z.bereich.spurAendern({ track: 1, send: { hall: -6 } }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(z.projekt().rev, rev + 1, 'one undo step');
  const r = z.projekt().returns.find((x) => x.loopdeck?.art === 'hall');
  assert.deepEqual(teile(new RegExp(`^spur/${nr}/send/${r.nr}$`)).at(-1).felder.nach, -6);
  const d = (await z.bereich.stand()).j.player.tracks;
  assert.deepEqual([d[0].send, d[1].send], [{ hall: -6, delay: -200 }, { hall: -200, delay: -200 }]);
  for (const bad of [{ send: { hall: 1 } }, { send: { hall: -201 } }, { send: { hall: 'x' } }, { send: { chorus: -6 } }, { send: {} }, { send: 5 }]) {
    const x = await z.bereich.spurAendern({ track: 1, ...bad }, 'andreas');
    assert.equal(x.code, 400, JSON.stringify(bad) + JSON.stringify(x.j));
  }
  // send together with eq and a fader: one request, one undo step
  const rev2 = z.projekt().rev;
  assert.equal((await z.bereich.spurAendern({ track: 2, fader_db: -3, eq: { tief: -2 }, send: { hall: -9 } }, 'andreas')).code, 200);
  assert.equal(z.projekt().rev, rev2 + 1);
  // fill the returns with production returns: a new delay return is refused
  await z.aendern(Array.from({ length: 7 }, () => ({ befehl: 'return_neu' })));   // MAX_RETURNS is 8 since the container core
  assert.equal(z.projekt().returns.length, 8);
  const full = await z.bereich.spurAendern({ track: 1, send: { delay: -6 } }, 'andreas');
  assert.deepEqual([full.code, full.j.ok, full.j.grund], [409, false, 'kein_platz']);
  assert.match(full.j.text, /returns/);
  assert.equal(z.projekt().returns.length, 8, 'nothing changed');
});

// channel strip MZ3: the effect slot through POST /loopdeck/effekt and GET /loopdeck/effekte, with a temp graph folder (fx-remix, fx-crunch of the demos, fx-delay-sync)
const DEMOS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'instruments', 'modular_dsp', 'demos');
function graphOrdner(t, namen = ['fx-remix', 'fx-crunch', 'fx-delay-sync']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldfx-'));
  for (const n of namen) fs.copyFileSync(path.join(DEMOS, `${n}.json`), path.join(dir, `${n}.json`));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = dir;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
const effektRoute = (z, pfad) => z.bereich.routen().find((r) => r.pfad === pfad);
const rufRoute = async (r, body) => {
  const q = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  const aus = antwortAttrappe();
  await r.handler(q, aus, new URL('http://x/'));
  return { code: aus.code, j: JSON.parse(aus.text) };
};

test('GET /loopdeck/effekte lists the qualifying graphs by their names (remix, crunch first, not the wet-only delay); fx-crunch latency from the real file is within the limit', async (t) => {
  const ordner = graphOrdner(t);
  fs.mkdirSync(path.join(ordner, 'panels'));
  fs.copyFileSync(path.join(DEMOS, '..', 'paneele', 'fx-remix.json'), path.join(ordner, 'panels', 'fx-remix.json'));   // fx-crunch has no panel here: its file name without fx-
  const z = await aufbau(t);
  const a = await rufRoute(effektRoute(z, '/loopdeck/effekte'));
  assert.equal(a.code, 200);
  assert.deepEqual(a.j.graphen.map((g) => [g.name, g.kurz]), [['fx-remix', 'Remix'], ['fx-crunch', 'crunch']]);
  const crunch = a.j.graphen.find((g) => g.name === 'fx-crunch');
  console.log(`fx-crunch latency reported by the listing: ${crunch.latenz} samples`);
  assert.ok(crunch.latenz <= 64);
  assert.equal(effektRoute(z, '/loopdeck/effekte').methode, 'GET');
});

test('POST /loopdeck/effekt: set, replace, switch off, remove; stand carries effekt; bad graph 400 graph_unbekannt; bad bodies 400', async (t) => {
  graphOrdner(t);
  const z = await aufbau(t);
  const r = effektRoute(z, '/loopdeck/effekt');
  assert.equal(r.methode, 'POST');
  assert.equal(r.schutz, 'fremdePost');
  const stand = async () => (await z.bereich.stand()).j.player.tracks;
  assert.equal((await stand())[0].effekt, null);
  const rev = z.projekt().rev;
  const a = await rufRoute(r, { track: 1, graph: 'fx-crunch' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(z.projekt().rev, rev + 1, 'one undo step');
  assert.deepEqual([a.j.ok, a.j.effekt.graph, a.j.effekt.an, typeof a.j.effekt.id], [true, 'fx-crunch', true, 'string']);
  assert.deepEqual((await stand())[0].effekt, a.j.effekt);
  assert.equal((await stand())[1].effekt, null);
  const b = await rufRoute(r, { track: 1, graph: 'fx-remix' });
  assert.deepEqual([b.code, b.j.effekt.graph, b.j.effekt.id === a.j.effekt.id], [200, 'fx-remix', false], 'replaced: a new stage in the same place');
  assert.equal(z.projekt().spuren.find((s) => s.nr === z.spuren()[0].nr).inserts.length, 1);
  const rev2 = z.projekt().rev;
  const c = await rufRoute(r, { track: 1, an: false });
  assert.deepEqual([c.code, c.j.effekt.an, c.j.effekt.graph], [200, false, 'fx-remix']);
  assert.equal(z.projekt().rev, rev2 + 1);
  assert.equal((await stand())[0].effekt.an, false);
  const d = await rufRoute(r, { track: 1, graph: '' });
  assert.deepEqual([d.code, d.j], [200, { ok: true, effekt: null }]);
  assert.equal((await stand())[0].effekt, null);
  // refusals
  const e = await rufRoute(r, { track: 1, graph: 'fx-delay-sync' });
  assert.deepEqual([e.code, e.j.ok, e.j.grund], [400, false, 'graph_unbekannt']);
  assert.equal((await rufRoute(r, { track: 1, graph: 'nope' })).j.grund, 'graph_unbekannt');
  assert.equal((await rufRoute(r, { track: 1, an: true })).j.grund, 'argument_ungueltig', 'no effect on this track');
  for (const bad of [{ track: 1 }, { track: 1, graph: 'fx-crunch', an: true }, { track: 1, graph: 5 }, { track: 1, an: 1 }, { track: 0, graph: '' }, { track: 9, graph: '' }, { track: 1, graph: '', x: 1 }]) {
    const x = await rufRoute(r, bad);
    assert.equal(x.code, 400, JSON.stringify(bad) + JSON.stringify(x.j));
    assert.ok(['argument_ungueltig', 'argument_unbekannt'].includes(x.j.grund), JSON.stringify(x.j));
  }
});

test('POST /loopdeck/effekt: a full Cypher Modular pool is 409 kein_platz; a track at a full chain too', async (t) => {
  graphOrdner(t);
  const z = await aufbau(t);
  const r = effektRoute(z, '/loopdeck/effekt');
  const prod = [];
  for (let i = 0; i < 16; i++) prod.push({ befehl: 'spur_neu', art: 'audio', name: `P${i}` });
  await z.aendern(prod);
  await z.aendern(z.projekt().spuren.filter((s) => s.name.startsWith('P') && !s.zellen).map((s) => ({ befehl: 'insert_setzen', strang_id: s.id, pos: 0, art: 'bk', graph: 'fx-crunch' })));
  const a = await rufRoute(r, { track: 1, graph: 'fx-crunch' });
  assert.deepEqual([a.code, a.j.ok, a.j.grund, a.j.text], [409, false, 'kein_platz', 'All 16 Cypher Modular effect stages are in use.']);
  const id = z.spuren()[1].id;
  await z.aendern([0, 1, 2, 3, 4].map((i) => ({ befehl: 'insert_setzen', strang_id: id, pos: i, art: i < 3 ? 'komp' : 'eq' })));
  const b = await rufRoute(r, { track: 2, graph: 'fx-crunch' });
  assert.deepEqual([b.code, b.j.grund], [409, 'kein_platz']);
});

// ---- session view M4: the row and track launch helpers shared with the session area ----------------------------------------------------------------------
// two halves: tracks 1 to 4 as `aufbau` makes them, tracks 5 to 8 get a cell in row 1 on its tracks 1 and 4 and a hold slot in row 1 on track 2
async function zweiDecks(t) {
  const z = await aufbau(t);
  const alle = z.spuren();
  await z.aendern([
    { befehl: 'zelle_setzen', spur_id: alle[4].id, index: 1, zelle: Z({ name: 'd2.1' }) },
    { befehl: 'zelle_setzen', spur_id: alle[7].id, index: 1, zelle: Z({ name: 'd2.4' }) },
    { befehl: 'zelle_halten', spur_id: alle[5].id, index: 1, an: true },
    { befehl: 'zelle_setzen', spur_id: alle[6].id, index: 2, zelle: Z({ name: 'd2.3' }) },
  ]);
  return z;
}

test('spalten lists the 8 deck tracks in deck and track order', async (t) => {
  const z = await zweiDecks(t);
  const sp = z.bereich.spalten(z.projekt());
  assert.deepEqual(sp.map((x) => x.track), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(sp.map((x) => x.spur.id), z.spuren().map((s) => s.id));
  assert.equal(sp[0].lauf.zelle, null);
});

test('zeileStarten over 8 tracks sends 8 commands with one ab_beat', async (t) => {
  const z = await zweiDecks(t);
  z.uhr(10.3);
  const r = await z.bereich.zeileStarten(z.spuren(), 1, 12, 'andreas');
  const id = (...i) => i.map((n) => z.spuren()[n].id);
  assert.deepEqual(r.gestartet, id(0, 1, 4, 7));
  assert.deepEqual(r.gestoppt, id(2, 6), 'tracks that hold cells in other rows stop; track 4 of deck 1 has no cell at all and gets nothing');
  assert.deepEqual(r.gehalten, id(5));
  assert.deepEqual(r.abgelehnt, []);
  assert.equal(z.kern.gesendet.length, 6, '4 starts and 2 stops: the hold slot and the cell-less track send nothing');
  assert.deepEqual([...new Set(z.kern.gesendet.map((g) => g.felder.ab_beat))], [12]);
});

test('a halten slot sends nothing and is listed in gehalten', async (t) => {
  const z = await zweiDecks(t);
  z.uhr(10);
  const r = await z.bereich.zeileStarten(z.bereich.spalten(z.projekt()).map((x) => x.spur), 1, 12, 'andreas');
  const id = z.spuren()[5].id;
  assert.deepEqual(r.gehalten, [id]);
  assert.ok(!z.kern.gesendet.some((g) => g.felder.spur === id));
  assert.ok(!r.gestartet.includes(id) && !r.gestoppt.includes(id));
});

test('beimLauf fires once per mirror change and not for an unchanged repeat; a new core generation reports null', async (t) => {
  const z = await aufbau(t);
  const f = [];
  z.bereich.beimLauf((id, lauf) => f.push([id, lauf]));
  z.zelleEv(1, { zelle: 1, ab_beat: 8 });
  z.zelleEv(1, { zelle: 1, ab_beat: 8 });
  assert.equal(f.length, 1);
  assert.equal(f[0][0], z.spuren()[0].id);
  assert.equal(f[0][1].zelle, 1);
  z.zelleEv(1, { zelle: 3, ab_beat: 16 });
  assert.equal(f.length, 2);
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  assert.deepEqual(f.at(-1), [z.spuren()[0].id, null]);
});

test('spurStarten and spurStoppen send one command each at the given grid point; zielBeat is the clock rounded to the raster', async (t) => {
  const z = await aufbau(t);
  z.uhr(10.3);
  assert.equal(z.bereich.zielBeat('takt'), 12);
  const s = z.spuren()[0];
  const a = await z.bereich.spurStarten(s, 3, '1/2', 'cypher');
  assert.equal(a.ab_beat, 10.5);
  assert.deepEqual(z.gesendet('/k/arr/zelle_start')[0].felder, { quelle: 'cypher', spur: s.id, zelle: 3, ab_beat: 10.5, versatz_beats: 0 });
  await assert.rejects(() => z.bereich.spurStarten(s, 5, 'takt', 'andreas'), (e) => e.grund === 'zelle_leer');
  const r = await z.bereich.spurStoppen(z.spuren(), 12, 'andreas');
  assert.deepEqual(r.gestoppt, z.spuren().slice(0, 3).map((x) => x.id), 'track 4 has no cell: nothing is sent');
  assert.deepEqual(z.gesendet('/k/arr/zelle_stopp').map((g) => g.felder.ab_beat), [12, 12, 12]);
});

test('POST /loopdeck/szene with haelfte 1 touches only the 4 tracks of that half (D5)', async (t) => {
  const z = await zweiDecks(t);
  z.uhr(10.3);
  const a = await z.bereich.szene({ haelfte: 1, zeile: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const eigene = new Set(z.spuren().slice(0, 4).map((s) => s.id));
  assert.ok(z.kern.gesendet.length > 0);
  for (const g of z.kern.gesendet) assert.ok(eigene.has(g.felder.spur), `${g.adresse} went to ${g.felder.spur}`);
  assert.deepEqual(a.j, { ok: true, ab_beat: 12, gestartet: [1, 2], gestoppt: [3] });
});

test('POST /loopdeck/szene reports a halten slot of that deck in gehalten and sends nothing to it', async (t) => {
  const z = await zweiDecks(t);
  z.uhr(10.3);
  const a = await z.bereich.szene({ haelfte: 2, zeile: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const id = z.spuren()[5].id;
  assert.deepEqual(a.j.gehalten, [6], 'the second track of the half is track 6');
  assert.ok(!z.kern.gesendet.some((g) => g.felder.spur === id));
  const b = await z.bereich.szene({ haelfte: 1, zeile: 1 }, 'andreas');
  assert.equal(b.j.gehalten, undefined, 'a deck without a hold slot adds no gehalten');
});

test('a scene pressed while cells are still decoding waits for them: every track of the row starts together', async (t) => {
  const z = await aufbau(t);
  const spaet = 'c'.repeat(64);
  await z.aendern([{ befehl: 'zelle_setzen', spur_id: z.spuren()[1].id, index: 1, zelle: Z({ name: 'late', sha256: spaet }) }]);
  let fertig = false;
  const bereich = loopdeckBereich(z.ctx, z.zugang, { jetzt: () => 5000, frames: (sha) => (sha === SHA || fertig ? 96000 : null) });
  bereich.ereignis('/uhr', { beat: 10.3, bpm: 120 });
  setTimeout(() => { fertig = true; }, 150);
  const a = await bereich.szene({ haelfte: 1, zeile: 1 }, 'andreas');
  assert.deepEqual(a.j, { ok: true, ab_beat: 12, gestartet: [1, 2], gestoppt: [3] });
});
