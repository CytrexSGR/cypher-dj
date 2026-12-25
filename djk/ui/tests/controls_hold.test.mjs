// POST /regler with hold_beats: the momentary hand of the agent. The value is set on the next beat and the value from before returns n beats
// later, as two parts for the core. Stop Cypher cancels the agent's pending release in the core, so the page server writes it then itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { stromSpur } from '../project/model.ts';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const teile = (s) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil').map((z) => z.felder);
const ack = (o, f) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: 2, ist_sample: 0, ist_beat: 0, grund: '' } });

// POST /regler; the core double acks every part that arrives while the call waits
async function regler(s, body, kopf = CYPHER) {
  const n0 = teile(s).length;
  const p = s.post('/regler', body, kopf);
  let fertig = false;
  void p.then(() => { fertig = true; });
  let quittiert = n0;
  for (let i = 0; i < 1500 && !fertig; i++) {   // up to 30 s: only bounds a real hang
    while (teile(s).length > quittiert) { ack(s.o, teile(s)[quittiert]); quittiert++; }
    await warte(20);
  }
  return p;
}

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'rh', versatz);
  s.o.kern.uhr = { beat: 100.5, bpm: 170, mono_ns: 0 };   // the clock the core sends on /uhr
  s.log.length = 0;
  return s;
}

test('hold_beats: the value on the next beat, the value from before n beats later', async (t) => {
  const s = await aufbau(t, 0);
  const r = await regler(s, { pfad: 'deck/1/bk/12', nach: 1, hold_beats: 2 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const [an, ab] = teile(s);
  assert.equal(teile(s).length, 2);
  assert.equal(an.pfad, 'deck/1/bk/12');
  assert.deepEqual([an.nach, an.dauer_beats, ab.nach, ab.dauer_beats], [1, 0, 0, 0]);
  assert.equal(an.ab_beat, Math.round(an.ab_beat), 'on a beat');
  assert.ok(an.ab_beat > 100.5 && an.ab_beat <= 102, `the next beat, got ${an.ab_beat}`);
  assert.equal(ab.ab_beat, an.ab_beat + 2);
  assert.deepEqual(r.j.release, { nach: 0, ab_beat: ab.ab_beat });
});

test('hold_beats returns to the known value, and a second hold on the row does not take the held value as the way back', async (t) => {
  const s = await aufbau(t, 1);
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'deck/1/filter', wert: -0.4, halter: 'niemand' } });
  const r = await regler(s, { pfad: 'deck/1/filter', nach: 0.6, hold_beats: 4 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(teile(s).at(-1).nach, -0.4);
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'deck/1/filter', wert: 0.6, halter: 'plan' } });
  await regler(s, { pfad: 'deck/1/filter', nach: 0.6, hold_beats: 4 });
  assert.equal(teile(s).at(-1).nach, -0.4);
});

// The core reports a row only once it has left its default: after its replay a row nobody touched stands there, and a throw on a closed send works.
test('hold_beats on a row nobody touched returns to its default once the core has replayed its rows', async (t) => {
  const s = await aufbau(t, 8);
  s.o.vomKern({ adresse: '/e/kanal_limiter', felder: { gebaut: 0, latenz_samples: 0 } });
  for (const [pfad, back] of [['deck/2/send/3', -200], ['deck/1/kill/tief', 0], ['deck/1/pfl', 0], ['duck/release', 200]]) {
    const r = await regler(s, { pfad, nach: pfad === 'deck/2/send/3' ? 0 : 1, hold_beats: 1 });
    assert.equal(r.code, 200, `${pfad} ${JSON.stringify(r.j)}`);
    assert.equal(r.j.release.nach, back, pfad);
    assert.equal(teile(s).at(-1).nach, back, pfad);
  }
});

