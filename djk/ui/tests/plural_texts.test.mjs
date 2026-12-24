// Visible texts that count something that can be exactly one go through zaehlText (public/format_text.js): "1 cell", never "1 cells".
// The spots below printed the plural for every count; the test holds that none of them builds "<count> <plural>" by hand again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { zaehlText } from '../public/format_text.js';

const SPOTS = {
  'scene_machines.ts': ['cells'],
  'project/versionen_comparison.ts': ['bars', 'lanes', 'knobs', 'clips'],
  'public/loopdeck/sets.js': ['cells'],
  'public/deck_view.js': ['bars'],
  'public/browse_detail.js': ['tracks'],
  'public/browser/hoerbank_logic.js': ['presets', 'bars'],
  'public/browser/sektion_library.js': ['files'],
  'public/browser/sektion_project.js': ['files'],
  'public/browser/sektion_kits.js': ['pads'],
  'public/browser/pflege_panel.js': ['tracks'],
  'public/browser/einwurf.js': ['files'],
  'public/cdj/cdj.js': ['tracks', 'files'],
  'public/werkbank/regal.js': ['beats', 'bars'],
  'public/werkbank/schnitt_kit.js': ['bars'],
  'public/production/midi_import.js': ['notes'],
  'public/seq_szenen.js': ['patterns'],
  'public/rack/rack_kompakt.js': ['pads'],
};

test('the plural rule', () => {
  assert.equal(zaehlText(1, 'cell'), '1 cell');
  assert.equal(zaehlText(0, 'cell'), '0 cells');
});

for (const [file, words] of Object.entries(SPOTS)) {
  test(`${file}: no hand-built plural`, () => {
    const source = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const hits = source.split('\n').filter((line) => words.some((w) => new RegExp(`\\$\\{(?![A-Z_]+\\})[^}]*\\}\\)? (?:(?:more|MIDI) )?${w}\\b`).test(line)));
    assert.deepEqual(hits, []);
  });
}
