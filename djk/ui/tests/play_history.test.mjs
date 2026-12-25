// Play history (HISTORY tab, GET /history): what counts as audible on the master, the 30 second rule, evenings, the title list with time marks
// that fit a REC MIX recording, the cap of the file, and the area on a running page server.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pultContainerPfad, pultPlaceKinds } from '../../contract/pult.ts';
import { masterDb, audibleItems, HEARD_DB } from '../areas/history/audible.ts';
import { PlayLog, HEARD_AFTER_MS, GAP_MS, MAX_LINES, eveningOf, tracklist } from '../areas/history/play_log.ts';
import { TMP, postJson, geladenesDeck, warte, NIGHTSHIFT } from './server_test_help.mjs';

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('masterDb: strip level after fader, crossfader weight, bus fader and master level', () => {
  assert.equal(masterDb('deck/1', -6, {}), -6);
  assert.equal(masterDb('deck/1', -6, { 'master/pegel': -10 }), -16);
  assert.equal(masterDb('deck/1', -6, { 'deck/1/xseite': 0, xfader: 1 }), -Infinity, 'side A with the crossfader on B');
  assert.ok(Math.abs(masterDb('deck/1', -6, { 'deck/1/xseite': 0, xfader: 0.5 }) - -12.02) < 0.01);
  assert.equal(masterDb('deck/1', -6, { 'deck/1/xseite': 2, xfader: 1 }), -6);
  assert.equal(masterDb('deck/1', -6, { 'deck/1/xseite': 1, xfader: 1 }), -6, 'THRU ignores the crossfader');
  assert.equal(masterDb('deck/1', -6, { 'deck/1/ziel': 2 }), -206, 'a bus starts closed');
  assert.equal(masterDb('deck/1', -6, { 'deck/1/ziel': 2, 'bus/2/fader': -3, 'deck/1/xseite': 0, xfader: 1 }), -9, 'on a bus the side of the bus counts');
});

const project = {
  live: true,
  plaetze: [{ typ: 'track' }, { typ: 'maschine', gruppe: 'g2' }, { typ: 'strudel', gruppe: 'g3' }, { typ: 'seq', gruppe: 'g4' },
    { typ: 'stems', gruppe: 'g5' }, { typ: 'input', device: 'S8' }],
  gruppen: [{ id: 'g2', name: 'RAWLINE 1' }, { id: 'g3', name: 'Strudel', strudel: {} }, { id: 'g4', name: 'SEQ C' },
    { id: 'g5', name: 'Module', modul: { id: 'm7', titel: 'Deep water' } }],
  spuren: [{ nr: 11, art: 'strom', strom: 1, ausgang: { id: 'g3' } }, { nr: 12, art: 'strom', strom: 2, ausgang: { id: 'g3' } },
    { nr: 13, art: 'strom', strom: 3, ausgang: { id: 'g3' } }],
};
const studio = (levels, extra = {}) => ({
  levels: Object.fromEntries(Object.entries(levels).map(([k, v]) => [k, { max_db: v }])), regler: {},
  decks: { 1: { status: 2, material_id: 'abc', basis_bpm: 128, fassung: 1 } }, containerArt: [1, 2, 2, 2, 2, 3, 0, 0, 0], project,
  loopCells: () => [{ nr: 21, name: 'Amen 4 beats', sha256: 'f'.repeat(64) }, { nr: 22, name: 'Silent cell', sha256: 'e'.repeat(64) }],
  streamLabel: (n) => ({ 1: 'dub chords', 2: 'sub' })[n] ?? null, ...extra,
});

// meter channels: the strips in place order from the pult table, the tracks and streams by their numbers
const [first, ...strips] = pultContainerPfad;
const loopStrip = pultContainerPfad[pultPlaceKinds.indexOf('loops')];
const meters = (prefix, pairs) => Object.fromEntries(pairs.map(([nr, db]) => [`${prefix}/${nr}`, db]));

