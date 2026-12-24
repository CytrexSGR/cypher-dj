#!/usr/bin/env node
// hand_tool_tables.mjs: the tool tables of djk/hand/AUFRUF.md, generated from the tool objects (the WERKZEUGE_* arrays of djk/hand/hand_*.ts)
// and the class table (HAND_KLASSEN in djk/ui/http/hand_klassen.ts), so the document needs no hand-written tool rows and two branches that
// add a tool do not conflict on a table row.
//   node djk/tools/hand_tool_tables.mjs          compare: exit 0 when the block is current, else exit 1 and a [pin] line
//   node djk/tools/hand_tool_tables.mjs --write  rewrite the block in place (djk/tools/pins_follow_up.sh does this)
// The block sits between the markers `<!-- generated:hand-tools -->` and `<!-- /generated:hand-tools -->`; whatever is between them
// (also git conflict markers) is replaced as a whole. It holds no `zahl:` marker, zaehlstaende.mjs does not need to know it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DJK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HAND_DIR = path.join(DJK, 'hand');
export const DOC_PATH = path.join(HAND_DIR, 'AUFRUF.md');
const DOC_NAME = 'djk/hand/AUFRUF.md';
export const START = '<!-- generated:hand-tools -->';
export const END = '<!-- /generated:hand-tools -->';
const MAX_SENTENCE = 200;

// Every djk/hand/hand_*.ts that exports a WERKZEUGE_* array (the same set djk/hand/tests/support/hand_source.mjs scans), in file name
// order, then export order; a tool name that occurs twice (a list that embeds another) is kept once, at its first place.
export async function collectTools() {
  // hand_core.ts runs a strict parseArgs at import: no argument may be left in argv when the modules are loaded
  process.argv.splice(2);
  const files = fs.readdirSync(HAND_DIR).filter((n) => /^hand_.*\.ts$/.test(n)).sort()
    .filter((n) => /^export const WERKZEUGE_/m.test(fs.readFileSync(path.join(HAND_DIR, n), 'utf8')));
  const seen = new Set();
  const tools = [];
  for (const file of files) {
    const mod = await import(pathToFileURL(path.join(HAND_DIR, file)).href);
    for (const [array, list] of Object.entries(mod)) {
      if (!array.startsWith('WERKZEUGE_') || !Array.isArray(list)) continue;
      for (const w of list) {
        if (seen.has(w.name)) continue;
        seen.add(w.name);
        tools.push({ name: w.name, array, description: w.description, inputSchema: w.inputSchema });
      }
    }
  }
  return tools;
}

// First sentence of a description: up to the first ". " or newline, at most MAX_SENTENCE characters, cut at a word end with an ellipsis.
function firstSentence(description) {
  const text = String(description ?? '').trim();
  const cut = text.search(/\.\s|\r?\n/);
  let s = cut === -1 ? text : (text[cut] === '.' ? text.slice(0, cut + 1) : text.slice(0, cut));
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length > MAX_SENTENCE) {
    s = s.slice(0, MAX_SENTENCE - 1);
    const space = s.lastIndexOf(' ');
    if (space > 0) s = s.slice(0, space);
    s = `${s.replace(/[\s,;:]+$/, '')}…`;
  }
  return s;
}

const cell = (s) => s.replace(/\|/g, '\\|');

function parameters(schema) {
  const props = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object' ? Object.keys(schema.properties) : [];
  if (props.length === 0) return '-';
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  return props.map((k) => `\`${k}${required.has(k) ? '' : '?'}\``).join(', ');
}

export function renderBlock(tools, classes) {
  const count = { lesen: 0, schreiben: 0, zerstoerend: 0 };
  for (const t of tools) {
    const entry = classes[t.name];
    if (!entry || !(entry.stufe in count)) throw new Error(`hand_tool_tables: no class entry for tool ${t.name} in HAND_KLASSEN`);
    count[entry.stufe]++;
  }
  const lines = [`${tools.length} tools: ${count.lesen} read, ${count.schreiben} write, ${count.zerstoerend} destructive.`];
  const arrays = [...new Set(tools.map((t) => t.array))];
  for (const array of arrays) {
    lines.push('', `### ${array}`, '', '| Tool | Class | Parameters | What it does |', '| --- | --- | --- | --- |');
    for (const t of tools.filter((x) => x.array === array)) {
      const entry = classes[t.name];
      const klass = entry.aktionen ? `${entry.stufe} (per aktion)` : entry.stufe;
      lines.push(`| \`${t.name}\` | ${klass} | ${cell(parameters(t.inputSchema).replace(/\n/g, ' '))} | ${cell(firstSentence(t.description))} |`);
    }
  }
  return lines.join('\n');
}

function markerIndex(text, marker) {
  const first = text.indexOf(marker);
  if (first === -1) return -1;
  if (text.indexOf(marker, first + marker.length) !== -1) throw new Error(`hand_tool_tables: marker ${marker} appears more than once`);
  return first;
}

export function replaceBlock(text, block) {
  const s = markerIndex(text, START);
  const e = markerIndex(text, END);
  if (s === -1) throw new Error(`hand_tool_tables: marker ${START} is missing`);
  if (e === -1) throw new Error(`hand_tool_tables: marker ${END} is missing`);
  if (e < s) throw new Error('hand_tool_tables: the end marker stands before the start marker');
  return `${text.slice(0, s + START.length)}\n${block}\n${text.slice(e)}`;
}

async function main() {
  const write = process.argv.slice(2).includes('--write');
  const tools = await collectTools();
  const { HAND_KLASSEN } = await import(pathToFileURL(path.join(DJK, 'ui', 'http', 'hand_klassen.ts')).href);
  const block = renderBlock(tools, HAND_KLASSEN);
  const old = fs.readFileSync(DOC_PATH, 'utf8');
  const neu = replaceBlock(old, block);
  if (write) {
    if (neu !== old) {
      fs.writeFileSync(DOC_PATH, neu);
      console.log(`hand_tool_tables: wrote ${DOC_NAME}`);
    }
    return 0;
  }
  if (neu === old) return 0;
  console.log(`[pin] doc ${DOC_NAME}: generated tool tables are stale: run djk/tools/pins_follow_up.sh`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code), (e) => { console.error(String(e?.stack ?? e)); process.exit(2); });
}
