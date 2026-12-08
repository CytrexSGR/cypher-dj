// Names and paths on the stick (spec 4.3 and 4.9): cleaning, length cuts, collisions, ANLZ folders, artwork paths
import test from 'node:test';
import assert from 'node:assert/strict';
import { bereinige, stickPfad, anlzOrdner, anlzDatei, artworkPfad, utf16Laenge, falte } from '../names.ts';

// 64 hex digits: first byte 1e, then seven different windows of eight digits (0002c3d4, 01234567, 89abcdef, ...), then six
const SHA = '1e' + ['0002c3d4', '01234567', '89abcdef', 'fedcba98', '76543210', 'a1b2c3d4', 'e5f60718'].join('') + '293a4b';
const sha = (n) => n.toString(16).padStart(2, '0') + SHA.slice(2);
const t = (o) => ({ kuenstler: 'Artist', album: 'Album', titel: 'Title', sha: SHA, ext: 'mp3', ...o });
const einheiten = (s) => s.length;                          // JS strings are UTF-16: length counts code units
const letzter = (p) => p.split('/').pop();
const wohlgeformt = (s) => s.isWellFormed();

test('utf16Laenge counts UTF-16 units: an emoji is 2', () => {
  assert.equal(utf16Laenge('abc'), 3);
  assert.equal(utf16Laenge('a\u{1F600}b'), 4);
  assert.equal(utf16Laenge('Mädchen'), 7);
});

test('bereinige: NFC, a decomposed umlaut comes out composed, an emoji stays', () => {
  assert.equal(bereinige('Mötley'), 'Mötley');
  assert.equal(bereinige('Mötley').length, 6);
  assert.equal(bereinige('Beat \u{1F600} Box'), 'Beat \u{1F600} Box');
});

test('bereinige: every forbidden character becomes an underscore', () => {
  assert.equal(bereinige('a<b>c:d"e/f\\g|h?i*j'), 'a_b_c_d_e_f_g_h_i_j');
  assert.equal(bereinige('x\u0000y\u0009z\u001fw'), 'x_y_z_w');
  assert.equal(bereinige('ok-\u007f- '), 'ok-\u007f- ', 'only characters below 0x20 are control characters here');
});

test('bereinige: a trailing dot or space is replaced', () => {
  assert.equal(bereinige('Title.'), 'Title_');
  assert.equal(bereinige('Title '), 'Title_');
  assert.equal(bereinige('Title. .'), 'Title___');
  assert.equal(bereinige('.hidden'), '.hidden');
  assert.equal(bereinige('a.b'), 'a.b');
});

test('bereinige: reserved device names are replaced, also with an extension and in any case', () => {
  assert.equal(bereinige('CON.mp3'), '_CON.mp3');
  assert.equal(bereinige('com1'), '_com1');
  assert.equal(bereinige('Lpt9.txt'), '_Lpt9.txt');
  assert.equal(bereinige('aux.tar.gz'), '_aux.tar.gz');
  assert.equal(bereinige('NUL'), '_NUL');
  assert.equal(bereinige('PRN'), '_PRN');
  for (const frei of ['CONSOLE', 'COM0', 'COM10', 'LPT', 'my.con', 'CON1']) assert.equal(bereinige(frei), frei);
});

test('bereinige: empty becomes an underscore, only dots are refused', () => {
  assert.equal(bereinige(''), '_');
  for (const punkte of ['.', '..', '...']) {
    assert.throws(() => bereinige(punkte), (e) => e.code === 'name_unzulaessig', punkte);
  }
});

test('bereinige: a lone surrogate cannot be written to a file system and is replaced', () => {
  assert.equal(bereinige('a\ud83db'), 'a_b');
  assert.ok(wohlgeformt(bereinige('x\ude00')));
});

test('stickPfad: the shape /Contents/<Artist>/<Album>/<Title>.<ext>', () => {
  assert.equal(stickPfad(t(), new Set()), '/Contents/Artist/Album/Title.mp3');
  assert.equal(stickPfad(t({ ext: 'flac', titel: 'Mädchen \u{1F600}' }), new Set()), '/Contents/Artist/Album/Mädchen \u{1F600}.flac');
});

test('stickPfad: missing artist and album become Unknown Artist and Singles (null, empty and blank alike)', () => {
  assert.equal(stickPfad(t({ kuenstler: null, album: null }), new Set()), '/Contents/Unknown Artist/Singles/Title.mp3');
  assert.equal(stickPfad(t({ kuenstler: '', album: '   ' }), new Set()), '/Contents/Unknown Artist/Singles/Title.mp3');
});

test('stickPfad: every component is cleaned and composed', () => {
  const p = stickPfad(t({ kuenstler: 'AC/DC', album: 'Who?', titel: 'Mötley: Live*' }), new Set());
  assert.equal(p, '/Contents/AC_DC/Who_/Mötley_ Live_.mp3');
  assert.equal(stickPfad(t({ titel: 'CON' }), new Set()), '/Contents/Artist/Album/_CON.mp3');
});

