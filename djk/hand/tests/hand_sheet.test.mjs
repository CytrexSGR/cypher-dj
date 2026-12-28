// proj_sheet check (sheet_check.ts): parts against markers, tracks and clips, one role change per part, the hinted lead, a lead that stands still,
// level and brightness of the parts against the sections of the judgement view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { structure, energy, arrangementEnd } from '../sheet_check.ts';

const clip = (start_beat, laenge_beats, x = {}) => ({ start_beat, laenge_beats, ...x });
const PARTS = () => [
  { name: 'intro', lead: 'kick', bed: ['acid'], level_db: -6, bright_db: -9 },
  { name: 'drop', lead: 'acid', support: ['kick'], level_db: 0, bright_db: 0 }];
const projekt = (change = {}) => ({
  taktart: [4, 4],
  marker: [{ beat: 0, name: 'intro' }, { beat: 64, name: 'drop' }],
  spuren: [
    { id: 's1', name: 'kick', clips: [clip(0, 128)], automation: [{ ziel: 'insert.filter_hz', punkte: [{ beat: 0, wert: 200 }, { beat: 64, wert: 60 }] }] },
    { id: 's2', name: 'acid', clips: [clip(0, 128)], automation: [{ ziel: 'instrument.cutoff', punkte: [{ beat: 0, wert: 0.2 }, { beat: 128, wert: 0.8 }] }] }],
  sheet: { genre: 'acid techno', pass: 4, parts: PARTS() },
  ...change,
});

test('a sheet that fits the arrangement gives no finding', () => {
  const s = structure(projekt());
  assert.deepEqual(s.findings, []);
  assert.deepEqual(s.spans, [{ beat: 0, end: 64 }, { beat: 64, end: 128 }]);
  assert.equal(arrangementEnd(projekt()), 128);
});

test('no sheet and no parts say what to do', () => {
  assert.match(structure(projekt({ sheet: undefined })).findings[0], /no sheet yet/);
  assert.match(structure(projekt({ sheet: { genre: 'x', pass: 1 } })).findings[0], /no parts yet/);
});

test('parts and markers must match in number and name; unknown tracks are named', () => {
  const f = structure(projekt({ marker: [{ beat: 0, name: 'start' }] })).findings.join('\n');
  assert.match(f, /2 parts in the sheet, 1 markers/);
  assert.match(f, /part 1 is "intro" in the sheet and marker 1 is "start"/);
  const g = structure(projekt({ sheet: { genre: 'x', pass: 3, parts: [{ name: 'intro', lead: 'ghost' }, PARTS()[1]] } })).findings.join('\n');
  assert.match(g, /names "ghost", there is no track/);
});

test('two parts with the same roles, and a drop lead nobody has heard, are findings', () => {
  const same = [PARTS()[1], { ...PARTS()[1], name: 'intro' }];
  assert.match(structure(projekt({ marker: [{ beat: 0, name: 'drop' }, { beat: 64, name: 'intro' }], sheet: { genre: 'x', pass: 5, parts: same } })).findings.join('\n'),
    /no role changes from "drop" to "intro"/);
  const unheard = [{ name: 'intro', lead: 'kick', level_db: -6 }, { name: 'drop', lead: 'acid', support: ['kick'], level_db: 0 }];
  assert.match(structure(projekt({ sheet: { genre: 'x', pass: 5, parts: unheard } })).findings.join('\n'), /"acid" leads "drop" and is not heard before it/);
});

test('table against clips: a role without sound, and sound without a role; muted tracks and resting clips do not count', () => {
  const p = projekt();
  p.spuren[1].clips = [clip(64, 64)];
  p.spuren.push({ id: 's3', name: 'ride', clips: [clip(0, 64)] });
  const f = structure(p).findings.join('\n');
  assert.match(f, /"acid" has a role in "intro" and nothing of it sounds there/);
  assert.match(f, /"ride" sounds in "intro" and has no role there/);
  p.spuren[2].mute = true;
  assert.doesNotMatch(structure(p).findings.join('\n'), /ride/);
  p.spuren[2].mute = false;
  p.spuren.at(-1).clips = [clip(0, 64, { noten: [] })];   // the notes were deleted, the empty clip stayed
  assert.doesNotMatch(structure(p).findings.join('\n'), /ride/);
  p.spuren[2].clips = [clip(0, 64, { ruht: true }), clip(48, 8)];   // one short pickup stays under a quarter of the part
  assert.doesNotMatch(structure(p).findings.join('\n'), /ride/);
});

test('a lead that stands still for 16 bars is a finding; a lane, a clip envelope or a modulator moves it', () => {
  const p = projekt();
  delete p.spuren[1].automation;
  assert.match(structure(p).findings.join('\n'), /lead "acid" stands still for 16 bars in "drop"/);
  const flat = projekt();
  flat.spuren[1].automation = [{ ziel: 'instrument.cutoff', punkte: [{ beat: 0, wert: 0.4 }, { beat: 128, wert: 0.4 }] }];
  assert.match(structure(flat).findings.join('\n'), /stands still/);
  const env = projekt();
  env.spuren[1].automation = [];
  env.spuren[1].clips = [clip(0, 128, { huellkurven: [{ ziel: 'instrument.cutoff' }] })];
  assert.doesNotMatch(structure(env).findings.join('\n'), /stands still/);
  const mod = projekt();
  mod.spuren[1].automation = [];
  mod.modulatoren = [{ id: 'm1', ziele: [{ strang_id: 's2' }] }];
  assert.doesNotMatch(structure(mod).findings.join('\n'), /stands still/);
});

test('energy: level and brightness relative to the loudest part, sections found by their first bar', () => {
  const p = projekt();
  const s = structure(p);
  const sections = [{ takt_von: 1, pegel_db: -20, hell_db: -30, spuren_aktiv: 2 }, { takt_von: 17, pegel_db: -14, hell_db: -29, spuren_aktiv: 2 }];
  const e = energy(p, s.parts, s.spans, sections);
  assert.deepEqual(e.table, [{ part: 'intro', playing: 2, level_db: { want: -6, is: -6 }, bright_db: { want: -9, is: -1 } },
    { part: 'drop', playing: 2, level_db: { want: 0, is: 0 }, bright_db: { want: 0, is: 0 } }]);
  assert.deepEqual(e.findings, ['"intro": brightness -1 dB, wanted -9 dB (too much by 8)']);
  assert.deepEqual(energy(p, s.parts, s.spans, []).findings, []);
});
