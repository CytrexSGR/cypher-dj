// External instruments, the page server (spec 2026-12-23 I5, I6, I12; plan slices 3 and 4): the clock of a device port follows the places of the open live project,
// RUN, the lead typed in or measured by ALIGN. The core is a double here: it answers every command with a receipt, its state with /e/ext and a probe with
// /e/ext/probe after the answers a test gives it (-1: nothing heard).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { instrumentBereich } from '../areas/live/instrument.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { setzeLead, setzeMidiOut } from '../areas/devices/change.ts';
import { setUpDevice } from '../areas/devices/setup.ts';
import { findInput } from '../areas/devices/place_input.ts';
import { pultDevicePorts } from '../../contract/pult.ts';

const [P1, P2] = pultDevicePorts;
const CABLE = 'Midi-Bridge:S8 MIDI 1 (playback)', CABLE2 = 'Midi-Bridge:UM-ONE MIDI 1 (playback)';
const ERK = { midi: [], audio: [{ knoten: 'alsa_input.usb-S8', beschreibung: 'S8', zustand: 'idle', kanaele: 8, usb: { vendor: '0x17cc', produkt: '0x1370' },
  ports: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `S8:capture_AUX${i}`) }] };
const lead = (samples) => ({ samples, quantum: 256, by: 'align', measured_at: '2026-12-23T00:00:00.000Z' });
const instrument = (k, i, name, to, channel = 1) => setzeMidiOut(setUpDevice(k, 'andreas', { input: `alsa_input.usb-S8#${i}`, kind: 'instrument', name }, ERK, [], true).konfig,
  'andreas', { k: i, to, channel });

