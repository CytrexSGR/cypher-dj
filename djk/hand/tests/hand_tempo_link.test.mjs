// Link and clock task 9: the hand tool `tempo` switches Link and MIDI clock and says the studio leads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE_LIVE } from '../hand_live.ts';
import { tempoLauf } from '../hand_tempo_aussen.ts';
import { voll } from './support/proj_change_full.mjs';

const werkzeug = WERKZEUGE_LIVE.find((w) => w.name === 'tempo');

function aufnahme(antworten = {}) {
  const rufe = [];
  const http = async (methode, pfad, daten) => {
    rufe.push([methode, pfad, daten]);
    return antworten[pfad] ?? { code: 200, j: { ok: true, pfad } };
  };
  return { rufe, http };
}

test('all three requests go out in the order bpm, link, clock', async () => {
  const { rufe, http } = aufnahme();
  const r = await tempoLauf({ clock: true, link: true, bpm: 130 }, http);
  assert.deepEqual(rufe, [
    ['POST', '/tempo', { bpm: 130 }],
    ['POST', '/link', { an: true }],
    ['POST', '/regler', { pfad: 'clock', nach: 1, ab: 'jetzt' }],
  ]);
  assert.equal(r.code, 200);
  assert.deepEqual(Object.keys(r.j), ['tempo', 'link', 'clock']);
  assert.equal(r.j.link.pfad, '/link');
});

test('clock false sends nach 0, link false sends an false', async () => {
  const { rufe, http } = aufnahme();
  await tempoLauf({ link: false, clock: false }, http);
  assert.deepEqual(rufe, [['POST', '/link', { an: false }], ['POST', '/regler', { pfad: 'clock', nach: 0, ab: 'jetzt' }]]);
});

test('an empty call is refused with argument_ungueltig and sends nothing', async () => {
  const { rufe, http } = aufnahme();
  const r = await tempoLauf({}, http);
  assert.equal(r.code, 400);
  assert.equal(r.j.fehler, 'argument_ungueltig');
  assert.equal(r.j.text, 'tempo needs bpm, link or clock');
  assert.equal(rufe.length, 0);
});

test('bpm alone sends only POST /tempo and answers as before', async () => {
  const { rufe, http } = aufnahme({ '/tempo': { code: 200, j: { ok: true, ab_beat: 8 } } });
  const r = await tempoLauf({ bpm: 128 }, http);
  assert.deepEqual(rufe, [['POST', '/tempo', { bpm: 128 }]]);
  assert.deepEqual(r, { code: 200, j: { ok: true, ab_beat: 8 } });
});

test('the first refusal ends the call with that answer', async () => {
  const { rufe, http } = aufnahme({ '/link': { code: 409, j: { fehler: 'link_bruecke_fehlt', text: 'no bridge' } } });
  const r = await tempoLauf({ bpm: 120, link: true, clock: true }, http);
  assert.deepEqual(rufe.map((x) => x[1]), ['/tempo', '/link']);
  assert.equal(r.code, 409);
  assert.equal(r.j.fehler, 'link_bruecke_fehlt');
});

test('the tool: bpm is no longer required, link and clock are booleans, lauf delegates', async () => {
  assert.ok(werkzeug);
  assert.equal(werkzeug.inputSchema.required, undefined);
  assert.equal(werkzeug.inputSchema.properties.link.type, 'boolean');
  assert.equal(werkzeug.inputSchema.properties.clock.type, 'boolean');
  assert.ok(werkzeug.inputSchema.properties.bpm);
  const r = await werkzeug.lauf({});
  assert.equal(r.code, 400);
});

test('the descriptions say the studio leads and name the port and the lage fields', () => {
  assert.match(voll(werkzeug), /studio leads/);
  assert.match(voll(werkzeug), /overwritten within 0\.2 s/);
  assert.match(voll(werkzeug), /link_bruecke_fehlt/);
  assert.match(voll(werkzeug), /cypherdj-kern:clock/);
  assert.match(voll(werkzeug), /Both stay as set across restarts/);
  assert.match(voll(werkzeug), /409 tempo_karte/, 'the old text stays');
  const lage = voll(WERKZEUGE_LIVE.find((w) => w.name === 'lage'));
  assert.match(lage, /uhr\.link/);
  assert.match(lage, /only while the bridge runs/);
});
