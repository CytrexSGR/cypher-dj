// A library of the tested size (plan task 25): 2500 synthetic tracks without audio (the audio files are zero-byte placeholders behind an in-memory
// catalog) are planned, written by the real run to a folder and read back by our reader and by both foreign readers; the plan refuses above the
// limit with `zu_viele_tracks`. The limit is the size this was tested at, not a device limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planen, MAX_TRACKS } from '../plan.ts';
import { fuehreAus } from '../run.ts';
import { liesStick } from '../read.ts';
import { liesExport } from '../pdb/leser.ts';
import { echteDateien } from '../files.ts';
import { CdjFehler } from '../reasons.ts';
import { VORGABE_OPTIONEN } from '../assignment.ts';
import { sha, zeile, beats, zugang } from './source_helpers.mjs';
import { STICK, GIB, neuerStick, kontext, keinAbbruch, werkstatt } from './run_helpers.mjs';
import { fremdLesen, fremdVorhanden } from './fremd.mjs';

const w = werkstatt('cdj-gross-');
test.after(() => w.raeume());
const vorhanden = fremdVorhanden();
const keiner = { skip: !(vorhanden.rekordcrate || vorhanden.kaitai) && 'no foreign reader installed' };
const LEER = { version: 1, stick: STICK, herkunft: 'leer', tracks: [] };
const OPT = { ...VORGABE_OPTIONEN };
const nichts = () => {};

test('the limit is the tested size of 2500 tracks', () => assert.equal(MAX_TRACKS, 2500));

/** A source of `n` tracks that exist only as catalog rows and a grid; every audio file is the one empty placeholder `leer`. */
function quelle(n, leer) {
  const zeilen = Array.from({ length: n }, (_, i) => zeile(i + 1, { pfad: leer, ordner: path.dirname(leer) }));
  const inhalt = Object.fromEntries(zeilen.map((z) => [z.sha, { beats: beats(16) }]));
  const dateien = { [leer]: { groesse: 0, mtimeMs: 1700000000000 } };
  const z = zugang({ zeilen, inhalt, dateien });
  z.cover = async () => null;
  z.musikWurzel = path.dirname(leer);
  return z;
}
const platzhalter = () => { const p = path.join(w.neuerOrdner('musik'), 'leer.mp3'); fs.writeFileSync(p, ''); return p; };
const alleShas = (n) => Array.from({ length: n }, (_, i) => sha(i + 1));
const wunsch = (shas, o = {}) => ({ saetze: [], listen: [], shas, optionen: { ...OPT, ...o }, rev: 0 });
const ctx = (z, shas, manifest = LEER, o = {}) => ({ stickId: STICK, wurzel: null, z, wunsch: wunsch(shas, o.optionen), manifest,
  stick: { frei: 100 * GIB, grenze_bytes: 4 * GIB - 1 } });

// ---------------------------------------------------------------- the limit

test('above the limit the plan refuses with zu_viele_tracks before it builds or reads anything', async () => {
  const z = quelle(MAX_TRACKS + 1, platzhalter());
  await assert.rejects(planen(ctx(z, alleShas(MAX_TRACKS + 1))), (e) => e instanceof CdjFehler && e.code === 'zu_viele_tracks'
    && e.detail.includes(String(MAX_TRACKS + 1)) && e.detail.includes(String(MAX_TRACKS)));
  assert.deepEqual(z.aufrufe.probe, [], 'no file was probed');
});

// ---------------------------------------------------------------- the tested size, end to end

