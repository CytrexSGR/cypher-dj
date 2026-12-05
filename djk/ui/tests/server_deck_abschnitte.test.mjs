// GET /deck/abschnitte against the core stand-in and a temp content store (track structure task 3).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang } from '../inhalt/access.ts';
import { lageAbschnitt } from '../abschnitte.ts';
import { TMP, NIGHTSHIFT, postJson, geladenesDeck, warte } from './server_test_help.mjs';

const STORE = fs.mkdtempSync(path.join(TMP, 'djk-inhalt-'));
process.env.CYPHERDJ_INHALT = STORE;   // before any server is built: the page server reads the store folder from here
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const SHA = NIGHTSHIFT + 'ab'.repeat(24);
const FPB = 22500;   // 128 bpm at 48 kHz
const zugang = () => new InhaltZugang({ ablage: new InhaltAblage({ ordner: STORE }) });
const e = (name, von, bis) => ({ name, von_s: von * 60 / 128, bis_s: bis * 60 / 128, von_viertel: von, bis_viertel: bis });
const SCHICHT = [e('intro', 0, 32), e('voll', 32, 96), e('break', 96, 112), e('voll', 112, 176), e('break', 176, 208), e('drop', 208, 272), e('outro', 272, 304)];
const umschlag = (eintraege) => ({ format: 'cypherdj-inhalt/1', art: 'abschnitte', quelle_sha: SHA, ara: false, erzeuger: { name: 'werkstatt.abschnitte', version: '3' },
  grad: 'erkannt', erzeugt: '2026-12-05T10:00:00Z', eintraege });
const hole = async (url, deck = 1) => (await fetch(`${url}/deck/abschnitte?deck=${deck}`)).json();
const loeschen = () => fs.rmSync(path.join(STORE, SHA.slice(0, 2)), { recursive: true, force: true });

test('/deck/abschnitte: sections and suggestions of the loaded version; the grid offset moves deck beats, never frames', async (t) => {
  t.after(loeschen);
  await zugang().schreibeErkannt(umschlag(SCHICHT));
  const { url } = await geladenesDeck(t);
  const r = await hole(url);
  assert.equal(r.material_id, NIGHTSHIFT);
  assert.equal(r.fassung, 1);
  assert.match(r.stand, /^[0-9.]+\|0$/);
  assert.deepEqual(r.abschnitte.map((x) => x.name), ['intro', 'voll', 'break', 'voll', 'break', 'drop', 'outro']);
  assert.equal(r.abschnitte[1].von_frame, 32 * FPB);   // esf of the fixture is 0
  assert.equal(r.abschnitte[1].von_quell_beat, 32);
  assert.deepEqual(r.vorschlaege.map((x) => x.name), ['mix in', 'drop', 'outro', 'break']);
  assert.equal(r.vorschlaege[0].quell_beat, 32);
  assert.ok(!('farbe' in r.abschnitte[1]), 'voll draws no band');
  assert.equal((await postJson(url, '/deck/raster', { deck: 1, versatz_frames: FPB })).code, 200);
  const s = await hole(url);
  assert.equal(s.abschnitte[1].von_frame, r.abschnitte[1].von_frame);
  assert.equal(s.abschnitte[1].von_quell_beat, 31);
  assert.equal(s.abschnitte[0].von_quell_beat, -1);
  assert.equal(s.vorschlaege[0].quell_beat, 31);
});

test('/deck/abschnitte: a set cue next to a suggestion marks it as there', async (t) => {
  t.after(loeschen);
  await zugang().schreibeErkannt(umschlag(SCHICHT));
  const { url } = await geladenesDeck(t);
  assert.equal((await postJson(url, '/deck/hotcue', { deck: 1, nr: 2, aktion: 'setzen', quell_beat: 32.5, raster: 0 })).code, 200);
  const r = await hole(url);
  assert.equal(r.vorschlaege.find((x) => x.name === 'mix in' && x.quell_beat === 32).da, true);
  assert.equal(r.vorschlaege.find((x) => x.name === 'outro').da, false);
});