test('stickPfad: an empty or whitespace-only title still gives a legal name', () => {
  assert.equal(stickPfad(t({ titel: '' }), new Set()), '/Contents/Artist/Album/_.mp3');
  assert.equal(stickPfad(t({ titel: '   ' }), new Set()), '/Contents/Artist/Album/___.mp3');
  assert.throws(() => stickPfad(t({ titel: '...' }), new Set()), (e) => e.code === 'name_unzulaessig');
});

test('stickPfad: a component of exactly 120 units is kept, 121 is cut', () => {
  const genau = 'x'.repeat(116);                           // plus .mp3 = 120
  assert.equal(letzter(stickPfad(t({ titel: genau }), new Set())), `${genau}.mp3`);
  const zuLang = letzter(stickPfad(t({ titel: 'x'.repeat(117) }), new Set()));
  assert.ok(einheiten(zuLang) <= 120);
  assert.match(zuLang, /^x+~1e00\.mp3$/);
});

test('stickPfad: a 300 character title is cut to 120 units with ~ and four hex digits of the sha, the extension kept', () => {
  const datei = letzter(stickPfad(t({ titel: 'A'.repeat(300) }), new Set()));
  assert.equal(einheiten(datei), 120);
  assert.match(datei, /^A{111}~1e00\.mp3$/);
});

test('stickPfad: a surrogate pair at the cut point is not split', () => {
  const geteilt = 'a'.repeat(110) + '\u{1F600}' + 'z'.repeat(50);         // the cut after 111 units would fall inside the emoji
  const datei = letzter(stickPfad(t({ titel: geteilt }), new Set()));
  assert.ok(wohlgeformt(datei), 'no lone surrogate');
  assert.ok(einheiten(datei) <= 120);
  assert.equal(datei, `${'a'.repeat(110)}~1e00.mp3`);
  const passt = 'a'.repeat(109) + '\u{1F600}' + 'z'.repeat(50);              // the emoji fits entirely
  const datei2 = letzter(stickPfad(t({ titel: passt }), new Set()));
  assert.equal(datei2, `${'a'.repeat(109)}\u{1F600}~1e00.mp3`);
  assert.equal(einheiten(datei2), 120);
});

test('stickPfad: 300 characters with an emoji at the cut point (the review focus case)', () => {
  const titel = 'B'.repeat(110) + '\u{1F600}' + 'C'.repeat(189);
  const p = stickPfad(t({ titel }), new Set());
  assert.ok(wohlgeformt(p));
  assert.ok(einheiten(letzter(p)) <= 120);
});

test('stickPfad: a long Artist and Album are cut to 120 each, and to 40 each when the whole path is over 240', () => {
  const lang = (c) => c.repeat(200);
  const p = stickPfad(t({ kuenstler: lang('K'), album: lang('L'), titel: 'T'.repeat(300) }), new Set());
  assert.ok(p.length <= 240, `path of ${p.length} units`);
  const teile = p.split('/');
  assert.equal(teile[1], 'Contents');
  assert.ok(einheiten(teile[2]) <= 40 && einheiten(teile[3]) <= 40, `${teile[2].length} ${teile[3].length}`);
  assert.match(teile[2], /^K+~[0-9a-f]{4}$/);
  assert.ok(einheiten(teile[4]) <= 120);
  // a path that fits keeps the longer 120 unit components
  const mittel = stickPfad(t({ kuenstler: 'K'.repeat(100), album: 'L'.repeat(60), titel: 'T' }), new Set());
  assert.ok(mittel.length <= 240);
  assert.equal(mittel.split('/')[2], 'K'.repeat(100));
});

test('stickPfad: a cut folder name is stable across tracks (its marker comes from the name, not from the track)', () => {
  const a = stickPfad(t({ kuenstler: 'K'.repeat(200), sha: sha(1), titel: 'one' }), new Set());
  const b = stickPfad(t({ kuenstler: 'K'.repeat(200), sha: sha(2), titel: 'two' }), new Set());
  assert.equal(a.split('/')[2], b.split('/')[2]);
  const c = stickPfad(t({ kuenstler: 'K'.repeat(199) + 'Z'.repeat(5), sha: sha(1) }), new Set());
  assert.notEqual(a.split('/')[2], c.split('/')[2], 'a different long name does not share the folder');
});

test('stickPfad: pfad_zu_lang when even the cut components cannot bring the path under 240 (an extension that fills the component)', () => {
  assert.throws(() => stickPfad(t({ ext: 'e'.repeat(200) }), new Set()), (e) => e.code === 'pfad_zu_lang');
  assert.throws(() => stickPfad(t({ ext: 'e'.repeat(115), titel: 'T'.repeat(10) }), new Set()), (e) => e.code === 'pfad_zu_lang', 'no room for a marker');
});

test('stickPfad: two titles that differ only in case: the second gets (2), then (3)', () => {
  const belegt = new Set();
  const erster = stickPfad(t({ titel: 'Title' }), belegt);
  belegt.add(falte(erster));
  const zweiter = stickPfad(t({ titel: 'TITLE', sha: sha(2) }), belegt);
  assert.equal(erster, '/Contents/Artist/Album/Title.mp3');
  assert.equal(zweiter, '/Contents/Artist/Album/TITLE (2).mp3');
  belegt.add(falte(zweiter));
  assert.equal(stickPfad(t({ titel: 'title', sha: sha(3) }), belegt), '/Contents/Artist/Album/title (3).mp3');
});