// The rows of a stream strip are rows of the project's strom track: what the project set there went to the core, the rest stands at its start value.
test('hold_beats on an untouched row of a stream strip returns to its start value', async (t) => {
  const s = await aufbau(t, 3);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  const change = await s.o.proj.sitzung.aendern({ rev: s.projekt().rev, label: 'test', befehle: [{ befehl: 'strom_spur_neu', strom: 2 }, { befehl: 'strom_spur_neu', strom: 5 }] }, 'andreas');
  assert.equal(change.code, 200, JSON.stringify(change.j));
  const spur = stromSpur(s.projekt(), 2);
  const sent = await s.o.proj.sitzung.aendern({ rev: s.projekt().rev, label: 'test', befehle: [{ befehl: 'strom_send', spur_id: spur.id, ziel: 'hall', db: -6 }] }, 'andreas');
  assert.equal(sent.code, 200, JSON.stringify(sent.j));
  s.o.vomKern({ adresse: '/e/kanal_limiter', felder: { gebaut: 0, latenz_samples: 0 } });
  s.o.vomKern({ adresse: '/e/replay', felder: { running: 0, rows: 0 } });
  s.o.kern.uhr = { beat: 100.5, bpm: 170, mono_ns: 0 };
  s.log.length = 0;
  for (const [pfad, row, back] of [['erz/5/send/1', /^spur\/\d+\/send\/\d+$/, -200], ['erz/5/kill/tief', /^spur\/\d+\/kill\/tief$/, 0]]) {
    const r = await regler(s, { pfad, nach: pfad.includes('send') ? 0 : 1, hold_beats: 1 });
    assert.equal(r.code, 200, `${pfad} ${JSON.stringify(r.j)}`);
    assert.equal(r.j.release.nach, back, pfad);
    assert.match(teile(s).at(-1).pfad, row);
    assert.equal(teile(s).at(-1).nach, back, pfad);
  }
});

test('hold_beats refuses a ramp, a bad length and a row whose value nobody knows', async (t) => {
  const s = await aufbau(t, 2);
  for (const [body, code] of [[{ pfad: 'deck/1/bk/12', nach: 1, hold_beats: 2, takte: 1 }, 400], [{ pfad: 'deck/1/bk/12', nach: 1, hold_beats: 0 }, 400],
    [{ pfad: 'deck/1/bk/12', nach: 1, hold_beats: 65 }, 400], [{ pfad: 'deck/1/bk/12', nach: 1, hold_beats: '2' }, 400], [{ pfad: 'deck/1/filter', nach: 1, hold_beats: 2 }, 409]]) {
    const r = await regler(s, body);
    assert.equal(r.code, code, JSON.stringify([body, r.j]));
  }
  assert.equal(teile(s).length, 0);
});

test('a second hold while one runs on the row is refused, its release would cut the second one short', async (t) => {
  const s = await aufbau(t, 4);
  const erst = await regler(s, { pfad: 'deck/1/bk/12', nach: 1, hold_beats: 8 });
  const bis = erst.j.release.ab_beat;
  s.o.kern.uhr = { beat: 104.5, bpm: 170, mono_ns: 0 };   // half way through the first hold
  const n = teile(s).length;
  const zwei = await regler(s, { pfad: 'deck/1/bk/12', nach: 1, hold_beats: 8 });
  assert.deepEqual([zwei.code, zwei.j.fehler, zwei.j.frei_ab], [409, 'hold_beats', bis], JSON.stringify(zwei.j));
  assert.match(zwei.j.text, /held until beat/);
  assert.equal(teile(s).length, n, 'nothing sent to the core');
  // another row is free, and so is this one from the release on
  assert.equal((await regler(s, { pfad: 'deck/1/bk/13', nach: 1, hold_beats: 2 })).code, 200);
  s.o.kern.uhr = { beat: bis - 0.5, bpm: 170, mono_ns: 0 };
  const drei = await regler(s, { pfad: 'deck/1/bk/12', nach: 1, hold_beats: 2 });
  assert.equal(drei.code, 200, JSON.stringify(drei.j));
  assert.ok(drei.j.felder.ab_beat > bis, 'not on the beat of the release itself');
});

test('a press the core refuses leaves the row free for the next hold', async (t) => {
  const s = await aufbau(t, 5);
  await regler(s, { pfad: 'deck/1/bk/12', nach: 1, hold_beats: 8 });
  const press = teile(s)[0];
  s.o.vomKern({ adresse: '/q', felder: { id: press.id, quelle: press.quelle, status: 6, ist_sample: 0, ist_beat: 0, grund: 'regler_beim_menschen' } });
  const zwei = await regler(s, { pfad: 'deck/1/bk/12', nach: 1, hold_beats: 8 });
  assert.equal(zwei.code, 200, JSON.stringify(zwei.j));
});

test('Stop Cypher during a hold: the page server writes the release itself, once', async (t) => {
  const s = await aufbau(t, 3);
  await regler(s, { pfad: 'deck/1/bk/12', nach: 1, hold_beats: 8 });
  const n = teile(s).length;
  s.o.vomKern({ adresse: '/e/ki', felder: { gestoppt: 1 } });
  const neu = teile(s).slice(n);
  assert.deepEqual(neu.map((f) => [f.pfad, f.nach, f.quelle]), [['deck/1/bk/12', 0, 'andreas']]);
  s.o.vomKern({ adresse: '/e/ki', felder: { gestoppt: 0 } });
  s.o.vomKern({ adresse: '/e/ki', felder: { gestoppt: 1 } });
  assert.equal(teile(s).length, n + 1, 'a hold is released once');
});