test('audibleItems: only what sounds on the master, each kind with its name', () => {
  assert.deepEqual(audibleItems(studio({ [first]: -8 })), [{ key: 'track:abc', kind: 'track', place: 'A', material_id: 'abc', basis_bpm: 128, fassung: 1 }]);
  assert.deepEqual(audibleItems(studio({ [first]: HEARD_DB - 1 })), [], 'too quiet');
  assert.deepEqual(audibleItems(studio({ [first]: -8 }, { decks: { 1: { status: 1, material_id: 'abc' } } })), [], 'a standing deck');
  const all = audibleItems(studio({ ...Object.fromEntries([...strips.slice(0, 5), loopStrip].map((s) => [s, -8])),
    ...meters('spur', [[11, -12], [12, -90], [21, -9], [22, -200]]), ...meters('strom', [[2, -3], [3, -20]]) }));
  assert.deepEqual(all.map((x) => [x.kind, x.place, x.name]), [
    ['machine', 'B', 'RAWLINE 1'], ['strudel', 'C', undefined], ['seq', 'D', 'SEQ C'], ['module', 'E', 'Deep water'], ['loop', 'L', 'Amen 4 beats']]);
  assert.deepEqual(all[1].names, ['dub chords', 'stream 3'], 'a muted track is out, a stream without a label goes by its number');
  assert.equal(all[0].key, 'machine:g2');
  // a stopped stream has lost its label and only rings out: it is not a second name of what played
  const tail = audibleItems(studio({ [strips[1]]: -8, ...meters('spur', [[11, -12], [13, -30]]) }, { streamStopped: (n) => n === 3 }));
  assert.deepEqual(tail.find((x) => x.kind === 'strudel').names, ['dub chords']);
  assert.equal(all[3].key, 'module:m7');
});

const T0 = new Date(2026, 11, 23, 23, 0, 0).getTime();
const item = { key: 'track:abc', kind: 'track', place: 'A', material_id: 'abc', basis_bpm: 128, fassung: 1 };
const meta = () => ({ name: 'Nightshift', artist: 'Someone', bpm: 174, camelot: '8A' });
const newLog = (name, extra = {}) => new PlayLog({ file: path.join(TMP, name), ...extra });
const play = (log, from, seconds, items = [item], recording = null, m = meta) => { for (let s = 0; s <= seconds; s++) log.tick(T0 + (from + s) * 1000, items, m, recording); };

test('a line appears after 30 audible seconds, gaps under a minute belong to it, a longer pause starts a new one', () => {
  const log = newLog('h1.json');
  play(log, 0, HEARD_AFTER_MS / 1000 - 1);
  assert.equal(log.lines.length, 0, '29 seconds are not played');
  play(log, 30, 20);
  assert.equal(log.lines.length, 1);
  assert.equal(log.lines[0].at, T0, 'the time it became audible, not the time the line was written');
  assert.equal(log.lines[0].name, 'Nightshift');
  play(log, 100, 40);                                   // 50 s of silence: still the same play
  assert.equal(log.lines.length, 1);
  assert.equal(log.lines[0].until, T0 + 140_000);
  play(log, 141 + GAP_MS / 1000, 40);
  assert.equal(log.lines.length, 2);
  // a track that only flashes by never enters, however often
  for (let i = 0; i < 10; i++) play(log, 1000 + i * 100, 2, [{ ...item, key: 'track:zzz' }]);
  assert.equal(log.lines.length, 2);
  // the lines are on disk and a new server reads them
  log.save();
  assert.equal(newLog('h1.json').lines.length, 2);
});

test('a Strudel line collects the names it played', () => {
  const log = newLog('h2.json');
  const s = (names) => [{ key: 'strudel:C', kind: 'strudel', place: 'C', names }];
  play(log, 0, 35, s(['dub chords']), null, () => ({}));
  play(log, 36, 10, s(['sub', 'dub chords']), null, () => ({}));
  assert.equal(log.lines[0].name, 'dub chords, sub');
});

test('evenings run past midnight; the title list marks positions of the recording, else clock times', () => {
  assert.equal(eveningOf(new Date(2026, 11, 24, 3, 0).getTime()), '2026-12-23');
  assert.equal(eveningOf(new Date(2026, 11, 24, 8, 0).getTime()), '2026-12-24');
  const log = newLog('h3.json');
  play(log, 0, 60);                                                                        // 23:00, before the recording
  const rec = { datei: '/x/2026-12-23_23-02-00.wav', start_ms: T0 + 120_000 };
  play(log, 300, 60, [{ ...item, key: 'track:two' }], rec, () => ({ name: 'Second' }));      // 3:00 into the mix
  play(log, 4000, 60, [{ key: 'loop:x', kind: 'loop', place: 'L', name: 'Amen' }], rec, () => ({}));
  const [evening] = log.view(10);
  assert.equal(evening.date, '2026-12-23');
  assert.equal(evening.lines.length, 3);
  assert.equal(evening.exports.length, 1);
  assert.equal(evening.exports[0].recording, '2026-12-23_23-02-00');
  assert.equal(evening.exports[0].text, '03:00 Second\n1:04:40 Loop: Amen\n', 'what ran before the recording is not in the mix');
  assert.equal(tracklist(evening.lines, null), '23:00 Someone - Nightshift\n23:05 Second\n00:06 Loop: Amen\n');
});

