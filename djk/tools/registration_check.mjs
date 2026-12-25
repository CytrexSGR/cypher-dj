#!/usr/bin/env node
// registration_check.mjs: no `*.test.mjs` file may await at top level once it has registered a test. The gate runs node with --test-force-exit:
// the runner ends a file as soon as the tests registered so far have finished, so what is registered behind such an await is cancelled or never runs,
// and the file can stay green (CI run 891: four tests of one file were never reported).
//   node djk/tools/registration_check.mjs [--root DIR]   every *.test.mjs git knows below DIR; exit 0 clean, 1 findings as file:line
// The fix: imports and set-up above the first test(), or in before() / inside the test that needs it.
// Seen: test/it/describe/suite of node:test (and .skip/.only/.todo), also inside top-level loops, callbacks and functions of the same file.
// Not seen: a test registered by a function imported from another file.
// The parser is the acorn that node itself carries: the Pins step has no node packages, only node.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
if (!process.execArgv.includes('--expose-internals')) {
  const r = spawnSync(process.execPath, ['--expose-internals', SELF, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(r.status ?? 2);
}
const acorn = createRequire(import.meta.url)('internal/deps/acorn/acorn/dist/acorn');

const NAMES = ['test', 'it', 'describe', 'suite'];
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const LOOPS = new Set(['ForStatement', 'ForOfStatement', 'ForInStatement', 'WhileStatement', 'DoWhileStatement']);

const children = (n) => Object.values(n).flat().filter((c) => c && typeof c.type === 'string');
const some = (n, fn) => fn(n) || children(n).some((c) => some(c, fn));

/** The lines of the awaits that can end the file before all of its tests are registered. */
function findings(source) {
  const program = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true, allowHashBang: true });
  const names = new Set(NAMES);
  for (const n of program.body) {
    if (n.type === 'ImportDeclaration' && ['node:test', 'test'].includes(n.source.value)) for (const s of n.specifiers) {
      if (s.type === 'ImportDefaultSpecifier' || NAMES.includes(s.imported?.name)) names.add(s.local.name);
    }
  }
  const registers = new Set();   // functions of this file that register a test
  const isRegistration = (n) => {
    if (n.type !== 'CallExpression') return false;
    const c = n.callee;
    if (c.type === 'Identifier') return names.has(c.name) || registers.has(c.name);
    return c.type === 'MemberExpression' && names.has(c.object.name) && ['skip', 'only', 'todo'].includes(c.property.name);
  };
  const local = [];
  some(program, (n) => {
    if (n.type === 'FunctionDeclaration') local.push([n.id?.name, n]);
    if (n.type === 'VariableDeclarator' && n.init && FUNCTIONS.has(n.init.type)) local.push([n.id.name, n.init]);
    return false;
  });
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, fn] of local) if (name && !registers.has(name) && some(fn.body, isRegistration)) { registers.add(name); grew = true; }
  }

  const tests = [], awaits = [], loops = [];
  // top: this code runs while the module is evaluated (an await here suspends the module)
  const walk = (n, top) => {
    if (FUNCTIONS.has(n.type)) return;
    if (top && (n.type === 'AwaitExpression' || (n.type === 'ForOfStatement' && n.await) || n.kind === 'await using')) awaits.push(n);
    if (top && LOOPS.has(n.type)) loops.push(n);
    const registration = isRegistration(n);
    if (registration) tests.push(n);
    for (const c of children(n)) walk(c, top);
    // a callback handed to anything but test() itself (cases.forEach, a table helper) registers when that call runs
    if (n.type === 'CallExpression' && !registration) {
      for (const f of [n.callee, ...n.arguments]) if (FUNCTIONS.has(f.type)) walk(f.body, false);
    }
  };
  walk(program, true);
  const inside = (a, b) => b.start >= a.start && b.end <= a.end;
  return awaits.filter((a) => tests.some((t) => t.start < a.start)
    || (tests.some((t) => inside(a, t)) && tests.some((t) => t.start >= a.end))
    || loops.some((l) => inside(l, a) && tests.some((t) => inside(l, t))))   // the next turn comes after the tests of this one
    .map((a) => a.loc.start.line);
}

const i = process.argv.indexOf('--root');
const root = path.resolve(i > 0 ? process.argv[i + 1] : path.join(path.dirname(SELF), '..', '..'));
const files = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.test.mjs'],
  { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean).sort();
let count = 0;
for (const file of files) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) continue;   // deleted, not yet committed
  const source = fs.readFileSync(full, 'utf8');
  if (!source.includes('await')) continue;
  try {
    for (const line of new Set(findings(source))) {
      console.log(`${file}:${line}: top-level await after a test() registration; the tests behind it can be lost`);
      count++;
    }
  } catch (e) {
    console.log(`${file}:${e.loc?.line ?? 1}: not parsed: ${e.message}`);
    count++;
  }
}
console.log(count ? `registration_check: ${count} finding(s). Move imports and set-up above the first test(), or into before() or the test.`
  : `registration_check: ok (${files.length} test files)`);
process.exitCode = count ? 1 : 0;
