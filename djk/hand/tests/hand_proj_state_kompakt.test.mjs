// proj_lage with `spuren` (id filter) and `kompakt` (no insert values, no knob values, no pattern code, short clips).
// The pure function projLageForm against a fixture shaped like GET /proj/aktuell?noten=zahl, and the real hand (stdio) against a fake page server.
// Old callers (no argument) must get the server answer unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { projLageForm } from '../hand_state_kompakt.ts';
import { INSERT_ARTEN } from '../../ui/project/insert_key.ts';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const groesse = (x) => JSON.stringify(x).length;

// the stage values the way the server holds them: every parameter of the kind at its contract default
const stufe = (id, art, slot, extra = {}) => ({ id, art, slot, an: true,
  werte: Object.fromEntries(INSERT_ARTEN[art].parameter.filter((q) => q.name !== 'an' && q.name !== 'sc').map((q) => [q.name, q.vorgabe])), ...extra });
const bkWerte = () => Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`k${i + 1}`, 0.5]));
const clip = (id, start, laenge, extra = {}) => ({ id, art: 'midi', name: 'Pattern', start_beat: start, laenge_beats: laenge, loop_beats: 16,
  muster: { code: 's("bd*4").gain(0.8)'.repeat(40), abdruck: 'a'.repeat(32) }, noten_zahl: 31, ...extra });

function antwort() {
  return {
    slug: 'lage-test',
    projekt: {
      format: 'cypherdj-projekt/2', name: 'Lage Test', rev: 41, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 64 },
      metronom: { an: false }, naechste_id: { spur: 9, clip: 40 }, naechste_noten_id: 5, wiedergabe_rev: 17, tonart: { grundton: 0, skala: 'minor' },
      marker: [{ id: 'm1', beat: 0, name: 'Intro' }],
      spuren: [
        { id: 's1', von: 'cypher', nr: 1, name: 'Kick', farbe: '#e0563b', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'th-kicks' },
          fader_db: -8, pan: 0, mute: false, solo: false, clips: [clip('c1', 0, 256), clip('c2', 352, 64, { ruht: true })],
          inserts: [stufe('i1', 'eq', 1)] },
        { id: 's2', von: 'cypher', nr: 2, name: 'Clap', farbe: '#3b8de0', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'battery' },
          fader_db: -12, pan: 0.2, mute: true, solo: false, gruppe: 'perc', ausgang: { art: 'gruppe', id: 'g1' }, sends: [{ id: 'r1', db: -11 }],
          clips: [clip('c3', 64, 192)], inserts: [stufe('i2', 'eq', 2), stufe('i3', 'komp', 1, { sc: 1 })],
          lanes: [{ id: 'a1', ziel: 'insert.i3.schwelle', punkte_zahl: 9 }] },
        { id: 's3', von: 'cypher', nr: 3, name: 'Sub', farbe: '#3bc7d0', art: 'instrument',
          geraet: { art: 'intern', name: 'bk', graph: 'bass-sub', parameter: { k1: 0.7, k2: 0.1, k3: 0.5 } },
          fader_db: -4, pan: 0, mute: false, solo: true, clips: [clip('c4', 96, 160), clip('c5', 288, 32)], takes_zahl: 2,
          midi: { kette: ['arp'], arp: { muster: 'up' } } },
        { id: 's4', von: 'cypher', nr: 4, name: 'Pad', farbe: '#9b59d0', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'pad-glass', parameter: bkWerte() },
          fader_db: -9, pan: -0.3, mute: false, solo: false, clips: [], inserts: [stufe('i4', 'bk', 1, { graph: 'fx-delay-sync', werte: bkWerte() })] },
        { id: 's5', von: 'cypher', nr: 5, name: 'L1.1', farbe: '#aaaaaa', art: 'audio', filter: 0.2, eq: { tief: -3 }, kill: { hoch: true },
          zellen: [{ name: 'a', sha256: 'b'.repeat(64) }, null, { halten: true }, { name: 'c', sha256: 'c'.repeat(64) }, null, null, null, null],
          fader_db: 0, pan: 0, mute: false, solo: false, clips: [] },
        { id: 's6', von: 'cypher', nr: 6, name: 'Gesang', farbe: '#ffffff', art: 'audio', fader_db: -2, pan: 0, mute: false, solo: false,
          clips: [{ id: 'c6', art: 'audio', name: 'Take', start_beat: 8, laenge_beats: 32, sha256: 'd'.repeat(64), warp: { an: true, modus: 'complex', marker_zahl: 120 } }] },
      ],
      gruppen: [{ id: 'g1', nr: 1, name: 'Perc', farbe: '#e0563b', fader_db: 0, pan: 0, mute: false, solo: false, gefaltet: false, inserts: [stufe('i5', 'eq', 3)] }],
      returns: [
        { id: 'r1', nr: 1, name: 'Room', farbe: '#e0a83b', fader_db: 0, pan: 0, mute: false, solo: false, hall: { an: true, pre: 0.04, decay: 0.3, groesse: 0.2, tief: 0.5, highcut: 0.8, fahne: 0.6 } },
        { id: 'r2', nr: 2, name: 'Echo', farbe: '#d03b8d', fader_db: 4, pan: 0, mute: false, solo: false, hall: { an: false, pre: 0.04, decay: 0.5, groesse: 0.3, tief: 0.5, highcut: 0.8, fahne: 0.6 },
          inserts: [stufe('i6', 'bk', 2, { graph: 'fx-delay-sync', werte: bkWerte() })] },
      ],
      master: { fader_db: 0, inserts: [stufe('i7', 'komp', 2), stufe('i8', 'lim', 1)] },
    },
    kern: { rev_geladen: 17, status: 0, limiter_db: 0 },
    modulatoren: [{ id: 'm1', nr: 1, art: 'lfo', ziele: [] }],
    wirte: { 1: { laeuft: false, fehler: [] }, 2: { laeuft: false, fehler: [] } },
  };
}
const tief = (x) => { if (x && typeof x === 'object') { Object.values(x).forEach(tief); Object.freeze(x); } return x; };
const ok = (j) => ({ code: 200, j });

