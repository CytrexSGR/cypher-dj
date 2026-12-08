// export.pdb and exportExt.pdb writers (plan task 4): round trip through our reader, stable ids and bytes, structure against the committed
// descriptor, agreement with the Python oracle on every row, the table sets of both files, negative controls per table kind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SEITE } from '../pdb/pages.ts';
import { liesDatei, liesExport, liesZeilen } from '../pdb/leser.ts';
import { schluesselName, schreibeExportExtPdb, schreibeExportPdb } from '../pdb/writer.ts';
import { KONSTANTE_ZEILEN, TABELLEN, TABELLEN_EXT, TEXT_MAX, kuerze } from '../pdb/tabellen.ts';
import { anlzDatei, anlzOrdner, artworkPfad, falte, stickPfad } from '../names.ts';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const ORAKEL = path.join(HIER, 'orakel', 'pdb_orakel.py');
const beschreibung = JSON.parse(fs.readFileSync(path.join(HIER, 'daten', 'referenz_struktur.json'), 'utf8')).pdb;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-schreiber-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const orakel = (bytes, name = 'x.pdb') => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, bytes);
  return JSON.parse(execFileSync('python3', ['-I', ORAKEL, p], { maxBuffer: 256 << 20, encoding: 'utf8' }));
};

// ---------------------------------------------------------------- synthetic input

const sha = (n) => (n.toString(16).padStart(2, '0') + 'ab').repeat(16);
function satz(n, extra = {}) {
  const belegtPfade = new Set();
  const belegteOrdner = new Map();
  const s = sha(n);
  const t = {
    sha: s, id: n, artwork_id: 0, titel: `Track ${n}`, kuenstler: `Artist ${n % 7}`, album: `Album ${n % 5}`, genre: `Genre ${n % 4}`, label: null,
    remixer: null, mix_name: null, jahr: 2000 + (n % 20), kommentar: null, bpm_x100: 12000 + n, tonart: `${(n % 12) + 1}A`, dauer_s: 200 + n,
    rate_hz: 44100, bits: 16, bitrate_kbps: 320, groesse: 1000000 + n, dateityp: 'mp3', quelle_pfad: `/nowhere/${n}.mp3`, stick_pfad: '',
    anlz_ordner: '', raster: null, zeitbasis_geprueft: true, cues: [], welle: null, cover: null, hinweise: [], ...extra,
  };
  if (t.stick_pfad === '') t.stick_pfad = stickPfad({ kuenstler: t.kuenstler, album: t.album, titel: t.titel, sha: s, ext: t.dateityp }, belegtPfade);
  if (t.anlz_ordner === '') t.anlz_ordner = anlzOrdner(s, belegteOrdner);
  return t;
}
const knoten = (id, name, eltern, ordner, sort, tracks = []) => ({ id, name, eltern, ordner, sort, tracks });

const DREI = () => [
  satz(1, { titel: 'Plain ASCII', kuenstler: 'Ada', album: 'First', genre: 'House', label: 'Imprint', remixer: 'Rem Ixer', mix_name: 'Original Mix',
    kommentar: 'a note', tonart: '8A', artwork_id: 1, bpm_x100: 12850, dauer_s: 301 }),
  satz(2, { titel: 'Müller überall', kuenstler: 'Zoë', album: null, genre: 'House', tonart: '08b', dateityp: 'flac', bits: 24, rate_hz: 48000,
    bitrate_kbps: null, bpm_x100: 9999, dauer_s: 0 }),
  satz(3, { titel: 'Emoji \u{1F3B5} title', kuenstler: null, album: 'First', genre: null, tonart: null, bpm_x100: null, dateityp: 'wav', bits: 24 }),
];
const BAUM = () => [
  knoten(1, 'Folder', 0, true, 0),
  knoten(2, 'Warm up', 1, false, 0, [3, 1]),
  knoten(3, 'Peak äö', 0, false, 1, [2, 1, 3]),
];

// ---------------------------------------------------------------- round trip

