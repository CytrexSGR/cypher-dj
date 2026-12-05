// MIDI import planner (project/midi_import.ts): the plan runs through the real command path; fixtures are built from bytes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leseSmf, smfTempi } from '../project/smf.ts';
import { planeImport, MidiImportFehler, polyphonie, graphFuerProgramm, orchesterProgramm, GRAPH_FADER_DB } from '../project/midi_import.ts';
import { graphLatenz, graphenOrdner } from '../graphs.ts';
import fs from 'node:fs';
import path from 'node:path';
import { rbNorm, rbPlain } from '../project/rb_mapping.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, MAX_SPUREN } from '../project/model.ts';
import { smf, spur, nameMeta, tempoMeta, taktMeta, programm, an, aus, note } from './helpers/smf_build.mjs';

const GM = { name: 'gm', noten: new Set([36, 38, 40, 42, 46]) };
const ctx = { gmKit: GM, kitDa: (n) => n === 'gm', graphArt: (n) => (['juno-pad-hall', 'saite-klavier', 'wavetable-chor'].includes(n) ? 'instrument' : null) };
const lauf = (p, plan) => fuehreListeAus(p, plan.befehle, { kitDa: ctx.kitDa, graphArt: ctx.graphArt }).projekt;

// 3 tracks: conductor (tempo 90, 3/4), a flute on channel 1 (notes off the beat), drums on channel 10
const datei = () => smf([
  spur([nameMeta('conductor'), tempoMeta(90), taktMeta(3, 2)]),
  spur([nameMeta('Flute'), programm(0, 73), ...note(0, 72, 100, 96, 192 * 2 + 48), ...note(0, 74, 80, 144, 0)]),
  spur([...note(9, 38, 110, 48, 192 * 4), ...note(9, 42, 60, 24, 144), ...note(9, 99, 60, 24, 0)]),
]);

test('thin slice: notes land on exact beats (tick / 192), tempo and clip start follow the file', () => {
  const d = leseSmf(datei());
  const plan = planeImport(d, neuesProjekt('t'), {}, ctx);
  assert.equal(plan.bericht.anlegbar, true);
  const p = lauf(neuesProjekt('t'), plan);
  assert.equal(p.tempo_bpm, 90);
  assert.equal(p.spuren.length, 2);                                          // the conductor chunk has no notes
  const fl = p.spuren[0], c = fl.clips[0];
  assert.equal(fl.name, 'Flute'); assert.equal(fl.art, 'instrument');
  assert.equal(c.art, 'midi'); assert.equal(c.start_beat, 2);               // first note at tick 432 = beat 2.25 -> clip starts on beat 2
  assert.deepEqual(c.noten.map((n) => [c.start_beat + n.beat, n.laenge, n.ton, n.vel]), [[2.25, 0.5, 72, 100], [2.75, 0.75, 74, 80]]);
  assert.ok(c.start_beat + c.laenge_beats >= 4);                            // the clip covers its last note
});

test('report: tempo, source time signature as a hint, parts, counts', () => {
  const b = planeImport(leseSmf(datei()), neuesProjekt('t'), {}, ctx).bericht;
  assert.equal(b.tempo.quelle_bpm, 90); assert.equal(b.tempo.gesetzt_bpm, 90);
  assert.deepEqual(b.taktart.quelle, [3, 4]); assert.deepEqual(b.taktart.projekt, [3, 4]); assert.equal(b.taktart.abweichend, false);
  assert.ok(!b.hinweise.some((h) => h.code === 'midi_taktart'));
  assert.equal(b.datei.midi_spuren, 3); assert.equal(b.datei.spuren_mit_noten, 2); assert.equal(b.datei.noten, 5);
  assert.deepEqual(b.spuren.map((s) => [s.schluessel, s.noten, s.schlagzeug]), [['1.1', 2, false], ['2.10', 3, true]]);
  assert.ok(b.hinweise.some((h) => h.code === 'midi_leere_spuren'));
});

const mitSpur = () => fuehreListeAus(neuesProjekt('t'), [{ befehl: 'spur_neu', art: 'instrument', name: 'Existing' }], {}).projekt;

test('meter: a 3/4 file into an empty project starts with taktart_setzen and the project takes the meter', () => {
  const plan = planeImport(leseSmf(datei()), neuesProjekt('t'), {}, ctx);
  assert.deepEqual(plan.befehle[0], { befehl: 'taktart_setzen', taktart: [3, 4] });
  assert.deepEqual(plan.bericht.taktart, { quelle: [3, 4], projekt: [3, 4], abweichend: false, wechsel: 0 });
  assert.equal(lauf(neuesProjekt('t'), plan).taktart[0], 3);
  assert.deepEqual(lauf(neuesProjekt('t'), plan).taktart, [3, 4]);
});