test('no argument: the answer is the server answer, byte for byte, and the input is not touched', () => {
  const a = tief(antwort());
  const r = projLageForm(ok(a), {});
  assert.equal(r.code, 200);
  assert.equal(JSON.stringify(r.j), JSON.stringify(antwort()));
  assert.equal(JSON.stringify(projLageForm(ok(antwort()), { kompakt: false }).j), JSON.stringify(antwort()), 'kompakt false is the same as absent');
});

test('spuren keeps the named tracks, groups and returns in answer order; the rest of the project stays', () => {
  const r = projLageForm(ok(tief(antwort())), { spuren: ['s3', 'g1', 'r2', 's1'] }).j;
  assert.deepEqual(r.projekt.spuren.map((s) => s.id), ['s1', 's3']);
  assert.deepEqual(r.projekt.gruppen.map((s) => s.id), ['g1']);
  assert.deepEqual(r.projekt.returns.map((s) => s.id), ['r2']);
  assert.equal(r.projekt.master, undefined, 'master only when it is named');
  assert.equal(r.projekt.tempo_bpm, 130); assert.equal(r.projekt.rev, 41); assert.deepEqual(r.projekt.marker, [{ id: 'm1', beat: 0, name: 'Intro' }]);
  assert.deepEqual(r.kern, antwort().kern); assert.deepEqual(r.modulatoren, antwort().modulatoren);
  assert.deepEqual(r.filter, { spuren: ['s3', 'g1', 'r2', 's1'], nicht_gefunden: [] });
  // the kept tracks are whole: filter alone does not shorten them
  assert.deepEqual(r.projekt.spuren[1], antwort().projekt.spuren[2]);
  assert.ok(r.projekt.spuren[0].inserts[0].werte['b1/freq'] !== undefined, 'insert values stay without kompakt');
  assert.ok(groesse(r) < groesse(antwort()), 'the filtered answer is smaller');
});

