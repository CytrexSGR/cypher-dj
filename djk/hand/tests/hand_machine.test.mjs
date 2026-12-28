// djk-hand maschine (groove machines S8 and L1): every aktion hits its route with the right body and the cypher header, against a fake page server;
// `live` sends one knob write, or with takte a stepped ramp (at most 30 values per second) that the next write on the same knob cancels.
import { projAendernVoll, voll } from './support/proj_change_full.mjs';
import { pultMachinePlaces } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function aufbau(t, antworten = () => null) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, quelle: q.headers['x-djk-quelle'], koerper: b ? JSON.parse(b) : null });
      const [code, j] = antworten(q.method, q.url) ?? [200, q.url === '/lage' ? { uhr: { beat: 0, bpm: 600 } } : { ok: true }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const live = (g) => g.filter((x) => x.pfad === '/maschine/live');
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));

const ZELLE = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 127 }] };
const FAELLE = [
  [{ aktion: 'stand' }, 'GET', '/maschine/stand', null],
  [{ aktion: 'neu', platz: 2, typ: 'takt16' }, 'POST', '/maschine/neu', { platz: 2, typ: 'takt16' }],
  [{ aktion: 'leeren', platz: 2 }, 'POST', '/maschine/leeren', { platz: 2 }],
  [{ aktion: 'start', platz: 1, muster: 3, raster: 'ende' }, 'POST', '/maschine/start', { platz: 1, muster: 3, raster: 'ende' }],
  [{ aktion: 'stopp', platz: 1 }, 'POST', '/maschine/stopp', { platz: 1 }],
  // start passes spur: one unit only
  [{ aktion: 'start', platz: 1, muster: 2, spur: 1 }, 'POST', '/maschine/start', { platz: 1, muster: 2, spur: 1 }],
  [{ aktion: 'stopp', platz: 1, spur: 2 }, 'POST', '/maschine/stopp', { platz: 1, spur: 2 }],
  [{ aktion: 'fill', platz: 1, an: 1 }, 'POST', '/maschine/fill', { platz: 1, an: 1 }],
  [{ aktion: 'raster', platz: 1, raster: '4takte' }, 'POST', '/maschine/raster', { platz: 1, raster: '4takte' }],
  [{ aktion: 'zelle', platz: 1, spur: 1, slot: 2, zelle: ZELLE }, 'POST', '/maschine/zelle', { platz: 1, spur: 1, slot: 2, zelle: ZELLE }],
  [{ aktion: 'zelle', platz: 1, spur: 1, slot: 2, zelle: null }, 'POST', '/maschine/zelle', { platz: 1, spur: 1, slot: 2, zelle: null }],
  [{ aktion: 'noten', platz: 1, spur: 2, slot: 3, weg: ['n1'], dazu: [{ beat: 0.5, laenge: 0.125, ton: 40, vel: 100 }] }, 'POST', '/maschine/noten',
    { platz: 1, spur: 2, slot: 3, weg: ['n1'], dazu: [{ beat: 0.5, laenge: 0.125, ton: 40, vel: 100 }] }],
  [{ aktion: 'noten', platz: 1, spur: 1, slot: 3, dazu: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] }, 'POST', '/maschine/noten',
    { platz: 1, spur: 1, slot: 3, dazu: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] }],
  [{ aktion: 'muster', was: 'leeren', platz: 1, muster: 4, spur: 2 }, 'POST', '/maschine/muster', { platz: 1, aktion: 'leeren', muster: 4, spur: 2 }],
  [{ aktion: 'aufnahme', platz: 1, spur: 1, an: 1 }, 'POST', '/maschine/aufnahme', { platz: 1, spur: 1, an: true }],
  [{ aktion: 'note', platz: 1, spur: 1, ton: 36, vel: 100 }, 'POST', '/maschine/note', { platz: 1, spur: 1, ton: 36, vel: 100 }],
  [{ aktion: 'aufnahme_zurueck', platz: 1, spur: 1 }, 'POST', '/maschine/aufnahme_zurueck', { platz: 1, spur: 1 }],
  [{ aktion: 'aufnahme_quant', platz: 1, spur: 1, quant_raster: '1/8' }, 'POST', '/maschine/aufnahme_quant', { platz: 1, spur: 1, raster: '1/8' }],
  [{ aktion: 'aufnahme_nachquant', platz: 1, spur: 1 }, 'POST', '/maschine/aufnahme_nachquant', { platz: 1, spur: 1 }],
  [{ aktion: 'befehle', platz: 1, label: 'Swing', befehle: [{ befehl: 'maschine_aendern', swing: 60 }] }, 'POST', '/maschine/befehle',
    { platz: 1, label: 'Swing', befehle: [{ befehl: 'maschine_aendern', swing: 60 }] }],
  [{ aktion: 'live', platz: 1, spur: 1, param: 'cutoff', wert: 0.4 }, 'POST', '/maschine/live', { platz: 1, spur: 1, param: 'cutoff', wert: 0.4 }],
  [{ aktion: 'text', platz: 1, text: 'muster 1\nspur 1\nnoten bass 1/16 c1! ~ . c1^ d#1\n' }, 'POST', '/maschine/text',
    { platz: 1, text: 'muster 1\nspur 1\nnoten bass 1/16 c1! ~ . c1^ d#1\n' }],
  [{ aktion: 'text', platz: 2, muster: 3 }, 'GET', '/maschine/text?platz=2&muster=3', null],
  [{ aktion: 'modul', slug: 'm-1', platz: 2 }, 'POST', '/maschine/modul', { slug: 'm-1', platz: 2 }],
  [{ aktion: 'ins_studio', platz: 2 }, 'POST', '/maschine/ins_studio', { platz: 2 }],
  [{ aktion: 'ins_studio', platz: 2, name: 'Hats' }, 'POST', '/maschine/ins_studio', { platz: 2, name: 'Hats' }],
  [{ aktion: 'boxen' }, 'GET', '/maschine/boxen', null],
  [{ aktion: 'werkboxen', typ: 'rawline' }, 'POST', '/maschine/werkboxen', { typ: 'rawline' }],
  [{ aktion: 'verlauf', platz: 3 }, 'GET', '/maschine/verlauf?platz=3', null],
  [{ aktion: 'arrangement', quelle: { art: 'modul', slug: 'm-1' }, kette: [1, 2], rev: 4 }, 'POST', '/proj/maschine_arrangement?antwort=kurz',
    { quelle: { art: 'modul', slug: 'm-1' }, kette: [1, 2], rev: 4 }],
  [{ aktion: 'kanal', platz: 1, ziel: 1, dist: 0.5, pcf: { an: true, modus: 'lp', freq: 800, reso: 0.3 }, delay: -6 }, 'POST', '/maschine/kanal',
    { platz: 1, ziel: 1, dist: 0.5, pcf: { an: true, modus: 'lp', freq: 800, reso: 0.3 }, delay: -6 }],
  [{ aktion: 'kanal', platz: 2, ziel: 'master', fader_db: -3, pan: 0.5, mute: false, komp: 0.4, delay: -10, delay_fb: 0.5 }, 'POST', '/maschine/kanal',
    { platz: 2, ziel: 'master', fader_db: -3, pan: 0.5, mute: false, komp: 0.4, delay: -10, delay_fb: 0.5 }],
  [{ aktion: 'kanal', platz: 1, ziel: 2, rev: -18, duck: 0.6 }, 'POST', '/maschine/kanal', { platz: 1, ziel: 2, rev: -18, duck: 0.6 }],
  [{ aktion: 'kanal', platz: 1, ziel: 'master', rev: -4, rev_decay: 3, rev_lowcut: 300, rev_highcut: 5000, duck_from: 2, duck_release: 120 }, 'POST', '/maschine/kanal',
    { platz: 1, ziel: 'master', rev: -4, rev_decay: 3, rev_lowcut: 300, rev_highcut: 5000, duck_from: 2, duck_release: 120 }],
  // RAWLINE task 19: random and mutate, a cell to MIDI and back
  [{ aktion: 'zufall', platz: 1, spur: 1, slot: 2, seed: 7, modus: 'alles', label: 'Dice' }, 'POST', '/maschine/zufall',
    { platz: 1, spur: 1, slot: 2, seed: 7, modus: 'alles', label: 'Dice' }],
  [{ aktion: 'mutiere', platz: 1, spur: 1, slot: 2, seed: 9, staerke: 0.3 }, 'POST', '/maschine/mutiere', { platz: 1, spur: 1, slot: 2, seed: 9,
    staerke: 0.3 }],
  [{ aktion: 'midi_hinaus', platz: 1, spur: 1, slot: 2 }, 'POST', '/maschine/midi_hinaus', { platz: 1, spur: 1, slot: 2 }],
  [{ aktion: 'midi_herein', platz: 1, spur: 1, slot: 3, datei: 'm1-1-2-a01.mid', name: 'From file' }, 'POST', '/maschine/midi_herein',
    { platz: 1, spur: 1, slot: 3, datei: 'm1-1-2-a01.mid', name: 'From file' }],
  [{ aktion: 'cue', platz: 1, muster: 3 }, 'POST', '/cue', { maschine: { platz: 1, muster: 3 } }],
  // the drum pattern tool: platz goes along only when something is written
  [{ aktion: 'from_audio', deck: 1, platz: 3 }, 'POST', '/pattern/from_audio', { deck: 1 }],
  [{ aktion: 'notes_from_audio', deck: 1, platz: 3 }, 'POST', '/pattern/notes_from_audio', { deck: 1 }],
  [{ aktion: 'notes_from_audio', live_module: 2, bars: 4, to: 'seq', platz: 3 }, 'POST', '/pattern/notes_from_audio', { module: 2, bars: 4, to: 'seq', place: 3 }],
  [{ aktion: 'from_audio', loop_track: 2, cell: 5, bars: 4, to: 'machine', platz: 3 }, 'POST', '/pattern/from_audio',
    { loop_track: 2, cell: 5, bars: 4, to: 'machine', place: 3 }],
  // GRAB: the audio of a place or the loop player as a break track
  [{ aktion: 'grab', platz: 2 }, 'POST', '/grab', { place: 2 }],
  [{ aktion: 'grab', loop_player: 1, bars: 2, slices: 8, box: 6 }, 'POST', '/grab', { place: 9, bars: 2, slices: 8, box: 6 }],
  // TAKT-16 sounds: a source loads it, step and start/end change it, without them the track is read; kit fills all tracks or lists the factory kits
  [{ aktion: 'klang', platz: 1, spur: 3, path: '/music/kick.wav' }, 'POST', '/maschine/klang', { platz: 1, spur: 3, path: '/music/kick.wav' }],
  [{ aktion: 'klang', platz: 1, spur: 3, step: -1 }, 'POST', '/maschine/klang', { platz: 1, spur: 3, step: -1 }],
  [{ aktion: 'klang', platz: 1, spur: 3, start: 0.1, end: 0.5 }, 'POST', '/maschine/klang', { platz: 1, spur: 3, start: 0.1, end: 0.5 }],
  [{ aktion: 'klang', platz: 1, spur: 3, cut: 'amen', slice: 2 }, 'POST', '/maschine/klang', { platz: 1, spur: 3, cut: 'amen', slice: 2 }],
  [{ aktion: 'klang', platz: 1, spur: 2, pad: { kit: 'club', note: 36 } }, 'POST', '/maschine/klang', { platz: 1, spur: 2, pad: { kit: 'club', note: 36 } }],
  [{ aktion: 'klang', platz: 1, spur: 4, from: 3 }, 'POST', '/maschine/klang', { platz: 1, spur: 4, from: 3 }],
  [{ aktion: 'klang', platz: 1, spur: 3 }, 'GET', '/maschine/klang?platz=1&spur=3', null],
  [{ aktion: 'kit', platz: 1, kit: 'hard' }, 'POST', '/maschine/kit', { platz: 1, kit: 'hard' }],
  [{ aktion: 'kit', platz: 1, folder: '/music/drums' }, 'POST', '/maschine/kit', { platz: 1, folder: '/music/drums' }],
  [{ aktion: 'kit' }, 'GET', '/maschine/kits', null],
  // LIFE: a call with nothing to set reads, keep and again write
  [{ aktion: 'life', platz: 1, amount: 25, every: 4, off: [1], seed: 3 }, 'POST', '/maschine/life', { platz: 1, amount: 25, every: 4, seed: 3, off: [1] }],
  [{ aktion: 'life', platz: 2 }, 'GET', '/maschine/life?platz=2', null],
  [{ aktion: 'life', platz: 2, muster: 3 }, 'GET', '/maschine/life?platz=2&muster=3', null],
  [{ aktion: 'keep', platz: 1, next: true }, 'POST', '/maschine/keep', { platz: 1, next: true }],
  [{ aktion: 'again', platz: 1, an: 1 }, 'POST', '/maschine/again', { platz: 1, an: 1 }],
  [{ aktion: 'spur', platz: 1, was: 'neu', geraet: 'bk:synth-poly' }, 'POST', '/maschine/spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-poly' }],
  [{ aktion: 'spur', platz: 1, was: 'tauschen', spur: 2, factory: 'breaks/dust-170-a.flac', slices: 32 }, 'POST', '/maschine/spur',
    { platz: 1, aktion: 'tauschen', spur: 2, factory: 'breaks/dust-170-a.flac', slices: 32 }],
  [{ aktion: 'spur', platz: 1, was: 'weg', spur: 3 }, 'POST', '/maschine/spur', { platz: 1, aktion: 'weg', spur: 3 }],
  [{ aktion: 'satz', platz: 1, satz: 'acid' }, 'POST', '/maschine/satz', { platz: 1, satz: 'acid' }],
  [{ aktion: 'satz' }, 'GET', '/maschine/saetze', null],
  [{ aktion: 'werkboxen' }, 'GET', '/maschine/werkboxen', null],
  [{ aktion: 'modul', platz: 2, werk: 'acid-136-rb338' }, 'POST', '/maschine/modul', { werk: 'acid-136-rb338', platz: 2 }],
  [{ aktion: 'klang', platz: 1, spur: 3, slices: 16 }, 'POST', '/maschine/klang', { platz: 1, spur: 3, slices: 16 }],
  [{ aktion: 'run' }, 'GET', '/run', null],
  [{ aktion: 'run_do', run: { do: 'set', line: '2x1 1x2' } }, 'POST', '/run', { line: '2x1 1x2', aktion: 'set' }],
];

