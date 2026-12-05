// Wave 31 S3: a composite kit `<base>+<extra>` is answered the way the stream resolves it (areas/proj/kit_verbund.ts), and the stream facts name its parts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verbundZeige, teileVon, ZUSATZ_NOTE } from '../areas/proj/kit_verbund.ts';
import { ladeKits } from '../../generator/src/kit.mjs';

const wurzel = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'verbund-'));
const kit = (name, klaenge) => {
  fs.mkdirSync(path.join(wurzel, name), { recursive: true });
  fs.writeFileSync(path.join(wurzel, name, 'kit.json'), JSON.stringify({ schema: 1, name, klaenge: klaenge.map(([n, note, frames]) => ({ note, name: n, datei: `${n}.f32`, ...(frames ? { frames } : {}) })) }));
};
kit('basis', [['bd:0', 0, 48000], ['bd:1', 1, 24000], ['hh:0', 2, 4800]]);
kit('extra', [['rec0:0', 112, 96000], ['hh:0', 113, 9600]]);
kit('nur-extra', [['x:0', 0], ['y:0', 1]]);

test('S3 the parts of a name: a plus makes a composite, no plus is a plain kit', () => {
  assert.deepEqual(teileVon('techno+rec'), ['techno', 'rec']);
  assert.equal(teileVon('techno'), null);
});

test('S3 zeige of a composite: the sounds of both parts, each with its part; the later part wins on a name both hold and the answer says so', () => {
  const r = verbundZeige('basis+extra', wurzel);
  assert.equal(r.code, undefined, JSON.stringify(r));
  assert.deepEqual(r.teile, ['basis', 'extra']);
  assert.deepEqual(r.klaenge.map((k) => `${k.name}@${k.note}:${k.aus}${k.ueberdeckt ? `/hides ${k.ueberdeckt}` : ''}`),
    ['bd:0@0:basis', 'bd:1@1:basis', 'hh:0@241:extra/hides basis', 'rec0:0@240:extra']);
  assert.equal(ZUSATZ_NOTE, 128);
  const hh = r.namen.find((n) => n.name === 'hh');
  assert.deepEqual(hh, { name: 'hh', varianten: 1, sekunden: [0.2], aus: ['extra'], ring: 2 });
  assert.deepEqual(r.namen.find((n) => n.name === 'bd'), { name: 'bd', varianten: 2, sekunden: [1, 0.5], aus: ['basis'] });
  assert.match(r.text, /1 sound name is in both parts: the later part \(extra\) wins, as the stream resolves it/);
  assert.match(r.text, /The variant number of hh wraps over the variants of both parts together/);
});

test('S3 the answer is what the stream resolves: the same note for every sound as generator/src/kit.mjs ladeKits gives', () => {
  const r = verbundZeige('basis+extra', wurzel);
  const s = ladeKits(path.join(wurzel, 'basis'), path.join(wurzel, 'extra'));
  assert.equal(s.name, 'basis+extra');
  for (const k of r.klaenge) assert.equal(s.note.get(k.name), k.note, k.name);
  assert.equal(s.note.size, r.klaenge.length);
  for (const n of r.namen) assert.equal(s.bank.get(n.name), n.ring ?? n.varianten, n.name);
});

test('S3 no name in both parts: no ring, no hidden sound, the text says so', () => {
  const r = verbundZeige('basis+nur-extra', wurzel);
  assert.equal(r.klaenge.every((k) => k.ueberdeckt === undefined), true);
  assert.equal(r.namen.every((n) => n.ring === undefined), true);
  assert.match(r.text, /No sound name is in both parts/);
});

test('S3 a missing part is named; a missing extra part says the stream plays the base alone', () => {
  const a = verbundZeige('basis+gibtsnicht', wurzel);
  assert.equal(a.code, 404); assert.equal(a.grund, 'kit_unbekannt');
  assert.match(a.text, /the part gibtsnicht is not in the kit folder\. A stream started with it plays basis alone\./);
  const b = verbundZeige('gibtsnicht+extra', wurzel);
  assert.equal(b.code, 404);
  assert.match(b.text, /^gibtsnicht\+extra: the part gibtsnicht is not in the kit folder\.$/);
  const c = verbundZeige('nope1+nope2', wurzel);
  assert.match(c.text, /the part nope1 and nope2 is not in the kit folder/);
});

test('S3 a malformed composite is a 400: three parts, an empty part, a path in a part', () => {
  for (const n of ['a+b+c', 'basis+', '+extra', 'basis+../x']) {
    const r = verbundZeige(n, wurzel);
    assert.equal(r.code, 400, n); assert.equal(r.grund, 'argument_ungueltig');
    assert.match(r.text, /a composite kit is <base>\+<extra>/);
  }
});
