// check_strudel_ref: the Strudel reference of djk-live is checked by the studio's own evaluator, jam mapping and stream window, and the
// checker itself fails what it should: a false claim, an unknown block type, a block without a claim, an open fence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(HIER, '..', 'craft', 'check_strudel_ref.mjs');
// The skill sits under docs/veroeffentlichung/public/ in the work repo and at skills/ in the public export.
const WURZEL = path.resolve(HIER, '..', '..', '..');
const REF = [path.join(WURZEL, 'docs', 'veroeffentlichung', 'public', 'skills', 'djk-live', 'references', 'strudel.md'),
  path.join(WURZEL, 'skills', 'djk-live', 'references', 'strudel.md')].find((p) => fs.existsSync(p));

const INSTALL = [path.join(WURZEL, 'docs', 'veroeffentlichung', 'public', 'hermes', 'install.sh'), path.join(WURZEL, 'hermes', 'install.sh')]
  .find((p) => fs.existsSync(p));

const lauf = (datei) => spawnSync(process.execPath, [TOOL, datei], { encoding: 'utf8', timeout: 120000 });
const schreibe = (zeilen) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'strudel-ref-'));
  const f = path.join(d, 'x.md');
  fs.writeFileSync(f, zeilen.join('\n'));
  return { f, weg: () => fs.rmSync(d, { recursive: true }) };
};

test('every block of the Strudel reference holds, and the file stays short', () => {
  assert.ok(REF, 'references/strudel.md of djk-live exists');
  const r = lauf(REF);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const m = /(\d+) blocks, (\d+) ok, 0 failed/.exec(r.stdout);
  assert.ok(m && Number(m[1]) >= 20, `expected at least 20 blocks: ${r.stdout}`);
  // 420 since the wave 21 skill revision (406 lines: the .add plain-string rule on every path, the long-cycle pointer; 400 before); the text is one reference read once per task
  assert.ok(fs.readFileSync(REF, 'utf8').split('\n').length <= 420, 'the reference stays under 420 lines');
});

test('true claims of every kind pass (positive control)', () => {
  const t = schreibe([
    '```strudel-lines', 's("bd sd")', '```',
    '```strudel-check',
    's("bd sd").rot(1) // expect: error=is not a function',
    's("bd*4").cpm(120) // expect: hint=tempo',
    'silence // expect: silent',
    's("bd*4").slow(3) // expect: period=3 ; fields=s',
    's("bd*4").lpf(800) // expect: jam[kit]=deaf:cutoff ; jam[kit]=reason:cutoff:kein_filter ; stream[kit]=deaf:cutoff',
    'note("c2").lpf(800) // expect: jam[rb338]=curve:geraet.cutoff ; jam[bk]=curve:geraet.k1',
    'note("c2").room(.5) // expect: jam[bk-send]=curve:send.r1 ; jam[bk]=reason:room:kein_send',
    's("perc") // expect: jam[kit]=refused:klang_unbekannt ; jam[kit808]=played ; stream[kit]=dropped:perc',
    '```',
    '```strudel', '// kit', 's("bd*4")', '```',
  ]);
  const r = lauf(t.f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /3 blocks, 3 ok, 0 failed/);
  t.weg();
});

test('stream[bk] and stream[surge] state a filter target: cutoff / resonance reach a knob or a CC, stream[midi] still calls them deaf', () => {
  const wahr = schreibe(['```strudel-check',
    'note("c2*4").cutoff(800).resonance(10) // expect: stream[bk]=played ; stream[bk]=reaches:knob1,knob2 ; stream[surge]=played ; stream[surge]=reaches:cc74,cc71 ; stream[midi]=deaf:cutoff,resonance',
    'note("c2*4").room(.4) // expect: stream[bk]=deaf:room ; stream[bk]=reaches:', '```']);
  const falsch = schreibe(['```strudel-check',
    'note("c2*4").cutoff(800) // expect: stream[midi]=played',
    'note("c2*4").cutoff(800) // expect: stream[bk]=deaf:cutoff',
    'note("c2*4").cutoff(800) // expect: stream[surge]=reaches:knob1', '```']);
  try {
    const a = lauf(wahr.f);
    assert.equal(a.status, 0, a.stdout + a.stderr);
    const b = lauf(falsch.f);
    assert.equal(b.status, 1);
    assert.match(b.stdout, /stream\[midi\] fields taub=cutoff/);
    assert.match(b.stdout, /stream\[bk\] does not report cutoff as taub/);
    assert.match(b.stdout, /stream\[surge\] first event reaches cc74, expected knob1/);
  } finally { wahr.weg(); falsch.weg(); }
});

test('a false claim, an unknown block type, a claim-less line and an open fence fail (negative control)', () => {
  const t = schreibe([
    '```strudel-check',
    's("bd*4").lpf(800) // expect: jam[kit]=played',
    's("bd*4") // expect: jam[kit]=deaf:cutoff',
    's("bd*4") // expect: error=anything',
    's("bd*4") // expect: stream[kit]=dropped:bd',
    's("bd*4") // expect: period=4',
    's("bd*4")',
    's("bd*4") // expect: nonsense',
    '```',
    '```strudel-lines', 's("bd sd").rot(1)', '```',
    '```text', 'note("c2")', '```',
    '```', 'note("c2")', '```',
    '```strudel', '// key: C:minor', 'n("{0 -7 7}%16").scale("C2:minor")', '```',
    '```strudel-lines', 's("bd")',
  ]);
  const r = lauf(t.f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /jam\[kit\] leaves fields without target: cutoff/);
  assert.match(r.stdout, /jam\[kit\] plays cutoff/);
  assert.match(r.stdout, /evaluates, expected a refusal/);
  assert.match(r.stdout, /does not drop bd/);
  assert.match(r.stdout, /period 1, expected 4/);
  assert.match(r.stdout, /no "\/\/ expect:" claim/);
  assert.match(r.stdout, /unreadable claim: nonsense/);
  assert.match(r.stdout, /is not a function/);
  assert.match(r.stdout, /unchecked block type "text"/);
  assert.match(r.stdout, /unchecked block type ""/);
  assert.match(r.stdout, /period 3 bars/);
  assert.match(r.stdout, /fence is never closed/);
  assert.match(r.stdout, /6 blocks, 0 ok, 6 failed/);
  t.weg();
});

test('the Hermes profile install copies the whole djk-live folder, so references/strudel.md rides along', () => {
  assert.ok(INSTALL, 'hermes/install.sh exists');
  const text = fs.readFileSync(INSTALL, 'utf8');
  assert.match(text, /for s in [^;\n]*\bdjk-live\b[^;\n]*; do cp -r "\$skills\/\$s" "\$bau\/skills\/"; done/, 'a loop that cp -r copies each skill folder');
  assert.ok(REF.includes(path.join('djk-live', 'references')), 'the reference sits inside the djk-live folder');
});