test('spuren names master; an unknown id is reported, never silently dropped; an empty list shows no strip', () => {
  const r = projLageForm(ok(antwort()), { spuren: ['master', 's99', 'g7'] }).j;
  assert.deepEqual(r.projekt.spuren, []);
  assert.equal(r.projekt.gruppen.length, 0);
  assert.equal(r.projekt.master.inserts.length, 2);
  assert.deepEqual(r.filter.nicht_gefunden, ['s99', 'g7']);
  const leer = projLageForm(ok(antwort()), { spuren: [] }).j;
  assert.deepEqual(leer.projekt.spuren, []); assert.equal(leer.projekt.master, undefined);
});

test('kompakt: no insert values, no knob values, no pattern code; the mixer picture and the chain kinds stay', () => {
  const voll = antwort();
  const r = projLageForm(ok(tief(antwort())), { kompakt: true }).j;
  const text = JSON.stringify(r);
  assert.ok(!text.includes('"werte"') && !text.includes('"abdruck"') && !text.includes('"b1/freq"') && !text.includes('"k64"'), 'no values, no pattern');
  assert.ok(!text.includes('farbe') && !text.includes('"von"'));
  assert.equal(r.kompakt, true);
  const s2 = r.projekt.spuren.find((s) => s.id === 's2');
  assert.deepEqual({ ...s2, clips: undefined, inserts: undefined }, { id: 's2', nr: 2, name: 'Clap', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'battery' },
    fader_db: -12, pan: 0.2, mute: true, solo: false, gruppe: 'perc', ausgang: { art: 'gruppe', id: 'g1' }, sends: [{ id: 'r1', db: -11 }],
    lanes: [{ id: 'a1', ziel: 'insert.i3.schwelle', punkte_zahl: 9 }], clips: undefined, inserts: undefined });
  assert.deepEqual(s2.inserts, [{ id: 'i2', art: 'eq', slot: 2, an: true }, { id: 'i3', art: 'komp', slot: 1, an: true, sc: 1 }]);
  assert.deepEqual(s2.clips, [{ id: 'c3', art: 'midi', start_beat: 64, laenge_beats: 192 }]);
  assert.deepEqual(r.projekt.spuren[0].clips[1], { id: 'c2', art: 'midi', start_beat: 352, laenge_beats: 64, ruht: true }, 'ruht shows only where true');
  assert.deepEqual(r.projekt.spuren.find((s) => s.id === 's3').geraet, { art: 'intern', name: 'bk', graph: 'bass-sub', parameter_zahl: 3 });
  assert.deepEqual(r.projekt.spuren.find((s) => s.id === 's4').inserts, [{ id: 'i4', art: 'bk', slot: 1, an: true, graph: 'fx-delay-sync' }]);
  assert.equal(r.projekt.spuren.find((s) => s.id === 's3').takes_zahl, 2);
  assert.ok(r.projekt.spuren.find((s) => s.id === 's3').midi, 'small fields pass');
  assert.deepEqual(r.projekt.spuren.find((s) => s.id === 's6').clips, [{ id: 'c6', art: 'audio', start_beat: 8, laenge_beats: 32 }]);
  // loop deck cells: a count, not the cells
  const s5 = r.projekt.spuren.find((s) => s.id === 's5');
  assert.equal(s5.zellen, undefined); assert.equal(s5.zellen_belegt, 2); assert.equal(s5.filter, 0.2);
  // groups, returns and master
  assert.deepEqual(r.projekt.gruppen[0], { id: 'g1', nr: 1, name: 'Perc', fader_db: 0, pan: 0, mute: false, solo: false, gefaltet: false, inserts: [{ id: 'i5', art: 'eq', slot: 3, an: true }] });
  assert.deepEqual(r.projekt.returns.map((x) => [x.id, x.hall, x.inserts?.length]), [['r1', { an: true }, undefined], ['r2', { an: false }, 1]]);
  assert.deepEqual(r.projekt.master, { fader_db: 0, inserts: [{ id: 'i7', art: 'komp', slot: 2, an: true }, { id: 'i8', art: 'lim', slot: 1, an: true }] });
  // the rest is the server answer
  assert.equal(r.projekt.rev, 41); assert.deepEqual(r.kern, voll.kern); assert.deepEqual(r.wirte, voll.wirte);
  assert.ok(groesse(r) < groesse(voll) / 3, `compact ${groesse(r)} of ${groesse(voll)} bytes`);
});