test('round trip: strings, ids, tempo, key names, durations, file path and analysis path come back', () => {
  const tracks = DREI();
  const b = schreibeExportPdb(tracks, BAUM(), { sequenz: 9, datum: '2026-12-07' });
  assert.equal(b.length % SEITE, 0);
  const r = liesExport(b);
  assert.deepEqual(r.hinweise, []);
  assert.equal(r.kopf.sequenz, 9);
  assert.equal(r.tracks.length, 3);
  for (const t of tracks) {
    const g = r.tracks.find((x) => x.id === t.id);
    assert.ok(g, `track ${t.id} read back`);
    assert.equal(g.titel, t.titel);
    assert.equal(g.kuenstler, t.kuenstler);
    assert.equal(g.album, t.album);
    assert.equal(g.genre, t.genre);
    assert.equal(g.label, t.label);
    assert.equal(g.remixer, t.remixer);
    assert.equal(g.mix_name, t.mix_name ?? '');
    assert.equal(g.kommentar, t.kommentar ?? '');
    assert.equal(g.bpm_x100, t.bpm_x100 ?? 0);
    assert.equal(g.dauer_s, t.dauer_s);
    assert.equal(g.rate_hz, t.rate_hz);
    assert.equal(g.bits, t.bits ?? 16);
    assert.equal(g.bitrate_kbps, t.bitrate_kbps ?? 0);
    assert.equal(g.groesse, t.groesse);
    assert.equal(g.jahr, t.jahr);
    assert.equal(g.dateityp, t.dateityp);
    assert.equal(g.artwork_id, t.artwork_id);
    assert.equal(g.stick_pfad, t.stick_pfad);
    assert.equal(g.dateiname, t.stick_pfad.slice(t.stick_pfad.lastIndexOf('/') + 1));
    assert.equal(g.analyse_pfad, anlzDatei(t.anlz_ordner, 'DAT'));
    assert.equal(g.datum_hinzu, '2026-12-07');
    assert.equal(g.analyse_datum, '2026-12-07');
    assert.equal(g.isrc, '');
  }
  assert.deepEqual(r.tracks.map((x) => x.tonart), ['8A', '8B', null], 'Camelot as in the catalog, a leading zero and lower case are normalised');
  assert.deepEqual(r.listen, BAUM());
  assert.deepEqual([...r.artwork], [[1, artworkPfad(1, false)]]);
  assert.deepEqual([...r.keys], [[1, '8A'], [2, '8B']]);
  assert.deepEqual([...r.labels], [[1, 'Imprint']]);
  assert.deepEqual([...r.genres.values()], ['House']);
  assert.deepEqual([...r.albums.values()], ['First']);
  assert.deepEqual([...r.artists.values()], ['Ada', 'Rem Ixer', 'Zoë']);
});

test('ids: deduplicated, 1-based, assigned by first use over the tracks sorted by id, equal input gives identical bytes', () => {
  const tracks = DREI();
  const a = schreibeExportPdb(tracks, BAUM());
  const b = schreibeExportPdb(DREI().reverse(), BAUM());
  assert.deepEqual(a, b, 'input order does not matter');
  assert.deepEqual(schreibeExportPdb(DREI(), BAUM()), a, 'two calls give the same bytes');
  const r = liesExport(schreibeExportPdb(Array.from({ length: 12 }, (_, i) => satz(i + 1)), []));
  assert.deepEqual([...r.artists.keys()], [...Array(7).keys()].map((i) => i + 1));
  assert.equal(new Set(r.artists.values()).size, r.artists.size, 'no name twice');
  assert.deepEqual([...r.genres.values()], ['Genre 1', 'Genre 2', 'Genre 3', 'Genre 0']);
  assert.equal(new Set(r.tracks.map((t) => t.kuenstler)).size, 7);
  assert.deepEqual(new Set(r.tracks.filter((t) => t.id % 7 === 3).map((t) => t.kuenstler)).size, 1, 'the same artist is one row');
});

test('an album shared by tracks of different artists belongs to no artist; one artist keeps it', () => {
  const b = schreibeExportPdb(
    [satz(1, { album: 'Mixed', kuenstler: 'A' }), satz(2, { album: 'Mixed', kuenstler: 'B' }), satz(3, { album: 'Solo', kuenstler: 'A' })],
    [],
  );
  const o = orakel(b);
  const nachName = new Map(o.alben.map((a) => [a.name, a.kuenstler_id]));
  assert.equal(nachName.get('Mixed'), 0);
  assert.equal(nachName.get('Solo'), 1);
});

