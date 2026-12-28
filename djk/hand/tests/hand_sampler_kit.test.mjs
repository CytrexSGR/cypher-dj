// Sampler B task 4: the hand tool `sampler {aktion: 'kit'}` (slices to a drum kit). A stub page records every request.
import { werkzeugVoll } from './support/proj_change_full.mjs';
import { WERKZEUGE_IM_CODE } from './support/werkzeugzahl.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function verbinde(t, antwort = () => [200, { ok: true }]) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null, quelle: q.headers['x-djk-quelle'] });
      const [code, j] = antwort(q.method, q.url);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const sampler = (c, args) => c.callTool({ name: 'sampler', arguments: args });
const GESCHRIEBEN = { kit: 'brk', klaenge: [{ scheibe: 0, note: 36, name: 'bd:0', datei: '36.f32', frames: 5625 }, { scheibe: 2, note: 37, name: 'sd:0', datei: '37.f32', frames: 5625 }] };

test('schema: aktion has kit, nummern is an integer array, namen a string array, kit a string', async (t) => {
  const { c } = await verbinde(t);
  const x = (await c.listTools()).tools.find((y) => y.name === 'sampler');
  const p = x.inputSchema.properties;
  assert.deepEqual(p.aktion.enum, [
    'quellen', 'liste', 'neu', 'lies', 'spur', 'kit', 'kit_spur', 'bk_spur', 'ton', 'schneiden', 'marke', 'ursprung', 'loeschen', 'dateien', 'instrument',
    'sfz_import', 'sfz_export', 'blenden', 'phoenix', 'wavetable',
  ]);
  assert.equal(p.nummern.type, 'array');
  assert.equal(p.nummern.items.type, 'integer');
  assert.equal(p.nummern.items.minimum, 1);
  assert.equal(p.namen.type, 'array');
  assert.equal(p.namen.items.type, 'string');
  assert.equal(p.kit.type, 'string');
  assert.deepEqual(x.inputSchema.required, ['aktion']);
  const tools = (await c.listTools()).tools;
  assert.equal(tools.length, WERKZEUGE_IM_CODE, 'the tool count is the number of entries in hand.ts');
});

test('description: proposed banks, per-bank numbers, 60 s, kit_vorhanden, the way to a track and to a Strudel text, the live stream', async (t) => {
  const { c } = await verbinde(t);
  const d = werkzeugVoll('sampler', (await c.listTools()).tools.find((y) => y.name === 'sampler').description);
  assert.match(d, /low\/mid\/high/);
  assert.match(d, /bd, sd, bd become bd:0, sd:0, bd:1/);
  assert.match(d, /at most 60 s/);
  assert.match(d, /kit_vorhanden/);
  assert.match(d, /proj_aendern werkbank_spur_neu \{name, geraet: \{art: 'intern', name: 'kit', kit\}\}/);
  assert.match(d, /proj_muster/);
  assert.match(d, /s\("bd sd"\)/);
  assert.match(d, /live DRUMS stream does not see a new kit/);
  assert.match(d, /note 36/);
});

test('kit {id, nummern: [1, 3], namen} sends the 0-based slices and the banks, and only what is given', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, GESCHRIEBEN]);
  await sampler(c, { aktion: 'kit', id: 'amen-1a2b', nummern: [1, 3], namen: ['bd', 'sd'] });
  await sampler(c, { aktion: 'kit', id: 'amen-1a2b', nummern: [2] });
  await sampler(c, { aktion: 'kit', id: 'amen-1a2b', nummern: [2, 4], kit: 'brk' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle]), [
    ['POST', '/sampler/kit', { id: 'amen-1a2b', scheiben: [0, 2], banken: ['bd', 'sd'] }, 'cypher'],
    ['POST', '/sampler/kit', { id: 'amen-1a2b', scheiben: [1] }, 'cypher'],
    ['POST', '/sampler/kit', { id: 'amen-1a2b', scheiben: [1, 3], kit: 'brk' }, 'cypher'],
  ]);
});

