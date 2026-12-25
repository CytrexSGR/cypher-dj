// The worked example of the passes (skill djk-production, references/passes-example-acid.md): every call block is valid against the schema the MCP
// client really gets, and its command lists run on the project model, so that the finished arrangement passes proj_sheet check (structure).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { neuesProjekt, pruefeFehler } from '../../ui/project/model.ts';
import { fuehreListeAus } from '../../ui/project/commands.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { structure } from '../sheet_check.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const HAND = path.resolve(HIER, '..', 'hand.ts');
const SKILL = path.resolve(HIER, '..', '..', '..', 'docs', 'veroeffentlichung', 'public', 'skills', 'djk-production', 'references');
const calls = [...fs.readFileSync(path.join(SKILL, 'passes-example-acid.md'), 'utf8').matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]));
const KIT = ['bd', 'sd', 'sd', 'rim', 'cp', 'hh', 'hh', 'oh'].map((name, i) => ({ note: 36 + i, name }));

test('every call of the example is a tool with arguments its schema takes', async (t) => {
  const s = http.createServer((q, a) => { a.writeHead(404); a.end('{}'); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const tools = (await c.listTools()).tools;
  const ajv = new Ajv({ strict: false });
  assert.ok(calls.length > 40, 'the call blocks were found');
  for (const [i, call] of calls.entries()) {
    const tool = tools.find((x) => x.name === call.tool);
    assert.ok(tool, `block ${i + 1}: no tool ${call.tool}`);
    const check = ajv.compile({ ...tool.inputSchema, additionalProperties: false });
    assert.ok(check(call.arguments), `block ${i + 1} ${call.tool}: ${ajv.errorsText(check.errors)}`);
  }
});

test('the command lists run on the project model and the finished arrangement fits its sheet', () => {
  let p = neuesProjekt('x');
  const run = (befehle) => { p = fuehreListeAus(p, befehle, { quelle: 'cypher', musterUebersetze: musterZuEreignissen, kitKlaenge: () => KIT }).projekt; };
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  for (const [i, { tool, arguments: a }] of calls.entries()) {
    try {
      if (tool === 'proj_aendern') run(a.befehle);
      else if (tool === 'proj_muster') run([{ befehl: 'clip_aus_muster', ...pick(a, ['spur_id', 'start_beat', 'clip_id', 'code', 'takte', 'ueberschreiben']) }]);
      else if (tool === 'proj_sheet' && a.aktion === 'write') run([{ befehl: 'sheet_set', ...a.sheet }]);
    } catch (e) { assert.fail(`block ${i + 1} ${tool}: ${e.grund ?? ''} ${e.message}`); }
  }
  assert.equal(pruefeFehler(p), null);
  assert.deepEqual(p.spuren.map((s) => [s.id, s.name]), [['s1', 'Kick'], ['s2', 'Hats'], ['s3', 'Clap'], ['s4', 'Acid'], ['s5', 'Atmo']]);
  assert.deepEqual(structure(p).findings, []);
  assert.equal(p.sheet.pass, 7);
});
