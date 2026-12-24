// The hand tool `riser` (riser sampler task 10): each action goes to the route of the same name with the body unchanged; an unknown action or a bad deck, pad or
// clip request is refused before any request. A stub page records every request.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN } from '../../ui/http/hand_klassen.ts';
import { werkzeugVoll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
async function verbinde(t) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null });
      a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify({ ok: true, text: 'fine' }));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const riser = (c, args) => c.callTool({ name: 'riser', arguments: args });
const EIN = { art: 'echo', menge: 0.5, raster: '1/16', gefuehl: 'punktiert', bewegung: true };
const SCHEIBEN = [{ von: 0, bis: 12000, name: 'stay' }, { von: 14000, bis: 30000 }];

test('riser: the schema names the six actions and the description gives the layout, the two kinds and the late rule', async (t) => {
  const { c } = await verbinde(t);
  const x = (await c.listTools()).tools.find((y) => y.name === 'riser');
  assert.deepEqual(x.inputSchema.properties.aktion.enum, ['laden', 'einstellen', 'stand', 'spielen', 'rendern', 'clip']);
  const d = werkzeugVoll('riser', x.description);
  assert.match(d, /half of the player/);
  assert.deepEqual([x.inputSchema.properties.track.maximum, x.inputSchema.properties.deck], [8, undefined]);
  assert.match(d, /0\.5 \+ 4\.5 \* menge\^1\.3/);
  assert.match(d, /round\(2 \+ 12 \* menge\)/);
  assert.match(d, /enters mid-way/);
  assert.ok(d.length < 2400, `the description stays short: ${d.length}`);
  assert.doesNotMatch(d, /RC-|Vocal|plugin/i, 'no product or brand name');
});

test('riser: every action posts the right route with the body unchanged', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const faelle = [
    [{ aktion: 'laden', track: 1, quelle: { clip_id: 'c1' }, scheiben: SCHEIBEN, einstellung: EIN }, 'POST', '/riser/laden', { track: 1, quelle: { clip_id: 'c1' }, scheiben: SCHEIBEN, einstellung: EIN }],
    [{ aktion: 'einstellen', track: 5, menge: 0.8, charakter: 'eng', mix: 0.5 }, 'POST', '/riser/einstellen', { track: 5, menge: 0.8, charakter: 'eng', mix: 0.5 }],
    [{ aktion: 'stand', track: 5 }, 'GET', '/riser/stand?track=5', null],
    [{ aktion: 'spielen', track: 1, pad: 9 }, 'POST', '/riser/spielen', { track: 1, pad: 9 }],
    [{ aktion: 'rendern', track: 1 }, 'POST', '/riser/rendern', { track: 1 }],
    [{ aktion: 'clip', rev: 7, clip_id: 'c1', bereich: { von: 24000, bis: 48000 }, wort_beat: 16, einstellung: EIN, spur_id: 's1', name: 'swell' }, 'POST', '/wave/riser',
      { rev: 7, clip_id: 'c1', bereich: { von: 24000, bis: 48000 }, wort_beat: 16, einstellung: EIN, spur_id: 's1', name: 'swell' }],
  ];
  for (const [args, methode, pfad, koerper] of faelle) {
    const vorher = gesehen.length;
    const r = await riser(c, args);
    assert.ok(!r.isError, `${args.aktion}: ${JSON.stringify(r.content)}`);
    assert.equal(gesehen.length, vorher + 1, `${args.aktion}: exactly one request`);
    assert.deepEqual([gesehen[vorher].methode, gesehen[vorher].pfad, gesehen[vorher].koerper], [methode, pfad, koerper], args.aktion);
  }
});

test('riser: an unknown action and a bad request are refused before any request', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const schlecht = [
    { aktion: 'quatsch', track: 1 }, { aktion: 'laden', track: 9, quelle: { sha: 'a' }, scheiben: SCHEIBEN }, { aktion: 'laden', track: 1, quelle: { sha: 'a' }, scheiben: [] },
    { aktion: 'stand' }, { aktion: 'spielen', track: 1 }, { aktion: 'spielen', track: 1, pad: 17 }, { aktion: 'rendern', track: 0 }, { aktion: 'einstellen' },
    { aktion: 'clip', clip_id: 'c', bereich: { von: 0, bis: 100 }, wort_beat: 8 }, { aktion: 'clip', rev: 1, clip_id: 'c', bereich: { von: 100, bis: 100 }, wort_beat: 8 },
    { aktion: 'clip', rev: 1, clip_id: 'c', bereich: { von: 0, bis: 100 }, wort_beat: -1 },
  ];
  for (const a of schlecht) {
    const r = await riser(c, a);
    assert.ok(r.isError || /fehler/.test(JSON.stringify(r.content)), `${JSON.stringify(a)} is refused: ${JSON.stringify(r.content)}`);
  }
  assert.deepEqual(gesehen, [], 'nothing reached the page');
});

test('riser: the class table reads stand and writes everything else', () => {
  assert.equal(HAND_KLASSEN.riser.stufe, 'schreiben');
  assert.equal(HAND_KLASSEN.riser.aktionen.stand.stufe, 'lesen');
});
