// A package install has no media library checkout: ADD FOLDER with tracks reads the folder with the studio's own library builder
// (djk-bibliothek), the tracks are listed and queued, and the line names `cypher-dj workshop` while preparing is not set up.
// The real page server, the real source list, builder and queue commands; only the audio files are generated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { saubereUmgebung } from './support/environment.mjs';
import { stapel, post, hole, warte, REPO } from './support/media_library.mjs';
import { WORKSHOP_MISSING_TEXT } from '../workshop_text.ts';
import { TEST_INSTANZ } from './support/instance.mjs';

const DJK = path.join(REPO, 'djk');
const PYTHON = process.env.CYPHERDJ_PYTHON || 'python3';
const kann = spawnSync(PYTHON, ['-c', 'import bibliothek.katalog_bau, quellen.datei'], { cwd: DJK, env: { ...saubereUmgebung(os.tmpdir()), PYTHONPATH: DJK } }).status === 0;
const SKIP = !kann && 'python has no bibliothek dependencies (set CYPHERDJ_PYTHON)';

function wav(n, seconds) {
  const frames = 8000 * seconds, b = Buffer.alloc(44 + frames * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(frames * 2, 40);
  b.writeInt16LE(n, 44);
  return b;
}

const scanEnde = async (url) => {
  for (let i = 0; i < 600; i++) {
    const s = (await hole(url, '/quellen/einlesen')).j;
    if (s.phase === 'fertig' || s.phase === 'fehler') return s;
    await warte(100);
  }
  return assert.fail('the scan did not end');
};

test('without a media library checkout ADD FOLDER reads the tracks with the own library: listed, queued, hint shown', { skip: SKIP }, async (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-paket-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const vorher = process.env.CYPHERDJ_MEDIATHEK_PROJEKT;
  process.env.CYPHERDJ_MEDIATHEK_PROJEKT = path.join(d, 'no-checkout');
  t.after(() => { if (vorher === undefined) delete process.env.CYPHERDJ_MEDIATHEK_PROJEKT; else process.env.CYPHERDJ_MEDIATHEK_PROJEKT = vorher; });
  const musik = path.join(d, 'Music');
  fs.mkdirSync(path.join(musik, 'Album'), { recursive: true });
  fs.writeFileSync(path.join(musik, 'One.wav'), wav(1, 100));
  fs.writeFileSync(path.join(musik, 'Album', 'Two.wav'), wav(2, 100));
  fs.writeFileSync(path.join(musik, 'Short.wav'), wav(3, 20));   // too short for the queue
  // the home folder of the instance (on an installed system ~/cypherdj, made at the first start); its library starts empty
  const shm = `/dev/shm/cypherdj-${TEST_INSTANZ}`, leer = () => { for (const n of ['bibliothek', 'vorbereitung']) fs.rmSync(path.join(shm, n), { recursive: true, force: true }); };
  leer();
  t.after(leer);
  fs.mkdirSync(path.join(shm, 'bibliothek', 'heimat'), { recursive: true });
  const s = await stapel(t, { mediathek: path.join(d, 'library', 'mediathek.sqlite'), workshopMissing: () => true });

  const a = await post(s.url, '/quellen/dazu', { name: 'music', pfad: musik, art: 'track' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const st = await scanEnde(s.url);
  assert.deepEqual([st.phase, st.neu, st.gesamt, st.auftrag, st.ausgeschlossen], ['fertig', 3, 3, 3, 1], JSON.stringify(st));
  assert.equal(st.hinweis, WORKSHOP_MISSING_TEXT);

  const liste = (await hole(s.url, '/stoebern?typ=track')).j.treffer;
  assert.equal(liste.length, 3, JSON.stringify(liste));

  // the queue takes a named track without a media library: PREPARE NOW and the agent have work
  const zwei = liste.find((x) => x.name === 'Two.wav' || x.titel === 'Two') ?? liste[0];
  const q = await post(s.url, '/vorbereitung/auftrag', { material_ids: [zwei.material_id], prioritaet: 'jetzt' });
  assert.equal(q.code, 200, JSON.stringify(q.j));

  // a rescan of the same folder finds nothing new
  assert.equal((await post(s.url, '/quellen/einlesen', { name: 'music' })).code, 200);
  const again = await scanEnde(s.url);
  assert.deepEqual([again.phase, again.neu, again.gesamt], ['fertig', 0, 3], JSON.stringify(again));
});
