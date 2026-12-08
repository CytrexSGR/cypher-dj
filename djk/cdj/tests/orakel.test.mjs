// Test oracle and structure descriptor (plan task 3): the Python readers agree with our TypeScript reader on files built here, a flipped bit
// changes their result, the committed descriptor has the shape the writers rely on and holds no user string, and (when CYPHERDJ_CDJ_REFERENZ
// names a reference export) the oracle reproduces every track row and the descriptor equals a fresh one. Only the reference tests skip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SEITE, SeitenBauer } from '../pdb/pages.ts';
import { liesDatei, liesZeilen } from '../pdb/leser.ts';
import { schreibeString } from '../pdb/strings.ts';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const PDB_ORAKEL = path.join(HIER, 'orakel', 'pdb_orakel.py');
const ANLZ_ORAKEL = path.join(HIER, 'orakel', 'anlz_orakel.py');
const STRUKTUR = path.join(HIER, '..', 'werkzeuge', 'reference_struktur.py');
const DESKRIPTOR = path.join(HIER, 'daten', 'referenz_struktur.json');

const python = (...args) => execFileSync('python3', ['-I', ...args], { maxBuffer: 256 << 20, encoding: 'utf8' });
const orakel = (datei, ...opt) => JSON.parse(python(PDB_ORAKEL, ...opt, datei));
const anlzOrakel = (datei, ...opt) => JSON.parse(python(ANLZ_ORAKEL, ...opt, datei));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-orakel-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const schreibe = (name, bytes) => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, bytes);
  return p;
};

// ---------------------------------------------------------------- a small export.pdb of the 20-table shape, built with our page writer

const u32 = (...w) => Buffer.concat(w.map((x) => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b; }));
const u16 = (x) => { const b = Buffer.alloc(2); b.writeUInt16LE(x); return b; };
const str = (s) => schreibeString(s);

/** A track row: 0x5e bytes of scalars, 21 string pointers, then the strings in slot order (pointers relative to the row start). */
function trackZeile(t) {
  const kopf = Buffer.alloc(0x5e);
  kopf.writeUInt16LE(0x24, 0x00);
  kopf.writeUInt32LE(0x000c0700, 0x04);
  kopf.writeUInt32LE(t.rate, 0x08);
  kopf.writeUInt32LE(t.groesse, 0x10);
  kopf.writeUInt32LE(t.artwork, 0x1c);
  kopf.writeUInt32LE(t.key, 0x20);
  kopf.writeUInt32LE(t.bitrate, 0x30);
  kopf.writeUInt32LE(t.tempo, 0x38);
  kopf.writeUInt32LE(t.genre, 0x3c);
  kopf.writeUInt32LE(t.album, 0x40);
  kopf.writeUInt32LE(t.artist, 0x44);
  kopf.writeUInt32LE(t.id, 0x48);
  kopf.writeUInt16LE(t.jahr, 0x50);
  kopf.writeUInt16LE(16, 0x52);
  kopf.writeUInt16LE(t.dauer, 0x54);
  kopf.writeUInt16LE(1, 0x5a);
  kopf.writeUInt16LE(3, 0x5c);
  const texte = Array.from({ length: 21 }, () => '');
  texte[17] = t.titel;
  texte[19] = t.dateiname;
  texte[20] = t.pfad;
  const teile = texte.map((s, i) => (i === 0 ? Buffer.from([0x03]) : str(s)));
  const zeiger = Buffer.alloc(42);
  let pos = 0x88;
  teile.forEach((b, i) => { zeiger.writeUInt16LE(pos, 2 * i); pos += b.length; });
  return Buffer.concat([kopf, zeiger, ...teile]);
}

const langerName = 'x'.repeat(130);
const titel = (i) => (i % 5 === 1 ? `Mädchen ${i}` : i % 5 === 2 ? `Emoji ${i} 😀` : i === 3 ? langerName : `Title ${i}`);

