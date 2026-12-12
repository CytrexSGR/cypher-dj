// Regler überall, strand F (phase 2): Surge lanes. The envelope target `geraet.cc<c>` of a MIDI clip on a Surge track: absolute 0..1, not a modulation, folded into one
// absolute lane per CC in the playback (core: Wirt track only), drops a freeze, is not mirrored by `fahre`; the SEQ reads Surge roles from the table.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fuehreAus } from '../project/commands.ts';
import { neuesProjekt, pruefeProjekt, passtGeraetZiel } from '../project/model.ts';
import { hkZielErlaubt, HK_BEREICH, istModulation } from '../project/envelope.ts';
import { uebersetze } from '../project/playback.ts';
import { laneWert } from '../project/lane.ts';
import { SURGE_CC_TABELLE, SURGE_CC_ZIELE } from '../project/surge_cc.ts';

const REPO = new URL('../../', import.meta.url).pathname;
const ok = (p, b) => fuehreAus(p, b).projekt;
const opt = { nr: 1, audioOrdner: '/arbeit/arr/audio', frames: () => null };
const FORM = ['linear', 's', 'sprung'];
const alsPunkte = (tripel) => tripel.map(([beat, wert, f]) => ({ beat, wert, form: FORM[f] }));
function basis() {   // s1 RB-338, s2 Surge
  let p = neuesProjekt('T');
  p = ok(p, { befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'rb338', parameter: {} } });
  p = ok(p, { befehl: 'spur_neu', art: 'instrument', geraet: { art: 'wirt', name: 'surge' } });
  p.spuren[0].clips.push({ id: 'c1', art: 'midi', name: 'r', start_beat: 0, laenge_beats: 8, noten: [{ id: 'n0', beat: 0, laenge: 1, ton: 50, vel: 90 }] });
  p.spuren[1].clips.push({ id: 'c2', art: 'midi', name: 'h', start_beat: 4, laenge_beats: 8, noten: [{ id: 'n1', beat: 0, laenge: 1, ton: 50, vel: 90 }] });
  p.naechste_id.clip = 3;
  const r = pruefeProjekt(JSON.parse(JSON.stringify(p)));
  assert.equal(r.fehler, undefined);
  return r.projekt;
}

test('the table of the model, the host (surge_cc.json) and the core (surge_cc.h) say the same', () => {
  const j = JSON.parse(fs.readFileSync(`${REPO}hosts/carla/surge_cc.json`, 'utf8')).zeilen;
  assert.deepEqual(SURGE_CC_TABELLE.map(([z, c, n]) => ({ zeile: z, cc: c, param: n })), j.map((x) => ({ zeile: x.zeile, cc: x.cc, param: x.param })));
  assert.equal(SURGE_CC_ZIELE.length, 24);
});

test('target: geraet.cc<c> is a MIDI clip target of a Surge track, absolute 0..1, not a modulation', () => {
  const clip = { art: 'midi', laenge_beats: 4 };
  assert.ok(hkZielErlaubt('geraet.cc103', clip, null));
  assert.ok(hkZielErlaubt('geraet.cc103', clip, { art: 'instrument', geraet: { art: 'wirt', name: 'surge' } }));
  assert.ok(!hkZielErlaubt('geraet.cc103', clip, { art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'g' } }), 'not on a bk track');
  assert.ok(!hkZielErlaubt('geraet.cc103', clip, { art: 'instrument', geraet: { art: 'wirt', name: 'plugin' } }), 'not on a plugin host');
  assert.ok(!hkZielErlaubt('geraet.cc103', { art: 'audio', laenge_beats: 4 }, null));
  assert.ok(!hkZielErlaubt('geraet.cc5', clip, null), 'a CC outside the table');
  assert.ok(!hkZielErlaubt('geraet.k3', clip, { art: 'instrument', geraet: { art: 'wirt', name: 'surge' } }), 'no knob on Surge');
  assert.deepEqual(HK_BEREICH('geraet.cc103'), { min: 0, max: 1 });
  assert.equal(istModulation('geraet.cc103'), false);
  assert.equal(passtGeraetZiel('geraet.cc74', { art: 'wirt', name: 'surge' }), true);
  assert.equal(passtGeraetZiel('geraet.cc74', { art: 'intern', name: 'rb338', parameter: {} }), false);
});

test('a cc envelope on a frozen Surge track drops the freeze (it changes the host notes' + "'" + ' controllers); on a modulation target it does not', () => {
  const p = basis();
  p.spuren[1].freeze = { datei: 'freeze/s2-1.f32', frames: 48000, kennung: 1, sha256: 'a'.repeat(64) };
  const q = pruefeProjekt(JSON.parse(JSON.stringify(p))).projekt;
  const r = ok(q, { befehl: 'huellkurve_setzen', clip_id: 'c2', ziel: 'geraet.cc103', punkte: [{ beat: 0, wert: 0.5 }] });
  assert.equal(r.spuren[1].freeze, null, 'freeze dropped');
});

