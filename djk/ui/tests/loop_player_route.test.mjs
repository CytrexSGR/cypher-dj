// The loop player routes (L-P3): a track is addressed as {track: 1..8}, a half as {haelfte: 1|2}; any other address field is unknown.
// Real live project of the proj session; the core (sends, receipts) is a double, no studio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { ldAufbau, schreibeLoop } from './support/loopdeck_write.mjs';
import { loopdeckBereich } from '../areas/live/loopdeck.ts';
import { loopsetsBereich } from '../areas/live/loopsets.ts';
import { sessionBereich } from '../areas/live/session.ts';
import { pultPlaceIds, pultPlaceNumbers, pultFencedLoopTracks, pultFencedLoopCells } from '../../contract/pult.ts';

const DEMOS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'instruments', 'modular_dsp', 'demos');
const TRACKS = Array.from({ length: pultFencedLoopTracks }, (_, i) => i + 1);

// one page-server request through the route handler, as a client sends it
async function request(areas, methode, pfad, body) {
  const route = areas.flatMap((a) => a.routen()).find((r) => r.methode === methode && r.pfad === pfad);
  assert.ok(route, `${methode} ${pfad}`);
  const q = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  const res = Object.assign(new EventEmitter(), { code: 0, text: '', writableFinished: false, writeHead(c) { this.code = c; }, end(s) { this.text = s; this.writableFinished = true; } });
  await route.handler(q, res, new URL(`http://x${pfad}`));
  return { code: res.code, j: JSON.parse(res.text) };
}

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'lpfx-'));
  for (const n of ['fx-remix', 'fx-crunch']) fs.copyFileSync(path.join(DEMOS, `${n}.json`), path.join(dir, `${n}.json`));
  const before = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = dir;
  t.after(() => { if (before === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = before; fs.rmSync(dir, { recursive: true, force: true }); });
  const z = await ldAufbau(t);
  const core = { sent: [], id: 1000 };
  const events = [];
  const ctx = { ...z.ctx, verteile: (e) => events.push(e), kiGestoppt: () => false, quelle: () => 'andreas',
    sende(adresse, felder) { const id = ++core.id; core.sent.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; } };
  const area = loopdeckBereich(ctx, z.zugang, { jetzt: () => 5000, frames: () => 96000, loopOrdner: () => z.loops, liveOeffnen: async () => ({ code: 200, j: {} }) });
  const store = path.join(z.tmp, 'loopsets');
  const sets = loopsetsBereich(ctx, z.zugang, { ordner: () => store, loopdeck: area });
  const session = sessionBereich(ctx, z.zugang, area);
  area.ereignis('/uhr', { beat: 10.3, bpm: 120 });
  schreibeLoop(z.loops, 'groove', 4);
  schreibeLoop(z.loops, 'long', 8);
  const post = (pfad, body) => request([area, sets, session], 'POST', pfad, body);
  const get = (pfad) => request([area, sets, session], 'GET', pfad);
  const ids = () => z.spuren().map((s) => s.id);
  const playing = (track, f) => area.ereignis('/zustand/zelle', { spur: ids()[track - 1], zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...f });
  // the core messages with the track number in place of the track id
  const messages = () => core.sent.map((m) => [m.adresse, { ...m.felder, ...(m.felder.spur ? { spur: ids().indexOf(m.felder.spur) + 1 } : {}), ...(m.felder.name ? { name: 'n' } : {}) }]);
  return { ...z, area, core, events, post, get, ids, playing, messages };
}
const ok = async (p, what) => { const r = await p; assert.equal(r.code, 200, `${what}: ${JSON.stringify(r.j)}`); return r.j; };

test('the fresh live container has the player: eight tracks of eight cells', async (t) => {
  const z = await setup(t);
  const j = await ok(z.get('/loopdeck/stand'), 'stand');
  assert.equal(z.spuren().length, pultFencedLoopTracks);
  assert.deepEqual(j.player.tracks.map((x) => [x.track, x.zellen.length]), TRACKS.map((n) => [n, pultFencedLoopCells]));
  assert.equal(j.player.group_id, z.projekt().loopplayer);
  assert.equal(pultPlaceIds[j.player.place - 1], 'L');
  assert.deepEqual(j.player.tracks.map((x) => x.spur_id), z.ids());
  assert.equal(j.decks, undefined, 'no halves in the shape of the former decks');
});

