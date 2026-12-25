// Rollslip task 5: the hand tool `loop` rolls and slips a deck (POST /deck/roll, POST /deck/slip), and the deck tools live in hand_deck.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { WERKZEUGE_DECK, hotcueLauf, loopLauf, schussLauf, vergissSchnitt } from '../hand_deck.ts';
import { WERKZEUGE_LIVE } from '../hand_live.ts';
import { voll } from './support/proj_change_full.mjs';

const HIER = import.meta.dirname;
const loop = WERKZEUGE_DECK.find((w) => w.name === 'loop');

// A page server stand-in: records every request, answers {ok: true, pfad}
function aufnahme(antworten = {}) {
  const rufe = [];
  const http = async (methode, pfad, daten) => {
    rufe.push([methode, pfad, daten]);
    return antworten[pfad] ?? { code: 200, j: { ok: true, pfad } };
  };
  return { rufe, http };
}

test('the deck module carries loop, pad and deck_stems, and hand_live still lists them in the old order', () => {
  assert.deepEqual(WERKZEUGE_DECK.map((w) => w.name), ['loop', 'pad', 'deck_stems']);
  const namen = WERKZEUGE_LIVE.map((w) => w.name);
  assert.equal(namen.indexOf('pad'), namen.indexOf('loop') + 1);
  assert.equal(namen[namen.indexOf('loop') - 1], 'sprung');
  assert.equal(namen[namen.indexOf('pad') + 1], 'deck_stems');
  assert.equal(namen[namen.indexOf('deck_stems') + 1], 'loop_nach_box');
  for (const w of WERKZEUGE_DECK) assert.ok(WERKZEUGE_LIVE.includes(w), `${w.name} is the same object`);
});

test('schema: deck is the only required field; roll and slip are booleans; beats allows the roll lengths', () => {
  const s = loop.inputSchema;
  assert.deepEqual(s.required, ['deck']);
  assert.equal(s.properties.roll.type, 'boolean');
  assert.equal(s.properties.slip.type, 'boolean');
  assert.deepEqual(s.properties.beats.enum, [0, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64]);
  assert.ok(/roll/.test(voll(loop)) && /slip/.test(voll(loop)), 'the text names roll and slip');
});

test('a plain loop is unchanged: POST /deck/loop {deck, laenge, raster 4}', async () => {
  const { rufe, http } = aufnahme();
  const r = await loopLauf({ deck: 1, beats: 4 }, http);
  assert.equal(r.code, 200);
  assert.deepEqual(rufe, [['POST', '/deck/loop', { deck: 1, laenge: 4, raster: 4 }]]);
  const { rufe: r2, http: h2 } = aufnahme();
  await loopLauf({ deck: 2, beats: 0, raster: 1 }, h2);
  assert.deepEqual(r2, [['POST', '/deck/loop', { deck: 2, laenge: 0, raster: 1 }]]);
});

test('roll true with beats 0.25 posts /deck/roll with the quarter beat raster of the page keys', async () => {
  const { rufe, http } = aufnahme();
  const r = await loopLauf({ deck: 3, roll: true, beats: 0.25 }, http);
  assert.equal(r.code, 200);
  assert.deepEqual(rufe, [['POST', '/deck/roll', { deck: 3, laenge: 0.25, raster: 0.25 }]]);
  for (const b of [0.5, 1, 2]) {
    const a = aufnahme();
    await loopLauf({ deck: 1, roll: true, beats: b, raster: 1 }, a.http);
    assert.deepEqual(a.rufe, [['POST', '/deck/roll', { deck: 1, laenge: b, raster: 1 }]], `beats ${b}`);
  }
});

test('roll true with beats 0 ends the roll', async () => {
  const { rufe, http } = aufnahme();
  await loopLauf({ deck: 1, roll: true, beats: 0 }, http);
  assert.deepEqual(rufe, [['POST', '/deck/roll', { deck: 1, laenge: 0, raster: 0.25 }]]);
});

test('slip alone posts /deck/slip with the boolean', async () => {
  const a = aufnahme();
  await loopLauf({ deck: 2, slip: true }, a.http);
  assert.deepEqual(a.rufe, [['POST', '/deck/slip', { deck: 2, an: true }]]);
  const b = aufnahme();
  const r = await loopLauf({ deck: 2, slip: false }, b.http);
  assert.equal(r.code, 200);
  assert.deepEqual(b.rufe, [['POST', '/deck/slip', { deck: 2, an: false }]]);
});

