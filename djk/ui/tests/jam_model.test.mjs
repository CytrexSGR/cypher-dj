// Studio jam stage 1, task B1: the rest (clip_ruht), the STEP source (muster_hand), jamQuelle and klingendesProjekt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeFehler, spurSicht } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { jamQuelle, klingendesProjekt } from '../project/jam_state.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { specProjekt, kopie } from './support/project.mjs';

const modul = () => ({ ...neuesProjekt('M'), werkbank: { schema: 1 } });
const mitModul = () => fuehreListeAus(modul(), vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
const lauf = (p, b) => fuehreListeAus(p, b, { musterUebersetze: musterZuEreignissen });
const lehntAb = (fn, grund) => assert.throws(fn, (e) => e.grund === grund, `expected ${grund}`);

test('clip_ruht sets and clears the rest', () => {
  const p = mitModul(), clip = p.spuren[0].clips[0];
  const r = lauf(p, [{ befehl: 'clip_ruht', clip_id: clip.id, ruht: true }]);
  const c = r.projekt.spuren[0].clips[0];
  assert.ok(c.ruht === true);
  assert.deepEqual(c.noten, clip.noten);
  assert.equal(pruefeFehler(r.projekt), null);
  const r2 = lauf(r.projekt, [{ befehl: 'clip_ruht', clip_id: clip.id, ruht: false }]);
  assert.ok(('ruht' in r2.projekt.spuren[0].clips[0]) === false);
  assert.equal(pruefeFehler(r2.projekt), null);
  for (const falsch of [false, 1]) {
    const q = kopie(r.projekt); q.spuren[0].clips[0].ruht = falsch;
    assert.notEqual(pruefeFehler(q), null, `ruht ${falsch} stored is refused`);
  }
});

test('a resting clip is absent from the playback view', () => {
  const p = mitModul(), clip = p.spuren[0].clips[0];
  const r = lauf(p, [{ befehl: 'clip_ruht', clip_id: clip.id, ruht: true }]);
  assert.deepEqual(spurSicht(r.projekt.spuren[0]).clips[0].noten, []);
  assert.deepEqual(spurSicht(p.spuren[0]).clips[0].noten, clip.noten);
  assert.ok(r.betrifft_wiedergabe === true);
});

test('klingendesProjekt leaves the project alone', () => {
  const p = mitModul();
  assert.ok(klingendesProjekt(p) === p);
  const r = lauf(p, [{ befehl: 'clip_ruht', clip_id: p.spuren[0].clips[0].id, ruht: true }]).projekt;
  const k = klingendesProjekt(r);
  assert.ok(k !== r);
  assert.deepEqual(k.spuren[0].clips[0].noten, []);
  assert.ok(r.spuren[0].clips[0].noten.length > 0);
  assert.ok(k.spuren[1].clips[0].noten === r.spuren[1].clips[0].noten);
});

test('muster_hand keeps the notes and marks the text as origin', () => {
  const p = mitModul(), clip = p.spuren[1].clips[0];
  const q = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: 'note("c2 e2 g2 c3")' }]).projekt;
  assert.equal(jamQuelle(q.spuren[1]), 'strudel');
  const vorher = JSON.stringify(q.spuren[1].clips[0].noten);
  const r = lauf(q, [{ befehl: 'muster_hand', clip_id: clip.id }]).projekt;
  assert.equal(JSON.stringify(r.spuren[1].clips[0].noten), vorher);
  assert.ok(r.spuren[1].clips[0].muster.hand === true);
  assert.equal(r.spuren[1].clips[0].muster.code, 'note("c2 e2 g2 c3")');
  assert.equal(jamQuelle(r.spuren[1]), 'hand');
  assert.equal(pruefeFehler(r), null);
  const f = kopie(r); f.spuren[1].clips[0].muster.hand = false;
  assert.notEqual(pruefeFehler(f), null);
  lehntAb(() => lauf(p, [{ befehl: 'muster_hand', clip_id: clip.id }]), 'muster_fehlt');
});

test('jamQuelle follows the rule', () => {
  const p = mitModul();
  assert.equal(jamQuelle(p.spuren[0]), 'hand');
  const leer = kopie(p.spuren[0]); leer.clips[0].noten = [];
  assert.equal(jamQuelle(leer), 'leer');
  const ohneClip = kopie(p.spuren[0]); ohneClip.clips = [];
  assert.equal(jamQuelle(ohneClip), 'leer');
});

test('outside a module', () => {
  const p = kopie(specProjekt()), clip = p.spuren[0].clips[0] ?? p.spuren.find((s) => s.clips.length).clips[0];
  lehntAb(() => lauf(p, [{ befehl: 'clip_ruht', clip_id: clip.id, ruht: true }]), 'kein_werkbank');
  lehntAb(() => lauf(p, [{ befehl: 'muster_hand', clip_id: clip.id }]), 'kein_werkbank');
});

test('uebersetzeFuer (the session translation) gives a resting clip no notes', async () => {
  const { uebersetzeFuer } = await import('../areas/proj/session_playback.ts');
  const p = mitModul();
  const spur = p.spuren.find((s) => s.clips[0] && s.clips[0].noten.length > 0);
  const stube = { hosts: { ausgelassen: () => [], stufe: () => null }, arbeitsordner: '/tmp/nirgends', cache: { frames: () => null }, transienten: undefined,
    notenRender: null, offen: null };
  const notenVon = (q) => { const w = uebersetzeFuer.call(stube, q, 1, undefined, false); return w.spuren.find((x) => x.nr === spur.nr)?.noten.length ?? 0; };
  assert.ok(notenVon(p) > 0, 'a clip that does not rest has notes');
  const q = kopie(p);
  q.spuren.find((s) => s.id === spur.id).clips[0].ruht = true;
  assert.equal(notenVon(q), 0);
});

test('a resting clip needs no freeze and has no freeze range', async () => {
  const { brauchtFreeze, freezeBereich } = await import('../project/freeze.ts');
  const spur = { id: 's9', nr: 9, name: 'Lead', art: 'instrument', geraet: { art: 'wirt', name: 'surge', slot: 1 }, freeze: null, clips: [
    { id: 'c9', art: 'midi', name: 'x', start_beat: 0, laenge_beats: 16, noten: [{ id: 'n1', beat: 0, laenge: 1, ton: 60, vel: 100 }] }] };
  assert.equal(brauchtFreeze(spur), true);
  spur.clips[0].ruht = true;
  assert.equal(brauchtFreeze(spur), false);
  assert.equal(freezeBereich(spur), null);
});