test('text fields are trimmed and cut at 255 units without splitting a surrogate pair; a long title stays inside one page', () => {
  assert.equal(kuerze('abc', 5), 'abc');
  assert.equal(kuerze('a\u{1F3B5}', 2), 'a', 'the cut would split the pair, so it moves back');
  const lang = 'x'.repeat(TEXT_MAX - 1) + '\u{1F3B5}' + 'tail';
  const titel = satz(1, { titel: `  ${lang}  `, kommentar: 'k'.repeat(400), mix_name: 'm'.repeat(400) });
  const r = liesExport(schreibeExportPdb([titel], []));
  assert.equal(r.tracks[0].titel, 'x'.repeat(TEXT_MAX - 1));
  assert.equal(r.tracks[0].kommentar.length, TEXT_MAX);
  assert.equal(r.tracks[0].mix_name.length, TEXT_MAX);
  const leer = liesExport(schreibeExportPdb([satz(1, { titel: '   ' }), satz(2, { titel: '' })], []));
  assert.deepEqual(leer.tracks.map((t) => t.titel), ['', '']);
  const s126 = 'a'.repeat(126);
  const s127 = 'b'.repeat(127);
  const grenze = liesExport(schreibeExportPdb([satz(1, { titel: s126 }), satz(2, { titel: s127 })], []));
  assert.deepEqual(grenze.tracks.map((t) => t.titel), [s126, s127]);
});

test('input that cannot be written is refused with a message that names it', () => {
  assert.throws(() => schreibeExportPdb([satz(1), satz(1)], []), /track id 1 is used twice/);
  assert.throws(() => schreibeExportPdb([satz(0)], []), /not a positive integer/);
  assert.throws(() => schreibeExportPdb([satz(1)], [knoten(1, 'L', 0, false, 0, [9])]), /names track 9/);
  assert.throws(() => schreibeExportPdb([satz(1)], [knoten(1, 'L', 5, false, 0)]), /parent 5/);
  assert.throws(() => schreibeExportPdb([satz(1)], [knoten(1, 'F', 2, true, 0), knoten(2, 'G', 1, true, 0)]), /own ancestor/);
  assert.throws(() => schreibeExportPdb([satz(1)], [knoten(1, 'F', 0, true, 0, [1])]), /holds tracks/);
  assert.throws(() => schreibeExportPdb([satz(1)], [], { datum: 'yesterday' }), /YYYY-MM-DD/);
  assert.equal(schluesselName('13A'), null);
  assert.equal(schluesselName('Am'), null);
  assert.equal(schluesselName(' 1b '), '1B');
});

// ---------------------------------------------------------------- the table sets of both files

test('export.pdb has the 20 tables in order, ext has 9; empty ones are one index page, constant ones carry the descriptor rows', () => {
  const b = schreibeExportPdb(DREI(), BAUM());
  const r = liesExport(b);
  assert.deepEqual(r.tabellen.map((t) => t.typ), [...Array(20).keys()]);
  assert.deepEqual(TABELLEN.map((t) => t.typ), [...Array(20).keys()]);
  const d = orakel(b);
  assert.deepEqual(d.tabellen.map((t) => t.typ), [...Array(20).keys()], 'the oracle sees the same 20 types');
  for (const [k, info] of TABELLEN.entries()) {
    const t = r.tabellen[k];
    const soll = beschreibung.dateien['export.pdb'].tabellen[k];
    assert.equal(info.typ, soll.typ);
    assert.equal(info.form === 'leer' ? 'leer' : info.form, soll.art === 'leer' ? 'leer' : soll.art, `form of table ${info.typ}`);
    assert.equal(t.flags[0], 0x64, `table ${t.typ} opens with an index page`);
    if (info.form === 'leer') {
      assert.deepEqual([t.seiten, t.zeilen, t.flags], [1, 0, [0x64]], `table ${t.typ} is one index page`);
      assert.equal(t.leer, 2 * k + 2);
    }
    if (info.form === 'konstant') assert.equal(t.zeilen, soll.zeilen, `table ${t.typ} carries the descriptor's row count`);
  }
  const e = schreibeExportExtPdb();
  const re = liesExport(e);
  assert.deepEqual(re.tabellen.map((t) => t.typ), [...Array(9).keys()]);
  assert.deepEqual(TABELLEN_EXT.map((t) => t.typ), [...Array(9).keys()]);
  assert.deepEqual(orakel(e, 'ext.pdb').tabellen.map((t) => t.typ), [...Array(9).keys()]);
  assert.ok(re.tabellen.every((t) => t.seiten === 1 && t.zeilen === 0 && t.flags[0] === 0x64), 'every ext table is one empty index page');
  assert.equal(re.tracks.length, 0);
  assert.equal(liesDatei(e).kopf.tabellen, 9);
  assert.equal(liesDatei(b).kopf.tabellen, 20);
  assert.deepEqual(schreibeExportExtPdb({ sequenz: 5 }), schreibeExportExtPdb({ sequenz: 5 }));
  assert.equal(liesDatei(schreibeExportExtPdb({ sequenz: 5 })).kopf.sequenz, 5);
});

