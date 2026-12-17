// Settings plan task 6: the env and toml line editors keep foreign lines and round-trip values through real bash.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { liesEnv, setzeEnv } from '../einstellungen/lines_env.ts';
import { liesToml, setzeToml } from '../einstellungen/lines_toml.ts';
import { schreibeAtomar, pruefeWert, tomlWert } from '../einstellungen/pruefen.ts';
import { parse as parseToml } from '../../conductor/node_modules/smol-toml/dist/index.js';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zeilen-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('liesEnv: plain, export, single and double quotes, comments ignored', () => {
  const m = liesEnv('# c\n\nA=1\nexport B="x y"\nC=\'a b\'\n  D = nope\nE="a\\"b\\$c\\\\d"\n');
  assert.equal(m.get('A'), '1');
  assert.equal(m.get('B'), 'x y');
  assert.equal(m.get('C'), 'a b');
  assert.equal(m.has('D'), false);
  assert.equal(m.get('E'), 'a"b$c\\d');
});

test('liesEnv: the last assignment wins, as in bash', () => {
  assert.equal(liesEnv('A=1\nA=2\n').get('A'), '2');
});

test('setzeEnv keeps comments, blank lines and unknown lines', () => {
  const src = '# head\n\nFOO=bar\nsome junk line\n# tail\n';
  const out = setzeEnv(src, 'X', 'v');
  assert.equal(out, '# head\n\nFOO=bar\nsome junk line\n# tail\nX="v"\n');
  assert.equal(setzeEnv(out, 'X', 'w'), '# head\n\nFOO=bar\nsome junk line\n# tail\nX="w"\n');
});

test('setzeEnv on an empty text and a text without final newline', () => {
  assert.equal(setzeEnv('', 'X', '1'), 'X="1"\n');
  assert.equal(setzeEnv('A=1', 'X', '1'), 'A=1\nX="1"\n');
});

test('setzeEnv D9: duplicates and export lines: first gets the value, later ones are removed', () => {
  const src = 'A=1\nexport X=old\nB=2\nX=again\n# keep\nexport X="third"\n';
  const out = setzeEnv(src, 'X', 'new');
  assert.equal(out, 'A=1\nX="new"\nB=2\n# keep\n'); // systemd ignores `export NAME=` lines, so the prefix goes
});

test('setzeEnv equal to a default still writes; null removes every line of the name', () => {
  assert.equal(setzeEnv('A=1\n', 'A', '1'), 'A="1"\n');
  assert.equal(setzeEnv('A=1\nX=2\n# c\nexport X=3\n', 'X', null), 'A=1\n# c\n');
  assert.equal(setzeEnv('A=1\n', 'X', null), 'A=1\n');
});

test('setzeEnv: newline or NUL is ungueltig', () => {
  assert.throws(() => setzeEnv('', 'X', 'a\nb'), (e) => e.grund === 'ungueltig');
  assert.throws(() => setzeEnv('', 'X', 'a\0b'), (e) => e.grund === 'ungueltig');
  assert.throws(() => setzeEnv('', 'X', 'a\rb'), (e) => e.grund === 'ungueltig');
});

test('setzeEnv: a bad variable name is refused', () => {
  assert.throws(() => setzeEnv('', 'a b', '1'), (e) => e.grund === 'ungueltig');
});

test('quoting round trip through real bash', (t) => {
  const d = tmp(t);
  const f = path.join(d, 'u.env');
  const werte = ['a b', 'a"b', '$HOME', 'back\\slash', '/trailing/slash/', '`echo hi`', "it's", '$(touch /nonexistent/x)', 'tab\there', '', '${HOME}x', 'ä ö ü', '100%'];
  for (const w of werte) {
    fs.writeFileSync(f, setzeEnv('# x\n', 'X', w));
    const bash = execFileSync('bash', ['-c', 'set -a; . "$1"; printf %s "$X"', 'b', f], { encoding: 'utf8' });
    assert.equal(bash, w, `bash read of ${JSON.stringify(w)}`);
    assert.equal(liesEnv(fs.readFileSync(f, 'utf8')).get('X'), w, `liesEnv of ${JSON.stringify(w)}`);
  }
});

test('liesEnv agrees with bash on hand written forms', (t) => {
  const d = tmp(t);
  const f = path.join(d, 'u.env');
  const txt = 'A=plain\nexport B="x y"\nC=\'single $x\'\nD="dq \\$HOME \\"q\\""\n';
  fs.writeFileSync(f, txt);
  const m = liesEnv(txt);
  for (const n of ['A', 'B', 'C', 'D']) {
    const b = execFileSync('bash', ['-c', `set -a; . "$1"; printf %s "$${n}"`, 'b', f], { encoding: 'utf8' });
    assert.equal(m.get(n), b, n);
  }
});

