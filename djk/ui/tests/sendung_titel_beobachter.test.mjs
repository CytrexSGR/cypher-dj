// Live streaming, task 13: the now-playing observer (rule table, catalog lookups, override, title file) and the title routes of the /sendung area
// on the real Router. The observer runs on a fake clock and fake studio state; the area tests use temp folders and port 0 only (no core, no systemd).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { kanalOffen } from '../hand_operation.ts';
import { schreibeStand } from '../../sendung/state.ts';
import { ZielAblage } from '../../sendung/target.ts';
import { TITEL_MAX } from '../../sendung/titel.ts';
import { TitelBeobachter, kanalPegelDb } from '../areas/sendung/titel_beobachter.ts';
import { HAND, ICE, stapel } from './support/sendung_stack.mjs';
import { tmpOrdner } from './support/kit_build.mjs';

const MID = (n) => n.toString(16).padStart(16, '0');
const STRIP = ['deck/1', 'deck/2', 'pad/1', 'pad/2'];

/** Studio state: `decks` is {n: [status, mid]}, `regler` the fader (dB) per deck number, `art` the container art per place (default 1: player). */
function lage(decks, fader = {}, art = [1, 1, 1, 1], extra = {}) {
  const d = {}, r = {};
  for (const [n, [status, mid]] of Object.entries(decks)) d[n] = { deck: Number(n), status, material_id: mid };
  for (const n of [1, 2, 3, 4]) r[`${STRIP[n - 1]}/fader`] = fader[n] ?? -200;
  return { decks: d, regler: { ...r, ...extra }, containerArt: art };
}

/** An observer on a fake clock; `st.wert` is the studio state, `titel` the catalog (mid -> title, a missing key is unknown), `st.sig` the index signature. */
function bau(t, o = {}) {
  const dir = tmpOrdner(t, 'sendung-titel-b-');
  const st = { wert: lage({}), sig: 'sig1', jetzt: 1_000_000, projekt: null, vorlage: '{titel}', name: 'Radio Cypher', aufrufe: [] };
  const titel = o.titel ?? {};
  const datei = path.join(dir, 'shm', 'titel.json');
  const b = new TitelBeobachter({
    spielstand: () => st.wert,
    katalogTitel: (id) => { st.aufrufe.push(id); return Object.hasOwn(titel, id) ? titel[id] : null; },
    katalogStand: () => st.sig,
    projekt: () => st.projekt,
    datei, vorlage: () => st.vorlage, streamName: () => st.name, jetzt: () => st.jetzt,
  });
  const tick = (ms = 1000) => { st.jetzt += ms; b.tick(); return b.aktuell(); };
  return { b, st, titel, datei, tick, datei_inhalt: () => JSON.parse(fs.readFileSync(datei, 'utf8')) };
}

test('rule table: the louder of two playing decks wins; a tie goes to the lower deck number', (t) => {
  const { b, st, titel, tick } = bau(t, { titel: { [MID(1)]: 'One', [MID(2)]: 'Two' } });
  st.wert = lage({ 1: [2, MID(1)], 2: [2, MID(2)] }, { 1: -6, 2: 0 });
  assert.equal(tick().titel, 'Two');
  st.wert = lage({ 1: [2, MID(1)], 2: [2, MID(2)] }, { 1: 0, 2: -6 });
  assert.equal(tick().titel, 'One');
  st.wert = lage({ 1: [2, MID(1)], 2: [2, MID(2)] }, { 1: -3, 2: -3 });
  assert.equal(tick().titel, 'One', 'equal gain: the lower deck number');
  st.wert = lage({ 1: [2, MID(1)], 2: [2, MID(2)] }, { 1: -3, 2: -3 }, [1, 1, 1, 1], { 'deck/1/trim': -1 });
  assert.equal(b.aktuell().titel, 'One');
  assert.equal(tick().titel, 'Two', 'trim lowers the gain of deck 1');
  assert.equal(b.aktuell().quelle, 'deck');
  assert.ok(titel);
});

test('rule table: status 2, 3 and 4 count, other states do not', (t) => {
  const { st, tick } = bau(t, { titel: { [MID(1)]: 'One' } });
  for (const [status, zaehlt] of [[0, false], [1, false], [2, true], [3, true], [4, true], [5, false]]) {
    const { st: s2, tick: t2 } = bau(t, { titel: { [MID(1)]: 'One' } });
    s2.wert = lage({ 1: [status, MID(1)] }, { 1: 0 });
    assert.equal(t2().quelle, zaehlt ? 'deck' : 'name', `status ${status}`);
  }
  assert.ok(st && tick);
});