let ergebnis;
test('2500 tracks are planned and written by the real run: our reader finds every row, every file and a clean stick', async () => {
  const leer = platzhalter();
  const z = quelle(MAX_TRACKS, leer);
  const st = neuerStick(w);
  const shas = alleShas(MAX_TRACKS);
  const plan = await planen({ ...ctx(z, shas), wurzel: st.wurzel });
  assert.equal(plan.neu.length, MAX_TRACKS);
  assert.deepEqual(plan.abgelehnt, []);
  const bericht = await fuehreAus(plan, kontext(z, st, { welleRechnen: false }), echteDateien(st.wurzel), nichts, keinAbbruch());
  assert.equal(bericht.ende, 'fertig');
  assert.equal(bericht.zaehler.geschrieben, MAX_TRACKS);

  const db = fs.readFileSync(path.join(st.wurzel, 'PIONEER', 'rekordbox', 'export.pdb'));
  const r = liesExport(db);
  assert.deepEqual(r.hinweise, []);
  assert.equal(r.tracks.length, MAX_TRACKS);
  assert.equal(new Set(r.tracks.map((t) => t.id)).size, MAX_TRACKS, 'ids are unique');
  assert.equal(new Set(r.tracks.map((t) => t.stick_pfad.toLowerCase())).size, MAX_TRACKS, 'paths are unique when case-folded');

  const inhalt = liesStick(st.wurzel);
  assert.equal(inhalt.tracks.length, MAX_TRACKS);
  assert.ok(inhalt.tracks.every((t) => t.gesund.audio && t.gesund.anlz && t.raster), 'every track is healthy and has its grid');
  assert.deepEqual(inhalt.waisen, { anlz: [], audio: [] });
  ergebnis = { st, titel: r.tracks.map((t) => t.titel), plan, inhalt };

  // the same plan against the finished stick changes nothing
  const nochmal = await planen({ ...ctx(z, shas, { version: 1, stick: STICK, herkunft: 'register', tracks: plan.satz.map((e) => ({ ...e })) }),
    wurzel: st.wurzel });
  assert.equal(nochmal.neu.length + nochmal.geaendert.length + nochmal.entfernt.length, 0);
  assert.equal(nochmal.gleich, MAX_TRACKS);
});

test('tracks that stay on the stick count towards the limit when mirroring is off', async () => {
  const z = quelle(MAX_TRACKS + 1, platzhalter());
  const voll = { version: 1, stick: STICK, herkunft: 'register', tracks: (await planen(ctx(z, alleShas(MAX_TRACKS)))).satz };
  const eines = [sha(MAX_TRACKS + 1)];
  await assert.rejects(planen(ctx(z, eines, voll, { optionen: { spiegeln: false } })), (e) => e instanceof CdjFehler && e.code === 'zu_viele_tracks');
  const spiegel = await planen(ctx(z, eines, voll, { optionen: { spiegeln: true } }));
  assert.equal(spiegel.neu.length, 1);
  assert.equal(spiegel.entfernt.length, MAX_TRACKS, 'mirroring replaces the whole stick content, so the size stays within the limit');
});

test('rekordcrate and Kaitai read export.pdb with all 2500 rows and exportExt.pdb', keiner, async () => {
  assert.ok(ergebnis, 'the run test has to pass first');
  const rekordbox = path.join(ergebnis.st.wurzel, 'PIONEER', 'rekordbox');
  const aus = await fremdLesen(path.join(rekordbox, 'export.pdb'), 'pdb');
  for (const a of aus) assert.ok(a.ok, `${a.werkzeug}: ${a.fehler}`);
  const ka = aus.find((a) => a.werkzeug === 'kaitai');
  if (ka) {
    assert.equal(ka.json.titel.length, MAX_TRACKS);
    assert.deepEqual([...ka.json.titel].sort(), [...ergebnis.titel].sort());
  }
  const rc = aus.find((a) => a.werkzeug === 'rekordcrate');
  if (rc) {
    const text = JSON.stringify(rc.json);
    for (const t of ergebnis.titel) assert.ok(text.includes(JSON.stringify(t).slice(1, -1)), `rekordcrate lost ${t}`);
  }
  for (const a of await fremdLesen(path.join(rekordbox, 'exportExt.pdb'), 'pdb')) assert.ok(a.ok, `${a.werkzeug}: ${a.fehler}`);
});

test('both foreign readers read the analysis files of every 250th track', keiner, async () => {
  assert.ok(ergebnis, 'the run test has to pass first');
  const { st, inhalt } = ergebnis;
  assert.equal(inhalt.tracks.length, MAX_TRACKS);
  for (let i = 0; i < MAX_TRACKS; i += 250) {
    const dat = path.join(st.wurzel, inhalt.tracks[i].anlz);
    assert.ok(dat.endsWith('.DAT'));
    for (const art of ['DAT', 'EXT']) {
      const datei = dat.slice(0, -3) + art;
      for (const a of await fremdLesen(datei, 'anlz')) assert.ok(a.ok, `${a.werkzeug} ${path.basename(path.dirname(datei))}/${art}: ${a.fehler}`);
    }
  }
});
