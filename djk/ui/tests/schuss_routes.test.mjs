// Page server against the core stand-in: POST /schuss/schneiden (cut a pad shot out of the version on a deck, copy it into the working stock)
// and POST /schuss/spielen (/k/schuss) (rollslip task 17). The cutter is the real workshop cutter (python with numpy).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pythonVorgabe } from '../server_kopf.ts';
import { TMP, postJson, geladenesDeck, NIGHTSHIFT, CYPHER, BESTAND, bis } from './server_test_help.mjs';
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// The synthetic store (support/inventory.mjs) writes a short fassung.json; the cutter validates the whole file against the contract schema, so the test
// completes the one version it cuts from (fields as of core/tests/deck/click_rendition.py)
const fjPfad = path.join(BESTAND, NIGHTSHIFT, 'fassungen', '128000_r1', 'fassung.json');
const fj0 = JSON.parse(fs.readFileSync(fjPfad, 'utf8'));
fs.writeFileSync(fjPfad, JSON.stringify({ ...fj0, headroom_db: -12, stimmung_korrektur_cent: 0,
  lautheit: { lufs_integriert: -14, echtspitze_dbtp: -5.1, crest_db: 10, lufs_je_takt: [] },
  struktur: { phrasen: [{ ab_beat: 0, bis_beat: fj0.beats, art: 'unbekannt' }] }, hotcues: [], loops: [],
  tore: { raster: { ok: true, wert_ms: 0, grenze_ms: 8, anschlaege: 1 }, headroom: { ok: true, wert_dbtp: -5.1, grenze_dbtp: -1 },
    klarheit: { ok: true, wert: 1, grenze: 0.1 }, streckfaktor: { ok: true, wert: 1, grenze: 0.15 }, eins: { ok: true, beat_this: 0, zweitverfahren: 0 } },
  nur_fuer_andreas: false, warnungen: [] }, null, 1));

// Every test starts with a store that holds no shot (the store is shared by the tests of this process)
const fjOhneSchuesse = JSON.parse(fs.readFileSync(fjPfad, 'utf8'));
const leereSchuesse = () => {
  fs.rmSync(path.join(path.dirname(fjPfad), 'schuesse'), { recursive: true, force: true });
  fs.writeFileSync(fjPfad, JSON.stringify(fjOhneSchuesse, null, 1));
};

const OHNE_PYTHON = spawnSync(pythonVorgabe(), ['-c', 'import numpy'], { stdio: 'ignore' }).status === 0 ? false : 'python with numpy is missing';
const FASSUNG = '128000_r1';
const schussDatei = (ordner, nr) => path.join(ordner, NIGHTSHIFT, 'fassungen', FASSUNG, 'schuesse', `${nr}.f32`);
const nachrichten = (log, adresse) => log.filter((z) => z.typ === 'an_kern' && z.adresse === adresse);

test('/schuss/schneiden cuts one beat of the deck version into the store and the working stock, answers the shot number',
  { skip: OHNE_PYTHON }, async (t) => {
  leereSchuesse();
  const { url, ab } = await geladenesDeck(t);
  assert.ok(!fs.existsSync(schussDatei(ab, 1)), 'no shot before the cut');
  const r = await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 8, laenge_beats: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.material_id, r.j.basis_bpm, r.j.fassung, r.j.schuss_nr, r.j.frames],
    [true, NIGHTSHIFT, 128, 1, 1, Math.round(60 / 128 * 48000)]);
  assert.equal(fs.statSync(schussDatei(ab, 1)).size, r.j.frames * 8, 'the shot file is in the working stock (stereo float32)');
  assert.ok(fs.existsSync(schussDatei(BESTAND, 1)), 'and in the store');
  const fj = JSON.parse(fs.readFileSync(path.join(ab, NIGHTSHIFT, 'fassungen', FASSUNG, 'fassung.json'), 'utf8'));
  assert.deepEqual(fj.schuesse.map((e) => [e.nr, e.quell_beat, e.laenge_beats]), [[1, 8, 1]], 'the stock list carries the entry');
  const zwei = await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 12, laenge_beats: 2 });
  assert.equal(zwei.j.schuss_nr, 2, 'the second cut takes the next number and reaches the existing copy');
  assert.ok(fs.existsSync(schussDatei(ab, 2)));
});

