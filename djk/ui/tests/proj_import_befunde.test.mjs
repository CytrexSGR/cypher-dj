// Production findings 2 and 3: a sha from a project import is usable by clip_neu without the catalogue (round trip through ImportDienst),
// and warp_auto takes the tempo of a loop the loop library knows (loop.json herkunft.sha) when the catalogue has none.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sitzung, wav } from './support/proj_context.mjs';
import { baueKatalog, ksha } from './support/catalog.mjs';
import { tmpOrdner } from './support/project.mjs';
import { aufbau } from './support/analysis.mjs';
import { ImportDienst } from '../importe.ts';
import { ImportRegister } from '../areas/proj/import_register.ts';

const fehlerVon = async (p) => { try { await p; } catch (e) { return e; } return null; };
const aendern = (s, befehle, label = 'Test') => s.aendern({ rev: s.aktuell().j.projekt.rev, label, befehle }, 'andreas');
const clips = (s) => s.aktuell().j.projekt.spuren[0].clips;
const shaVon = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function importAufbau(t, extra = {}) {
  const d = tmpOrdner(t, 'djk-impb-');
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'loop', dauer_s: 1 }]);   // an unrelated row: the imported file is not in it
  const register = new ImportRegister();
  const e = sitzung(t, { katalog, importRegister: register, ...extra });
  const dienst = new ImportDienst({ erlaubt: () => [{ name: 'tmp', pfad: fs.realpathSync(d) }], importeOrdner: () => path.join(d, 'importe'), register,
    projektAudioOrdner: () => { const o = e.s.zugangOffen(); return o ? path.join(o.ordner, 'audio') : null; } });
  return { ...e, d, dienst, register };
}

test('import ziel projekt: the returned sha256 goes straight into clip_neu (round trip)', async (t) => {
  const { s, d, dienst } = importAufbau(t);
  const quelle = wav(path.join(d, 'aussen'), 'pad.wav', 1);
  await s.neu('Imp', 'andreas');
  await aendern(s, [{ befehl: 'spur_neu', art: 'audio' }]);
  const r = await dienst.kopiere(quelle, 'projekt');
  assert.ok(r.sha256, 'the import answers with a sha256');
  assert.ok(r.pfad.includes(`${path.sep}audio${path.sep}`), 'the file lies in the project audio folder');
  const ok = await aendern(s, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 4, sha256: r.sha256 }]);
  assert.ok(ok.j, 'clip_neu accepted the sha');
  assert.ok(clips(s)[0].quelle.sha256 === r.sha256);
  assert.ok(clips(s)[0].quelle.pfad_hinweis === r.pfad);
});

test('import ziel bibliothek: the sha256 works before the catalogue has caught up', async (t) => {
  const { s, d, dienst } = importAufbau(t);
  const quelle = wav(path.join(d, 'aussen'), 'pad2.wav', 1);
  await s.neu('Imp2', 'andreas');
  await aendern(s, [{ befehl: 'spur_neu', art: 'audio' }]);
  const r = await dienst.kopiere(quelle, 'bibliothek');
  await aendern(s, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 4, sha256: r.sha256 }]);
  assert.ok(clips(s)[0].quelle.sha256 === r.sha256);
});

test('a file already in the project audio folder is found by its sha without any import record (restart)', async (t) => {
  const { s, d, wurzel } = importAufbau(t);
  await s.neu('Imp3', 'andreas');
  await aendern(s, [{ befehl: 'spur_neu', art: 'audio' }]);
  const slug = s.zugangOffen().slug;
  const datei = wav(path.join(path.resolve(wurzel, slug), 'audio'), 'alt.wav', 1);
  await aendern(s, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 4, sha256: shaVon(datei) }]);
  assert.ok(clips(s)[0].quelle.pfad_hinweis === datei);
  const e = await fehlerVon(aendern(s, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 8, laenge_beats: 4, sha256: 'ab'.repeat(32) }]));
  assert.deepEqual([e.code, e.fehler], [404, 'sha_unbekannt'], 'an unknown sha stays unknown');
  void d;
});

test('warp_auto: a loop without tempo in the catalogue takes its beats from the loop library (herkunft.sha)', async (t) => {
  const d = tmpOrdner(t, 'djk-impb-');
  const w = wav(path.join(d, 'data'), 'loop.wav', 3.84);
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 4, typ: 'loop', dauer_s: 3.84, pfad: w }]);   // no bpm, no takte
  const loops = path.join(d, 'loops');
  fs.mkdirSync(path.join(loops, 'gone'), { recursive: true });
  const frames = 8 * 22500;
  fs.writeFileSync(path.join(loops, 'gone', 'loop.f32'), Buffer.alloc(frames * 8));
  fs.writeFileSync(path.join(loops, 'gone', 'loop.json'), JSON.stringify({ schema: 1, name: 'gone', beats: 8, bpm: 128, frames, datei: 'loop.f32',
    quelle: 'mediathek', erstellt: '2026-12-11 10:00', herkunft: { sha: ksha(4) } }));
  const { s } = sitzung(t, { katalog, loopOrdner: () => loops });
  await s.neu('Wl', 'andreas');
  await aendern(s, [{ befehl: 'spur_neu', art: 'audio' }, { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 3, sha256: ksha(4), warp: 'aus' }]);
  await aendern(s, [{ befehl: 'warp_auto', clip_id: 'c1' }]);
  assert.equal(clips(s)[0].warp.quelle, 'takte');
  assert.deepEqual(clips(s)[0].warp.marker, [[0, 0], [3.84, 8]]);
});

