// The skills must keep the sidechain key and the gain-before-limiter recipes findable (W1-G): the tool description of
// proj_aendern is one very long text, the skills are where an agent looks first.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SKILLS = path.join(WURZEL, 'docs', 'veroeffentlichung', 'public', 'skills');
const DATEIEN = {
  production: path.join(SKILLS, 'djk-production', 'SKILL.md'),
  mix: path.join(SKILLS, 'djk-craft', 'references', 'mix.md'),
};

for (const [name, datei] of Object.entries(DATEIEN)) {
  const text = fs.readFileSync(datei, 'utf8');

  test(`${name}: sidechain from any track with a key object and punkt post`, () => {
    assert.match(text, /key: \{quelle: "spur", nr: <[^>]+>,\s*punkt: "post"\}|"key": \{"quelle": "spur", "nr": \d+, "punkt": "post"\}/);
    assert.match(text, /duck_durch_kick/);
    assert.match(text, /insert_info \{art: "komp"\}/);
    assert.match(text, /schluessel/);
    assert.match(text, /sidechain_spaet/);
  });

  test(`${name}: utility in front of lim, not after`, () => {
    const u = text.search(/art: ?"utility"|"art": "utility"/);
    assert.ok(u >= 0, 'utility recipe missing');
    assert.match(text, /gain/);
    assert.match(text, /utility[^.]*(before|in front of)[^.]*lim|(before|in front of)[^.]*`lim`/i);
  });
}

test('studio-gotchas says a beat FX goes on one stream with fx_zuweisung erz/<n>', () => {
  const text = fs.readFileSync(path.join(SKILLS, 'djk-live', 'references', 'studio-gotchas.md'), 'utf8').replace(/\s+/g, ' ');
  assert.doesNotMatch(text, /cannot be put on one Strudel stream/);
  assert.match(text, /fx_zuweisung \{einheit: 1, kanal: "erz\/3", an: true\}/);
});

test('production recipe: the utility stage comes before lim in the command list', () => {
  const text = fs.readFileSync(DATEIEN.production, 'utf8');
  const u = text.indexOf('"art": "utility"');
  const l = text.indexOf('"art": "lim"');
  assert.ok(u >= 0 && l > u, 'utility must be listed before lim');
  assert.match(text.slice(u - 60, u), /"pos": 0/);
  assert.match(text.slice(l - 60, l), /"pos": 1/);
});