test('/schuss/schneiden refuses bad arguments with 400, an empty deck and a cut past the end with 409, sends nothing to the core',
  { skip: OHNE_PYTHON }, async (t) => {
  leereSchuesse();
  const { o, url, ab } = await geladenesDeck(t);
  const n0 = o.gesendet;
  const fehler = async (d) => {
    const r = await postJson(url, '/schuss/schneiden', d);
    assert.equal(r.code, 400, JSON.stringify([d, r.j]));
    return r.j.fehler;
  };
  assert.equal(await fehler({ deck: 5, von_beat: 8, laenge_beats: 1 }), 'unbekanntes_deck');
  assert.equal(await fehler({ deck: 1, laenge_beats: 1 }), 'von_beat');
  assert.equal(await fehler({ deck: 1, von_beat: -1, laenge_beats: 1 }), 'von_beat');
  assert.equal(await fehler({ deck: 1, von_beat: '8', laenge_beats: 1 }), 'von_beat');
  assert.equal(await fehler({ deck: 1, von_beat: 8 }), 'laenge_beats');
  assert.equal(await fehler({ deck: 1, von_beat: 8, laenge_beats: 0 }), 'laenge_beats');
  assert.equal((await postJson(url, '/schuss/schneiden', { deck: 2, von_beat: 8, laenge_beats: 1 })).code, 409, 'deck 2 holds no track');
  const zuLang = await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 8, laenge_beats: 200 });
  assert.equal(zuLang.code, 409, JSON.stringify(zuLang.j));
  assert.equal(zuLang.j.fehler, 'schnitt_abgelehnt');
  const hinten = await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 400, laenge_beats: 1 });
  assert.equal(hinten.code, 409, 'the cut lies behind the end of the 100 s version');
  assert.ok(!fs.existsSync(schussDatei(ab, 1)), 'a refused cut leaves no file');
  assert.equal(o.gesendet, n0, 'nothing reached the core');
});

test('/schuss/spielen sends /k/schuss with the shot, the level and the quantised start; the receipt comes back', { skip: OHNE_PYTHON }, async (t) => {
  leereSchuesse();
  const { o, url, log } = await geladenesDeck(t);
  const cut = await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 8, laenge_beats: 1 });
  assert.equal(cut.j.schuss_nr, 1);
  const beat0 = o.kern.uhr.beat;
  const r = await postJson(url, '/schuss/spielen', { pad: 1, material_id: NIGHTSHIFT, fassung: 1, schuss_nr: 1, pegel_db: -6, raster: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const f = r.j.felder;
  assert.deepEqual([f.pad, f.material_id, f.fassung, f.schuss_nr, f.pegel_db, f.politik, f.quelle], [1, NIGHTSHIFT, 1, 1, -6, 1, 'andreas']);
  assert.ok(f.ab_beat > beat0 && Number.isInteger(f.ab_beat), `ab_beat ${f.ab_beat} lies on the next beat after ${beat0}`);
  assert.ok(r.j.quittung && r.j.quittung.status !== 6, `the receipt is not a refusal: ${JSON.stringify(r.j.quittung)}`);
  assert.equal(nachrichten(log, '/k/schuss').length, 1);
  assert.equal(r.j.quittung.status, 2, 'the stand-in started the shot (its file is in the working stock)');
});

test('/schuss/spielen defaults: pegel 0 dB, no raster starts at the next safe beat; Cypher may fire a shot and carries the source',
  { skip: OHNE_PYTHON }, async (t) => {
  leereSchuesse();
  const { url } = await geladenesDeck(t);
  await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 8, laenge_beats: 1 });
  const r = await postJson(url, '/schuss/spielen', { pad: 2, material_id: NIGHTSHIFT, fassung: 1, schuss_nr: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.felder.pad, r.j.felder.pegel_db, r.j.felder.politik], [2, 0, 1]);
  const c = await postJson(url, '/schuss/spielen', { pad: 1, material_id: NIGHTSHIFT, fassung: 1, schuss_nr: 1 }, CYPHER);
  assert.equal(c.code, 200, JSON.stringify(c.j));
  assert.equal(c.j.felder.quelle, 'cypher');
});

test('/schuss/spielen refuses with 409 tempo_passt_nicht when the master tempo is not the base of the version', { skip: OHNE_PYTHON }, async (t) => {
  leereSchuesse();
  const { o, url, ab } = await geladenesDeck(t);
  const fremd = 'abcdef0123456789';   // a version at 132 BPM with a shot, the master runs at 128
  const ordner = path.join(ab, fremd, 'fassungen', '132000_r1', 'schuesse');
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(path.join(ordner, '1.f32'), Buffer.alloc(800));
  const n0 = o.gesendet;
  const r = await postJson(url, '/schuss/spielen', { pad: 1, material_id: fremd, fassung: 1, schuss_nr: 1 });
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'tempo_passt_nicht');
  assert.deepEqual([r.j.basis_bpm, r.j.master_bpm], [132, 128]);
  assert.equal(o.gesendet, n0, 'nothing reached the core');
});