test('start with kette posts it', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'start', platz: 1, kette: [1, 1, 2, 3], spur: 2, raster: 'ende' } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual(gesehen.at(-1), { methode: 'POST', pfad: '/maschine/start', quelle: 'cypher',
    koerper: { platz: 1, kette: [1, 1, 2, 3], raster: 'ende', spur: 2 } });
});

test('an agent asks for the breaks with kit {} and the tool text sends it there, to no single file', async (t) => {
  const breaks = [{ factory: 'breaks/dust-170-a.flac', label: 'Dust Step A', bpm: 170, slices: 32, genre: 'dnb', part: 'A', feel: 'Dry.' }];
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/maschine/kits' ? [200, { standard: 'techno', kits: [], breaks }] : null));
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'kit' } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad]), [['GET', '/maschine/kits']]);
  assert.match(JSON.stringify(r.content), /Dust Step A/);
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  for (const text of [w.description, voll(w)]) assert.match(text, /kit \{\} lists[^.]*breaks/);
  assert.match(voll(w), /breaks\/<slug>\.flac/);
  assert.match(w.inputSchema.properties.factory.description, /breaks\/<slug>\.flac/);
  assert.doesNotMatch(w.description + voll(w), /two-step/);
});

test('noten aktion posts the route', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'noten', platz: 2, spur: 1, slot: 4, weg: ['a'] } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual(gesehen.at(-1), { methode: 'POST', pfad: '/maschine/noten', quelle: 'cypher', koerper: { platz: 2, spur: 1, slot: 4, weg: ['a'] } });
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  assert.ok(w.inputSchema.properties.aktion.enum.includes('noten'));
  assert.ok(w.inputSchema.properties.weg && w.inputSchema.properties.dazu, 'weg and dazu are in the schema');
});

