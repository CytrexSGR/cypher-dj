// Befund 16 (design docs/wave-editor-design.md §3.4): the sampler cuts any audio file inside the allowed roots (Quelle.art 'pfad'), not only the sample roots
// of wurzeln.json. Temp folders only; the allowed roots are handed in (Ordner.erlaubt).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sinusWav } from './support/sinus_wav.mjs';
import { ladeQuellAudio, legeSchnitt, liesSchnitt, loesePfadQuelle, SchnittFehler } from '../sampler/schnitt.ts';

function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-pfad-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const heim = path.join(root, 'heim'), aussen = path.join(root, 'aussen'), store = path.join(root, 'store');
  for (const d of [heim, aussen, store]) fs.mkdirSync(d);
  // no wurzeln.json at all: the sample player knows no root, the art pfad still works
  const o = { ordner: store, bk: path.join(root, 'bk'), loops: path.join(root, 'loops'), module: path.join(root, 'module'),
    erlaubt: () => [{ name: 'Home', pfad: fs.realpathSync(heim) }] };
  return { root, heim, aussen, o };
}
const refuse = (f, grund, code) => assert.throws(f, (e) => e instanceof SchnittFehler && e.grund === grund && (code === undefined || e.code === code), grund);

test('a file inside the allowed roots loads as a cut source with pfad and start_frames (so its transcript is found)', (t) => {
  const z = aufbau(t);
  const datei = path.join(z.heim, 'werkstatt', 'vocals', 'stay 120 bpm.wav');
  sinusWav(datei, { sekunden: 1, rate: 48000, stille: 0.25 });
  const q = ladeQuellAudio({ art: 'pfad', ref: datei }, z.o);
  assert.equal(q.pfad, fs.realpathSync(datei));
  assert.equal(q.start_frames, 12001);   // 0.25 s of silence plus the zero first sample of the sine are trimmed
  assert.equal(q.bpm, 120);
  assert.equal(q.frames, 48000 - 12001);
});

test('legeSchnitt with quelle {art: pfad} makes a cut and stores the source as given', (t) => {
  const z = aufbau(t);
  const datei = path.join(z.heim, 'take.wav');
  sinusWav(datei, { sekunden: 2 });
  const s = legeSchnitt({ quelle: { art: 'pfad', ref: datei }, methode: 'raster', optionen: { scheiben: 4 } }, { ...z.o, tempo: 120 });
  assert.deepEqual(s.quelle, { art: 'pfad', ref: datei });
  assert.equal(s.grenzen.length, 5);
  assert.deepEqual(liesSchnitt(s.id, z.o).quelle, { art: 'pfad', ref: datei });
});

test('refusals: outside the roots 403, missing 404, relative 400, a hidden folder 403, a non-audio file 422', (t) => {
  const z = aufbau(t);
  const draussen = path.join(z.aussen, 'x.wav');
  sinusWav(draussen);
  refuse(() => ladeQuellAudio({ art: 'pfad', ref: draussen }, z.o), 'pfad_ausserhalb', 403);
  refuse(() => ladeQuellAudio({ art: 'pfad', ref: path.join(z.heim, 'fehlt.wav') }, z.o), 'pfad_fehlt', 404);
  refuse(() => ladeQuellAudio({ art: 'pfad', ref: 'heim/x.wav' }, z.o), 'argument_ungueltig', 400);
  const versteckt = path.join(z.heim, '.cache', 'y.wav');
  sinusWav(versteckt);
  refuse(() => ladeQuellAudio({ art: 'pfad', ref: versteckt }, z.o), 'pfad_ausserhalb', 403);
  fs.symlinkSync(draussen, path.join(z.heim, 'link.wav'));
  refuse(() => ladeQuellAudio({ art: 'pfad', ref: path.join(z.heim, 'link.wav') }, z.o), 'pfad_ausserhalb', 403);
  fs.writeFileSync(path.join(z.heim, 'notiz.txt'), 'x');
  refuse(() => ladeQuellAudio({ art: 'pfad', ref: path.join(z.heim, 'notiz.txt') }, z.o), 'format_falsch', 422);
  assert.equal(loesePfadQuelle(path.join(z.heim, '..', 'heim', 'link.wav').replace('link.wav', 'notiz.txt'), z.o), fs.realpathSync(path.join(z.heim, 'notiz.txt')));
});