test('meter: the same file into a project that has a track keeps the project meter and says so', () => {
  const p = mitSpur();
  const plan = planeImport(leseSmf(datei()), p, {}, ctx);
  assert.ok(!plan.befehle.some((b) => b.befehl === 'taktart_setzen'));
  assert.deepEqual(plan.bericht.taktart, { quelle: [3, 4], projekt: [4, 4], abweichend: true, wechsel: 0 });
  assert.ok(plan.bericht.hinweise.some((h) => h.code === 'midi_taktart' && /3\/4/.test(h.text)));
  assert.deepEqual(lauf(p, plan).taktart, [4, 4]);
});

test('meter: 6/8 is not taken over (failure case): no taktart_setzen, project 4/4, hint', () => {
  const d6 = smf([spur([nameMeta('conductor'), taktMeta(6, 3)]), spur([nameMeta('Flute'), programm(0, 73), ...note(0, 72, 100, 96, 0)])]);
  const plan = planeImport(leseSmf(d6), neuesProjekt('t'), {}, ctx);
  assert.ok(!plan.befehle.some((b) => b.befehl === 'taktart_setzen'));
  assert.deepEqual(plan.bericht.taktart, { quelle: [6, 8], projekt: [4, 4], abweichend: true, wechsel: 0 });
  assert.ok(plan.bericht.hinweise.some((h) => h.code === 'midi_taktart'));
  assert.deepEqual(lauf(neuesProjekt('t'), plan).taktart, [4, 4]);
});

test('drums go to the GM kit; notes the kit has no sound for are counted', () => {
  const p = lauf(neuesProjekt('t'), planeImport(leseSmf(datei()), neuesProjekt('t'), {}, ctx));
  const dr = p.spuren[1];
  assert.deepEqual(dr.geraet, { art: 'intern', name: 'kit', kit: 'gm' });
  assert.equal(dr.mute, false);
  assert.equal(dr.name, 'Drums');
  const b = planeImport(leseSmf(datei()), neuesProjekt('t'), {}, ctx).bericht;
  assert.ok(b.spuren[1].hinweise.some((h) => h.code === 'midi_schlagzeug_ohne_klang' && /99/.test(h.text)));
});

test('no GM kit available: the drum track exists, muted and without a sound, with a hint', () => {
  const plan = planeImport(leseSmf(datei()), neuesProjekt('t'), {}, { ...ctx, gmKit: null });
  const p = lauf(neuesProjekt('t'), plan);
  assert.equal(p.spuren.length, 2); assert.equal(p.spuren[1].mute, true); assert.equal(p.spuren[1].clips[0].noten.length, 3);
  assert.equal(plan.bericht.summe.ohne_klang, 1);
  assert.ok(plan.bericht.spuren[1].hinweise.some((h) => h.code === 'midi_kein_gm_kit'));
});

test('tempo: kept when the project already has tracks unless asked; outside 60..200 it stays and says so', () => {
  const voll = lauf(neuesProjekt('t'), planeImport(leseSmf(datei()), neuesProjekt('t'), { auswahl: ['1.1'] }, ctx));
  voll.tempo_bpm = 120;
  const a = planeImport(leseSmf(datei()), voll, { auswahl: ['2.10'] }, ctx);
  assert.equal(a.bericht.tempo.gesetzt_bpm, null);
  assert.ok(a.bericht.hinweise.some((h) => h.code === 'midi_tempo_nicht_uebernommen'));
  const b = planeImport(leseSmf(datei()), voll, { auswahl: ['2.10'], tempo: 'uebernehmen' }, ctx);
  assert.equal(b.bericht.tempo.gesetzt_bpm, 90);
  assert.equal(lauf(voll, b).tempo_bpm, 90);
  const c = planeImport(leseSmf(datei()), voll, { auswahl: ['2.10'], tempo: 'behalten' }, ctx);
  assert.equal(c.bericht.tempo.gesetzt_bpm, null);
  const lahm = smf([spur([tempoMeta(40), ...note(0, 60, 80, 48)])]);
  const e = planeImport(leseSmf(lahm), neuesProjekt('t'), {}, ctx);
  assert.equal(e.bericht.tempo.gesetzt_bpm, null);
  assert.ok(e.bericht.hinweise.some((h) => h.code === 'midi_tempo_ausserhalb'));
});

