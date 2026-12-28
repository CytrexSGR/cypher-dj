// Import of a collection.nml file: reading (several format versions, damaged entries), the MP3 time shift, cues on our grid, playlists to
// collections, keys and comments to empty tags, a second import. All files are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readNml, camelotOf, NmlError } from '../nml/read.ts';
import { mp3StartTime, shiftSeconds } from '../nml/offset.ts';
import { beatAt, placeCues, mergePads } from '../nml/grid.ts';
import { NmlTakeover } from '../nml/takeover.ts';
import { KollektionSpeicher } from '../collections/store.ts';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const sha = (n) => n.toString(16).padStart(64, '0');

/** A made-up MPEG-1 layer III stereo file at 44.1 kHz, with an Info header that names `delay` samples (null: no header). */
function mp3(delay, size = 4096) {
  const b = Buffer.alloc(size);
  b.writeUInt32BE(0xfffb9000, 0);
  if (delay !== null) {
    b.write('Info', 36, 'latin1');
    b.writeUInt32BE(0x0f, 40);
    const tag = 44 + 4 + 4 + 100 + 4;
    b.write('LAME3.100', tag, 'latin1');
    b[tag + 21] = delay >> 4;
    b[tag + 22] = (delay & 15) << 4;
  }
  return b;
}
const SHIFT = 2 * 1105 / 44100;   // 50.11 ms

const entry = ({ file, dir = '/:Music/:Set/:', volume = 'D:', sizeKb = 4, dur = 240, cues = '', key = '', comment = '', stars = 0, title = 'T' }) =>
  `<ENTRY TITLE="${title}" ARTIST="A"><LOCATION DIR="${dir}" FILE="${file}" VOLUME="${volume}"></LOCATION>`
  + `<INFO BITRATE="320000" COMMENT="${comment}" PLAYTIME="${dur}" RANKING="${stars * 51}" FILESIZE="${sizeKb}"></INFO>`
  + `<TEMPO BPM="120.000000" BPM_QUALITY="100"></TEMPO>${key}${cues}</ENTRY>\n`;
const cue = (type, startMs, pad = -1, lenMs = 0, name = 'n.n.') =>
  `<CUE_V2 NAME="${name}" DISPL_ORDER="0" TYPE="${type}" START="${startMs}" LEN="${lenMs}" REPEATS="-1" HOTCUE="${pad}"></CUE_V2>`;
const playlist = (name, keys) => `<NODE TYPE="PLAYLIST" NAME="${name}"><PLAYLIST ENTRIES="${keys.length}" TYPE="LIST">`
  + keys.map((k) => `<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${k}"></PRIMARYKEY></ENTRY>`).join('') + '</PLAYLIST></NODE>';
const nml = (entries, lists = '', version = 19) => `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="${version}">`
  + `<HEAD COMPANY="x" PROGRAM="y"></HEAD><COLLECTION ENTRIES="${entries.length}">${entries.join('')}</COLLECTION>`
  + `<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1">${lists}</SUBNODES></NODE></PLAYLISTS></NML>`;

test('reads versions 14 and 20, keys in every notation, comments, stars and playlists in folders', () => {
  for (const version of [14, 19, 20]) {
    const r = readNml(nml([
      entry({ file: 'a &amp; b.mp3', key: '<MUSICAL_KEY VALUE="21"></MUSICAL_KEY>', comment: 'peak &quot;time&quot;', stars: 5,
        cues: `${cue(4, 100, 0, 0, 'AutoGrid')}<CUE_V2 NAME="drop" TYPE="0" START="8000" LEN="0" HOTCUE="2"><GRID BPM="120"></GRID></CUE_V2>` }),
      `<ENTRY TITLE="open"><LOCATION DIR="/:x/:" FILE="c.wav" VOLUME="Macintosh HD"/><INFO KEY="1m"/></ENTRY>`,
    ], `<NODE TYPE="FOLDER" NAME="Techno"><SUBNODES COUNT="3">${playlist('Peak', ['D:/:Music/:Set/:a &amp; b.mp3'])}${playlist('_LOOPS', [])}`
      + '<NODE TYPE="SMARTLIST" NAME="smart"><SMARTLIST></SMARTLIST></NODE></SUBNODES></NODE>', version));
    assert.equal(r.version, String(version));
    const [a, c] = r.tracks;
    assert.equal(a.file, 'a & b.mp3');
    assert.equal(a.dir, 'Music/Set');
    assert.equal(a.camelot, '8A');   // value 21 = A minor
    assert.equal(a.comment, 'peak "time"');
    assert.equal(a.stars, 5);
    assert.deepEqual(a.cues.map((q) => [q.kind, q.startMs, q.pad, q.name]), [['grid', 100, 1, ''], ['cue', 8000, 3, 'drop']]);
    assert.equal(c.camelot, '8A');   // open key 1m
    assert.deepEqual(r.playlists, [{ name: 'Peak', folders: ['Techno'], refs: ['D:/:Music/:Set/:a & b.mp3'] }]);
    assert.equal(r.playlists[0].refs[0], a.ref);
    assert.equal(r.smartSkipped, 1);
  }
  assert.deepEqual(['8A', '1d', 'Am', 'C', 'F#m', 'Db', 'H', ''].map((k) => camelotOf(null, k)), ['8A', '8B', '8A', '8B', '11A', '3B', null, null]);
  assert.deepEqual([0, 11, 12, 21].map((v) => camelotOf(v, undefined)), ['8B', '1B', '5A', '8A']);
});

