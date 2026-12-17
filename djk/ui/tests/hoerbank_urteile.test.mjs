// Hoerbank verdict store and the hiding of discarded presets in the lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HoerbankUrteile, klangHash } from '../presets/hoerbank_urteile.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { PresetFehler } from '../presets/model.ts';

const ID = 'nutzer:rb338/acid-one';
const K = 'a'.repeat(64);
function ordner(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-urteile-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('a verdict is stored per preset id with note, time and sound hash, and survives a reopen', (t) => {
  const d = ordner(t);
  let jetzt = new Date('2026-12-01T10:00:00Z');
  const u = new HoerbankUrteile(d, { jetzt: () => jetzt });
  const e = u.setze(ID, K, 'behalten', '  fat low end  ');
  assert.deepEqual(e, { urteil: 'behalten', notiz: 'fat low end', wann: '2026-12-01T10:00:00.000Z', klang_hash: K });
  const roh = JSON.parse(fs.readFileSync(path.join(d, 'hoerbank.json'), 'utf8'));
  assert.deepEqual(Object.keys(roh), [ID]);
  assert.deepEqual(new HoerbankUrteile(d).aktuell(ID, K), e);
  jetzt = new Date('2026-12-02T10:00:00Z');
  u.setze(ID, K, 'ueberarbeiten', '');
  assert.equal(new HoerbankUrteile(d).roh(ID).urteil, 'ueberarbeiten');
});

test('a changed sound hash makes the verdict old: the preset counts as unheard again, the old entry stays readable', (t) => {
  const u = new HoerbankUrteile(ordner(t));
  u.setze(ID, K, 'verwerfen', 'thin');
  assert.equal(u.aktuell(ID, K).urteil, 'verwerfen');
  assert.equal(u.aktuell(ID, 'b'.repeat(64)), null);
  assert.equal(u.verborgen(ID, K), true);
  assert.equal(u.verborgen(ID, 'b'.repeat(64)), false, 'a discard of the old sound hides nothing of the changed sound');
  assert.equal(u.roh(ID).notiz, 'thin');
});

test('bad input is refused and nothing is written', (t) => {
  const d = ordner(t);
  const u = new HoerbankUrteile(d);
  assert.throws(() => u.setze('../x', K, 'behalten', ''), (e) => e instanceof PresetFehler && e.fehler === 'preset_id_ungueltig');
  assert.throws(() => u.setze(ID, K, 'gut', ''), (e) => e instanceof PresetFehler && e.fehler === 'urteil_ungueltig');
  assert.throws(() => u.setze(ID, K, 'behalten', 'x'.repeat(501)), (e) => e instanceof PresetFehler && e.fehler === 'notiz_ungueltig');
  assert.equal(fs.existsSync(path.join(d, 'hoerbank.json')), false);
});

test('a damaged file is reported, never overwritten; a foreign or damaged entry is skipped', (t) => {
  const d = ordner(t);
  fs.writeFileSync(path.join(d, 'hoerbank.json'), '{nope');
  const u = new HoerbankUrteile(d);
  assert.throws(() => u.roh(ID), (e) => e instanceof PresetFehler && e.fehler === 'hoerbank_kaputt');
  assert.throws(() => u.setze(ID, K, 'behalten', ''), (e) => e instanceof PresetFehler && e.fehler === 'hoerbank_kaputt');
  assert.equal(fs.readFileSync(path.join(d, 'hoerbank.json'), 'utf8'), '{nope');
  fs.writeFileSync(path.join(d, 'hoerbank.json'), JSON.stringify({ [ID]: { urteil: 'behalten', klang_hash: K }, 'kein id': { urteil: 'behalten' }, 'nutzer:hall/x': { urteil: 'bad' } }));
  const v = new HoerbankUrteile(d);
  assert.deepEqual(v.alle().map((z) => z.id), [ID]);
});

test('alle() filters by time, verdict and note, and flags old verdicts', (t) => {
  const d = ordner(t);
  let n = 0;
  const u = new HoerbankUrteile(d, { jetzt: () => new Date(Date.UTC(2026, 11, 1, 10, n++)) });
  u.setze('nutzer:rb338/a', K, 'behalten', '');
  u.setze('nutzer:rb338/b', K, 'verwerfen', 'noisy');
  u.setze('nutzer:rb338/c', K, 'ueberarbeiten', 'detune less');
  assert.equal(u.alle().length, 3);
  assert.deepEqual(u.alle({ urteil: 'verwerfen' }).map((z) => z.id), ['nutzer:rb338/b']);
  assert.deepEqual(u.alle({ mit_notiz: true }).map((z) => z.id), ['nutzer:rb338/b', 'nutzer:rb338/c']);
  assert.deepEqual(u.alle({ mit_notiz: false }).map((z) => z.id), ['nutzer:rb338/a']);
  assert.deepEqual(u.alle({ seit: '2026-12-01T10:01:00.000Z' }).map((z) => z.id), ['nutzer:rb338/b', 'nutzer:rb338/c']);
  const z = u.alle({}, (id) => (id.endsWith('/c') ? 'x' : K));
  assert.deepEqual(z.map((x) => x.aktuell), [true, true, false]);
  assert.deepEqual(u.alle({ nur_aktuelle: true }, (id) => (id.endsWith('/c') ? 'x' : K)).map((x) => x.id), ['nutzer:rb338/a', 'nutzer:rb338/b']);
});

test('loesche() takes a verdict back; a second call finds nothing', (t) => {
  const u = new HoerbankUrteile(ordner(t));
  u.setze(ID, K, 'verwerfen', '');
  assert.equal(u.loesche(ID), true);
  assert.equal(u.loesche(ID), false);
  assert.equal(u.roh(ID), null);
});

test('a discarded preset is hidden from the store list, a factory preset only from the list and never from disk; verworfene lists it again', (t) => {
  const d = ordner(t);
  const werk = path.join(d, 'werk'), nutzer = path.join(d, 'nutzer');
  const speicher = new PresetSpeicher({ werk, nutzer });
  const u = new HoerbankUrteile(nutzer);
  speicher.verborgen = u.verborgen;
  const b = { art: 'bass', unterart: 'acid', charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text: 'A test sound.' };
  speicher.speichere({ name: 'Keep Me', geraet: 'rb338', werte: { cutoff: 900 }, beschreibung: b });
  speicher.speichere({ name: 'Drop Me', geraet: 'rb338', werte: { cutoff: 1200 }, beschreibung: b });
  fs.mkdirSync(path.join(werk, 'rb338'), { recursive: true });
  fs.copyFileSync(path.join(nutzer, 'rb338', 'drop-me.preset.json'), path.join(werk, 'rb338', 'factory-bass.preset.json'));
  assert.deepEqual(speicher.liste().map((e) => `${e.herkunft}:${e.slug}`).sort(), ['nutzer:drop-me', 'nutzer:keep-me', 'werk:factory-bass']);
  const klang = (h, s) => klangHash(speicher.lies(h, 'rb338', s));
  u.setze('nutzer:rb338/drop-me', klang('nutzer', 'drop-me'), 'verwerfen', 'bad');
  u.setze('werk:rb338/factory-bass', klang('werk', 'factory-bass'), 'verwerfen', 'bad');
  assert.deepEqual(speicher.liste().map((e) => e.slug), ['keep-me']);
  assert.deepEqual(speicher.liste({ verworfene: true }).map((e) => e.slug).sort(), ['drop-me', 'factory-bass', 'keep-me']);
  assert.ok(fs.existsSync(path.join(nutzer, 'rb338', 'drop-me.preset.json')), 'a discard never deletes');
  assert.ok(fs.existsSync(path.join(werk, 'rb338', 'factory-bass.preset.json')));
  u.loesche('nutzer:rb338/drop-me');
  assert.deepEqual(speicher.liste().map((e) => e.slug).sort(), ['drop-me', 'keep-me']);
  // a changed sound brings a discarded preset back
  speicher.speichere({ name: 'Drop Me', geraet: 'rb338', werte: { cutoff: 1300 }, beschreibung: b }, { ueberschreiben: true });
  assert.ok(speicher.liste().some((e) => e.slug === 'drop-me'));
  speicher.speichere({ name: 'Drop Me', geraet: 'rb338', werte: { cutoff: 1200 }, beschreibung: b }, { ueberschreiben: true });
  u.setze('nutzer:rb338/drop-me', klang('nutzer', 'drop-me'), 'verwerfen', '');
  speicher.speichere({ name: 'Drop Me', geraet: 'rb338', werte: { cutoff: 1400 }, beschreibung: b }, { ueberschreiben: true });
  assert.ok(speicher.liste().some((e) => e.slug === 'drop-me'), 'a verdict on the old sound hides nothing of the new sound');
});

test('a damaged ratings file never turns the preset lists into damaged rows: nothing is hidden, nothing is overwritten', (t) => {
  const d = ordner(t);
  const werk = path.join(d, 'werk'), nutzer = path.join(d, 'nutzer');
  const speicher = new PresetSpeicher({ werk, nutzer });
  const u = new HoerbankUrteile(nutzer);
  speicher.verborgen = u.verborgen;
  const b = { art: 'bass', unterart: 'acid', charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text: 'A test sound.' };
  speicher.speichere({ name: 'Keep Me', geraet: 'rb338', werte: { cutoff: 900 }, beschreibung: b });
  fs.writeFileSync(path.join(nutzer, 'hoerbank.json'), '{ broken');
  const l = speicher.liste();
  assert.deepEqual(l.map((e) => [e.slug, e.fehler]), [['keep-me', undefined]]);
  assert.equal(fs.readFileSync(path.join(nutzer, 'hoerbank.json'), 'utf8'), '{ broken');
});