test('tempo changes become a tempo map when the file tempo is taken; they stay unmapped (and are reported) when it is not', () => {
  const f = smf([spur([tempoMeta(100), ...note(0, 60, 80, 48), tempoMeta(140, 400), ...note(0, 62, 80, 48)])]);
  const b = planeImport(leseSmf(f), neuesProjekt('t'), {}, ctx);
  assert.equal(b.bericht.tempo.aenderungen, 1); assert.equal(b.bericht.tempo.gesetzt_bpm, 100);
  assert.equal(b.bericht.hinweise.some((h) => h.code === 'midi_tempowechsel'), false);
  const p = lauf(neuesProjekt('t'), b);
  assert.equal(p.tempo_bpm, 100);
  assert.deepEqual(p.tempo_karte, [{ beat: 448 / 192, bpm: 140 }]);
  assert.ok(b.befehle.findIndex((x) => x.befehl === 'tempo_karte_setzen') > b.befehle.findIndex((x) => x.befehl === 'tempo_setzen'));
  // a project with tracks keeps its tempo and gets no map; the hint says the changes are not mapped
  const voll = neuesProjekt('t'); voll.tempo_bpm = 120;
  voll.spuren.push(lauf(neuesProjekt('t'), planeImport(leseSmf(datei()), neuesProjekt('t'), { auswahl: ['2.10'] }, ctx)).spuren[0]);
  const c = planeImport(leseSmf(f), voll, {}, ctx);
  assert.equal(c.befehle.some((x) => x.befehl === 'tempo_karte_setzen'), false);
  assert.ok(c.bericht.hinweise.some((h) => h.code === 'midi_tempowechsel' && /^1 tempo change/.test(h.text)));
});

const mitTempi = (liste) => smf([spur(liste.flatMap(([bpm, dt]) => [tempoMeta(bpm, dt)]).concat(note(0, 60, 80, 48)))]);

test('three tempi: the first is the base tempo, the two others are two map entries at tick / ticks per quarter', () => {
  const f = mitTempi([[90, 0], [120, 192 * 8], [150, 192 * 8]]);
  const plan = planeImport(leseSmf(f), neuesProjekt('t'), {}, ctx);
  const p = lauf(neuesProjekt('t'), plan);
  assert.equal(p.tempo_bpm, 90);
  assert.deepEqual(p.tempo_karte, [{ beat: 8, bpm: 120 }, { beat: 16, bpm: 150 }]);
  assert.equal(plan.bericht.tempo.aenderungen, 2);
});

test('events closer than one beat fold into the kept one (the later bpm wins, hint); a bpm outside 60..200 is clamped with a hint', () => {
  const f = mitTempi([[90, 0], [100, 96], [120, 192 * 4], [250, 192 * 4]]);
  const plan = planeImport(leseSmf(f), neuesProjekt('t'), {}, ctx);
  const p = lauf(neuesProjekt('t'), plan);
  assert.equal(p.tempo_bpm, 100, 'the second event is half a beat after the first and folds into the base');
  assert.deepEqual(p.tempo_karte, [{ beat: 4.5, bpm: 120 }, { beat: 8.5, bpm: 200 }]);
  assert.ok(plan.bericht.hinweise.some((h) => h.code === 'midi_tempo_gefaltet'));
  assert.ok(plan.bericht.hinweise.some((h) => h.code === 'midi_tempo_geklemmt'));
});

test('40 tempi: the map is cut at 31 entries with a hint that names the beat where it ends', () => {
  const f = mitTempi(Array.from({ length: 40 }, (_, i) => [80 + i, i === 0 ? 0 : 192 * 2]));
  const plan = planeImport(leseSmf(f), neuesProjekt('t'), {}, ctx);
  const p = lauf(neuesProjekt('t'), plan);
  assert.equal(p.tempo_bpm, 80);
  assert.equal(p.tempo_karte.length, 31);
  assert.equal(p.tempo_karte.at(-1).beat, 62);
  const h = plan.bericht.hinweise.find((x) => x.code === 'midi_tempo_karte_gekuerzt');
  assert.ok(h && /beat 62/.test(h.text), JSON.stringify(h));
});

// wave 29 T4: the export writes a ramp as one tempo event per beat (smfTempi); the import reads such a run back as ONE ramp entry
const eventeAusKarte = (karte, basis, bis) => {
  const t = smfTempi(karte, basis, 0, bis);
  return t.map((x, i) => [x.bpm, Math.round((x.beat - (i ? t[i - 1].beat : 0)) * 192)]);
};
const kartenPlan = (liste, p = neuesProjekt('t')) => planeImport(leseSmf(mitTempi(liste)), p, {}, ctx);

test('T4: a ramp of 32 beats written as steps per beat comes back as one ramp, not as 32 entries that hit the limit of 31', () => {
  const karte = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
  const plan = kartenPlan(eventeAusKarte(karte, 120, 160));
  const p = lauf(neuesProjekt('t'), plan);
  assert.equal(p.tempo_bpm, 120);
  assert.deepEqual(p.tempo_karte, [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }]);
  assert.equal(plan.bericht.hinweise.some((h) => h.code === 'midi_tempo_karte_gekuerzt'), false);
  const h = plan.bericht.hinweise.find((x) => x.code === 'midi_tempo_rampe');
  assert.ok(h && /1 tempo ramp/.test(h.text) && /33 tempo events/.test(h.text), JSON.stringify(h));
});