test('a track still running when the recording starts stands at 00:00', () => {
  const log = newLog('h4.json');
  play(log, 0, 60);
  play(log, 61, 60, [item], { datei: '/x/mix.wav', start_ms: T0 + 90_000 });
  assert.equal(log.view(1)[0].exports[0].text, '00:00 Someone - Nightshift\n');
});

test('a recording export says where it ends: what ran later is not in it', () => {
  const log = newLog('h6.json');
  play(log, 0, 40, [item], { datei: '/x/short.wav', start_ms: T0 });
  play(log, 300, 60, [{ ...item, key: 'track:later' }], null, () => ({ name: 'Later' }));
  const [x] = log.view(1)[0].exports;
  assert.equal(x.end, T0 + 40_000);
  assert.equal(x.text, '00:00 Someone - Nightshift\n');
});

test('a restart of the page server goes on with the line that is still running', () => {
  const s = (names) => [item, { key: 'strudel:C', kind: 'strudel', place: 'C', names }];
  const before = newLog('h7.json');
  play(before, 0, 40, s(['dub, chords']), null, (i) => (i.kind === 'track' ? meta() : {}));
  before.save();
  const after = newLog('h7.json');                        // the new process, 10 s later
  play(after, 50, 40, s(['sub']), null, (i) => (i.kind === 'track' ? meta() : {}));
  assert.equal(after.lines.length, 2, 'one line per thing, not a second one after the restart');
  assert.deepEqual(after.lines.map((l) => [l.name, l.at, l.until]), [['Nightshift', T0, T0 + 90_000], ['dub, chords, sub', T0, T0 + 90_000]]);
  after.save();
  const much = newLog('h7.json');                         // and one that was off for longer than a break
  play(much, 91 + GAP_MS / 1000, 40);
  assert.equal(much.lines.length, 3);
});

test('the same track on two decks counts once: 30 seconds stay 30 seconds', () => {
  const log = newLog('h8.json');
  const twice = [item, { ...item, place: 'B' }];
  play(log, 0, HEARD_AFTER_MS / 1000 - 1, twice);
  assert.equal(log.lines.length, 0);
  play(log, 30, 1, twice);
  assert.equal(log.lines.length, 1);
  assert.equal(log.lines[0].place, 'A');
});

test('the file is capped', () => {
  const file = path.join(TMP, 'h5.json');
  const lines = Array.from({ length: MAX_LINES + 50 }, (_, i) => ({ id: i + 1, at: T0 + i * 1000, until: T0 + i * 1000, kind: 'loop', name: `l${i}`, place: 'L' }));
  fs.writeFileSync(file, JSON.stringify({ version: 1, lines, recordings: [] }));
  const log = new PlayLog({ file });
  play(log, 100_000, 40);
  log.save();
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.lines.length, MAX_LINES);
  assert.equal(onDisk.lines.at(-1).name, 'Nightshift');
  fs.writeFileSync(file, '{ broken');
  assert.equal(new PlayLog({ file }).lines.length, 0, 'a broken file starts empty');
});

test('page server: a playing deck on an open strip enters GET /history with its title and load data', async (t) => {
  const { o, url } = await geladenesDeck(t);
  assert.deepEqual((await (await fetch(`${url}/history`)).json()).evenings, []);
  o.stand.decks['1'] = { ...o.stand.decks['1'], status: 2 };
  const from = Date.now();
  for (let s = 0; s <= 40; s++) {   // well past the 30 s: on a loaded machine a tick can miss the meter window
    o.pegelPuffer.nimm({ kanal: 'deck/1', spitze_db: -9 });
    o.history.tick(from + s * 1000);
  }
  await warte(20);
  const h = await (await fetch(`${url}/history`)).json();
  assert.equal(h.evenings.length, 1);
  const [line] = h.evenings[0].lines;
  assert.equal(line.kind, 'track');
  assert.equal(line.material_id, NIGHTSHIFT);
  assert.equal(line.name, 'nightshift');
  assert.ok(line.bpm > 0, 'a track that is only in the prepared stock brings its BPM too');
  assert.equal(line.place, 'A');
  assert.match(h.evenings[0].exports[0].text, /^\d\d:\d\d nightshift\n$/);
  assert.equal(h.running, null);
  assert.equal((await postJson(url, '/history', {})).code, 405);
});
