// Tempo map task 9: the playback carries the map (head key `tempo_karte`), the start sets the master to the map's tempo at the start beat,
// a map change reloads the playback and sends no tempo ramp, an undo that changes the map while a deck plays is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { uebersetze } from '../project/playback.ts';
import { tempoKopf } from '../project/tempo_playback.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { ohneNoten, midiLage } from '../areas/proj/session_helpers.ts';
import { pruefKontext, warteBis } from './support/proj_context.mjs';
import { tmpOrdner, specProjekt, kopie } from './support/project.mjs';

const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 8 }];
const opt = (extra = {}) => ({ nr: 1, audioOrdner: '/nonexistent', frames: () => 24000, ...extra });
const mitKarte = (p, karte = KARTE) => ({ ...kopie(p), tempo_karte: karte });
const punkt = (beat, bpm) => ({ befehl: 'tempo_punkt', beat, bpm });

function aufbau(t, o = {}) {
  const k = pruefKontext();
  const d = tmpOrdner(t, 'djk-t9-');
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30, ...o });
  t.after(() => b.sitzung.schliesse());
  return { k, b, s: b.sitzung, arr: path.join(d, 'arr') };
}
const n = (e, a) => e.k.an(a).length;
const lies = (arr, nr) => JSON.parse(fs.readFileSync(path.join(arr, `wiedergabe-${nr}.json`), 'utf8'));

test('tempoKopf: {} without a map, the base tempo and the points with one', () => {
  const p = specProjekt();
  assert.deepEqual(tempoKopf(p), {});
  assert.deepEqual(tempoKopf({ ...p, tempo_karte: [] }), {});
  assert.deepEqual(tempoKopf(mitKarte(p)), { tempo_karte: { basis_bpm: p.tempo_bpm, punkte: [[64, 140, 1], [96, 100, 8]] } });
  assert.deepEqual(tempoKopf({ ...mitKarte(p), live: true }), {}, 'never for the live container');
});

test('the playback of a project without a map is the old file: /1 and no key', () => {
  const w = uebersetze(specProjekt(), opt());
  assert.equal('tempo_karte' in w, false);
  assert.equal(JSON.stringify(w), JSON.stringify(uebersetze(kopie(specProjekt()), opt())));
});

test('with a map the head carries it and the format is at least /2', () => {
  const p = specProjekt();
  const alt = uebersetze(p, opt());
  const w = uebersetze(mitKarte(p), opt());
  assert.notEqual(w.format, 'cypherdj-arr/1', 'a map forces at least /2');
  assert.equal(alt.format, 'cypherdj-arr/1');
  assert.deepEqual(w.tempo_karte, { basis_bpm: p.tempo_bpm, punkte: [[64, 140, 1], [96, 100, 8]] });
  assert.deepEqual(w.spuren, alt.spuren, 'the tracks do not move');
});

test('start at beat 70 under a map sends the master ramp to 140, a start at 0 keeps the base tempo', async (t) => {
  const e = aufbau(t, { uhrStillMs: 100 });
  await e.s.neu('Eins', 'andreas');                       // base tempo 120
  await e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'map', befehle: [punkt(64, 140)] }, 'andreas');
  e.s.ereignis('/uhr', { beat: 2, bpm: 120 });
  e.k.leere();
  const r = e.s.transport({ aktion: 'start', beat: 70 }, 'andreas').catch((x) => x);
  assert.ok(await warteBis(() => n(e, '/k/tempo/rampe') > 0, 1000), 'ramp sent');
  assert.equal(e.k.an('/k/tempo/rampe')[0].felder.ziel_bpm, 140);
  await r;
  e.k.leere();
  const r0 = e.s.transport({ aktion: 'start', beat: 0 }, 'andreas').catch((x) => x);
  await warteBis(() => n(e, '/k/arr/start') > 0 || n(e, '/k/tempo/rampe') > 0, 500);
  assert.equal(n(e, '/k/tempo/rampe'), 0, 'master already at the base tempo of beat 0: no ramp');
  await r0;
});

test('a map change while playing reloads the playback and sends no tempo ramp; the file carries the map', async (t) => {
  const e = aufbau(t);
  await e.s.neu('Eins', 'andreas');
  await e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'map', befehle: [punkt(64, 140)] }, 'andreas');
  e.k.leere();
  await e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'map2', befehle: [punkt(96, 150)] }, 'andreas');
  assert.equal(n(e, '/k/arr/laden'), 1, 'the map change is a new playback');
  assert.equal(n(e, '/k/tempo/rampe'), 0, 'and no tempo ramp');
  const nr = e.k.an('/k/arr/laden')[0].felder.nr;
  assert.deepEqual(lies(e.arr, nr).tempo_karte.punkte, [[64, 140, 1], [96, 150, 1]]);
  e.k.leere();
  await e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'base', befehle: [{ befehl: 'tempo_setzen', bpm: 110 }] }, 'andreas');
  assert.equal(n(e, '/k/tempo/rampe'), 0, 'a base tempo change under a map: no ramp either');
  assert.equal(n(e, '/k/arr/laden'), 1, 'the base tempo is in the head: reload');
});

test('without a map a base tempo change still sends the ramp (unchanged)', async (t) => {
  const e = aufbau(t, { uhrStillMs: 100 });
  await e.s.neu('Eins', 'andreas');
  e.s.ereignis('/uhr', { beat: 2, bpm: 120 });
  e.k.leere();
  const r = e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'base', befehle: [{ befehl: 'tempo_setzen', bpm: 110 }] }, 'andreas').catch((x) => x);
  assert.ok(await warteBis(() => n(e, '/k/tempo/rampe') > 0, 1000));
  await r;
});

test('an undo that changes the map while a deck plays is refused with deck_laeuft', async (t) => {
  const e = aufbau(t);
  await e.s.neu('Eins', 'andreas');
  await e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'map', befehle: [punkt(64, 140)] }, 'andreas');
  e.s.lage.deckLaeuft = () => true;
  await assert.rejects(e.s.umkehr('undo', { rev: e.s.offen.projekt.rev }, 'andreas'), (x) => (x.grund ?? x.fehler) === 'deck_laeuft');
});

test('the hand view of a MIDI stage keeps the base tempo and says so under a map', () => {
  const m = { arp: { muster: 'auf', sync: true, rate: '1/8', oktaven: 1, gate: 0.5 } };
  const lage = midiLage(m, 120, [4, 4], undefined, true);
  assert.equal(lage.tempo_hinweis, 'at the base tempo; the tempo map changes it');
  assert.equal(lage.arp.schritt_ms, 250);
  assert.equal('tempo_hinweis' in midiLage(m, 120, [4, 4]), false);
  const p = mitKarte(specProjekt());
  p.spuren[0].midi = m;
  assert.equal(ohneNoten(p).spuren[0].midi.tempo_hinweis, 'at the base tempo; the tempo map changes it');
  const q = kopie(specProjekt()); q.spuren[0].midi = m;
  assert.equal('tempo_hinweis' in ohneNoten(q).spuren[0].midi, false);
});