test('T4: a step, three ramps (12, 3 and 5 beats, rising and falling) and the steps between them', () => {
  const karte = [{ beat: 8, bpm: 150 }, { beat: 16, bpm: 90, rampe_beats: 12 }, { beat: 48, bpm: 130, rampe_beats: 3 }, { beat: 60, bpm: 110, rampe_beats: 5 }];
  const p = lauf(neuesProjekt('t'), kartenPlan(eventeAusKarte(karte, 120, 80)));
  assert.deepEqual(p.tempo_karte, [{ beat: 8, bpm: 150 }, { beat: 16, bpm: 90, rampe_beats: 12 }, { beat: 48, bpm: 130, rampe_beats: 3 },
    { beat: 60, bpm: 110, rampe_beats: 5 }]);
});

test('T4: tempo events one beat apart that are no ramp of this export stay steps; a run of two events is no ramp', () => {
  const treppe = [[100, 0], [110, 192], [105, 192], [140, 192], [90, 192], [120, 192]];   // no common ramp through these
  const p = lauf(neuesProjekt('t'), kartenPlan(treppe));
  assert.deepEqual(p.tempo_karte, [{ beat: 1, bpm: 110 }, { beat: 2, bpm: 105 }, { beat: 3, bpm: 140 }, { beat: 4, bpm: 90 }, { beat: 5, bpm: 120 }]);
  const zwei = lauf(neuesProjekt('t'), kartenPlan([[100, 0], [120, 192 * 4], [130, 192]]));
  assert.deepEqual(zwei.tempo_karte, [{ beat: 4, bpm: 120 }, { beat: 5, bpm: 130 }]);
});

test('T4: a long run of tempo events one beat apart that is no ramp is planned in bounded time and cut at 31 entries', () => {
  const lang = [[100, 0]];
  for (let i = 0; i < 6000; i++) lang.push([i % 2 ? 110 : 131, 192]);   // 6000 events, no ramp through them
  const t0 = process.hrtime.bigint();
  const plan = kartenPlan(lang);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 3000, `planned in ${Math.round(ms)} ms`);
  assert.equal(lauf(neuesProjekt('t'), plan).tempo_karte.length, 31);
  assert.ok(plan.bericht.hinweise.some((h) => h.code === 'midi_tempo_karte_gekuerzt'));
});

test('T4: a ramp that is cut by the end of the export (no target event) is not guessed', () => {
  const karte = [{ beat: 8, bpm: 80, rampe_beats: 16 }];
  const p = lauf(neuesProjekt('t'), kartenPlan(eventeAusKarte(karte, 120, 16)));   // the file ends at beat 16, halfway
  assert.equal(p.tempo_karte.every((e) => e.rampe_beats === undefined), true);
});

test('a file with one tempo writes no map command', () => {
  const plan = planeImport(leseSmf(datei()), neuesProjekt('t'), {}, ctx);
  assert.equal(plan.befehle.some((x) => x.befehl === 'tempo_karte_setzen'), false);
  assert.equal(lauf(neuesProjekt('t'), plan).tempo_karte, undefined);
});

test('selection and assignment: by key; unknown keys are refused; null leaves the track muted', () => {
  const d = leseSmf(datei());
  const plan = planeImport(d, neuesProjekt('t'), { auswahl: ['1.1'], zuordnung: { '1.1': 'bk:juno-pad-hall' } }, ctx);
  const p = lauf(neuesProjekt('t'), plan);
  assert.equal(p.spuren.length, 1);
  assert.deepEqual(p.spuren[0].geraet, { art: 'intern', name: 'bk', graph: 'juno-pad-hall', parameter: {} });
  assert.equal(plan.bericht.nicht_angelegt.length, 1);
  assert.throws(() => planeImport(d, null, { auswahl: ['9.9'] }, ctx), (e) => e instanceof MidiImportFehler && e.grund === 'midi_schluessel_unbekannt');
  assert.throws(() => planeImport(d, null, { zuordnung: { '7.1': 'rb338' } }, ctx), (e) => e.grund === 'midi_schluessel_unbekannt');
  assert.throws(() => planeImport(d, null, { zuordnung: { '1.1': 'tuba' } }, ctx), (e) => e.grund === 'argument_ungueltig');
  const keins = planeImport(d, neuesProjekt('t'), { zuordnung: { '1.1': null } }, ctx);
  assert.equal(lauf(neuesProjekt('t'), keins).spuren[0].mute, true);
  assert.equal(keins.bericht.summe.ohne_klang, 1);
});

