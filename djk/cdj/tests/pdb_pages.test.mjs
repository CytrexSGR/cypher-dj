// PDB pages and row index (spec 4.1): page header, heap, row-index groups of 16, page chains, table pointers, empty form, negative controls
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SEITE, SeitenBauer } from '../pdb/pages.ts';
import { liesDatei, liesZeilen } from '../pdb/leser.ts';

const KOPF = 0x28;
const zeile = (n, fuell) => Buffer.alloc(n, fuell);
// Distinct dummy content per row so that a misplaced row cannot read back as the right one.
const inhalt = (nr, n) => Buffer.from(Array.from({ length: n }, (_, i) => (nr * 31 + i) & 0xff));

const packed = (b, seite) => b.readUIntLE(seite * SEITE + 0x18, 3);
const aufrunden = (n) => (n + 3) & ~3;
const indexBytes = (n) => (n === 0 ? 0 : 2 * n + 4 * Math.ceil(n / 16));

/** Builds one table `typ` from the given rows, one page per overflow; returns { bytes, seiten, erste, letzte, leer }. */
function baueTabelle(zeilen, typ = 0) {
  const sb = new SeitenBauer();
  const seiten = [sb.neueSeite(typ)];
  for (const z of zeilen) {
    if (!sb.zeileHinzu(seiten[seiten.length - 1], z)) {
      seiten.push(sb.neueSeite(typ));
      assert.equal(sb.zeileHinzu(seiten[seiten.length - 1], z), true, 'a row that fits an empty page must be accepted');
    }
  }
  const leer = sb.leerSeite();
  sb.tabelle(typ, seiten[0], seiten[seiten.length - 1], leer);
  return { bytes: sb.bytes(7), seiten, erste: seiten[0], letzte: seiten[seiten.length - 1], leer };
}

test('page size is 0x1000 and page 0 is the file header', () => {
  assert.equal(SEITE, 0x1000);
  const t = baueTabelle([zeile(8, 1)]);
  assert.equal(t.bytes.length % SEITE, 0);
  const d = liesDatei(t.bytes);
  assert.equal(d.kopf.seitenGroesse, 0x1000);
  assert.equal(d.kopf.tabellen, 1);
  assert.equal(d.kopf.sequenz, 7);
  assert.equal(t.bytes.readUInt32LE(0), 0);
});

test('one page with 3 rows: header fields, packed counts, sizes add up to the page', () => {
  const rows = [inhalt(1, 10), inhalt(2, 24), inhalt(3, 7)];
  const t = baueTabelle(rows, 5);
  assert.equal(t.seiten.length, 1);
  const p = t.seiten[0];
  const po = p * SEITE;
  assert.equal(t.bytes.readUInt32LE(po + 0x04), p, 'page_index');
  assert.equal(t.bytes.readUInt32LE(po + 0x08), 5, 'type');
  assert.equal(t.bytes.readUInt32LE(po + 0x0c), t.leer, 'next_page of the last page is the empty candidate');
  const v = packed(t.bytes, p);
  assert.equal(v & 0x1fff, 3, '13-bit offsets allocated');
  assert.equal(v >> 13, 3, '11-bit rows present');
  const flags = t.bytes[po + 0x1b];
  assert.equal(flags & 0x40, 0, 'a data page does not carry the index bit');
  const frei = t.bytes.readUInt16LE(po + 0x1c);
  const benutzt = t.bytes.readUInt16LE(po + 0x1e);
  assert.equal(benutzt, aufrunden(10) + aufrunden(24) + aufrunden(7), 'rows are padded to 4 bytes in the heap');
  assert.equal(frei + benutzt + KOPF + indexBytes(3), SEITE);

  const [seite] = liesZeilen(t.bytes, t.erste, t.letzte);
  assert.equal(seite.seite, p);
  assert.equal(seite.frei, frei);
  assert.equal(seite.benutzt, benutzt);
  assert.equal(seite.zeilen.length, 3);
  assert.ok(seite.zeilen.every((z) => z.vorhanden));
  let erwartet = 0;
  rows.forEach((r, i) => {
    assert.equal(seite.zeilen[i].offset, po + KOPF + erwartet, `row ${i} starts where the heap put it`);
    assert.deepEqual(t.bytes.subarray(seite.zeilen[i].offset, seite.zeilen[i].offset + r.length), r);
    erwartet += aufrunden(r.length);
  });
});