/** Table writer: one index page, then data pages; rows go to the next page when one is full. */
function fuelle(sb, typ, zeilen) {
  const idx = sb.indexSeite(typ);
  let aktuell = null;
  let letzte = idx;
  for (const z of zeilen) {
    if (aktuell === null || !sb.zeileHinzu(aktuell, z)) {
      aktuell = sb.neueSeite(typ);
      assert.equal(sb.zeileHinzu(aktuell, z), true);
      letzte = aktuell;
    }
  }
  sb.tabelle(typ, idx, letzte, sb.leerSeite());
}

function baueExport() {
  const sb = new SeitenBauer();
  const spuren = Array.from({ length: 20 }, (_, i) => i + 1);
  const inhalt = {
    0x00: spuren.map((id) => trackZeile({ id, rate: 44100, groesse: 1000 * id, artwork: id, key: 1 + (id % 2), bitrate: 320, tempo: 12000 + id,
      genre: 1, album: 1, artist: 1, jahr: 2020, dauer: 200 + id, titel: titel(id), dateiname: `f${id}.mp3`, pfad: `/Contents/f${id}.mp3` })),
    0x01: [Buffer.concat([u32(1), str('House')]), Buffer.concat([u32(2), str('Techno')]), Buffer.concat([u32(3), str('Dub')])],
    0x02: [1, 2].map((id) => Buffer.concat([u16(0x60), u16(0), u32(id), Buffer.from([3, 0x0a]), str(`Artist ${id}`)])),
    0x03: [1, 2].map((id) => Buffer.concat([u16(0x80), u16(0), u32(0), u32(1), u32(id), u32(0), Buffer.from([3, 0x16]), str(`Album ${id}`)])),
    0x04: [Buffer.concat([u32(1), str('Label')])],
    0x05: [Buffer.concat([u32(1), u32(1), str('8A')]), Buffer.concat([u32(2), u32(2), str('9A')])],
    0x07: [Buffer.concat([u32(0, 0, 1, 1, 0), str('Set one')]), Buffer.concat([u32(0, 0, 2, 2, 0), str('Set two')])],
    0x08: [[1, 3, 1], [2, 1, 1], [3, 2, 1], [1, 2, 2], [2, 3, 2]].map(([e, t, l]) => u32(e, t, l)),
    // 40 artwork rows: more than one row per page (the old reader saw only the first row of each page)
    0x0d: Array.from({ length: 40 }, (_, i) => {
      const ordner = String(Math.floor((i + 1) / 20) + 1).padStart(5, '0');
      return Buffer.concat([u32(i + 1), str(`/PIONEER/Artwork/${ordner}/a${i + 1}.jpg`)]);
    }),
  };
  for (let typ = 0; typ < 0x14; typ++) fuelle(sb, typ, inhalt[typ] ?? []);
  return sb.bytes(42);
}

const exportBytes = baueExport();

/** Both readers on the same bytes: table pointers, chains, flags, row slots and presence agree. */
function vergleiche(bytes, datei) {
  const o = orakel(datei);
  const d = liesDatei(bytes);
  assert.equal(o.kopf.seitengroesse, d.kopf.seitenGroesse);
  assert.equal(o.kopf.tabellen, d.kopf.tabellen);
  assert.equal(o.kopf.naechste_frei, d.kopf.naechsteFrei);
  assert.equal(o.kopf.sequenz, d.kopf.sequenz);
  assert.equal(o.tabellen.length, d.tabellen.length);
  d.tabellen.forEach((t, i) => {
    const ot = o.tabellen[i];
    assert.deepEqual({ typ: ot.typ, leer: ot.leer, erste: ot.erste, letzte: ot.letzte }, t);
    const seiten = liesZeilen(bytes, t.erste, t.letzte);
    assert.deepEqual(ot.seiten.map((s) => s.seite), seiten.map((s) => s.seite), `chain of table ${t.typ}`);
    seiten.forEach((s, k) => {
      assert.equal(ot.seiten[k].flags, s.flags);
      assert.deepEqual(ot.seiten[k].zeilen_offsets, s.zeilen.map((z) => z.offset), `row offsets of page ${s.seite}`);
      assert.deepEqual(ot.seiten[k].vorhanden, s.zeilen.map((z) => z.vorhanden), `presence of page ${s.seite}`);
    });
  });
  return o;
}

