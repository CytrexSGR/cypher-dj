// RAWLINE task 18: cell to MIDI and back (spec 3.2 / 3.3 MIDI drag out and drop in). The pure module project/machine_midi_zelle.ts, the command
// `maschine_midi_herein` and the two routes /maschine/midi_hinaus and /maschine/midi_herein (file in the project folder).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { MASCHINE_LABEL } from '../project/commands_machine.ts';
import { leseSmf } from '../project/smf.ts';
import { BASS_PROFILE } from '../project/machine_bass_punkte.ts';
import { zelleZuMidiNoten, zelleZuSmf, midiNotenZuZelle, smfZuMidiNoten } from '../project/machine_midi_zelle.ts';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

const M = (beat, ton, vel = 100, laenge = 0.1) => ({ beat, laenge, ton, vel });
const RAW = BASS_PROFILE['rawline-stimme'], LOW = BASS_PROFILE['lowline-stimme'];
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const leer4 = () => [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }];
const live = () => { const p = neuesProjekt('live'); p.live = true; p.plaetze = leer4(); return p; };
const neu = (typ = 'rawline') => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ });
const kopie = (x) => JSON.parse(JSON.stringify(x));
const spur1 = (p) => p.spuren.find((s) => s.mzellen);
const zelleVon = (p, slot = 1) => spur1(p).mzellen[slot - 1];
const fehler = (p, ...b) => {
  try { fuehreListeAus(p, b); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; }
  return assert.fail('not refused');
};
const bahn = (z, k) => (z.huellkurven ?? []).find((h) => h.ziel === `geraet.k${k}`);
const wertBei = (z, k, beat) => bahn(z, k)?.punkte.find((q) => Math.abs(q.beat - beat) < 1e-6)?.wert;
const basis = (extra = {}) => ({ name: 'A', farbe: 3, art: 'midi', laenge_beats: 4, noten: [], ...extra });
let nr = 0;
const id = () => `n${++nr}`;
// four steps: C2 plain, D2 accent, E2 slide (into G2), G2 plain; lanes k25 (acc) and k26 (slide) with a point on every note
const zelle4 = (extra = {}) => {
  const noten = [0, 1, 2, 3].map((i) => ({ id: `q${i}`, beat: i * 0.25, laenge: 0.125, ton: [36, 38, 40, 43][i], vel: 100 }));
  const lane = (k, f) => ({ ziel: `geraet.k${k}`, punkte: noten.map((x, i) => ({ beat: x.beat, wert: f(i), form: 'sprung' })) });
  return basis({ noten, huellkurven: [lane(25, (i) => (i === 1 ? 1 : 0)), lane(26, (i) => (i === 2 ? 1 : 0))], ...extra });
};

test('export: accent is velocity 127, else 100; slide extends over the next start; plain notes keep their length', () => {
  // rawline: the slide lock sits on the TARGET note (G2, index 3), so the note before it (E2) reaches over its start
  const z = zelle4(); z.huellkurven[1].punkte.forEach((q, i) => { q.wert = i === 3 ? 1 : 0; });
  const n = zelleZuMidiNoten(z, RAW);
  assert.deepEqual(n.map((x) => x.vel), [100, 127, 100, 100]);
  assert.deepEqual(n.map((x) => x.ton), [36, 38, 40, 43]);
  assert.ok(Math.abs(n[0].laenge - 0.125) < 1e-9 && Math.abs(n[1].laenge - 0.125) < 1e-9 && Math.abs(n[3].laenge - 0.125) < 1e-9);
  assert.ok(n[2].beat + n[2].laenge > n[3].beat + 1e-9, 'the slide note overlaps the next one');
  assert.ok(n[2].beat + n[2].laenge <= n[3].beat + 0.25, 'but only by a gate');
});

test('export: the same for the lowline profile; a stored velocity other than 100 is replaced by the rule', () => {
  const z = zelle4(); z.noten[0].vel = 64;
  assert.deepEqual(zelleZuMidiNoten(z, LOW).map((x) => x.vel), [100, 127, 100, 100]);
});