/** The studio of a test: two instruments (Box A on cable 1, channel 10; Box B on cable 2) and a microphone, places A = Box A, B = Box B. */
function studio({ places = ['Box A', null, null], konfig } = {}) {
  const speicher = new GeraeteSpeicher(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inst-')), 'geraete.json'));
  let k = instrument(instrument(standard(), 1, 'Box A', CABLE, 10), 2, 'Box B', CABLE2);
  k = setUpDevice(k, 'andreas', { input: 'alsa_input.usb-S8#3', kind: 'mic', name: 'Voice' }, ERK, [], true).konfig;
  speicher.schreibe(konfig ? konfig(k) : k);
  const projekt = { live: true, plaetze: [] };
  const place = (names) => { projekt.plaetze = names.map((n) => (n ? { typ: 'input', device: n } : { typ: 'empty' })); };
  place(places);
  const s = { speicher, projekt, place, sent: [], quelle: 'andreas', receipt: { status: 3, grund: '' }, answers: [], changed: 0, verteilt: [], offen: { projekt }, hold: null };
  let id = 0;
  const port = {};   // what the core holds per device port
  const state = (p) => (port[p] ??= { port: p, uhr: 0, lauf: 0, lead: 0 });
  const ctx = {
    sende(adresse, felder) {
      const g = { id: ++id, adresse, felder: { quelle: s.quelle, ...felder } };
      s.sent.push(g);
      const f = felder;
      if (s.receipt === null || s.receipt.status !== 3) return g.id;
      if (adresse === '/k/ext/clock') { state(f.port).uhr = f.an; if (!f.an) state(f.port).lauf = 0; }
      if (adresse === '/k/ext/run') state(f.port).lauf = f.an ? 1 : 0;
      if (adresse === '/k/ext/lead') state(f.port).lead = f.samples;
      if (adresse === '/k/ext/probe') {
        const samples = s.answers.length ? s.answers.shift() : -1;
        const answer = () => s.b.ereignis('/e/ext/probe', { id: BigInt(g.id), port: f.port, samples, quantum: 256 });
        if (s.hold) s.hold.push(answer); else setImmediate(answer);
      } else setImmediate(() => s.b.ereignis('/e/ext', { ...state(f.port) }));
      return g.id;
    },
    warteQuittung: async () => s.receipt,
    quelle: () => s.quelle,
    kiGestoppt: () => false,
    verteile: (e) => s.verteilt.push(e),
    log: () => {},
  };
  s.bpm = 128;
  s.b = instrumentBereich(ctx, { offen: () => s.offen }, { speicher, inputsChanged: async () => { s.changed++; }, bpm: () => s.bpm, pauseMs: 0, probeWaitMs: 500 });
  s.core = state;
  s.tick = () => new Promise((ok) => setImmediate(() => setImmediate(ok)));
  s.ext = (adresse) => s.sent.filter((x) => x.adresse === adresse).map((x) => x.felder);
  s.post = (pfad, daten) => new Promise((ok, nein) => {
    const route = s.b.routen().find((r) => r.pfad === pfad);
    const q = Object.assign(Readable.from([Buffer.from(JSON.stringify(daten))]), { headers: {}, method: 'POST', url: pfad });
    const a = { writeHead(c) { this.code = c; }, end(t) { ok({ code: this.code, j: JSON.parse(t) }); } };
    Promise.resolve(route.handler(q, a, new URL(pfad, 'http://x'))).catch(nein);
  });
  s.lead = (k) => speicher.lies().eingaenge[k - 1].lead;
  s.b.ereignis('/zustand/kern', { generation: 1, quantum: 256, ki_gestoppt: 0 });
  return s;
}

test('the clock of a device port runs while an instrument of its cable sits on a place', async () => {
  const s = studio();
  s.b.sync(); await s.tick();
  assert.deepEqual(s.ext('/k/ext/lead'), [{ quelle: 'andreas', port: P1, samples: 0 }]);
  assert.deepEqual(s.ext('/k/ext/clock'), [{ quelle: 'andreas', port: P1, an: 1 }]);
  s.b.sync(); await s.tick();
  assert.equal(s.sent.length, 2, 'nothing changed, nothing sent');
  s.place([null, 'Box B', 'Voice']); s.b.sync(); await s.tick();
  assert.deepEqual(s.ext('/k/ext/clock').slice(1), [{ quelle: 'andreas', port: P1, an: 0 }, { quelle: 'andreas', port: P2, an: 1 }]);
  const sent = s.sent.length;
  s.offen = { projekt: { live: false } }; s.b.sync(); await s.tick();   // a production project has no places: the core keeps playing the live ones
  assert.equal(s.sent.length, sent, 'the clock of a placed instrument stays on');
  s.offen = null; s.b.sync(); await s.tick();
  assert.equal(s.sent.length, sent, 'and with no project open');
});

test('with a production project open the instrument of a live place still starts and is told to a new core', async () => {
  const s = studio();
  s.b.sync(); await s.tick();
  s.offen = { projekt: { live: false } };
  s.b.reset();
  const r = await s.post('/instrument/run', { platz: 1, an: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(s.ext('/k/ext/clock').at(-1), { quelle: 'andreas', port: P1, an: 1 });
});

test('RUN after a core restart the studio did not notice: the clock goes out again before Start', async () => {
  const s = studio();
  s.b.sync(); await s.tick();
  const n = s.sent.length;
  s.core(P1).uhr = 0;   // the new core knows nothing, no event said so
  assert.equal((await s.post('/instrument/run', { platz: 1, an: true })).code, 200);
  assert.deepEqual(s.sent.slice(n).map((x) => x.adresse), ['/k/ext/lead', '/k/ext/clock', '/k/ext/run']);
  s.receipt = { status: 6, grund: 'ausserhalb_bereich' };
  const r = await s.post('/instrument/run', { platz: 1, an: true });
  assert.deepEqual([r.code, r.j.fehler], [409, 'instrument_not_ready'], JSON.stringify(r.j));
  assert.doesNotMatch(r.j.text, /allowed range/);
});

test('a device that is not connected: RUN and ALIGN say so, and a run ends when the device goes', async () => {
  const s = studio();
  s.b.ereignis('/zustand/ein', { verbunden: 0b110 });   // pair 1 (Box A) has no link
  for (const [pfad, d] of [['/instrument/run', { platz: 1, an: true }], ['/instrument/align', { platz: 1 }]]) {
    const r = await s.post(pfad, d);
    assert.deepEqual([r.code, r.j.fehler], [409, 'geraet_nicht_da'], `${pfad} ${JSON.stringify(r.j)}`);
    assert.match(r.j.text, /not connected/);
  }
  assert.deepEqual([s.ext('/k/ext/run'), s.ext('/k/ext/probe')], [[], []]);
  assert.equal((await s.post('/instrument/run', { platz: 1, an: false })).code, 200, 'stopping is always possible');
  s.b.ereignis('/zustand/ein', { verbunden: 0b111 });
  assert.equal((await s.post('/instrument/run', { platz: 1, an: true })).code, 200);
  await s.tick();
  const n = s.ext('/k/ext/run').length;
  s.b.ereignis('/zustand/ein', { verbunden: 0b111 });
  assert.equal(s.ext('/k/ext/run').length, n, 'connected: nothing to do');
  s.b.ereignis('/zustand/ein', { verbunden: 0b110 });
  assert.deepEqual(s.ext('/k/ext/run').slice(n), [{ quelle: 'andreas', port: P1, an: 0 }], 'RUN goes out with the device');
});

test('the agent does not start a cable that carries a device which was not released', async () => {
  const s = studio({ places: ['Box A', 'Box B'], konfig: (k) => { const x = setzeMidiOut(k, 'andreas', { k: 2, to: CABLE }); x.eingaenge[0].frei_fuer_cypher = true; return x; } });
  s.quelle = 'cypher';
  const r = await s.post('/instrument/run', { platz: 1, an: true });
  assert.deepEqual([r.code, r.j.fehler], [409, 'eingang_nicht_frei'], JSON.stringify(r.j));
  assert.deepEqual(s.ext('/k/ext/run'), []);
  const k = s.speicher.lies(); k.eingaenge[1].frei_fuer_cypher = true; s.speicher.schreibe(k);
  assert.equal((await s.post('/instrument/run', { platz: 1, an: true })).code, 200);
});

test('ALIGN: a first sound that comes later than a sixteenth is no delay: nothing is stored, the step is named', async () => {
  const s = studio({ konfig: (k) => setzeLead(k, 'andreas', 1, lead(900)) });
  s.answers = [12504, 12500, 12504, 12506, 12504];
  let r = await s.post('/instrument/align', { platz: 1 });
  assert.deepEqual([r.code, r.j.fehler], [409, 'align_too_late'], JSON.stringify(r.j));
  assert.match(r.j.text, /step 1/);
  assert.deepEqual(s.lead(1), lead(900));
  s.bpm = 170;   // a hit on step 2 sounds one sixteenth (4235 samples) after the start
  s.answers = [4600, 4600, 4600, 4600, 4600];
  r = await s.post('/instrument/align', { platz: 1 });
  assert.deepEqual([r.code, r.j.fehler], [409, 'align_too_late'], JSON.stringify(r.j));
  s.bpm = 128;
  s.answers = [4600, 4600, 4600, 4600, 4600];
  r = await s.post('/instrument/align', { platz: 1 });
  assert.deepEqual([r.code, r.j.samples], [200, 4600], JSON.stringify(r.j));
});

test('the lead of a cable is the largest one of its instruments on a place', async () => {
  const s = studio({ places: ['Box A', 'Box B'], konfig: (k) => setzeLead(setzeLead(setzeMidiOut(k, 'andreas', { k: 2, to: CABLE }), 'andreas', 1, lead(900)), 'andreas', 2, lead(1400)) });
  s.b.sync(); await s.tick();
  assert.deepEqual([s.core(P1).lead, s.core(P1).uhr], [1400, 1]);
  s.place(['Box A']); s.b.sync(); await s.tick();
  assert.equal(s.core(P1).lead, 900);
});

test('a new core is told everything again', async () => {
  const s = studio();
  s.b.sync(); await s.tick();
  const sent = s.sent.length;
  s.b.ereignis('/k/willkommen', { generation: 1 });
  s.b.sync(); await s.tick();
  assert.equal(s.sent.length, sent, 'the heartbeat of the same core changes nothing');
  s.b.ereignis('/e/neustart', { generation: 2 });
  s.b.sync(); await s.tick();
  assert.equal(s.sent.length, sent + 2);
});

test('RUN: the clock first, then Start on the port; the recording of a running instrument with a lead is not shifted', async () => {
  const s = studio({ konfig: (k) => setzeLead(k, 'andreas', 1, lead(900)) });
  let r = await s.post('/instrument/run', { platz: 1, an: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(s.sent.map((x) => x.adresse), ['/k/ext/lead', '/k/ext/clock', '/k/ext/run']);
  assert.deepEqual(s.ext('/k/ext/run'), [{ quelle: 'andreas', port: P1, an: 1 }]);
  await s.tick();
  const inputOf = () => s.b.decorate(findInput(s.speicher.lies(), 'Box A'));
  assert.deepEqual([inputOf().run, inputOf().clocked, inputOf().outdated, s.b.clockedPair(1)], ['waiting', true, false, true]);
  assert.ok(s.changed >= 1, 'the recording offset goes to the core again');
  assert.ok(s.verteilt.some((e) => e.a === 'inputs'), 'the page reads the places again');
  s.b.ereignis('/zustand/kern', { generation: 1, quantum: 512 });
  assert.equal(inputOf().outdated, true, 'measured at another block size');
  r = await s.post('/instrument/run', { platz: 1, an: false });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  await s.tick();
  // stopped, but the clock still runs: its own PLAY key follows it, and a recording armed before RUN must not be shifted either
  assert.deepEqual([inputOf().run, inputOf().clocked, s.b.clockedPair(1)], ['stopped', true, true]);
  s.place([null]); s.b.sync(); await s.tick();
  assert.deepEqual([inputOf().clocked, s.b.clockedPair(1)], [false, false], 'no clock: played to what one hears');
});

test('RUN is refused with a reason: no cable, no release for the agent, the core says no, the core is silent', async () => {
  const s = studio({ places: ['Box A', 'Voice', null] });
  const no = async (daten, code, grund) => { const r = await s.post('/instrument/run', daten); assert.deepEqual([r.code, r.j.fehler], [code, grund], JSON.stringify(r.j)); assert.ok(r.j.text.length > 10); };
  await no({ platz: 2, an: true }, 409, 'midi_cable_missing');
  await no({ platz: 3, an: true }, 409, 'midi_cable_missing');
  await no({ platz: 99, an: true }, 400, 'platz_ungueltig');
  await no({ platz: 1 }, 400, 'argument_ungueltig');
  s.quelle = 'cypher';
  await no({ platz: 1, an: true }, 409, 'eingang_nicht_frei');
  const k = s.speicher.lies(); k.eingaenge[0].frei_fuer_cypher = true; s.speicher.schreibe(k);
  assert.equal((await s.post('/instrument/run', { platz: 1, an: true })).code, 200);
  assert.equal(s.ext('/k/ext/run').at(-1).quelle, 'cypher', 'Stop Cypher stops what the agent started');
  s.quelle = 'andreas';
  s.receipt = { status: 6, grund: 'ki_gestoppt' };
  await no({ platz: 1, an: true }, 409, 'ki_gestoppt');
  s.receipt = null;
  await no({ platz: 1, an: true }, 409, 'kern_still');
  s.offen = null;
  await no({ platz: 1, an: true }, 409, 'kein_liveprojekt');
});

test('the lead typed in by hand is stored with the block size and sent at once', async () => {
  const s = studio();
  const r = await s.post('/instrument/lead', { platz: 1, ms: 12.5 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([s.lead(1).samples, s.lead(1).quantum, s.lead(1).by], [600, 256, 'hand']);
  await s.tick();
  assert.equal(s.core(P1).lead, 600);
  assert.equal(s.changed, 2, 'the stored lead and the clock that came on with it both change the recording offset');
  assert.equal((await s.post('/instrument/lead', { platz: 1, ms: -1 })).j.fehler, 'argument_ungueltig');
  assert.equal((await s.post('/instrument/lead', { platz: 1, ms: 501 })).j.fehler, 'argument_ungueltig');
  s.quelle = 'cypher';
  assert.equal((await s.post('/instrument/lead', { platz: 1, ms: 5 })).j.fehler, 'nur_andreas');
});

test('ALIGN: five Starts, the middle value is stored and sent; the cable and channel of the device are used', async () => {
  const s = studio();
  s.answers = [1000, 1004, 998, -1, 1002];
  const r = await s.post('/instrument/align', { platz: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.samples, r.j.lead_ms, r.j.how], [1001, 20.9, 'start']);
  assert.deepEqual([s.lead(1).samples, s.lead(1).quantum, s.lead(1).by], [1001, 256, 'align']);
  const probes = s.ext('/k/ext/probe');
  assert.equal(probes.length, 5);
  assert.deepEqual(probes[0], { quelle: 'andreas', port: P1, paar: 1, art: 0, kanal: 10, ton: 60 });
  await s.tick();
  assert.equal(s.core(P1).lead, 1001);
});

test('ALIGN: an instrument that stays quiet on Start is asked with a note', async () => {
  const s = studio();
  s.answers = [-1, -1, 300, 301, 300, 299, 300];
  const r = await s.post('/instrument/align', { platz: 1 });
  assert.deepEqual([r.code, r.j.samples, r.j.how], [200, 300, 'note'], JSON.stringify(r.j));
  assert.deepEqual(s.ext('/k/ext/probe').map((p) => p.art), [0, 0, 1, 1, 1, 1, 1]);
});

test('ALIGN: nothing heard or scattering answers store nothing and keep the old value', async () => {
  const s = studio({ konfig: (k) => setzeLead(k, 'andreas', 1, lead(900)) });
  let r = await s.post('/instrument/align', { platz: 1 });
  assert.deepEqual([r.code, r.j.fehler], [409, 'input_silent'], JSON.stringify(r.j));
  assert.deepEqual(s.ext('/k/ext/probe').map((p) => p.art), [0, 0, 1, 1]);
  s.answers = [100, 900, 1500, 2000, 100];
  r = await s.post('/instrument/align', { platz: 1 });
  assert.deepEqual([r.code, r.j.fehler], [409, 'align_unstable'], JSON.stringify(r.j));
  assert.deepEqual(s.lead(1), lead(900));
});

test('ALIGN: only the owner, only a stopped instrument, one at a time', async () => {
  const s = studio({ places: ['Box A', 'Box B'] });
  s.quelle = 'cypher';
  assert.equal((await s.post('/instrument/align', { platz: 1 })).j.fehler, 'nur_andreas');
  s.quelle = 'andreas';
  assert.equal((await s.post('/instrument/run', { platz: 1, an: true })).code, 200);
  await s.tick();
  assert.equal((await s.post('/instrument/align', { platz: 1 })).j.fehler, 'device_running');
  s.hold = [];
  s.answers = [500, 500, 500, 500, 500];
  const first = s.post('/instrument/align', { platz: 2 });
  while (!s.hold.length) await s.tick();
  assert.equal((await s.post('/instrument/align', { platz: 2 })).j.fehler, 'align_running');
  const answer = setInterval(() => s.hold.shift()?.(), 1);
  const r = await first;
  clearInterval(answer);
  assert.deepEqual([r.code, r.j.samples], [200, 500], JSON.stringify(r.j));
});