test('toml: comments and unrelated lines survive, tables are not touched', () => {
  const src = '# top\nversion = 1\n\nhall_faeden = 4  # inline\nname = "x"\n[tabelle]\nhall_faeden = 9\n';
  assert.equal(liesToml(src).get('hall_faeden'), '4');
  assert.equal(liesToml(src).get('name'), 'x');
  assert.equal(liesToml(src).get('version'), '1');
  const out = setzeToml(src, 'hall_faeden', 8);
  assert.equal(out, '# top\nversion = 1\n\nhall_faeden = 8  # inline\nname = "x"\n[tabelle]\nhall_faeden = 9\n');
});

test('toml: string, number and bool are written with the right syntax', () => {
  let s = 'version = 1\n';
  s = setzeToml(s, 'a', 'text "q" \\ end');
  s = setzeToml(s, 'b', 12);
  s = setzeToml(s, 'c', 1.5);
  s = setzeToml(s, 'd', true);
  s = setzeToml(s, 'e', false);
  assert.equal(s, 'version = 1\na = "text \\"q\\" \\\\ end"\nb = 12\nc = 1.5\nd = true\ne = false\n');
  const m = liesToml(s);
  assert.equal(m.get('a'), 'text "q" \\ end');
  assert.equal(m.get('b'), '12');
  assert.equal(m.get('d'), 'true');
});

test('toml: new top-level key is inserted before the first table, null removes, empty text starts with version', () => {
  assert.equal(setzeToml('x = 1\n[t]\ny = 2\n', 'z', 3), 'x = 1\nz = 3\n[t]\ny = 2\n');
  assert.equal(setzeToml('x = 1\nz = 2\n', 'z', null), 'x = 1\n');
  assert.equal(setzeToml('', 'z', 3), 'version = 1\nz = 3\n');
  assert.throws(() => setzeToml('', 'z', 'a\nb'), (e) => e.grund === 'ungueltig');
  assert.throws(() => setzeToml('', 'bad key', 1), (e) => e.grund === 'ungueltig');
  assert.throws(() => setzeToml('', 'z', Number.NaN), (e) => e.grund === 'ungueltig');
});

test('toml: duplicate top-level keys collapse to one line', () => {
  assert.equal(setzeToml('a = 1\nb = 2\na = 3\n', 'a', 5), 'a = 5\nb = 2\n');
});

test('schreibeAtomar: creates parents, replaces whole, leaves no temp file', async (t) => {
  const d = tmp(t);
  const f = path.join(d, 'a', 'b', 'u.env');
  await schreibeAtomar(f, 'one\n');
  await schreibeAtomar(f, 'two\n');
  assert.equal(fs.readFileSync(f, 'utf8'), 'two\n');
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['u.env']);
});

test('schreibeAtomar: concurrent writes end with one complete content', async (t) => {
  const d = tmp(t);
  const f = path.join(d, 'u.env');
  await Promise.all(Array.from({ length: 20 }, (_, i) => schreibeAtomar(f, `V=${String(i).repeat(1000)}\n`)));
  assert.match(fs.readFileSync(f, 'utf8'), /^V=(\d+)\n$/);
  assert.deepEqual(fs.readdirSync(d), ['u.env']);
});

test('setzeEnv keeps a trailing comment of the replaced line', () => {
  assert.equal(setzeEnv('A=1 # why\nX="old" # keep me\n', 'X', 'new'), 'A=1 # why\nX="new" # keep me\n');
  assert.equal(setzeEnv('X=old   #c\n', 'X', 'a b'), 'X="a b"   #c\n');
  // a # inside the value is not a comment
  assert.equal(setzeEnv('X="a # b"\n', 'X', 'n'), 'X="n"\n');
});

test('setzeEnv refuses to touch a multi-line value it would break', () => {
  assert.throws(() => setzeEnv('A="l1\nl2"\n', 'A', 'x'), (e) => e.grund === 'ungueltig');
  assert.throws(() => setzeEnv('A="l1\nl2"\n', 'A', null), (e) => e.grund === 'ungueltig');
  assert.equal(setzeEnv('A="l1\nl2"\n', 'B', '1'), 'A="l1\nl2"\nB="1"\n');
});

test('toml: a trailing comment of the replaced line survives, also after a string value', () => {
  assert.equal(setzeToml('a = 4   # c\nb = "x # y"  # d\n', 'a', 5), 'a = 5   # c\nb = "x # y"  # d\n');
  assert.equal(setzeToml('b = "x # y"  # d\n', 'b', 'z'), 'b = "z"  # d\n');
});

test('toml: control characters are escaped and parse back', () => {
  const w = 'a\x01b\x1bc\x7fd\te';
  const t = setzeToml('', 'k', w);
  assert.ok(!/[\x00-\x08\x0b-\x1f\x7f]/.test(t.replace('\n', '')), 'no raw control characters');
  assert.equal(parseToml(t).k, w);
  assert.equal(liesToml(t).get('k'), w);
});

