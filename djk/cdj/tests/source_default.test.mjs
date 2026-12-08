// Pre-assigned names and artwork ids (Task 15): baueSatz with `vorgabe`, the cover seam of the source, and vergibArtwork.
// Pure: in-memory fakes of QuellenZugang, no ffmpeg, no files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueSatz, vergibArtwork } from '../source.ts';
import { falte, stickPfad, anlzOrdner } from '../names.ts';
import { CdjFehler } from '../reasons.ts';
import { sha, zeile, beats, zugang, kontext } from './source_helpers.mjs';

const KLEIN = Buffer.from([0xff, 0xd8, 1, 0xff, 0xd9]);
const GROSS = Buffer.from([0xff, 0xd8, 2, 2, 0xff, 0xd9]);
const VORGABE = { stick_pfad: '/Contents/Fixed Artist/Fixed Album/Fixed Title.mp3', anlz_ordner: '/PIONEER/USBANLZ/P0AB/ABAB00AB', artwork_id: 7 };

/** A source with one track and a cover seam that records its calls; `cover` is a Buffer pair, null or an Error to throw. */
function quelle(cover, n = 1) {
  const z = zugang({ zeilen: [zeile(n)], inhalt: { [sha(n)]: { beats: beats(8) } } });
  const aufrufe = [];
  z.cover = async (pfad) => {
    aufrufe.push(pfad);
    if (cover instanceof Error) throw cover;
    return cover;
  };
  return { z, aufrufe };
}
const MIT = { welleRechnen: false, coverRechnen: true };

test('with a vorgabe the path, the folder and the artwork id are taken unchanged and recorded in the sets', async () => {
  const { z } = quelle({ klein: KLEIN, gross: GROSS });
  const k = kontext({ vorgabe: VORGABE });
  const t = await baueSatz(z, sha(1), k, MIT);
  assert.equal(t.stick_pfad, VORGABE.stick_pfad);
  assert.equal(t.anlz_ordner, VORGABE.anlz_ordner);
  assert.equal(t.artwork_id, 7);
  assert.deepEqual(t.cover, { klein: KLEIN, gross: GROSS });
  assert.deepEqual([...k.belegtePfade], [falte(VORGABE.stick_pfad)]);
  assert.deepEqual([...k.belegteOrdner], [['P0AB/ABAB00AB', sha(1)]]);
});

test('a vorgabe wins over the names the sets would give, and the name rule is not even asked', async () => {
  const { z } = quelle(null);
  const frei = await baueSatz(z, sha(1), kontext(), MIT);
  assert.notEqual(frei.stick_pfad, VORGABE.stick_pfad, 'the natural name differs, so the test can tell');
  const mit = await baueSatz(z, sha(1), kontext({ vorgabe: VORGABE }), MIT);
  assert.equal(mit.stick_pfad, VORGABE.stick_pfad);
});

test('a collision in belegtePfade or belegteOrdner caused by another track does not rename a track that has a vorgabe', async () => {
  const { z } = quelle(null);
  const k = kontext({ vorgabe: VORGABE });
  k.belegtePfade.add(falte(VORGABE.stick_pfad));                       // another track already holds the path ...
  k.belegteOrdner.set('P0AB/ABAB00AB', sha(2));                        // ... and the analysis folder
  const t = await baueSatz(z, sha(1), k, MIT);
  assert.equal(t.stick_pfad, VORGABE.stick_pfad);
  assert.equal(t.anlz_ordner, VORGABE.anlz_ordner);
});

test('a track without a vorgabe takes its names from the sets, as in stage 1; a free name of the sets is not changed by a vorgabe track', async () => {
  const { z } = quelle(null);
  const k = kontext();
  const t = await baueSatz(z, sha(1), k, MIT);
  assert.equal(t.stick_pfad, stickPfad({ kuenstler: 'Artist', album: 'Album', titel: 'Title 1', sha: sha(1), ext: 'mp3' }, new Set()));
  assert.equal(t.anlz_ordner, anlzOrdner(sha(1), new Map()));
  assert.equal(t.artwork_id, 0, 'artwork_id stays 0 until the caller sets it');
});

