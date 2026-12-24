// P7: the hand follows the places of the source. The target source of phase 3 (nine places: A to D, E to H of kind module, L of kind
// loops) generates a pult.ts into a throw-away tree; the hand of today runs against it in a child process and every place is
// checked in a table. The expectations come from the source file, never from a typed count.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HIER, '..', '..', '..');
const SOURCE = JSON.parse(fs.readFileSync(path.join(REPO, 'djk/tools/count_probe/target/phase3.json'), 'utf8'));
const PLACES = SOURCE.container;   // [{id, pfad, kind, player?}]
const FLAGS = ['--preserve-symlinks', '--preserve-symlinks-main'];

let tree = '';
function bauBaum() {
  tree = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-nine-'));
  fs.mkdirSync(path.join(tree, 'djk', 'contract'), { recursive: true });
  for (const e of fs.readdirSync(path.join(REPO, 'djk'))) if (e !== 'contract') fs.symlinkSync(path.join(REPO, 'djk', e), path.join(tree, 'djk', e));
  for (const e of fs.readdirSync(path.join(REPO, 'djk', 'contract'))) {
    if (e !== 'pult.ts') fs.symlinkSync(path.join(REPO, 'djk', 'contract', e), path.join(tree, 'djk', 'contract', e));
  }
  const py = 'import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); import erzeuge_pult as e; '
    + 'sys.stdout.write(e.erzeuge_ts(e.laden(Path(sys.argv[2]))))';
  const r = spawnSync('python3', ['-I', '-c', py, path.join(REPO, 'djk/contract'), path.join(REPO, 'djk/tools/count_probe/target/phase3.json')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  fs.writeFileSync(path.join(tree, 'djk', 'contract', 'pult.ts'), r.stdout);
}
test.before(bauBaum);
test.after(() => { if (tree) fs.rmSync(tree, { recursive: true, force: true }); });

function probe() {
  const r = spawnSync(process.execPath, [...FLAGS, path.join(HIER, 'support', 'nine_places_probe.mjs')], { encoding: 'utf8', env: { ...process.env, NINE_TREE: tree } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('the mutation tree really has the places of the target source', () => {
  const o = probe();
  assert.equal(o.places, PLACES.length);
  assert.equal(o.rows.length, PLACES.length);
});

// the table: one row per place of the source
for (const [i, p] of PLACES.entries()) {
  const n = i + 1, hatPlayer = p.player !== undefined, fest = p.kind === 'loops';
  test(`place ${p.id} (${p.pfad}, kind ${p.kind}): enums, strips, overview, silence and weiter follow the source`, () => {
    const o = probe(), z = o.rows[i];
    assert.deepEqual([z.letter, z.strip, z.kind, z.fixed], [p.id, p.pfad, p.kind, fest]);
    // module tools: a place by letter or number; a module is stems and needs a player (spec eight-places D1)
    assert.equal(o.slot.enum.includes(p.id), hatPlayer, 'slot letter');
    assert.equal(o.slot.enum.includes(n), hatPlayer, 'slot number');
    // the overview lists the place with its letter and strip
    assert.equal(z.ueberblickAnzahl, PLACES.length);
    assert.equal(z.ueberblick?.streifen, p.pfad);
    // the silence hints name the strip of the place
    assert.ok(z.still.includes(`read lage ${p.pfad}/fader`), z.still);
    assert.ok(z.streifen.includes(`place ${p.id}: fader at -90 dB`) && z.streifen.includes(`regler ${p.pfad}/fader -8 4`), z.streifen);
    // weiter loads a track deck only on a place with a player
    if (n === 1) assert.deepEqual(z.freiesDeck, { deck: 1 });
    if (!hatPlayer) assert.ok(z.freiesDeck.deck === undefined && z.freiesDeck.fehler !== undefined, `no player at ${p.id}: ${JSON.stringify(z.freiesDeck)}`);
  });
}

test('weiter refuses a place beyond the source and names the range of the source', () => {
  const o = probe();
  assert.equal(o.jenseits.fehler, 'argument_ungueltig');
  assert.ok(o.jenseits.text.includes(`places 1 to ${PLACES.length}`), o.jenseits.text);
});

// the server texts: instructions and tool list of a hand that runs on the target source
const NIEMALS = [/\b(four|Four) (DJ |module )?places?\b/, /\bA to D\b/, /\bA\.\.D\b/, /\bplaces? 1(\.\.| to )4\b/];
async function aufbau(t, hand, extra = []) {
  const s = http.createServer((q, a) => { q.resume(); q.on('end', () => { a.writeHead(404, { 'content-type': 'application/json' }); a.end('{"fehler":"unbekannt"}'); }); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [...extra, hand, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return c;
}

test('the instructions and the tool list of the nine place hand say the places of the source', async (t) => {
  const c = await aufbau(t, path.join(tree, 'djk', 'hand', 'hand.ts'), FLAGS);
  const ids = PLACES.map((p) => p.id), strips = PLACES.map((p) => p.pfad);
  const ins = c.getInstructions();
  assert.ok(ins.includes(`DJ places ${ids[0]} to ${ids[ids.length - 1]} (strips ${strips.join(', ')})`), ins);
  assert.ok(/^Nine DJ places|Nine DJ places/.test(ins), 'the count word comes from the source');
  const alles = JSON.stringify((await c.listTools()).tools);
  // the SEQ deck sits on a place whose type can be chosen: not on a fixed place
  const seq = (await c.listTools()).tools.find((x) => x.name === 'seq');
  const frei = PLACES.flatMap((p, i) => (p.kind === 'loops' ? [] : [i + 1]));
  assert.deepEqual(seq.inputSchema.properties.platz.enum, frei);
  for (const rx of NIEMALS) assert.ok(!rx.test(alles) && !rx.test(ins), `stale text ${rx}`);
});

test('the text sites of the hand name no place count of their own', () => {
  for (const f of ['hand.ts', 'hand_live.ts', 'hand_machine.ts', 'hand_places.ts', 'hand_ueberblick.ts', 'hand_weiter.ts', 'AUFRUF.md']) {
    const text = fs.readFileSync(path.join(HIER, '..', f), 'utf8');
    for (const rx of NIEMALS) {
      const treffer = text.split('\n').flatMap((l, k) => (rx.test(l) ? [`${f}:${k + 1}`] : []));
      assert.deepEqual(treffer, [], `${rx}`);
    }
  }
});