test('chain: pruefeWert -> tomlWert -> setzeToml -> parsed back with the right type', (t) => {
  const E = (typ, grenzen) => ({ id: 'x.y', gruppe: 'leistung', titel: 'T', hilfe: 'H', typ, vorgabe: null, speicher: { art: 'toml', datei: 'kern.toml', schluessel: 'k' },
    leser: ['kern'], wirkung: 'neustart_studio', sicht: 'nutzer', ...(grenzen ? { grenzen } : {}) });
  const u = { home: '/h', heim: '/h/c', konfig: '/h/.config/c' };
  const fall = [[E('ganzzahl'), '8', 8], [E('zahl'), 0.5, 0.5], [E('schalter'), true, true], [E('schalter'), '0', false], [E('text'), 'a "q" b', 'a "q" b'],
    [E('auswahl', { werte: ['fast', 'slow'] }), 'fast', 'fast'], [E('ordner'), '/x/y z', '/x/y z']];
  for (const [e, roh, erwartet] of fall) {
    const r = pruefeWert(e, roh, u);
    assert.equal(r.ok, true);
    const text = setzeToml('version = 1\n', 'k', tomlWert(e, r.wert));
    const v = parseToml(text).k;
    assert.strictEqual(v, erwartet, `${e.typ} ${text}`);
  }
});

test('schreibeAtomar keeps the file mode under umask 022 and a new file is 0600', async (t) => {
  const d = tmp(t);
  const f = path.join(d, 'u.env');
  fs.writeFileSync(f, 'a\n'); fs.chmodSync(f, 0o664);
  const alt = process.umask(0o022);
  try {
    await schreibeAtomar(f, 'b\n');
    assert.equal(fs.statSync(f).mode & 0o777, 0o664);
    await schreibeAtomar(path.join(d, 'neu'), 'x\n');
    assert.equal(fs.statSync(path.join(d, 'neu')).mode & 0o777, 0o600);
  } finally { process.umask(alt); }
});

test('schreibeAtomar writes through a symlink and leaves it a symlink', async (t) => {
  const d = tmp(t);
  const real = path.join(d, 'real.env'), link = path.join(d, 'link.env');
  fs.writeFileSync(real, 'a\n'); fs.symlinkSync(real, link);
  await schreibeAtomar(link, 'b\n');
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(real, 'utf8'), 'b\n');
  assert.deepEqual(fs.readdirSync(d).sort(), ['link.env', 'real.env']);
});

test('toml: a CRLF file is read and edited in place, the endings stay, a new key follows the file\'s ending (no duplicate)', () => {
  const crlf = 'version = 1\r\nhall = 4 # c\r\n[tab]\r\nx = 1\r\n';
  assert.equal(liesToml(crlf).get('hall'), '4');
  assert.equal(setzeToml(crlf, 'hall', 5), 'version = 1\r\nhall = 5 # c\r\n[tab]\r\nx = 1\r\n');
  assert.equal(setzeToml(crlf, 'neu', true), 'version = 1\r\nhall = 4 # c\r\nneu = true\r\n[tab]\r\nx = 1\r\n');
  assert.equal(setzeToml(crlf, 'hall', null), 'version = 1\r\n[tab]\r\nx = 1\r\n');
});

test('toml: a multi-line array is one value: replaced or removed whole, continuation lines are no keys or tables, a new key goes after it', () => {
  const t = 'version = 1\nliste = [\n  [1, 2],   # a nested row\n  [3],\n  "x = y",\n]\nrest = 7\n[tab]\nliste = 9\n';
  assert.equal(liesToml(t).get('rest'), '7');
  assert.equal(liesToml(t).get('liste'), '[ [1, 2], [3], "x = y", ]');
  const neu = setzeToml(t, 'liste', 3);
  assert.equal(neu, 'version = 1\nliste = 3\nrest = 7\n[tab]\nliste = 9\n');
  assert.deepEqual(JSON.parse(JSON.stringify(parseToml(neu))), { version: 1, liste: 3, rest: 7, tab: { liste: 9 } });
  assert.equal(setzeToml(t, 'liste', null), 'version = 1\nrest = 7\n[tab]\nliste = 9\n');
  const nach = setzeToml('a = [\n  [1],\n]\n[t]\n', 'b', 2);
  assert.equal(nach, 'a = [\n  [1],\n]\nb = 2\n[t]\n');
  assert.deepEqual(JSON.parse(JSON.stringify(parseToml(nach))), { a: [[1]], b: 2, t: {} });
  const ml = 'a = """\nx = 1\n[y]\n"""\n';
  assert.equal(setzeToml(ml, 'c', 1), ml + 'c = 1\n');
});
