// Cue sources and derived memory cues (Task 12): the cue file wins, the deck store is the fallback, memory cues are derived and optional, every
// time passes through the time base. Everything runs on in-memory fakes and temp folders; one end-to-end test uses the generated fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cuesVon, baueSatz, echterZugang } from '../source.ts';
import { farbeNaechste } from '../anlz/cues.ts';
import { dateiName, sha1ErsteMib } from '../../cues/store.ts';
import { viertelZuSekunde } from '../../ui/inhalt/time.ts';
import { parseArgs, laufe } from '../export_main.ts';
import { GRUND_TEXT } from '../reasons.ts';
import { baueFixtur, mitCues } from './fixtur.ts';
import { sha, mid, zeile, beats, zugang, kontext, TEMPO_ZWEI } from './source_helpers.mjs';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const ANLZ_ORAKEL = path.join(HIER, 'orakel', 'anlz_orakel.py');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-quelle-cues-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const neuerOrdner = (name) => { const p = path.join(tmp, name); fs.mkdirSync(p, { recursive: true }); return p; };

const fixtur = await baueFixtur(neuerOrdner('quelle'));     // generated audio (ffmpeg); used by the last test only

const unverschoben = (s) => s * 1000;
const verschoben = (s) => s * 1000 + 48;                     // a synthetic time base shift of 48 ms (the measured kind)
const aufruf = (z, o = {}) => cuesVon(z, sha(1), { pfad: '/lib/t1.mp3', zeit: unverschoben, raster: null, memoryAbleiten: false, ...o });
const kurz = (cues) => cues.map((c) => [c.art, c.slot, c.ms, c.loop_ms]);

// ---- the cue file ---------------------------------------------------------------------------------------------------------------------

const DATEI3 = { passt: true, cues: [
  { slot: 3, s: 30.1234, name: 'Third' },
  { slot: 1, s: 10, name: 'Intro', farbe: '#ff0000' },
  { slot: 2, s: 20.0004, ende_s: 28.0004, farbe: 'red' },
  { slot: 9, s: 40 },                                         // not a hot cue slot
] };
const DECK1 = { fassung: 1, basis_bpm: 120, versatz_frames: 0, hotcues: { 1: { quell_beat: 8, art: 'shot' } } };

test('a cue file with three cues and a loop wins over deck cues; times go through the time base and the loop is a length', () => {
  const z = zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': DATEI3 }, deck: { [mid(1)]: DECK1 }, inhalt: { [sha(1)]: { tempo: TEMPO_ZWEI } } });
  const r = aufruf(z, { zeit: verschoben });
  assert.equal(r.quelle, 'cue_datei');
  assert.deepEqual(kurz(r.cues), [['hot', 1, 10048, null], ['hot', 2, 20048, 8000], ['hot', 3, 30171, null]]);
  assert.deepEqual(r.cues[0].farbe_rgb, [255, 0, 0]);
  assert.equal(r.cues[0].farbe_id, farbeNaechste([255, 0, 0]));
  assert.equal(r.cues[0].farbe_id, 0x29);
  assert.equal(r.cues[0].name, 'Intro');
  assert.deepEqual([r.cues[1].farbe_rgb, r.cues[1].farbe_id, r.cues[1].name], [null, 0, '']);
  assert.deepEqual(r.hinweise, []);
  assert.deepEqual(z.aufrufe.cueDatei, [{ rel: 't1.mp3', pfad: '/lib/t1.mp3' }]);
  assert.deepEqual(z.aufrufe.deckHotcues, [], 'the deck is not asked when the cue file wins');
});

test('an unshifted kind keeps the seconds as they are', () => {
  const z = zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': DATEI3 } });
  assert.deepEqual(kurz(aufruf(z, { zeit: unverschoben }).cues), [['hot', 1, 10000, null], ['hot', 2, 20000, 8000], ['hot', 3, 30123, null]]);
});

