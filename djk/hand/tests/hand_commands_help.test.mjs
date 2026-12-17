// Finding 19 (befunde.md of the minimal-hypnotic run): the clients cut a tool description after a few thousand characters, so what stood behind that
// point was never read (clip_aendern at character 44 448 of 81 696, send.<id> at 65 738). The help of the project commands now lives in
// djk/hand/commands_help.ts and is read with proj_befehl; this test pins that
//   1. every command of the handler table has an entry, and nothing else has one,
//   2. proj_befehl answers the commands, the lane targets and the long tool texts,
//   3. no tool description is longer than 2000 characters, except the tools on the allowlist (dated: the length when it was listed; shrink them, never add).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BEFEHL_NAMEN } from '../../ui/project/commands.ts';
import { AUTO_ZIELE } from '../../ui/project/model_types.ts';
import { BEFEHLE_HILFE, befehlIndex, befehlAntwort, zielListe } from '../commands_help.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const LIMIT = 2000;

// Tools whose description is still longer than LIMIT, with the day they were put on this list. Shrinking one means deleting its line;
// a tool that is on the list but fits is refused below, so the list can only get shorter. sampler and proj_analyse were shrunk first (langText), the other 46 on 2026-12-15, so the list is empty now.
const ERLAUBT_LANG = {};