test('the table descriptions in tabellen.ts equal the committed descriptor (kinds, constant rows, the history template)', () => {
  const export_ = beschreibung.dateien['export.pdb'].tabellen;
  for (const t of export_) {
    const hier = TABELLEN.find((x) => x.typ === t.typ);
    assert.equal(hier.form, t.art, `form of table ${t.typ}`);
    if (t.art === 'konstant' && t.typ !== 0x13) assert.deepEqual(KONSTANTE_ZEILEN[t.typ], t.zeilen_hex, `rows of table ${t.typ}`);
  }
  assert.deepEqual(Object.keys(KONSTANTE_ZEILEN).map(Number), [0x06, 0x10, 0x11, 0x12]);
  assert.equal(beschreibung.dateien['exportExt.pdb'].tabellen.length, TABELLEN_EXT.length);
  assert.ok(beschreibung.dateien['exportExt.pdb'].tabellen.every((t) => t.art === 'leer'));
  const verlauf = export_.find((t) => t.typ === 0x13);
  const row = liesExportRohZeilen(schreibeExportPdb([satz(1), satz(2)], [], { datum: '2026-01-02' }), 0x13)[0];
  const vorlage = Buffer.from(verlauf.zeile_vorlage, 'hex');
  assert.equal(row.length, vorlage.length);
  assert.equal(row.readUInt32LE(4), 2, 'the counter is the number of tracks');
  assert.equal(row.subarray(0x0d, 0x17).toString('latin1'), '2026-01-02');
  const gleich = Buffer.from(row);
  gleich.writeUInt32LE(0, 4);
  gleich.write('0000-00-00', 0x0d, 'latin1');
  assert.deepEqual(gleich, vorlage, 'apart from counter and date the row is the template');
});

/** Present rows of table `typ`, each cut from its start to the next row start (or the end of the page heap), like the descriptor does it. */
function liesExportRohZeilen(b, typ) {
  const z = liesDatei(b).tabellen.find((t) => t.typ === typ);
  const aus = [];
  for (const s of liesZeilen(b, z.erste, z.letzte)) {
    const offs = s.zeilen.filter((p) => p.vorhanden).map((p) => p.offset).sort((x, y) => x - y);
    const ende = s.seite * SEITE + 0x28 + s.benutzt;
    offs.forEach((o, i) => aus.push(b.subarray(o, i + 1 < offs.length ? offs[i + 1] : ende)));
  }
  return aus;
}

test('constant tables are written byte for byte as the descriptor lists them', () => {
  const b = schreibeExportPdb(DREI(), BAUM());
  for (const typ of [0x06, 0x10, 0x11, 0x12]) {
    assert.deepEqual(liesExportRohZeilen(b, typ).map((r) => r.toString('hex')), KONSTANTE_ZEILEN[typ], `table ${typ}`);
  }
});

// ---------------------------------------------------------------- structure against the descriptor

const FREI = new Set(['index_shift', 'sample_rate', 'file_size', 'unknown2', 'artwork_id', 'key_id', 'label_id', 'remixer_id', 'bitrate', 'tempo',
  'genre_id', 'album_id', 'artist_id', 'id', 'year', 'sample_depth', 'duration', 'file_type', 'track_number', 'composer_id', 'rating']);

