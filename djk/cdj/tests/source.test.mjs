// Source adapter (Task 9): resolving sets and shas, the grid rule, the waveform source, refusals. Everything runs on in-memory fakes of
// QuellenZugang and temp folders; no live data, no real classes, no studio path.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aufloesen, rasterAus, welleAusCache, baueSatz, echterZugang } from '../source.ts';
import { welleCacheName, entquantisiere } from '../../cues/wave.ts';
import { CdjFehler, GRUND_TEXT } from '../reasons.ts';
import { MP3_CBR, FLAC, sha, mid, zeile, beats, zugang, kontext, welleDatei } from './source_helpers.mjs';

const GIB = 1024 ** 3;
const ms = (s) => s * 1000;                                  // identity time base, in milliseconds

// ---- resolving a wish ---------------------------------------------------------------------------------------------------------------

const set3 = { name: 'Friday', art: 'set', posten: [1, 2, 3].map((n) => ({ id: `p${n}`, art: 'track', material_id: mid(n) })) };

test('a set with three track postings resolves to three shas by material id, in order', () => {
  const z = zugang({ zeilen: [zeile(1), zeile(2), zeile(3)], sammlungen: { friday: set3 } });
  const r = aufloesen(z, { saetze: ['friday'], listen: [], shas: [] });
  assert.deepEqual(r.shas, [sha(1), sha(2), sha(3)]);
  assert.deepEqual(r.fehler, []);
  assert.deepEqual(r.baum, [{ slug: 'friday', name: 'Friday', art: 'set', shas: [sha(1), sha(2), sha(3)] }]);
});

test('a posting whose prefix matches two shas is material_mehrdeutig for that posting only, the others continue', () => {
  const zwei = zeile(2, { sha: mid(2) + 'f'.repeat(48) });
  const z = zugang({ zeilen: [zeile(1), zeile(2), zwei, zeile(3)], sammlungen: { friday: set3 } });
  const r = aufloesen(z, { saetze: ['friday'], listen: [], shas: [] });
  assert.deepEqual(r.fehler, [{ posten: 'friday/p2', grund: 'material_mehrdeutig' }]);
  assert.deepEqual(r.shas, [sha(1), sha(3)]);
  assert.deepEqual(r.baum[0].shas, [sha(1), sha(3)]);
  assert.ok(GRUND_TEXT.material_mehrdeutig, 'the new code has an English text');
});

test('a missing posting is track_ohne_datei; a bad or empty material id never reaches the catalog', () => {
  const s = { name: 'X', posten: [{ id: 'a', art: 'track', material_id: mid(9) }, { id: 'b', art: 'track', material_id: '' },
    { id: 'c', art: 'track', material_id: 'XYZ' }, { id: 'd', art: 'track', material_id: mid(1) }] };
  const z = zugang({ zeilen: [zeile(1)], sammlungen: { x: s } });
  const r = aufloesen(z, { saetze: ['x'], listen: [], shas: [] });
  assert.deepEqual(r.fehler, [{ posten: 'x/a', grund: 'track_ohne_datei' }, { posten: 'x/b', grund: 'track_ohne_datei' },
    { posten: 'x/c', grund: 'track_ohne_datei' }]);
  assert.deepEqual(r.shas, [sha(1)]);
  assert.deepEqual(z.aufrufe.katalogMid, [mid(9), mid(1)], 'only well-formed ids are looked up');
});

test('a row that is not a track is track_ohne_datei', () => {
  const z = zugang({ zeilen: [zeile(1, { typ: 'loop' })], sammlungen: { x: { name: 'X', posten: [{ id: 'a', art: 'track', material_id: mid(1) }] } } });
  assert.deepEqual(aufloesen(z, { saetze: ['x'], listen: [], shas: [] }).fehler, [{ posten: 'x/a', grund: 'track_ohne_datei' }]);
});

test('an explicit sha that is a sibling sha resolves through katalogSha to the catalog row; an unknown sha is named', () => {
  const geschwister = sha(70);
  const z = zugang({ zeilen: [zeile(1, { shas: `${sha(1)} ${geschwister}` })] });
  const r = aufloesen(z, { saetze: [], listen: [], shas: [geschwister, sha(99)] });
  assert.deepEqual(r.shas, [sha(1)]);
  assert.deepEqual(r.fehler, [{ posten: sha(99), grund: 'track_ohne_datei' }]);
});