test('more parts than free tracks: nothing is planned, the reason names the numbers; with a selection it fits', () => {
  const spuren = Array.from({ length: MAX_SPUREN + 1 }, (_, i) => spur([...note(i % 9, 60, 80, 48)]));
  const d = leseSmf(smf(spuren));
  const plan = planeImport(d, neuesProjekt('t'), {}, ctx);
  assert.equal(plan.bericht.anlegbar, false);
  assert.equal(plan.bericht.grund, 'midi_zu_viele_spuren'); assert.match(plan.bericht.grund_text, new RegExp(`${MAX_SPUREN + 1} tracks needed but only ${MAX_SPUREN}`));
  assert.deepEqual(plan.befehle, []);
  const ok = planeImport(d, neuesProjekt('t'), { auswahl: d.teile.slice(0, MAX_SPUREN).map((t) => `${t.spur}.${t.kanal + 1}`) }, ctx);
  assert.equal(ok.bericht.anlegbar, true);
  assert.equal(lauf(neuesProjekt('t'), ok).spuren.length, MAX_SPUREN);
});

test('track ids are predicted right on a project that already has tracks and clips', () => {
  const start = lauf(neuesProjekt('t'), planeImport(leseSmf(datei()), neuesProjekt('t'), {}, ctx));
  const zwei = planeImport(leseSmf(datei()), start, {}, ctx);
  const p = lauf(start, zwei);
  assert.equal(p.spuren.length, 4);
  assert.deepEqual(p.spuren.slice(2).map((s) => s.clips.length), [1, 1]);
  assert.deepEqual(p.spuren.slice(2).map((s) => s.clips[0].noten.length), [2, 3]);
});

test('duplicate names get a counter, several channels of one MIDI track get the channel', () => {
  const f = smf([
    spur([nameMeta('Strings'), ...note(0, 60, 80, 48), ...note(1, 62, 80, 48)]),
    spur([nameMeta('Strings'), ...note(0, 64, 80, 48)]),
    spur([programm(0, 40), ...note(0, 67, 80, 48)]),
  ]);
  const b = planeImport(leseSmf(f), null, {}, ctx).bericht;
  assert.deepEqual(b.spuren.map((s) => s.name), ['Strings ch1', 'Strings ch2', 'Strings', 'Violin']);
});

test('poly profile: chord parts get a Cypher Modular graph by GM family (only graphs that exist), mono parts stay on the RB-338', () => {
  const akkord = [an(0, 60, 80), an(0, 64, 80), an(0, 67, 80), aus(0, 60, 96), aus(0, 64, 0), aus(0, 67, 0)];
  const f = smf([spur([programm(0, 0), ...akkord]), spur([programm(1, 24), ...note(1, 72, 80, 48)])]);
  const d = leseSmf(f);
  assert.equal(polyphonie(d.teile[0]), 3);
  const p = planeImport(d, neuesProjekt('t'), { profil: 'poly' }, ctx);
  assert.deepEqual(p.bericht.spuren.map((s) => s.geraet_text), ['graph saite-klavier', 'RB-338']);
  const einfach = planeImport(d, neuesProjekt('t'), {}, ctx).bericht;
  assert.deepEqual(einfach.spuren.map((s) => s.geraet_text), ['RB-338', 'RB-338']);
  assert.ok(einfach.spuren[0].hinweise.some((h) => h.code === 'midi_mono'));
  assert.equal(graphFuerProgramm(46), 'saite-harfe'); assert.equal(graphFuerProgramm(null), 'juno-pad');
});

test('poly profile: a track on a Cypher Modular graph starts 6 dB down, an RB-338 track stays at 0 dB (the sum reached +1 dBTP at 0 dB)', () => {
  const akkord = [an(0, 60, 80), an(0, 64, 80), an(0, 67, 80), aus(0, 60, 96), aus(0, 64, 0), aus(0, 67, 0)];
  const d = leseSmf(smf([spur([programm(0, 0), ...akkord]), spur([programm(1, 24), ...note(1, 72, 80, 48)])]));
  const fader = (plan) => plan.befehle.filter((b) => b.befehl === 'spur_aendern' && b.fader_db !== undefined);
  const poly = fader(planeImport(d, neuesProjekt('t'), { profil: 'poly' }, ctx));
  assert.equal(GRAPH_FADER_DB, -6);
  assert.deepEqual(poly.map((b) => [b.spur_id, b.fader_db]), [['s1', -6]], 'only the graph track (s1), not the RB-338 track');
  assert.deepEqual(fader(planeImport(d, neuesProjekt('t'), {}, ctx)), [], 'profile einfach: no fader change');
  const p2 = planeImport(d, neuesProjekt('t'), { profil: 'poly' }, ctx);
  assert.equal(fuehreListeAus(neuesProjekt('t'), p2.befehle).projekt.spuren[0].fader_db, -6);
});

test('a note-heavy file stays under the project limits: over 65536 notes is refused in the plan', () => {
  const ev = [];
  for (let i = 0; i < 70000; i++) ev.push(...note(0, 60 + (i % 12), 80, 1, i === 0 ? 0 : 1));
  const plan = planeImport(leseSmf(smf([spur(ev)])), neuesProjekt('t'), {}, ctx);
  assert.equal(plan.bericht.anlegbar, false); assert.equal(plan.bericht.grund, 'zu_gross');
});