// Slots that carry input text: the spec's rule (short ASCII, long ASCII, UTF-16) applies, whatever form the reference happens to show there.
const TEXT_SLOTS = new Set(['mix_name', 'kommentar', 'titel', 'dateiname', 'dateipfad']);

test('structure: header constants, table pointers, page flags, page headers and the track row against the descriptor', () => {
  const tracks = Array.from({ length: 40 }, (_, i) => satz(i + 1, { label: i % 2 ? 'L' : null, artwork_id: i < 5 ? i + 1 : 0, remixer: i % 3 ? 'R' : null }));
  // the long string forms: UTF-16 title, UTF-16 artist and album, long ASCII comment
  tracks.push(satz(41, { titel: 'Tr\u00e4ume', kuenstler: 'K\u00fcnstler', album: '\u00c4lbum', kommentar: 'c'.repeat(200) }));
  tracks.push(satz(42, { titel: 'Long ' + 't'.repeat(150), mix_name: '\u00dcber Mix' }));
  const tree = [knoten(1, 'F', 0, true, 0), knoten(2, 'List', 1, false, 0, [1, 2, 3])];
  const b = schreibeExportPdb(tracks, tree);
  const d = beschreibung.dateien['export.pdb'];
  const kopf = liesDatei(b);
  assert.equal(b.readUInt32LE(0), d.kopf.erstes_wort);
  assert.equal(kopf.kopf.seitenGroesse, d.kopf.seitengroesse);
  assert.equal(kopf.kopf.tabellen, d.kopf.tabellen);
  assert.equal(b.readUInt32LE(0x10), d.kopf.unbekannt);
  const r = liesExport(b);
  r.tabellen.forEach((t, k) => {
    const soll = d.tabellen[k];
    assert.equal(t.typ, soll.typ);
    assert.equal(t.erste, 2 * k + 1, 'the pointer rule: table k opens at page 2k+1');
    assert.equal(b[t.erste * SEITE + 0x1b], parseInt(soll.index_flag, 16));
    const befuellt = soll.art !== 'leer' && t.zeilen > 0;
    if (!befuellt) assert.equal(t.leer, 2 * k + 2);
    for (const f of t.flags.slice(1)) assert.equal(f, 0x24, `a freshly written data page has no deleted slot (flag rule), table ${t.typ}`);
    if (befuellt) assert.ok(t.leer > t.letzte, 'the empty candidate lies behind the last page');
    // page header words
    for (const s of liesZeilen(b, t.erste, t.letzte)) {
      const po = s.seite * SEITE;
      const w = (o) => b.readUInt16LE(po + o);
      const index = (b[po + 0x1b] & 0x40) !== 0;
      const sk = beschreibung.dateien['export.pdb'].seitenkopf[index ? 'index' : 'daten'];
      for (const [o, erlaubt] of Object.entries(sk)) {
        if (erlaubt === 'variabel') continue;
        assert.ok(erlaubt.map((x) => parseInt(x, 16)).includes(w(parseInt(o, 16))), `page ${s.seite} word ${o} is ${w(parseInt(o, 16)).toString(16)}`);
      }
    }
  });
  assert.ok(r.tabellen[0].seiten > 3, '40 tracks need several data pages');
  assert.equal(r.tracks.length, 42);
  assert.equal(r.tabellen[2].zeilen, r.artists.size, 'one artist row per name');
  assert.ok(r.tracks.some((g) => g.titel.startsWith('Tr')) && r.tracks.some((g) => g.kommentar.length === 200));
  // the track row against the descriptor
  const tz = beschreibung.track_zeile;
  const konst = beschreibung.track_zeile.konstanten;
  const dbk = beschreibung.track_zeile.je_datenbank_konstant;
  for (const g of r.tracks) {
    const o = g.zeile;
    assert.equal(b.readUInt16LE(o), parseInt(beschreibung.track_zeile.subtype, 16));
    for (const f of beschreibung.track_zeile.skalare) {
      const breite = { u8: 1, u16: 2, u32: 4 }[f.form];
      const off = o + parseInt(f.offset, 16);
      const wert = b.readUIntLE(off, breite);
      if (f.name === 'subtype') continue;
      if (f.name in konst) assert.equal(wert, typeof konst[f.name] === 'string' ? parseInt(konst[f.name], 16) : konst[f.name], `constant ${f.name}`);
      else if (dbk.felder.includes(f.name)) assert.equal(wert, dbk.wert_referenz[dbk.felder.indexOf(f.name)], `per-database constant ${f.name}`);
      else assert.ok(FREI.has(f.name), `field ${f.name} is neither constant nor allowed to differ`);
    }
    assert.equal(b.readUInt16LE(o + 0x02), 0x20 * slotVon(b, o), 'index_shift is slot * 0x20');
    const zeiger = Array.from({ length: 21 }, (_, i) => b.readUInt16LE(o + 0x5e + 2 * i));
    assert.equal(zeiger[0], parseInt(tz.string_zeiger.erster_string, 16));
    zeiger.forEach((p, i) => {
      const lk = b[o + p];
      const art = lk & 1 ? 'kurz' : `0x${lk.toString(16)}`;
      const erlaubt = TEXT_SLOTS.has(tz.string_slots[i]) ? ['kurz', '0x40', '0x90'] : tz.string_formen[tz.string_slots[i]];
      assert.ok(erlaubt.includes(art), `slot ${tz.string_slots[i]} has form ${art}`);
      if (!(lk & 1)) assert.equal(p % 4, 0, 'long strings start on a multiple of 4');
    });
    assert.deepEqual(zeiger, [...zeiger].sort((x, y) => x - y), 'the strings follow in slot order');
  }
  // the other row shapes
  const o2 = orakel(b);
  const form = beschreibung.zeilenformen;
  assert.ok(o2.kuenstler.every((a) => form['0x02'].subtypes.map((x) => parseInt(x, 16)).includes(a.subtype)));
  assert.ok(o2.alben.every((a) => form['0x03'].subtypes.map((x) => parseInt(x, 16)).includes(a.subtype)));
  assert.ok(o2.kuenstler.some((a) => a.name === 'K\u00fcnstler'), 'a UTF-16 artist name is found');
  for (const typ of [0x02, 0x03]) {
    for (const off of zeilenVon(b, typ)) {
      const nah = typ === 0x02 ? b[off + 9] : b[off + 0x15];
      const lk = b[off + nah];
      if (!(lk & 1)) assert.equal(nah % 4, 0, 'a long name starts on a multiple of 4');
    }
  }
  assert.ok(o2.schluessel.every((k) => k.id === k.id2));
  assert.ok(o2.listen.some((k) => k.eltern === form['0x07'].wurzel_eltern[0]));
  assert.ok(o2.artwork.every((a) => a.pfad === artworkPfad(a.id, false)));
});