test('aufnahme, note and aufnahme_zurueck post their routes', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const ruf = async (a) => {
    const r = await c.callTool({ name: 'maschine', arguments: a });
    assert.ok(!r.isError, JSON.stringify(r.content));
    return gesehen.at(-1);
  };
  assert.deepEqual(await ruf({ aktion: 'aufnahme', platz: 1, spur: 2, an: 1, modus: 'ersetzen' }),
    { methode: 'POST', pfad: '/maschine/aufnahme', quelle: 'cypher', koerper: { platz: 1, spur: 2, an: true, modus: 'ersetzen' } });
  assert.deepEqual((await ruf({ aktion: 'aufnahme', platz: 1, spur: 2, an: 0 })).koerper, { platz: 1, spur: 2, an: false });
  assert.deepEqual(await ruf({ aktion: 'note', platz: 1, spur: 1, ton: 36, vel: 100 }),
    { methode: 'POST', pfad: '/maschine/note', quelle: 'cypher', koerper: { platz: 1, spur: 1, ton: 36, vel: 100 } });
  assert.deepEqual(await ruf({ aktion: 'aufnahme_zurueck', platz: 1, spur: 2 }),
    { methode: 'POST', pfad: '/maschine/aufnahme_zurueck', quelle: 'cypher', koerper: { platz: 1, spur: 2 } });
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  for (const a of ['aufnahme', 'note', 'aufnahme_zurueck']) assert.ok(w.inputSchema.properties.aktion.enum.includes(a), a);
  assert.ok(w.inputSchema.properties.ton && w.inputSchema.properties.vel && w.inputSchema.properties.modus, 'ton, vel and modus are in the schema');
});

