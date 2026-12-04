// E2: stimmen and aus_dateien/aus_ordner of a test instance without a kit folder of its own are refused (409 kit_ordner_fehlt, with the way out)
// before anything is read or written in the owner's kit folder; reads stay open. An instance with its own folder (CYPHERDJ_KIT_ORDNER) writes as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ablageOrte } from '../paths.ts';
import { legeKitAusDateien, legeKitAusOrdner } from '../sampler/kit_ordner.ts';
import { stimmeKit } from '../project/kit_voices.ts';
import { listeKitsAlle } from '../project/kit_storage.ts';

const mitEnv = async (kv, f) => {
  const alt = {}; for (const k of Object.keys(kv)) alt[k] = process.env[k];
  for (const [k, v] of Object.entries(kv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};

test('instance without an own kit folder: stimmen, aus_dateien and aus_ordner are refused before any read or write; liste still works', async () => {
  const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-e2-')));
  try {
    await mitEnv({ HOME: h, CYPHERDJ_INSTANZ: 'e', CYPHERDJ_KIT_ORDNER: undefined, CYPHERDJ_KITS: undefined }, async () => {
      const orte = ablageOrte('kits');
      const echt = orte.alt || orte.neu;
      const quelle = path.join(h, 'quelle'); fs.mkdirSync(quelle);
      fs.writeFileSync(path.join(quelle, 'a.wav'), 'x');
      let dekodiert = 0;
      const opt = { erlaubt: () => [{ pfad: h, name: 'home' }], dekodiere: async () => { dekodiert++; return new Float32Array(2000).fill(0.5); } };
      await assert.rejects(legeKitAusDateien({ dateien: [path.join(quelle, 'a.wav')], name: 'neu' }, opt), { grund: 'kit_ordner_fehlt', code: 409, text: /CYPHERDJ_KIT_ORDNER/ });
      await assert.rejects(legeKitAusOrdner({ pfad: quelle, name: 'neu' }, opt), { grund: 'kit_ordner_fehlt', code: 409 });
      assert.equal(dekodiert, 0, 'refused before any file is decoded');
      fs.mkdirSync(path.join(echt, 'k'), { recursive: true });
      fs.writeFileSync(path.join(echt, 'k', 'kit.json'), JSON.stringify({ schema: 1, klaenge: [{ note: 36, name: 'bd:0', datei: '36.f32', frames: 10 }] }));
      await assert.rejects(stimmeKit('k', 'a'), { grund: 'kit_ordner_fehlt', code: 409 });
      assert.deepEqual(fs.readdirSync(echt), ['k'], 'nothing new in the owner folder');
      assert.deepEqual(listeKitsAlle(null).map((z) => z.name), ['k'], 'reads stay open');
    });
  } finally { fs.rmSync(h, { recursive: true, force: true }); }
});

test('instance with its own kit folder writes aus_dateien as before', async () => {
  const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-e2b-')));
  try {
    const eigen = path.join(h, 'eigene');
    await mitEnv({ HOME: h, CYPHERDJ_INSTANZ: 'e', CYPHERDJ_KIT_ORDNER: eigen }, async () => {
      fs.writeFileSync(path.join(h, 'a.wav'), 'x');
      const opt = { erlaubt: () => [{ pfad: h, name: 'home' }], dekodiere: async () => new Float32Array(4000).fill(0.5) };
      const r = await legeKitAusDateien({ dateien: [path.join(h, 'a.wav')], name: 'neu' }, opt);
      assert.equal(r.name, 'neu');
      assert.ok(fs.existsSync(path.join(eigen, 'neu', 'kit.json')));
    });
  } finally { fs.rmSync(h, { recursive: true, force: true }); }
});
