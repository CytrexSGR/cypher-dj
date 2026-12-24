// RAWLINE task 3: the per-graph bass profile (BASS_PROFILE). A free box with the graph rawline-stimme is a `bass` track (overlap kept, lock lanes on
// k25/k26), has no derived slide-time lane (no k31) and refuses the lowline-only aliases with a reason that names the profile. Lowline stays as it was.
// Pure model, unroller and text tests, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefeProjekt } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';
import { BASS_PROFILE, BASS_BAHNEN, bassProfil, istBassGraph } from '../project/machine_bass_punkte.ts';
import { spurArt, artenVon, graphenVon } from '../project/machine_kind.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';
import { LOWLINE_GRAPH, RAWLINE_GRAPH } from '../project/model_types.ts';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => {
  const p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  return p;
};
const gruppeAn = (p, platz) => p.gruppen.find((g) => g.id === p.plaetze[platz - 1].gruppe);
const spurenVon = (p, g) => p.spuren.filter((s) => s.ausgang?.id === g.id);
const raw = () => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['bk:rawline-stimme', 'bk:takt-stimme'] });
const zelle1 = (p) => spurenVon(p, gruppeAn(p, 1))[0].mzellen[0];
const schreibe = (p, text) => {
  const b = maschinenTextBefehle(p, 1, text);
  assert.ok(Array.isArray(b), JSON.stringify(b));
  const q = lauf(p, ...b);
  assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(q))));
  return q;
};
const KOPF = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1 . . . e1 . . . . . . . . .\n';
const bahn = (z, k) => z.huellkurven?.find((h) => h.ziel === `geraet.k${k}`);
let nr = 0;
const note = (beat, laenge, ton, vel = 100) => ({ id: `n${++nr}`, beat, laenge, ton, vel });
const zelle = (noten, extra = {}) => ({ id: `c${++nr}`, name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });

test('the table: lowline row is BASS_BAHNEN with k31, the rawline row is acc k25 and slide k26 without a slide-time knob', () => {
  assert.equal(RAWLINE_GRAPH, 'rawline-stimme');
  assert.deepEqual(Object.keys(BASS_PROFILE), [LOWLINE_GRAPH, RAWLINE_GRAPH]);
  assert.equal(BASS_PROFILE[LOWLINE_GRAPH].bahnen, BASS_BAHNEN);
  assert.equal(BASS_PROFILE[LOWLINE_GRAPH].gleitzeitKnopf, 31);
  assert.deepEqual(BASS_PROFILE[RAWLINE_GRAPH].bahnen.map((b) => [b.alias, b.k]), [['acc', 25], ['slide', 26]]);
  assert.equal(BASS_PROFILE[RAWLINE_GRAPH].gleitzeitKnopf, null);
  assert.deepEqual(BASS_PROFILE[RAWLINE_GRAPH].bahnen, BASS_BAHNEN.slice(0, 2), 'same lanes as lowline for the same meaning');
  assert.equal(bassProfil('takt-stimme'), null);
  assert.equal(bassProfil(undefined), null);
  assert.equal(istBassGraph(RAWLINE_GRAPH), true);
  assert.equal(istBassGraph('takt-stimme'), false);
});

test('a free box with bk:rawline-stimme is kind bass, a takt graph beside it stays bk', () => {
  assert.equal(spurArt({ geraet: { art: 'intern', name: 'bk', graph: RAWLINE_GRAPH } }), 'bass');
  const p = raw();
  const sp = spurenVon(p, gruppeAn(p, 1));
  assert.deepEqual(artenVon(gruppeAn(p, 1).maschine, sp), ['bass', 'bk']);
  assert.deepEqual(graphenVon(sp), [RAWLINE_GRAPH, 'takt-stimme']);
});

test('the unroller keeps the overlap (late end) on a rawline track and writes no k31 lane; lanes on k25/k26 are accepted', () => {
  const frei = { typ: 'frei', raster: 'takt' };
  const info = { rastend: () => new Set([24, 25, 26, 27, 28, 29, 30]), arten: ['bass'], graphen: [RAWLINE_GRAPH] };
  const lane = (k) => ({ huellkurven: [{ ziel: `geraet.k${k}`, punkte: [{ beat: 0, wert: 1, form: 'sprung' }, { beat: 1, wert: 0, form: 'sprung' }] }] });
  const z = zelle([note(0, 1.5, 36), note(1, 0.5, 43)], lane(25));
  const ev = rolleZeileAus(frei, [z], info).strom[0].einlauf.n;
  assert.deepEqual(ev, [[0, 36, 100, 1, [[24, 1, 0]]], [1, 43, 100, 1, [[24, 0, 0]]], [1, 36, 0, 2], [1.5, 43, 0, 0]]);
  assert.equal(ev.some((e) => (e[4] ?? []).some((t) => t[0] === 30)), false, 'no k31 point');
  const z26 = zelle([note(0, 1.5, 36), note(1, 0.5, 43)], lane(26));
  assert.equal(rolleZeileAus(frei, [z26], info).strom[0].einlauf.n[0][4][0][0], 25);
  // the same cell on lowline still gets the derived point
  const low = rolleZeileAus(frei, [z], { ...info, graphen: [LOWLINE_GRAPH] }).strom[0].einlauf.n;
  assert.deepEqual(low[0][4], [[24, 1, 0], [30, 0.075, 0]]);
  // a stored k31 lane on a rawline track is refused like any lane of a knob the graph does not latch
  const k31 = { ...info, rastend: () => new Set([24, 25]) };
  assert.throws(() => rolleZeileAus(frei, [zelle([note(0, 1, 36)], lane(31))], k31), /geraet\.k31 is not a latched knob/);
});

