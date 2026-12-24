// The strip of the loop player starts open (pult.json strip_fader_default_db): the core reports a row only when it leaves its default, so every
// reader that has no report of loops/1/fader has to take 0 dB, not the closed -200 of the other places. One derived helper (pultFaderDefault).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pultContainerPfad, pultPlaceKinds, pultBusPfad, pultFaderDefault, pultFaderClosedDb } from '../../contract/pult.ts';
import * as pageTable from '../public/pult.js';
import { REGLER } from '../../conductor/src/controls_info.ts';
import { Spiegel } from '../../conductor/src/mirror.ts';
import { REGLER as MOCK_REGLER } from '../../contract/mock_core/contract.mjs';
import { kanalOffen } from '../hand_operation.ts';
import { kanalPegelDb } from '../areas/sendung/titel_beobachter.ts';
import { kanalOffen as pageChannelOpen } from '../public/slots.js';
import { vorgabe, GRIFF } from '../public/curves.js';
import { aufbauZumLaden } from '../setup.ts';
import { aufbauOrdnerVorgabe } from '../paths.ts';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz, TEST_INSTANZ } from './support/instance.mjs';

belegeTestInstanz();
const LOOPS = pultContainerPfad.filter((_, i) => pultPlaceKinds[i] === 'loops');
const CLOSED = [...pultContainerPfad.filter((k) => !LOOPS.includes(k)), ...pultBusPfad];

test('the helper: 0 dB for the loop player strip, closed for every other place, bus and unknown strip; page and server tables agree', () => {
  assert.ok(LOOPS.length > 0);
  for (const k of LOOPS) assert.equal(pultFaderDefault(k), 0, k);
  for (const k of [...CLOSED, 'erz/1', 'nothing']) assert.equal(pultFaderDefault(k), pultFaderClosedDb, k);
  for (const k of [...LOOPS, ...CLOSED]) assert.equal(pageTable.pultFaderDefault(k), pultFaderDefault(k), k);
});

test('the control tables of conductor and core stand-in carry the default of the place kind; an unreported row reads as its default', () => {
  const spiegel = new Spiegel(() => 0);
  for (const k of [...LOOPS, ...CLOSED]) {
    assert.equal(REGLER.get(`${k}/fader`).vorgabe, pultFaderDefault(k), `conductor ${k}`);
    assert.equal(MOCK_REGLER.get(`${k}/fader`).vorgabe, pultFaderDefault(k), `mock core ${k}`);
    assert.equal(spiegel.wert(`${k}/fader`), pultFaderDefault(k), `mirror ${k}`);
  }
});

test('open or closed without a report: the loop strip counts as open, on the server, on the page and for the live title', () => {
  for (const k of [...LOOPS, ...CLOSED]) {
    const open = LOOPS.includes(k);
    assert.equal(kanalOffen({}, k), open, `server ${k}`);
    assert.equal(pageChannelOpen({}, k), open, `page ${k}`);
    assert.equal(kanalPegelDb({}, k), pultFaderDefault(k), `title ${k}`);
  }
  for (const k of LOOPS) assert.equal(kanalOffen({ [`${k}/fader`]: -200 }, k), false, 'a reported closed strip is closed');
});

test('the page draws the unreported loop fader at the top, every other fader at the bottom', () => {
  for (const k of LOOPS) assert.equal(GRIFF.fader.stellung(vorgabe(`${k}/fader`)), 1, k);
  for (const k of CLOSED) assert.equal(GRIFF.fader.stellung(vorgabe(`${k}/fader`)), 0, k);
});

test('a setup without a loop strip entry does not move the loop fader, also when its scene holds it closed', () => {
  const other = CLOSED[0];
  const a = { v: 1, geschrieben: 'x', aufbau: { bpm: 128, kanaele: { [other]: -6 }, graphen: {}, live_oeffnen: true },
    szene: { v: 1, takt: 1, muster: {}, regler: Object.fromEntries(LOOPS.map((k) => [`${k}/fader`, -200])), graphen: {} } };
  const { szene, kanaele } = aufbauZumLaden(a);
  assert.deepEqual(kanaele.map((k) => k.kanal), [other]);
  for (const k of LOOPS) assert.equal(`${k}/fader` in szene.regler, false, 'and the scene row does not reach the core either');
});

test('page server: once the core replays its stand the loop strip stands at 0 in /lage, scenes and setups; a reported close stays closed', { timeout: 60000 }, async (t) => {
  const folder = aufbauOrdnerVorgabe(TEST_INSTANZ);
  const clean = () => fs.rmSync(folder, { recursive: true, force: true });
  clean();
  t.after(clean);
  const s = await echterServer(t, 'loopstrip', 17);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  const rows = async () => (await s.lage()).regler;
  const welcome = (generation, sample) => s.o.vomKern({ adresse: '/k/willkommen', felder: { protokoll: 1, generation, sample, beat: 0, bpm: 128, kern_version: 'test' } });
  // the first hello of a generation (net.cpp hallo): welcome, then /e/kanal_limiter, then the remembered rows
  const hello = (generation, sample) => { welcome(generation, sample); s.o.vomKern({ adresse: '/e/kanal_limiter', felder: { gebaut: 0, latenz_samples: 0 } }); };
  for (const k of LOOPS) assert.equal(`${k}/fader` in (await rows()), false, 'no claim before the core has spoken');
  // a welcome without a replay (the core still knows this subscriber: the page server came back within the timeout) says nothing about any row
  welcome(1, 24000);
  for (const k of LOOPS) assert.equal(`${k}/fader` in (await rows()), false, 'no claim without the replay');
  hello(1, 48000);
  for (const k of LOOPS) assert.equal((await rows())[`${k}/fader`], 0, k);
  for (const k of CLOSED) assert.equal(`${k}/fader` in (await rows()), false, `${k} stays absent`);

  // a setup and its scene take the open strip along
  const cypher = { 'x-djk-quelle': 'cypher' };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  let r = await s.post('/aufbau', { aktion: 'sichern', name: 'open' }, cypher);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  let stored = JSON.parse(fs.readFileSync(path.join(folder, 'open.json'), 'utf8'));
  for (const k of LOOPS) assert.deepEqual([stored.aufbau.kanaele[k], stored.szene.regler[`${k}/fader`]], [0, 0], k);

  // closed on purpose: the report wins, a later heartbeat and a later replay marker leave it, the setup does not store it and says so
  for (const k of LOOPS) s.o.vomKern({ adresse: '/e/regler', felder: { pfad: `${k}/fader`, wert: -200, halter: 'frei', sample: 50000, beat: 1 } });
  hello(1, 96000);
  for (const k of LOOPS) assert.equal((await rows())[`${k}/fader`], -200, k);
  r = await s.post('/aufbau', { aktion: 'sichern', name: 'closed' }, cypher);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  stored = JSON.parse(fs.readFileSync(path.join(folder, 'closed.json'), 'utf8'));
  for (const k of LOOPS) {
    assert.equal(k in stored.aufbau.kanaele, false, k);
    assert.ok(r.j.warnung.some((w) => w.kanal === k), JSON.stringify(r.j.warnung));
  }

  // a new core generation without a stored row: the strip is back at its default
  hello(2, 480);
  for (const k of LOOPS) assert.equal((await rows())[`${k}/fader`], 0, k);
});