test('damaged entries are skipped and counted, a cut-off file keeps what is before the cut', () => {
  const good = entry({ file: 'ok.mp3', cues: cue(0, 1000, 0) });
  const r = readNml(nml([
    '<ENTRY TITLE="no location"><INFO PLAYTIME="10"></INFO></ENTRY>',
    '<ENTRY TITLE="bad"><LOCATION DIR="/:x/:" FILE="bad.mp3"/><CUE_V2 TYPE="nine" START="x"/><INFO FILESIZE="abc" PLAYTIME="" <<broken></ENTRY>',
    good,
  ]));
  assert.deepEqual(r.tracks.map((t) => t.file), ['bad.mp3', 'ok.mp3']);
  assert.equal(r.broken, 2);
  assert.equal(r.tracks[0].sizeKb, null);
  const whole = nml([good, entry({ file: 'second.mp3' })]);
  assert.deepEqual(readNml(whole.slice(0, whole.indexOf('second.mp3') + 30)).tracks.map((t) => t.file), ['ok.mp3', 'second.mp3']);
  assert.throws(() => readNml('<html></html>'), NmlError);
  assert.throws(() => readNml(''), NmlError);
});

test('MP3 shift: twice the start time when the header names the delay, nothing without header or for other formats', (t) => {
  assert.ok(Math.abs(mp3StartTime(mp3(576)) - 1105 / 44100) < 1e-9);
  assert.equal(mp3StartTime(mp3(null)), 0);
  assert.equal(mp3StartTime(Buffer.alloc(1000)), null);
  const d = tmp(t);
  const id3 = Buffer.alloc(10 + 20000);
  id3.write('ID3', 0, 'latin1'); id3[3] = 3; id3[7] = (20000 >> 14) & 127; id3[8] = (20000 >> 7) & 127; id3[9] = 20000 & 127;   // a cover picture in front
  fs.writeFileSync(path.join(d, 'a.mp3'), Buffer.concat([id3, mp3(576)]));
  fs.writeFileSync(path.join(d, 'b.mp3'), mp3(null));
  assert.ok(Math.abs(shiftSeconds(path.join(d, 'a.mp3')) - SHIFT) < 1e-9);
  fs.writeFileSync(path.join(d, 'two-tags.mp3'), Buffer.concat([id3, id3, mp3(576)]));   // a second tag program put its own tag in front
  assert.ok(Math.abs(shiftSeconds(path.join(d, 'two-tags.mp3')) - SHIFT) < 1e-9);
  assert.ok(Math.abs(shiftSeconds(path.join(d, 'a.mp3')) - 0.050114) < 1e-6);
  assert.equal(shiftSeconds(path.join(d, 'b.mp3')), 0);
  assert.equal(shiftSeconds(path.join(d, 'c.flac')), 0);
  assert.equal(shiftSeconds(path.join(d, 'gone.mp3')), null);
});

// 120 bpm, beat 0 at second 0.5
const MAP = Array.from({ length: 481 }, (_, i) => [0.5 + i * 0.5, i]);
const c = (kind, startMs, pad = null, lengthMs = 0, name = '') => ({ kind, startMs, lengthMs, pad, name });

