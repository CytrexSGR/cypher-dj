// A preset that is a Surge state (DECISIONS.md D30): the state is a .fxp stored by its content next to the presets, the preset
// names it by its hash, the hash is part of the sound, and export and import carry the state with the preset.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { klangVon } from '../presets/vocabulary.ts';
import { bauen } from '../presets/register.ts';
import { HoerbankUrteile, klangHash } from '../presets/hoerbank_urteile.ts';
import { klangName, legeKlang, legeZustandAb, restoreKlang, zustandPfad } from '../presets/surge_state.ts';
import { surgeFxp, BESCHR_SURGE } from './support/surge_fxp.mjs';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
function speicherIn(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'presets-surge-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return { d, s: new PresetSpeicher({ nutzer: path.join(d, 'nutzer'), werk: path.join(d, 'werk') }) };
}
const sichere = (s, name, daten, extra = {}) => s.speichere({ name, geraet: 'surge', werte: {}, beschreibung: BESCHR_SURGE, ...extra }, { daten });
const fehler = (grund) => (e) => e.fehler === grund;

test('a Surge preset keeps its state in a file named by its content, and reads back exactly those bytes', (t) => {
  const { d, s } = speicherIn(t);
  const daten = surgeFxp({ cutoff: 1 });
  const r = sichere(s, 'Dark Bass', daten);
  assert.deepEqual(r.preset.zustand, { sha256: sha(daten) });
  assert.deepEqual(r.preset.werte, {});
  const datei = path.join(d, 'nutzer', 'surge', 'zustand', `${sha(daten)}.fxp`);
  assert.ok(fs.readFileSync(datei).equals(daten));
  const p = s.lies('nutzer', 'surge', 'dark-bass');
  assert.equal(p.geraet_typ, 'instrument');
  assert.ok(s.zustandVon('nutzer', p).equals(daten));
  assert.deepEqual(s.liste({ geraet: 'surge' }).map((e) => [e.slug, e.fehler ?? null]), [['dark-bass', null]]);
});

test('a Surge preset needs a state and no values; no other device takes a state', (t) => {
  const { s } = speicherIn(t);
  assert.throws(() => sichere(s, 'No State', undefined), fehler('zustand_fehlt'));
  assert.throws(() => sichere(s, 'Values', surgeFxp(), { werte: { cutoff: 1 } }), fehler('werte_ungueltig'));
  assert.throws(() => sichere(s, 'Not Surge', Buffer.from('hello')), fehler('zustand_ungueltig'));
  assert.throws(() => s.speichere({ name: 'Acid', geraet: 'rb338', werte: { cutoff: 900 }, beschreibung: BESCHR_SURGE, zustand: { sha256: 'a'.repeat(64) } }), fehler('zustand_verboten'));
  assert.throws(() => sichere(s, 'Unknown Hash', undefined, { zustand: { sha256: 'b'.repeat(64) } }), fehler('zustand_fehlt'));
  assert.equal(s.liste({ geraet: 'surge' }).length, 0);
});

test('the state hash is part of the sound: two states are two sounds, a verdict does not carry over', (t) => {
  const { d, s } = speicherIn(t);
  sichere(s, 'One', surgeFxp({ cutoff: 1 }));
  sichere(s, 'Two', surgeFxp({ cutoff: 2 }));
  const [a, b] = [s.lies('nutzer', 'surge', 'one'), s.lies('nutzer', 'surge', 'two')];
  assert.notEqual(klangVon(a), klangVon(b));
  assert.equal(klangVon(a), klangHash(a));
  assert.equal(bauen(s, ['nutzer']).doppelt.length, 0);
  const u = new HoerbankUrteile(path.join(d, 'urteile'));
  u.setze('nutzer:surge/one', klangHash(a), 'behalten', '');
  s.speichere({ name: 'One', geraet: 'surge', werte: {}, beschreibung: BESCHR_SURGE }, { daten: surgeFxp({ cutoff: 9 }), ueberschreiben: true });
  assert.equal(u.aktuell('nutzer:surge/one', klangHash(s.lies('nutzer', 'surge', 'one'))), null, 'another state is another sound: heard again');
});