test('export: a loop roll is not expanded (one note), the notes it covers stay silent and out of the file', () => {
  const z = zelle4(); z.noten[0].schleife = 4;
  const n = zelleZuMidiNoten(z, RAW);
  assert.deepEqual(n.map((x) => x.ton), [36]);
  assert.equal(n[0].beat, 0);
  z.noten[0].schleife = 2;   // covers step 1 only
  assert.deepEqual(zelleZuMidiNoten(z, RAW).map((x) => x.ton), [36, 40, 43]);
});

test('export: the step rate of the cell does not change the beats; a slide on the last note does not extend it', () => {
  const z = zelle4({ schritt: 0.5 });
  z.noten.forEach((x, i) => { x.beat = i * 0.5; });
  z.huellkurven.forEach((h) => h.punkte.forEach((q, i) => { q.beat = i * 0.5; }));
  z.laenge_beats = 2;
  const n = zelleZuMidiNoten(z, RAW);
  assert.deepEqual(n.map((x) => x.beat), [0, 0.5, 1, 1.5]);
  z.huellkurven[1].punkte[3].wert = 1;
  assert.ok(Math.abs(zelleZuMidiNoten(z, RAW)[3].laenge - 0.125) < 1e-9);
});

test('the file: one part, the cell notes in ticks, readable by the existing reader', () => {
  const bytes = zelleZuSmf(zelle4(), RAW, { titel: 'A', tempo_bpm: 125, taktart: [4, 4] });
  const d = leseSmf(bytes);
  assert.equal(d.teile.length, 1);
  assert.equal(d.teile[0].noten.length, 4);
  assert.deepEqual(d.teile[0].noten.map((x) => x.vel), [100, 127, 100, 100]);
  assert.equal(Math.round(d.tempi[0].bpm), 125);
  const { noten } = smfZuMidiNoten(d);
  assert.deepEqual(noten.map((x) => x.ton), [36, 38, 40, 43]);
  assert.ok(Math.abs(noten[1].beat - 0.25) < 1e-9);
});

test('import: velocity >= 120 is an accent (lane value 1, velocity 127 on rawline), an overlap is a slide, starts are quantised to the step', () => {
  const noten = [
    { beat: 0.01, laenge: 0.1, ton: 36, vel: 64 },
    { beat: 0.26, laenge: 0.3, ton: 38, vel: 120 },     // overlaps the next start -> slide
    { beat: 0.49, laenge: 0.1, ton: 40, vel: 119 },
    { beat: 0.75, laenge: 0.1, ton: 43, vel: 127 },
  ];
  const z = midiNotenZuZelle(null, noten, { profil: RAW, neueId: id });
  assert.deepEqual(z.noten.map((x) => x.beat), [0, 0.25, 0.5, 0.75]);
  assert.deepEqual(z.noten.map((x) => x.ton), [36, 38, 40, 43]);
  assert.deepEqual([0, 0.25, 0.5, 0.75].map((b) => wertBei(z, 25, b)), [0, 1, 0, 1]);
  assert.deepEqual([0, 0.25, 0.5, 0.75].map((b) => wertBei(z, 26, b)), [0, 0, 1, 0]);   // rawline: the lock sits on the target note
  assert.deepEqual(z.noten.map((x) => x.vel), [64, 127, 119, 127]);
  assert.equal(z.laenge_beats, 4);
});

test('import on lowline: the lanes carry accent and slide, the velocity stays as written', () => {
  const z = midiNotenZuZelle(null, [{ beat: 0, laenge: 0.3, ton: 36, vel: 127 }, { beat: 0.25, laenge: 0.1, ton: 38, vel: 90 }], { profil: LOW, neueId: id });
  assert.equal(wertBei(z, 25, 0), 1);
  assert.equal(wertBei(z, 26, 0), 0);
  assert.equal(wertBei(z, 26, 0.25), 1, 'the lock sits on the target note, like on rawline');
  assert.deepEqual(z.noten.map((x) => x.vel), [127, 90]);
  assert.ok(bahn(z, 27), 'all six lanes of lowline have a point on every note');
});