test('aufnahme takes the play-in setting, aufnahme_quant and aufnahme_nachquant post their routes', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const ruf = async (a) => {
    const r = await c.callTool({ name: 'maschine', arguments: a });
    assert.ok(!r.isError, JSON.stringify(r.content));
    return gesehen.at(-1);
  };
  assert.deepEqual((await ruf({ aktion: 'aufnahme', platz: 1, spur: 1, an: 1, quant_raster: '1/8', quant_staerke: 80, quant_swing: 'M', quant_vel: 'weich',
    start_art: 'vorz', alle: 1, klick: 1 })).koerper, { platz: 1, spur: 1, an: true, quant: { raster: '1/8', staerke: 80, swing: 'M', vel: 'weich' }, start: 'vorz', alle: true, klick: true });
  assert.deepEqual((await ruf({ aktion: 'aufnahme', platz: 1, spur: 1, an: 0 })).koerper, { platz: 1, spur: 1, an: false }, 'without a setting nothing else is sent');
  assert.deepEqual(await ruf({ aktion: 'aufnahme_quant', platz: 1, spur: 2, quant_raster: '1/16', quant_swing: 58, start_art: 'loop', klick: 0 }),
    { methode: 'POST', pfad: '/maschine/aufnahme_quant', quelle: 'cypher', koerper: { platz: 1, spur: 2, raster: '1/16', swing: 58, start: 'loop', klick: false } });
  assert.deepEqual(await ruf({ aktion: 'aufnahme_nachquant', platz: 1, spur: 2 }),
    { methode: 'POST', pfad: '/maschine/aufnahme_nachquant', quelle: 'cypher', koerper: { platz: 1, spur: 2 } });
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  for (const a of ['aufnahme_quant', 'aufnahme_nachquant']) assert.ok(w.inputSchema.properties.aktion.enum.includes(a), a);
  for (const k of ['quant_raster', 'quant_staerke', 'quant_swing', 'quant_vel', 'start_art', 'alle', 'klick']) assert.ok(w.inputSchema.properties[k], k);
});

test('maschine: every aktion hits its route with the right body and the cypher header', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  assert.deepEqual(w.inputSchema.properties.aktion.enum, [...new Set(FAELLE.map((f) => f[0].aktion))]);
  const e = w.inputSchema.properties;
  assert.deepEqual(e.raster.enum, ['1/4', '1/2', '1', 'takt', '4takte', 'ende']);
  assert.deepEqual([e.platz.minimum, e.platz.maximum, e.muster.maximum, e.spur.maximum, e.slot.maximum], [1, pultMachinePlaces, 16, 16, 16]);
  assert.deepEqual([e.wert.minimum, e.wert.maximum, e.takte.maximum], [0, 1, 64]);
  // `rev` is two things: the project revision of `arrangement` (0 upwards, no limit) and the REV send of `kanal` (-200..0 dB)
  assert.deepEqual([e.rev.type, e.rev.minimum, e.rev.maximum], ['number', -200, undefined]);
  for (const wort of ['rb338', 'takt16', 'next pass', 'maschine_fehlt', 'zu_viele_durchlaeufe', 'zu_viele_ereignisse', 'ki_gestoppt', 'kanal_offen',
    'deck_laeuft', 'vel 127', 'slide', 'one undo step', 'euklid', 'retrig', 'lock lane', '30 values per second']) {
    assert.ok(voll(w).includes(wort) || JSON.stringify(e).includes(wort), `description names ${wort}`);
  }
  for (const [args, methode, pfad, koerper] of FAELLE) {
    const r = await c.callTool({ name: 'maschine', arguments: args });
    assert.ok(!r.isError, JSON.stringify(args));
    assert.deepEqual(gesehen.at(-1), { methode, pfad, quelle: 'cypher', koerper }, args.aktion);
  }
});

test('maschine: an unknown aktion is refused before any request; a refusal of the page comes back as the tool error', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/maschine/start' ? [409, { fehler: 'maschine_fehlt', text: 'no machine' }] : null));
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'wegwerfen', platz: 1 } });
  assert.equal(r.isError, true);
  assert.equal(gesehen.length, 0);
  const t0 = await c.callTool({ name: 'maschine', arguments: { aktion: 'text', platz: 1 } });
  assert.equal(t0.isError, true, 'text needs text or muster');
  assert.equal(gesehen.length, 0);
  const s = await c.callTool({ name: 'maschine', arguments: { aktion: 'start', platz: 1, muster: 1 } });
  assert.equal(s.isError, true);
  assert.match(s.content[0].text, /maschine_fehlt/);
});

test('maschine live with takte: a stepped ramp of at most 30 values per second, ends on the target, answers at once', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'live', platz: 1, spur: 1, param: 'cutoff', wert: 1, takte: 1, von: 0 } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.rampe.schritte, 12);            // 1 bar at 600 bpm = 0.4 s; 12 steps = 30 per second
  assert.equal(live(gesehen).length, 1, 'only the first step has gone out when the call answers');
  assert.equal(gesehen.filter((x) => x.pfad === '/lage').length, 1);
  await warte(900);
  const w = live(gesehen).map((x) => x.koerper.wert);
  assert.equal(w.length, 12);
  assert.equal(w.at(-1), 1);
  assert.ok(w.every((x, i) => i === 0 || x > w[i - 1]), 'monotone');
  assert.deepEqual(Object.keys(live(gesehen)[3].koerper), ['platz', 'spur', 'param', 'wert']);
});