test('/schuss/spielen refuses an unknown shot, an unknown version and a bad form without a send', { skip: OHNE_PYTHON }, async (t) => {
  leereSchuesse();
  const { o, url } = await geladenesDeck(t);
  await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 8, laenge_beats: 1 });
  const n0 = o.gesendet;
  const gut = { pad: 1, material_id: NIGHTSHIFT, fassung: 1, schuss_nr: 1 };
  const miss = await postJson(url, '/schuss/spielen', { ...gut, schuss_nr: 9 });
  assert.deepEqual([miss.code, miss.j.fehler], [409, 'material_fehlt']);
  const andere = await postJson(url, '/schuss/spielen', { ...gut, fassung: 3 });
  assert.deepEqual([andere.code, andere.j.fehler], [409, 'material_fehlt']);
  const unbekannt = await postJson(url, '/schuss/spielen', { ...gut, material_id: '0123456789abcdef' });
  assert.deepEqual([unbekannt.code, unbekannt.j.fehler], [409, 'material_fehlt']);
  const form = async (aend, fehler) => {
    const r = await postJson(url, '/schuss/spielen', { ...gut, ...aend });
    assert.deepEqual([r.code, r.j.fehler], [400, fehler], JSON.stringify(aend));
  };
  await form({ pad: 3 }, 'pad');
  await form({ pad: 0 }, 'pad');
  await form({ pad: '1' }, 'pad');
  await form({ material_id: '../etc' }, 'material_id');
  await form({ material_id: undefined }, 'material_id');
  await form({ fassung: 0 }, 'fassung');
  await form({ schuss_nr: 0 }, 'schuss_nr');
  await form({ schuss_nr: 1.5 }, 'schuss_nr');
  await form({ pegel_db: 7 }, 'pegel_db');
  await form({ pegel_db: -61 }, 'pegel_db');
  await form({ pegel_db: 'laut' }, 'pegel_db');
  await form({ raster: 7 }, 'raster');
  assert.equal(o.gesendet, n0, 'nothing reached the core');
});

test('the receipt of a refusal by the core comes back with the answer (an open pad without a licence for Cypher is the core\'s call)',
  { skip: OHNE_PYTHON }, async (t) => {
  leereSchuesse();
  const { o, url, log } = await geladenesDeck(t);
  await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 8, laenge_beats: 1 });
  // the stand-in refuses a shot of a source other than andreas on an open pad without a licence (I3b): open the place fader first
  const offen = await postJson(url, '/regler', { pfad: 'pad/1/fader', nach: 0, ab: 'jetzt' });
  assert.equal(offen.code, 200, JSON.stringify(offen.j));
  await bis(() => Number(o.stand.regler?.['pad/1/fader']) === 0 && o.stand.regler?.['pad/1/fader'] !== undefined);
  const c = await postJson(url, '/schuss/spielen', { pad: 1, material_id: NIGHTSHIFT, fassung: 1, schuss_nr: 1 }, CYPHER);
  assert.equal(c.code, 200, JSON.stringify(c.j));
  assert.equal(c.j.quittung?.status, 6, JSON.stringify(c.j.quittung));
  assert.equal(c.j.quittung.grund, 'kein_hoerschein');
  assert.equal(nachrichten(log, '/k/schuss').length, 1);
});

test('a pad whose place is no player is refused with 409 platz_kein_player and nothing is sent (the shot would be silent)',
  { skip: OHNE_PYTHON }, async (t) => {
  leereSchuesse();
  const { o, url, log } = await geladenesDeck(t);
  await postJson(url, '/schuss/schneiden', { deck: 1, von_beat: 8, laenge_beats: 1 });
  const lage = o.proj.sitzung.lage.container;
  t.after(() => { lage[2] = 1; lage[3] = 1; });
  lage[2] = 2;   // place 3 (pad 1) holds a module, place 4 (pad 2) still a player
  const n0 = nachrichten(log, '/k/schuss').length;
  const r = await postJson(url, '/schuss/spielen', { pad: 1, material_id: NIGHTSHIFT, fassung: 1, schuss_nr: 1 });
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'platz_kein_player');
  assert.deepEqual([r.j.platz, r.j.art], [3, 'modul']);
  assert.equal(nachrichten(log, '/k/schuss').length, n0, 'nothing reached the core');
  const ok = await postJson(url, '/schuss/spielen', { pad: 2, material_id: NIGHTSHIFT, fassung: 1, schuss_nr: 1 });
  assert.equal(ok.code, 200, JSON.stringify(ok.j));
  lage[2] = 0;   // an empty place is no player either
  const leer = await postJson(url, '/schuss/spielen', { pad: 1, material_id: NIGHTSHIFT, fassung: 1, schuss_nr: 1 });
  assert.deepEqual([leer.code, leer.j.fehler, leer.j.art], [409, 'platz_kein_player', 'leer']);
});