test('stickPfad: a name that is already held is never renamed, the new one gets the suffix', () => {
  const belegt = new Set([falte('/Contents/Artist/Album/Title.mp3')]);
  assert.equal(stickPfad(t(), belegt), '/Contents/Artist/Album/Title (2).mp3');
  assert.equal(belegt.size, 1, 'the function does not touch the set; the caller records the path');
  // the same title in another folder does not collide
  assert.equal(stickPfad(t({ album: 'Other' }), belegt), '/Contents/Artist/Other/Title.mp3');
});

test('stickPfad: a decomposed name collides with its composed twin (both are NFC and case-folded)', () => {
  const belegt = new Set([falte('/Contents/Artist/Album/Mötley.mp3')]);
  assert.equal(stickPfad(t({ titel: 'Mötley' }), belegt), '/Contents/Artist/Album/Mötley (2).mp3');
});

test('stickPfad: the suffix survives the length cut, so a cut title also finds a free name', () => {
  const lang = 'Q'.repeat(300);
  const erster = stickPfad(t({ titel: lang }), new Set());
  const zweiter = stickPfad(t({ titel: lang }), new Set([falte(erster)]));
  assert.notEqual(erster, zweiter);
  assert.match(letzter(zweiter), / \(2\)\.mp3$/);
  assert.ok(einheiten(letzter(zweiter)) <= 120);
  const dritter = stickPfad(t({ titel: lang }), new Set([falte(erster), falte(zweiter)]));
  assert.match(letzter(dritter), / \(3\)\.mp3$/);
});

test('anlzOrdner: P + three upper hex digits of (first byte & 0x7F), then eight upper hex digits', () => {
  assert.equal(anlzOrdner(SHA, new Map()), '/PIONEER/USBANLZ/P01E/0002C3D4');
  assert.equal(anlzOrdner('ff' + SHA.slice(2), new Map()), '/PIONEER/USBANLZ/P07F/0002C3D4');
  assert.equal(anlzOrdner('80' + SHA.slice(2), new Map()), '/PIONEER/USBANLZ/P000/0002C3D4');
  assert.equal(anlzOrdner(SHA.toUpperCase(), new Map()), '/PIONEER/USBANLZ/P01E/0002C3D4', 'upper-case input gives the same folder');
});

test('anlzOrdner: a collision with another sha takes the following eight digits, the same sha keeps its folder', () => {
  const frei = anlzOrdner(SHA, new Map());
  const anders = '1e0002c3d4' + 'cd'.repeat(27);                   // same P folder and same first eight digits
  const belegt = new Map([['P01E/0002C3D4', anders]]);
  assert.equal(anlzOrdner(SHA, belegt), '/PIONEER/USBANLZ/P01E/01234567');
  assert.equal(anlzOrdner(anders, belegt), frei, 'the holder gets its own folder again');
  belegt.set('P01E/01234567', 'x'.repeat(64));
  assert.equal(anlzOrdner(SHA, belegt), '/PIONEER/USBANLZ/P01E/89ABCDEF');
});

test('anlzOrdner: the digits run out after seven windows: refused, not a guess', () => {
  const belegt = new Map();
  for (let von = 2; von + 8 <= SHA.length; von += 8) belegt.set(`P01E/${SHA.slice(von, von + 8).toUpperCase()}`, 'z'.repeat(64));
  assert.equal(belegt.size, 7);
  assert.throws(() => anlzOrdner(SHA, belegt), (e) => e.code === 'name_unzulaessig');
  assert.throws(() => anlzOrdner('xyz', new Map()), (e) => e.code === 'name_unzulaessig', 'not a sha');
});

test('anlzDatei: the single place that composes the ANLZ file path', () => {
  const o = '/PIONEER/USBANLZ/P01E/0002C3D4';
  assert.equal(anlzDatei(o, 'DAT'), `${o}/ANLZ0000.DAT`);
  assert.equal(anlzDatei(o, 'EXT'), `${o}/ANLZ0000.EXT`);
  assert.equal(anlzDatei(o, '2EX'), `${o}/ANLZ0000.2EX`);
  assert.equal(anlzDatei(`${o}/`, 'DAT'), `${o}/ANLZ0000.DAT`);
});

test('artworkPfad: folder id // 20 + 1 padded to five digits, _m for the large cover', () => {
  assert.equal(artworkPfad(1, false), '/PIONEER/Artwork/00001/a1.jpg');
  assert.equal(artworkPfad(1, true), '/PIONEER/Artwork/00001/a1_m.jpg');
  assert.equal(artworkPfad(19, false), '/PIONEER/Artwork/00001/a19.jpg');
  assert.equal(artworkPfad(20, true), '/PIONEER/Artwork/00002/a20_m.jpg');
  assert.equal(artworkPfad(400, false), '/PIONEER/Artwork/00021/a400.jpg');
});