test('the import is one command list: one history entry, all or nothing (a refused list changes nothing)', () => {
  const p0 = neuesProjekt('t');
  const plan = planeImport(leseSmf(datei()), p0, {}, ctx);
  assert.throws(() => fuehreListeAus(p0, [...plan.befehle, { befehl: 'spur_aendern', spur_id: 's999', mute: true }]));
  assert.equal(p0.spuren.length, 0);
});

test('names: a counter skips names that exist, a channel suffix is never cut off by the length limit', () => {
  const d = leseSmf(smf([
    spur([nameMeta('Piano'), ...note(0, 60, 80, 48)]), spur([nameMeta('Piano'), ...note(0, 62, 80, 48)]), spur([nameMeta('Piano (2)'), ...note(0, 64, 80, 48)]),
    spur([nameMeta('Piano'), ...note(0, 65, 80, 48)]),
  ]));
  const namen = planeImport(d, neuesProjekt('t'), {}, ctx).bericht.spuren.map((s) => s.name);
  assert.deepEqual(namen, ['Piano', 'Piano (2)', 'Piano (2) (2)', 'Piano (3)']);
  assert.equal(new Set(namen).size, namen.length);
  const lang = 'L'.repeat(90);
  const zwei = leseSmf(smf([spur([nameMeta(lang), ...note(0, 60, 80, 48), ...note(1, 62, 80, 48)])]));
  const n2 = planeImport(zwei, neuesProjekt('t'), {}, ctx).bericht.spuren.map((s) => s.name);
  assert.ok(n2.every((x) => x.length <= 80), n2.join());
  assert.deepEqual(n2.map((x) => x.slice(-4)), [' ch1', ' ch2']);
});

test('a first tempo that comes after tick 0 is reported (the first 120 bpm stretch has no tempo in the project)', () => {
  const spaet = leseSmf(smf([spur([tempoMeta(60, 300), ...note(0, 60, 80, 48)])]));
  const b = planeImport(spaet, neuesProjekt('t'), {}, ctx).bericht;
  const h = b.hinweise.find((x) => x.code === 'midi_tempo_spaet');
  assert.ok(h, JSON.stringify(b.hinweise.map((x) => x.code)));
  assert.match(h.text, /beat 1\.563/);
  const gleich = leseSmf(smf([spur([tempoMeta(60), ...note(0, 60, 80, 48)])]));
  assert.equal(planeImport(gleich, neuesProjekt('t'), {}, ctx).bericht.hinweise.some((x) => x.code === 'midi_tempo_spaet'), false, 'a tempo at tick 0 needs no hint');
});

test('the length comes from the notes: a far marker in a track without notes does not refuse the file', () => {
  const d = leseSmf(smf([spur([nameMeta('m'), { dt: 192 * 200000, bytes: [0xff, 0x06, 1, 0x41] }]), spur([...note(0, 60, 80, 48)])]));
  const b = planeImport(d, neuesProjekt('t'), {}, ctx).bericht;
  assert.equal(b.anlegbar, true);
  assert.ok(b.datei.laenge_beats < 2, `length ${b.datei.laenge_beats}`);
  const zuLang = leseSmf(smf([spur([{ dt: 192 * 200000, bytes: [0x90, 60, 80] }, { dt: 48, bytes: [0x80, 60, 0] }])]));
  assert.equal(planeImport(zuLang, neuesProjekt('t'), {}, ctx).bericht.grund, 'midi_zu_lang', 'negative control: a far NOTE still refuses');
});

test('zuordnung values other than a word, null or a device object are refused with the part key', () => {
  for (const falsch of [true, 5, ['rb338']]) {
    assert.throws(() => planeImport(leseSmf(datei()), neuesProjekt('t'), { zuordnung: { '1.1': falsch } }, ctx),
      (e) => e instanceof MidiImportFehler && e.grund === 'argument_ungueltig' && /zuordnung\[1\.1\]/.test(e.message), JSON.stringify(falsch));
  }
});