test('the artwork id is the vorgabe id only when a cover exists: no cover is artwork_id 0 (no row, no file)', async () => {
  const { z } = quelle(null);
  const t = await baueSatz(z, sha(1), kontext({ vorgabe: VORGABE }), MIT);
  assert.equal(t.cover, null);
  assert.equal(t.artwork_id, 0);
  assert.deepEqual(t.hinweise.filter((h) => h === 'cover_unlesbar'), []);
});

test('a broken cover is the hint cover_unlesbar; the track is still returned, without cover and artwork id', async () => {
  const { z } = quelle(new CdjFehler('cover_unlesbar'));
  const t = await baueSatz(z, sha(1), kontext({ vorgabe: VORGABE }), MIT);
  assert.ok(!('grund' in t));
  assert.equal(t.cover, null);
  assert.equal(t.artwork_id, 0);
  assert.ok(t.hinweise.includes('cover_unlesbar'));
});

test('without coverRechnen (the default) the cover is not read at all', async () => {
  const { z, aufrufe } = quelle({ klein: KLEIN, gross: GROSS });
  const t = await baueSatz(z, sha(1), kontext({ vorgabe: VORGABE }), { welleRechnen: false });
  assert.deepEqual(aufrufe, []);
  assert.equal(t.cover, null);
  assert.equal(t.artwork_id, 0);
  const u = await baueSatz(z, sha(1), kontext(), { welleRechnen: false, coverRechnen: false });
  assert.deepEqual(aufrufe, []);
  assert.equal(u.cover, null);
});

test('the cover is read from the source path of the track, once', async () => {
  const { z, aufrufe } = quelle({ klein: KLEIN, gross: GROSS });
  await baueSatz(z, sha(1), kontext(), MIT);
  assert.deepEqual(aufrufe, ['/lib/t1.mp3']);
});

test('a track that is refused reads no cover and records no name', async () => {
  const { z, aufrufe } = quelle({ klein: KLEIN, gross: GROSS });
  const k = kontext({ vorgabe: VORGABE, rasterLos: 'auslassen' });
  const z2 = { ...z, inhalt: () => null };                              // no grid: refused as kein_raster
  const r = await baueSatz(z2, sha(1), k, MIT);
  assert.equal(r.grund, 'kein_raster');
  assert.deepEqual(aufrufe, []);
  assert.equal(k.belegtePfade.size, 0);
  assert.equal(k.belegteOrdner.size, 0);
});

// ---- vergibArtwork -------------------------------------------------------------------------------------------------------------------

test('vergibArtwork: new shas count up from the highest existing id, in the order given', () => {
  const r = vergibArtwork(['a', 'b', 'c'], new Map());
  assert.deepEqual([...r], [['a', 1], ['b', 2], ['c', 3]]);
  const s = vergibArtwork(['x', 'y'], new Map([['p', 4], ['q', 9]]));
  assert.deepEqual([...s], [['x', 10], ['y', 11]]);
});

test('vergibArtwork: a sha that already has an id keeps it, and the ids are never renumbered', () => {
  const vorhanden = new Map([['b', 5], ['d', 2]]);
  const r = vergibArtwork(['a', 'b', 'c', 'd'], vorhanden);
  assert.equal(r.get('b'), 5);
  assert.equal(r.get('d'), 2);
  assert.equal(r.get('a'), 6);
  assert.equal(r.get('c'), 7);
  assert.deepEqual([...r.keys()], ['a', 'b', 'c', 'd'], 'the result follows the order of shas');
});

test('vergibArtwork: stable for equal input, never reuses an id of vorhanden (also one whose sha is not asked for), does not change its input', () => {
  const vorhanden = new Map([['gone', 3], ['b', 1]]);
  const kopie = new Map(vorhanden);
  const a = vergibArtwork(['b', 'n'], vorhanden);
  const b = vergibArtwork(['b', 'n'], vorhanden);
  assert.deepEqual([...a], [...b]);
  assert.equal(a.get('n'), 4, 'id 3 belongs to a sha that is not asked for now and is not handed out again');
  assert.deepEqual([...vorhanden], [...kopie]);
  assert.deepEqual([...vergibArtwork([], vorhanden)], []);
});

test('vergibArtwork: a sha listed twice gets one id', () => {
  const r = vergibArtwork(['a', 'a', 'b'], new Map());
  assert.deepEqual([...r], [['a', 1], ['b', 2]]);
});