test('refused before anything is sent: roll with beats 3, roll without beats, quarter beats without roll, slip with beats or roll', async () => {
  const falsch = [
    { deck: 1, roll: true, beats: 3 }, { deck: 1, roll: true, beats: 4 }, { deck: 1, roll: true },
    { deck: 1, beats: 0.25 }, { deck: 1, roll: false, beats: 0.5 },
    { deck: 1, slip: true, beats: 4 }, { deck: 1, slip: true, roll: true, beats: 1 },
    { deck: 1 }, { deck: 1, roll: 'ja', beats: 1 }, { deck: 1, slip: 'ja' },
  ];
  for (const p of falsch) {
    const { rufe, http } = aufnahme();
    const r = await loopLauf(p, http);
    assert.equal(r.code, 400, JSON.stringify(p));
    assert.equal(r.j.fehler, 'argument_ungueltig', JSON.stringify(p));
    assert.ok(typeof r.j.text === 'string' && r.j.text.length > 10, JSON.stringify(p));
    assert.deepEqual(rufe, [], `nothing sent for ${JSON.stringify(p)}`);
  }
});

test('the answer of the page (refusal, receipt) comes back unchanged', async () => {
  const { http } = aufnahme({ '/deck/roll': { code: 409, j: { fehler: 'kein_kernstand' } } });
  const r = await loopLauf({ deck: 1, roll: true, beats: 1 }, http);
  assert.equal(r.code, 409);
  assert.equal(r.j.fehler, 'kein_kernstand');
});

test('hand_live.ts got shorter by the move (the loop and pad definitions are out of it)', () => {
  const zeilen = fs.readFileSync(path.join(HIER, '..', 'hand_live.ts'), 'utf8').split('\n').length;
  assert.ok(zeilen < 1000, `hand_live.ts has ${zeilen} lines`);
  assert.ok(!fs.readFileSync(path.join(HIER, '..', 'hand_live.ts'), 'utf8').includes("{ name: 'pad',"));
});

// Through the real server over stdio: the tool list carries roll and slip, and a call reaches the page route with the right body
test('over MCP: loop with roll and slip reaches /deck/roll and /deck/slip; a bad roll length is a tool error and sends nothing', async (t) => {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null });
      a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify({ ok: true, felder: { id: 1 } }));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  const args = [path.join(HIER, '..', 'hand.ts'), '--seite', `http://127.0.0.1:${s.address().port}`];
  await c.connect(new StdioClientTransport({ command: process.execPath, args }));
  t.after(async () => { await c.close(); s.close(); });
  const w = (await c.listTools()).tools.find((x) => x.name === 'loop');
  assert.ok(w.inputSchema.properties.roll && w.inputSchema.properties.slip);
  const r = await c.callTool({ name: 'loop', arguments: { deck: 1, roll: true, beats: 0.5 } });
  assert.ok(!r.isError, r.content[0].text);
  const sl = await c.callTool({ name: 'loop', arguments: { deck: 1, slip: true } });
  assert.ok(!sl.isError, sl.content[0].text);
  const bad = await c.callTool({ name: 'loop', arguments: { deck: 1, roll: true, beats: 3 } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /argument_ungueltig/);
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad, x.koerper]), [
    ['POST', '/deck/roll', { deck: 1, laenge: 0.5, raster: 0.25 }],
    ['POST', '/deck/slip', { deck: 1, an: true }],
  ]);
});

// ---------- rollslip task 17: the `pad` tool cuts and fires pad shots (POST /schuss/schneiden, POST /schuss/spielen) ----------
const pad = WERKZEUGE_DECK.find((w) => w.name === 'pad');
const MID = '1ac28792d355a38b';
const LAGE = { code: 200, j: { decks: [{ deck: 1, quell_beat: 36.25 }, { deck: 2, quell_beat: 4 }] } };
const SCHNITT = { code: 200, j: { ok: true, material_id: MID, basis_bpm: 128, fassung: 2, schuss_nr: 3, frames: 22500, laenge_beats: 1 } };

test('pad schema: aktion is the only required field, schuss_schneiden and schuss are actions, the shot fields have bounds', () => {
  const s = pad.inputSchema;
  assert.deepEqual(s.required, ['aktion']);
  assert.ok(s.properties.aktion.enum.includes('schuss_schneiden') && s.properties.aktion.enum.includes('schuss'));
  assert.deepEqual(s.properties.pad.enum, [1, 2]);
  assert.equal(s.properties.schuss_nr.minimum, 1);
  assert.deepEqual([s.properties.pegel_db.minimum, s.properties.pegel_db.maximum], [-60, 6]);
  const text = voll(pad);
  assert.ok(/shot/.test(text) && /schuss_schneiden/.test(text) && /tempo/.test(text), 'the text names the shot actions and the tempo rule');
  assert.ok(/setzen/.test(voll(pad)) && /uebernehmen/.test(voll(pad)), 'the old actions stay described');
});