test('import: the step rate of an existing cell is the grid; the cell keeps its length, its fields and other lanes; old lanes and rolls are replaced', () => {
  const alt = zelle4({ schritt: 0.5, laenge_beats: 8, name: 'keep', farbe: 7, richtung: 'bwd' });
  alt.noten.forEach((x, i) => { x.beat = i * 0.5; x.schleife = 2; });
  alt.huellkurven.forEach((h) => h.punkte.forEach((q, i) => { q.beat = i * 0.5; q.wert = 1; }));
  alt.huellkurven.push({ ziel: 'geraet.k3', punkte: [{ beat: 0, wert: 0.5, form: 'sprung' }] });
  const z = midiNotenZuZelle(alt, [{ beat: 0.3, laenge: 0.2, ton: 41, vel: 100 }, { beat: 1.2, laenge: 0.2, ton: 43, vel: 100 }], { profil: RAW, neueId: id });
  assert.deepEqual(z.noten.map((x) => x.beat), [0.5, 1]);
  assert.equal(z.laenge_beats, 8);
  assert.equal(z.schritt, 0.5);
  assert.equal(z.name, 'keep');
  assert.equal(z.richtung, 'bwd');
  assert.ok(z.noten.every((x) => x.schleife === undefined));
  assert.equal(wertBei(z, 25, 0.5), 0);
  assert.equal(wertBei(z, 26, 1), 0);
  assert.equal(bahn(z, 25).punkte.length, 2);
  assert.equal(wertBei(z, 3, 0), 0.5);
});

test('import: one note per step (the first stays); notes beyond an existing cell are dropped; a new cell grows by whole bars up to 32 beats', () => {
  const doppelt = midiNotenZuZelle(null, [M(0, 36), M(0.02, 40)], { profil: RAW, neueId: id });
  assert.deepEqual(doppelt.noten.map((x) => x.ton), [36]);
  const lang = midiNotenZuZelle(null, [M(0, 36), M(5, 40)], { profil: RAW, neueId: id });
  assert.equal(lang.laenge_beats, 8);
  const sehrLang = midiNotenZuZelle(null, [M(0, 36), M(40, 40)], { profil: RAW, neueId: id });
  assert.equal(sehrLang.laenge_beats, 32);
  assert.equal(sehrLang.noten.length, 1);
  const kurz = midiNotenZuZelle(basis(), [M(0, 36), M(5, 40)], { profil: RAW, neueId: id });
  assert.equal(kurz.noten.length, 1);
});

test('round trip: notes, accents and slides survive cell -> file -> cell', () => {
  const z0 = zelle4();
  const d = leseSmf(zelleZuSmf(z0, RAW, { titel: 'A', tempo_bpm: 120, taktart: [4, 4] }));
  const z1 = midiNotenZuZelle(basis(), smfZuMidiNoten(d).noten, { profil: RAW, neueId: id });
  assert.deepEqual(z1.noten.map((x) => [x.beat, x.ton]), z0.noten.map((x) => [x.beat, x.ton]));
  for (const k of [25, 26]) for (const n of z0.noten) assert.equal(wertBei(z1, k, n.beat), wertBei(z0, k, n.beat), `k${k} at ${n.beat}`);
  assert.deepEqual(z1.noten.map((x) => x.vel), [100, 127, 100, 100]);
});

