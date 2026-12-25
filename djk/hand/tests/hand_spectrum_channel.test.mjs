// Wave 31 G1: the tool `spektrum` takes an optional `kanal` (the values of the control spektrum/kanal, 0..9), sets the analyser source, waits for the
// first fresh frame and answers it in the same call. Without `kanal` nothing is switched. The answer of an analyser that is off names the one call.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pultMixMaster } from '../../contract/pult.ts';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN } from '../../ui/http/hand_klassen.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const PEGEL = Array.from({ length: 29 }, (_, i) => -300 - 10 * i).join(',');
const AUS = { leer: true, grund: 'aus', text: 'The analyser is off.' };
const WARTET = { leer: true, grund: 'wartet', text: 'first frame has not arrived' };
const RAHMEN = (kanal, alter) => ({ leer: false, kanal, rahmen: 3, pegel: PEGEL, alter_ms: alter });

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, aktion: q.headers['x-djk-aktion'], werkzeug: q.headers['x-djk-werkzeug'] });
      const [code, j] = antworten(q.method, q.url, koerper, gesehen);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const ruf = (c, args) => c.callTool({ name: 'spektrum', arguments: args });
const text = (r) => JSON.parse(r.content[0].text);
const gets = (gesehen) => gesehen.filter((g) => g.methode === 'GET' && g.pfad === '/spektrum').length;

test('G1 without kanal nothing is switched: one GET, the page answer with its text about the one call', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, AUS]);
  const r = await ruf(c, {});
  assert.ok(!r.isError);
  assert.deepEqual(text(r), AUS);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.aktion]), [['GET', '/spektrum', 'lesen']]);
});

test('G1 kanal 14 (the master) while the analyser is off: regler spektrum/kanal 14, then polls until the first fresh frame and answers it', async (t) => {
  let n = 0;
  const { c, gesehen } = await aufbau(t, (m, u, k) => {
    if (m === 'POST' && u === '/regler') return [200, { ok: true, felder: { pfad: k.pfad, nach: k.nach }, quittung: { status: 5, grund: '' } }];
    n++;
    return [200, n === 1 ? AUS : n === 2 ? WARTET : n === 3 ? RAHMEN('master', 900) : RAHMEN('master', 20)];
  });
  const r = await ruf(c, { kanal: 14 });
  assert.ok(!r.isError, r.content[0].text);
  const j = text(r);
  assert.equal(j.leer, false);
  assert.equal(j.kanal, 'master');
  assert.equal(j.kanal_gesetzt, 14);
  assert.equal(j.baender.length, 29);
  assert.equal(j.veraltet, false, 'the stale frame (900 ms) was skipped, the fresh one is answered');
  const post = gesehen.find((g) => g.methode === 'POST');
  assert.deepEqual([post.pfad, post.koerper.pfad, post.koerper.nach, post.aktion, post.werkzeug], ['/regler', 'spektrum/kanal', 14, 'kanal', 'spektrum']);
  assert.equal(gesehen[0].methode, 'POST', 'the switch comes first');
  assert.equal(gets(gesehen), 4);
});

test('G1 a frame that never arrives: the answer is the page wait answer plus kanal_gesetzt, not an error and not an endless wait', async (t) => {
  const { c, gesehen } = await aufbau(t, (m) => (m === 'POST' ? [200, { ok: true, quittung: { status: 5, grund: '' } }] : [200, WARTET]));
  const t0 = Date.now();
  const r = await ruf(c, { kanal: 3 });
  assert.ok(!r.isError);
  assert.equal(text(r).grund, 'wartet');
  assert.equal(text(r).kanal_gesetzt, 3);
  assert.ok(Date.now() - t0 < 6000, 'bounded wait');
  assert.ok(gets(gesehen) >= 5 && gets(gesehen) <= 40, `polled ${gets(gesehen)} times`);
});

test('G1 kanal 0 switches the analyser off and says so, without waiting for a frame', async (t) => {
  const { c, gesehen } = await aufbau(t, (m) => (m === 'POST' ? [200, { ok: true, quittung: { status: 5, grund: '' } }] : [200, AUS]));
  const r = await ruf(c, { kanal: 0 });
  assert.ok(!r.isError);
  const j = text(r);
  assert.equal(j.leer, true); assert.equal(j.grund, 'aus'); assert.equal(j.kanal_gesetzt, 0);
  assert.match(j.text, /switched off/);
  assert.equal(gesehen.filter((g) => g.methode === 'POST')[0].koerper.nach, 0);
  assert.equal(gets(gesehen), 0, 'no poll for a frame that cannot come');
});

test('G1 a value outside 0..14 is refused naming the values, nothing is sent', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, AUS]);
  for (const kanal of [15, -1, 2.5, 'master']) {
    const r = await ruf(c, { kanal });
    assert.equal(r.isError, true, String(kanal));
    assert.match(r.content[0].text, /argument_ungueltig/);
    assert.match(r.content[0].text, /0 off, 1\.\.9/);
  }
  assert.equal(gesehen.length, 0);
});

test('G1 a refused switch is the tool error of the page, with no poll', async (t) => {
  const { c, gesehen } = await aufbau(t, (m) => (m === 'POST' ? [409, { fehler: 'ki_gestoppt', text: 'the person stopped the agent' }] : [200, AUS]));
  const r = await ruf(c, { kanal: 9 });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /ki_gestoppt/);
  assert.equal(gets(gesehen), 0);
});

test('the tool text and the skills name the numbers of contract/pult.json', async (t) => {
  const { c } = await aufbau(t, () => [200, AUS]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'spektrum');
  assert.match(w.description, new RegExp(`kanal ${pultMixMaster + 1} for the master`));
  assert.doesNotMatch(w.description, /kanal 9 /);
  const skills = path.resolve(path.dirname(HAND), '..', '..', 'docs', 'veroeffentlichung', 'public', 'skills');
  const lies = (p) => fs.readFileSync(path.join(skills, p), 'utf8').replace(/\s+/g, ' ');
  const measure = lies('djk-measure/SKILL.md'), meters = lies('djk-measure/references/meters.md'), gotchas = lies('djk-live/references/studio-gotchas.md');
  assert.match(measure, new RegExp(`spektrum \\{kanal: ${pultMixMaster + 1}\\}\` switches it to the master`));
  for (const [name, text] of [['meters', meters], ['gotchas', gotchas]]) assert.match(text, new RegExp(`${pultMixMaster + 1} (=|the) master sum`), name);
  for (const text of [measure, meters, gotchas]) assert.doesNotMatch(text, /9 the master|kanal: 9\b|5\.\.8 (a )?`?bus/);
});

test('G1 the read stays a read for a read-only key, the switch is a write', () => {
  assert.equal(HAND_KLASSEN.spektrum.stufe, 'schreiben');
  assert.equal(HAND_KLASSEN.spektrum.aktionen.lesen.stufe, 'lesen');
});

test('G1 the tool text names the argument and its values', async (t) => {
  const { c } = await aufbau(t, () => [200, AUS]);
  const d = (await c.listTools()).tools.find((x) => x.name === 'spektrum');
  for (const wort of ['kanal', '14 = master sum', 'first fresh frame', 'Without kanal nothing is switched']) assert.ok(d.description.includes(wort), wort);
  assert.deepEqual([d.inputSchema.properties.kanal.minimum, d.inputSchema.properties.kanal.maximum], [0, 14]);
});