test('the tool text names the kit and each sound, and keeps the JSON', async (t) => {
  const { c } = await verbinde(t, () => [200, GESCHRIEBEN]);
  const r = await sampler(c, { aktion: 'kit', id: 'amen-1a2b', nummern: [1, 3], namen: ['bd', 'sd'] });
  assert.ok(!r.isError);
  const [kopf, rest] = r.content[0].text.split('\n');
  assert.equal(kopf, 'kit brk: bd:0 = slice 1 (note 36), sd:0 = slice 3 (note 37)');
  assert.deepEqual(JSON.parse(rest), GESCHRIEBEN);
});

test('a 409 kit_vorhanden is isError with the server text; a 400 klang_zu_lang too', async (t) => {
  const { c } = await verbinde(t, () => [409, { fehler: 'kit_vorhanden', text: 'a kit named brk exists already; choose another name' }]);
  const r = await sampler(c, { aktion: 'kit', id: 'amen-1a2b', nummern: [1], kit: 'brk' });
  assert.equal(r.isError, true);
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.fehler, 'kit_vorhanden');
  assert.equal(j.text, 'a kit named brk exists already; choose another name');
  const l = await verbinde(t, () => [400, { fehler: 'klang_zu_lang', text: 'slice 2 is 12.0 s long' }]);
  const r2 = await sampler(l.c, { aktion: 'kit', id: 'x', nummern: [2] });
  assert.equal(r2.isError, true);
  assert.equal(JSON.parse(r2.content[0].text).fehler, 'klang_zu_lang');
});

test('kit without id, with nummern empty, holding 0 or a non-integer, or namen of another length is refused locally before any request', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const faelle = [
    [{ aktion: 'kit', nummern: [1] }],
    [{ aktion: 'kit', id: '', nummern: [1] }],
    [{ aktion: 'kit', id: 7, nummern: [1] }],
    [{ aktion: 'kit', id: 'x' }],
    [{ aktion: 'kit', id: 'x', nummern: [] }],
    [{ aktion: 'kit', id: 'x', nummern: [0, 1] }],
    [{ aktion: 'kit', id: 'x', nummern: [-1] }],
    [{ aktion: 'kit', id: 'x', nummern: [1.5] }],
    [{ aktion: 'kit', id: 'x', nummern: ['1'] }],
    [{ aktion: 'kit', id: 'x', nummern: 3 }],
    [{ aktion: 'kit', id: 'x', nummern: [1, 2], namen: ['bd'] }],
    [{ aktion: 'kit', id: 'x', nummern: [1], namen: ['bd', 'sd'] }],
    [{ aktion: 'kit', id: 'x', nummern: [1], namen: [5] }],
    [{ aktion: 'kit', id: 'x', nummern: [1], namen: 'bd' }],
    [{ aktion: 'kit', id: 'x', nummern: [1], kit: 5 }],
  ];
  for (const [args] of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('kit_spur: numbers from 1 become 0-based scheiben, optional fields are passed on, the answer text names the track and the pads', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { ...GESCHRIEBEN, rev: 5, spur_id: 's3', clip_id: 'c1', schnitt_id: 'amen-0001', projekt: { rev: 5 } }]);
  const r = await sampler(c, { aktion: 'kit_spur', id: 'amen-0001', nummern: [1, 3], namen: ['bd', 'sd'], kit: 'brk', name: 'Chops', start_beat: 8 });
  assert.ok(!r.isError, JSON.stringify(r));
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['POST', '/sampler/scheiben_spur', { id: 'amen-0001', scheiben: [0, 2], banken: ['bd', 'sd'], kit: 'brk', name: 'Chops', start_beat: 8 }]]);
  const text = r.content.map((x) => x.text).join('\n');
  assert.match(text, /kit brk on track s3: bd:0 = slice 1 \(note 36\), sd:0 = slice 3 \(note 37\)/);
  assert.doesNotMatch(text, /no stretch/);
  // a tempo remark of the page reaches the text
  const t2 = await verbinde(t, () => [200, { ...GESCHRIEBEN, spur_id: 's3', projekt: {}, tempo: { faktor: 1.0159, text: 'the slices keep their pitch and length (no stretch)' } }]);
  assert.match((await sampler(t2.c, { aktion: 'kit_spur', id: 'amen-0001' })).content.map((x) => x.text).join('\n'), /no stretch\)\n\{/);
  // without nummern every slice is meant: the request carries no scheiben
  await sampler(c, { aktion: 'kit_spur', id: 'amen-0001' });
  assert.deepEqual(gesehen[1].koerper, { id: 'amen-0001' });
});