test('oracle and pdb/leser.ts agree on table pointers, chains, flags, row offsets and presence of a 20-table file', () => {
  const o = vergleiche(exportBytes, schreibe('export.pdb', exportBytes));
  assert.equal(o.tabellen.length, 20);
  const nach = (typ) => o.tabellen.find((t) => t.typ === typ);
  assert.ok(nach(0x00).seiten.length >= 3, 'the track table spans more than one data page');
  assert.ok(nach(0x0d).seiten.length >= 2, 'the artwork table spans more than one data page');
  assert.equal(nach(0x09).seiten.length, 1, 'an empty table is its one index page');
});

test('oracle decodes the content tables of the fixture, every row of a page (artwork bug of the old reader)', () => {
  const o = orakel(schreibe('export.pdb', exportBytes));
  assert.equal(o.tracks.length, 20);
  assert.deepEqual(o.tracks.map((t) => t.felder.id), Array.from({ length: 20 }, (_, i) => i + 1));
  o.tracks.forEach((t) => assert.equal(t.strings.titel, titel(t.felder.id)));
  assert.equal(o.tracks[2].strings.titel.length, 130, 'long ASCII title');
  assert.equal(o.tracks.find((t) => t.felder.id === 3).strings.titel, langerName);
  assert.ok(o.tracks.some((t) => t.strings.titel.endsWith('😀')), 'UTF-16 title with a surrogate pair');
  assert.equal(o.tracks[0].strings.isrc, '', 'the ISRC slot takes the empty short form');
  assert.equal(o.tracks[0].strings.dateipfad, '/Contents/f1.mp3');
  assert.equal(o.tracks[4].felder.tempo, 12005);
  assert.deepEqual(o.genres.map((g) => g.name), ['House', 'Techno', 'Dub']);
  assert.deepEqual(o.kuenstler.map((k) => k.name), ['Artist 1', 'Artist 2']);
  assert.deepEqual(o.alben.map((a) => [a.id, a.name, a.kuenstler_id]), [[1, 'Album 1', 1], [2, 'Album 2', 1]]);
  assert.deepEqual(o.labels.map((l) => l.name), ['Label']);
  assert.deepEqual(o.schluessel.map((k) => k.name), ['8A', '9A']);
  assert.equal(o.artwork.length, 40, 'all 40 artwork rows, not the first row of each page');
  assert.equal(new Set(o.artwork.map((a) => a.pfad)).size, 40);
  assert.equal(o.artwork[39].pfad, '/PIONEER/Artwork/00003/a40.jpg');
  const set1 = o.listen.find((l) => l.name === 'Set one');
  assert.deepEqual(set1.tracks, [3, 1, 2], 'entries come back in entry order');
  assert.deepEqual(o.listen.find((l) => l.name === 'Set two').tracks, [2, 3]);
});

test('the oracle rebuilds every track row from its fields and claims the same bytes (no mismatch, no overlap)', () => {
  const r = orakel(schreibe('export.pdb', exportBytes), '--pruefe-tracks');
  assert.equal(r.rows, 20);
  assert.equal(r.mismatch_rows, 0);
  assert.equal(r.overlaps, 0);
  assert.equal(r.first_bad, null);
});

