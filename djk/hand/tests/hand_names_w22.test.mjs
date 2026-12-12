// Wave 22 lane A (names and strict inputs): the hand tools against a mock page server, no studio.
import { projAendernVoll } from './support/proj_change_full.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

// `antworten(methode, url, koerper)` returns [code, json] or undefined (200 {ok: true})
async function aufbau(t, antworten = () => undefined) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper });
      const x = antworten(q.method, q.url, koerper) ?? (q.url.startsWith('/proj/aktuell') ? [200, { rev: 7 }] : [200, { ok: true }]);
      a.writeHead(x[0], { 'content-type': 'application/json' }); a.end(JSON.stringify(x[1]));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.closeAllConnections(); s.close(); });
  return { c, gesehen };
}
const text = (r) => r.content[0].text;
const beschreibung = async (c, name) => (await c.listTools()).tools.find((x) => x.name === name).description;

test('A1: kits zeige and proj_kits with a name read the sound names of one kit (GET /kits/klaenge), the list answers stay as they are', async (t) => {
  const antwort = { name: 'techno', klaenge: [], namen: [{ name: 'bd', varianten: 4, sekunden: [0.5, 0.4, 0.3, 0.2] }] };
  const { c, gesehen } = await aufbau(t, (m, u) => (u.startsWith('/kits/klaenge') ? [200, antwort] : u === '/proj/kits' ? [200, { kits: [] }] : u === '/kits' ? [200, { kits: [] }] : undefined));
  const z = await c.callTool({ name: 'kits', arguments: { aktion: 'zeige', name: 'techno' } });
  assert.ok(!z.isError, text(z));
  assert.deepEqual(JSON.parse(text(z)), antwort);
  const p = await c.callTool({ name: 'proj_kits', arguments: { name: 'pk', quelle: 'projekt' } });
  assert.deepEqual(JSON.parse(text(p)), antwort);
  await c.callTool({ name: 'proj_kits', arguments: {} });
  await c.callTool({ name: 'kits', arguments: { aktion: 'liste' } });
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad]), [['GET', '/kits/klaenge?name=techno'], ['GET', '/kits/klaenge?name=pk&quelle=projekt'], ['GET', '/proj/kits'], ['GET', '/kits']]);
  assert.match(await beschreibung(c, 'kits'), /zeige \{name, quelle\?\}/);
  assert.match(await beschreibung(c, 'proj_kits'), /With name \(and quelle projekt/);
  const leer = await c.callTool({ name: 'kits', arguments: { aktion: 'zeige' } });
  assert.match(text(leer), /name/);
});

test('A2: proj_transport refuses an unknown field and names the right one; a known call still reaches the page; the same for the other closed proj tools', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const r = await c.callTool({ name: 'proj_transport', arguments: { aktion: 'start', von_beat: 16 } });
  const j = JSON.parse(text(r));
  assert.equal(j.fehler, 'argument_ungueltig');
  assert.match(j.text, /"von_beat"/);
  assert.match(j.text, /von_beat -> beat/);
  assert.equal(gesehen.length, 0, 'nothing reached the page server');
  const ok = await c.callTool({ name: 'proj_transport', arguments: { aktion: 'start', beat: 16 } });
  assert.ok(!ok.isError, text(ok));
  assert.deepEqual(gesehen.map((x) => [x.pfad, x.koerper]), [['/proj/transport', { aktion: 'start', beat: 16 }]]);
  const e = await c.callTool({ name: 'proj_export', arguments: { von_baet: 0 } });
  assert.match(JSON.parse(text(e)).text, /von_baet -> von_beat/);
  const a = await c.callTool({ name: 'proj_aendern', arguments: { befehle: [], lable: 'x' } });
  assert.match(JSON.parse(text(a)).text, /lable -> label/);
  // negative control: a tool whose schema is open still takes what it takes
  const l = await c.callTool({ name: 'proj_lage', arguments: {} });
  assert.ok(!l.isError, text(l));
});

test('A2: the description of proj_aendern states the limit of 8 clip_aus_muster per call', async (t) => {
  const { c } = await aufbau(t);
  assert.match(projAendernVoll(await beschreibung(c, 'proj_aendern')), /at most 8 clip_aus_muster in one proj_aendern call, else argument_ungueltig/);
});

test('A3: proj_auto forwards strang_id and lists the lanes of the project without an id; the descriptions name lanes_neu and the hint of a held fader', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u.startsWith('/proj/auto') ? [200, { lanes_zahl: 0, lanes: [] }] : undefined));
  await c.callTool({ name: 'proj_auto', arguments: { strang_id: 'master' } });
  await c.callTool({ name: 'proj_auto', arguments: {} });
  assert.deepEqual(gesehen.map((x) => x.pfad), ['/proj/auto?strang_id=master', '/proj/auto']);
  const d = await beschreibung(c, 'proj_auto');
  assert.match(d, /lists EVERY lane of the project/);
  assert.match(d, /lanes_neu/);
  const a = projAendernVoll(await beschreibung(c, 'proj_aendern'));
  assert.match(a, /lanes_neu/);
  assert.match(a, /fader has a lane is kept but answered with hinweise lane_treibt/);
});

test('A5: regler answered with a core receipt of status 6 names the range of the path; a path with no known range keeps its text', async (t) => {
  const quittung = (pfad, nach) => ({ ok: true, felder: { pfad, nach }, quittung: { status: 6, grund: 'ausserhalb_bereich' } });
  const { c } = await aufbau(t, (m, u, k) => (u === '/regler' ? [200, quittung(k.pfad, k.nach)] : undefined));
  const r = await c.callTool({ name: 'regler', arguments: { pfad: 'deck/1/fader', nach: 3 } });
  assert.equal(r.isError, true);
  const j = JSON.parse(text(r));
  assert.equal(j.fehler, 'ausserhalb_bereich');
  assert.match(j.text, /deck\/1\/fader takes -200\.\.0 dB, 3 is outside/);
  assert.deepEqual(j.bereich, { min: -200, max: 0, einheit: 'dB' });
  const k = JSON.parse(text(await c.callTool({ name: 'regler', arguments: { pfad: 'erz/1/komp/ratio', nach: 40 } })));
  assert.match(k.text, /takes 1\.\.20/);
  const u = JSON.parse(text(await c.callTool({ name: 'regler', arguments: { pfad: 'deck/1/gibtsnicht', nach: 40 } })));
  assert.equal(u.fehler, 'ausserhalb_bereich');
  assert.equal(u.bereich, undefined);
});

test('A5: a status 6 refusal for another reason (nur_hand) keeps its own text and gets no range text', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => (u === '/regler' ? [200, { ok: true, text: 'hand-set', felder: { pfad: k.pfad, nach: k.nach }, quittung: { status: 6, grund: 'nur_hand' } }] : undefined));
  const j = JSON.parse(text(await c.callTool({ name: 'regler', arguments: { pfad: 'deck/1/fader', nach: -10 } })));
  assert.equal(j.quittung.grund, 'nur_hand');
  assert.doesNotMatch(String(j.text), /outside/);
  assert.equal(j.bereich, undefined);
});

test('A6: no tool description names a project command that does not exist (spur_setzen was spur_aendern)', async (t) => {
  const { c } = await aufbau(t);
  const alle = projAendernVoll((await c.listTools()).tools.map((x) => x.description).join('\n'));
  assert.doesNotMatch(alle, /\bspur_setzen\b/);
  assert.match(alle, /proj_aendern spur_aendern or insert values/);
});