test('kompakt together with spuren', () => {
  const r = projLageForm(ok(antwort()), { kompakt: true, spuren: ['s4'] }).j;
  assert.deepEqual(r.projekt.spuren.map((s) => s.id), ['s4']);
  assert.equal(r.kompakt, true); assert.deepEqual(r.filter, { spuren: ['s4'], nicht_gefunden: [] });
  assert.ok(!JSON.stringify(r).includes('"werte"'));
});

test('a refusal, no project and a malformed answer pass through; wrong argument types are refused here', () => {
  assert.deepEqual(projLageForm({ code: 409, j: { fehler: 'kein_projekt' } }, { kompakt: true }), { code: 409, j: { fehler: 'kein_projekt' } });
  const keins = { slug: null, projekt: null, kern: null };
  assert.deepEqual(projLageForm(ok(keins), { kompakt: true, spuren: ['s1'] }), { code: 200, j: keins });
  for (const p of [{ spuren: 's1' }, { spuren: [1] }, { spuren: [''] }, { kompakt: 'yes' }, { spuren: Array.from({ length: 129 }, (_, i) => `s${i}`) }]) {
    const r = projLageForm(ok(antwort()), p);
    assert.equal(r.code, 400, JSON.stringify(p).slice(0, 40)); assert.equal(r.j.fehler, 'argument_ungueltig');
  }
});

// ---- the real hand against a fake page server ----
async function verbinde(t, gesehen) {
  const s = http.createServer((q, a) => {
    q.resume(); gesehen.push(q.url);
    a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(antwort()));
  });
  await new Promise((fertig) => s.listen(0, '127.0.0.1', fertig));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return c;
}

test('hand: proj_lage reads the same route as before and shortens on the hand side', async (t) => {
  const gesehen = [];
  const c = await verbinde(t, gesehen);
  const aufruf = async (args) => (await c.callTool({ name: 'proj_lage', arguments: args })).content[0].text;
  assert.equal(await aufruf({}), JSON.stringify(antwort()), 'an old caller gets the server answer unchanged');
  const kompakt = JSON.parse(await aufruf({ kompakt: true, spuren: ['s2', 's3'] }));
  assert.deepEqual(kompakt.projekt.spuren.map((s) => s.id), ['s2', 's3']);
  assert.ok(!JSON.stringify(kompakt).includes('"werte"'));
  assert.deepEqual([...new Set(gesehen)], ['/proj/aktuell?noten=zahl'], 'the new arguments do not reach the server');
  const falsch = await c.callTool({ name: 'proj_lage', arguments: { spuren: 's2' } });
  assert.equal(JSON.parse(falsch.content[0].text).fehler, 'argument_ungueltig');
  const tools = (await c.listTools()).tools;
  const sch = tools.find((x) => x.name === 'proj_lage').inputSchema;
  assert.deepEqual(Object.keys(sch.properties).sort(), ['kompakt', 'spuren']);
  assert.equal(sch.properties.spuren.type, 'array');
});

// ---- the tool table itself (hand_proj.ts): the entries the call above reaches through stdio ----
test('table: proj_lage names both arguments, insert_info is a read tool with its two arguments', async () => {
  const { WERKZEUGE_PROJ } = await import('../hand_proj.ts');
  const lage = WERKZEUGE_PROJ.find((w) => w.name === 'proj_lage');
  assert.deepEqual(Object.keys(lage.inputSchema.properties).sort(), ['kompakt', 'spuren']);
  assert.match(voll(lage), /spuren: \[ids\]/); assert.match(voll(lage), /kompakt: true/); assert.match(voll(lage), /insert_info/);
  assert.equal(lage.aktion, undefined, 'a read tool carries no aktion');
  const info = WERKZEUGE_PROJ.find((w) => w.name === 'insert_info');
  assert.deepEqual(Object.keys(info.inputSchema.properties).sort(), ['art', 'voll']);
  assert.equal(info.aktion, undefined);
});
