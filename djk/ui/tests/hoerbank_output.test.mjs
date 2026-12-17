// The speaker output of the Hoerbank: start.env reading and the previewer that plays straight into the master (no edges file, no cue-only check).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { leseMaster, startEnvWert, lautsprecherVorhoeren, beendeLautsprecher } from '../hoerbank_output.ts';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-aus-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('start.env: the kern master and the real-output flag, quoted values and missing files', (t) => {
  const d = tmp(t), f = path.join(d, 'start.env');
  fs.writeFileSync(f, "MODID=1\nMASTER='alsa_output.x:playback_'\nKERN_MASTER='Fiio Speaker'\\''s:playback_'\nTON_FREI=1\nPRUEF=1\n");
  assert.equal(startEnvWert(fs.readFileSync(f, 'utf8'), 'TON_FREI'), '1');
  assert.deepEqual(leseMaster(f), { master: "Fiio Speaker's:playback_", tonFrei: true });
  fs.writeFileSync(f, "MASTER='cypher_stumm-i:playback_'\nTON_FREI=0\n");
  assert.deepEqual(leseMaster(f), { master: 'cypher_stumm-i:playback_', tonFrei: false });
  fs.writeFileSync(f, 'TON_FREI=0\n');
  assert.equal(leseMaster(f), null);
  assert.equal(leseMaster(path.join(d, 'none')), null);
});

test('no start.env: no speaker output is offered', (t) => {
  assert.equal(lautsprecherVorhoeren({ repo: '/x', inst: 'i', startEnv: path.join(tmp(t), 'none') }), null);
});

test('the speaker previewer needs no cue-only kern and no edges file, plays a loop and stops', async (t) => {
  const d = tmp(t), f = path.join(d, 'start.env');
  fs.writeFileSync(f, "KERN_MASTER='cypher_stumm-i:playback_'\nTON_FREI=0\n");
  const befehle = [];
  const k = new EventEmitter();
  Object.assign(k, { spielt: false, starte: async () => {}, laden: (p) => { befehle.push(['laden', p]); setImmediate(() => k.emit('geladen', { pfad: p, dauer_s: 7.5 })); },
    play: () => befehle.push(['play']), pause: () => befehle.push(['pause']), springe: () => {}, loop: (a, b) => befehle.push(['loop', a, b]), loopAus: () => {},
    geschaetztePosition: () => 1, stoppe: async () => { befehle.push(['stoppe']); } });
  const v = lautsprecherVorhoeren({ repo: '/x', inst: 'i', startEnv: f, klient: () => k });
  assert.ok(v);
  await v.spiele({ pfad: '/c/a.wav', typ: 'loop', sha: 's', bpm: 128 });
  assert.deepEqual(befehle.filter((b) => b[0] !== 'laden'), [['loop', 0, 7.5], ['play']]);
  const s = await v.stand();
  assert.equal(s.spielt, true); assert.equal(s.kopfhoerer, true);
  v.stoppe();
  assert.equal((await v.stand()).spielt, false);
  await beendeLautsprecher();
  assert.ok(befehle.some((b) => b[0] === 'stoppe'));
  assert.equal(fs.existsSync(path.join(d, 'kanten')), false);
});