/** The slot of the row at absolute offset `o` on its page (0-based), read from the row index. */
function slotVon(b, o) {
  const seite = Math.floor(o / SEITE) * SEITE;
  const n = b.readUIntLE(seite + 0x18, 3) & 0x1fff;
  for (let i = 0; i < n; i++) {
    const g = i >> 4;
    const pos = seite + SEITE - 36 * (g + 1) + 30 - 2 * (i & 15);
    if (seite + 0x28 + b.readUInt16LE(pos) === o) return i;
  }
  throw new Error('row not in the index');
}

// ---------------------------------------------------------------- the oracle agrees on every row

test('40 tracks force several pages and a second index group; the oracle agrees with our reader on every row', () => {
  const tracks = Array.from({ length: 40 }, (_, i) => satz(i + 1, {
    titel: i % 4 === 0 ? `Tür ${i}` : `Title ${i}`, label: i % 2 ? 'Lbl' : null, remixer: i % 5 === 0 ? `Remix ${i}` : null,
    artwork_id: i % 3 === 0 ? i / 3 + 1 : 0,
  }));
  const tree = [knoten(1, 'F', 0, true, 0), knoten(2, 'All', 1, false, 0, tracks.map((t) => t.id)), knoten(3, 'Some', 0, false, 1, [5, 4, 3])];
  const b = schreibeExportPdb(tracks, tree, { datum: '2026-12-07' });
  const r = liesExport(b);
  const o = orakel(b);
  assert.equal(r.tracks.length, 40);
  assert.ok(r.tabellen[0].seiten >= 4);
  const gruppen = (typ) => liesZeilen(b, r.tabellen[typ].erste, r.tabellen[typ].letzte).some((s) => s.zeilen.length > 16);
  assert.ok(gruppen(8), 'the 43 playlist entries sit on one page with three row-index groups');
  assert.equal(o.tracks.length, 40);
  o.tracks.forEach((ot, i) => {
    const g = r.tracks[i];
    assert.equal(ot.felder.id, g.id);
    assert.equal(ot.strings.titel, g.titel);
    assert.equal(ot.strings.dateipfad, g.stick_pfad);
    assert.equal(ot.strings.dateiname, g.dateiname);
    assert.equal(ot.strings.analyse_pfad, g.analyse_pfad);
    assert.equal(ot.strings.datum_hinzu, g.datum_hinzu);
    assert.equal(ot.felder.tempo, g.bpm_x100);
    assert.equal(ot.felder.duration, g.dauer_s);
    assert.equal(ot.felder.sample_rate, g.rate_hz);
    assert.equal(ot.felder.file_size, g.groesse);
    assert.equal(ot.felder.year, g.jahr);
    assert.equal(ot.felder.artwork_id, g.artwork_id);
    assert.equal(ot.zeilen_offset, g.zeile);
  });
  const name = (liste, id) => liste.find((x) => x.id === id)?.name ?? null;
  o.tracks.forEach((ot, i) => {
    const g = r.tracks[i];
    assert.equal(ot.felder.artist_id === 0 ? null : name(o.kuenstler, ot.felder.artist_id), g.kuenstler);
    assert.equal(ot.felder.remixer_id === 0 ? null : name(o.kuenstler, ot.felder.remixer_id), g.remixer);
    assert.equal(ot.felder.album_id === 0 ? null : name(o.alben, ot.felder.album_id), g.album);
    assert.equal(ot.felder.genre_id === 0 ? null : name(o.genres, ot.felder.genre_id), g.genre);
    assert.equal(ot.felder.label_id === 0 ? null : name(o.labels, ot.felder.label_id), g.label);
    assert.equal(ot.felder.key_id === 0 ? null : name(o.schluessel, ot.felder.key_id), g.tonart);
  });
  assert.deepEqual(o.kuenstler.map((a) => [a.id, a.name]), [...r.artists]);
  assert.deepEqual(o.alben.map((a) => [a.id, a.name]), [...r.albums]);
  assert.deepEqual(o.genres.map((a) => [a.id, a.name]), [...r.genres]);
  assert.deepEqual(o.labels.map((a) => [a.id, a.name]), [...r.labels]);
  assert.deepEqual(o.schluessel.map((a) => [a.id, a.name]), [...r.keys]);
  assert.deepEqual(o.artwork.map((a) => [a.id, a.pfad]), [...r.artwork]);
  assert.deepEqual(o.listen.map((k) => ({ id: k.id, name: k.name, eltern: k.eltern, ordner: k.ordner, sort: k.sort, tracks: k.tracks })),
    r.listen.map((k) => ({ id: k.id, name: k.name, eltern: k.eltern, ordner: k.ordner, sort: k.sort, tracks: k.tracks })));
  assert.deepEqual(r.listen[1].tracks, tracks.map((t) => t.id));
  assert.deepEqual(r.listen[2].tracks, [5, 4, 3], 'entry order is the playlist order');
  const pr = JSON.parse(execFileSync('python3', ['-I', ORAKEL, '--pruefe-tracks', path.join(tmp, 'x.pdb')], { encoding: 'utf8' }));
  assert.equal(pr.rows, 40);
  assert.equal(pr.mismatch_rows, 0);
  assert.equal(pr.overlaps, 0);
});