test('melodic RB-338 parts start soft: low cutoff, no resonance (plain 500 Hz / 0 / 0.1 / 0.2 stored normalised)', () => {
  const plan = planeImport(leseSmf(datei()), neuesProjekt('t'), {}, ctx);
  const soll = { cutoff: rbNorm('cutoff', 500), resonanz: rbNorm('resonanz', 0), env_mod: rbNorm('env_mod', 0.1), accent: rbNorm('accent', 0.2) };
  const p = lauf(neuesProjekt('t'), plan);                                  // the model check accepts the parameter keys
  const fl = p.spuren[0], schlag = p.spuren[1];
  assert.equal(fl.geraet.name, 'rb338');
  assert.deepEqual(fl.geraet.parameter, soll);
  assert.ok(Math.abs(rbPlain('cutoff', fl.geraet.parameter.cutoff) - 500) / 500 < 1e-6);
  assert.equal(schlag.geraet.name, 'kit');
  assert.equal(schlag.geraet.parameter, undefined);
  // the word rb338 means the RB-338 as the import sets it up; a caller's object is used as given
  const w = lauf(neuesProjekt('t'), planeImport(leseSmf(datei()), neuesProjekt('t'), { zuordnung: { '1.1': 'rb338' } }, ctx));
  assert.deepEqual(w.spuren[0].geraet.parameter, soll);
  const eigen = { art: 'intern', name: 'rb338' };
  const kopie = structuredClone(eigen);
  const e = lauf(neuesProjekt('t'), planeImport(leseSmf(datei()), neuesProjekt('t'), { zuordnung: { '1.1': eigen } }, ctx));
  assert.deepEqual(eigen, kopie);
  assert.notDeepEqual(e.spuren[0].geraet.parameter, soll);
});

// ---- orchestral families go to pad and keys graphs in the poly profile ----
const ctxOrch = { ...ctx, graphArt: (n) => (['juno-pad-hall', 'saite-klavier', 'wavetable-chor', 'hartsync-pad', 'fm-epiano'].includes(n) ? 'instrument' : null) };

test('orchesterProgramm: GM 40..79 and 88..95', () => {
  for (const [p, soll] of [[39, false], [40, true], [79, true], [80, false], [87, false], [88, true], [95, true], [96, false], [null, false]]) {
    assert.equal(orchesterProgramm(p), soll, String(p));
  }
});

test('poly profile: monophonic orchestral parts take the free Cypher Modular slots (ranked by notes), the rest stays on the soft RB-338', () => {
  // ten mono parts, programs 40 48 56 65 73 twice; the last two have one note, the others three
  const progs = [40, 48, 56, 65, 73, 40, 48, 56, 65, 73];
  const teile = progs.map((pr, i) => {
    const k = i % 8, n = i >= 8 ? 1 : 3;
    return spur([programm(k, pr), ...Array.from({ length: n }, (_, j) => note(k, 60 + j, 80, 48, j === 0 ? 0 : 1)).flat()]);
  });
  const d = leseSmf(smf(teile));
  const plan = planeImport(d, neuesProjekt('t'), { profil: 'poly' }, ctxOrch);
  const p = fuehreListeAus(neuesProjekt('t'), plan.befehle, { kitDa: ctxOrch.kitDa, graphArt: ctxOrch.graphArt }).projekt;
  const bk =p.spuren.filter((s) => s.geraet.name === 'bk');
  assert.equal(bk.length, 8);
  assert.deepEqual(p.spuren.slice(0, 8).map((s) => s.geraet.graph), progs.slice(0, 8).map(graphFuerProgramm));
  for (const s of p.spuren.slice(8)) { assert.equal(s.geraet.name, 'rb338'); assert.ok(s.geraet.parameter.cutoff !== undefined); }
  for (const s of bk) assert.equal(s.fader_db, GRAPH_FADER_DB);
  // a monophonic piano stays on the RB-338, a chord part of program 0 still gets the piano graph
  const klav = leseSmf(smf([spur([programm(0, 0), ...note(0, 60, 80, 48)])]));
  assert.deepEqual(planeImport(klav, neuesProjekt('t'), { profil: 'poly' }, ctxOrch).bericht.spuren.map((s) => s.geraet_text), ['RB-338']);
});

// MAX_BK_SPUREN is 32 since groove machines K5 (16 since 2026-11-18), but the import keeps its own cap of 8 AUTOMATIC Baukasten tracks (MIDI_BK_AUTO_MAX): the rest belongs to the live container
const polyTeile = () => [40, 48, 56, 65, 73, 40, 48, 56, 65, 73].map((pr, i) => {
  const k = i % 8, n = i >= 8 ? 1 : 3;
  return spur([programm(k, pr), ...Array.from({ length: n }, (_, j) => note(k, 60 + j, 80, 48, j === 0 ? 0 : 1)).flat()]);
});
const mitBk = (n) => n === 0 ? neuesProjekt('t') : fuehreListeAus(neuesProjekt('t'), Array.from({ length: n }, () => ({ befehl: 'spur_neu', art: 'instrument',
  geraet: { art: 'intern', name: 'bk', graph: 'juno-pad-hall' } })), { graphArt: ctxOrch.graphArt }).projekt;
const bkNeu = (p0, p1) => p1.spuren.filter((s) => s.geraet.name === 'bk').length - p0.spuren.filter((s) => s.geraet.name === 'bk').length;