test('rule table: a deck whose container art is 2 (module) or 0 (empty) does not count, a closed channel does not count', (t) => {
  const { st, tick } = bau(t, { titel: { [MID(1)]: 'One', [MID(2)]: 'Two' } });
  st.wert = lage({ 1: [2, MID(1)], 2: [2, MID(2)] }, { 1: 0, 2: -3 }, [2, 1, 1, 1]);
  assert.equal(tick().titel, 'Two', 'deck 1 is a module: not audible as a player');
  st.wert = lage({ 1: [2, MID(1)], 2: [2, MID(2)] }, { 1: 0, 2: -3 }, [0, 1, 1, 1]);
  assert.equal(tick().titel, 'Two', 'empty container');
  st.wert = lage({ 1: [2, MID(1)], 2: [2, MID(2)] }, { 1: -60, 2: -3 });
  assert.equal(tick().titel, 'Two', 'deck 1 sits under the open threshold');
  st.wert = lage({ 1: [2, MID(1)], 2: [2, MID(2)] }, { 1: -60, 2: -60 });
  const r = tick();
  assert.equal(r.titel, 'Two', 'nothing counts: the last title stays');
  assert.equal(r.quelle, 'deck');
});

test('rule table: decks 3 and 4 (the pad places) count with their own strips', (t) => {
  const { st, tick } = bau(t, { titel: { [MID(3)]: 'Three', [MID(4)]: 'Four' } });
  st.wert = lage({ 3: [2, MID(3)], 4: [2, MID(4)] }, { 3: -10, 4: -4 });
  assert.equal(tick().titel, 'Four');
});

test('none counting keeps the last title for 30 s, then the stream name', (t) => {
  const { st, tick } = bau(t, { titel: { [MID(1)]: 'One' } });
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  assert.deepEqual([tick().titel, st.aufrufe.length], ['One', 1]);
  st.wert = lage({ 1: [1, MID(1)] }, { 1: 0 });
  assert.equal(tick(10_000).titel, 'One');
  assert.equal(tick(19_000).titel, 'One', '29 s after the last time it counted');
  const r = tick(2000);
  assert.deepEqual([r.titel, r.quelle], ['Radio Cypher', 'name']);
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  assert.equal(tick().titel, 'One', 'it plays again');
});

test('before anything plays the title is the stream name', (t) => {
  const { tick, datei_inhalt } = bau(t);
  const r = tick();
  assert.deepEqual([r.titel, r.quelle], ['Radio Cypher', 'name']);
  assert.deepEqual([datei_inhalt().titel, datei_inhalt().quelle], ['Radio Cypher', 'name']);
});

test('kanalPegelDb agrees with kanalOffen over a table of control sets', () => {
  const tabelle = [
    {}, { 'deck/1/fader': 0 }, { 'deck/1/fader': -26 }, { 'deck/1/fader': -25.9 }, { 'deck/1/fader': -60 },
    { 'deck/1/fader': -20, 'deck/1/trim': -7 }, { 'deck/1/fader': -20, 'deck/1/trim': -6.5 }, { 'deck/1/fader': -20, 'deck/1/trim_auto': -5 },
    { 'deck/1/fader': -20, 'deck/1/trim_auto': -6.1 }, { 'deck/1/trim': 10 }, { 'deck/1/fader': -200, 'deck/1/trim': 100 },
    { 'deck/2/fader': 0 }, { 'pad/1/fader': -3, 'pad/1/trim': 1, 'pad/1/trim_auto': 1 },
  ];
  for (const r of tabelle) for (const k of STRIP) {
    assert.equal(kanalOffen(r, k), kanalPegelDb(r, k) > -26, `${k} ${JSON.stringify(r)}`);
  }
  assert.equal(kanalPegelDb({}, 'deck/1'), -200, 'an unknown fader is -200');
  assert.equal(kanalPegelDb({ 'deck/1/fader': -6, 'deck/1/trim': 2, 'deck/1/trim_auto': 1 }, 'deck/1'), -3);
});

test('manual override wins until it is cleared', (t) => {
  const { b, st, tick, datei_inhalt } = bau(t, { titel: { [MID(1)]: 'One' } });
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  assert.equal(tick().titel, 'One');
  b.setzeManuell('Hand made');
  assert.deepEqual([b.aktuell().titel, b.aktuell().quelle], ['Hand made', 'manuell']);
  assert.deepEqual([tick().titel, b.aktuell().quelle], ['Hand made', 'manuell']);
  assert.equal(datei_inhalt().titel, 'Hand made');
  st.wert = lage({ 2: [2, MID(2)] }, { 2: 0 });
  assert.equal(tick(60_000).titel, 'Hand made', 'a minute later, other deck: still the override');
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  b.setzeManuell(null);
  assert.deepEqual([b.aktuell().quelle, b.aktuell().titel], ['deck', 'One'], 'cleared: back to the deck rule at once');
});