test('round trip at another step rate (1/8 and 1/16t)', () => {
  for (const sb of [0.5, 1 / 6]) {
    const z0 = zelle4({ schritt: sb, laenge_beats: sb * 8 });
    z0.noten.forEach((x, i) => { x.beat = i * sb; x.laenge = sb / 2; });
    z0.huellkurven.forEach((h) => h.punkte.forEach((q, i) => { q.beat = i * sb; }));
    const d = leseSmf(zelleZuSmf(z0, RAW, { titel: 'A', tempo_bpm: 120, taktart: [4, 4] }));
    const z1 = midiNotenZuZelle(basis({ schritt: sb, laenge_beats: sb * 8 }), smfZuMidiNoten(d).noten, { profil: RAW, neueId: id });
    assert.deepEqual(z1.noten.map((x) => x.ton), [36, 38, 40, 43], String(sb));
    assert.deepEqual(z1.noten.map((x) => Math.round(x.beat / sb)), [0, 1, 2, 3], String(sb));
    assert.deepEqual(z1.noten.map((x) => wertBei(z1, 25, x.beat)), [0, 1, 0, 0], String(sb));
    assert.deepEqual(z1.noten.map((x) => wertBei(z1, 26, x.beat)), [0, 0, 1, 0], String(sb));
  }
});

test('command maschine_midi_herein: writes the cell (valid project, one command), refuses other tracks, bad notes and a missing field', () => {
  const noten = [{ beat: 0, laenge: 0.2, ton: 36, vel: 127 }, M(0.25, 38)];
  const q = neu();
  const r = lauf(q, { befehl: 'maschine_midi_herein', spur_id: spur1(q).id, slot: 2, noten });
  const z = zelleVon(r, 2);
  assert.deepEqual(z.noten.map((x) => x.ton), [36, 38]);
  assert.equal(wertBei(z, 25, 0), 1);
  assert.ok('projekt' in pruefeProjekt(kopie(r)));
  assert.equal(MASCHINE_LABEL.maschine_midi_herein, 'Pattern from MIDI');
  const schlecht = [{ beat: 0, laenge: 1, ton: 200, vel: 100 }];
  assert.equal(fehler(q, { befehl: 'maschine_midi_herein', spur_id: spur1(q).id, slot: 2, noten: schlecht }).grund, 'argument_ungueltig');
  assert.equal(fehler(q, { befehl: 'maschine_midi_herein', spur_id: spur1(q).id, slot: 2, noten: [] }).grund, 'argument_ungueltig');
  assert.equal(fehler(q, { befehl: 'maschine_midi_herein', spur_id: spur1(q).id, slot: 99, noten }).grund, 'argument_ungueltig');
  assert.equal(fehler(q, { befehl: 'maschine_midi_herein', spur_id: spur1(q).id, slot: 2, noten, x: 1 }).grund, 'argument_unbekannt');
  const rb = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  assert.equal(fehler(rb, { befehl: 'maschine_midi_herein', spur_id: spur1(rb).id, slot: 1, noten }).grund, 'argument_ungueltig');
});

// --- the routes -------------------------------------------------------------------------------------------------------------------------------

async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/lowline-stimme.json', import.meta.url), path.join(bk, 'rawline-stimme.json'));
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000 };
  const ctx = { ...z.ctx, sende(a, f) { const i = ++kern.id; kern.gesendet.push({ id: i, adresse: a, felder: { ...f } }); return i; },
    async warteQuittung(i) { return kern.status(kern.gesendet.find((g) => g.id === i)); }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const roh = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  for (const n of ['neu', 'zelle', 'midiHinaus', 'midiHerein']) {
    const orig = roh[n].bind(roh);
    roh[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  return { ...z, bereich: roh };
}
const f = (a) => a.j.fehler;

test('routes: out writes a .mid into the project folder, in reads it back (name or absolute path or base64), one undo step, labels', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rawline' }, 'andreas')).code, 200);
  const quelle = zelle4({ name: 'Acid A' }); delete quelle.id; quelle.noten.forEach((x) => delete x.id);
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: quelle }, 'andreas')).code, 200);
  const a = await z.bereich.midiHinaus({ platz: 1, spur: 1, slot: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.noten, 4);
  assert.match(a.j.datei, /\.mid$/);
  assert.ok(!a.j.datei.includes('/'));
  const voll = path.join(z.ordner ?? z.zugang.offen().ordner, a.j.ordner, a.j.datei);
  assert.ok(fs.existsSync(voll), voll);
  assert.equal(leseSmf(fs.readFileSync(voll)).teile[0].noten.length, 4);
  const vor = (await z.s.verlaufListe()).j.length;
  const b = await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 2, datei: a.j.datei }, 'andreas');
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.deepEqual([b.j.zellen[0].spur, b.j.zellen[0].slot], [1, 2]);
  const z2 = b.j.zellen[0].zelle;
  assert.deepEqual(z2.noten.map((x) => x.ton), [36, 38, 40, 43]);
  assert.deepEqual(z2.noten.map((x) => wertBei(z2, 25, x.beat)), [0, 1, 0, 0]);
  assert.deepEqual(z2.noten.map((x) => wertBei(z2, 26, x.beat)), [0, 0, 1, 0]);
  const liste = (await z.s.verlaufListe()).j;
  assert.deepEqual(liste.slice(vor).map((x) => x.label), ['Pattern from MIDI']);
  const c = await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 3, daten_b64: fs.readFileSync(voll).toString('base64') }, 'andreas');
  assert.equal(c.code, 200, JSON.stringify(c.j));
  assert.equal(c.j.zellen[0].zelle.noten.length, 4);
  const d = await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 4, datei: voll }, 'andreas');
  assert.equal(d.code, 200, JSON.stringify(d.j));
});