test('a cue file that does not match the audio is cue_datei_veraltet and the deck is tried', () => {
  const z = zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': { ...DATEI3, passt: false } }, deck: { [mid(1)]: DECK1 },
    inhalt: { [sha(1)]: { tempo: TEMPO_ZWEI } } });
  const r = aufruf(z);
  assert.equal(r.quelle, 'deck');
  assert.deepEqual(kurz(r.cues), [['hot', 1, 4000, null]]);
  assert.ok(r.hinweise.includes('cue_datei_veraltet'));
  const ohne = aufruf(zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': { ...DATEI3, passt: false } } }));
  assert.deepEqual([ohne.quelle, ohne.cues, ohne.hinweise], ['keine', [], ['cue_datei_veraltet']]);
});

test('an empty cue file falls through to the deck without a warning; so does a missing one', () => {
  const inhalt = { [sha(1)]: { tempo: TEMPO_ZWEI } };
  for (const cueDateien of [{ 't1.mp3': { passt: true, cues: [] } }, {}]) {
    const r = aufruf(zugang({ zeilen: [zeile(1)], cueDateien, deck: { [mid(1)]: DECK1 }, inhalt }));
    assert.equal(r.quelle, 'deck');
    assert.ok(!r.hinweise.includes('cue_datei_veraltet'));
  }
});