test('maschine live: the next write on the same knob cancels the ramp, another knob does not; von is needed once', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const ruf = (args) => c.callTool({ name: 'maschine', arguments: { aktion: 'live', platz: 1, spur: 1, ...args } });
  const ohne = await ruf({ param: 'decay', wert: 1, takte: 1 });
  assert.equal(ohne.isError, true);
  assert.match(ohne.content[0].text, /von/);
  assert.equal(live(gesehen).length, 0, 'refused before any write');
  assert.ok(!(await ruf({ param: 'cutoff', wert: 1, takte: 4, von: 0 })).isError);    // 4 bars = 1.6 s
  assert.ok(!(await ruf({ param: 'decay', wert: 0.2 })).isError);                      // another knob: the ramp goes on
  await warte(300);
  assert.ok(!(await ruf({ param: 'cutoff', wert: 0.5 })).isError);                     // cancels
  const n = live(gesehen).filter((x) => x.koerper.param === 'cutoff').length;
  await warte(500);
  assert.equal(live(gesehen).filter((x) => x.koerper.param === 'cutoff').length, n, 'no step after the cancel');
  assert.equal(live(gesehen).filter((x) => x.koerper.param === 'cutoff').at(-1).koerper.wert, 0.5);
  // the last value is known now: a ramp without von starts from it; a refused first step starts no ramp
  assert.ok(!(await ruf({ param: 'cutoff', wert: 0, takte: 1 })).isError);
  assert.ok(live(gesehen).at(-1).koerper.wert < 0.5);
});

test('maschine live: a ramp without von starts from the stand value, else from the last value of this hand', async (t) => {
  let stand = [200, { 1: { spuren: [{ werte: { decay: 0.5 } }, { werte: { cutoff: 0.7 } }] }, 2: null, 3: null, 4: null }];
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/maschine/stand' ? stand : null));
  const ruf = (args) => c.callTool({ name: 'maschine', arguments: { aktion: 'live', platz: 1, spur: 2, param: 'cutoff', ...args } });
  const r = await ruf({ wert: 0.1, takte: 1 });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.equal(JSON.parse(r.content[0].text).rampe.von, 0.7);
  assert.equal(gesehen.filter((x) => x.pfad === '/maschine/stand').length, 1, 'one read of the stand');
  const erste = live(gesehen)[0].koerper.wert;
  assert.ok(erste < 0.7 && erste > 0.1, `the first step lies between 0.7 and 0.1, not at 0.5: ${erste}`);
  await warte(500);
  // the stand does not answer: the hand's own last value (the end of the ramp above) is the fallback
  stand = [500, { fehler: 'kein_kern' }];
  const z = await ruf({ wert: 0.9, takte: 1 });
  assert.ok(!z.isError, JSON.stringify(z.content));
  assert.equal(JSON.parse(z.content[0].text).rampe.von, 0.1);
  // an explicit von still wins over the stand
  stand = [200, { 1: { spuren: [{}, { werte: { cutoff: 0.7 } }] } }];
  await warte(500);
  const e = await ruf({ wert: 0.9, takte: 1, von: 0.2 });
  assert.equal(JSON.parse(e.content[0].text).rampe.von, 0.2);
});

for (const [wie, name, args] of [['abbrechen', 'abbrechen', {}], ['stille alles', 'stille', { alles: true }]]) {
  test(`maschine live: ${wie} stops the ramps of this hand`, async (t) => {
    const { c, gesehen } = await aufbau(t);
    assert.ok(!(await c.callTool({ name: 'maschine', arguments: { aktion: 'live', platz: 1, spur: 1, param: 'cutoff', wert: 1, takte: 64, von: 0 } })).isError);
    await warte(300);
    assert.ok(live(gesehen).length > 1, 'the ramp runs');
    await c.callTool({ name, arguments: args });
    const n = live(gesehen).length;
    await warte(500);
    assert.ok(live(gesehen).length <= n, `no step after ${wie}: ${live(gesehen).length - n} more`);
  });
}

test('maschine live: the steps of a ramp carry the number the first answer named, so the page server can end it', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/maschine/live' ? [200, { ok: true, rampe: 7 }] : null));
  assert.ok(!(await c.callTool({ name: 'maschine', arguments: { aktion: 'live', platz: 1, spur: 1, param: 'cutoff', wert: 1, takte: 1, von: 0 } })).isError);
  await warte(600);
  const k = live(gesehen).map((x) => x.koerper.rampe);
  assert.equal(k[0], 0);
  assert.ok(k.length > 2 && k.slice(1).every((x) => x === 7), JSON.stringify(k));
});

test('maschine live with takte against a page server from before the ramp number: the ramp runs, without it', async (t) => {
  let g = [];
  const alt = (m, u) => (u === '/maschine/live' && 'rampe' in g.at(-1).koerper ? [400, { fehler: 'argument_unbekannt', detail: 'rampe' }] : null);
  const { c, gesehen } = await aufbau(t, alt);
  g = gesehen;
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'live', platz: 1, spur: 1, param: 'cutoff', wert: 1, takte: 1, von: 0 } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  await warte(900);
  const w = live(gesehen).filter((x) => !('rampe' in x.koerper)).map((x) => x.koerper.wert);
  assert.equal(w.length, 12);
  assert.equal(w.at(-1), 1);
  assert.equal(live(gesehen).length, 13, 'the one refused write and the twelve steps');
});

test('maschine live: a refused step ends the ramp', async (t) => {
  let nein = false;
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/maschine/live' && nein ? [409, { fehler: 'ki_gestoppt', text: 'stopped' }] : null));
  const ruf = (args) => c.callTool({ name: 'maschine', arguments: { aktion: 'live', platz: 1, spur: 1, param: 'cutoff', ...args } });
  assert.ok(!(await ruf({ wert: 1, takte: 4, von: 0 })).isError);
  nein = true;
  await warte(300);
  const n = live(gesehen).length;
  await warte(300);
  assert.ok(live(gesehen).length <= n + 1, 'the ramp stopped after the refused step');
  const z = await ruf({ wert: 1, takte: 1, von: 0 });
  assert.equal(z.isError, true);
  assert.match(z.content[0].text, /ki_gestoppt/);
});

