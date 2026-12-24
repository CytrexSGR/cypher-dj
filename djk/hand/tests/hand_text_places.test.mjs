// F3 T6: the texts and checks that name the console places (instructions, overview, level answers, help table), pinned as literals that were
// checked by hand against contract/pult.json while the lists are read from the generated console lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { masterStillSatz } from '../hand_signal.ts';
import { streifenZuSatz } from '../hand_klingt.ts';
import { baueUeberblick } from '../hand_ueberblick.ts';
import { BEFEHLE_HILFE } from '../commands_help.ts';
import { pultPlaceIds } from '../../contract/pult.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

// a stub page server that answers 404 to everything (the instructions do not need a page)
async function aufbau(t) {
  const s = http.createServer((q, a) => { q.resume(); q.on('end', () => { a.writeHead(404, { 'content-type': 'application/json' }); a.end('{"fehler":"unbekannt"}'); }); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return c;
}

test('T6-1 the instructions name every place, what each can hold, and the loop player place', async (t) => {
  const c = await aufbau(t);
  assert.ok(c.getInstructions().includes('Nine DJ places A to L (strips deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1). A to H hold the Strudel module, a SEQ deck or a groove machine, A, B, C and D also a track or stems; a stream sounds through its place. L is the loop player (tools loopdeck and session): loops on the core beat.'));
});

const kan = (o) => Object.fromEntries(Object.entries(o).map(([k, db]) => [k, { n: 9, max_db: db }]));
const KOPF = 'the master is silent but grp/1 carries level: ';
const ALLE = 'a container fader is closed (read lage deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8 or loops/1 fader)';

test('T6-2 masterStillSatz: no project and a group on no place name every strip, a group on place 3 names pad/1/fader', () => {
  const k = kan({ master: -120, 'grp/1': -10 });
  assert.equal(masterStillSatz(k, null), KOPF + ALLE);
  assert.equal(masterStillSatz(k, { plaetze: [{}, {}, { gruppe: 'g1' }, {}], gruppen: [{ id: 'g1', nr: 1 }] }), KOPF + 'a container fader is closed (read lage pad/1/fader)');
  const an = (i) => ({ plaetze: Array.from({ length: 10 }, (_, n) => (n === i ? { gruppe: 'g1' } : {})), gruppen: [{ id: 'g1', nr: 1 }] });
  assert.equal(masterStillSatz(k, an(4)), KOPF + 'a container fader is closed (read lage place/5/fader)');
  assert.equal(masterStillSatz(k, an(9)), KOPF + ALLE, 'a tenth place has no strip');
});

const kn = (db) => ({ n: 9, max_db: db, median_db: db });
const projekt = {
  plaetze: [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'strudel', gruppe: 'g-s' }, { typ: 'loops', gruppe: 'g-m' }, { typ: 'strudel', gruppe: 'g-x' }],
  gruppen: [{ id: 'g-s', nr: 1 }, { id: 'g-m', nr: 2 }, { id: 'g-x', nr: 3 }],
  spuren: [{ art: 'strom', strom: 3, nr: 12, ausgang: { art: 'gruppe', id: 'g-s' } }, { art: 'strom', strom: 9, nr: 14, ausgang: { art: 'gruppe', id: 'g-x' } }],
};

test('T6-3 streifenZuSatz: place 3 gives C and pad/1, place 5 gives E and place/5, an open strip gives nothing', () => {
  const lage = { regler: { 'pad/1/fader': -90, 'deck/1/fader': -90 } };
  assert.equal(streifenZuSatz(3, { master: kn(-200) }, lage, projekt),
    'the master is silent, so this level is not heard: place C: fader at -90 dB holds the sound back: its whole strudel place is silent while the strip is closed. Open it as a ramp, e.g. regler pad/1/fader -8 4 (to -8 dB over 4 bars), and set the level the mix needs after');
  assert.equal(streifenZuSatz(9, { master: kn(-200) }, lage, projekt), null, 'place E: no closed fader known');
  assert.match(streifenZuSatz(9, { master: kn(-200) }, { regler: { 'place/5/fader': -90 } }, projekt), /place E: fader at -90 dB .* regler place\/5\/fader -8 4/s);
  assert.equal(streifenZuSatz(3, { master: kn(-200) }, { regler: { 'pad/1/fader': -6 } }, projekt), null);
});

const leer = { lage: null, strudel: {}, graphen: null, graphPlaetze: null, routing: null, maschine: null, loopdeck: null, mitschnitt: null, pegel: null, kits: null, loops: null, bestand: null, presets: null, klang: null };

test('T6-4 baueUeberblick: places with letters and strips (place E listed, a tenth entry dropped), machines and the loop player by letter, sends and own colour types by key', () => {
  const l = {
    uhr: { beat: 0, takt: 1, schlag: 1, bpm: 124 }, ki: { gestoppt: false },
    plaetze: [{ typ: 'maschine' }, { typ: 'seq' }, { typ: 'strudel' }, { typ: 'loops' }, { typ: 'strudel' }],
    regler: { 'deck/1/fader': 0, 'pad/1/fader': -80, 'pad/1/trim': 8, 'pad/2/trim': -9, 'erz/5/send/3': -12, 'erz/1/send/1': -6, 'erz/1/send/4': -1, 'erz/2/send/2': -200, 'color/art': 2, 'pad/2/color/art': 4, 'bus/3/color/art': 1, 'erz/9/color/art': 0, 'deck/1/color/art': -1 },
    studio: { stroeme: [] },
  };
  const j = baueUeberblick({
    ...leer, lage: l, maschine: { 1: { typ: 'rb338', spuren: [] }, 4: { typ: 'lowline', spuren: [] } },
    loopdeck: { player: { place: 4, tracks: [{ zellen: [{}, null] }] } },
    pegel: { sek: 3, kanaele: { 'deck/1': { max_db: -10 }, 'pad/1': { max_db: -200 }, 'pad/2': { max_db: -20 } } },
    graphPlaetze: { plaetze: [{ id: 'fx/3', graph: null }, { id: 'fx/4', graph: null }, { id: 'strom/5', graph: null }] },
  });
  assert.deepEqual(j.plaetze, [
    { platz: 'A', streifen: 'deck/1', typ: 'maschine', inhalt: 'rb338', fader_db: 0, signal: true },
    { platz: 'B', streifen: 'deck/2', typ: 'seq', signal: false },
    { platz: 'C', streifen: 'pad/1', typ: 'strudel', fader_db: -80, trim_db: 8, signal: false },
    { platz: 'D', streifen: 'pad/2', typ: 'loops', trim_db: -9, signal: true },
    { platz: 'E', streifen: 'place/5', typ: 'strudel', signal: false },
  ]);
  const zehn = baueUeberblick({ ...leer, lage: { ...l, plaetze: Array.from({ length: 10 }, () => ({ typ: 'leer' })) } });
  assert.deepEqual(zehn.plaetze.map((x) => x.platz), [...pultPlaceIds]);
  assert.deepEqual(j.maschinen, [{ platz: 'A', typ: 'rb338', signal: true }, { platz: 'D', typ: 'lowline', signal: true }]);
  assert.deepEqual(j.loopplayer, { platz: 'D', tracks: 1, zellen: 1, von: 2, signal: true });
  assert.deepEqual(j.effekte.sendet, { 'strom/1': [1, 4], 'strom/5': [3] });
  assert.deepEqual(j.effekte.farb_effekt.eigen, { 'pad/2': 'NOISE', 'bus/3': 'SPACE', 'erz/9': 'FILTER' });
  assert.deepEqual(j.hinweise, [
    'place C: fader at -80 dB holds the sound back: its whole strudel place is silent while the strip is closed. Open it as a ramp, e.g. regler pad/1/fader -8 4 (to -8 dB over 4 bars), and set the level the mix needs after',
    'place C: trim 8 dB is far from 0',
    'place D: trim -9 dB is far from 0',
  ]);
});

test('T6-5 the help table names the internal inputs of an audio track as before', () => {
  const treffer = Object.values(BEFEHLE_HILFE).filter((e) => e.text.includes('eingang? ({art: intern, name: '));
  assert.equal(treffer.length, 1);
  assert.ok(treffer[0].text.includes('name: erz/1|erz/2|erz/3|erz/5|erz/6|erz/7|pad/1|pad/2|deck/1|deck/2|place/5|place/6|place/7|place/8|loops/1}'));
});