test('playlists, sets and shas are merged without duplicates; each list keeps its own order; the kind comes from the registry', () => {
  const z = zugang({
    zeilen: [zeile(1), zeile(2), zeile(3)],
    sammlungen: { a: { name: 'A', art: 'playlist', posten: [{ id: '1', art: 'track', material_id: mid(2) }, { id: '2', art: 'track', material_id: mid(1) }] },
      b: { name: 'B', art: 'set', posten: [{ id: '1', art: 'track', material_id: mid(1) }, { id: '2', art: 'loop', material_id: mid(3) }] } },
  });
  const r = aufloesen(z, { saetze: ['b'], listen: ['a'], shas: [sha(3), sha(1)] });
  assert.deepEqual(r.shas, [sha(1), sha(2), sha(3)]);
  assert.deepEqual(r.baum.map((l) => [l.slug, l.art, l.shas.length]), [['b', 'set', 1], ['a', 'playlist', 2]]);
  assert.deepEqual(r.baum[1].shas, [sha(2), sha(1)]);
});

test('a collection that cannot be read is plan_veraltet and the rest continues', () => {
  const z = zugang({ zeilen: [zeile(1)] });
  const r = aufloesen(z, { saetze: ['gone'], listen: [], shas: [sha(1)] });
  assert.deepEqual(r.fehler, [{ posten: 'gone', grund: 'plan_veraltet' }]);
  assert.deepEqual(r.shas, [sha(1)]);
  assert.deepEqual(r.baum, []);
});

// ---- the grid -----------------------------------------------------------------------------------------------------------------------

const nrs = (r) => r.map((b) => b.nr);

test('eins on the third beat: the first two beats count 3 and 4, the third starts bar one', () => {
  const r = rasterAus(beats(8, 120, (i) => i === 2), null, ms);
  assert.deepEqual(nrs(r), [3, 4, 1, 2, 3, 4, 1, 2]);
});


test('before the first eins the count runs backward around the cycle: the beat before bar one is 4, then 3, 2, 1, 4', () => {
  const r = rasterAus(beats(7, 120, (i) => i === 5), null, ms);
  assert.deepEqual(nrs(r), [4, 1, 2, 3, 4, 1, 2]);
});

test('two eins flags four beats apart keep the cycle; an eins after three beats restarts at 1', () => {
  assert.deepEqual(nrs(rasterAus(beats(9, 120, (i) => i === 0 || i === 4), null, ms)), [1, 2, 3, 4, 1, 2, 3, 4, 1]);
  assert.deepEqual(nrs(rasterAus(beats(8, 120, (i) => i === 0 || i === 3), null, ms)), [1, 2, 3, 1, 2, 3, 4, 1]);
});

test('no eins anywhere is kein_raster; so are no beats at all', () => {
  assert.deepEqual(rasterAus(beats(8, 120, () => false), null, ms), { grund: 'kein_raster' });
  assert.deepEqual(rasterAus([], null, ms), { grund: 'kein_raster' });
  assert.deepEqual(rasterAus(null, null, ms), { grund: 'kein_raster' });
  assert.deepEqual(rasterAus(undefined, [], ms), { grund: 'kein_raster' });
});

test('a beat with a low konf is written like any other', () => {
  const b = beats(4);
  b[2].konf = 0.1;
  const r = rasterAus(b, null, ms);
  assert.equal(r.length, 4);
  assert.deepEqual(nrs(r), [1, 2, 3, 4]);
});

test('beats out of order are sorted by time; times round half up in milliseconds', () => {
  const r = rasterAus([{ s: 1, eins: false }, { s: 0, eins: true }, { s: 0.5, eins: false }], null, (s) => s * 1000 + 0.5);
  assert.deepEqual(r.map((b) => [b.ms, b.nr]), [[1, 1], [501, 2], [1001, 3]]);
});

test('tempo from a two-segment tempo map: 120 BPM then 90 BPM', () => {
  // quarter positions: 0..4 over 2 s is 120 BPM, then 4..10 over 4 s is 90 BPM; the beat at 2 s opens the second segment
  const tempo = [{ s: 0, viertel: 0 }, { s: 2, viertel: 4 }, { s: 6, viertel: 10 }];
  const b = [0, 0.5, 1, 1.5, 2, 3, 4, 5].map((s, i) => ({ s, eins: i === 0 }));
  const r = rasterAus(b, tempo, ms);
  assert.deepEqual(r.map((x) => x.tempo_x100), [12000, 12000, 12000, 12000, 9000, 9000, 9000, 9000]);
});