test('schuss_schneiden without von_beat and beats cuts one beat at the head of the deck', async () => {
  const { rufe, http } = aufnahme({ '/lage': LAGE, '/schuss/schneiden': SCHNITT });
  const r = await schussLauf({ aktion: 'schuss_schneiden', deck: 1 }, http);
  assert.equal(r.code, 200);
  assert.deepEqual(rufe, [['GET', '/lage', undefined], ['POST', '/schuss/schneiden', { deck: 1, von_beat: 36.25, laenge_beats: 1 }]]);
  assert.equal(r.j.schuss_nr, 3, 'the answer of the page comes back unchanged');
});

test('schuss_schneiden with von_beat and beats sends them and reads no lage', async () => {
  const { rufe, http } = aufnahme({ '/schuss/schneiden': SCHNITT });
  await schussLauf({ aktion: 'schuss_schneiden', deck: 2, von_beat: 8, beats: 4 }, http);
  assert.deepEqual(rufe, [['POST', '/schuss/schneiden', { deck: 2, von_beat: 8, laenge_beats: 4 }]]);
});

test('schuss fires the shot of the last cut when material_id is left out; pegel_db and raster go through (raster default one bar)', async () => {
  const { http: schneiden } = aufnahme({ '/schuss/schneiden': SCHNITT });
  await schussLauf({ aktion: 'schuss_schneiden', deck: 2, von_beat: 8 }, schneiden);
  const { rufe, http } = aufnahme();
  const r = await schussLauf({ aktion: 'schuss', pad: 1, schuss_nr: 3, pegel_db: -6 }, http);
  assert.equal(r.code, 200);
  assert.deepEqual(rufe, [['POST', '/schuss/spielen', { pad: 1, material_id: MID, fassung: 2, schuss_nr: 3, pegel_db: -6, raster: 4 }]]);
  const b = aufnahme();
  await schussLauf({ aktion: 'schuss', pad: 2, schuss_nr: 1, raster: 1 }, b.http);
  assert.deepEqual(b.rufe, [['POST', '/schuss/spielen', { pad: 2, material_id: MID, fassung: 2, schuss_nr: 1, raster: 1 }]],
    'no pegel_db sent when none is given');
});

test('schuss with its own material_id: fassung defaults to 1 for a material other than the last cut, to the cut version for the same one', async () => {
  const { http: schneiden } = aufnahme({ '/schuss/schneiden': SCHNITT });
  await schussLauf({ aktion: 'schuss_schneiden', deck: 2, von_beat: 8 }, schneiden);
  const andere = '0123456789abcdef';
  const a = aufnahme();
  await schussLauf({ aktion: 'schuss', pad: 1, schuss_nr: 1, material_id: andere }, a.http);
  assert.deepEqual(a.rufe[0][2], { pad: 1, material_id: andere, fassung: 1, schuss_nr: 1, raster: 4 });
  const b = aufnahme();
  await schussLauf({ aktion: 'schuss', pad: 1, schuss_nr: 1, material_id: MID }, b.http);
  assert.equal(b.rufe[0][2].fassung, 2);
  const c = aufnahme();
  await schussLauf({ aktion: 'schuss', pad: 1, schuss_nr: 1, material_id: andere, fassung: 5 }, c.http);
  assert.equal(c.rufe[0][2].fassung, 5);
});

test('schuss without a material and without an earlier cut is refused before anything is sent', async () => {
  vergissSchnitt();
  const { rufe, http } = aufnahme();
  const r = await schussLauf({ aktion: 'schuss', pad: 1, schuss_nr: 1 }, http);
  assert.equal(r.code, 400);
  assert.equal(r.j.fehler, 'argument_ungueltig');
  assert.match(r.j.text, /material_id/);
  assert.deepEqual(rufe, []);
});