test('long names (UTF-16 artist and album, names over 126 bytes) read back through both readers', () => {
  const t = satz(1, { kuenstler: 'Ärzte ' + 'x'.repeat(130), album: 'Albüm', genre: 'g'.repeat(140), label: 'ö' });
  const b = schreibeExportPdb([t], []);
  const r = liesExport(b);
  assert.equal(r.tracks[0].kuenstler, t.kuenstler);
  assert.equal(r.tracks[0].album, t.album);
  assert.equal(r.tracks[0].genre, t.genre);
  const o = orakel(b);
  assert.equal(o.kuenstler[0].name, t.kuenstler);
  assert.equal(o.alben[0].name, t.album);
  assert.equal(o.kuenstler[0].subtype, 0x60);
});

// ---------------------------------------------------------------- negative controls, one per table kind

/** Byte positions of the rows of table `typ`. */
const zeilenVon = (b, typ) => {
  const z = liesDatei(b).tabellen.find((t) => t.typ === typ);
  return liesZeilen(b, z.erste, z.letzte).flatMap((s) => s.zeilen.filter((p) => p.vorhanden).map((p) => p.offset));
};
const aendere = (b, pos, wert) => {
  const c = Buffer.from(b);
  c[pos] = wert;
  return c;
};

test('negative control, tracks: a flipped byte in a string offset changes what both readers return', () => {
  const tracks = DREI();
  const b = schreibeExportPdb(tracks, BAUM());
  const vorher = liesExport(b).tracks.map((t) => t.titel);
  const o = zeilenVon(b, 0x00)[0];
  const kaputt = aendere(b, o + 0x5e + 2 * 17, b[o + 0x5e + 2 * 17] + 2); // the title pointer, two bytes further
  let nachher;
  try {
    nachher = liesExport(kaputt).tracks.map((t) => t.titel);
  } catch (e) {
    assert.ok(e instanceof RangeError);
    nachher = null;
  }
  assert.notDeepEqual(nachher, vorher);
  assert.notDeepEqual(orakel(kaputt, 'k1.pdb').tracks.map((t) => t.strings.titel), vorher);
});