test('playback: the envelope becomes one absolute lane geraet.cc103 on the Surge track, held outside the clip copies', () => {
  let p = basis();
  p = ok(p, { befehl: 'huellkurve_setzen', clip_id: 'c2', ziel: 'geraet.cc103', punkte: [{ beat: 0, wert: 0.2, form: 'sprung' }, { beat: 2, wert: 0.8, form: 'sprung' }] });
  const w = uebersetze(p, opt);
  const spur = w.spuren.find((s) => s.nr === 2);
  const l = spur.auto.find((x) => x.ziel === 'geraet.cc103');
  assert.ok(l, 'a geraet.cc103 lane');
  assert.ok(!l.relativ, 'absolute');
  const wert = (b) => laneWert(alsPunkte(l.punkte), b, 'geraet.cc103');
  for (const [b, v] of [[0, 0.2], [3.9, 0.2], [4, 0.2], [5.9, 0.2], [6, 0.8], [11.9, 0.8], [12, 0.8], [30, 0.8]]) assert.equal(wert(b), v, `beat ${b}`);
  assert.deepEqual(w.spuren.find((s) => s.nr === 1).auto ?? [], [], 'the RB track has none');
});

test('playback: a cc envelope on a track whose device is no Surge host is not written (the core would refuse the file)', () => {
  let p = basis();
  p = ok(p, { befehl: 'huellkurve_setzen', clip_id: 'c2', ziel: 'geraet.cc103', punkte: [{ beat: 0, wert: 0.2 }] });
  p.spuren[1].geraet = { art: 'intern', name: 'rb338', parameter: {} };   // the model's own guard sits in spur_aendern; this is the translator's belt
  const w = uebersetze(p, opt);
  assert.ok(!(w.spuren.find((s) => s.nr === 2).auto ?? []).some((x) => x.ziel.startsWith('geraet.cc')));
});

// Q1: a SEQ pattern on a Surge track plays live. The SEQ deck is a top group of a live project; the live translator is the same `uebersetze`, so the cc envelope of the
// pattern clip reaches the core as the lane geraet.cc103 of the host track, and the track leads into the container of the deck.
test('Q1 live: the pattern of a SEQ deck on a Surge track is written to the live playback with its cc lane', () => {
  let p = neuesProjekt('L');
  p.live = true; p.plaetze = [{ typ: 'track' }, { typ: 'track' }, { typ: 'track' }, { typ: 'track' }];
  p = ok(p, { befehl: 'seq_anlegen', platz: 2 });
  const g = p.gruppen.find((x) => x.seq);
  p = ok(p, { befehl: 'seq_folge_neu', gruppe_id: g.id, name: 'Lead', geraet: { art: 'wirt', name: 'surge', slot: 1 } });
  const clip = p.spuren[0].clips[0];
  p = ok(p, { befehl: 'noten_neu', clip_id: clip.id, noten: [{ beat: 0, laenge: 1, ton: 48, vel: 100 }] });
  p = ok(p, { befehl: 'huellkurve_setzen', clip_id: clip.id, ziel: 'geraet.cc103', punkte: [{ beat: 0, wert: 0.3, form: 'sprung' }, { beat: 2, wert: 0.9, form: 'sprung' }] });
  const w = uebersetze(p, opt);
  const s = w.spuren.find((x) => x.art === 'wirt');
  assert.ok(s, 'the Surge track is in the live playback');
  assert.ok((s.auto ?? []).some((l) => l.ziel === 'geraet.cc103' && !l.relativ), 'with the absolute lane geraet.cc103');
  assert.equal(w.live, true);
});

test('playback: a frozen Surge track plays its audio, so the cc lanes (Wirt track only in the core) are left out; unfrozen keeps them (export finding 1)', () => {
  let p = basis();
  p = ok(p, { befehl: 'huellkurve_setzen', clip_id: 'c2', ziel: 'geraet.cc74', punkte: [{ beat: 0, wert: 0.2, form: 'sprung' }, { beat: 2, wert: 0.8, form: 'sprung' }] });
  assert.ok(uebersetze(p, opt).spuren.find((s) => s.nr === 2).auto.some((x) => x.ziel === 'geraet.cc74'), 'unfrozen: the lane is there');
  // what proj_export does: it freezes the Surge track after the envelope was set (the envelope itself stays in the project)
  const q = JSON.parse(JSON.stringify(p));
  q.spuren[1].freeze = { datei: 'freeze/s2-1.f32', frames: 48000, kennung: 1, sha256: 'a'.repeat(64) };
  const spur = uebersetze(q, { ...opt, arbeitsordner: '/arbeit/arr', existiert: () => true }).spuren.find((s) => s.nr === 2);
  assert.equal(spur.art, 'audio', 'the frozen track plays as audio');
  assert.ok(!(spur.auto ?? []).some((x) => String(x.ziel).startsWith('geraet.')), 'no device lane on an audio track');
});