// every route of the player, with the track address `a` and the half address `fixed.half`
const GESTURES = (a, fixed) => [
  ['/loopdeck/laden', { ...a(5), quelle: { loop: 'groove' } }],
  ['/loopdeck/laden', { ...a(2), zelle: 3, quelle: { loop: 'long' } }],
  ['/loopdeck/start', { ...a(5), zelle: 1 }],
  ['/loopdeck/sprung', { ...a(5), slice: 3 }],
  ['/loopdeck/tausch', { ...a(5), quelle: { loop: 'long' } }],
  ['/loopdeck/stopp', a(5)],
  ['/loopdeck/szene', { ...fixed.half(1), zeile: 3 }],
  ['/loopdeck/zelle', { ...a(2), zelle: 3, name: 'x', gain_db: -3 }],
  ['/loopdeck/bewegen', { von: { ...a(5), zelle: 1 }, nach: { ...a(2), zelle: 1 } }],
  ['/loopdeck/spur', { ...a(2), fader_db: -6, send: { hall: -12 } }],
  ['/loopdeck/effekt', { ...a(2), graph: 'fx-remix' }],
  ['/loopdeck/effekt', { ...a(2), an: false }],
  ['/loopdeck/mitschnitt', { ...a(7), quelle: `container/${pultPlaceNumbers.at(4)}`, beats: 4 }],
  ['/loopdeck/stopp', fixed.half(2)],
];
test('every route against the player: a track by track, a half by haelfte', async (t) => {
  const z = await setup(t);
  for (const [pfad, body] of GESTURES((n) => ({ track: n }), { half: (h) => ({ haelfte: h }) })) {
    if (pfad === '/loopdeck/sprung') z.playing(5, { zelle: 1, ab_beat: 8 });
    await ok(z.post(pfad, body), `${pfad} ${JSON.stringify(body)}`);
  }
  await ok(z.get('/loopdeck/stand'), 'stand');
  await ok(z.get('/loopdeck/effekte'), 'effekte');
  await ok(z.get('/loopdeck/mitschnitt'), 'mitschnitt');
  await ok(z.post('/loopdeck/mitschnitt_ende', { id: 99 }).then((r) => (r.j.grund === 'auftrag_unbekannt' ? { code: 200, j: {} } : r)), 'mitschnitt_ende');
  await ok(z.post('/loopdeck/raster', { raster: '1/2' }), 'raster');
  await ok(z.post('/loopset/speichern', { name: 'keep' }), 'speichern');
  await ok(z.post('/loopset/laden', { name: 'keep' }), 'set laden');
  await ok(z.post('/loopdeck/leeren', { haelfte: 2 }), 'leeren half 2');
  assert.deepEqual(z.messages().map((m) => [m[0], m[1].spur ?? null]), [['/k/arr/zelle_start', 5], ['/k/arr/zelle_start', 5], ['/k/arr/zelle_start', 5],
    ['/k/arr/zelle_stopp', 5], ['/k/arr/zelle_start', 2], ['/k/loop/rec', null],
    ['/k/arr/zelle_stopp', 5]]);   // start, sprung, tausch, stop, row 3, record, track 5 lost its cells while it plays
});

test('answers and events count the tracks of the player, 1 to 8', async (t) => {
  const z = await setup(t);
  assert.deepEqual((({ track, spur, zelle }) => ({ track, spur, zelle }))(await ok(z.post('/loopdeck/laden', { track: 6, quelle: { loop: 'groove' } }), 'first')), { track: 6, spur: undefined, zelle: 1 });
  assert.deepEqual((({ track, spur, zelle }) => ({ track, spur, zelle }))(await ok(z.post('/loopdeck/laden', { track: 6, quelle: { loop: 'groove' } }), 'second')), { track: 6, spur: undefined, zelle: 2 });
  const neu = await ok(z.post('/loopdeck/szene', { zeile: 1 }), 'row over all');
  assert.deepEqual([neu.gestartet, neu.gestoppt], [[6], []]);
  const halb = await ok(z.post('/loopdeck/szene', { haelfte: 2, zeile: 1 }), 'row of half 2, one request, tracks of the player');
  assert.ok([...halb.gestartet, ...halb.gestoppt].every((n) => n >= 5 && n <= 8), JSON.stringify(halb));
  assert.deepEqual(halb.gestartet, [6]);
  const event = z.events.length;
  z.playing(6, { zelle: 1 });
  assert.deepEqual(Object.keys(z.events[event].f), ['track', 'lauf']);
  assert.equal(z.events[event].f.track, 6);
});

