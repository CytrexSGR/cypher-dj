// FIND MIX task T6: the five routes of the mix round in the real server with the stand-in core, and one round per server (starting one round ends the other).
// Nothing is rendered by a real core here: the measuring may fail in the background, the places and their rows are known at start.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, bis } from './support/proj_stack.mjs';

const EQ = { befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'eq' };
const FADER = { befehl: 'spur_aendern', spur_id: 's2', fader_db: -3 };
const KANDIDATEN = [{ text: 'add an EQ', befehle: [EQ] }, { text: 'less fader', befehle: [FADER] }];

async function projekt(t) {
  const e = await stapel(t);
  const neu = await ruf(e.url, 'POST', '/proj/neu', { name: 'Mix' });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const a = await ruf(e.url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup',
    befehle: [{ befehl: 'spur_neu', art: 'audio', name: 'One' }, { befehl: 'spur_neu', art: 'audio', name: 'Two' }] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  return { ...e, rev: a.j.projekt.rev };
}

test('proj/mix: six routes in proj-ausgabe with their guards', async (t) => {
  const { o } = await stapel(t);
  const routen = o.routen().filter((r) => r.pfad.startsWith('/proj/mix/')).map((r) => [r.bereich, r.methode, r.pfad, r.schutz]);
  assert.deepEqual(routen.sort(), [
    ['proj-ausgabe', 'GET', '/proj/mix/runde', 'offen'],
    ['proj-ausgabe', 'POST', '/proj/mix/ende', 'fremdePost'],
    ['proj-ausgabe', 'POST', '/proj/mix/hoeren', 'fremdePost'],
    ['proj-ausgabe', 'POST', '/proj/mix/noten_vorschlag', 'fremdePost'],
    ['proj-ausgabe', 'POST', '/proj/mix/runde', 'fremdePost'],
    ['proj-ausgabe', 'POST', '/proj/mix/waehlen', 'fremdePost'],
  ]);
});

test('proj/mix: no round, no project, bad input', async (t) => {
  const { url } = await stapel(t);
  const g = await ruf(url, 'GET', '/proj/mix/runde');
  assert.deepEqual([g.code, g.j.fehler], [404, 'keine_runde']);
  for (const p of ['/proj/mix/hoeren', '/proj/mix/waehlen']) {
    const r = await ruf(url, 'POST', p, { platz: 'B' });
    assert.deepEqual([p, r.code, r.j.fehler], [p, 404, 'keine_runde']);
  }
  const leer = await ruf(url, 'POST', '/proj/mix/runde', { kandidaten: [] });
  assert.deepEqual([leer.code, leer.j.fehler], [400, 'kandidaten_leer']);
  const ohne = await ruf(url, 'POST', '/proj/mix/runde', { kandidaten: KANDIDATEN });
  assert.deepEqual([ohne.code, ohne.j.fehler], [409, 'kein_projekt']);
  const ende = await ruf(url, 'POST', '/proj/mix/ende', {});
  assert.deepEqual([ende.code, ende.j], [200, { ok: true }]);
});

test('proj/mix: start, state, hear B, pick, end; the project is never written', async (t) => {
  const { url, log, rev } = await projekt(t);
  const start = await ruf(url, 'POST', '/proj/mix/runde', { kandidaten: KANDIDATEN });
  assert.equal(start.code, 200, JSON.stringify(start.j));
  assert.equal(start.j.zustand, 'misst');
  assert.deepEqual(start.j.plaetze.map((p) => p.platz), ['A', 'B', 'C']);
  const lage = await ruf(url, 'GET', '/proj/mix/runde');
  assert.deepEqual([lage.code, lage.j.runde], [200, start.j.runde]);
  const vorher = anKern(log, '/k/regler').length + anKern(log, '/k/teil').length;
  const h = await ruf(url, 'POST', '/proj/mix/hoeren', { platz: 'B' });
  assert.equal(h.code, 200, JSON.stringify(h.j));
  assert.equal(h.j.aktiv, 'B');
  assert.ok(await bis(() => anKern(log, '/k/regler').length + anKern(log, '/k/teil').length > vorher), 'the stand-in received the rows of the switch');
  const w = await ruf(url, 'POST', '/proj/mix/waehlen', { platz: 'B' });
  assert.equal(w.code, 200, JSON.stringify(w.j));
  assert.deepEqual(w.j.befehle, [EQ]);
  assert.equal(w.j.rev, rev);
  const ende = await ruf(url, 'POST', '/proj/mix/ende', {});
  assert.deepEqual([ende.code, ende.j], [200, { ok: true }]);
  assert.equal((await ruf(url, 'GET', '/proj/mix/runde')).code, 404);
  assert.equal((await ruf(url, 'GET', '/proj/aktuell')).j.projekt.rev, rev, 'the project was not written');
});

test('proj/mix: one round per server, in both directions', async (t) => {
  const { url } = await projekt(t);
  assert.equal((await ruf(url, 'POST', '/proj/mix/runde', { kandidaten: KANDIDATEN })).code, 200);
  const k = await ruf(url, 'POST', '/proj/klang/runde', { spur_id: 's1' });
  assert.ok(k.code >= 400, 'a FIND SOUND start on an audio track is refused, but it ends the mix round first');
  let g;
  for (let i = 0; i < 100; i++) { g = await ruf(url, 'GET', '/proj/mix/runde'); if (g.code === 404) break; await new Promise((r) => setTimeout(r, 20)); }
  assert.deepEqual([g.code, g.j.fehler], [404, 'keine_runde']);
});

const N = (beat, ton, laenge = 0.5) => ({ beat, laenge, ton, vel: 100 });
test('proj/mix/noten_vorschlag: refusals, candidates as project commands that apply, nothing written', async (t) => {
  const { url } = await stapel(t);
  const vor = '/proj/mix/noten_vorschlag';
  const ohne = await ruf(url, 'POST', vor, { spur_id: 's1' });
  assert.deepEqual([ohne.code, ohne.j.fehler], [409, 'kein_projekt']);
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Noten' });
  const geraet = { art: 'intern' };
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle: [
    { befehl: 'tonart_setzen', grundton: 9, skala: 'minor' },
    { befehl: 'spur_neu', art: 'instrument', name: 'Lead', geraet }, { befehl: 'spur_neu', art: 'audio', name: 'Au' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'm', start_beat: 0, laenge_beats: 8,
      noten: [N(0, 57), N(1, 60), N(2, 64), N(3, 62), N(4, 57), N(5, 60), N(6, 64), N(7, 62)] }] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const rev = a.j.projekt.rev;
  for (const [k, e] of [[{}, 'argument_ungueltig'], [{ spur_id: 's1', arten: ['nein'] }, 'argument_ungueltig'], [{ spur_id: 's1', x: 1 }, 'argument_ungueltig'],
    [{ spur_id: 's9' }, 'spur_unbekannt'], [{ spur_id: 's2' }, 'keine_noten']]) {
    const r = await ruf(url, 'POST', vor, k);
    assert.equal(r.j.fehler, e, JSON.stringify([k, r.j]));
  }
  const r = await ruf(url, 'POST', vor, { spur_id: 's1' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const arten = r.j.kandidaten.map((x) => x.art);
  assert.ok(arten.includes('legato') && arten.includes('antwort'), arten.join());
  assert.ok(r.j.kandidaten.every((x) => x.text.length <= 80 && x.befehle.length >= 1));
  const nur = await ruf(url, 'POST', vor, { spur_id: 's1', arten: ['legato'] });
  assert.deepEqual(nur.j.kandidaten.map((x) => x.art), ['legato']);
  // the commands are valid project commands: they apply
  const ap = await ruf(url, 'POST', '/proj/aendern', { rev, label: 'try', befehle: nur.j.kandidaten[0].befehle });
  assert.equal(ap.code, 200, JSON.stringify(ap.j));
});

test('proj/mix/noten_vorschlag: groove file adds the move referenz; a path outside the allowed folders or a bad file is refused', async (t) => {
  const { url } = await stapel(t);
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Groove' });
  const geraet = { art: 'intern' };
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle: [
    { befehl: 'spur_neu', art: 'instrument', name: 'Bass', geraet },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'm', start_beat: 0, laenge_beats: 8,
      noten: [N(0, 33), N(1, 36), N(2, 40), N(3, 38), N(4, 33), N(5, 36), N(6, 40), N(7, 38)] }] });   // median 37 < 48: the bass role of the file
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const vor = '/proj/mix/noten_vorschlag';
  const dir = fs.mkdtempSync(path.join(os.homedir(), '.djk-test-groove-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ok = path.join(dir, 'fake-ref.json'), schlecht = path.join(dir, 'leer.json');
  fs.writeFileSync(ok, JSON.stringify({ schema: 1, bass: { noten: [
    { takt: 1, beat: 0, ton: 33, laenge: 0.75, versatz_ms: 0, vel: 120 }, { takt: 1, beat: 0.75, ton: 33, laenge: 0.25, versatz_ms: 10, vel: 70 },
    { takt: 1, beat: 2, ton: 36, laenge: 1.5, versatz_ms: 0, vel: 100 }] } }));
  fs.writeFileSync(schlecht, JSON.stringify({ schema: 1 }));
  const r = await ruf(url, 'POST', vor, { spur_id: 's1', groove: ok });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.kandidaten[0].art, 'referenz');
  assert.equal(r.j.kandidaten[0].text, 'Rhythm of fake-ref');
  assert.ok(!(await ruf(url, 'POST', vor, { spur_id: 's1' })).j.kandidaten.some((k) => k.art === 'referenz'));
  for (const g of ['/etc/passwd', schlecht, path.join(dir, 'fehlt.json'), 7]) {
    const x = await ruf(url, 'POST', vor, { spur_id: 's1', groove: g });
    assert.deepEqual([g, x.code, x.j.fehler], [g, 400, 'argument_ungueltig']);
  }
});