test('17 rows on one page: two row-index groups, the second with presence mask 0x0001', () => {
  const rows = Array.from({ length: 17 }, (_, i) => inhalt(i, 16));
  const t = baueTabelle(rows);
  assert.equal(t.seiten.length, 1);
  const p = t.seiten[0];
  const po = p * SEITE;
  const v = packed(t.bytes, p);
  assert.equal(v & 0x1fff, 17);
  assert.equal(v >> 13, 17);
  const g1 = po + SEITE - 36;
  const g2 = po + SEITE - 72;
  assert.equal(t.bytes.readUInt16LE(g1 + 32), 0xffff, 'group 1 presence mask');
  assert.equal(t.bytes.readUInt16LE(g2 + 32), 0x0001, 'group 2 presence mask');
  assert.equal(t.bytes.readUInt16LE(po + 0x1c) + t.bytes.readUInt16LE(po + 0x1e) + KOPF + indexBytes(17), SEITE);
  const [seite] = liesZeilen(t.bytes, t.erste, t.letzte);
  assert.equal(seite.zeilen.length, 17);
  for (let i = 0; i < 17; i++) {
    const g = i >> 4;
    const j = i & 15;
    const roh = t.bytes.readUInt16LE(po + SEITE - 36 * (g + 1) + 30 - 2 * j);
    assert.equal(seite.zeilen[i].offset, po + KOPF + roh, `offset of row ${i} read back equals the written heap offset`);
    assert.equal(roh, i * 16);
    assert.deepEqual(t.bytes.subarray(seite.zeilen[i].offset, seite.zeilen[i].offset + 16), rows[i]);
  }
});

test('rows that overflow one page form a chain; next_page links the pages, the last one points to the empty candidate', () => {
  const rows = Array.from({ length: 6 }, (_, i) => inhalt(i, 1500));
  const t = baueTabelle(rows, 3);
  assert.equal(t.seiten.length, 3, 'two 1500-byte rows fit a page, three do not');
  for (let i = 0; i < 3; i++) {
    const po = t.seiten[i] * SEITE;
    const next = i < 2 ? t.seiten[i + 1] : t.leer;
    assert.equal(t.bytes.readUInt32LE(po + 0x0c), next, `next_page of page ${i}`);
    assert.equal(packed(t.bytes, t.seiten[i]) & 0x1fff, 2);
  }
  const d = liesDatei(t.bytes);
  assert.deepEqual(d.tabellen, [{ typ: 3, leer: t.leer, erste: t.erste, letzte: t.letzte }]);
  assert.equal(d.tabellen[0].letzte, t.seiten[2], 'last of the table pointer is the last page of the chain');
  assert.equal(t.bytes.readUInt32LE(0x1c), 3, 'table pointers start at 0x1c: type');
  assert.equal(t.bytes.readUInt32LE(0x1c + 4), t.leer, 'empty candidate');
  assert.equal(t.bytes.readUInt32LE(0x1c + 8), t.erste, 'first page');
  assert.equal(t.bytes.readUInt32LE(0x1c + 12), t.letzte, 'last page');
  const seiten = liesZeilen(t.bytes, t.erste, t.letzte);
  assert.deepEqual(seiten.map((s) => s.seite), t.seiten);
  const alle = seiten.flatMap((s) => s.zeilen.map((z) => t.bytes.subarray(z.offset, z.offset + 1500)));
  assert.equal(alle.length, 6);
  alle.forEach((b, i) => assert.deepEqual(b, rows[i]));
});