test('a manual title is used as typed: no template, control characters removed, trimmed', (t) => {
  const { b, st } = bau(t);
  st.vorlage = '{projekt}: {titel}';
  b.setzeManuell('  Live\u0000 set\n ');
  assert.equal(b.aktuell().titel, 'Live set');
});

test('catalog lookups: one per track change; going back costs nothing; a rebuilt index looks up once more', (t) => {
  const { st, titel, tick } = bau(t, { titel: { [MID(1)]: 'One', [MID(2)]: 'Two' } });
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  for (let i = 0; i < 5; i++) tick();
  assert.deepEqual(st.aufrufe, [MID(1)]);
  st.wert = lage({ 2: [2, MID(2)] }, { 2: 0 });
  for (let i = 0; i < 5; i++) tick();
  assert.deepEqual(st.aufrufe, [MID(1), MID(2)]);
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  assert.equal(tick().titel, 'One');
  assert.deepEqual(st.aufrufe, [MID(1), MID(2)], 'back to a known title: from the cache');
  titel[MID(1)] = 'One (renamed)';
  assert.equal(tick().titel, 'One', 'same index: still the cached title');
  st.sig = 'sig2';
  assert.equal(tick().titel, 'One (renamed)');
  assert.deepEqual(st.aufrufe, [MID(1), MID(2), MID(1)], 'one new lookup after the rebuild');
  for (let i = 0; i < 5; i++) tick();
  assert.equal(st.aufrufe.length, 3);
});

test('an unknown or empty title keeps the last one; the material id itself is never shown', (t) => {
  const { st, tick } = bau(t, { titel: { [MID(1)]: 'One', [MID(2)]: '   ', [MID(3)]: null } });
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  assert.equal(tick().titel, 'One');
  st.wert = lage({ 2: [2, MID(2)] }, { 2: 0 });
  assert.equal(tick(5000).titel, 'One', 'blank title');
  st.wert = lage({ 3: [2, MID(3)] }, { 3: 0 });
  assert.equal(tick(5000).titel, 'One', 'null title');
  st.wert = lage({ 4: [2, MID(9)] }, { 4: 0 });
  const r = tick(5000);
  assert.equal(r.titel, 'One', 'unknown id');
  assert.ok(!JSON.stringify(r).includes(MID(9)));
  assert.equal(tick(30_000).titel, 'Radio Cypher', 'after 30 s without a title the stream name shows');
});

test('an unknown title with no earlier title shows the stream name, and a deck without material id does not break the rule', (t) => {
  const { st, tick } = bau(t);
  st.wert = lage({ 1: [2, MID(5)] }, { 1: 0 });
  assert.equal(tick().titel, 'Radio Cypher');
  st.wert = { ...lage({ 1: [2, undefined] }, { 1: 0 }) };
  assert.equal(tick().titel, 'Radio Cypher');
});

test('the template applies to deck titles, with and without a project', (t) => {
  const { st, tick } = bau(t, { titel: { [MID(1)]: 'One' } });
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  st.vorlage = '{projekt} | {titel}';
  st.projekt = 'Night';
  assert.equal(tick().titel, 'Night | One');
  st.projekt = null;
  assert.equal(tick().titel, '| One');
  st.vorlage = '{titel}';
  assert.equal(tick().titel, 'One');
  st.vorlage = '{titel}'.repeat(1) + 'x'.repeat(300);
  assert.ok(Buffer.byteLength(tick().titel) <= TITEL_MAX);
});

test('titel.json is written only on a change, atomically, and holds titel, quelle and ms', (t) => {
  const { st, tick, datei, datei_inhalt } = bau(t, { titel: { [MID(1)]: 'One' } });
  tick();
  const ino0 = fs.statSync(datei).ino;
  const j0 = datei_inhalt();
  assert.deepEqual(Object.keys(j0).sort(), ['ms', 'quelle', 'titel']);
  for (let i = 0; i < 4; i++) tick();
  assert.equal(fs.statSync(datei).ino, ino0, 'no write without a change');
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  tick();
  const j1 = datei_inhalt();
  assert.deepEqual([j1.titel, j1.quelle], ['One', 'deck']);
  assert.ok(j1.ms > j0.ms);
  assert.notEqual(fs.statSync(datei).ino, ino0);
  assert.deepEqual(fs.readdirSync(path.dirname(datei)), ['titel.json']);
  assert.equal(fs.statSync(datei).mode & 0o777, 0o600);
});