test('the first tempo segment extends back and the last forward', () => {
  const tempo = [{ s: 1, viertel: 0 }, { s: 3, viertel: 4 }];
  const r = rasterAus([{ s: 0, eins: true }, { s: 5, eins: false }], tempo, ms);
  assert.deepEqual(r.map((x) => x.tempo_x100), [12000, 12000]);
});

test('without a tempo map the tempo is the interval to the next beat; the last beat reuses the previous', () => {
  const r = rasterAus([{ s: 0, eins: true }, { s: 0.5, eins: false }, { s: 1.1, eins: false }], null, ms);
  assert.deepEqual(r.map((x) => x.tempo_x100), [12000, 10000, 10000]);
  // one entry in the tempo view is no map
  assert.deepEqual(rasterAus([{ s: 0, eins: true }, { s: 0.5, eins: false }], [{ s: 0, viertel: 0 }], ms).map((x) => x.tempo_x100), [12000, 12000]);
});

test('the tempo is clamped to 1..65535 and rounded half up', () => {
  assert.equal(rasterAus([{ s: 0, eins: true }, { s: 0.0001, eins: false }], null, ms)[0].tempo_x100, 65535);
  assert.equal(rasterAus([{ s: 0, eins: true }, { s: 60000, eins: false }], null, ms)[0].tempo_x100, 1);
  assert.equal(rasterAus([{ s: 0, eins: true }, { s: 60 / 127.995, eins: false }], null, ms)[0].tempo_x100, 12800);
});

test('one or two beats write a short grid; one beat takes the catalog BPM, without it there is no tempo to write', () => {
  assert.deepEqual(rasterAus([{ s: 0.2, eins: true }], null, ms, 128), [{ ms: 200, nr: 1, tempo_x100: 12800 }]);
  assert.deepEqual(rasterAus([{ s: 0.2, eins: true }], null, ms), { grund: 'kein_raster' });
  assert.deepEqual(rasterAus([{ s: 0.2, eins: true }], [{ s: 0, viertel: 0 }, { s: 2, viertel: 4 }], ms), [{ ms: 200, nr: 1, tempo_x100: 12000 }]);
  assert.equal(rasterAus([{ s: 0, eins: true }, { s: 0.5, eins: false }], null, ms).length, 2);
});

// ---- the time base inside baueSatz --------------------------------------------------------------------------------------------------

const mitRaster = (n = 1, extra = {}) => zugang({ zeilen: [zeile(n)], inhalt: { [sha(n)]: { beats: beats(8) } }, ...extra });

test('the verified kind is shifted by the sample count at its own rate; other kinds are not and carry zeitbasis_ungeprueft', async () => {
  // 4410 samples at 44.1 kHz are 100 ms
  const a = await baueSatz(mitRaster(), sha(1), kontext(), { welleRechnen: false, versatzSamples: 4410 });
  assert.deepEqual(a.raster.slice(0, 3).map((b) => b.ms), [100, 600, 1100]);
  assert.equal(a.zeitbasis_geprueft, true);
  assert.equal(a.hinweise.includes('zeitbasis_ungeprueft'), false);
  const b = await baueSatz(mitRaster(1, { probe: FLAC }), sha(1), kontext(), { welleRechnen: false, versatzSamples: 4410 });
  assert.deepEqual(b.raster.slice(0, 3).map((x) => x.ms), [0, 500, 1000]);
  assert.equal(b.zeitbasis_geprueft, false);
  assert.ok(b.hinweise.includes('zeitbasis_ungeprueft'));
  // 48 kHz converts with its own rate: 4800 samples are 100 ms
  const c = await baueSatz(mitRaster(1, { probe: { ...MP3_CBR, rate_hz: 48000 } }), sha(1), kontext(), { welleRechnen: false, versatzSamples: 4800 });
  assert.equal(c.raster[0].ms, 100);
});