test('cues and loops land on our beats', () => {
  assert.equal(beatAt(MAP, 0), -1);
  assert.equal(beatAt(MAP, 1000), 1999);
  const p = placeCues([c('cue', 8500 + 50.1 + 8, 1), c('cue', 8750 + 50.1, 2), c('loop', 16500 + 50.1, null, 2000, 'x'), c('loop', 20500, 3, 100),
    c('loop', 24500, 4, 1500), c('grid', 500)], MAP, SHIFT);
  assert.deepEqual(p.map((x) => x.cue), [
    { quell_beat: 16, art: 'shot' },                  // 8 ms next to the beat: on the beat
    { quell_beat: 16.5, art: 'shot' },                // meant to be off the beat: stays
    { quell_beat: 32, art: 'loop', laenge: 4, name: 'x' },
    { quell_beat: 39.8998, art: 'shot' },             // a loop shorter than a beat is kept as a cue
    { quell_beat: 47.8998, art: 'loop', laenge: 4 },  // 3 beats: the nearest length of our loops
  ]);
  assert.equal(placeCues([c('cue', 8500)], MAP, 0, 0.25)[0].cue.quell_beat, 15.75);   // grid correction of this track
});

test('pads: what is set here stays, also taken-over suggestions, imported cues fill empty pads only, nothing comes back', () => {
  const own = { 1: { quell_beat: 4, art: 'shot' }, 2: { quell_beat: 8, art: 'shot', von: 'analyse' } };
  const placed = placeCues([c('cue', 8500, 1), c('cue', 16500, 2), c('cue', 4500), c('grid', 2500, 1)], MAP, 0);
  const r = mergePads(own, placed, new Set());
  for (const nr of Object.keys(own)) assert.deepEqual(r.pads[nr], own[nr]);   // a suggestion he took over is his pad
  assert.deepEqual([3, 4].map((nr) => r.pads[nr].quell_beat), [16, 32]);   // their cues at 16 and 32 on empty pads; the one at 8 is there already
  assert.equal(r.added, 2);
  const left = Object.fromEntries(Object.entries(r.pads).filter(([nr]) => nr !== '3'));
  assert.equal(mergePads(left, placed, new Set(r.seen)).added, 0);
});

test('pads: with every pad taken over from the analysis, an import changes none of them', () => {
  const own = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, { quell_beat: n * 100, art: 'shot', von: 'analyse' }]));
  const r = mergePads(own, placeCues([c('cue', 8500, 1), c('cue', 16500)], MAP, 0), new Set());
  assert.deepEqual(r.pads, own);
  assert.equal(r.added, 0);
});

function studio(t) {
  const d = tmp(t);
  const music = path.join(d, 'music'), bestand = path.join(d, 'bestand');
  fs.mkdirSync(music); fs.mkdirSync(bestand);
  const library = [];
  const tagMap = new Map();
  const tags = { tagsVon: (i) => (tagMap.get(i) ?? []).map((tag) => ({ tag })),
    setze: (items, list) => { for (const i of items) tagMap.set(i, [...(tagMap.get(i) ?? []), ...list]); return list.length; } };
  const col = new KollektionSpeicher({ ordner: path.join(d, 'kollektionen') });
  const takeover = new NmlTakeover({ storeFile: () => path.join(d, 'hotcues', 'nml_import.json'), bestand, library: () => library,
    collections: () => col, tags: () => tags });
  const addTrack = (name, n, { prepared = false, camelot = null } = {}) => {
    const file = path.join(music, name);
    fs.writeFileSync(file, mp3(576));
    library.push({ path: file, sha: sha(n), durationS: 240.2, camelot });
    if (prepared) {
      const mid = sha(n).slice(-16);
      fs.mkdirSync(path.join(bestand, mid));
      fs.copyFileSync(file, path.join(bestand, mid, 'original.mp3'));   // as the workshop writes it: a copy, named "original"
      fs.writeFileSync(path.join(bestand, mid, 'material.json'), JSON.stringify({ quelle: { datei: 'original.mp3', sha256: sha(n), dauer_s: 240.2 }, tonart: { camelot }, tempo_karte_quelle: MAP }));
      return { material_id: mid, basis_bpm: 120, fassung: 1 };
    }
    return null;
  };
  return { d, col, tagMap, takeover, addTrack, library };
}
const land = (s, f, pads = {}) => {
  let written = pads;
  s.takeover.landCues(f, () => written, () => 0, (p) => { written = p; });
  return written;
};

