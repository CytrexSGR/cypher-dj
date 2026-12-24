import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(TOOLS_DIR, '..', '..');
const SCRIPT = path.join(TOOLS_DIR, 'hand_tool_tables.mjs');
const { renderBlock, replaceBlock, collectTools } = await import(SCRIPT);

const START = '<!-- generated:hand-tools -->';
const END = '<!-- /generated:hand-tools -->';

const fake = (name, description, properties, required = []) => ({
  name, array: 'WERKZEUGE_FAKE', description, inputSchema: { type: 'object', properties, required },
});

test('renderBlock escapes pipes and newlines', () => {
  const out = renderBlock([fake('a_tool', 'Reads a|b.\nMore.', {})], { a_tool: { stufe: 'lesen' } });
  assert.match(out, /\| `a_tool` \| lesen \| - \| Reads a\\\|b\. \|/);
  assert.ok(!out.includes('More.'));
  const rows = out.split('\n').filter((l) => l.startsWith('| `'));
  assert.equal(rows.length, 1);
  assert.equal(out.split('\n').filter((l) => l.startsWith('| `a_tool`')).length, 1);
});

test('renderBlock ends the sentence at a newline and keeps one table row', () => {
  const out = renderBlock([fake('b_tool', 'First part\nsecond part. Then more.', {})], { b_tool: { stufe: 'schreiben' } });
  assert.match(out, /\| `b_tool` \| schreiben \| - \| First part \|/);
});

test('renderBlock marks optional parameters', () => {
  const out = renderBlock([fake('c_tool', 'Does c.', { x: {}, y: {} }, ['x'])], { c_tool: { stufe: 'schreiben' } });
  assert.ok(out.includes('| `x`, `y?` |'), out);
});

test('renderBlock counts classes', () => {
  const tools = [fake('t1', 'One.', {}), fake('t2', 'Two.', {}), fake('t3', 'Three.', {})];
  const out = renderBlock(tools, { t1: { stufe: 'lesen' }, t2: { stufe: 'schreiben' }, t3: { stufe: 'zerstoerend' } });
  assert.equal(out.split('\n')[0], '3 tools: 1 read, 1 write, 1 destructive.');
});

test('renderBlock names the class per aktion and groups by array', () => {
  const tools = [
    { ...fake('d1', 'D one.', {}), array: 'WERKZEUGE_ONE' },
    { ...fake('d2', 'D two.', {}), array: 'WERKZEUGE_TWO' },
  ];
  const out = renderBlock(tools, { d1: { stufe: 'schreiben', aktionen: { stand: { stufe: 'lesen' } } }, d2: { stufe: 'lesen' } });
  assert.ok(out.includes('### WERKZEUGE_ONE'));
  assert.ok(out.includes('### WERKZEUGE_TWO'));
  assert.ok(out.includes('| Tool | Class | Parameters | What it does |'));
  assert.match(out, /\| `d1` \| schreiben \(per aktion\) \|/);
});

test('renderBlock cuts a long first sentence at a word end', () => {
  const long = 'word '.repeat(80).trim();
  const out = renderBlock([fake('e_tool', long, {})], { e_tool: { stufe: 'lesen' } });
  const row = out.split('\n').find((l) => l.startsWith('| `e_tool`'));
  const cell = row.split(' | ').pop().replace(/ \|$/, '');
  assert.ok(cell.length <= 200, String(cell.length));
  assert.ok(cell.endsWith(' word…') || cell.endsWith('word…'), cell);
});

test('replaceBlock replaces conflict markers inside the block', () => {
  const text = `before\n${START}\n<<<<<<< HEAD\nold a\n=======\nold b\n>>>>>>> branch\n${END}\nafter\n`;
  const out = replaceBlock(text, 'NEW');
  assert.equal(out, `before\n${START}\nNEW\n${END}\nafter\n`);
  assert.ok(!/^(<<<<<<<|=======|>>>>>>>)/m.test(out));
});

test('replaceBlock refuses a missing marker', () => {
  assert.throws(() => replaceBlock(`x\n${START}\ny\n`, 'N'));
  assert.throws(() => replaceBlock(`x\n${END}\ny\n`, 'N'));
  assert.throws(() => replaceBlock('nothing here\n', 'N'));
});

test('replaceBlock refuses a marker that appears twice', () => {
  assert.throws(() => replaceBlock(`${START}\na\n${END}\n${START}\nb\n${END}\n`, 'N'));
});

test('collectTools counts every tool once', async () => {
  const tools = await collectTools();
  const pinned = JSON.parse(fs.readFileSync(path.join(REPO, 'djk', 'tests', 'zaehlstaende.json'), 'utf8')).hand_werkzeuge;
  assert.equal(tools.length, pinned);
  assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
  for (const t of tools) {
    assert.equal(typeof t.array, 'string');
    assert.ok(t.array.startsWith('WERKZEUGE_'));
    assert.equal(typeof t.description, 'string');
    assert.equal(typeof t.inputSchema, 'object');
  }
});

test('compare mode is green on the checked-in AUFRUF.md', () => {
  const r = spawnSync('node', [SCRIPT], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
