// RAWLINE task 23 (pre-check): a rawline machine written into the arrangement plays and exports as it plays live. Offline path (a), the arrangement
// (proj_bounce,
// proj_export, proj_stems, proj_export_midi), knows no track kind: it reads the arrangement project that `maschine arrangement` writes. So the one place
// that decides per kind is `maschineZuArrangement` (overlap and lock lanes on a `bass` track, via the profile). These tests pin that the rawline track
// keeps both, and that the accent reaches the MIDI file as velocity (the voice accents on vel >= 120/127, spec 3.2); lowline stays as it was. Path (b), a live
// or module project, knows the kind through the machine streams (`maschinenStroeme`): the last test.
// Pure model; the stand-in render of the same project is in the report of the task (needs the core render program).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { ketteZuAbschnitten, maschineZuArrangement } from '../project/machine_arrangement.ts';
import { midiTeile } from '../project/export_midi.ts';
import { uebersetze } from '../project/playback.ts';

const RASTEND = [24, 25];
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => {
  const p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  return p;
};
const sprung = (werte) => werte.map((wert, i) => ({ beat: i, wert, form: 'sprung' }));
const noten = [
  { beat: 0, laenge: 1.5, ton: 36, vel: 100 },   // slide into the next note (overlap)
  { beat: 1, laenge: 0.5, ton: 43, vel: 100 },
  { beat: 2, laenge: 0.5, ton: 36, vel: 100 },
  { beat: 3, laenge: 0.5, ton: 36, vel: 90 },
];
const huell = [
  { ziel: 'geraet.k25', punkte: sprung([1, 0, 1, 0]) },    // accent on beats 0 and 2
  { ziel: 'geraet.k26', punkte: sprung([1, 0, 0, 0]) },    // slide on beat 0
];

/** A one-track machine of `typ` with the cell above on pattern 1, written to an empty arrangement project. */
function ins_arrangement(typ) {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ });
  const g = p.gruppen.find((x) => x.maschine);
  const sp = p.spuren.filter((s) => s.ausgang?.id === g.id);
  const zelle = { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten, huellkurven: huell };
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp[0].id, slot: 1, zelle });
  const g2 = p.gruppen.find((x) => x.maschine);
  const q = { maschine: g2.maschine, spuren: p.spuren.filter((s) => s.ausgang?.id === g2.id), name: 'Live A' };
  const r = maschineZuArrangement(neuesProjekt('arr'), q, ketteZuAbschnitten(q.maschine, q.spuren, [1]), { rastend: () => new Set(RASTEND) });
  return fuehreListeAus(neuesProjekt('arr'), r.befehle).projekt;
}

test('rawline in the arrangement: overlap and both lock lanes stay on the track (kind bass), the group says RAWLINE', () => {
  const ziel = ins_arrangement('rawline');
  assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(ziel))));
  assert.ok(ziel.gruppen.some((x) => x.name.startsWith('RAWLINE ')), JSON.stringify(ziel.gruppen.map((x) => x.name)));
  const t = ziel.spuren.find((s) => s.name === 'T1');
  assert.equal(t.geraet.graph, 'rawline-stimme');
  const c = t.clips[0];
  assert.deepEqual(c.noten.map((n) => [n.beat, n.laenge, n.ton]), [[0, 1.5, 36], [1, 0.5, 43], [2, 0.5, 36], [3, 0.5, 36]], 'overlap kept (slide)');
  assert.deepEqual(c.huellkurven.map((h) => h.ziel).sort(), ['geraet.k25', 'geraet.k26']);
  // relative to the untouched knob 0.5: accent 1 -> +0.5, 0 -> -0.5
  assert.deepEqual(c.huellkurven.find((h) => h.ziel === 'geraet.k25').punkte.map((x) => x.wert), [0.5, -0.5, 0.5, -0.5]);
});

test('rawline in the arrangement: an accented step is written with velocity 127, the others keep theirs (the voice accents on vel >= 120)', () => {
  const c = ins_arrangement('rawline').spuren.find((s) => s.name === 'T1').clips[0];
  assert.deepEqual(c.noten.map((n) => n.vel), [127, 100, 127, 90]);
});

test('lowline in the arrangement: an accented step carries velocity 127 too, the others keep theirs', () => {
  const c = ins_arrangement('lowline').spuren.find((s) => s.name === 'T1').clips[0];
  assert.deepEqual(c.noten.map((n) => n.vel), [127, 100, 127, 90]);
});

test('proj_export_midi of the rawline arrangement: accent as velocity 127, slide as overlap', () => {
  const teile = midiTeile(ins_arrangement('rawline'), 0, 4);
  assert.equal(teile.length, 1);
  assert.deepEqual(teile[0].noten.map((n) => [n.beat, n.laenge, n.ton, n.vel]), [[0, 1.5, 36, 127], [1, 0.5, 43, 100], [2, 0.5, 36, 127], [3, 0.5, 36, 90]]);
});

test('the playback translation (bounce, stems, export) carries the notes and both lanes of the rawline track', () => {
  const w = uebersetze(ins_arrangement('rawline'), { nr: 1, audioOrdner: '/x/audio', frames: () => 96000 });
  const s = w.spuren.find((x) => x.geraet === 'bk');
  assert.equal(s.graph, 'rawline-stimme');
  assert.deepEqual(s.noten.map((n) => [n.beat, n.laenge, n.ton, n.vel]), [[0, 1.5, 36, 127], [1, 0.5, 43, 100], [2, 0.5, 36, 127], [3, 0.5, 36, 90]]);
  assert.deepEqual((s.auto ?? []).map((a) => a.ziel).filter((z) => /^geraet\.k2[56]$/.test(z)).sort(), ['geraet.k25', 'geraet.k26']);
});

test('path (b), live project: the rawline streams carry both lock lanes, a loop roll of 4 gives 4 hits, slide off, no derived k31', () => {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline' });
  const g = p.gruppen.find((x) => x.maschine);
  const sp = p.spuren.filter((s) => s.ausgang?.id === g.id);
  const lane = (ziel, w) => ({ ziel, punkte: sprung(w) });
  const zelle = { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, huellkurven: [lane('geraet.k25', [1, 0, 1, 0]), lane('geraet.k26', [0, 1, 0, 0])],
    noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100, schleife: 4 }, { beat: 1, laenge: 1, ton: 43, vel: 100 }, { beat: 2, laenge: 0.5, ton: 36, vel: 100 }] };
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp[0].id, slot: 1, zelle });
  const w = uebersetze(p, { nr: 1, audioOrdner: '/x/audio', frames: () => 96000 });
  const strom = w.spuren.find((x) => x.geraet === 'bk').mzellen[0];
  const an = strom.einlauf.n.filter((h) => h[3] === 1);   // [beat, pitch, vel, on, [[knob index, value, 0], ...]]
  assert.deepEqual(an.map((h) => [h[0], h[1]]), [[0, 36], [0.25, 36], [0.5, 36], [0.75, 36], [1, 43], [2, 36]], 'schleife 4: four hits');
  const lock = (h, i) => h[4].find((e) => e[0] === i)[1];
  assert.deepEqual(an.map((h) => lock(h, 24)), [1, 1, 1, 1, 0, 1], 'accent lock lane (k25)');
  assert.deepEqual(an.map((h) => lock(h, 25)), [0, 0, 0, 0, 1, 0], 'slide lock lane (k26): off on the loop hits, on at the target');
  assert.ok(!JSON.stringify(strom).includes('[30,'), 'no derived slide-time lane k31 (index 30) on rawline');
});
