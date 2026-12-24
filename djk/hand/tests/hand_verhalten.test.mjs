// Channel behaviour layer: the hand tool `verhalten` and the layer stop in `stille`, against a stub page server over stdio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const LAGE = { an: true, kopplung: 1, ritt: null, seed: 7, takt: 3, naechste_in_takten: 1,
  stroeme: [{ strom: 1, rolle: 'anker', eigensinn: 0.6, an: true, stufe: 0, mikro: 0, zustand: 'anker', basis: 's("bd*4")' }] };

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, werkzeug: q.headers['x-djk-werkzeug'] });
      const [code, j] = antworten(q.method, q.url, koerper) ?? [404, { fehler: 'unbekannt' }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const rufe = async (c, name, args) => { const r = await c.callTool({ name, arguments: args ?? {} }); return { fehler: r.isError === true, text: r.content[0].text, j: JSON.parse(r.content[0].text) }; };

test('setze, ritt and stopp post the body unchanged with the tool header', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (m === 'POST' && u === '/verhalten' ? [200, LAGE] : null));
  const aufrufe = [{ aktion: 'setze', strom: 1, rolle: 'anker', eigensinn: 0.3, an: true },
    { aktion: 'setze', stroeme: [{ strom: 5, rolle: 'folgt' }, { strom: 6, rolle: 'frei', eigensinn: 1 }], kopplung: 0.5, seed: 3 },
    { aktion: 'ritt', ziel: 1, takte: 16 }, { aktion: 'stopp', basis_zurueck: false }];
  for (const a of aufrufe) { const r = await rufe(c, 'verhalten', a); assert.equal(r.fehler, false); assert.deepEqual(r.j, LAGE); }
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.werkzeug]), aufrufe.map((a) => ['POST', '/verhalten', a, 'verhalten']));
});

test('lage reads with GET /verhalten and sends no body', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (m === 'GET' && u === '/verhalten' ? [200, LAGE] : null));
  const r = await rufe(c, 'verhalten', { aktion: 'lage' });
  assert.deepEqual(r.j, LAGE);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['GET', '/verhalten', null]]);
});

test('a 409 strom_im_schwarm comes back as a tool error with its reason', async (t) => {
  const { c } = await aufbau(t, () => [409, { fehler: 'strom_im_schwarm', strom: 5, text: 'stop the swarm (tool schwarm, aktion stopp) or pick another stream' }]);
  const r = await rufe(c, 'verhalten', { aktion: 'setze', strom: 5, rolle: 'folgt' });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'strom_im_schwarm');
  assert.match(r.j.text, /stop the swarm/);
});

test('the tool is closed to unknown fields and bad values, and its text names the rules', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, LAGE]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'verhalten');
  assert.ok(w, 'listed');
  assert.ok(w.description.length < 2000, `description ${w.description.length} characters`);
  for (const f of ['anker', 'folgt', 'frei', 'kopplung', 'eigensinn', 'ritt', 'strom_im_schwarm', 'nicht_umhuellbar', 'ki_gestoppt', 'stille', 'abbrechen']) assert.match(voll(w), new RegExp(f), f);
  assert.doesNotMatch(voll(w), /—/, 'no em dash');
  const s = w.inputSchema;
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(s.required, ['aktion']);
  assert.deepEqual(s.properties.aktion.enum, ['setze', 'ritt', 'stopp', 'lage']);
  assert.deepEqual(s.properties.rolle.enum, ['aus', 'anker', 'folgt', 'frei']);
  assert.deepEqual([s.properties.takte.minimum, s.properties.takte.maximum], [1, 64]);
  assert.deepEqual([s.properties.kopplung.minimum, s.properties.kopplung.maximum], [0, 1]);
  const e = s.properties.stroeme;
  assert.deepEqual([e.minItems, e.maxItems], [1, 8]);
  assert.equal(e.items.additionalProperties, false);
  assert.deepEqual(e.items.required, ['strom']);
  const r = await rufe(c, 'verhalten', { aktion: 'setze', tempo: 1 });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'argument_ungueltig');
  assert.equal(gesehen.filter((g) => g.pfad === '/verhalten').length, 0, 'nothing reached the page');
});

test('the advice on the coupling knob names its limits: in the tool text, hand-tools and card A24', async (t) => {
  const { c } = await aufbau(t, () => [200, LAGE]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'verhalten');
  const wurzel = path.resolve(path.dirname(HAND), '..', '..');
  const skills = [path.join(wurzel, 'docs', 'veroeffentlichung', 'public', 'skills'), path.join(wurzel, 'skills')].find((p) => fs.existsSync(p));
  const lies = (...teile) => fs.readFileSync(path.join(skills, ...teile), 'utf8').replace(/\s+/g, ' ');
  const karte = lies('djk-craft', 'references', 'arrangement.md').split('## A24')[1];
  const texte = { tool: voll(w).replace(/\s+/g, ' '), 'hand-tools': lies('djk-live', 'references', 'hand-tools.md'), A24: karte };
  for (const [name, text] of Object.entries(texte)) {
    assert.match(text, /from a loose start only 1 /i, `${name}: 0.9 is not enough from a loose start`);
    assert.match(text, /after half (of )?its bars/, `${name}: when a lock-in ride has the knob at its target`);
  }
  assert.doesNotMatch(karte, /four or more followers most loops/, 'at 0.75 four followers are mostly not on the grid');
  assert.doesNotMatch(karte, /end every ride up at least 4 bars before/, 'holding 4 bars after a short ride does not make it tight');
  assert.doesNotMatch(karte, /the shift itself does not leap/, 'turning eigensinn makes whole-beat jumps more frequent for some bars');
});

const STILLE = (verhalten) => (m, u) => {
  if (u === '/verhalten') return verhalten;
  if (u === '/szene') return [200, { ok: true }];
  if (u === '/strudel' && m === 'POST') return [200, { ok: true }];
  return null;
};

test('stille stops the layer without write-back before the first strudel write and reports it', async (t) => {
  const { c, gesehen } = await aufbau(t, STILLE([200, { ok: true, gestoppt: true }]));
  const r = await rufe(c, 'stille');
  assert.equal(r.fehler, false);
  assert.equal(r.j.verhalten_gestoppt, true);
  const pfade = gesehen.map((g) => g.pfad);
  assert.deepEqual(gesehen.find((g) => g.pfad === '/verhalten').koerper, { aktion: 'stopp', basis_zurueck: false });
  assert.equal(pfade[0], '/szene', 'snapshot first');
  assert.ok(pfade.indexOf('/verhalten') >= 0 && pfade.indexOf('/verhalten') < pfade.indexOf('/strudel'), pfade.join(' '));
});

test('stille still silences when /verhalten answers 404, and says nothing about a layer', async (t) => {
  const { c, gesehen } = await aufbau(t, STILLE([404, { fehler: 'unbekannt' }]));
  const r = await rufe(c, 'stille');
  assert.equal(r.fehler, false);
  assert.equal(r.j.verhalten_gestoppt, undefined);
  assert.ok(gesehen.some((g) => g.pfad === '/strudel' && g.koerper.text === 'silence'), 'silence was sent');
});

test('stille without a running layer does not claim to have stopped one', async (t) => {
  const { c } = await aufbau(t, STILLE([200, { ok: true, gestoppt: false }]));
  const r = await rufe(c, 'stille');
  assert.equal(r.j.verhalten_gestoppt, undefined);
});
