// Slice 2, task 6: the onsets of the content store reach TransientenLager.fuer before the sidecar and the computation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang } from '../inhalt/access.ts';
import { onsetsSekunden } from '../inhalt/leser.ts';
import { findeTransienten, TransientenLager, TRANSIENTEN_VERSION } from '../project/transients.ts';

const SR = 48000;
const SHA = 'ab' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const umschlag = (eintraege) => ({
  format: 'cypherdj-inhalt/1', art: 'onsets', quelle_sha: SHA, ara: false, erzeuger: { name: 'test', version: '1' }, grad: 'erkannt',
  erzeugt: '2026-12-02T07:00:00Z', eintraege,
});
const mitLager = async (f) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'transienten-inhalt-'));
  const audio = path.join(d, 'audio'); fs.mkdirSync(audio);
  const z = new InhaltZugang({ ablage: new InhaltAblage({ ordner: path.join(d, 'store') }) });
  try { await f({ z, audio, lager: (o = {}) => new TransientenLager(audio, { inhalt: (sha) => onsetsSekunden(z.liesSync(sha, 'onsets')), ...o }) }); }
  finally { fs.rmSync(d, { recursive: true, force: true }); }
};
const f32 = (audio, sha, n = 72000) => {   // a click at 0.5 s and one at 1.0 s in a quiet stereo source
  const d = new Float32Array(n * 2);
  for (const s of [24000, 48000]) for (let j = 0; j < 400; j++) { d[2 * (s + j)] = 0.8 * Math.exp(-j / 40) * (j % 2 ? -1 : 1); d[2 * (s + j) + 1] = d[2 * (s + j)]; }
  fs.writeFileSync(path.join(audio, `${sha}.f32`), Buffer.from(d.buffer));
};

test('store onsets (seconds) become frames at 48000 and are returned before the sidecar', async () => {
  await mitLager(async ({ z, audio, lager }) => {
    await z.schreibeErkannt(umschlag([{ s: 0.25, staerke: 1 }, { s: 1.5, staerke: 1 }]));
    fs.writeFileSync(path.join(audio, `${SHA}.transienten.json`), JSON.stringify({ version: TRANSIENTEN_VERSION, sr: SR, frames: [1000, 2000] }));
    const s = lager().fuer(SHA);
    assert.deepEqual(s, [0.25, 1.5]);   // frames 12000 and 72000 over 48000
    assert.ok(s.every((x) => Math.round(x * SR) === x * SR), 'whole frames');
  });
});

test('a corrected onsets piece is used', async () => {
  await mitLager(async ({ z, lager }) => {
    await z.schreibeErkannt(umschlag([{ s: 0.25, staerke: 1 }, { s: 1.5, staerke: 1 }]));
    await z.schreibeKorrektur(SHA, 'onsets', { bereich: [1.0, 2.0], eintraege: [{ s: 1.25, staerke: 1 }], grad: 'justiert', von: 'andreas' });
    assert.deepEqual(lager().fuer(SHA), [0.25, 1.25]);
  });
});

test('without store onsets the sidecar or the computation is used as before', async () => {
  await mitLager(async ({ audio, lager }) => {
    f32(audio, SHA);
    let gerechnet = 0;
    const rechne = (d, sr) => { gerechnet++; return findeTransienten(d, sr); };
    assert.deepEqual(lager({ rechne }).fuer(SHA).map((s) => Math.round(s * 1000)), [500, 1000]);
    assert.equal(gerechnet, 1);
    assert.equal(lager({ rechne }).fuer(SHA).length, 2); assert.equal(gerechnet, 1, 'second lager: from the sidecar');
    assert.equal(lager().fuer('cd' + SHA.slice(2)), null, 'no store, no sidecar, no source');
    assert.equal(lager({ inhalt: () => null }).fuer(SHA).length, 2, 'a null answer falls through');
    assert.equal(lager({ inhalt: () => { throw new Error('defekt'); } }).fuer(SHA).length, 2, 'a failing read falls through');
  });
});

test('an empty store answer falls through to the sidecar', async () => {
  await mitLager(async ({ z, audio, lager }) => {
    await z.schreibeErkannt({ ...umschlag([]), grad: 'initial' });
    f32(audio, SHA);
    assert.equal(lager().fuer(SHA).length, 2);
  });
});

test('the store answer is not written into the sidecar', async () => {
  await mitLager(async ({ z, audio, lager }) => {
    await z.schreibeErkannt(umschlag([{ s: 0.25, staerke: 1 }]));
    f32(audio, SHA);
    assert.deepEqual(lager().fuer(SHA), [0.25]);
    assert.equal(fs.existsSync(path.join(audio, `${SHA}.transienten.json`)), false);
  });
});