test('hot cue slots outside 1..8, repeated slots and bad times are dropped, never thrown', () => {
  const cues = [{ slot: 0, s: 1 }, { slot: 1.5, s: 2 }, { slot: 4, s: 3 }, { slot: 4, s: 4 }, { slot: 5, s: NaN }, { slot: 6, s: 'x' }, { slot: 7, s: 7 }];
  const r = aufruf(zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': { passt: true, cues } } }));
  assert.deepEqual(kurz(r.cues), [['hot', 4, 3000, null], ['hot', 7, 7000, null]]);
});

test('a track outside the music root has no cue file and says so; a source that does not know cues stays silent', () => {
  const z = zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': DATEI3 } });
  const r = aufruf(z, { pfad: '/elsewhere/t1.mp3' });
  assert.deepEqual([r.quelle, r.cues, r.hinweise], ['keine', [], ['cue_ohne_musikwurzel']]);
  assert.deepEqual(z.aufrufe.cueDatei, []);
  const stumm = aufruf(zugang({ zeilen: [zeile(1)] }), { pfad: '/elsewhere/t1.mp3' });
  assert.deepEqual([stumm.quelle, stumm.cues, stumm.hinweise], ['keine', [], []]);
});

test('a source that throws while looking for cues yields no cues instead of aborting', () => {
  const z = zugang({ zeilen: [zeile(1)], cueDateien: {} });
  z.cueDatei = () => { throw new Error('disk gone'); };
  const r = aufruf(z);
  assert.deepEqual([r.quelle, r.cues], ['keine', []]);
});

// ---- the deck store -------------------------------------------------------------------------------------------------------------------

const FPB = 48000 * 60 / 120;                                // frames per beat at the base tempo of 120 BPM
const deckZ = (deck, tempo = TEMPO_ZWEI) => zugang({ zeilen: [zeile(1)], deck: { [mid(1)]: deck }, inhalt: { [sha(1)]: tempo ? { tempo } : {} } });

test('a deck shot lands on the source second of its map beat; the grid offset moves it by its fraction of a beat', () => {
  const r = aufruf(deckZ(DECK1));
  assert.equal(r.quelle, 'deck');
  assert.deepEqual(kurz(r.cues), [['hot', 1, 4000, null]]);
  assert.equal(r.cues[0].ms, Math.round(viertelZuSekunde(TEMPO_ZWEI, 8) * 1000));
  const halb = aufruf(deckZ({ ...DECK1, versatz_frames: FPB / 2 }));
  assert.equal(halb.cues[0].ms, 4250, 'half a beat later (a beat is 500 ms in the first segment)');
  const zurueck = aufruf(deckZ({ ...DECK1, versatz_frames: -FPB }));
  assert.equal(zurueck.cues[0].ms, 3500);
});

test('a deck loop has the length of its beats in the segment it sits in; the default is four beats; a shot has no loop', () => {
  const r = aufruf(deckZ({ ...DECK1, hotcues: {
    1: { quell_beat: 4, art: 'loop', laenge: 4 },            // first segment, 500 ms a beat
    2: { quell_beat: 20, art: 'loop', laenge: 4 },           // second segment, 400 ms a beat
    3: { quell_beat: 4, art: 'loop' },                       // default length
    4: { quell_beat: 4, art: 'shot', laenge: 4 },
    5: { quell_beat: 20, art: 'loop', laenge: 2 },
  } }));
  assert.deepEqual(kurz(r.cues), [['hot', 1, 2000, 2000], ['hot', 2, 9600, 1600], ['hot', 3, 2000, 2000], ['hot', 4, 2000, null], ['hot', 5, 9600, 800]]);
});

test('deck cues carry the approximation hint, name and color; slots outside 1..8 and broken entries are dropped', () => {
  const r = aufruf(deckZ({ ...DECK1, hotcues: {
    1: { quell_beat: 8, art: 'shot', name: 'Kick', farbe: '#00ff00' }, 0: { quell_beat: 2, art: 'shot' }, 9: { quell_beat: 3, art: 'shot' },
    x: { quell_beat: 3, art: 'shot' }, 2: { quell_beat: 'a', art: 'shot' }, 3: null,
  } }));
  assert.deepEqual(kurz(r.cues), [['hot', 1, 4000, null]]);
  assert.deepEqual([r.cues[0].name, r.cues[0].farbe_rgb, r.cues[0].farbe_id], ['Kick', [0, 255, 0], farbeNaechste([0, 255, 0])]);
  assert.ok(r.hinweise.includes('deck_cues_naeherung'));
  assert.ok(!aufruf(zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': DATEI3 } })).hinweise.includes('deck_cues_naeherung'));
});

test('deck cues without a usable tempo view give no cues and tempo_fehlt', () => {
  for (const tempo of [null, [{ s: 0, viertel: 0 }]]) {
    const r = aufruf(deckZ(DECK1, tempo));
    assert.deepEqual([r.quelle, r.cues, r.hinweise], ['keine', [], ['tempo_fehlt']]);
  }
});

test('the deck is only a fallback: no deck entry, no hint, no cues', () => {
  const r = aufruf(zugang({ zeilen: [zeile(1)], deck: {} }));
  assert.deepEqual([r.quelle, r.cues, r.hinweise], ['keine', [], []]);
  assert.deepEqual(aufruf(zugang({ zeilen: [zeile(1)] })).hinweise, []);
});

// ---- the real access: deck store over temp folders ---------------------------------------------------------------------------------------

function deckOrdner(name) {
  const w = neuerOrdner(name);
  const o = { bestand: path.join(w, 'bestand'), hotcues: path.join(w, 'hotcues'), raster: path.join(w, 'raster') };
  for (const p of Object.values(o)) fs.mkdirSync(p, { recursive: true });
  return o;
}
const legeFassung = (o, m, basis, r) => {
  fs.mkdirSync(path.join(o.bestand, m, 'fassungen', `${basis}_r${r}`), { recursive: true });
  fs.writeFileSync(path.join(o.bestand, m, 'fassungen', `${basis}_r${r}`, 'fassung.json'), '{}');
};
const legeCues = (o, m, basis, r, inhalt) => fs.writeFileSync(path.join(o.hotcues, `${m}_${basis}_r${r}.json`), JSON.stringify(inhalt));
const legeRaster = (o, m, basis, r, v) => fs.writeFileSync(path.join(o.raster, `${m}_${basis}_r${r}.json`), JSON.stringify({ versatz_frames: v }));
const echt = (o, extra = {}) => echterZugang({ katalog: {}, sammlungen: {}, inhalt: {}, musikWurzel: path.join(tmp, 'lib'), welleCueCache: null,
  welleOrdner: path.join(tmp, 'welle'), cueDaten: path.join(tmp, 'cue'), hotcueOrdner: o.hotcues, bestand: o.bestand, rasterOrdner: o.raster, ...extra });

test('the real deckHotcues takes the newest version with its own hotcue file and reads the offset of that same version', () => {
  const o = deckOrdner('deck-a');
  const m = mid(5);
  legeFassung(o, m, 128000, 1); legeFassung(o, m, 128000, 2);
  legeCues(o, m, 128000, 1, { 1: { quell_beat: 8, art: 'shot' }, 2: { quell_beat: 16, art: 'loop', laenge: 8, name: 'L' } });
  legeRaster(o, m, 128000, 1, 300);
  legeRaster(o, m, 128000, 2, 999);                           // r2 has an offset but no hotcue file: no inheritance, r1 is read with its own
  const r = echt(o).deckHotcues(m);
  assert.deepEqual(r, { fassung: 1, basis_bpm: 128, versatz_frames: 300,
    hotcues: { 1: { quell_beat: 8, art: 'shot' }, 2: { quell_beat: 16, art: 'loop', laenge: 8, name: 'L' } } });
});

test('the real deckHotcues skips a newer version whose file holds no slot, and sorts by base tempo before the number', () => {
  const o = deckOrdner('deck-b');
  const m = mid(6);
  legeFassung(o, m, 128000, 1); legeFassung(o, m, 128000, 2); legeFassung(o, m, 125000, 9);
  legeCues(o, m, 128000, 1, { 4: { quell_beat: 4, art: 'shot' } });
  legeCues(o, m, 128000, 2, {});                              // newer, own file, every cue deleted: nothing to export from it
  legeCues(o, m, 125000, 9, { 1: { quell_beat: 1, art: 'shot' } });
  assert.equal(echt(o).deckHotcues(m).fassung, 1);
  assert.equal(echt(o).deckHotcues(m).basis_bpm, 128, 'a higher base tempo is newer than a higher number on a lower one');
  legeFassung(o, m, 130000, 1);
  legeCues(o, m, 130000, 1, { 2: { quell_beat: 2, art: 'shot' } });
  assert.equal(echt(o).deckHotcues(m).basis_bpm, 130);
});

test('the real deckHotcues: no store, an unknown or malformed material, a folder without fassung.json and no hotcue file all give null', () => {
  const o = deckOrdner('deck-c');
  assert.equal(echt(o).deckHotcues(mid(7)), null);
  assert.equal(echt(o, { bestand: undefined }).deckHotcues(mid(7)), null);
  assert.equal(echt(o).deckHotcues('../etc'), null);
  fs.mkdirSync(path.join(o.bestand, mid(7), 'fassungen', '120000_r1'), { recursive: true });   // no fassung.json: not a version
  legeCues(o, mid(7), 120000, 1, { 1: { quell_beat: 1, art: 'shot' } });
  assert.equal(echt(o).deckHotcues(mid(7)), null);
  legeFassung(o, mid(8), 120000, 1);                          // a version without any hotcue file
  assert.equal(echt(o).deckHotcues(mid(8)), null);
});

test('the real deckHotcues without a raster folder reads offset 0', () => {
  const o = deckOrdner('deck-d');
  legeFassung(o, mid(9), 120000, 1);
  legeCues(o, mid(9), 120000, 1, { 1: { quell_beat: 1, art: 'shot' } });
  assert.equal(echt(o, { rasterOrdner: undefined }).deckHotcues(mid(9)).versatz_frames, 0);
});

// ---- the real access: cue files -------------------------------------------------------------------------------------------------------

test('the real cueDatei reads the file by sha1(pfad_rel), checks size and the hash of the first MiB, and maps the entries', () => {
  const wurzel = neuerOrdner('lib');
  const daten = neuerOrdner('cue');
  const rel = path.join('sub', 'x.mp3');
  const abs = path.join(wurzel, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.alloc(5000, 7));
  const inhalt = { schema: 'djk.cues/1', schluessel: { pfad_rel: rel, groesse: 5000, sha1_erste_mib: sha1ErsteMib(abs) },
    cues: [{ slot: 1, s: 1.5, quell_beat: 3, takt: 1, schlag: 1, name: 'A', farbe: '#2fd6c3', quantisiert: true, gesetzt: 'x' },
      { slot: 2, s: 4, ende_s: 6, laenge_takte: 1, name: '', farbe: '#ff0000', quantisiert: true, gesetzt: 'x' }] };
  fs.writeFileSync(path.join(daten, dateiName(rel)), JSON.stringify(inhalt));
  const o = deckOrdner('cue-real');
  const z = echt(o, { musikWurzel: wurzel, cueDaten: daten });
  const r = z.cueDatei(rel, abs);
  assert.equal(r.passt, true);
  assert.deepEqual(r.cues, [{ slot: 1, s: 1.5, name: 'A', farbe: '#2fd6c3' }, { slot: 2, s: 4, name: '', farbe: '#ff0000', ende_s: 6 }]);
  assert.equal(z.cueDatei(path.join('sub', 'other.mp3'), path.join(wurzel, 'sub', 'other.mp3')), null, 'no file for that name');
  fs.appendFileSync(abs, 'x');                                // size changed
  assert.equal(z.cueDatei(rel, abs).passt, false);
  fs.writeFileSync(abs, Buffer.alloc(5000, 8));              // same size, other content
  assert.equal(z.cueDatei(rel, abs).passt, false);
  fs.rmSync(abs);                                             // the audio is gone: the seam says null, never throws
  assert.equal(z.cueDatei(rel, abs), null);
});

// ---- memory cues ----------------------------------------------------------------------------------------------------------------------

const RASTER = [{ ms: 500, nr: 1, tempo_x100: 12000 }, { ms: 1000, nr: 2, tempo_x100: 12000 }, { ms: 1500, nr: 3, tempo_x100: 12000 }];
const abschnitte = (...p) => ({ [sha(1)]: { abschnitte: p.map(([name, von_s]) => ({ name, von_s, bis_s: von_s + 8 })) } });
const memZ = (extra = {}) => zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': { passt: true, cues: [] } }, ...extra });
const mem = (cues) => cues.filter((c) => c.art === 'memory').map((c) => [c.ms, c.name]);

test('memory cues: bar one plus the boundaries of drop, break and outro, by time, with no loop and slot 0', () => {
  const z = memZ({ inhalt: abschnitte(['intro', 0], ['Drop', 32], ['voll', 50], ['break', 64], ['OUTRO', 96], ['unbekannt', 100]) });
  const r = aufruf(z, { raster: RASTER, memoryAbleiten: true });
  assert.deepEqual(mem(r.cues), [[500, ''], [32000, 'Drop'], [64000, 'break'], [96000, 'OUTRO']]);
  assert.ok(r.cues.every((c) => c.art === 'memory' && c.slot === 0 && c.loop_ms === null && c.farbe_rgb === null && c.farbe_id === 0));
});

test('memory cue times pass through the time base like every other time', () => {
  const z = memZ({ inhalt: abschnitte(['drop', 32]) });
  assert.deepEqual(mem(aufruf(z, { raster: RASTER, memoryAbleiten: true, zeit: verschoben }).cues), [[500, ''], [32048, 'drop']]);
});

test('memory cues are off by default and with the flag off', () => {
  const z = memZ({ inhalt: abschnitte(['drop', 32]) });
  assert.deepEqual(aufruf(z, { raster: RASTER }).cues, []);
  assert.deepEqual(aufruf(z, { raster: RASTER, memoryAbleiten: false }).cues, []);
});

test('without a grid there is no bar-one cue (a null or empty raster); the section cues remain', () => {
  const z = memZ({ inhalt: abschnitte(['drop', 32]) });
  for (const raster of [null, []]) assert.deepEqual(mem(aufruf(z, { raster, memoryAbleiten: true }).cues), [[32000, 'drop']]);
  assert.deepEqual(aufruf(memZ(), { raster: null, memoryAbleiten: true }).cues, [], 'nothing to derive at all');
});

test('a memory cue never sits on a hot cue time and never within 1 ms of an earlier memory cue', () => {
  const heiss = { passt: true, cues: [{ slot: 1, s: 32 }, { slot: 2, s: 0.5 }] };
  const z = memZ({ cueDateien: { 't1.mp3': heiss }, inhalt: abschnitte(['drop', 32], ['break', 40], ['outro', 40.001], ['drop', 40.0014], ['break', 41]) });
  const r = aufruf(z, { raster: RASTER, memoryAbleiten: true });
  assert.deepEqual(mem(r.cues), [[40000, 'break'], [41000, 'break']], 'bar one (500) is hot cue 2, 32000 is hot cue 1, 40001 and 40001 are close to 40000');
  assert.deepEqual(kurz(r.cues.filter((c) => c.art === 'hot')), [['hot', 1, 32000, null], ['hot', 2, 500, null]]);
});

test('at most ten memory cues are kept, the earliest', () => {
  const p = Array.from({ length: 14 }, (_, i) => ['drop', 10 + i * 5]);
  const r = aufruf(memZ({ inhalt: abschnitte(...p) }), { raster: RASTER, memoryAbleiten: true });
  const m = mem(r.cues);
  assert.equal(m.length, 10);
  assert.deepEqual(m.map(([ms]) => ms), [500, ...p.slice(0, 9).map(([, s]) => s * 1000)]);
});

test('sections with a bad time or a bad name are ignored', () => {
  const kaputt = [{ name: 'drop', von_s: 'a' }, { name: 5, von_s: 3 }, { von_s: 4 }, null, { name: 'drop', von_s: 12 }];
  const z = memZ({ inhalt: { [sha(1)]: { abschnitte: kaputt } } });
  assert.deepEqual(mem(aufruf(z, { memoryAbleiten: true }).cues), [[12000, 'drop']]);
});

// ---- baueSatz end to end ----------------------------------------------------------------------------------------------------------------

test('baueSatz: cues of a cue file come out sorted hot first (by slot) then memory, with the time base applied', async () => {
  const z = zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': { passt: true, cues: [{ slot: 3, s: 30, name: 'C' }, { slot: 1, s: 10, name: 'A' }] } },
    inhalt: { [sha(1)]: { beats: beats(40), abschnitte: [{ name: 'drop', von_s: 8, bis_s: 16 }] } } });
  const t = await baueSatz(z, sha(1), kontext(), { welleRechnen: false, memoryAbleiten: true, versatzSamples: 441 });   // 441 samples at 44.1 kHz = 10 ms
  assert.deepEqual(kurz(t.cues), [['hot', 1, 10010, null], ['hot', 3, 30010, null], ['memory', 0, 10, null], ['memory', 0, 8010, null]]);
  assert.equal(t.raster[0].ms, 10, 'the grid and the memory cue of bar one agree');
  const aus = await baueSatz(z, sha(1), kontext(), { welleRechnen: false, versatzSamples: 441 });
  assert.deepEqual(kurz(aus.cues), [['hot', 1, 10010, null], ['hot', 3, 30010, null]], 'memory cues default to off in the library');
});

test('baueSatz: warnings of the cue sources join the hints of the track', async () => {
  const z = zugang({ zeilen: [zeile(1)], cueDateien: { 't1.mp3': { passt: false, cues: [{ slot: 1, s: 1 }] } }, deck: { [mid(1)]: DECK1 },
    inhalt: { [sha(1)]: { beats: beats(40), tempo: TEMPO_ZWEI } } });
  const t = await baueSatz(z, sha(1), kontext(), { welleRechnen: false });
  assert.deepEqual(kurz(t.cues), [['hot', 1, 4048, null]], 'the deck cue passed through the time base of the measured kind (+48 ms)');
  for (const h of ['cue_datei_veraltet', 'deck_cues_naeherung']) assert.ok(t.hinweise.includes(h), h);
});

test('baueSatz: a source that has neither new method behaves as before, with empty cues and no new hint', async () => {
  const z = zugang({ zeilen: [zeile(1)], inhalt: { [sha(1)]: { beats: beats(40) } } });
  assert.equal(z.cueDatei, undefined);
  assert.equal(z.deckHotcues, undefined);
  const t = await baueSatz(z, sha(1), kontext(), { welleRechnen: false, memoryAbleiten: true });
  assert.deepEqual(t.cues.map((c) => c.art), ['memory'], 'only the bar-one memory cue, derived from the grid');
  const t2 = await baueSatz(z, sha(1), kontext(), { welleRechnen: false });
  assert.deepEqual(t2.cues, []);
  assert.ok(!t2.hinweise.some((h) => /cue|tempo_fehlt/.test(h)));
});

// ---- reason texts and the command line ------------------------------------------------------------------------------------------------

test('the four new reason codes have English texts', () => {
  for (const c of ['cue_datei_veraltet', 'cue_ohne_musikwurzel', 'deck_cues_naeherung', 'tempo_fehlt']) {
    assert.match(GRUND_TEXT[c] ?? '', /^[\x20-\x7e]{12,}$/, c);
  }
});

test('--memory-cues is a flag, off by default', () => {
  assert.equal(parseArgs(['--ordner', '/x', '--sha', 'a']).memoryCues, false);
  assert.equal(parseArgs(['--ordner', '/x', '--sha', 'a', '--memory-cues']).memoryCues, true);
});

// ---- the command line on the fixture ----------------------------------------------------------------------------------------------------

const orakel = (datei) => JSON.parse(execFileSync('python3', ['-I', ANLZ_ORAKEL, datei], { encoding: 'utf8', maxBuffer: 64 << 20 }));
const liste = (doc, nr) => doc.abschnitte.filter((a) => a.tag === 'PCOB')[nr].felder.cues.map((c) => [c.hot, c.zeit, c.schleife]);

function findeDat(wurzel) {
  const aus = [];
  const geh = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const q = path.join(p, e.name);
      if (e.isDirectory()) geh(q); else if (e.name.endsWith('.DAT')) aus.push(q);
    }
  };
  geh(path.join(wurzel, 'PIONEER', 'USBANLZ'));
  assert.equal(aus.length, 1, 'one track, one .DAT');
  return aus[0];
}