test('warp_auto: a library loop that does not fit the file length does not invent a tempo', async (t) => {
  const d = tmpOrdner(t, 'djk-impb-');
  const w = wav(path.join(d, 'data'), 'lang.wav', 40);
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 4, typ: 'loop', dauer_s: 40, pfad: w }]);
  const loops = path.join(d, 'loops');
  fs.mkdirSync(path.join(loops, 'gone'), { recursive: true });
  fs.writeFileSync(path.join(loops, 'gone', 'loop.f32'), Buffer.alloc(8 * 22500 * 8));
  fs.writeFileSync(path.join(loops, 'gone', 'loop.json'), JSON.stringify({ schema: 1, name: 'gone', beats: 8, bpm: 128, frames: 8 * 22500, datei: 'loop.f32',
    quelle: 'mediathek', erstellt: '2026-12-11 10:00', herkunft: { sha: ksha(4) } }));
  const { s } = sitzung(t, { katalog, loopOrdner: () => loops });
  await s.neu('Wl2', 'andreas');
  await aendern(s, [{ befehl: 'spur_neu', art: 'audio' }, { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 3, sha256: ksha(4), warp: 'aus' }]);
  const e = await fehlerVon(aendern(s, [{ befehl: 'warp_auto', clip_id: 'c1' }]));
  assert.deepEqual([e.code, e.fehler], [409, 'kein_tempo']);
});

test('warp_auto: a fresh import (no catalogue row) takes the loop library tempo, the length comes from the WAV header', async (t) => {
  const d = tmpOrdner(t, 'djk-impb-');
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'loop', dauer_s: 1 }]);
  const register = new ImportRegister();
  const loops = path.join(d, 'loops');
  const { s } = sitzung(t, { katalog, importRegister: register, loopOrdner: () => loops });
  const datei = wav(path.join(d, 'imp'), 'neu.wav', 3.84);
  const sha = shaVon(datei);
  register.merke(sha, datei);
  fs.mkdirSync(path.join(loops, 'neu'), { recursive: true });
  fs.writeFileSync(path.join(loops, 'neu', 'loop.f32'), Buffer.alloc(8 * 22500 * 8));
  fs.writeFileSync(path.join(loops, 'neu', 'loop.json'), JSON.stringify({ schema: 1, name: 'neu', beats: 8, bpm: 128, frames: 8 * 22500, datei: 'loop.f32',
    quelle: 'mediathek', erstellt: '2026-12-11 10:00', herkunft: { sha } }));
  await s.neu('Wl3', 'andreas');
  await aendern(s, [{ befehl: 'spur_neu', art: 'audio' }, { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 3, sha256: sha, warp: 'aus' }]);
  await aendern(s, [{ befehl: 'warp_auto', clip_id: 'c1' }]);
  assert.equal(clips(s)[0].warp.quelle, 'takte');
});

test('a long import is a track: auto warp asks for an analysis (no kein_tempo dead end)', async (t) => {
  const { s, d, starter } = aufbau(t, { importRegister: new ImportRegister() });
  const datei = wav(path.join(d, 'imp'), 'lang.wav', 61);
  s.quellen.h.importRegister.merke(shaVon(datei), datei);
  await s.neu('Wl4', 'andreas');
  await aendern(s, [{ befehl: 'spur_neu', art: 'audio' }]);
  const r = await aendern(s, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 4, sha256: shaVon(datei), warp: 'auto' }]);
  assert.deepEqual(r.j.hinweise, [{ index: 0, hinweis: 'analyse_angefordert' }]);
  assert.equal(starter.aufrufe.length, 1);
});

test('a file replaced under the same path is no longer found by the old sha', async (t) => {
  const d = tmpOrdner(t, 'djk-impb-');
  const reg = new ImportRegister();
  const datei = wav(path.join(d, 'imp'), 'a.wav', 0.5);
  const alt = shaVon(datei);
  reg.merke(alt, datei);
  assert.equal(reg.finde(alt, null), datei);
  fs.writeFileSync(datei, Buffer.from('not the same bytes'));
  assert.equal(reg.finde(alt, null), null);
});