test('kit_spur: a wrong shape is refused without a request; a refusal of the page is passed on', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [409, { fehler: 'nur_produktion', text: 'the open project is not a production project' }]);
  for (const a of [{}, { id: '' }, { id: 'x', nummern: [] }, { id: 'x', nummern: [0] }, { id: 'x', namen: ['bd'] }, { id: 'x', nummern: [1], namen: [] },
    { id: 'x', kit: 3 }, { id: 'x', name: 3 }, { id: 'x', start_beat: -1 }]) {
    const r = await sampler(c, { aktion: 'kit_spur', ...a });
    assert.match(r.content.map((x) => x.text).join(''), /argument_ungueltig/, JSON.stringify(a));
  }
  assert.equal(gesehen.length, 0);
  const r = await sampler(c, { aktion: 'kit_spur', id: 'x' });
  assert.match(r.content.map((x) => x.text).join(''), /nur_produktion/);
  assert.equal(gesehen.length, 1);
});

test('bk_spur: asks the page for the Baukasten variant, numbers from 1 become 0-based scheiben, the text names the device', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { rev: 5, spur_id: 's3', clip_id: 'c1', schnitt_id: 'amen-0001', graph: 'smp-amen-0001', projekt: { rev: 5 },
    tempo: { faktor: 2, gestreckt: true, text: 'The device stretches the slices with its SPEED knob' } }]);
  const r = await sampler(c, { aktion: 'bk_spur', id: 'amen-0001', nummern: [2, 4], name: 'Chops', start_beat: 8 });
  assert.ok(!r.isError, JSON.stringify(r));
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]),
    [['POST', '/sampler/scheiben_spur', { id: 'amen-0001', geraet: 'baukasten', scheiben: [1, 3], name: 'Chops', start_beat: 8 }]]);
  const text = r.content.map((x) => x.text).join('\n');
  assert.match(text, /device smp-amen-0001 on track s3, clip c1: slice n on note n - 1\nThe device stretches/);
  // kit fields belong to kit_spur: refused without a request
  for (const a of [{ kit: 'x' }, { nummern: [1], namen: ['bd'] }, { nummern: [0] }]) {
    assert.match((await sampler(c, { aktion: 'bk_spur', id: 'amen-0001', ...a })).content.map((x) => x.text).join(''), /argument_ungueltig/, JSON.stringify(a));
  }
  assert.equal(gesehen.length, 1);
});

test('neu: a sample file is a source with bpm; bpm and datei are refused where they do not belong, without a request', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { schnitt: { id: 'brk-0001', bpm: 174 } }]);
  const x = (await c.listTools()).tools.find((y) => y.name === 'sampler');
  assert.deepEqual(x.inputSchema.properties.quelle.properties.art.enum, ['loop', 'modul', 'datei', 'pfad', 'katalog', 'cut']);
  assert.deepEqual([x.inputSchema.properties.bpm.minimum, x.inputSchema.properties.bpm.maximum], [40, 300]);
  const r = await sampler(c, { aktion: 'neu', quelle: { art: 'datei', ref: 'Live Core Library/Loops/Drums/Full/Break Scatty 174 bpm.wav' }, bpm: 174, name: 'Scatty Break', methode: 'anschlag' });
  assert.ok(!r.isError, JSON.stringify(r));
  assert.deepEqual(gesehen.map((g) => [g.pfad, g.koerper]), [['/sampler/schnitt', { quelle: { art: 'datei', ref: 'Live Core Library/Loops/Drums/Full/Break Scatty 174 bpm.wav' }, name: 'Scatty Break', methode: 'anschlag', bpm: 174 }]]);
  for (const a of [{ aktion: 'spur', quelle: { art: 'datei', ref: 'R/x.wav' } }, { aktion: 'neu', quelle: { art: 'loop', ref: 'l' }, bpm: 170 },
    { aktion: 'neu', quelle: { art: 'datei', ref: 'R/x.wav' }, bpm: 20 }, { aktion: 'neu', quelle: { art: 'datei', ref: 'R/x.wav' }, bpm: 'schnell' }]) {
    assert.match((await sampler(c, a)).content.map((y) => y.text).join(''), /argument_ungueltig/, JSON.stringify(a));
  }
  assert.equal(gesehen.length, 1);
});