async function stickMit(name, z, extra) {
  const ziel = neuerOrdner(name);
  await laufe(['--ordner', ziel, '--cache', path.join(tmp, 'cache'), '--datum', '2026-01-02', '--sha', fixtur.tracks[0].sha, ...extra], z);
  return orakel(findeDat(ziel));
}

test('on the fixture the cue file reaches the .DAT; memory cues appear only with --memory-cues', async () => {
  const z = mitCues(fixtur);
  const ohne = await stickMit('stick-ohne', z, []);
  // hot cues in the time base of the measured kind (2109 samples = 48 ms); the loop of cue 2 ends at 4 s, i.e. at 4048
  assert.deepEqual(liste(ohne, 0), [[1, 1048, 0], [2, 2048, 4048]]);
  assert.deepEqual(liste(ohne, 1), [], 'no memory cues without the flag');
  const mit = await stickMit('stick-mit', z, ['--memory-cues']);
  assert.deepEqual(liste(mit, 0), liste(ohne, 0));
  assert.deepEqual(liste(mit, 1), [[0, 48, 0], [0, 4048, 0]], 'bar one and the drop');
  const plain = await stickMit('stick-plain', fixtur, ['--memory-cues']);
  assert.deepEqual(liste(plain, 0), [], 'the plain fixture has no cue source');
  assert.deepEqual(liste(plain, 1), [[0, 48, 0]], 'only bar one, derived from the grid');
});
