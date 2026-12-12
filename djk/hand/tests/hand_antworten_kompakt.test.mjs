// Findings 6 and 7 of the demo song production: answers do not flood the context, and a switched-off studio is one line.
// Against a stub page server over stdio (as hand_ueberblick.test.mjs), plus the pure helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { kappeText, verdichteAenderung, ANTWORT_MAX, NOTEN_ZAHL_MAX } from '../hand_core.ts';
import { studioAus } from '../hand_ueberblick.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function verbinde(t, antworten, port) {
  const gesehen = [];
  let s = null;
  if (port === undefined) {
    s = http.createServer((q, a) => {
      let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
        gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null });
        const [code, j] = antworten(q.method, q.url, b ? JSON.parse(b) : null) ?? [404, { fehler: 'unbekannt' }];
        a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
      });
    });
    await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
    port = s.address().port;
  }
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${port}`] }));
  t.after(async () => { await c.close(); s?.close(); });
  return { c, gesehen };
}
const rufe = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }); return { fehler: r.isError === true, text: r.content[0].text }; };
const freierPort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

test('finding 7: ueberblick with the studio off is one line with the way to start it, not one line per route', async (t) => {
  const { c } = await verbinde(t, null, await freierPort());
  const r = await rufe(c, 'ueberblick');
  assert.equal(r.fehler, false, r.text);
  const j = JSON.parse(r.text);
  assert.equal(j.studio, 'aus');
  assert.match(j.text, /studio is off/);
  assert.match(j.text, /djk-start/);
  assert.equal(j.fehlt, undefined, 'no list of routes');
  assert.ok(r.text.length < 400, `${r.text.length} characters`);
  console.log(`ueberblick studio off: ${r.text.length} characters`);
});

test('finding 7: studioAus names the instance of a test instance', () => {
  assert.match(studioAus('http://127.0.0.1:48100', 'e').text, /djk-start --instanz e/);
  assert.doesNotMatch(studioAus('http://127.0.0.1:47300', '').text, /--instanz/);
});

test('finding 7: a studio that answers with errors keeps the per-route list (only a dead connection means off)', async (t) => {
  const { c } = await verbinde(t, () => [500, { fehler: 'kaputt' }]);
  const j = JSON.parse((await rufe(c, 'ueberblick')).text);
  assert.equal(j.studio, undefined);
  assert.ok(j.fehlt.length >= 10);
});

test('finding 6: kappeText cuts at the limit and says how to read more; short text is untouched', () => {
  assert.equal(kappeText('x'.repeat(100), 'bestand', 100), 'x'.repeat(100));
  const k = kappeText('x'.repeat(250), 'proj_lage', 100);
  assert.ok(k.startsWith('x'.repeat(100)));
  assert.match(k, /\[answer cut: 100 of 250 characters shown/);
  assert.match(k, /kompakt: true or spuren/, 'a tool specific pointer');
  assert.match(kappeText('y'.repeat(250), 'irgendwas', 100), /narrower filter/);
});

test('finding 6: a tool answer above the limit reaches the agent cut, with the pointer', async (t) => {
  const gross = Array.from({ length: 6000 }, (_, i) => ({ material_id: `m${i}`, titel: 'x'.repeat(40) }));
  const { c } = await verbinde(t, (m, u) => (u.startsWith('/proj/routing') ? [200, { slug: 'p', straenge: gross }] : null));
  const r = await rufe(c, 'proj_routing');
  const voll = JSON.stringify({ slug: 'p', straenge: gross }).length;
  assert.ok(voll > ANTWORT_MAX);
  assert.ok(r.text.length < ANTWORT_MAX + 400, `${r.text.length}`);
  assert.match(r.text, /\[answer cut: \d+ of \d+ characters shown/);
  console.log(`proj_routing answer: ${voll} characters before, ${r.text.length} after`);
});

const viele = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i + 1}`, 100 + i]));

