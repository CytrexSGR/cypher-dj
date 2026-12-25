// The hand tool `modulation` (show, add, change, remove, set, empty). A stub page records every request; it stands in for
// GET and POST /graphen/modulation of the page server (answer { name, format, slots: [{ mod_id, ... }] }).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const SLOTS = [
  { mod_id: 1, quelle: 'wobble.aus', ziel: 'filter.cutoff', tiefe: 0.3, via: 'note.velocity' },
  { mod_id: 2, quelle: 'env.aus', ziel: 'filter.cutoff', tiefe: -0.25, bypass: 1 },
];

async function verbinde(t, stand = { code: 200, j: { name: 'g', format: 'baukasten/3', slots: SLOTS } }, schreibe = () => [200, { name: 'g', anzahl: 1 }], projekt = null) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null, quelle: q.headers['x-djk-quelle'] });
      let code = 200, j = { ok: true };
      if (q.method === 'GET' && q.url.startsWith('/graphen/modulation')) [code, j] = [stand.code, stand.j];
      else if (q.method === 'POST' && q.url.startsWith('/graphen/modulation')) [code, j] = schreibe();
      else if (projekt && q.method === 'GET' && q.url.startsWith('/proj/aktuell')) j = q.url.includes('nur=rev') ? { rev: 7 } : { projekt };
      else if (projekt && q.method === 'POST' && q.url.startsWith('/proj/aendern')) j = { rev: 8 };
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const mod = (c, args) => c.callTool({ name: 'modulation', arguments: args });
const text = (r) => r.content[0].text;
const posts = (gesehen) => gesehen.filter((g) => g.methode === 'POST');

test('modulation schema: aktion enum, name required, mod_id 1..64, slots at most 64; description names the units and the write rule', async (t) => {
  const { c } = await verbinde(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'modulation');
  assert.ok(w, 'tool modulation is listed');
  const p = w.inputSchema.properties;
  assert.deepEqual(p.aktion.enum, ['zeige', 'hinzu', 'aendere', 'entferne', 'setze', 'leere', 'zurueck']);
  assert.deepEqual(w.inputSchema.required, ['aktion']);
  assert.equal(p.spur_id.type, 'string');
  assert.equal(p.mod_id.minimum, 1);
  assert.equal(p.mod_id.maximum, 64);
  assert.equal(p.slots.maxItems, 64);
  for (const wort of ['baukasten/3', 'semitones', 'regler:k1', 'note.velocity', 'als', 'At most 64 slots']) assert.ok(voll(w).includes(wort), `description names ${wort}`);
});

test('zeige: GET /graphen/modulation, one line per slot with its mod_id, no write', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const r = await mod(c, { aktion: 'zeige', name: 'g' });
  assert.notEqual(r.isError, true);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.quelle]), [['GET', '/graphen', 'cypher'], ['GET', '/graphen/modulation?name=g', 'cypher']]);   // the name may be a title: the list first
  const z = text(r).split('\n');
  assert.ok(/2 slots/.test(z[0]), z[0]);
  assert.ok(z[1].startsWith('m1  wobble.aus > filter.cutoff  depth +0.30') && z[1].includes('via note.velocity'), z[1]);
  assert.ok(z[2].startsWith('m2  env.aus > filter.cutoff  depth -0.25') && z[2].includes('bypassed'), z[2]);
});

test('hinzu appends, aendere merges into one slot, entferne drops one; the write sends the whole list without mod_id', async (t) => {
  const { c, gesehen } = await verbinde(t);
  await mod(c, { aktion: 'hinzu', name: 'g', slot: { quelle: 'regler:k1', ziel: 'lfo.rate', tiefe: 0.5 } });
  await mod(c, { aktion: 'aendere', name: 'g', mod_id: 2, slot: { tiefe: 0.4, bypass: 0 } });
  await mod(c, { aktion: 'entferne', name: 'g', mod_id: 1 });
  const p = posts(gesehen);
  assert.equal(p.length, 3);
  assert.deepEqual(p[0].koerper.slots.map((s) => s.ziel), ['filter.cutoff', 'filter.cutoff', 'lfo.rate']);
  assert.ok(p[0].koerper.slots.every((s) => !('mod_id' in s)), 'mod_id is not written into the file');
  assert.deepEqual(p[1].koerper.slots[1], { quelle: 'env.aus', ziel: 'filter.cutoff', tiefe: 0.4, bypass: 0 });
  assert.equal(p[1].koerper.slots[0].tiefe, 0.3, 'the other slot is untouched');
  assert.deepEqual(p[2].koerper.slots.map((s) => s.quelle), ['env.aus']);
});