test('/deck/abschnitte: no layer, no entries or an empty deck answer {}', async (t) => {
  const { url, log } = await geladenesDeck(t);
  assert.deepEqual(await hole(url), {}, 'no layer');
  await zugang().schreibeErkannt({ ...umschlag([]), grad: 'initial' });
  t.after(loeschen);
  assert.deepEqual(await hole(url), {}, 'empty layer');
  assert.deepEqual(await hole(url, 2), {}, 'empty deck');
  assert.deepEqual(await hole(url, 7), {}, 'no such deck');
  assert.ok(!log.some((z) => z.typ === 'abschnitte_unlesbar'), 'a missing layer is the normal case: no log line');
});

test('/deck/abschnitte: a correction piece of the overlay changes the answer (merged view) and the stand', async (t) => {
  t.after(loeschen);
  const z = zugang();
  await z.schreibeErkannt(umschlag(SCHICHT));
  const { url } = await geladenesDeck(t);
  const vorher = await hole(url);
  await warte(20);
  await z.schreibeKorrektur(SHA, 'abschnitte', { bereich: [176 * 60 / 128, 176 * 60 / 128 + 0.01], grad: 'justiert', von: 'test', eintraege: [e('unbekannt', 176, 208)] });
  const nachher = await hole(url);
  assert.equal(nachher.abschnitte[4].name, 'unbekannt');
  assert.ok(!('farbe' in nachher.abschnitte[4]));
  assert.equal(nachher.abschnitte[4].grad, 'justiert');
  assert.notEqual(nachher.stand, vorher.stand);
  assert.match(nachher.stand, /\|[1-9][0-9.]*$/);
  assert.ok(!nachher.vorschlaege.some((x) => x.quell_beat === 176), 'the renamed break is no longer suggested');
});

test('/deck/abschnitte: a malformed layer answers 409 abschnitte_unlesbar (not {}) with one log line, never 500', async (t) => {
  t.after(loeschen);
  const dir = path.join(STORE, SHA.slice(0, 2), SHA);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'abschnitte.json'), '{"format": "cypherdj-inhalt/1", "art": ');
  const { url, log } = await geladenesDeck(t);
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${url}/deck/abschnitte?deck=1`);
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { fehler: 'abschnitte_unlesbar', text: 'the sections store of the track on deck 1 is unreadable: nothing was changed' });
  }
  const zeilen = log.filter((z) => z.typ === 'abschnitte_unlesbar');
  assert.equal(zeilen.length, 1, 'one line per material');
  assert.equal(zeilen[0].material_id, NIGHTSHIFT);
  const lage = (await (await fetch(`${url}/lage`)).json()).decks[0];
  assert.ok(!('abschnitt' in lage), 'lage stays without the key');
});

test('/lage: a deck with a layer carries the section it stands in; a deck without a layer has no abschnitt key', async (t) => {
  const { url, o } = await geladenesDeck(t);
  const lage = async () => (await (await fetch(`${url}/lage`)).json()).decks[0];
  assert.ok(!('abschnitt' in await lage()), 'no layer: no key');
  t.after(loeschen);
  await zugang().schreibeErkannt(umschlag(SCHICHT));
  o.kern.sende('/k/deck/start', { id: 902, quelle: 'andreas', plan: '', gruppe: '', hoerschein: '', deck: 1,
    ab_beat: Math.ceil(o.kern.uhr.beat) + 1, quell_beat: 100, politik: 1 });
  for (let i = 0; i < 100 && !(o.stand.decks['1']?.status === 2); i++) await warte(20);
  const d = await lage();
  assert.ok(d.abschnitt, JSON.stringify(d));
  const sicht = (await hole(url)).abschnitte;
  assert.deepEqual(d.abschnitt, lageAbschnitt(sicht, d.quell_beat));
  assert.equal(d.abschnitt.name, 'break');
  assert.equal(d.abschnitt.danach, 'voll');
});
