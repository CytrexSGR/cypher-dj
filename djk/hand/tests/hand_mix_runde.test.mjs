// FIND MIX: the hand tool mix_runde talks to the /proj/mix/* routes of a stub page server that records every request.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN } from '../../ui/http/hand_klassen.ts';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function verbinde(t, antwort, env = {}) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const e = { methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null, quelle: q.headers['x-djk-quelle'] };
      gesehen.push(e);
      const [code, j] = antwort(e);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`],
    env: { ...process.env, ...env } }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const runde = (c, args) => c.callTool({ name: 'mix_runde', arguments: args });
const text = (r) => r.content[0].text;
const PLATZ = (platz, extra = {}) => ({ platz, text: `cand ${platz}`, wort: 'brighter', staerke: 2.4, hoerbar: true, pegel_db: 0.8, ausgleich_db: -0.8,
  gemessen: true, merkmale: null, hinweise: [], ...extra });
const LAGE = (zustand, extra = {}) => ({ runde: 4, rev: 9, zustand, grund: null, von_beat: 0, bis_beat: 16, aktiv: 'A',
  plaetze: [PLATZ('A', { text: 'current mix', wort: '', staerke: 0, pegel_db: 0 }), PLATZ('B', { text: 'more air on the lead' }),
    PLATZ('C', { text: 'cut the bass', wort: 'thinner', staerke: 1.1, pegel_db: -2.5, hoerbar: false }),
    PLATZ('D', { text: 'bad idea', wort: '', staerke: 0, gemessen: false, abgelehnt: { grund: 'nicht_vorhoerbar', text: 'tempo is not auditionable', befehl_index: 0 } })],
  vergleich: { an: false, platz: null, klingt: 'A', ab_beat: null }, ...extra });
const PLAN = { weg: 'proj', rev: 9, label: 'Find mix: more air on the lead', befehle: [{ befehl: 'regler_setzen', spur_id: 's1', wert: 0.6 }] };
const KAND = [{ text: 'more air on the lead', befehle: [{ befehl: 'regler_setzen' }] }, { text: 'cut the bass', befehle: [] }];

test('start posts the candidates, waits for the measuring and answers one line per place plus the next step', async (t) => {
  let n = 0;
  const { c, gesehen } = await verbinde(t, (e) => {
    if (e.methode === 'POST' && e.pfad === '/proj/mix/runde') return [200, LAGE('misst')];
    if (e.methode === 'GET' && e.pfad === '/proj/mix/runde') return [200, ++n < 2 ? LAGE('misst') : LAGE('fertig')];
    return [404, { fehler: 'unerwartet', text: e.pfad }];
  });
  const r = await runde(c, { aktion: 'start', kandidaten: KAND, grund: 'brighter' });
  assert.ok(!r.isError, text(r).slice(0, 300));
  assert.deepEqual(gesehen[0], { methode: 'POST', pfad: '/proj/mix/runde', koerper: { grund: 'brighter', kandidaten: KAND }, quelle: 'cypher' });
  assert.ok(gesehen.length >= 3 && gesehen.slice(1).every((e) => e.methode === 'GET' && e.pfad === '/proj/mix/runde'));
  const z = text(r).split('\n');
  assert.ok(z.some((l) => l === 'B  more air on the lead · brighter · strength 2.4 · +0.8 dB'), text(r));
  assert.ok(z.some((l) => l.startsWith('C  cut the bass · thinner') && l.includes('not audible') && l.includes('-2.5 dB')), text(r));
  assert.ok(z.some((l) => l === 'D  refused: nicht_vorhoerbar · tempo is not auditionable'), text(r));
  assert.match(text(r), /runde 4/);
  assert.match(z[z.length - 1], /keys 1 to 4/);
  assert.match(z[z.length - 1], /hoeren/);
  assert.match(z[z.length - 1], /only what the human chose/);
});

test('start gives up waiting at the frist and says that the measuring goes on', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, LAGE('misst', { plaetze: [] })], { DJK_HAND_MIX_FRIST_MS: '1200' });
  const r = await runde(c, { aktion: 'start', kandidaten: KAND });
  assert.ok(!r.isError);
  assert.match(text(r), /misst/);
  assert.match(text(r), /lage/);
  assert.deepEqual(gesehen[0].koerper, { kandidaten: KAND });
  assert.ok(gesehen.length >= 2 && gesehen.length < 8, `polled ${gesehen.length} times`);
});

test('lage reads, hoeren and ende post; hoeren reads the round number when the caller leaves it out', async (t) => {
  const { c, gesehen } = await verbinde(t, (e) => [200, e.pfad === '/proj/mix/ende' ? { ok: true } : LAGE('fertig', { aktiv: 'B' })]);
  assert.equal(JSON.parse(text(await runde(c, { aktion: 'lage' }))).aktiv, 'B');
  assert.equal(JSON.parse(text(await runde(c, { aktion: 'hoeren', platz: 'B', runde: 4, vergleich: true }))).aktiv, 'B');
  await runde(c, { aktion: 'hoeren', platz: 'C' });
  assert.deepEqual(JSON.parse(text(await runde(c, { aktion: 'ende' }))), { ok: true });
  assert.deepEqual(gesehen.map((e) => [e.methode, e.pfad, e.koerper]), [
    ['GET', '/proj/mix/runde', null],
    ['POST', '/proj/mix/hoeren', { platz: 'B', runde: 4, vergleich: true }],
    ['GET', '/proj/mix/runde', null], ['POST', '/proj/mix/hoeren', { platz: 'C', runde: 4 }],
    ['POST', '/proj/mix/ende', {}]]);
});

test('waehlen posts the pick, the plan with its rev and the end, in this order, and answers the label', async (t) => {
  const { c, gesehen } = await verbinde(t, (e) => {
    if (e.pfad === '/proj/mix/waehlen') return [200, PLAN];
    if (e.pfad === '/proj/mix/ende') return [200, { ok: true }];
    return [200, { rev: 10, label: PLAN.label }];
  });
  const r = await runde(c, { aktion: 'waehlen', platz: 'B', runde: 4 });
  assert.ok(!r.isError, text(r).slice(0, 300));
  assert.deepEqual(gesehen.map((e) => [e.methode, e.pfad.split('?')[0]]), [['POST', '/proj/mix/waehlen'], ['GET', '/proj/aktuell'], ['POST', '/proj/aendern'], ['POST', '/proj/mix/ende']]);   // the GET names new clips in the short answer
  assert.deepEqual(gesehen[0].koerper, { platz: 'B', runde: 4 });
  assert.equal(gesehen[2].quelle, 'cypher');
  assert.deepEqual(gesehen[2].koerper, { rev: 9, label: PLAN.label, befehle: PLAN.befehle });
  assert.deepEqual(JSON.parse(text(r)), { label: PLAN.label, rev: 10 });
});

test('a refused pick or write is passed on and the round is not ended', async (t) => {
  const a1 = await verbinde(t, () => [409, { fehler: 'platz_abgelehnt', text: 'place D was refused' }]);
  const r1 = await runde(a1.c, { aktion: 'waehlen', platz: 'D', runde: 4 });
  assert.equal(r1.isError, true);
  assert.match(text(r1), /platz_abgelehnt/);
  assert.equal(a1.gesehen.length, 1);
  const a2 = await verbinde(t, (e) => (e.pfad === '/proj/mix/waehlen' ? [200, PLAN] : [409, { fehler: 'rev_veraltet', text: 'the project moved on' }]));
  const r2 = await runde(a2.c, { aktion: 'waehlen', platz: 'B', runde: 4 });
  assert.equal(r2.isError, true);
  assert.match(text(r2), /rev_veraltet/);
  assert.deepEqual(a2.gesehen.map((e) => e.pfad.split('?')[0]), ['/proj/mix/waehlen', '/proj/aktuell', '/proj/aendern']);
  const a3 = await verbinde(t, () => [404, { fehler: 'keine_runde', text: 'no round' }]);
  const r3 = await runde(a3.c, { aktion: 'lage' });
  assert.equal(r3.isError, true);
  assert.match(text(r3), /keine_runde/);
});

test('missing or wrong arguments are refused without a request', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, {}]);
  for (const args of [{ aktion: 'start' }, { aktion: 'start', kandidaten: 'x' }, { aktion: 'start', kandidaten: [{ text: 'a' }] },
    { aktion: 'start', kandidaten: KAND, grund: 3 }, { aktion: 'hoeren' }, { aktion: 'hoeren', platz: 'Z' }, { aktion: 'waehlen' },
    { aktion: 'hoeren', platz: 'B', vergleich: 'ja' }, { aktion: 'waehlen', platz: 'A' }]) {
    const r = await runde(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(text(r), /argument_ungueltig/);
  }
  assert.equal(gesehen.length, 0);
});

test('noten_vorschlag posts the track and the moves and answers the candidates; wrong arguments are refused without a request', async (t) => {
  const ANT = { kandidaten: [{ art: 'legato', text: 'Longer, connected notes', befehle: [{ befehl: 'noten_aendern', clip_id: 'c1', noten: [{ id: 'n1', laenge: 1 }] }] }] };
  const { c, gesehen } = await verbinde(t, () => [200, ANT]);
  const r = await runde(c, { aktion: 'noten_vorschlag', spur_id: 's1', arten: ['legato', 'luft'] });
  assert.ok(!r.isError, text(r).slice(0, 300));
  assert.deepEqual(JSON.parse(text(r)), ANT);
  assert.deepEqual(gesehen.map((e) => [e.methode, e.pfad, e.koerper]), [['POST', '/proj/mix/noten_vorschlag', { spur_id: 's1', arten: ['legato', 'luft'] }]]);
  await runde(c, { aktion: 'noten_vorschlag', spur_id: 's2' });
  assert.deepEqual(gesehen[1].koerper, { spur_id: 's2' });
  for (const args of [{ aktion: 'noten_vorschlag' }, { aktion: 'noten_vorschlag', spur_id: '' }, { aktion: 'noten_vorschlag', spur_id: 's1', arten: 'luft' }]) {
    const x = await runde(c, args);
    assert.equal(x.isError, true, JSON.stringify(args));
    assert.match(text(x), /argument_ungueltig/);
  }
  assert.equal(gesehen.length, 2);
});

test('the schema, the description and the class table', async (t) => {
  const { c } = await verbinde(t, () => [200, {}]);
  const x = (await c.listTools()).tools.find((y) => y.name === 'mix_runde');
  assert.ok(x, 'mix_runde is listed');
  assert.deepEqual(x.inputSchema.required, ['aktion']);
  const aktionen = x.inputSchema.properties.aktion.enum;
  assert.deepEqual(aktionen, ['start', 'lage', 'hoeren', 'waehlen', 'ende', 'noten_vorschlag']);
  assert.deepEqual(Object.keys(x.inputSchema.properties).sort(), ['aktion', 'arten', 'groove', 'grund', 'kandidaten', 'platz', 'runde', 'spur_id', 'vergleich']);
  for (const wort of ['send levels', 'faders', 'pan', 'insert stage', 'return', 'removes or reorders stages', 'notes', 'ONE instrument track', 'noten_vorschlag', 'note variant', 'tempo', 'routing', 'instrument', 'up to 60 s', 'mix.md']) {
    assert.ok(voll(x).includes(wort), `the description names ${wort}`);
  }
  const k = HAND_KLASSEN.mix_runde;
  assert.ok(k, 'mix_runde has a class');
  for (const a of aktionen) assert.ok((k.aktionen?.[a] ?? k).stufe, `class for ${a}`);
  assert.equal((k.aktionen?.lage ?? k).stufe, 'lesen');
  assert.equal((k.aktionen?.noten_vorschlag ?? k).stufe, 'lesen');
  for (const a of ['start', 'hoeren', 'waehlen', 'ende']) assert.equal((k.aktionen?.[a] ?? k).stufe, 'schreiben', a);
});