test('maschine live: an invalid request is refused before it cancels a running ramp or sends anything', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const ruf = (args) => c.callTool({ name: 'maschine', arguments: { aktion: 'live', platz: 1, spur: 1, param: 'cutoff', ...args } });
  assert.ok(!(await ruf({ wert: 1, takte: 4, von: 0 })).isError);     // 4 bars = 1.6 s
  await warte(150);
  const n = live(gesehen).length;
  for (const bad of [{ wert: 5 }, { wert: -0.1 }, { wert: 0.5, takte: 0 }, { wert: 7, takte: 2, von: 0 }, { wert: 0.5, param: 'k65' },
    { wert: 0.5, param: 'nonsense' }, { wert: 0.5, spur: 17 }, { wert: 0.5, platz: pultMachinePlaces + 1 }]) {
    const r = await ruf(bad);
    assert.equal(r.isError, true, JSON.stringify(bad));
  }
  // the running ramp may send its own steps meanwhile; no body of a refused request was sent
  assert.ok(live(gesehen).every((x) => x.koerper.param === 'cutoff' && x.koerper.platz === 1 && x.koerper.spur === 1 && x.koerper.wert >= 0
    && x.koerper.wert <= 1), 'nothing was sent by the refused requests');
  await warte(300);
  assert.ok(live(gesehen).length > n, 'the ramp was not cancelled');
});

test('maschine arrangement: reads rev itself, sends only the named fields; an explicit rev is used as given; bad shapes are refused before any request',
  async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/proj/aktuell?nur=rev' ? [200, { rev: 7 }] : null));
  const ruf = (args) => c.callTool({ name: 'maschine', arguments: { aktion: 'arrangement', ...args } });
  const quelle = { art: 'live', platz: 1 };
  assert.ok(!(await ruf({ quelle, kette: [1, 1, 2], ab_beat: 8, gruppe_id: 'g1' })).isError);
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad]), [['GET', '/proj/aktuell?nur=rev'], ['POST', '/proj/maschine_arrangement?antwort=kurz']]);
  assert.deepEqual(gesehen.at(-1).koerper, { quelle, kette: [1, 1, 2], ab_beat: 8, gruppe_id: 'g1', rev: 7 });
  assert.ok(!(await ruf({ quelle: { art: 'modul', slug: 'm' }, lauf: 2, rev: 3 })).isError);
  assert.deepEqual(gesehen.at(-1).koerper, { quelle: { art: 'modul', slug: 'm' }, lauf: 2, rev: 3 });
  assert.equal(gesehen.length, 3, 'an explicit rev needs no read');
  for (const bad of [{ kette: [1] }, { quelle, kette: [1], lauf: 1 }, { quelle }, { quelle, kette: [] }, { quelle, kette: [17] },
    { quelle, kette: Array(65).fill(1) }, { quelle, lauf: 0 }]) {
    assert.equal((await ruf(bad)).isError, true, JSON.stringify(bad));
  }
  assert.equal(gesehen.length, 3);
});

test('maschine arrangement: no open project and a refusal of the page come back as the tool error', async (t) => {
  let a = [200, { rev: null }];
  const { c } = await aufbau(t, (m, u) => (u === '/proj/aktuell?nur=rev' ? a
    : u.startsWith('/proj/maschine_arrangement') ? [409, { fehler: 'kein_produktionsprojekt', text: 'live' }] : null));
  const quelle = { art: 'live', platz: 1 };
  const r1 = await c.callTool({ name: 'maschine', arguments: { aktion: 'arrangement', quelle, kette: [1] } });
  assert.equal(r1.isError, true);
  assert.match(r1.content[0].text, /kein_projekt/);
  a = [200, { rev: 2 }];
  const r2 = await c.callTool({ name: 'maschine', arguments: { aktion: 'arrangement', quelle, kette: [1] } });
  assert.equal(r2.isError, true);
  assert.match(r2.content[0].text, /kein_produktionsprojekt/);
});

test('kanal aktion posts the route: ziel is a unit or master, the page decides the rest, its answer (abgelehnt) comes back as is', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/maschine/kanal' ? [200, { ok: true, rev: 5, abgelehnt: ['delay'] }] : null));
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  const e = w.inputSchema.properties;
  assert.deepEqual(w.inputSchema.properties.aktion.enum.includes('kanal'), true);
  assert.deepEqual([e.dist.minimum, e.dist.maximum, e.delay_fb.maximum, e.pcf.type, voll(e.ziel).includes('master')], [0, 1, 0.9, 'object', true]);
  for (const wort of ['DIST', 'PCF', 'COMP', 'DELAY', 'routing_grenze', 'abgelehnt']) assert.ok(voll(w).includes(wort), `description names ${wort}`);
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'kanal', platz: 1, ziel: 'master', delay: -6, fader_db: -2 } });
  assert.deepEqual(JSON.parse(r.content[0].text).abgelehnt, ['delay']);
  assert.deepEqual(gesehen.at(-1).koerper, { platz: 1, ziel: 'master', delay: -6, fader_db: -2 });
  assert.equal(gesehen.at(-1).quelle, 'cypher');
});