const bewegt = (s, pfad, wert, halter = 'frei') => s.o.vomKern({ adresse: '/e/regler', felder: { pfad, wert, halter } });

test('Stop Cypher leaves a row the owner has set since the hold where he put it', async (t) => {
  const s = await aufbau(t, 6);
  bewegt(s, 'deck/1/filter', 0);
  await regler(s, { pfad: 'deck/1/filter', nach: 0.9, hold_beats: 16 });
  bewegt(s, 'deck/1/filter', 0.9);
  assert.equal((await regler(s, { pfad: 'deck/1/filter', nach: 0.4 }, {})).code, 200);   // his hand through the page
  bewegt(s, 'deck/1/filter', 0.4);
  const n = teile(s).length;
  s.o.vomKern({ adresse: '/e/ki', felder: { gestoppt: 1 } });
  assert.deepEqual(teile(s).slice(n), []);
});

test('abbrechen lets a running hold go: its release was cancelled, so the value goes back at once', async (t) => {
  const s = await aufbau(t, 7);
  bewegt(s, 'deck/1/kill/tief', 0);
  await regler(s, { pfad: 'deck/1/kill/tief', nach: 1, hold_beats: 32 });
  bewegt(s, 'deck/1/kill/tief', 1);
  const n = teile(s).length;
  const r = await s.post('/abbruch', {}, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(teile(s).slice(n).map((f) => [f.pfad, f.nach, f.quelle, f.plan, f.hoerschein]), [['deck/1/kill/tief', 0, 'cypher', 'cypher', '']]);
  assert.deepEqual(r.j.released, [{ pfad: 'deck/1/kill/tief', wert: 0 }]);
  const sent = s.log.filter((z) => z.typ === 'an_kern').map((z) => z.adresse);
  assert.ok(sent.indexOf('/k/abbruch') < sent.lastIndexOf('/k/teil'), 'after the abort, or the abort would take it too');
});

test('abbrechen writes nothing for a hold that has not begun: the abort took it back and the row stands where it was', async (t) => {
  const s = await aufbau(t, 11);
  bewegt(s, 'deck/1/filter', -0.7);
  await regler(s, { pfad: 'deck/1/filter', nach: 0.9, ab: 'phrase', hold_beats: 4 });
  const press = teile(s).at(-2);
  assert.ok(press.ab_beat > s.o.kern.uhr.beat + 2, `starts later: ${press.ab_beat}`);
  bewegt(s, 'deck/1/filter', -0.3);   // something else moved it meanwhile
  const n = teile(s).length;
  const r = await s.post('/abbruch', {}, CYPHER);
  assert.deepEqual(teile(s).slice(n), []);
  assert.ok(!('released' in r.j), JSON.stringify(r.j));
});

// Cypher's loop on `ziel`; the clock of the core double stands, so only the first pass matters
async function schleife(s, name, ziel, nach) {
  const r = await s.post('/spur', { spur: { name, schleife_takte: 4, fahrten: [{ ziel, ab_takt: 1, takte: 1, nach }] } }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
}
const ende = (s) => s.log.filter((z) => z.typ === 'spur_schleife_ende').map((z) => [z.name, z.grund]);

test('the owner\'s hand through the page server ends Cypher\'s loop on that row, as a controller grip does', async (t) => {
  const s = await aufbau(t, 9);
  await schleife(s, 'sweep', 'deck/1/filter', 0.6);
  assert.equal((await regler(s, { pfad: 'deck/2/filter', nach: 0.2 }, {})).code, 200);
  assert.deepEqual(ende(s), [], 'another row is untouched');
  assert.equal((await regler(s, { pfad: 'deck/1/filter', nach: 0.2 }, {})).code, 200);
  assert.deepEqual(ende(s), [['sweep', 'hand']]);
});

test('a grip on a stream row ends Cypher\'s loop that was written with the erz alias of that row', async (t) => {
  const s = await aufbau(t, 10);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  const change = await s.o.proj.sitzung.aendern({ rev: s.projekt().rev, label: 'test', befehle: [{ befehl: 'strom_spur_neu', strom: 2 }] }, 'andreas');
  assert.equal(change.code, 200, JSON.stringify(change.j));
  s.o.kern.uhr = { beat: 100.5, bpm: 170, mono_ns: 0 };
  s.log.length = 0;
  await schleife(s, 'ride', 'erz/2/fader', -6);
  const row = teile(s).at(-1).pfad;
  assert.match(row, /^spur\/\d+\/fader$/);
  s.o.vomKern({ adresse: '/e/halter', felder: { pfad: row, halter: 'mensch' } });
  await warte(20);
  assert.deepEqual(ende(s), [['ride', 'hand']]);
});