test('negative controls: a flipped presence bit, row offset or next_page changes what the oracle reports', () => {
  const original = orakel(schreibe('export.pdb', exportBytes));
  const erste = original.tabellen[0].seiten[1]; // first data page of the track table
  const maske = (erste.seite + 1) * SEITE - 36 + 32;
  const flip = (bytes, pos, bit) => { const k = Buffer.from(bytes); k[pos] ^= bit; return k; };

  const m = orakel(schreibe('m.pdb', flip(exportBytes, maske, 0x01)));
  assert.notDeepEqual(m.tabellen[0].seiten[1].vorhanden, erste.vorhanden, 'presence mask');

  const offsetPos = (erste.seite + 1) * SEITE - 36 + 30; // slot 0
  const v = orakel(schreibe('v.pdb', flip(exportBytes, offsetPos, 0x04)));
  assert.notDeepEqual(v.tabellen[0].seiten[1].zeilen_offsets, erste.zeilen_offsets, 'row offset');

  const naechste = erste.seite * SEITE + 0x0c;
  const n = orakel(schreibe('n.pdb', flip(exportBytes, naechste, 0x40)));
  assert.notDeepEqual(n.tabellen[0].seiten.map((s) => s.seite), original.tabellen[0].seiten.map((s) => s.seite), 'next_page');

  const zaehler = erste.seite * SEITE + 0x18; // 13-bit counter of allocated slots
  const c = orakel(schreibe('c.pdb', flip(exportBytes, zaehler, 0x01)));
  assert.notDeepEqual(c.tabellen[0].seiten[1].zeilen_offsets, erste.zeilen_offsets, 'slot counter');
});

test('a file with the nine tables of exportExt.pdb gets the structure part only', () => {
  const sb = new SeitenBauer();
  for (let typ = 0; typ < 9; typ++) fuelle(sb, typ, []);
  const bytes = sb.bytes(7);
  const o = vergleiche(bytes, schreibe('ext.pdb', bytes));
  assert.equal(o.tabellen.length, 9);
  assert.equal('tracks' in o, false);
});

// ---------------------------------------------------------------- the ANLZ oracle on a hand-built file

const be32 = (x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; };
const be16 = (x) => { const b = Buffer.alloc(2); b.writeUInt16BE(x); return b; };

function anlzDatei() {
  const pfad = Buffer.concat([Buffer.from('/Contents/a.mp3', 'utf16le').swap16(), Buffer.alloc(2)]);
  const ppth = Buffer.concat([Buffer.from('PPTH'), be32(16), be32(16 + pfad.length), be32(pfad.length), pfad]);
  const beats = [[1, 12000, 0], [2, 12000, 500], [3, 12000, 1000]];
  const pqtz = Buffer.concat([Buffer.from('PQTZ'), be32(24), be32(24 + 8 * beats.length), be32(0), be32(0x00080000), be32(beats.length),
    ...beats.map(([n, t, ms]) => Buffer.concat([be16(n), be16(t), be32(ms)]))]);
  const gesamt = 28 + ppth.length + pqtz.length;
  const pmai = Buffer.concat([Buffer.from('PMAI'), be32(28), be32(gesamt), be32(1), be32(0x10000), be32(0x10000), be32(0)]);
  return Buffer.concat([pmai, ppth, pqtz]);
}

test('the ANLZ oracle walks the section chain (PMAI steps by its header length) and decodes path and grid', () => {
  const bytes = anlzDatei();
  const o = anlzOrakel(schreibe('ANLZ0000.DAT', bytes));
  assert.equal(o.datei_laenge, bytes.length);
  assert.equal(o.kette_endet_am_dateiende, true);
  assert.deepEqual(o.abschnitte.map((a) => a.tag), ['PMAI', 'PPTH', 'PQTZ']);
  assert.equal(o.abschnitte[0].felder.datei_laenge, bytes.length);
  assert.equal(o.abschnitte[1].felder.pfad, '/Contents/a.mp3');
  assert.equal(o.abschnitte[1].felder.abschluss, '0000');
  assert.deepEqual(o.abschnitte[2].felder.beats, [[1, 12000, 0], [2, 12000, 500], [3, 12000, 1000]]);
  assert.deepEqual(o.abschnitte[2].kopf_woerter.slice(3), [0, 0x00080000, 3]);
});

