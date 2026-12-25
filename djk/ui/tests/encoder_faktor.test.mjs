// Encoder sensitivity per controller place (INTERFACES 7.2 "faktor"): the lc3 catalogue value (3), the Launchkey (none), the place override
// (geraete.json encoder_faktor, POST /geraete/controller) and the learn tables that carry "faktor" on the knobs of the place.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LernSpeicher } from '../areas/learn/store.ts';
import { faktorFuerPlatz, platzEndlos, platzFaktor } from '../areas/learn/faktor.ts';
import { KATALOG } from '../areas/controller/catalog.ts';
import { setzeController } from '../areas/devices/change.ts';
import { pruefeKonfig, standard } from '../areas/devices/store.ts';

const ordner = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-faktor-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const LC3 = 'Midi-Bridge:LC3 1: LC3 MIDI 1 (capture)';
const LK = 'Midi-Bridge:Launchkey Mini MK4 25 MIDI 1: Launchkey Mini MK4 25 MIDI 1 (capture)';
const konfig = (lc3, lk) => { const k = standard(); k.midi.port = lc3; k.controller = [{ platz: 2, port: lk }]; return k; };
const einträge = (d, platz) => JSON.parse(fs.readFileSync(path.join(d, platz === 1 ? 'lernen.json' : `lernen-${platz}.json`), 'utf8')).eintraege;
const quelle = (k) => (platz) => faktorFuerPlatz(k, platz);

test('faktor: the catalogue marks the lc3 encoders endless (factor 1) and the Launchkey, which borrows its presets but is not endless, not', () => {
  assert.equal(KATALOG.find((g) => g.id === 'lc3').endlos, true);
  assert.equal(KATALOG.find((g) => g.id === 'launchkey-mini-mk4').endlos, undefined);
  const k = konfig(LC3, LK);
  assert.deepEqual([platzEndlos(k, 1), platzFaktor(k, 1)], [true, 1]);
  assert.deepEqual([platzEndlos(k, 2), platzFaktor(k, 2)], [false, 1]);
});

test('faktor: an lc3 place writes endlos (no faktor at 1) on an encoder entry, a Launchkey place writes nothing', (t) => {
  const d = ordner(t), k = konfig(LC3, LK);
  const s = new LernSpeicher(d);
  s.setzeFaktor(quelle(k));
  s.zuordne({ pfad: 'deck/1/fader', kanal: 1, nr: 13, platz: 1 });   // Enc 1 of the lc3
  s.zuordne({ pfad: 'deck/2/fader', kanal: 1, nr: 21, platz: 2 });   // Knob 1 of the Launchkey
  assert.deepEqual(einträge(d, 1), [{ nachricht: { typ: 'cc', kanal: 1, nr: 13 }, ziel: 'deck/1/fader', art: 'absolut', endlos: true }]);
  assert.deepEqual(einträge(d, 2), [{ nachricht: { typ: 'cc', kanal: 1, nr: 21 }, ziel: 'deck/2/fader', art: 'absolut' }]);
});

test('faktor: an lc3 place marks a stream graph knob by its alias (erz/<n>/bk/<k>, what the follow writes) endless, other erz aliases not', (t) => {
  const d = ordner(t), k = konfig(LC3, LK);
  const s = new LernSpeicher(d);
  s.setzeFaktor(quelle(k));
  const f = faktorFuerPlatz(k, 1);
  assert.deepEqual(f({ nachricht: { typ: 'cc', kanal: 0, nr: 13 }, ziel: 'erz/2/bk/6', art: 'absolut' }), { endlos: true });
  assert.deepEqual(f({ nachricht: { typ: 'cc', kanal: 0, nr: 14 }, ziel: 'erz/2/fader', art: 'absolut' }), {});
});

test('faktor: no endlos or faktor on a button, a switch or deck action, and not on a CC that is no knob of the model', (t) => {
  const d = ordner(t), k = konfig(LC3, LK);
  const s = new LernSpeicher(d);
  s.setzeFaktor(quelle(k));
  s.zuordne({ pfad: 'deck/1/pfl', kanal: 1, nr: 37, platz: 1, art: 'taste' });   // Btn 2
  s.zuordne({ pfad: 'deck/1/play', kanal: 1, nr: 38, platz: 1, art: 'taste' });
  s.zuordne({ pfad: 'deck/3/fader', kanal: 1, nr: 99, platz: 1 });                // not an encoder of the lc3
  assert.ok(einträge(d, 1).every((e) => !('faktor' in e) && !('endlos' in e)), JSON.stringify(einträge(d, 1)));
});