test('a state that is gone or changed on disk is a damaged preset, never another sound', (t) => {
  const { d, s } = speicherIn(t);
  const daten = surgeFxp({ cutoff: 4 });
  sichere(s, 'Frail', daten);
  const datei = zustandPfad(path.join(d, 'nutzer'), sha(daten));
  fs.writeFileSync(datei, surgeFxp({ cutoff: 5 }));
  const p = s.lies('nutzer', 'surge', 'frail');
  assert.throws(() => s.zustandVon('nutzer', p), fehler('zustand_ungueltig'));
  fs.rmSync(datei);
  assert.throws(() => s.lies('nutzer', 'surge', 'frail'), fehler('zustand_fehlt'));
  assert.equal(s.liste({ geraet: 'surge' })[0].fehler, 'zustand_fehlt');
});

test('rename keeps the state, overwrite keeps the old state file for whoever else names it, a factory state can be saved under a new name', (t) => {
  const { d, s } = speicherIn(t);
  const daten = surgeFxp({ cutoff: 6 });
  sichere(s, 'Old Name', daten);
  assert.equal(s.benenne('surge', 'old-name', 'New Name').slug, 'new-name');
  assert.ok(s.zustandVon('nutzer', s.lies('nutzer', 'surge', 'new-name')).equals(daten));
  const werk = surgeFxp({ cutoff: 7 });
  fs.mkdirSync(path.join(d, 'werk', 'surge', 'zustand'), { recursive: true });
  fs.writeFileSync(zustandPfad(path.join(d, 'werk'), sha(werk)), werk);
  sichere(s, 'From Factory', undefined, { zustand: { sha256: sha(werk) } });
  assert.ok(fs.readFileSync(zustandPfad(path.join(d, 'nutzer'), sha(werk))).equals(werk));
});

test('the Surge library file of a preset is named by preset and state, holds the exact bytes and is not written twice', (t) => {
  const { d } = speicherIn(t);
  const daten = surgeFxp({ cutoff: 8 }), ordner = path.join(d, 'klaenge');
  const name = legeKlang(ordner, 'dark-bass', daten);
  assert.equal(name, klangName('dark-bass', sha(daten)));
  assert.equal(name, `preset/dark-bass-${sha(daten).slice(0, 8)}`);
  const datei = path.join(ordner, `${name}.fxp`);
  assert.ok(fs.readFileSync(datei).equals(daten));
  const vorher = fs.statSync(datei).mtimeMs;
  assert.equal(legeKlang(ordner, 'dark-bass', daten), name);
  assert.equal(fs.statSync(datei).mtimeMs, vorher);
});

