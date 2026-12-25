// A pattern's `kit` line writes its knob values at every launch, so a knob that the box text `play` hands to the player
// must not be written by any pattern of that box: the hand's turn would snap back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const BOXES = ['acid-onewire-133', 'hypnotic-gears-131', 'dub-minimal-126'];

function written(box) {
  const keys = new Set();
  for (const p of box.patterns) {
    let track = 0;
    for (const line of p.text.split('\n')) {
      track = Number(/^spur (\d+)/.exec(line)?.[1] ?? track);
      const kit = /^spur \d+.* kit (.*)$/.exec(line)?.[1] ?? '';
      for (const k of kit.match(/\bk\d+\b/g) ?? []) keys.add(`${track}:${k}`);
    }
  }
  return keys;
}

for (const id of BOXES) {
  test(`${id}: no pattern writes a knob that the play text gives to the hand`, () => {
    const box = JSON.parse(readFileSync(new URL(`../../starter/boxes/${id}.json`, import.meta.url), 'utf8'));
    const named = [...box.play.matchAll(/track (\d+) (k\d+)/g)].map((m) => `${m[1]}:${m[2]}`);
    assert.ok(named.length > 0, 'the play text names its knobs as "track <n> k<m>"');
    assert.deepEqual(named.filter((k) => written(box).has(k)), []);
  });
}