test('text: werte acc/slide and ^ work on a rawline track and write points on k25/k26 only; no k31 lane', () => {
  const p = schreibe(raw(), `${KOPF.replace('c1 .', 'c1^ .')}werte acc  1/16  1 . . . . . 1 .\nwerte slide  1/16  . . 1 . . . . .\n`);
  const z = zelle1(p);
  assert.deepEqual(z.huellkurven.map((h) => h.ziel), ['geraet.k25', 'geraet.k26'], 'only the two lanes of the profile, in order');
  assert.deepEqual(bahn(z, 25).punkte.map((q) => [q.beat, q.wert]), [[0, 1], [0.5, 0], [1.5, 1]]);
  assert.deepEqual(bahn(z, 26).punkte.map((q) => [q.beat, q.wert]), [[0, 0], [0.5, 1], [1.5, 0]]);
  assert.equal(bahn(z, 31), undefined);
  assert.ok(z.noten[0].laenge > 0.25, '^ holds the note over the next start');
  // and back to text
  const t = schreibeMusterText(p, 1, 1);
  assert.match(t, /^werte acc /m);
  assert.match(t, /c1\^/, 'the ^ is written back');
  assert.doesNotMatch(t, /^werte slide /m, 'the lock on the target note is implied by the ^');
  assert.doesNotMatch(t, /not written/);
});

test('text: an alias the rawline profile lacks is refused with a reason naming the profile', () => {
  for (const a of ['penv', 'penvd', 'mod', 'tune']) {
    const r = leseMaschinenText(`${KOPF}werte ${a}  1/16  1\n`, 'frei', 1, ['bass'], [RAWLINE_GRAPH]);
    assert.match(r.text, new RegExp(`^line 4: werte ${a}: .*rawline-stimme.*acc slide`), r.text);
  }
  assert.ok(Array.isArray(leseMaschinenText(`${KOPF}werte acc  1/16  1\n`, 'frei', 1, ['bass'], [RAWLINE_GRAPH])));

});

test('a note edit on a rawline track keeps the two lanes in line with the notes (no lowline lanes appear)', () => {
  let p = schreibe(raw(), KOPF);
  const s = spurenVon(p, gruppeAn(p, 1))[0];
  assert.deepEqual(zelle1(p).huellkurven.map((h) => h.ziel), ['geraet.k25', 'geraet.k26']);
  p = lauf(p, { befehl: 'maschine_noten_setzen', spur_id: s.id, slot: 1, dazu: [{ beat: 2, laenge: 0.25, ton: 36, vel: 100 }] });
  const z = zelle1(p);
  assert.deepEqual(z.huellkurven.map((h) => h.ziel), ['geraet.k25', 'geraet.k26']);
  assert.equal(bahn(z, 25).punkte.length, 4);
});

test('bassProfilOderLowline: without a graph the machine type decides (rawline row for rawline, lowline row otherwise)', async () => {
  const { bassProfilOderLowline } = await import('../project/machine_bass_punkte.ts');
  assert.equal(bassProfilOderLowline(null, 'rawline'), BASS_PROFILE[RAWLINE_GRAPH]);
  assert.equal(bassProfilOderLowline(undefined, 'rawline').gleitzeitKnopf, null);
  assert.equal(bassProfilOderLowline(null, 'lowline'), BASS_PROFILE[LOWLINE_GRAPH]);
  assert.equal(bassProfilOderLowline(null), BASS_PROFILE[LOWLINE_GRAPH]);
  assert.equal(bassProfilOderLowline(null, 'frei'), BASS_PROFILE[LOWLINE_GRAPH]);
  // a known graph wins over the type
  assert.equal(bassProfilOderLowline(LOWLINE_GRAPH, 'rawline'), BASS_PROFILE[LOWLINE_GRAPH]);
  assert.equal(bassProfilOderLowline(RAWLINE_GRAPH, 'lowline'), BASS_PROFILE[RAWLINE_GRAPH]);
});