test('faktor: the place value adds faktor (lc3 to 1.5 with endlos, Launchkey to 2 without) and null gives the default 1 back', (t) => {
  let k = konfig(LC3, LK);
  k = setzeController(k, 'andreas', { platz: 1, encoder_faktor: 1.5 });
  k = setzeController(k, 'andreas', { platz: 2, encoder_faktor: 2 });
  pruefeKonfig(k);   // the file stays valid
  assert.equal(platzFaktor(k, 1), 1.5);
  assert.equal(platzFaktor(k, 2), 2);
  const d = ordner(t), s = new LernSpeicher(d);
  s.setzeFaktor(quelle(k));
  s.zuordne({ pfad: 'deck/1/fader', kanal: 1, nr: 13, platz: 1 });
  s.zuordne({ pfad: 'deck/2/fader', kanal: 1, nr: 21, platz: 2 });
  assert.deepEqual([einträge(d, 1)[0].endlos, einträge(d, 1)[0].faktor], [true, 1.5]);
  assert.deepEqual([einträge(d, 2)[0].endlos, einträge(d, 2)[0].faktor], [undefined, 2]);
  k = setzeController(k, 'andreas', { platz: 1, encoder_faktor: null });
  k = setzeController(k, 'andreas', { platz: 2, encoder_faktor: null });
  assert.equal(platzFaktor(k, 1), 1);
  assert.equal(platzFaktor(k, 2), 1);
});

test('faktor: setting a place value rewrites the table (faktorenAnwenden) and answers the changed places; an unchanged table is not written', (t) => {
  const d = ordner(t);
  let k = konfig(LC3, LK);
  const s = new LernSpeicher(d);
  let aktuell = k;
  s.setzeFaktor((platz) => faktorFuerPlatz(aktuell, platz));
  s.zuordne({ pfad: 'deck/1/fader', kanal: 1, nr: 13, platz: 1 });
  s.zuordne({ pfad: 'deck/2/fader', kanal: 1, nr: 21, platz: 2 });
  assert.deepEqual(s.faktorenAnwenden(), []);
  aktuell = k = setzeController(k, 'andreas', { platz: 1, encoder_faktor: 3 });
  assert.deepEqual(s.faktorenAnwenden(), [1]);
  assert.deepEqual([einträge(d, 1)[0].endlos, einträge(d, 1)[0].faktor], [true, 3]);
  aktuell = k = setzeController(k, 'andreas', { platz: 1, encoder_faktor: null });
  assert.deepEqual(s.faktorenAnwenden(), [1]);
  assert.ok(!('faktor' in einträge(d, 1)[0]) && einträge(d, 1)[0].endlos === true);
  aktuell = k = setzeController(k, 'andreas', { platz: 2, encoder_faktor: 4 });
  assert.deepEqual(s.faktorenAnwenden(), [2]);
  assert.equal(einträge(d, 2)[0].faktor, 4);
});

test('faktor: the route body is checked: 0.25..8 or null, alone, on a place that holds a device', () => {
  const k = konfig(LC3, LK);
  for (const v of [0.2, 8.5, 0, '3', true]) assert.throws(() => setzeController(k, 'andreas', { platz: 1, encoder_faktor: v }), /encoder_faktor/);
  assert.throws(() => setzeController(k, 'andreas', { encoder_faktor: 2 }), /platz/);
  assert.throws(() => setzeController(k, 'andreas', { platz: 1, encoder_faktor: 2, folgen: true }), /on its own/);
  assert.throws(() => setzeController(k, 'andreas', { platz: 5, encoder_faktor: 2 }), /no device/);
  assert.equal(setzeController(k, 'andreas', { platz: 1, encoder_faktor: 0.25 }).midi.encoder_faktor, 0.25);
  assert.equal(setzeController(k, 'andreas', { platz: 2, encoder_faktor: 8 }).controller[0].encoder_faktor, 8);
});

// The core takes "endlos" and "faktor" on a control row only; one such field on a page target refuses the whole table of the place.
test('faktor: a page target of the server (the morph fader, a behaviour knob) gets no endlos and no faktor', () => {
  const f = faktorFuerPlatz(konfig(LC3, LK), 1);
  for (const ziel of ['modul/desk/morph', 'modul/strudel/verhalten/kopplung']) {
    assert.deepEqual(f({ nachricht: { typ: 'cc', kanal: 0, nr: 13 }, ziel, art: 'absolut' }), {}, ziel);
  }
});
