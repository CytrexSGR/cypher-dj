// The block size the page and its helpers assume (cues/quantum.ts): what the running studio was started with, else the setting.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QUANTUM_DEFAULT, studioQuantum } from '../quantum.ts';

function lauf(t, ordner, inhalt) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-quantum-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  if (inhalt !== undefined) {
    fs.mkdirSync(path.join(d, ordner));
    fs.writeFileSync(path.join(d, ordner, 'start.env'), inhalt);
  }
  return { XDG_RUNTIME_DIR: d };
}

test('without a running studio: CYPHERDJ_QUANTUM, else 256', (t) => {
  assert.equal(QUANTUM_DEFAULT, 256);
  assert.equal(studioQuantum(lauf(t, 'cypherdj')), 256);
  for (const q of [128, 256, 512, 1024]) assert.equal(studioQuantum({ ...lauf(t, 'cypherdj'), CYPHERDJ_QUANTUM: String(q) }), q);
  assert.equal(studioQuantum({ ...lauf(t, 'cypherdj'), CYPHERDJ_QUANTUM: '300' }), 256, 'djk-start refuses it; a helper falls back');
});

test('the running studio wins over the variable; a start.env without QUANTUM is a studio at 256', (t) => {
  assert.equal(studioQuantum({ ...lauf(t, 'cypherdj', "MODID=\nQUANTUM=128\n"), CYPHERDJ_QUANTUM: '1024' }), 128);
  assert.equal(studioQuantum({ ...lauf(t, 'cypherdj', 'MODID=\n'), CYPHERDJ_QUANTUM: '1024' }), 256);
});

test('each instance reads its own start.env (argument before CYPHERDJ_INSTANZ)', (t) => {
  const env = lauf(t, 'cypherdj-c', 'QUANTUM=1024\n');
  assert.equal(studioQuantum({ ...env, CYPHERDJ_INSTANZ: 'c' }), 1024);
  assert.equal(studioQuantum(env, 'c'), 1024);
  assert.equal(studioQuantum(env), 256);
});