async function verbinde(t) {
  const s = http.createServer((q, a) => { a.writeHead(404); a.end('{}'); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return c;
}
const antwort = (r) => JSON.parse(r.content[0].text);

test('the help table has an entry for every command of the handler table, and only for those', () => {
  assert.deepEqual(Object.keys(BEFEHLE_HILFE).sort(), [...BEFEHL_NAMEN].sort());
  for (const [n, h] of Object.entries(BEFEHLE_HILFE)) {
    assert.ok(h.text.startsWith(`${n} {`), `${n}: the text starts with the command and its argument block`);
    assert.ok(h.felder.length > 0, `${n}: the field list is not empty`);
    assert.ok(h.text.length >= 40, `${n}: the text says something`);
  }
});

test('an example is a call that fits its entry: the command name is the key and every field is a field of the entry', () => {
  const mit = Object.entries(BEFEHLE_HILFE).filter(([, h]) => h.beispiel);
  assert.ok(mit.length >= 5, 'the hard-to-find commands carry an example');
  for (const [n, h] of mit) {
    assert.equal(h.beispiel.befehl, n);
    const felder = h.felder.split(', ').flatMap((f) => f.replace('?', '').split('|'));
    for (const k of Object.keys(h.beispiel).filter((x) => x !== 'befehl')) assert.ok(felder.includes(k), `${n}: example field ${k} is in the field list`);
  }
});

test('the description of proj_aendern is an index under the limit that reaches every command', () => {
  const d = befehlIndex();
  assert.ok(d.length < LIMIT, `index is ${d.length} characters`);
  assert.match(d, /proj_befehl/);
  // a command is named whole, or by its family: a_{b,c} or a_*
  for (const n of BEFEHL_NAMEN) {
    const i = n.indexOf('_'), w = i < 0 ? n : n.slice(0, i), rest = i < 0 ? '' : n.slice(i + 1);
    const ganz = new RegExp(`(^|[ \\n])${n}([ \\n]|$)`).test(d);
    const familie = i >= 0 && (d.includes(`${w}_*`) || new RegExp(`${w}_\\{([^}]*,)?${rest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(,[^}]*)?\\}`).test(d));
    assert.ok(ganz || familie, `${n} is in the index`);
  }
});

test('proj_befehl: a command gives its text, fields and example; clip_aendern lists start_beat and offset_s', async (t) => {
  const c = await verbinde(t);
  const tools = (await c.listTools()).tools;
  const pb = tools.find((x) => x.name === 'proj_befehl');
  assert.ok(pb, 'the tool exists');
  const j = antwort(await c.callTool({ name: 'proj_befehl', arguments: { befehl: 'clip_aendern' } }));
  assert.equal(j.befehl, 'clip_aendern');
  for (const f of ['start_beat', 'offset_s', 'versatz_beats', 'laenge_beats']) assert.ok(j.felder.includes(f), `felder names ${f}`);
  assert.ok(j.text.includes('offset_bei_warp') && j.text.includes('start_beat'), 'the full text is there');
  assert.equal(j.beispiel.befehl, 'clip_aendern');
  assert.match(j.aufruf, /proj_aendern \{label, befehle: \[\{befehl: "clip_aendern"/);
  const alle = antwort(await c.callTool({ name: 'proj_befehl', arguments: {} }));
  assert.equal(alle.zahl, BEFEHL_NAMEN.length);
  assert.ok(alle.befehle.every((b) => b.befehl && b.gruppe && b.felder));
  const allg = antwort(await c.callTool({ name: 'proj_befehl', arguments: { befehl: 'allgemein' } }));
  assert.match(allg.text, /clips_ueberlappen/);
  assert.match(allg.text, /wiedergabe_neu_geladen/);
});

test('proj_befehl: an unknown command is refused with the names that come close; a wrong liste is refused', async (t) => {
  const c = await verbinde(t);
  const r = await c.callTool({ name: 'proj_befehl', arguments: { befehl: 'clip_verschieben' } });
  assert.ok(r.isError, 'refused');
  const j = antwort(r);
  assert.equal(j.fehler, 'befehl_unbekannt');
  assert.ok(j.detail.aehnlich.includes('clip_aendern') && j.text.includes('clip_aendern'), 'clip_aendern is suggested');
  const l = await c.callTool({ name: 'proj_befehl', arguments: { liste: 'nix' } });
  assert.ok(l.isError);
  const u = await c.callTool({ name: 'proj_befehl', arguments: { befehl: 'clip_aendern', zielen: 1 } });
  assert.ok(u.isError, 'a field the tool does not know is refused');
});

test('proj_befehl liste ziele: every lane target, send.<returnId> among them, and every fixed target of the code', async (t) => {
  const c = await verbinde(t);
  const j = antwort(await c.callTool({ name: 'proj_befehl', arguments: { liste: 'ziele' } }));
  const namen = j.ziele.map((z) => z.ziel);
  for (const w of ['fader', 'pan', 'mute', 'solo', 'send.<returnId>', 'insert.<stage id>.<param>', 'plugin.<host stage id>.<index>', 'rack.m1..rack.m4', 'geraet.cutoff', 'geraet.k1..geraet.k64'])
    assert.ok(namen.includes(w), `the list names ${w}`);
  // the list is built from the code: every target of AUTO_ZIELE is a row or inside the knob row
  for (const z of AUTO_ZIELE) assert.ok(namen.includes(z) || (/^geraet\.k(\d+)$/.test(z) && namen.includes('geraet.k1..geraet.k64')), `${z} is listed`);
  assert.equal(zielListe().length, j.ziele.length);
  assert.ok(j.ziele.every((z) => z.bereich && z.gilt_fuer), 'every row has a range and says where it applies');
  assert.match(j.ziele.find((z) => z.ziel === 'send.<returnId>').gilt_fuer, /track only/);
});

test('proj_befehl werkzeug: the full text of sampler and proj_analyse; any other name is refused', async (t) => {
  const c = await verbinde(t);
  const s = antwort(await c.callTool({ name: 'proj_befehl', arguments: { werkzeug: 'sampler' } }));
  assert.ok(s.text.length > 10000 && s.text.includes('sfz_export'));
  const a = antwort(await c.callTool({ name: 'proj_befehl', arguments: { werkzeug: 'proj_analyse' } }));
  assert.ok(a.text.length > 10000 && a.text.includes('abgleich'));
  assert.ok((await c.callTool({ name: 'proj_befehl', arguments: { werkzeug: 'abbrechen' } })).isError);
  assert.deepEqual(befehlAntwort({ befehl: 'nix' }).code, 404);
});

test('proj_befehl: the werkzeug argument is no closed enum, so a client that validates the schema may ask for every tool with a long text', async (t) => {
  const c = await verbinde(t);
  const tools = (await c.listTools()).tools;
  const schema = tools.find((x) => x.name === 'proj_befehl').inputSchema.properties.werkzeug;
  assert.equal(schema.type, 'string');
  assert.equal(schema.enum, undefined, 'no enum: the names with a long text are many and grow with langText');
  for (const n of ['jam', 'pegel', 'graphen', 'maschine', 'proj_export', 'mix_aufnahme']) {
    const voll = antwort(await c.callTool({ name: 'proj_befehl', arguments: { werkzeug: n } }));
    assert.ok(voll.text.length > 1000, `${n} long text is there`);
  }
});

test('every tool that was cut on 2026-12-15 keeps its long text behind proj_befehl werkzeug, and its description points there', async (t) => {
  const c = await verbinde(t);
  const tools = (await c.listTools()).tools;
  for (const n of ['seq', 'regler', 'maschine', 'proj_export', 'strudel', 'proj_noten', 'lage', 'mix_aufnahme', 'ueberblick', 'warte', 'klang', 'pegel']) {
    const d = tools.find((x) => x.name === n).description;
    assert.ok(d.length <= LIMIT && d.includes(`proj_befehl {werkzeug: "${n}"}`), `${n} points to its long text`);
    const voll = antwort(await c.callTool({ name: 'proj_befehl', arguments: { werkzeug: n } }));
    assert.ok(voll.text.length > 1000, `${n} long text is there`);
  }
  const m = antwort(await c.callTool({ name: 'proj_befehl', arguments: { werkzeug: 'mix_aufnahme' } }));
  assert.ok(m.text.includes('beat_start') && m.text.includes('segment_min'), 'mix_aufnahme: start answer with beat_start and the segment text are in the long text');
});

test('no tool description is longer than the limit, except the tools on the dated allowlist; the list only shrinks', async (t) => {
  const c = await verbinde(t);
  const tools = (await c.listTools()).tools;
  const zu_lang = tools.filter((x) => x.description.length > LIMIT).map((x) => `${x.name}:${x.description.length}`);
  const neu = zu_lang.filter((x) => !Object.hasOwn(ERLAUBT_LANG, x.split(':')[0]));
  assert.deepEqual(neu, [], `these descriptions are over $2000 characters: shrink them (langText in commands_help.ts) or, for a text that cannot be split, list them with the date`);
  for (const n of Object.keys(ERLAUBT_LANG)) {
    const x = tools.find((y) => y.name === n);
    assert.ok(x, `${n} on the allowlist is a tool`);
    assert.ok(x.description.length > LIMIT, `${n} fits now (${x.description.length}): delete it from the allowlist`);
    assert.match(ERLAUBT_LANG[n], /^\d{4}-\d{2}-\d{2}$/);
  }
  for (const n of ['proj_aendern', 'sampler', 'proj_analyse', 'proj_befehl']) assert.ok(!Object.hasOwn(ERLAUBT_LANG, n), `${n} is not on the allowlist`);
});