test('muster aktion posts the route', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'muster', was: 'kopieren', platz: 1, muster: 2, nach: 5, spur: 1, nach_spur: 2 } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual(gesehen.at(-1), { methode: 'POST', pfad: '/maschine/muster', quelle: 'cypher',
    koerper: { platz: 1, aktion: 'kopieren', muster: 2, nach: 5, spur: 1, nach_spur: 2 } });
  await c.callTool({ name: 'maschine', arguments: { aktion: 'muster', was: 'leeren', platz: 1, muster: 3 } });
  assert.deepEqual(gesehen.at(-1).koerper, { platz: 1, aktion: 'leeren', muster: 3 });
  const bad = await c.callTool({ name: 'maschine', arguments: { aktion: 'muster', platz: 1, muster: 3 } });
  assert.ok(bad.isError || /was/.test(JSON.stringify(bad.content)), 'was is required');
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  assert.ok(w.inputSchema.properties.aktion.enum.includes('muster'));
  assert.ok(w.inputSchema.properties.was && w.inputSchema.properties.nach && w.inputSchema.properties.nach_spur, 'was, nach, nach_spur are in the schema');
});

test('neu passes spuren', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const spuren = ['rb338', 'bk:takt-stimme', 'bk:takt-stimme'];
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'neu', platz: 2, typ: 'frei', spuren } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual(gesehen.at(-1), { methode: 'POST', pfad: '/maschine/neu', quelle: 'cypher', koerper: { platz: 2, typ: 'frei', spuren } });
});

test('C5 neu answers a short receipt (place, typ, tracks by machine position), not the whole project', async (t) => {
  const projekt = { spuren: [{ nr: 12, id: 's2', name: 'M1.2', ausgang: { id: 'g1' } }, { nr: 11, id: 's1', name: 'M1.1', ausgang: { id: 'g1' } }, { nr: 3, id: 'x', name: 'Bass', ausgang: { id: 'g0' } }] };
  const { c } = await aufbau(t, (m, u) => (u === '/maschine/neu' ? [200, { ok: true, rev: 5, gruppe_id: 'g1', projekt, kanal_ausgelassen: ['delay'] }] : null));
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'neu', platz: 1, typ: 'takt16' } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual(JSON.parse(r.content[0].text), { ok: true, platz: 1, typ: 'takt16', rev: 5, gruppe_id: 'g1',
    spuren: [{ nr: 1, spur_id: 's1', name: 'M1.1' }, { nr: 2, spur_id: 's2', name: 'M1.2' }], kanal_ausgelassen: ['delay'] });
});

// The page answers every machine write with the whole project (the page draws from it): the agent gets a receipt, and what was refused comes first,
// so no cut of a long answer can lose it.
test('a write that answers the project is cut to a receipt; abgelehnt and its sentence come first', async (t) => {
  const gross = { notizen: 'x'.repeat(100_000), spuren: [{ nr: 2, id: 's2', name: 'F.2', ausgang: { id: 'g1' } }, { nr: 1, id: 's1', name: 'F.1', ausgang: { id: 'g1' } }] };
  const antworten = {
    '/maschine/kanal': { ok: true, rev: 7, projekt: gross, kern: { regler: 'ok' }, gruppe_id: 'g1', abgelehnt: ['duck'], text: 'DUCK needs a second track' },
    '/maschine/leeren': { rev: 8, projekt: gross, gruppe_id: 'g1' },
    '/maschine/modul': { ok: true, rev: 9, projekt: gross, gruppe_id: 'g1', bericht: { gruppe_id: 'g1', zellen: 4 } },
    '/maschine/befehle': { rev: 10, projekt: gross, gruppe_id: 'g1', hinweise: ['gain'] },
  };
  const { c } = await aufbau(t, (m, u) => (antworten[u] ? [200, antworten[u]] : null));
  const ruf = async (a) => {
    const r = await c.callTool({ name: 'maschine', arguments: a });
    assert.ok(!r.isError, JSON.stringify(r.content).slice(0, 300));
    assert.ok(r.content[0].text.length < 1000, `${a.aktion}: ${r.content[0].text.length} characters`);
    return r.content[0].text;
  };
  const kanal = await ruf({ aktion: 'kanal', platz: 6, ziel: 1, duck: 0.7 });
  assert.ok(kanal.startsWith('{"ok":true,"abgelehnt":["duck"],"text":"DUCK needs a second track"'), kanal);
  assert.deepEqual(JSON.parse(kanal), { ok: true, abgelehnt: ['duck'], text: 'DUCK needs a second track', rev: 7, kern: { regler: 'ok' }, gruppe_id: 'g1' });
  assert.deepEqual(JSON.parse(await ruf({ aktion: 'leeren', platz: 6 })), { ok: true, rev: 8, gruppe_id: 'g1' });
  assert.deepEqual(JSON.parse(await ruf({ aktion: 'modul', platz: 6, werk: 'acid' })), { ok: true, rev: 9, gruppe_id: 'g1', bericht: { gruppe_id: 'g1', zellen: 4 },
    spuren: [{ nr: 1, spur_id: 's1', name: 'F.1' }, { nr: 2, spur_id: 's2', name: 'F.2' }] });
  assert.deepEqual(JSON.parse(await ruf({ aktion: 'befehle', platz: 6, befehle: [{ befehl: 'maschine_aendern', swing: 60 }] })),
    { ok: true, rev: 10, gruppe_id: 'g1', hinweise: ['gain'] });
});