test('the ANLZ oracle reports a broken chain instead of a plausible result', () => {
  const bytes = anlzDatei();
  const kurz = bytes.subarray(0, bytes.length - 3);
  assert.equal(anlzOrakel(schreibe('kurz.DAT', kurz)).kette_endet_am_dateiende, false);
  const falsch = Buffer.from(bytes);
  falsch.writeUInt32BE(falsch.readUInt32BE(28 + 8) + 4, 28 + 8); // PPTH length one word too long
  assert.equal(anlzOrakel(schreibe('falsch.DAT', falsch)).kette_endet_am_dateiende, false);
});

// ---------------------------------------------------------------- the committed descriptor

const beschreibung = JSON.parse(fs.readFileSync(DESKRIPTOR, 'utf8'));
const dateien = beschreibung.pdb.dateien;

test('descriptor: the table set of both files in on-disk order, with the kind of every table', () => {
  assert.deepEqual(dateien['export.pdb'].tabellen.map((t) => t.typ), Array.from({ length: 20 }, (_, i) => i));
  assert.deepEqual(dateien['exportExt.pdb'].tabellen.map((t) => t.typ), Array.from({ length: 9 }, (_, i) => i));
  const art = (datei, typ) => dateien[datei].tabellen.find((t) => t.typ === typ).art;
  for (const t of [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x07, 0x08, 0x0d]) assert.equal(art('export.pdb', t), 'befuellt', `type ${t}`);
  for (const t of [0x06, 0x10, 0x11, 0x12, 0x13]) assert.equal(art('export.pdb', t), 'konstant', `type ${t}`);
  for (const t of [0x09, 0x0a, 0x0b, 0x0c, 0x0e, 0x0f]) assert.equal(art('export.pdb', t), 'leer', `type ${t}`);
  for (const t of dateien['exportExt.pdb'].tabellen) assert.equal(t.art, 'leer');
  assert.equal(dateien['export.pdb'].kopf.tabellen, 20);
  assert.equal(dateien['exportExt.pdb'].kopf.tabellen, 9);
  assert.equal(dateien['export.pdb'].kopf.unbekannt, 5);
  assert.equal(beschreibung.pdb.kopf.seitengroesse, SEITE);
});

test('descriptor: page flags, the rule behind flag 0x34 and the index form', () => {
  for (const d of Object.values(dateien)) {
    assert.equal(d.flag_regel_gilt, true, 'flag 0x34 exactly on pages with deleted rows');
    assert.equal(d.zeiger_regel_gilt, true, 'table k opens at page 2k+1');
    for (const t of d.tabellen) {
      assert.equal(t.index_flag, '0x64');
      for (const f of t.daten_flags) assert.ok(['0x24', '0x34'].includes(f), `flag ${f}`);
      if (t.art === 'leer' && !t.referenz_hat_zeilen) assert.deepEqual(t.daten_flags, [], 'a table empty in the reference has no data page');
    }
  }
  assert.equal(beschreibung.pdb.kopf.daten_flag, '0x24');
  const index = (typ) => dateien['export.pdb'].tabellen.find((t) => t.typ === typ).index;
  for (const typ of [0x00, 0x01, 0x07]) {
    assert.equal(index(typ).eintraege, true, `the reference index page of ${typ} carries entries`);
    assert.equal(index(typ).zeigt_auf_datenseiten, true);
  }
  for (const typ of [0x02, 0x03, 0x04, 0x05, 0x08, 0x0d]) assert.equal(index(typ).eintraege, false, `type ${typ}`);
});