test('preview and take over: matched from another drive, playlists become collections, empty fields are filled', (t) => {
  const s = studio(t);
  const f = s.addTrack('one.mp3', 1, { prepared: true });
  s.addTrack('two.mp3', 2, { camelot: '3B' });
  s.tagMap.set(`datei:${sha(2)}`, ['frei:mine']);
  const file = nml([
    entry({ file: 'one.mp3', comment: 'Peak', stars: 5, key: '<MUSICAL_KEY VALUE="21"/>', cues: cue(0, 8550, 0) + cue(5, 16550, -1, 2000) }),
    entry({ file: 'two.mp3', comment: 'warm up', key: '<MUSICAL_KEY VALUE="0"/>', cues: cue(0, 1000, 0) }),
    entry({ file: 'two.mp3', dur: 900, sizeKb: 9000 }),   // same name, another recording
    entry({ file: 'nowhere.mp3' }),
  ], playlist('Friday', ['D:/:Music/:Set/:one.mp3', 'D:/:Music/:Set/:two.mp3', 'D:/:Music/:Set/:nowhere.mp3']));
  const p = s.takeover.preview(readNml(file));
  assert.equal(p.sentence, '2 of 4 tracks are in your library, with 2 cues and 1 loops; the file has 1 playlists.');
  assert.equal(s.col.liste().length, 0);   // the preview writes nothing
  const a = s.takeover.apply(readNml(file), 'andreas');
  assert.equal(a.collections, 2);          // Friday and Rated 5 stars
  assert.equal(a.problems, 0);
  assert.deepEqual(s.col.lies('friday').posten.map((x) => x.sha), [sha(1), sha(2)]);
  assert.deepEqual(s.col.lies('rated-5-stars').posten.map((x) => x.sha), [sha(1)]);
  assert.deepEqual(s.tagMap.get(`datei:${sha(1)}`), ['tonart:8A', 'frei:peak']);
  assert.deepEqual(s.tagMap.get(`datei:${sha(2)}`), ['frei:mine']);   // has a key and a tag already
  assert.deepEqual(land(s, f), { 1: { quell_beat: 16, art: 'shot' }, 2: { quell_beat: 32, art: 'loop', laenge: 4 } });
});

test('a second import adds only what is new; what was removed or set here stays', (t) => {
  const s = studio(t);
  const f = s.addTrack('one.mp3', 1, { prepared: true });
  const one = entry({ file: 'one.mp3', cues: cue(0, 8550, 0) });
  const list = (files) => playlist('Friday', files.map((x) => `D:/:Music/:Set/:${x}`));
  const first = nml([one, entry({ file: 'two.mp3', cues: cue(0, 4550, 0) })], list(['one.mp3', 'two.mp3']));
  s.takeover.apply(readNml(first), 'andreas');
  let pads = land(s, f);
  assert.equal(pads[1].quell_beat, 16);
  delete pads[1];
  s.col.aendere('friday', { weg: [{ art: 'sample', sha: sha(1) }] }, 'andreas');
  // later: the folder with the second track is added, and the file has one more cue
  const f2 = s.addTrack('two.mp3', 2, { prepared: true });
  const later = nml([entry({ file: 'one.mp3', cues: cue(0, 8550, 0) + cue(0, 24550, 1) }), entry({ file: 'two.mp3', cues: cue(0, 4550, 0) })],
    list(['one.mp3', 'two.mp3']));
  const a = s.takeover.apply(readNml(later), 'andreas');
  assert.equal(a.collections, 0);
  assert.equal(a.added_to_collections, 1);
  assert.deepEqual(s.col.lies('friday').posten.map((x) => x.sha), [sha(2)]);   // the removed one stays removed
  assert.deepEqual(land(s, f, pads), { 2: { quell_beat: 48, art: 'shot' } });    // the deleted cue stays deleted
  assert.equal(land(s, f2)[1].quell_beat, 8);
  s.col.loesche('friday', 'andreas');
  assert.equal(s.takeover.apply(readNml(later), 'andreas').collections, 0);      // a deleted collection is not made again
  assert.equal(s.col.liste().length, 0);
});

test('a length in whole seconds is cut off, not rounded: a file with rewritten tags is still found', (t) => {
  const s = studio(t);
  s.addTrack('one.mp3', 1);   // 240.2 s in the library, 4 KB
  s.library[0].durationS = 240.9;
  const file = nml([entry({ file: 'one.mp3', dur: 240, sizeKb: 40 })]);   // PLAYTIME without PLAYTIME_FLOAT, size from before the tags were written
  assert.equal(readNml(file).tracks[0].durationS, 240.5);
  assert.equal(s.takeover.preview(readNml(file)).found, 1);
  s.library[0].durationS = 239.95;   // the other program counts the padding of an MP3, so ours can be a little shorter than its whole seconds
  assert.equal(s.takeover.preview(readNml(file)).found, 1);
  s.library[0].durationS = 241.3;
  assert.equal(s.takeover.preview(readNml(file)).found, 0);
  assert.equal(readNml(nml([entry({ file: 'one.mp3', dur: 0 })])).tracks[0].durationS, null);   // "0": the length is not known
  assert.equal(readNml(file.replace('PLAYTIME="240"', 'PLAYTIME="240" PLAYTIME_FLOAT="240.125"')).tracks[0].durationS, 240.125);
});