test('finding 6: verdichteAenderung keeps the clips the call names, adds totals, and drops a project the route sent anyway', () => {
  const kurz = { rev: 5, kern: {}, noten_zahl: viele(40) };
  const a = verdichteAenderung(kurz, { befehle: [{ befehl: 'clip_aendern', clip_id: 'c7', start_beat: 4 }] });
  assert.deepEqual(a.noten_zahl, { c7: 106 });
  assert.deepEqual([a.noten_zahl_gesamt.clips, a.noten_zahl_gesamt.gezeigt], [40, 1]);
  assert.equal(a.noten_zahl_gesamt.noten, 40 * 100 + (39 * 40) / 2);
  // few clips: unchanged
  assert.deepEqual(verdichteAenderung({ rev: 1, noten_zahl: viele(NOTEN_ZAHL_MAX) }, {}).noten_zahl, viele(NOTEN_ZAHL_MAX));
  // a new clip of the answer is named too
  assert.deepEqual(verdichteAenderung({ rev: 1, noten_zahl: viele(20), clips: [{ clip_id: 'c20' }] }, {}).noten_zahl, { c20: 119 });
  // a whole project in the answer
  const p = verdichteAenderung({ rev: 2, projekt: { spuren: [{ clips: [{}, {}] }, { clips: [{}] }] } }, {});
  assert.equal(p.projekt, undefined);
  assert.deepEqual(p.projekt_gekuerzt, { spuren: 2, clips: 3, text: 'the call answers what changed; read the project with proj_lage' });
});

test('finding 6: a clip created by the call is named even with more than 8 clips; undo lists the clips that vanished', () => {
  const vorher = Array.from({ length: 12 }, (_, i) => `c${i + 1}`);
  const a = verdichteAenderung({ rev: 9, kern: {}, noten_zahl: { ...viele(12), c13: 2 } }, { befehle: [{ befehl: 'clip_neu', spur_id: 's1' }] }, vorher);
  assert.deepEqual(a.noten_zahl, { c13: 2 });
  assert.equal(a.noten_zahl_gesamt.clips, 13);
  const u = verdichteAenderung({ rev: 10, kern: {}, noten_zahl: viele(12) }, {}, [...vorher, 'c13']);
  assert.deepEqual(u.entfernt_clips, ['c13']);
});

test('finding 6: proj_aendern answers the clips it names; voll: true gives all; the hint says so', async (t) => {
  const stand = { rev: 7 };
  const { c, gesehen } = await verbinde(t, (m, u) => (u === '/proj/aktuell?nur=rev' ? [200, { rev: stand.rev }]
    : u === '/proj/aendern?antwort=kurz' ? [200, { rev: 8, kern: {}, noten_zahl: viele(60) }] : null));
  const befehle = [{ befehl: 'clip_aendern', clip_id: 'c3', start_beat: 8 }];
  const kurz = JSON.parse((await rufe(c, 'proj_aendern', { label: 'Move', befehle })).text);
  assert.deepEqual(kurz.noten_zahl, { c3: 102 });
  assert.equal(kurz.noten_zahl_gesamt.clips, 60);
  const voll = JSON.parse((await rufe(c, 'proj_aendern', { label: 'Move', befehle, voll: true })).text);
  assert.equal(Object.keys(voll.noten_zahl).length, 60);
  assert.equal(gesehen.filter((g) => g.pfad === '/proj/aendern?antwort=kurz').length, 2);
  assert.ok(!JSON.stringify(gesehen.map((g) => g.koerper)).includes('"voll"'), 'voll is the hand\'s own flag and never reaches the server');
  console.log(`proj_aendern answer with 60 clips: ${JSON.stringify(voll).length} B voll, ${JSON.stringify(kurz).length} B kurz`);
});

test('finding 6: maschine arrangement asks the short answer; voll: true asks the whole project', async (t) => {
  const { c, gesehen } = await verbinde(t, (m, u) => (u === '/proj/aktuell?nur=rev' ? [200, { rev: 3 }] : u.startsWith('/proj/maschine_arrangement') ? [200, { rev: 4, spuren: [] }] : null));
  const a = { aktion: 'arrangement', quelle: { art: 'live', platz: 1 }, kette: [1, 2] };
  await rufe(c, 'maschine', a);
  await rufe(c, 'maschine', { ...a, voll: true });
  assert.deepEqual(gesehen.filter((g) => g.pfad.startsWith('/proj/maschine_arrangement')).map((g) => g.pfad), ['/proj/maschine_arrangement?antwort=kurz', '/proj/maschine_arrangement']);
  assert.ok(!JSON.stringify(gesehen.map((g) => g.koerper)).includes('"voll"'));
});