test('no beats: auslassen gives kein_raster and holds no name; ohne_raster gives raster null and the catalog BPM', async () => {
  const z = zugang({ zeilen: [zeile(1, { bpm: 127.995 })] });
  const k = kontext();
  assert.deepEqual(await baueSatz(z, sha(1), k), { grund: 'kein_raster', text: GRUND_TEXT.kein_raster });
  assert.equal(k.belegtePfade.size, 0);
  assert.equal(k.belegteOrdner.size, 0);
  const s = await baueSatz(z, sha(1), kontext({ rasterLos: 'ohne_raster' }));
  assert.equal(s.raster, null);
  assert.equal(s.bpm_x100, 12800);
  assert.equal(s.zeitbasis_geprueft, false);
  assert.equal(s.hinweise.includes('zeitbasis_ungeprueft'), false, 'no times are written, so nothing to flag');
});

test('beats without any eins give kein_raster too', async () => {
  const z = zugang({ zeilen: [zeile(1)], inhalt: { [sha(1)]: { beats: beats(8, 120, () => false) } } });
  assert.equal((await baueSatz(z, sha(1), kontext())).grund, 'kein_raster');
});

// ---- refusals -----------------------------------------------------------------------------------------------------------------------

test('a format the players do not read is format_nicht_unterstuetzt with the text of the table', async () => {
  const z = mitRaster(1, { probe: { ...FLAC, dateityp: null, codec: 'alac', container: 'mov,mp4,m4a,3gp,3g2,mj2' } });
  const r = await baueSatz(z, sha(1), kontext());
  assert.equal(r.grund, 'format_nicht_unterstuetzt');
  assert.match(r.text, /alac/);
  const hoch = await baueSatz(mitRaster(1, { probe: { ...FLAC, rate_hz: 96000 } }), sha(1), kontext());
  assert.equal(hoch.grund, 'format_nicht_unterstuetzt');
  assert.match(hoch.text, /96000/);
});

test('a file above the file system limit is datei_zu_gross, one at the limit is not', async () => {
  const gross = (groesse) => zugang({ zeilen: [zeile(1)], dateien: { '/lib/t1.mp3': { groesse, mtimeMs: 1 } }, inhalt: { [sha(1)]: { beats: beats(4) } } });
  assert.equal((await baueSatz(gross(4 * GIB), sha(1), kontext())).grund, 'datei_zu_gross');
  assert.equal((await baueSatz(gross(4 * GIB - 1), sha(1), kontext())).grund, undefined);
  assert.equal((await baueSatz(gross(2 * GIB), sha(1), kontext({ grenze_bytes: 2 * GIB - 1 }))).grund, 'datei_zu_gross');
});

test('an unknown sha, a row without a path and a missing file are track_ohne_datei, without a probe', async () => {
  const z = zugang({ zeilen: [zeile(1, { pfad: null }), zeile(2, { pfad: '/lib/weg.mp3' }), zeile(3, { pfad: 'relative.mp3' }), zeile(4, { typ: 'loop' })],
    dateien: { '/lib/t3.mp3': { groesse: 1, mtimeMs: 1 } } });
  for (const n of [1, 2, 3, 4, 99]) assert.equal((await baueSatz(z, sha(n), kontext())).grund, 'track_ohne_datei', `row ${n}`);
  assert.deepEqual(z.aufrufe.probe, []);
});

test('a probe that fails is reported with its reason; a surprise error is not swallowed', async () => {
  const z1 = mitRaster(1, { probe: new CdjFehler('format_nicht_unterstuetzt', 'no audio stream') });
  assert.deepEqual(await baueSatz(z1, sha(1), kontext()), { grund: 'format_nicht_unterstuetzt', text: 'no audio stream' });
  const z2 = mitRaster(1, { probe: new CdjFehler('track_ohne_datei', 'EACCES') });
  assert.deepEqual(await baueSatz(z2, sha(1), kontext()), { grund: 'track_ohne_datei', text: GRUND_TEXT.track_ohne_datei });
  await assert.rejects(baueSatz(mitRaster(1, { probe: new TypeError('bug') }), sha(1), kontext()), TypeError);
});

// ---- names --------------------------------------------------------------------------------------------------------------------------

