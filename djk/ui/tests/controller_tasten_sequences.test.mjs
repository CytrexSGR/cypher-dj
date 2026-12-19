// Hand controller fixes: RB step note folds by octaves into the unit's range, TAKT sample-graph tracks (tk-<cutid>) find the takt-stimme controller preset.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MODELLE } from '../areas/live/machine_schritt_modelle.ts';
import { ControllerPresets } from '../areas/controller/preset_store.ts';
import { findePreset } from '../areas/controller/preset_aufloesen.ts';

const rbTon = (ton) => {
  const r = MODELLE.rb.aendere({ spur: { id: 's1' }, slot: 1, zelle: null, l: 16, schritt: 1, art: 'ton', ton });
  const neu = r.befehle[0].zelle;
  return neu.noten[0].ton;
};

test('RB step note above the range folds down by octaves (C5 = 72 writes C4 = 60, not B)', () => {
  assert.equal(rbTon(72), 60);
  assert.equal(rbTon(84), 60);
  assert.equal(rbTon(71), 71);
});

test('RB step note below the range folds up by octaves', () => {
  assert.equal(rbTon(23), 35);
  assert.equal(rbTon(12), 24);
  assert.equal(rbTon(24), 24);
});

test('a TAKT track with a sample graph tk-<cutid> gets the takt-stimme controller preset', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-tk-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const werk = path.join(d, 'werk');
  fs.mkdirSync(path.join(werk, 'lc3'), { recursive: true });
  fs.writeFileSync(path.join(werk, 'lc3', 'takt-stimme.json'), JSON.stringify({ schema: 1, name: 'takt', modell: 'lc3', art: 'instrument', graph: 'takt-stimme', eintraege: [] }));
  const presets = new ControllerPresets({ werk, nutzer: path.join(d, 'nutzer') });
  assert.ok(findePreset(presets, 'lc3', 'takt-stimme'));
  assert.ok(findePreset(presets, 'lc3', 'tk-abc123'), 'tk-* maps to takt-stimme');
  assert.equal(findePreset(presets, 'lc3', 'rawline-stimme'), null);
});