// ---- export and import carry the state ------------------------------------------------------------------------------------------
async function stapel(t) {
  const { d, s } = speicherIn(t);
  const router = new Router();
  let port = 0;
  router.melde(presetsBereich({ log: () => {}, quelle: () => 'andreas' }, { speicher: s, port: () => port }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const base = `http://127.0.0.1:${port}`;
  return {
    d, s,
    hole: async (id) => { const r = await fetch(`${base}/presets/export?id=${id}`); return { code: r.status, text: await r.text() }; },
    lade: async (text) => { const r = await fetch(`${base}/presets/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: text }); return { code: r.status, j: await r.json() }; },
  };
}

test('an export carries the state; the import on another studio restores the same bytes and the same sound, also for a big patch', async (t) => {
  const a = await stapel(t), b = await stapel(t);
  const daten = surgeFxp({ cutoff: 2, wellen: 900 * 1024 });   // larger than the limit of a plain preset file
  sichere(a.s, 'Big Wave', daten);
  const aus = await a.hole('nutzer:surge/big-wave');
  assert.equal(aus.code, 200);
  const j = JSON.parse(aus.text);
  assert.equal(j.zustand.sha256, sha(daten));
  assert.ok(Buffer.from(j.zustand.daten, 'base64').equals(daten));
  const ein = await b.lade(aus.text);
  assert.equal(ein.code, 200, JSON.stringify(ein.j));
  assert.equal(ein.j.id, 'nutzer:surge/big-wave');
  const p = b.s.lies('nutzer', 'surge', 'big-wave');
  assert.ok(b.s.zustandVon('nutzer', p).equals(daten));
  assert.equal(klangVon(p), klangVon(a.s.lies('nutzer', 'surge', 'big-wave')));
  assert.equal((await b.lade(aus.text)).j.schon_da, true);
});

test('importing a preset again brings back its state file when it is gone or damaged', async (t) => {
  const a = await stapel(t), b = await stapel(t);
  const daten = surgeFxp({ cutoff: 2 });
  a.s.speichere({ name: 'Frail', geraet: 'surge', werte: {}, beschreibung: BESCHR_SURGE }, { daten, quelle: 'cypher' });   // the export of a bred preset
  const aus = (await a.hole('nutzer:surge/frail')).text;
  const datei = zustandPfad(path.join(b.d, 'nutzer'), sha(daten));
  assert.equal((await b.lade(aus)).j.schon_da, false);
  for (const beschaedige of [() => fs.rmSync(datei), () => fs.writeFileSync(datei, surgeFxp({ cutoff: 5 })), () => fs.writeFileSync(datei, 'junk')]) {
    beschaedige();
    const r = await b.lade(aus);
    assert.deepEqual([r.code, r.j.schon_da], [200, true], JSON.stringify(r.j));
    assert.ok(fs.readFileSync(datei).equals(daten));
  }
  // where the preset came from: the file there carries the mark of its author, the export is imported onto the same studio
  const eigene = zustandPfad(path.join(a.d, 'nutzer'), sha(daten));
  fs.rmSync(eigene);
  const r = await a.lade(aus);
  assert.deepEqual([r.code, r.j.schon_da], [200, true], JSON.stringify(r.j));
  assert.ok(fs.readFileSync(eigene).equals(daten));
  assert.equal(a.s.lies('nutzer', 'surge', 'frail').autor, 'cypher', 'the preset file itself is not rewritten');
});

test('an import under a name whose preset is another sound changes nothing', async (t) => {
  const a = await stapel(t), b = await stapel(t);
  sichere(a.s, 'Same Name', surgeFxp({ cutoff: 2 }));
  const other = surgeFxp({ cutoff: 3 });
  sichere(b.s, 'Same Name', other);
  const datei = zustandPfad(path.join(b.d, 'nutzer'), sha(other));
  fs.rmSync(datei);
  const r = await b.lade((await a.hole('nutzer:surge/same-name')).text);
  assert.deepEqual([r.code, r.j.grund], [409, 'name_vergeben']);
  assert.ok(!fs.existsSync(datei));
});

test('a library file of a preset that is gone or damaged is laid back from the user or the factory states', (t) => {
  const { d } = speicherIn(t);
  const klaenge = path.join(d, 'klaenge'), roots = [path.join(d, 'nutzer'), path.join(d, 'werk')];
  for (const [root, cutoff] of [[roots[0], 11], [roots[1], 12]]) {
    const daten = surgeFxp({ cutoff });
    legeZustandAb(root, daten);
    const name = klangName('a-sound', sha(daten)), datei = path.join(klaenge, `${name}.fxp`);
    assert.equal(restoreKlang(klaenge, name, roots), true);
    assert.ok(fs.readFileSync(datei).equals(daten));
    fs.writeFileSync(datei, surgeFxp({ cutoff: 99 }));
    assert.equal(restoreKlang(klaenge, name, roots), true);
    assert.ok(fs.readFileSync(datei).equals(daten), 'another sound under that name is not the preset');
    fs.writeFileSync(zustandPfad(root, sha(daten)), 'junk');
    assert.equal(restoreKlang(klaenge, name, roots), true, 'the library file is whole: the store is not needed');
    fs.rmSync(datei);
    assert.equal(restoreKlang(klaenge, name, roots), false, 'a damaged state is no source');
    assert.ok(!fs.existsSync(datei));
  }
  assert.equal(restoreKlang(klaenge, 'preset/unknown-0123abcd', roots), false);
  assert.equal(restoreKlang(klaenge, 'Pads/Warm Pad', roots), null, 'not a preset sound');
  assert.equal(restoreKlang(klaenge, 'preset/../../x-0123abcd', roots), null);
});

test('an import whose state does not match its hash, or that lacks the state, writes nothing', async (t) => {
  const a = await stapel(t), b = await stapel(t);
  sichere(a.s, 'Honest', surgeFxp({ cutoff: 2 }));
  const j = JSON.parse((await a.hole('nutzer:surge/honest')).text);
  const falsch = await b.lade(JSON.stringify({ ...j, zustand: { sha256: j.zustand.sha256, daten: surgeFxp({ cutoff: 3 }).toString('base64') } }));
  assert.equal(falsch.code, 400);
  const ohne = await b.lade(JSON.stringify({ ...j, zustand: { sha256: j.zustand.sha256 } }));
  assert.equal(ohne.code, 400);
  assert.equal(b.s.liste({ geraet: 'surge' }).length, 0);
  assert.ok(!fs.existsSync(path.join(b.d, 'nutzer', 'surge', 'zustand')) || fs.readdirSync(path.join(b.d, 'nutzer', 'surge', 'zustand')).length === 0);
});