test('two tracks with one cleaned name get ` (2)`, the folders are recorded, a refused track holds nothing', async () => {
  const a = zeile(1, { titel: 'Same', kuenstler: 'A', release: 'B' });
  const b = zeile(2, { titel: 'same', kuenstler: 'A', release: 'B' });
  const z = zugang({ zeilen: [a, b], inhalt: { [sha(1)]: { beats: beats(4) }, [sha(2)]: { beats: beats(4) } } });
  const k = kontext();
  const s1 = await baueSatz(z, sha(1), k);
  const s2 = await baueSatz(z, sha(2), { ...k, id: 2 });
  assert.equal(s1.stick_pfad, '/Contents/A/B/Same.mp3');
  assert.equal(s2.stick_pfad, '/Contents/A/B/same (2).mp3');
  assert.match(s1.anlz_ordner, /^\/PIONEER\/USBANLZ\/P[0-9A-F]{3}\/[0-9A-F]{8}$/);
  assert.equal(k.belegtePfade.size, 2);
  assert.equal([...k.belegteOrdner.values()].sort().join(), [sha(1), sha(2)].sort().join());
  assert.equal(s2.id, 2);
});

// ---- the waveform -------------------------------------------------------------------------------------------------------------------

const RAHMEN = [[1, 0.25, 0.5, 0.0625, 0.25, 0.04], [0, 0, 1, 1, 0, 0]];

test('welleAusCache decodes the file: peaks and RMS per band, low, mid, high interleaved', () => {
  const w = welleAusCache(welleDatei(RAHMEN));
  assert.equal(w.rahmen, 2);
  assert.equal(w.werte.length, 6);
  assert.equal(w.rms.length, 6);
  const q = (x) => entquantisiere(Math.round(255 * Math.sqrt(x)));
  assert.deepEqual([...w.werte].map((x) => Math.round(x * 1e4)), [1, 0.5, 0.25, 0, 1, 0].map((x) => Math.round(q(x) * 1e4)));
  assert.deepEqual([...w.rms].map((x) => Math.round(x * 1e4)), [0.25, 0.0625, 0.04, 0, 1, 0].map((x) => Math.round(q(x) * 1e4)));
  assert.ok(Math.abs(w.werte[0] - 1) < 1e-6, 'full scale stays 1');
  assert.throws(() => welleAusCache(Buffer.from('not a waveform file at all, not a waveform file')));
});

test('a cached waveform is used and nothing is computed', async () => {
  const z = mitRaster(1, { welle: { [sha(1)]: welleDatei(RAHMEN) }, rechnen: async () => { throw new Error('must not run'); } });
  const s = await baueSatz(z, sha(1), kontext(), { welleRechnen: true });
  assert.equal(s.welle.rahmen, 2);
  assert.equal(s.hinweise.includes('welle_fehlt'), false);
  assert.deepEqual(z.aufrufe.welleRechnen, []);
  assert.deepEqual(z.aufrufe.welleLesen[0].info, { groesse: 1000, mtimeMs: 1700000000000 });
});

test('with welleRechnen and no cache the computation runs once and its result is used', async () => {
  const z = mitRaster(1, { rechnen: async () => welleDatei(RAHMEN) });
  const s = await baueSatz(z, sha(1), kontext(), { welleRechnen: true });
  assert.equal(z.aufrufe.welleRechnen.length, 1);
  assert.deepEqual(z.aufrufe.welleRechnen[0], { sha: sha(1), pfad: '/lib/t1.mp3' });
  assert.equal(s.welle.rahmen, 2);
  assert.equal(s.hinweise.includes('welle_fehlt'), false);
});

test('without welleRechnen a miss is welle_fehlt and nothing is computed', async () => {
  const z = mitRaster(1, { rechnen: async () => welleDatei(RAHMEN) });
  const s = await baueSatz(z, sha(1), kontext());
  assert.equal(s.welle, null);
  assert.ok(s.hinweise.includes('welle_fehlt'));
  assert.deepEqual(z.aufrufe.welleRechnen, []);
});

test('a computation that throws gives welle null and welle_fehlt, the track is still returned', async () => {
  const z = mitRaster(1, { rechnen: async () => { throw new Error('ffmpeg rc 1'); } });
  const s = await baueSatz(z, sha(1), kontext(), { welleRechnen: true });
  assert.equal(s.welle, null);
  assert.ok(s.hinweise.includes('welle_fehlt'));
  assert.equal(s.titel, 'Title 1');
});