test('lowline: neu takes the type, the schema lists it, and the text with the bass notation is sent unchanged', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  assert.deepEqual(w.inputSchema.properties.typ.enum, ['rb338', 'takt16', 'lowline', 'rawline', 'frei']);
  for (const wort of ['lowline', 'acc slide penv penvd mod tune', 'richtung', 'n/8', 'bass']) {
    assert.ok(voll(w).includes(wort), `description names ${wort}`);
  }
  const r = await c.callTool({ name: 'maschine', arguments: { aktion: 'neu', platz: 3, typ: 'lowline' } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual(gesehen.at(-1), { methode: 'POST', pfad: '/maschine/neu', quelle: 'cypher', koerper: { platz: 3, typ: 'lowline' } });
  const text = 'muster 1\nspur 1\nrichtung pp2\nnoten bass 1/16 c1^ d1 . . e1 . . .\nwerte acc 1/16 1 . . . 1\nbed bass 1/16 3/8 . . . 5/8\n';
  const s = await c.callTool({ name: 'maschine', arguments: { aktion: 'text', platz: 3, text } });
  assert.ok(!s.isError, JSON.stringify(s.content));
  assert.deepEqual(gesehen.at(-1), { methode: 'POST', pfad: '/maschine/text', quelle: 'cypher', koerper: { platz: 3, text } });
});

test('text: a write answers in short; voll: true adds the written patterns as text', async (t) => {
  const zellen = [{ spur: 1, slot: 2, zelle: { name: 'A02', noten: [{ beat: 0, ton: 36, vel: 100, laenge: 0.2 }] } }];
  const antwort = { ok: true, rev: 7, gruppe_id: 'g1', zellen, patterns: [2, 3], tracks: [1], notes: 1, warnings: [] };
  const { c, gesehen } = await aufbau(t, (m, u) => (m === 'POST' && u === '/maschine/text' ? [200, antwort]
    : u.startsWith('/maschine/text?') ? [200, { text: `muster ${/muster=(\d+)/.exec(u)[1]}  1bar\n` }] : null));
  const kurz = await c.callTool({ name: 'maschine', arguments: { aktion: 'text', platz: 1, text: 'muster 2\nspur 1\nnoten a 1/16 c1\n' } });
  const { zellen: _z, ...ohne } = antwort;
  assert.deepEqual(JSON.parse(kurz.content[0].text), ohne);
  const ganz = JSON.parse((await c.callTool({ name: 'maschine', arguments: { aktion: 'text', platz: 1, text: 'muster 2\n', voll: true } })).content[0].text);
  assert.equal(ganz.text, 'muster 2  1bar\nmuster 3  1bar\n');
  assert.equal(ganz.zellen, undefined);
  assert.deepEqual(gesehen.slice(-2).map((g) => g.pfad), ['/maschine/text?platz=1&muster=2', '/maschine/text?platz=1&muster=3']);
  assert.match((await c.listTools()).tools.find((x) => x.name === 'maschine').inputSchema.properties.voll.description, /text/);
});

test('lowline: proj_aendern names the type in maschine_neu', async (t) => {
  const { c } = await aufbau(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'proj_aendern');
  assert.match(projAendernVoll(voll(w)), /lowline = one LOWLINE bass track/);
});

test('rawline: neu takes the type, the schema lists it and the new aktionen, the text names RAWLINE, its lanes, L tokens and schritt', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'maschine');
  const e = w.inputSchema.properties;
  assert.deepEqual(e.typ.enum, ['rb338', 'takt16', 'lowline', 'rawline', 'frei']);
  for (const a of ['zufall', 'mutiere', 'midi_hinaus', 'midi_herein']) assert.ok(e.aktion.enum.includes(a), a);
  assert.deepEqual(e.modus.enum, ['overdub', 'ersetzen', 'noten', 'akzente', 'alles']);
  assert.deepEqual([e.seed.minimum, e.seed.maximum, e.staerke.exclusiveMinimum, e.staerke.maximum], [0, 4294967295, 0, 1]);
  assert.equal(e.staerke.minimum, undefined, 'staerke 0 is refused by the command');
  assert.match(voll(e.spur), /zufall.*mutiere.*midi_herein/);
  assert.match(voll(e.label), /zufall.*mutiere.*midi_herein/);
  assert.match(voll(e.name), /only with daten_b64/);
  assert.ok(e.daten_b64);
  assert.ok(e.datei, 'datei is in the schema');
  for (const wort of ['RAWLINE', 'rawline', 'except k31', 'acc|slide', 'L2', 'L16', 'schritt 1/8', '1/16t', 'zufall', 'mutiere', 'midi_hinaus', 'midi_herein',
    'schleife', 'durchlauf_zu_lang', '256 beats', 'seed']) {
    assert.ok(voll(w).includes(wort) || JSON.stringify(e).includes(wort), `description names ${wort}`);
  }
  const text = 'muster 1 1bar\nspur 1\nschritt 1/16\nnoten bass 1/16 c1!L8 . d1^ . e1 . . .\nwerte acc 1/16 1 . . . . . . .\n';
  assert.ok(!(await c.callTool({ name: 'maschine', arguments: { aktion: 'neu', platz: 2, typ: 'rawline' } })).isError);
  assert.deepEqual(gesehen.at(-1).koerper, { platz: 2, typ: 'rawline' });
  assert.ok(!(await c.callTool({ name: 'maschine', arguments: { aktion: 'text', platz: 2, text } })).isError);
  assert.deepEqual(gesehen.at(-1), { methode: 'POST', pfad: '/maschine/text', quelle: 'cypher', koerper: { platz: 2, text } });
  const dazu = [{ beat: 0, laenge: 0.2, ton: 36, vel: 127, schleife: 8 }];
  assert.ok(!(await c.callTool({ name: 'maschine', arguments: { aktion: 'noten', platz: 2, spur: 1, slot: 1, dazu } })).isError);
  assert.deepEqual(gesehen.at(-1).koerper.dazu, dazu, 'a note carries its loop roll');
  const z = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, schritt: 0.125, richtung: 'pp', noten: [{ beat: 0, laenge: 0.2, ton: 36, vel: 100,
    schleife: 4 }] };
  assert.ok(!(await c.callTool({ name: 'maschine', arguments: { aktion: 'zelle', platz: 2, spur: 1, slot: 1, zelle: z } })).isError);
  assert.deepEqual(gesehen.at(-1).koerper.zelle, z, 'a cell carries schritt and notes with schleife');
});

test('rawline: proj_aendern names the type in maschine_neu and the three new commands', async (t) => {
  const { c } = await aufbau(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'proj_aendern');
  const t0 = projAendernVoll(voll(w));
  assert.match(t0, /rawline = one RAWLINE bass track/);
  for (const b of ['maschine_zufall', 'maschine_mutiere', 'maschine_midi_herein']) assert.ok(t0.includes(b), b);
});