test('descriptor: the constant tables carry their rows, the history table a template, nothing else carries rows', () => {
  const rows = (typ) => dateien['export.pdb'].tabellen.find((t) => t.typ === typ);
  assert.equal(rows(0x06).zeilen_hex.length, 8);
  assert.equal(rows(0x10).zeilen_hex.length, 27);
  assert.equal(rows(0x11).zeilen_hex.length, 22);
  assert.equal(rows(0x12).zeilen_hex.length, 17);
  for (const typ of [0x06, 0x10, 0x11, 0x12]) {
    assert.equal(rows(typ).zeilen, rows(typ).zeilen_hex.length);
    for (const h of rows(typ).zeilen_hex) assert.match(h, /^(?:[0-9a-f]{2})+$/);
  }
  const hist = rows(0x13);
  assert.equal(hist.zeilen, 1);
  assert.equal(Buffer.from(hist.zeile_vorlage, 'hex').length, 0x28);
  assert.equal(Buffer.from(hist.zeile_vorlage, 'hex').subarray(0x0d, 0x17).toString('latin1'), '0000-00-00', 'the date of the reference is not stored');
  assert.deepEqual(Buffer.from(hist.zeile_vorlage, 'hex').subarray(2, 8), Buffer.alloc(6), 'index shift and counter are zeroed');
  for (const d of Object.values(dateien)) {
    for (const t of d.tabellen) if (!['konstant'].includes(t.art)) assert.equal(t.zeilen_hex, undefined, `type ${t.typ}`);
  }
  assert.equal(dateien['exportExt.pdb'].tabellen.find((t) => t.typ === 3).referenz_zeilen, 28);
  assert.equal(dateien['exportExt.pdb'].tabellen.find((t) => t.typ === 7).referenz_zeilen, 1);
});

test('descriptor: track row field map, string slots and the key notation', () => {
  const z = beschreibung.pdb.track_zeile;
  assert.equal(z.subtype, '0x24');
  assert.equal(z.skalare.length, 31);
  assert.equal(z.skalare.find((s) => s.name === 'tempo').offset, '0x38');
  assert.equal(z.skalare.find((s) => s.name === 'id').offset, '0x48');
  assert.equal(z.string_slots.length, 21);
  assert.equal(z.string_slots[17], 'titel');
  assert.equal(z.string_zeiger.erster_string, '0x88');
  assert.equal(z.konstanten.bitmask, '0x000c0700');
  assert.equal(z.konstanten.offset_magic, 3);
  assert.deepEqual(z.je_datenbank_konstant.felder, ['unknown3', 'unknown4']);
  assert.equal(beschreibung.pdb.schluessel_notation, 'camelot');
  assert.equal(beschreibung.pdb.zeilenformen['0x0d'].felder[1].name, 'pfad');
});

test('descriptor: ANLZ section order and header lengths per file kind', () => {
  const a = beschreibung.anlz;
  assert.deepEqual(a.dat.karten, [['PMAI', 'PPTH', 'PVBR', 'PQTZ', 'PWAV', 'PWV2', 'PCOB', 'PCOB']]);
  assert.ok(a.ext.karten.some((k) => k.join(' ') === 'PMAI PPTH PWV3 PCOB PCOB PCO2 PCO2 PQT2 PWV5 PWV4'));
  assert.ok(a.ext.karten.some((k) => k.join(' ') === 'PMAI PPTH PWV3 PCOB PCOB PCO2 PCO2 PWV5 PWV4'), 'very short tracks have no PQT2');
  assert.deepEqual(a.ex2.karten, [['PMAI', 'PPTH', 'PWV7', 'PWV6', 'PWVC']]);
  const abschnitt = (art, name) => a[art].abschnitte.find((s) => s.abschnitt === name);
  assert.equal(abschnitt('dat', 'PMAI#1').kopf_laenge, 28);
  assert.equal(abschnitt('dat', 'PVBR#1').laenge, 1620);
  assert.equal(abschnitt('ex2', 'PWV6#1').laenge, 3620);
  assert.equal(abschnitt('ex2', 'PWVC#1').kopf_laenge, 14);
  assert.equal(abschnitt('ext', 'PQT2#1').kopf_laenge, 56);
  assert.equal(abschnitt('ext', 'PWV4#1').laenge, 7224);
  assert.equal(abschnitt('ext', 'PWV5#1').woerter.find((w) => w.offset === '0x0c').wert, '0x00000002');
  assert.equal(a.pwvc_haeufigstes_tripel.length, 3);
});