test('without an import nothing is touched; a collection of the same name is left alone', (t) => {
  const s = studio(t);
  const f = s.addTrack('one.mp3', 1, { prepared: true });
  assert.equal(s.takeover.landCues(f, () => assert.fail('read'), () => 0, () => assert.fail('written')), null);
  s.col.lege('Friday', 'andreas');
  s.takeover.apply(readNml(nml([entry({ file: 'one.mp3' })], playlist('Friday', ['D:/:Music/:Set/:one.mp3']))), 'andreas');
  assert.equal(s.col.lies('friday').posten.length, 0);
  assert.equal(s.col.lies('friday-2').posten.length, 1);
});

test('5000 tracks in reasonable time', (t) => {
  const s = studio(t);
  const entries = [], keys = [];
  for (let n = 0; n < 5000; n++) {
    s.addTrack(`t${n}.mp3`, n + 10);
    entries.push(entry({ file: `t${n}.mp3`, cues: cue(4, 100) + cue(0, 8000, 0) + cue(0, 16000, 1) + cue(5, 32000, 2, 2000), stars: n % 6, comment: 'x' }));
    keys.push(`D:/:Music/:Set/:t${n}.mp3`);
  }
  const file = nml(entries, playlist('All', keys));
  const start = Date.now();
  const r = readNml(file);
  const p = s.takeover.preview(r);
  const a = s.takeover.apply(r, 'andreas');
  const ms = Date.now() - start;
  t.diagnostic(`${ms} ms, ${(file.length / 1e6).toFixed(1)} MB`);
  assert.equal(p.found, 5000);
  assert.equal(p.cues, 10000);
  assert.equal(a.problems, 0);
  assert.ok(ms < 60000, `${ms} ms`);
});

test('a track added after the only import gets its cues; a pad held by the core only counts as taken', (t) => {
  const s = studio(t);
  s.takeover.apply(readNml(nml([entry({ file: 'late.mp3', cues: cue(0, 8550, 0) })])), 'andreas');
  const f = s.addTrack('late.mp3', 3, { prepared: true });
  let written = null;
  const r = s.takeover.landCues(f, () => ({}), () => 0, (p) => { written = p; }, () => ({ 1: { quell_beat: 99, art: 'shot' } }));
  assert.deepEqual(r, { 2: { quell_beat: 16, art: 'shot' } });
  assert.deepEqual(written, r);   // the pad of the core is not written to the file
});

test('TAKE IN: a track already on two decks gets its new pads into the core, nothing else is sent', async (t) => {
  const { hotcuesErbeVon } = await import('../areas/live/deck.ts');
  const { bringToLoadedDecks } = await import('../areas/nml/area.ts');
  const s = studio(t);
  const f = s.addTrack('one.mp3', 1, { prepared: true });
  const folder = path.join(s.d, 'hotcues');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${f.material_id}_120000_r1.json`), JSON.stringify({ 4: { quell_beat: 4, art: 'shot' } }));
  const sent = [];
  const o = { stand: { decks: { 1: {}, 2: {} } }, deckStand: (n) => ({ deck: n, f }), kernHotcues: {}, nmlTakeover: s.takeover, opt: {}, id: 0, gesendet: 0,
    hotcueOrdner: () => folder, einsDerFassung: () => null, rasterErbeVon: () => ({ v: 0 }), quelle: () => 'andreas', hotcuesErbeVon,
    kern: { sende: (_adresse, x) => sent.push([x.deck, x.nr, x.quell_beat]) } };
  bringToLoadedDecks(o);
  assert.deepEqual(sent, []);   // nothing imported yet
  s.takeover.apply(readNml(nml([entry({ file: 'one.mp3', cues: cue(0, 8550, 0) })])), 'andreas');
  bringToLoadedDecks(o);
  assert.deepEqual(sent, [[1, 1, 16], [2, 1, 16]]);
  bringToLoadedDecks(o);
  assert.equal(sent.length, 2);
});

test('playlists beyond the 200 collections are named in the sentence', (t) => {
  const s = studio(t);
  s.addTrack('one.mp3', 1);
  for (let n = 0; n < 199; n++) s.col.lege(`c${n}`, 'andreas');
  const key = ['D:/:Music/:Set/:one.mp3'];
  const a = s.takeover.apply(readNml(nml([entry({ file: 'one.mp3' })], playlist('A', key) + playlist('B', key) + playlist('C', key))), 'andreas');
  assert.equal(a.collections, 1);
  assert.equal(a.problems, 0);
  assert.match(a.sentence, / 2 playlists did not fit: the studio holds 200 collections\./);
});