test('several tables: the header lists them in the order given, pointers 16 bytes each, next unused page follows the last page', () => {
  const sb = new SeitenBauer();
  const a = sb.neueSeite(0);
  sb.zeileHinzu(a, zeile(8, 1));
  const b = sb.neueSeite(1);
  sb.zeileHinzu(b, zeile(8, 2));
  const c = sb.neueSeite(0 + 2);
  sb.zeileHinzu(c, zeile(8, 3));
  const e0 = sb.leerSeite();
  const e1 = e0 + 5; // a candidate beyond the written file is allowed (the reference has two of them)
  sb.tabelle(0, a, a, e0);
  sb.tabelle(1, b, b, e1);
  sb.tabelle(2, c, c, e0 + 6);
  const buf = sb.bytes(99);
  const d = liesDatei(buf);
  assert.deepEqual(d.tabellen.map((t) => t.typ), [0, 1, 2]);
  assert.equal(d.kopf.tabellen, 3);
  assert.equal(d.kopf.naechsteFrei, e0 + 7, 'one past the highest page or candidate');
  assert.equal(buf.length, (e0 + 1) * SEITE, 'only allocated pages are written');
  assert.equal(buf.readUInt32LE(0x1c + 16), 1);
});

test('empty table: exactly one index page (flag 0x64), zero rows, in the reference shape', () => {
  const sb = new SeitenBauer();
  const p = sb.indexSeite(9);
  const leer = sb.leerSeite();
  sb.tabelle(9, p, p, leer);
  const buf = sb.bytes(1);
  const po = p * SEITE;
  assert.equal(buf[po + 0x1b], 0x64);
  assert.equal(packed(buf, p), 0, 'no rows');
  assert.equal(buf.readUInt32LE(po + 0x0c), leer, 'next_page is the empty candidate');
  assert.equal(buf.readUInt16LE(po + 0x24), 0x3ec, 'index capacity of a 0x1000 page');
  assert.equal(buf.readUInt32LE(po + 0x28), p, 'own page index repeated in the index body');
  assert.equal(buf.readUInt32LE(po + 0x3c), 0x1ffffff8, 'unused index entry');
  assert.ok(buf.subarray(po + SEITE - 20, po + SEITE).every((x) => x === 0), 'the last 20 bytes stay zero');
  const seiten = liesZeilen(buf, p, p);
  assert.equal(seiten.length, 1);
  assert.equal(seiten[0].zeilen.length, 0);
  assert.equal(seiten[0].flags, 0x64);
  assert.deepEqual(liesDatei(buf).tabellen, [{ typ: 9, leer, erste: p, letzte: p }]);
});

test('an empty table that is followed by data pages: the index page chains to the first data page', () => {
  const sb = new SeitenBauer();
  const idx = sb.indexSeite(1);
  const d = sb.neueSeite(1, 0x34);
  sb.zeileHinzu(d, zeile(12, 4));
  const leer = sb.leerSeite();
  sb.tabelle(1, idx, d, leer);
  const buf = sb.bytes(2);
  assert.equal(buf.readUInt32LE(idx * SEITE + 0x0c), d);
  assert.equal(buf[d * SEITE + 0x1b], 0x34, 'the data page flag is passed through');
  const seiten = liesZeilen(buf, idx, d);
  assert.deepEqual(seiten.map((s) => [s.seite, s.flags, s.zeilen.length]), [[idx, 0x64, 0], [d, 0x34, 1]]);
});

test('a row that never fits a page is refused with an error, a full page answers false', () => {
  const sb = new SeitenBauer();
  const p = sb.neueSeite(0);
  assert.throws(() => sb.zeileHinzu(p, zeile(SEITE, 1)), RangeError);
  assert.equal(sb.zeileHinzu(p, zeile(4000, 1)), true);
  assert.equal(sb.zeileHinzu(p, zeile(100, 1)), false);
  assert.equal(sb.zeileHinzu(p, zeile(4, 1)), true, 'a small row still fits after a refusal');
});

test('table() refuses a broken chain, a duplicate type and an empty candidate that is a used page', () => {
  const sb = new SeitenBauer();
  const a = sb.neueSeite(0);
  const b = sb.neueSeite(1);
  const l = sb.leerSeite();
  assert.throws(() => sb.tabelle(0, a, b, l), Error, 'last page of another type');
  assert.throws(() => sb.tabelle(0, a, a, b), Error, 'candidate is a page of a table');
  sb.tabelle(0, a, a, l);
  assert.throws(() => sb.tabelle(0, a, a, l), Error, 'type registered twice');
});