test('poly profile into a project that already holds 4 Cypher Modular tracks hands out 4 more, with 8 existing none, with 12 existing none (the cap is on the import)', () => {
  const d = leseSmf(smf(polyTeile()));
  for (const [vorhanden, soll] of [[0, 8], [4, 4], [8, 0], [12, 0]]) {
    const p0 = mitBk(vorhanden);
    const plan = planeImport(d, p0, { profil: 'poly' }, ctxOrch);
    assert.equal(plan.bericht.anlegbar, true, `${vorhanden} existing`);
    const p1 = fuehreListeAus(p0, plan.befehle, { kitDa: ctxOrch.kitDa, graphArt: ctxOrch.graphArt }).projekt;
    assert.equal(bkNeu(p0, p1), soll, `${vorhanden} existing`);
  }
});

test('poly profile: no graph on the instance means every part stays on the soft RB-338 and nothing is refused', () => {
  const d = leseSmf(smf([spur([programm(0, 48), ...note(0, 60, 80, 48)]), spur([programm(1, 56), ...note(1, 62, 80, 48)])]));
  const c = { ...ctx, graphArt: () => null };
  const plan = planeImport(d, neuesProjekt('t'), { profil: 'poly' }, c);
  assert.equal(plan.bericht.anlegbar, true);
  const p = fuehreListeAus(neuesProjekt('t'), plan.befehle, { kitDa: c.kitDa, graphArt: c.graphArt }).projekt;
  assert.deepEqual(p.spuren.map((s) => s.geraet.name), ['rb338', 'rb338']);
});

test('the graphs of the orchestral families exist on this instance, are instruments and have latency 0 (a graph with latency is refused on a project track)', (t) => {
  const ordner = graphenOrdner();
  if (!fs.existsSync(ordner)) { t.skip('no Cypher Modular folder'); return; }
  const namen = new Set();
  for (let p = 40; p <= 95; p++) if (orchesterProgramm(p)) namen.add(graphFuerProgramm(p));
  for (const n of namen) {
    const g = JSON.parse(fs.readFileSync(path.join(ordner, `${n}.json`), 'utf8'));
    assert.ok(!g.knoten.some((k) => k.art === 'eingang'), `${n} is an effect graph`);
    assert.equal(graphLatenz(g), 0, `${n} has latency`);
  }
});

// wave 30 M2: the report counts the entries of the map that is created (`tempo.karte_eintraege`), `aenderungen` stays the raw count of tempo events
test('M2: tempo.karte_eintraege counts the entries of the map, aenderungen the raw tempo events of the file', () => {
  // one step: 1 event, 1 entry
  const eins = planeImport(leseSmf(mitTempi([[120, 0], [140, 192 * 64]])), neuesProjekt('t'), {}, ctx).bericht.tempo;
  assert.equal(eins.aenderungen, 1);
  assert.equal(eins.karte_eintraege, 1);
  assert.equal('karte_gekuerzt' in eins, false);
  // a ramp of 32 beats after a step: 33 + 1 raw events, 2 map entries
  const karte = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
  const rampe = planeImport(leseSmf(mitTempi(eventeAusKarte(karte, 120, 160))), neuesProjekt('t'), {}, ctx).bericht.tempo;
  assert.equal(rampe.aenderungen > 30, true, String(rampe.aenderungen));
  assert.equal(rampe.karte_eintraege, 2);
  // no tempo change at all: no map, the field is not there
  const keine = planeImport(leseSmf(datei()), neuesProjekt('t'), {}, ctx).bericht.tempo;
  assert.equal('karte_eintraege' in keine, false);
  assert.equal('karte_gekuerzt' in keine, false);
  // the project holds a track and the tempo is not taken over: no map, the field is not there
  const voll = fuehreListeAus(neuesProjekt('t'), [{ befehl: 'spur_neu', art: 'instrument', name: 'x' }], {}).projekt;
  const behalten = planeImport(leseSmf(mitTempi([[120, 0], [140, 192 * 64]])), voll, {}, ctx).bericht.tempo;
  assert.equal('karte_eintraege' in behalten, false);
});

test('M2: a map that is cut says so in tempo.karte_gekuerzt (the last beat kept, how many tempo changes are not mapped), a map cut completely has no entries', () => {
  const f = mitTempi(Array.from({ length: 40 }, (_, i) => [80 + i, i === 0 ? 0 : 192 * 2]));
  const t = planeImport(leseSmf(f), neuesProjekt('t'), {}, ctx).bericht.tempo;
  assert.equal(t.karte_eintraege, 31);
  assert.deepEqual(t.karte_gekuerzt, { letzter_beat: 62, nicht_abgebildet: 8 });
  // the only later tempo lies beyond the last beat of a project: nothing is kept
  const weit = planeImport(leseSmf(mitTempi([[120, 0], [140, 192 * 100001]])), neuesProjekt('t'), {}, ctx).bericht.tempo;
  assert.equal('karte_eintraege' in weit, false);
  assert.deepEqual(weit.karte_gekuerzt, { letzter_beat: 0, nicht_abgebildet: 1 });
});