test('negative control, every filled table kind: a damaged byte shows in our reader or the oracle', () => {
  const tracks = DREI();
  const b = schreibeExportPdb(tracks, BAUM());
  const referenz = JSON.stringify(orakel(b));
  const lesbar = JSON.stringify(liesExport(b), (_k, v) => (v instanceof Map ? [...v] : v));
  // one byte in the name of each table kind: genre, artist, album, label, key, tree, artwork; one in a playlist entry and in the key id
  const ziele = [[0x01, 4 + 1], [0x02, 0x0a + 1], [0x03, 0x16 + 1], [0x04, 4 + 1], [0x05, 8 + 1], [0x07, 0x14 + 1], [0x0d, 4 + 1], [0x08, 4], [0x05, 4]];
  for (const [typ, versatz] of ziele) {
    const pos = zeilenVon(b, typ)[0] + versatz;
    const kaputt = aendere(b, pos, b[pos] ^ 0x04);
    let aenderung = false;
    try {
      aenderung = JSON.stringify(liesExport(kaputt), (_k, v) => (v instanceof Map ? [...v] : v)) !== lesbar;
    } catch (e) {
      assert.ok(e instanceof RangeError, `table ${typ}: ${e.message}`);
      aenderung = true;
    }
    assert.ok(aenderung, `table ${typ}: our reader sees the damage`);
    const orakelSieht = JSON.stringify(orakel(kaputt, `k${typ}.pdb`)) !== referenz;
    assert.ok(orakelSieht, `table ${typ}: the oracle sees the damage`);
  }
});

test('negative control, structure: a writer that drops or adds a table, or changes a constant row, fails the checks', () => {
  const b = schreibeExportPdb(DREI(), BAUM());
  const d = beschreibung.dateien['export.pdb'];
  const ohne = Buffer.from(b);
  ohne.writeUInt32LE(19, 8); // one table pointer fewer
  assert.notEqual(liesExport(ohne).tabellen.length, d.tabellen.length);
  const farbe = zeilenVon(b, 0x06)[0] + 0x09; // a letter of 'Pink'
  const veraendert = liesExportRohZeilen(aendere(b, farbe, 0x58), 0x06).map((r) => r.toString('hex'));
  assert.notDeepEqual(veraendert, KONSTANTE_ZEILEN[0x06]);
  const ext = schreibeExportExtPdb();
  const mehr = Buffer.from(ext);
  mehr.writeUInt32LE(10, 8);
  assert.throws(() => liesExport(mehr), RangeError, 'a tenth pointer that points at nothing is refused');
});