test('routes: refusals (empty slot, missing file, bad name, both sources, unknown field, not a MIDI file, other track kind)', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'rawline' }, 'andreas');
  assert.equal(f(await z.bereich.midiHinaus({ platz: 1, spur: 1, slot: 5 }, 'andreas')), 'muster_leer');
  assert.equal(f(await z.bereich.midiHinaus({ platz: 1, spur: 1, slot: 5, x: 1 }, 'andreas')), 'argument_unbekannt');
  assert.equal(f(await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 1, datei: 'gibt-es-nicht.mid' }, 'andreas')), 'midi_datei_fehlt');
  assert.equal(f(await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 1, datei: '../x.mid' }, 'andreas')), 'argument_ungueltig');
  assert.equal(f(await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 1 }, 'andreas')), 'argument_ungueltig');
  assert.equal(f(await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 1, datei: 'a.mid', daten_b64: 'AAAA' }, 'andreas')), 'argument_ungueltig');
  const kaputt = Buffer.from('not midi at all').toString('base64');
  assert.equal(f(await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 1, daten_b64: kaputt }, 'andreas')), 'smf_kein_smf');
  await z.bereich.neu({ platz: 2, typ: 'rb338' }, 'andreas');
  const echt = Buffer.from(zelleZuSmf(zelle4(), RAW, { titel: 'A', tempo_bpm: 120, taktart: [4, 4] })).toString('base64');
  assert.equal(f(await z.bereich.midiHerein({ platz: 2, spur: 1, slot: 1, daten_b64: echt }, 'andreas')), 'argument_ungueltig');
});

test('routes: chord notes and notes past the cell are dropped on import and the answer says how many', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'rawline' }, 'andreas');
  const quelle = zelle4({ name: 'Acid A', laenge_beats: 4 });
  quelle.noten.push({ id: 'q9', beat: 0, laenge: 0.125, ton: 48, vel: 100 });   // a chord note on step 0
  quelle.noten.push({ id: 'q8', beat: 3.5, laenge: 0.125, ton: 50, vel: 100 });
  const bytes = Buffer.from(zelleZuSmf(quelle, RAW, { titel: 'A', tempo_bpm: 120, taktart: [4, 4] })).toString('base64');
  await z.bereich.zelle({ platz: 1, spur: 1, slot: 2, zelle: { name: 'kurz', farbe: 1, art: 'midi', laenge_beats: 2, noten: [{ beat: 0, laenge: 0.1, ton: 36,
    vel: 100 }] } }, 'andreas');
  const b = await z.bereich.midiHerein({ platz: 1, spur: 1, slot: 2, daten_b64: bytes }, 'andreas');
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.equal(b.j.zellen[0].zelle.noten.length, 4);
  assert.ok(Array.isArray(b.j.hinweise) && b.j.hinweise.some((h) => /^2 of 6 note/.test(h)), JSON.stringify(b.j.hinweise));
});