test('setze and leere replace the list; als is passed on; a graph without slots reads as no slots', async (t) => {
  const { c, gesehen } = await verbinde(t, { code: 200, j: { name: 'g', format: 'baukasten/2', slots: [] } });
  assert.ok(/no slots/.test(text(await mod(c, { aktion: 'zeige', name: 'g' }))));
  await mod(c, { aktion: 'setze', name: 'g', als: 'g-mod', slots: [{ quelle: 'note.hz', ziel: 'filter.cutoff', tiefe: 0.2 }] });
  await mod(c, { aktion: 'leere', name: 'g' });
  const p = posts(gesehen);
  assert.deepEqual(p[0].koerper, { name: 'g', als: 'g-mod', slots: [{ quelle: 'note.hz', ziel: 'filter.cutoff', tiefe: 0.2 }] });
  assert.deepEqual(p[1].koerper, { name: 'g', slots: [] });
});

test('bad arguments are refused locally without a request; a missing mod_id is refused after the read, without a write', async (t) => {
  const { c, gesehen } = await verbinde(t);
  for (const args of [{ aktion: 'nix', name: 'g' }, { aktion: 'zeige', name: '' }, { aktion: 'hinzu', name: 'g' }, { aktion: 'aendere', name: 'g', slot: {} }, { aktion: 'entferne', name: 'g', mod_id: 0 },
    { aktion: 'setze', name: 'g' }, { aktion: 'zeige', name: 'g', als: '' }]) {
    const r = await mod(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.ok(text(r).includes('argument_ungueltig'), text(r));
  }
  assert.deepEqual(gesehen.filter((g) => g.pfad !== '/graphen'), []);   // only the list of graph names is read
  const r = await mod(c, { aktion: 'entferne', name: 'g', mod_id: 5 });
  assert.equal(r.isError, true);
  assert.ok(text(r).includes('mod_id 5 does not exist'), text(r));
  assert.equal(posts(gesehen).length, 0);
});

test('server refusals pass through: unbekannt on read, argument_ungueltig with the slot on write', async (t) => {
  const a = await verbinde(t, { code: 404, j: { fehler: 'unbekannt', text: 'no usable graph "x" in the graph folder' } });
  const r = await mod(a.c, { aktion: 'zeige', name: 'x' });
  assert.equal(r.isError, true);
  assert.ok(text(r).includes('unbekannt'), text(r));
  const b = await verbinde(t, undefined, () => [400, { fehler: 'argument_ungueltig', text: 'slots[0].tiefe: a number from -1 to 1 expected' }]);
  const w = await mod(b.c, { aktion: 'setze', name: 'g', slots: [{ quelle: 'regler:k1', ziel: 'a.b', tiefe: 9 }] });
  assert.equal(w.isError, true);
  assert.ok(text(w).includes('slots[0].tiefe'), text(w));
});

// ---- spur_id: the list of a project track, written through proj_aendern (spur_aendern, one undo step)
const GERAET = { art: 'intern', name: 'bk', graph: 'g', parameter: { k1: 0.2 }, preset: 'nutzer:baukasten/x' };
const PROJEKT = (mod) => ({ spuren: [{ id: 's1', name: 'Bass', geraet: mod === undefined ? GERAET : { ...GERAET, modulation: mod } }, { id: 's2', name: 'Kit', geraet: { art: 'intern', name: 'rb338', parameter: {} } }] });
const proj = (gesehen) => gesehen.filter((g) => g.pfad.startsWith('/proj/aendern'));

test('spur_id, zeige: a track without its own list shows the graph file list (quelle_der_liste graph); with one, its own', async (t) => {
  const a = await verbinde(t, undefined, undefined, PROJEKT());
  const r = await mod(a.c, { aktion: 'zeige', spur_id: 's1' });
  assert.notEqual(r.isError, true);
  assert.ok(text(r).startsWith('Modulation of g'), text(r));
  assert.equal(JSON.parse(r.content[1]?.text ?? '{}').quelle_der_liste ?? 'graph', 'graph');
  assert.equal(proj(a.gesehen).length, 0);
  const b = await verbinde(t, undefined, undefined, PROJEKT([{ quelle: 'lfo.aus', ziel: 'f.cutoff', tiefe: 0.1 }]));
  const r2 = await mod(b.c, { aktion: 'zeige', spur_id: 's1' });
  assert.ok(/1 slot/.test(text(r2)), text(r2));
});

test('spur_id, hinzu: starts from the file list, writes spur_aendern with the whole device and the label, never the graph file', async (t) => {
  const { c, gesehen } = await verbinde(t, undefined, undefined, PROJEKT());
  const r = await mod(c, { aktion: 'hinzu', spur_id: 's1', slot: { quelle: 'regler:k3', ziel: 'filter.cutoff', tiefe: 0.5 } });
  assert.notEqual(r.isError, true, text(r));
  assert.equal(posts(gesehen).filter((g) => g.pfad.startsWith('/graphen')).length, 0, 'the graph file stays untouched');
  const w = proj(gesehen);
  assert.equal(w.length, 1);
  assert.equal(w[0].koerper.label, 'Modulation Bass');
  assert.equal(w[0].koerper.rev, 7);
  const b = w[0].koerper.befehle;
  assert.equal(b.length, 1);
  assert.equal(b[0].befehl, 'spur_aendern'); assert.equal(b[0].spur_id, 's1');
  assert.equal(b[0].geraet.graph, 'g'); assert.deepEqual(b[0].geraet.parameter, { k1: 0.2 }); assert.equal(b[0].geraet.preset, 'nutzer:baukasten/x');
  assert.equal(b[0].geraet.modulation.length, 3, 'the two slots of the file plus the new one');
  assert.ok(b[0].geraet.modulation.every((s) => !('mod_id' in s)));
});

test('spur_id, leere writes an empty own list; zurueck removes the field; refusals', async (t) => {
  const { c, gesehen } = await verbinde(t, undefined, undefined, PROJEKT([{ quelle: 'lfo.aus', ziel: 'f.cutoff', tiefe: 0.1 }]));
  await mod(c, { aktion: 'leere', spur_id: 's1' });
  await mod(c, { aktion: 'zurueck', spur_id: 's1' });
  const [leer, zurueck] = proj(gesehen).map((g) => g.koerper.befehle[0].geraet);
  assert.deepEqual(leer.modulation, []);
  assert.equal('modulation' in zurueck, false);
  const falsch = await mod(c, { aktion: 'zeige', spur_id: 's2' });
  assert.equal(falsch.isError, true); assert.ok(/geraet_falsch/.test(text(falsch)), text(falsch));
  const unbekannt = await mod(c, { aktion: 'zeige', spur_id: 'zz' });
  assert.equal(unbekannt.isError, true); assert.ok(/spur_unbekannt/.test(text(unbekannt)), text(unbekannt));
  const als = await mod(c, { aktion: 'leere', spur_id: 's1', als: 'x' });
  assert.equal(als.isError, true);
  const ohneSpur = await mod(c, { aktion: 'zurueck', name: 'g' });
  assert.equal(ohneSpur.isError, true);
  const ohneName = await mod(c, { aktion: 'zeige' });
  assert.equal(ohneName.isError, true);
});

test('spur_id, zeige: the core warning of the track (modulation_abgelehnt) is shown in the text and in the data', async (t) => {
  const p = PROJEKT([{ quelle: 'lfo.aus', ziel: 'f.cutoff', tiefe: 0.1 }]);
  p.spuren[0].warnung = { grund: 'modulation_abgelehnt', text: "'zz.cutoff': unknown block 'zz'" };
  const a = await verbinde(t, undefined, undefined, p);
  const r = await mod(a.c, { aktion: 'zeige', spur_id: 's1' });
  assert.match(text(r), /WARNING modulation_abgelehnt: .*plays g without it/, text(r));
  assert.ok(r.content.some((x) => /"warnung"/.test(x.text ?? '')) || /modulation_abgelehnt/.test(JSON.stringify(r)));
  const b = await verbinde(t, undefined, undefined, PROJEKT());
  assert.doesNotMatch(text(await mod(b.c, { aktion: 'zeige', spur_id: 's1' })), /WARNING/);
});