test('descriptor: no path, name, extension or home folder of anybody, and every string is hex, an identifier or a fixed text', () => {
  const text = fs.readFileSync(DESKRIPTOR, 'utf8');
  assert.doesNotMatch(text, /\/Contents|\/home\/|\.mp3|\.flac|\.wav|\.aiff|\.m4a|@|[A-Z]:\\/i);
  const walk = (v, f) => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, f));
    else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, f));
    else f(v);
  };
  const feste = /^(?:[a-z][a-z0-9_]*|0x[0-9a-f]+|[0-9a-f]+|(?:export|exportExt)\.pdb|P[A-Z0-9]{3}(?:#\d)?)$/;
  const prosa = (s) => /^[A-Za-z0-9 .,;:'()%/=<>|*+#&\-]+$/.test(s) && s.length > 4;
  const fremd = [];
  walk(beschreibung, (v) => { if (typeof v === 'string' && !feste.test(v) && !prosa(v)) fremd.push(v); });
  assert.deepEqual(fremd, []);
  // the prose texts are the script's own: the guard refuses anything else (a title of the reference cannot slip in)
  const r = spawnSync('python3', ['-I', '-c',
    'import importlib.util,sys\n' +
    's=importlib.util.spec_from_file_location("r",sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\n' +
    'm.pruefe_ausgabe({"titel":"Some Title"})', STRUKTUR], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /refused/);
  const gut = spawnSync('python3', ['-I', '-c',
    'import importlib.util,sys\n' +
    's=importlib.util.spec_from_file_location("r",sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\n' +
    'm.pruefe_ausgabe({"zeilen_hex":["00ff"],"typ":3,"form":"u32"})', STRUKTUR], { encoding: 'utf8' });
  assert.equal(gut.status, 0, gut.stderr);
});

// ---------------------------------------------------------------- the reference export, when the environment names it

const ref = process.env.CYPHERDJ_CDJ_REFERENZ;
const refOrdner = ref ? [ref, path.join(ref, 'PIONEER')].find((p) => fs.existsSync(path.join(p, 'rekordbox', 'export.pdb'))) : undefined;
const ohneReferenz = { skip: refOrdner === undefined };

test('reference: the oracle reproduces every field of every track row from its own model', ohneReferenz, () => {
  const r = orakel(path.join(refOrdner, 'rekordbox', 'export.pdb'), '--pruefe-tracks');
  assert.ok(r.rows > 0);
  assert.equal(r.mismatch_rows, 0);
  assert.equal(r.overlaps, 0);
});

test('reference: oracle and pdb/leser.ts agree on every table of both database files', ohneReferenz, () => {
  for (const name of ['export.pdb', 'exportExt.pdb']) {
    const datei = path.join(refOrdner, 'rekordbox', name);
    vergleiche(fs.readFileSync(datei), datei);
  }
});

test('reference: reference_struktur.py --pruefen reports the committed descriptor equal to a fresh one', ohneReferenz, () => {
  assert.equal(python(STRUKTUR, '--pruefen', refOrdner).trim(), 'equal');
});

test('reference: ANLZ files of every kind end on their section chain and follow a section map of the descriptor', ohneReferenz, () => {
  const wurzel = path.join(refOrdner, 'USBANLZ');
  const gesehen = { dat: 0, ext: 0, ex2: 0 };
  for (const p of fs.readdirSync(wurzel).sort().slice(0, 2)) {
    for (const nr of fs.readdirSync(path.join(wurzel, p)).sort().slice(0, 3)) {
      for (const [art, endung] of [['dat', 'DAT'], ['ext', 'EXT'], ['ex2', '2EX']]) {
        const datei = path.join(wurzel, p, nr, `ANLZ0000.${endung}`);
        if (!fs.existsSync(datei)) continue;
        const o = anlzOrakel(datei);
        assert.equal(o.kette_endet_am_dateiende, true, datei.slice(wurzel.length));
        assert.ok(beschreibung.anlz[art].karten.some((k) => k.join(' ') === o.abschnitte.map((a) => a.tag).join(' ')), `${art} section map`);
        gesehen[art]++;
      }
    }
  }
  assert.ok(gesehen.dat > 0 && gesehen.ext > 0 && gesehen.ex2 > 0);
});