test('an unwritable folder does not break a tick; the title is still answered and written when the folder works again', (t) => {
  const { st, b, datei, tick } = bau(t, { titel: { [MID(1)]: 'One' } });
  fs.mkdirSync(path.dirname(path.dirname(datei)), { recursive: true });
  fs.writeFileSync(path.dirname(datei), 'a file where the folder should be');
  st.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  assert.equal(tick().titel, 'One');
  fs.rmSync(path.dirname(datei));
  tick();
  assert.equal(JSON.parse(fs.readFileSync(datei, 'utf8')).titel, 'One');
  assert.ok(b);
});

// ---- the area ---------------------------------------------------------------------------------------------------------------------------------

const warte = (ms) => new Promise((r) => setTimeout(r, ms));

/** The area on temp folders with a title observer fed by fake studio state; `jetzt` is a movable clock. */
async function bauArea(t, o = {}) {
  const uhr = { ms: Date.now() };
  const z = { spielstand: 0, wert: lage({}), titel: o.titel ?? {}, projekt: o.projekt ?? null, sig: 's' };
  const s = await stapel(t, {
    bereich: {
      jetzt: () => new Date(uhr.ms), titelTaktMs: 20,
      spielstand: () => { z.spielstand++; return z.wert; },
      katalogTitel: (id) => z.titel[id] ?? null, katalogStand: () => z.sig, projekt: () => z.projekt,
    },
  });
  s.uhr = uhr;
  s.z = z;
  return s;
}
const frischerStand = (s, ms) => schreibeStand(path.join(s.shm, 'stand.json'), {
  version: 1, laeuft: true, aktualisiert_ms: ms, abgriff: { zustand: 'liest', luecken: 0, spruenge: 0 }, encoder: [], ziele: {},
});

test('GET /sendung/titel answers titel, quelle, ms, vorlage and manuell, open to everyone', async (t) => {
  const s = await bauArea(t);
  const r = await s.get('/sendung/titel', HAND);
  assert.equal(r.code, 200, r.text);
  assert.deepEqual(Object.keys(r.j).sort(), ['manuell', 'ms', 'quelle', 'titel', 'vorlage']);
  assert.deepEqual([r.j.titel, r.j.quelle, r.j.vorlage, r.j.manuell], ['Cypher', 'name', '{titel}', false]);
  assert.equal(typeof r.j.ms, 'number');
});

test('POST /sendung/titel sets and clears the manual title; an agent may do it (not gated)', async (t) => {
  const s = await bauArea(t);
  const a = await s.post('/sendung/titel', { titel: 'Hand made' }, HAND);
  assert.equal(a.code, 200, a.text);
  assert.deepEqual([a.j.ok, a.j.titel, a.j.quelle], [true, 'Hand made', 'manuell']);
  const g = await s.get('/sendung/titel');
  assert.deepEqual([g.j.titel, g.j.quelle, g.j.manuell], ['Hand made', 'manuell', true]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.shm, 'titel.json'), 'utf8')).titel, 'Hand made');
  const b = await s.post('/sendung/titel', { titel: null });
  assert.equal(b.code, 200, b.text);
  assert.deepEqual([b.j.quelle, (await s.get('/sendung/titel')).j.manuell], ['name', false]);
});

test('POST /sendung/titel: over 200 bytes is titel_zu_lang, a wrong shape is argument_ungueltig, nothing changes', async (t) => {
  const s = await bauArea(t);
  await s.post('/sendung/titel', { titel: 'Keep' });
  const lang = await s.post('/sendung/titel', { titel: 'ä'.repeat(101) });
  assert.deepEqual([lang.code, lang.j.fehler], [400, 'titel_zu_lang']);
  const ok200 = await s.post('/sendung/titel', { titel: 'ä'.repeat(100) });
  assert.equal(ok200.code, 200, ok200.text);
  await s.post('/sendung/titel', { titel: 'Keep' });
  for (const body of [{}, { titel: 7 }, { titel: '' }, { titel: '  ' }, { titel: ['x'] }]) {
    const r = await s.post('/sendung/titel', body);
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(body));
  }
  const kaputt = await s.postRoh('/sendung/titel', '{nope');
  assert.deepEqual([kaputt.code, kaputt.j.fehler], [400, 'json']);
  assert.equal((await s.get('/sendung/titel')).j.titel, 'Keep');
});