test('scene rows and stops without an address cover all eight tracks at one ab_beat', async (t) => {
  const z = await setup(t);
  for (const n of TRACKS) await ok(z.post('/loopdeck/laden', { track: n, quelle: { loop: 'groove' } }), `laden ${n}`);
  z.core.sent.length = 0;
  const a = await ok(z.post('/loopdeck/szene', { zeile: 1 }), 'szene');
  assert.deepEqual(a.gestartet, TRACKS);
  const b = await ok(z.post('/loopdeck/stopp', {}), 'stopp');
  assert.deepEqual(z.messages().map((m) => [m[0], m[1].spur]), [...TRACKS.map((n) => ['/k/arr/zelle_start', n]), ...TRACKS.map((n) => ['/k/arr/zelle_stopp', n])]);
  assert.deepEqual([...new Set(z.core.sent.map((m) => m.felder.ab_beat))], [a.ab_beat]);
  assert.equal(b.ab_beat, a.ab_beat);
});

test('a load without a track takes the first free cell of the player, with haelfte of its half; each load, move and clear is one undo step', async (t) => {
  const z = await setup(t);
  const cell = (track, row) => z.zelle(track, row)?.name ?? null;
  const a = await ok(z.post('/loopdeck/laden', { quelle: { loop: 'groove' } }), 'player');
  const b = await ok(z.post('/loopdeck/laden', { haelfte: 2, quelle: { loop: 'long' } }), 'half 2');
  assert.deepEqual([a.track, a.zelle, b.track, b.zelle], [1, 1, 5, 1]);
  assert.deepEqual([cell(1, 1), cell(5, 1)], ['groove', 'long']);
  await z.undo();
  assert.deepEqual([cell(1, 1), cell(5, 1)], ['groove', null]);
  await ok(z.post('/loopdeck/bewegen', { von: { track: 1, zelle: 1 }, nach: { track: 8, zelle: 8 } }), 'move across all eight');
  assert.deepEqual([cell(1, 1), cell(8, 8)], [null, 'groove']);
  await z.undo();
  assert.deepEqual([cell(1, 1), cell(8, 8)], ['groove', null]);
  await ok(z.post('/loopdeck/laden', { track: 8, quelle: { loop: 'long' } }), 'track 8');
  await ok(z.post('/loopdeck/leeren', {}), 'clear');
  assert.deepEqual([cell(1, 1), cell(8, 1)], [null, null]);
  await z.undo();
  assert.deepEqual([cell(1, 1), cell(8, 1)], ['groove', 'long']);
  await ok(z.post('/loopdeck/leeren', { track: 8 }), 'clear one track');
  assert.deepEqual([cell(1, 1), cell(8, 1)], ['groove', null]);
});

test('mitschnitt takes every place of the table and the master; an order shows its track', async (t) => {
  const z = await setup(t);
  for (const quelle of [...pultPlaceNumbers.map((n) => `container/${n}`), 'master'].slice(0, 8)) await ok(z.post('/loopdeck/mitschnitt', { track: 7, quelle, beats: 4 }), quelle);
  const { auftraege } = await ok(z.get('/loopdeck/mitschnitt'), 'stand');
  assert.deepEqual([auftraege[0].track, auftraege[0].deck, auftraege[0].spur], [7, undefined, undefined]);
  const x = await z.post('/loopdeck/mitschnitt', { track: 1, quelle: `container/${pultPlaceNumbers.length + 1}`, beats: 4 });
  assert.deepEqual([x.code, x.j.grund], [400, 'unbekannte_quelle']);
  assert.ok(x.j.text.includes(`'container/${pultPlaceNumbers.length}'`) && x.j.text.includes("'master'"), x.j.text);
});