test('a cached file whose header fails counts as a miss, and so does a damaged computed result', async () => {
  const kaputt = welleDatei(RAHMEN).subarray(0, 40);
  const z = mitRaster(1, { welle: { [sha(1)]: kaputt }, rechnen: async () => welleDatei(RAHMEN) });
  const s = await baueSatz(z, sha(1), kontext(), { welleRechnen: true });
  assert.equal(z.aufrufe.welleRechnen.length, 1);
  assert.equal(s.welle.rahmen, 2);
  const z2 = mitRaster(1, { welle: { [sha(1)]: kaputt } });
  assert.ok((await baueSatz(z2, sha(1), kontext())).hinweise.includes('welle_fehlt'));
  const z3 = mitRaster(1, { rechnen: async () => kaputt });
  assert.equal((await baueSatz(z3, sha(1), kontext(), { welleRechnen: true })).welle, null);
});

// ---- the real access over stand-ins ------------------------------------------------------------------------------------------------

function ordner(t, name) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), name));
  const frei = (p) => { fs.chmodSync(p, 0o755); for (const e of fs.readdirSync(p, { withFileTypes: true })) if (e.isDirectory()) frei(path.join(p, e.name)); };
  t.after(() => { frei(d); fs.rmSync(d, { recursive: true, force: true }); });
  return d;
}
function echt(t, o = {}) {
  const wurzel = ordner(t, 'cdj-musik-');
  const eigen = ordner(t, 'cdj-eigen-');
  const studio = ordner(t, 'cdj-studio-');
  fs.mkdirSync(path.join(studio, 'welle'));
  const aufrufe = [];
  const katalog = { eintraegeMid: (m) => { aufrufe.push(['mid', m]); return [zeile(1)]; }, eintrag: (s) => { aufrufe.push(['sha', s]); return zeile(1); } };
  const sammlungen = { liste: () => [{ slug: 's', name: 'S', art: 'set', posten: 3 }],
    lies: (slug) => ({ name: 'S', art: 'set', posten: [{ id: 'a', art: 'track', material_id: mid(1) }, { id: 'b', art: 'loop', material_id: mid(2) },
      { id: 'c', art: 'track' }] }) };
  const inhalt = { liesSync: o.inhalt ?? (() => ({ eintraege: [{ s: 0 }] })) };
  const z = echterZugang({ katalog, sammlungen, inhalt, musikWurzel: wurzel, welleCueCache: studio, welleOrdner: eigen, cueDaten: '/c', hotcueOrdner: '/h' });
  return { z, wurzel, eigen, studio, aufrufe };
}
const SHA1 = sha(1);

test('echterZugang: ids and shas that are malformed never reach the catalog; the collection shows track postings only', (t) => {
  const { z, aufrufe } = echt(t);
  assert.deepEqual(z.katalogMid('XYZ'), []);
  assert.deepEqual(z.katalogMid(''), []);
  assert.equal(z.katalogSha('abc'), null);
  assert.deepEqual(aufrufe, []);
  assert.equal(z.katalogMid(mid(1)).length, 1);
  assert.deepEqual(z.sammlung('s').posten, [{ id: 'a', art: 'track', material_id: mid(1) }, { id: 'c', art: 'track', material_id: '' }]);
  assert.deepEqual(z.sammlungListe(), [{ slug: 's', name: 'S', art: 'set' }]);
});

test('echterZugang: the content view and a damaged content file', (t) => {
  assert.deepEqual(echt(t).z.inhalt(SHA1, 'beats'), { eintraege: [{ s: 0 }] });
  assert.equal(echt(t, { inhalt: () => null }).z.inhalt(SHA1, 'beats'), null);
  const kaputt = echt(t, { inhalt: () => { throw Object.assign(new Error('x'), { name: 'InhaltZugangFehler' }); } });
  assert.equal(kaputt.z.inhalt(SHA1, 'beats'), null);
  const bug = echt(t, { inhalt: () => { throw new TypeError('bug'); } });
  assert.throws(() => bug.z.inhalt(SHA1, 'beats'), TypeError);
});

test('echterZugang: datei is the stat of a regular file, a folder and a missing path are null', (t) => {
  const { z, wurzel } = echt(t);
  const f = path.join(wurzel, 'a.mp3');
  fs.writeFileSync(f, 'abc');
  const d = z.datei(f);
  assert.equal(d.groesse, 3);
  assert.equal(d.mtimeMs, fs.statSync(f).mtimeMs);
  assert.equal(z.datei(wurzel), null);
  assert.equal(z.datei(path.join(wurzel, 'none.mp3')), null);
});