test('POST /sendung/titel_vorlage is page only; the template is used for deck titles and shown by GET', async (t) => {
  const s = await bauArea(t, { titel: { [MID(1)]: 'One' }, projekt: 'Night' });
  const agent = await s.post('/sendung/titel_vorlage', { vorlage: '{titel}!' }, HAND);
  assert.deepEqual([agent.code, agent.j.fehler], [403, 'nur_andreas']);
  const a = await s.post('/sendung/titel_vorlage', { vorlage: '{projekt}: {titel}' });
  assert.equal(a.code, 200, a.text);
  s.z.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  const g = await s.get('/sendung/titel');
  assert.deepEqual([g.j.titel, g.j.quelle, g.j.vorlage], ['Night: One', 'deck', '{projekt}: {titel}']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.konfig, 'titel_vorlage.json'), 'utf8')), { vorlage: '{projekt}: {titel}' });
  for (const body of [{}, { vorlage: 3 }, { vorlage: 'ä'.repeat(101) }]) {
    const r = await s.post('/sendung/titel_vorlage', body);
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(body).slice(0, 40));
  }
  assert.equal((await s.get('/sendung/titel')).j.vorlage, '{projekt}: {titel}');
});

test('the stream name comes from the first selected target, or from the first target of the running broadcast', async (t) => {
  const s = await bauArea(t);
  assert.equal((await s.get('/sendung/titel')).j.titel, 'Cypher');
  const ablage = new ZielAblage(s.konfig);
  ablage.speichere({ ...ICE, name: 'a', mount: '/a.mp3', stream_name: 'Alpha FM', ausgewaehlt: false }, true);
  ablage.speichere({ ...ICE, name: 'b', mount: '/b.mp3', stream_name: 'Beta FM', ausgewaehlt: true }, true);
  ablage.speichere({ ...ICE, name: 'c', mount: '/c.mp3', ausgewaehlt: true }, true);
  s.uhr.ms += 11_000;                                    // the lease of the first GET has run out
  assert.equal((await s.get('/sendung/titel')).j.titel, 'Beta FM');
  // a running broadcast (fresh state file, start file) names c first: no stream_name, so the target name
  s.startDatei(['c', 'b']);
  frischerStand(s, s.uhr.ms);
  s.uhr.ms += 11_000;
  frischerStand(s, s.uhr.ms);
  await s.get('/sendung/titel');
  assert.equal((await s.get('/sendung/titel')).j.titel, 'c');
});

test('idle cost: no studio read while no broadcast runs and no lease is held; a GET holds a lease of 10 s; a fresh state file ticks', async (t) => {
  const s = await bauArea(t);
  await warte(150);
  assert.equal(s.z.spielstand, 0, 'idle: the observer does not tick');
  await s.get('/sendung/titel');
  const n0 = s.z.spielstand;
  assert.ok(n0 >= 1, 'a GET ticks at once');
  await warte(150);
  assert.ok(s.z.spielstand > n0, 'the lease keeps the timer ticking');
  s.uhr.ms += 11_000;
  await warte(80);
  const n1 = s.z.spielstand;
  await warte(150);
  assert.equal(s.z.spielstand, n1, 'the lease ran out: no more ticks');
  frischerStand(s, s.uhr.ms);
  await warte(150);
  assert.ok(s.z.spielstand > n1, 'a fresh state file ticks');
  const n2 = s.z.spielstand;
  s.uhr.ms += 6000;                                      // the state is now older than 5 s
  await warte(80);
  const n3 = s.z.spielstand;
  await warte(150);
  assert.equal(s.z.spielstand, n3, 'a stale state file does not tick');
  assert.ok(n3 >= n2);
});

test('a title change shows within the next tick of a fresh broadcast: titel.json follows the deck', async (t) => {
  const s = await bauArea(t, { titel: { [MID(1)]: 'One', [MID(2)]: 'Two' } });
  frischerStand(s, s.uhr.ms);
  s.z.wert = lage({ 1: [2, MID(1)] }, { 1: 0 });
  const lies = () => { try { return JSON.parse(fs.readFileSync(path.join(s.shm, 'titel.json'), 'utf8')).titel; } catch { return null; } };
  for (let i = 0; i < 50 && lies() !== 'One'; i++) await warte(20);
  assert.equal(lies(), 'One');
  s.z.wert = lage({ 2: [2, MID(2)] }, { 2: 0 });
  for (let i = 0; i < 50 && lies() !== 'Two'; i++) await warte(20);
  assert.equal(lies(), 'Two');
});