test('the session stand shows one container L with the columns L1 to L8 and nothing parked', async (t) => {
  const z = await setup(t);
  const j = await ok(z.get('/session/stand'), 'session');
  const mit = j.container.filter((c) => c.spalten.length > 0);
  assert.deepEqual(mit.map((c) => [c.buchstabe, c.typ]), [['L', 'loops']]);
  assert.deepEqual(mit[0].spalten.map((s) => [s.kurz, s.track, s.spur_id]), TRACKS.map((n) => [`L${n}`, n, z.ids()[n - 1]]));
  assert.equal('geparkt' in j, false);
  await ok(z.post('/loopdeck/laden', { track: 8, quelle: { loop: 'groove' } }), 'laden');
  const s = await ok(z.post('/session/szene', { zeile: 1 }), 'scene');
  assert.deepEqual(s.gestartet, [z.ids()[7]]);
});

test('deck and spur are unknown arguments on every route that takes an address: 400, nothing sent, nothing changed', async (t) => {
  const z = await setup(t);
  for (const n of [1, 5]) await ok(z.post('/loopdeck/laden', { track: n, quelle: { loop: 'groove' } }), `laden ${n}`);
  await ok(z.post('/loopset/speichern', { name: 'keep' }), 'speichern');
  z.core.sent.length = 0;
  const before = JSON.stringify(z.projekt());
  const old = [{ deck: 1 }, { deck: 2, spur: 3 }, { spur: 1 }, { track: 1, deck: 1 }];
  const routes = [['/loopdeck/laden', { quelle: { loop: 'groove' } }], ['/loopdeck/start', { zelle: 1 }], ['/loopdeck/sprung', { slice: 1 }],
    ['/loopdeck/tausch', { quelle: { loop: 'long' } }], ['/loopdeck/stopp', {}], ['/loopdeck/szene', { zeile: 1 }], ['/loopdeck/zelle', { zelle: 1, leeren: true }],
    ['/loopdeck/bewegen', {}], ['/loopdeck/raster', { raster: '1' }], ['/loopdeck/spur', { mute: true }], ['/loopdeck/effekt', { graph: '' }],
    ['/loopdeck/leeren', {}], ['/loopdeck/mitschnitt', { quelle: 'master', beats: 4 }], ['/loopset/speichern', { name: 'other' }], ['/loopset/laden', { name: 'keep' }]];
  const refused = async (pfad, body) => {
    const r = await z.post(pfad, body);
    assert.deepEqual([r.code, r.j.grund], [400, 'argument_unbekannt'], `${pfad} ${JSON.stringify(body)}: ${JSON.stringify(r.j)}`);
    assert.match(r.j.text, /Unknown argument: (deck|spur|track)/, pfad);   // track on a route that takes none is unknown too
  };
  for (const [pfad, body] of routes) for (const address of old) await refused(pfad, { ...body, ...address });
  await refused('/loopdeck/bewegen', { von: { deck: 1, spur: 1, zelle: 1 }, nach: { track: 2, zelle: 1 } });
  await refused('/loopdeck/bewegen', { von: { track: 1, zelle: 1 }, nach: { deck: 1, spur: 2, zelle: 1 } });
  assert.equal(z.core.sent.length, 0);
  assert.equal(JSON.stringify(z.projekt()), before);
});

test('refusals: out of range, haelfte beside track, no address for one track', async (t) => {
  const z = await setup(t);
  for (const [pfad, body] of [['/loopdeck/start', { track: 0, zelle: 1 }], ['/loopdeck/stopp', { track: 9 }], ['/loopdeck/stopp', { haelfte: 3 }],
    ['/loopdeck/szene', { haelfte: 3, zeile: 1 }], ['/loopdeck/szene', { haelfte: 1, track: 2, zeile: 1 }], ['/loopdeck/start', { haelfte: 1, zelle: 1 }], ['/loopdeck/leeren', { track: 1.5 }], ['/loopdeck/spur', { zelle: 1, mute: true }]]) {
    const r = await z.post(pfad, body);
    assert.equal(r.code, 400, `${pfad} ${JSON.stringify(body)}: ${JSON.stringify(r.j)}`);
  }
  assert.equal(z.core.sent.length, 0);
});