test('bad shot arguments are refused with argument_ungueltig and nothing is sent', async () => {
  vergissSchnitt();
  const falsch = [
    { aktion: 'schuss', schuss_nr: 1, material_id: MID }, { aktion: 'schuss', pad: 3, schuss_nr: 1, material_id: MID },
    { aktion: 'schuss', pad: 1, material_id: MID }, { aktion: 'schuss', pad: 1, schuss_nr: 0, material_id: MID },
    { aktion: 'schuss', pad: 1, schuss_nr: 1.5, material_id: MID }, { aktion: 'schuss', pad: 1, schuss_nr: 1, material_id: 'x' },
    { aktion: 'schuss', pad: 1, schuss_nr: 1, material_id: MID, pegel_db: 7 }, { aktion: 'schuss', pad: 1, schuss_nr: 1, material_id: MID, pegel_db: -61 },
    { aktion: 'schuss', pad: 1, schuss_nr: 1, material_id: MID, fassung: 0 },
    { aktion: 'schuss_schneiden' }, { aktion: 'schuss_schneiden', deck: 5 }, { aktion: 'schuss_schneiden', deck: 1, von_beat: -1 },
    { aktion: 'schuss_schneiden', deck: 1, beats: 0 }, { aktion: 'schuss_schneiden', deck: 1, beats: 'zwei' },
  ];
  for (const p of falsch) {
    const { rufe, http } = aufnahme({ '/lage': LAGE });
    const r = await schussLauf(p, http);
    assert.equal(r.code, 400, JSON.stringify(p));
    assert.equal(r.j.fehler, 'argument_ungueltig', JSON.stringify(p));
    assert.deepEqual(rufe, [], `nothing sent for ${JSON.stringify(p)}`);
  }
});

test('schuss_schneiden: a deck without a head position is refused (409 from the page for an empty deck comes back unchanged)', async () => {
  const leer = aufnahme({ '/lage': { code: 200, j: { decks: [{ deck: 1 }] } } });
  const r = await schussLauf({ aktion: 'schuss_schneiden', deck: 1 }, leer.http);
  assert.equal(r.code, 409);
  assert.equal(r.j.fehler, 'kein_kernstand');
  assert.deepEqual(leer.rufe.map((x) => x[1]), ['/lage'], 'only the lage was read');
  const { http } = aufnahme({ '/schuss/schneiden': { code: 409, j: { fehler: 'schnitt_abgelehnt', text: 'too long' } } });
  const z = await schussLauf({ aktion: 'schuss_schneiden', deck: 1, von_beat: 4, beats: 64 }, http);
  assert.deepEqual([z.code, z.j.fehler], [409, 'schnitt_abgelehnt']);
});

// The hotcue actions of `pad` (setzen, spielen, loeschen) keep their old rules, also with the widened schema of beats
test('setzen art loop: beats outside 1, 2, 4 .. 64 is refused with argument_ungueltig and nothing is sent', async () => {
  for (const beats of [3, 0, 0.5, 1.5, 128, -4, 'vier']) {
    const { rufe, http } = aufnahme({ '/lage': LAGE });
    const r = await hotcueLauf({ deck: 1, nr: 2, aktion: 'setzen', art: 'loop', beats }, http);
    assert.equal(r.code, 400, `beats ${beats}`);
    assert.equal(r.j.fehler, 'argument_ungueltig', `beats ${beats}`);
    assert.match(r.j.text, /1, 2, 4, 8, 16, 32, 64/, `beats ${beats}`);
    assert.deepEqual(rufe, [], `nothing sent for beats ${beats}`);
  }
});

test('a pad action without deck is refused with argument_ungueltig (the hotcue actions need the deck), through the tool itself', async () => {
  for (const aktion of ['setzen', 'spielen', 'loeschen', 'vorschlaege', 'uebernehmen']) {
    const r = await pad.lauf({ aktion, nr: 1 });
    assert.equal(r.code, 400, aktion);
    assert.equal(r.j.fehler, 'argument_ungueltig', aktion);
    assert.match(r.j.text, /deck/, aktion);
  }
});