test('echterZugang: the export-owned folder first, then the studio cue cache under the old key, read only, only below the music root', (t) => {
  const { z, wurzel, eigen, studio } = echt(t);
  const f = path.join(wurzel, 'Ordner', 'a.mp3');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, 'abc');
  const info = z.datei(f);
  assert.equal(z.welleLesen(SHA1, f, info), null, 'a miss everywhere');
  // the studio's cache, keyed by relative path, size and mtime
  const alt = welleDatei(RAHMEN);
  const name = welleCacheName(path.join('Ordner', 'a.mp3'), info.groesse, info.mtimeMs);
  fs.writeFileSync(path.join(studio, 'welle', `${name}.welle`), alt);
  fs.chmodSync(path.join(studio, 'welle'), 0o555);
  fs.chmodSync(studio, 0o555);
  const vorher = fs.readdirSync(path.join(studio, 'welle'));
  assert.deepEqual(z.welleLesen(SHA1, f, info), alt);
  // a file whose size changed misses; a file outside the music root never looks there
  assert.equal(z.welleLesen(SHA1, f, { ...info, groesse: info.groesse + 1 }), null);
  const draussen = path.join(eigen, 'x.mp3');
  fs.writeFileSync(draussen, 'abc');
  assert.equal(z.welleLesen(SHA1, draussen, z.datei(draussen)), null);
  // the export-owned file wins, keyed by sha alone
  const neu = welleDatei([[0.5, 0.5, 0.5, 0.5, 0.5, 0.5]]);
  fs.writeFileSync(path.join(eigen, `${SHA1}.welle`), neu);
  assert.deepEqual(z.welleLesen(SHA1, f, info), neu);
  assert.deepEqual(z.welleLesen(SHA1, draussen, z.datei(draussen)), neu, 'independent of path and mtime');
  assert.deepEqual(fs.readdirSync(path.join(studio, 'welle')), vorher, 'the studio cache was not written');
});

test('echterZugang: a damaged export-owned file falls through to the studio cache; a sha that is no digest is refused', (t) => {
  const { z, wurzel, eigen, studio } = echt(t);
  const f = path.join(wurzel, 'a.mp3');
  fs.writeFileSync(f, 'abc');
  const info = z.datei(f);
  fs.writeFileSync(path.join(eigen, `${SHA1}.welle`), Buffer.from('damaged'));
  const alt = welleDatei(RAHMEN);
  fs.writeFileSync(path.join(studio, 'welle', `${welleCacheName('a.mp3', info.groesse, info.mtimeMs)}.welle`), alt);
  assert.deepEqual(z.welleLesen(SHA1, f, info), alt);
  assert.throws(() => z.welleLesen('../escape', f, info), (e) => e instanceof CdjFehler);
  assert.throws(() => z.welleRechnen('../escape', f), (e) => e instanceof CdjFehler);
});

test('echterZugang: without a studio cache folder only the export-owned folder is read', (t) => {
  const wurzel = ordner(t, 'cdj-musik-');
  const eigen = ordner(t, 'cdj-eigen-');
  const z = echterZugang({ katalog: {}, sammlungen: {}, inhalt: {}, musikWurzel: wurzel, welleCueCache: null, welleOrdner: eigen,
    cueDaten: '', hotcueOrdner: '' });
  const f = path.join(wurzel, 'a.mp3');
  fs.writeFileSync(f, 'abc');
  assert.equal(z.welleLesen(SHA1, f, z.datei(f)), null);
});

test('a corrected key and tempo win over the catalog row on the stick; a detected one leaves the row', async () => {
  const tonart = (grad) => [{ s: 0, grundton: 0, intervalle: [1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0], name: 'Cm', grad }];
  const tempo = (grad) => [{ s: 0, viertel: 0, grad }, { s: 60, viertel: 174, grad }];
  const satz = async (grad) => {
    const z = zugang({ zeilen: [zeile(1, { bpm: 87, camelot: '8A' })], inhalt: { [sha(1)]: { beats: beats(8, 174), tonarten: tonart(grad), tempo: tempo(grad) } } });
    return baueSatz(z, sha(1), kontext());
  };
  const roh = await satz('erkannt');
  assert.deepEqual([roh.tonart, roh.bpm_x100], ['8A', 8700]);
  const hand = await satz('justiert');
  assert.deepEqual([hand.tonart, hand.bpm_x100], ['5A', 17400]);
});