// Negative controls: every single bit of a presence mask, of the two packed counters and of every next_page that the reader follows must
// either make the reader throw or change its result; never the same result silently.
function fixturDatei() {
  const rows = Array.from({ length: 21 }, (_, i) => inhalt(i, 1000));
  return baueTabelle(rows, 4);
}

function fluegel(buf, pos, bits, t) {
  const kopie = Buffer.from(buf);
  for (let bit = 0; bit < bits; bit++) {
    const alt = Buffer.from(kopie);
    alt[pos + (bit >> 3)] ^= 1 << (bit & 7);
    let ergebnis;
    try {
      ergebnis = JSON.stringify(liesZeilen(alt, t.erste, t.letzte));
    } catch {
      continue;
    }
    assert.notEqual(ergebnis, JSON.stringify(liesZeilen(buf, t.erste, t.letzte)), `bit ${bit} at ${pos} changed nothing`);
  }
}

test('negative controls: presence mask bits', () => {
  const t = fixturDatei();
  assert.ok(t.seiten.length >= 2);
  for (const p of t.seiten) fluegel(t.bytes, p * SEITE + SEITE - 36 + 32, 16, t);
});

test('negative controls: the 13-bit and 11-bit counters', () => {
  const t = fixturDatei();
  for (const p of t.seiten) fluegel(t.bytes, p * SEITE + 0x18, 24, t);
});

test('negative controls: next_page of every page of the chain, including the last one', () => {
  const t = fixturDatei();
  for (const p of t.seiten) fluegel(t.bytes, p * SEITE + 0x0c, 32, t);
});

test('negative controls: free and used size', () => {
  const t = fixturDatei();
  for (const p of t.seiten) {
    fluegel(t.bytes, p * SEITE + 0x1c, 16, t);
    fluegel(t.bytes, p * SEITE + 0x1e, 16, t);
  }
});

test('reader refuses a page whose own index or type field disagrees with its place in the chain', () => {
  const t = fixturDatei();
  const a = Buffer.from(t.bytes);
  a.writeUInt32LE(t.seiten[0] + 99, t.seiten[0] * SEITE + 0x04);
  assert.throws(() => liesZeilen(a, t.erste, t.letzte));
  const b = Buffer.from(t.bytes);
  b.writeUInt32LE(9, t.seiten[1] * SEITE + 0x08);
  assert.throws(() => liesZeilen(b, t.erste, t.letzte));
});

test('reader refuses a file header that does not fit', () => {
  const t = baueTabelle([zeile(8, 1)]);
  assert.throws(() => liesDatei(t.bytes.subarray(0, 10)));
  const k = Buffer.from(t.bytes);
  k.writeUInt32LE(0x1000 / 16 + 1000, 8);
  assert.throws(() => liesDatei(k), 'table pointers would run past page 0');
  const z = Buffer.from(t.bytes);
  z.writeUInt32LE(0x1234, 4);
  assert.throws(() => liesDatei(z), 'page size that is not a power of two');
});

// The reference stick, when the environment names it: the reader must walk every table without error and count rows consistently.
// Nothing of its content is asserted or stored; only structure. Skips when unset or absent.
const ref = process.env.CYPHERDJ_CDJ_REFERENZ;
const refDatei = ref
  ? [path.join(ref, 'rekordbox', 'export.pdb'), path.join(ref, 'PIONEER', 'rekordbox', 'export.pdb')].find((p) => fs.existsSync(p))
  : undefined;
test('the reader walks every table of the reference export.pdb', { skip: refDatei === undefined }, () => {
  const buf = fs.readFileSync(refDatei);
  const d = liesDatei(buf);
  assert.equal(d.kopf.tabellen, d.tabellen.length);
  assert.equal(d.kopf.seitenGroesse, 0x1000);
  for (const t of d.tabellen) {
    const seiten = liesZeilen(buf, t.erste, t.letzte);
    assert.equal(seiten[0].seite, t.erste);
    assert.equal(seiten[seiten.length - 1].seite, t.letzte);
    assert.ok(seiten.every((s) => s.zeilen.every((z) => z.offset < buf.length)));
  }
});