test('setzen art loop with a valid beats and the old shot cue still post /deck/hotcue as before', async () => {
  const lage = { '/lage': { code: 200, j: { decks: [{ deck: 2, quell_beat: 12.5 }] } }, '/deck/loop?deck=2': { code: 200, j: {} } };
  for (const beats of [1, 2, 4, 8, 16, 32, 64]) {
    const { rufe, http } = aufnahme(lage);
    const r = await hotcueLauf({ deck: 2, nr: 3, aktion: 'setzen', art: 'loop', beats }, http);
    assert.equal(r.code, 200, `beats ${beats}`);
    assert.deepEqual(rufe.at(-1), ['POST', '/deck/hotcue', { deck: 2, nr: 3, aktion: 'setzen', raster: 1, quell_beat: 12.5, art: 'loop', laenge: beats }]);
  }
  const k = aufnahme(lage);
  await hotcueLauf({ deck: 2, nr: 3, aktion: 'setzen', art: 'loop' }, k.http);
  assert.equal(k.rufe.at(-1)[2].laenge, 4, 'no beats: a loop cue of 4 beats, as before');
  const s = aufnahme(lage);
  await hotcueLauf({ deck: 2, nr: 1, aktion: 'setzen' }, s.http);
  assert.deepEqual(s.rufe.at(-1), ['POST', '/deck/hotcue', { deck: 2, nr: 1, aktion: 'setzen', raster: 1, quell_beat: 12.5, art: 'shot' }]);
  const g = aufnahme();
  await hotcueLauf({ deck: 2, nr: 5, aktion: 'spielen', raster: 4 }, g.http);
  assert.deepEqual(g.rufe, [['POST', '/deck/hotcue', { deck: 2, nr: 5, aktion: 'spielen', raster: 4 }]]);
});

test('setzen while a loop runs makes that loop the cue', async () => {
  const { rufe, http } = aufnahme({ '/deck/loop?deck=1': { code: 200, j: { laenge: 8 } } });
  await hotcueLauf({ deck: 1, nr: 4, aktion: 'setzen', art: 'loop' }, http);
  assert.deepEqual(rufe.at(-1), ['POST', '/deck/hotcue', { deck: 1, nr: 4, aktion: 'setzen', raster: 1, aus_loop: true, laenge: 8 }]);
});

test('setzen without art while a loop runs takes the loop, art shot still sets a shot at the playhead', async () => {
  const antworten = { '/deck/loop?deck=1': { code: 200, j: { laenge: 4 } }, '/lage': { code: 200, j: { decks: [{ deck: 1, quell_beat: 9 }] } } };
  const ohne = aufnahme(antworten);
  await hotcueLauf({ deck: 1, nr: 3, aktion: 'setzen' }, ohne.http);
  assert.deepEqual(ohne.rufe.at(-1), ['POST', '/deck/hotcue', { deck: 1, nr: 3, aktion: 'setzen', raster: 1, aus_loop: true, laenge: 4 }]);
  const schuss = aufnahme(antworten);
  await hotcueLauf({ deck: 1, nr: 3, aktion: 'setzen', art: 'shot' }, schuss.http);
  assert.deepEqual(schuss.rufe.at(-1), ['POST', '/deck/hotcue', { deck: 1, nr: 3, aktion: 'setzen', raster: 1, quell_beat: 9, art: 'shot' }]);
});

// Over MCP the pad tool with a shot action reaches the page route with the right body
test('over MCP: pad schuss_schneiden and schuss reach /schuss/schneiden and /schuss/spielen', async (t) => {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null });
      a.writeHead(200, { 'content-type': 'application/json' });
      a.end(JSON.stringify(q.url === '/schuss/schneiden' ? SCHNITT.j : q.url === '/lage' ? LAGE.j : { ok: true, felder: { id: 1 } }));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  const args = [path.join(HIER, '..', 'hand.ts'), '--seite', `http://127.0.0.1:${s.address().port}`];
  await c.connect(new StdioClientTransport({ command: process.execPath, args }));
  t.after(async () => { await c.close(); s.close(); });
  const w = (await c.listTools()).tools.find((x) => x.name === 'pad');
  assert.ok(w.inputSchema.properties.pad && w.inputSchema.properties.schuss_nr);
  const r1 = await c.callTool({ name: 'pad', arguments: { aktion: 'schuss_schneiden', deck: 1, von_beat: 16, beats: 1 } });
  assert.ok(!r1.isError, r1.content[0].text);
  const r2 = await c.callTool({ name: 'pad', arguments: { aktion: 'schuss', pad: 1, schuss_nr: 3, pegel_db: -6 } });
  assert.ok(!r2.isError, r2.content[0].text);
  const bad = await c.callTool({ name: 'pad', arguments: { aktion: 'schuss', pad: 4, schuss_nr: 3 } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /argument_ungueltig/);
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad, x.koerper]), [
    ['POST', '/schuss/schneiden', { deck: 1, von_beat: 16, laenge_beats: 1 }],
    ['POST', '/schuss/spielen', { pad: 1, material_id: MID, fassung: 2, schuss_nr: 3, pegel_db: -6, raster: 4 }],
  ]);
});
