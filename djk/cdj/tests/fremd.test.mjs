// Foreign readers (plan task 5): rekordcrate and a Kaitai parser built from crate-digger's specs read what this package writes. Both are
// test-only programs of the gate image (CYPHERDJ_REKORDCRATE, CYPHERDJ_KAITAI); a test skips per tool when it is absent. The files here are
// hand-built (the table writer of task 4 and the ANLZ writers of tasks 6 and later replace them in the stage 1 test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SeitenBauer, SEITE } from '../pdb/pages.ts';
import { schreibeString } from '../pdb/strings.ts';
import { fremdLesen, fremdVorhanden } from './fremd.mjs';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const PRUEF = path.join(HIER, '..', 'werkzeuge', 'fremd_pruefen.sh');
const vorhanden = fremdVorhanden();
const beide = vorhanden.rekordcrate && vorhanden.kaitai;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-fremd-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const schreibe = (rel, bytes) => {
  const p = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, bytes);
  return p;
};

// ---------------------------------------------------------------- hand-built files

const u32 = (...w) => Buffer.concat(w.map((x) => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b; }));
const u16 = (x) => { const b = Buffer.alloc(2); b.writeUInt16LE(x); return b; };
const be32 = (x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; };
const be16 = (x) => { const b = Buffer.alloc(2); b.writeUInt16BE(x); return b; };
const str = (s) => schreibeString(s);

const TITEL = ['Plain title', 'Mädchen im Regen', 'Emoji 😀 title'];

/** A track row: 0x5e bytes of scalars, 21 string offsets (relative to the row), then the strings in slot order. */
function trackZeile(id, titel) {
  const kopf = Buffer.alloc(0x5e);
  kopf.writeUInt16LE(0x24, 0x00);
  kopf.writeUInt32LE(0x000c0700, 0x04);
  kopf.writeUInt32LE(44100, 0x08);
  kopf.writeUInt32LE(1000 * id, 0x10);
  kopf.writeUInt32LE(1 + (id % 2), 0x20);
  kopf.writeUInt32LE(320, 0x30);
  kopf.writeUInt32LE(12000 + id, 0x38);
  kopf.writeUInt32LE(1, 0x3c);
  kopf.writeUInt32LE(1, 0x40);
  kopf.writeUInt32LE(1, 0x44);
  kopf.writeUInt32LE(id, 0x48);
  kopf.writeUInt16LE(2020, 0x50);
  kopf.writeUInt16LE(16, 0x52);
  kopf.writeUInt16LE(200 + id, 0x54);
  kopf.writeUInt16LE(1, 0x5a);
  kopf.writeUInt16LE(3, 0x5c);
  const texte = Array.from({ length: 21 }, () => '');
  texte[17] = titel;
  texte[19] = `f${id}.mp3`;
  texte[20] = `/Contents/f${id}.mp3`;
  const teile = texte.map((s, i) => (i === 0 ? Buffer.from([0x03]) : str(s)));
  const zeiger = Buffer.alloc(42);
  let pos = 0x88;
  teile.forEach((b, i) => { zeiger.writeUInt16LE(pos, 2 * i); pos += b.length; });
  return Buffer.concat([kopf, zeiger, ...teile]);
}

/** One table: its index page, the data pages the rows need, the pointer. */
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

/** export.pdb of the 20-table shape with three tracks, one artist, album, genre, key and one playlist. */
function exportPdb() {
  const sb = new SeitenBauer();
  const inhalt = {
    0x00: TITEL.map((t, i) => trackZeile(i + 1, t)),
    0x01: [Buffer.concat([u32(1), str('House')])],
    0x02: [Buffer.concat([u16(0x60), u16(0), u32(1), Buffer.from([3, 0x0a]), str('Artist')])],
    0x03: [Buffer.concat([u16(0x80), u16(0), u32(0), u32(1), u32(1), u32(0), Buffer.from([3, 0x16]), str('Album')])],
    0x05: [Buffer.concat([u32(1), u32(1), str('8A')]), Buffer.concat([u32(2), u32(2), str('9A')])],
    0x07: [Buffer.concat([u32(0, 0, 1, 1, 0), str('Set one')])],
    0x08: [[1, 3, 1], [2, 1, 1], [3, 2, 1]].map(([e, t, l]) => u32(e, t, l)),
  };
  for (let typ = 0; typ < 0x14; typ++) fuelle(sb, typ, inhalt[typ] ?? []);
  return sb.bytes(42);
}

/** exportExt.pdb: nine tables, all in the empty form. */
function exportExtPdb() {
  const sb = new SeitenBauer();
  for (let typ = 0; typ < 9; typ++) fuelle(sb, typ, []);
  return sb.bytes(7);
}

/** An ANLZ file with PMAI, PPTH and PQTZ (big-endian). */
function anlzDat() {
  const pfad = Buffer.concat([Buffer.from('/Contents/f1.mp3', 'utf16le').swap16(), Buffer.alloc(2)]);
  const ppth = Buffer.concat([Buffer.from('PPTH'), be32(16), be32(16 + pfad.length), be32(pfad.length), pfad]);
  const beats = [[1, 12000, 0], [2, 12000, 500], [3, 12000, 1000]];
  const pqtz = Buffer.concat([Buffer.from('PQTZ'), be32(24), be32(24 + 8 * beats.length), be32(0), be32(0x00080000), be32(beats.length),
    ...beats.map(([n, t, ms]) => Buffer.concat([be16(n), be16(t), be32(ms)]))]);
  const pmai = Buffer.concat([Buffer.from('PMAI'), be32(28), be32(28 + ppth.length + pqtz.length), be32(1), be32(0x10000), be32(0x10000), be32(0)]);
  return Buffer.concat([pmai, ppth, pqtz]);
}

/** All strings of a JSON value, any depth (the dumps of the two readers nest strings differently). */
function strings(wert, aus = new Set()) {
  if (typeof wert === 'string') aus.add(wert);
  else if (Array.isArray(wert)) wert.forEach((w) => strings(w, aus));
  else if (wert && typeof wert === 'object') Object.values(wert).forEach((w) => strings(w, aus));
  return aus;
}

const WERKZEUGE = ['rekordcrate', 'kaitai'];
const fehltText = (w) => `${w} not installed`;
const nur = (ergebnis, werkzeug) => ergebnis.find((r) => r.werkzeug === werkzeug);

// ---------------------------------------------------------------- tests

test('fremdVorhanden reports one flag per tool and fremdLesen returns exactly the installed tools', async () => {
  assert.deepEqual(Object.keys(vorhanden).sort(), ['kaitai', 'rekordcrate']);
  assert.equal(typeof vorhanden.rekordcrate, 'boolean');
  assert.equal(typeof vorhanden.kaitai, 'boolean');
  const r = await fremdLesen(schreibe('a/export.pdb', exportPdb()), 'pdb');
  assert.deepEqual(r.map((x) => x.werkzeug).sort(), WERKZEUGE.filter((w) => vorhanden[w]).sort());
});

for (const werkzeug of WERKZEUGE) {
  const ohne = { skip: !vorhanden[werkzeug] && fehltText(werkzeug) };
  test(`${werkzeug}: export.pdb of three tracks parses and the titles equal the input`, ohne, async () => {
    const r = nur(await fremdLesen(schreibe('b/export.pdb', exportPdb()), 'pdb'), werkzeug);
    assert.equal(r.ok, true, r.fehler);
    const alle = strings(r.json);
    for (const t of TITEL) assert.ok(alle.has(t), `${werkzeug} did not read the title ${JSON.stringify(t)}`);
  });

  test(`${werkzeug}: exportExt.pdb with nine empty tables parses`, ohne, async () => {
    const r = nur(await fremdLesen(schreibe('c/exportExt.pdb', exportExtPdb()), 'pdb'), werkzeug);
    assert.equal(r.ok, true, r.fehler);
  });

  test(`${werkzeug}: an ANLZ file with PMAI, PPTH and PQTZ parses`, ohne, async () => {
    const r = nur(await fremdLesen(schreibe('d/ANLZ0000.DAT', anlzDat()), 'anlz'), werkzeug);
    assert.equal(r.ok, true, r.fehler);
  });

  test(`${werkzeug}: a missing file and a truncated ANLZ file are reported, not parsed`, ohne, async () => {
    const fehlt = nur(await fremdLesen(path.join(tmp, 'gibt-es-nicht.pdb'), 'pdb'), werkzeug);
    assert.equal(fehlt.ok, false);
    assert.ok(fehlt.fehler);
    const kurz = anlzDat().subarray(0, anlzDat().length - 5);
    const r = nur(await fremdLesen(schreibe('e/ANLZ0000.DAT', kurz), 'anlz'), werkzeug);
    assert.equal(r.ok, false, 'a section that runs past the end of the file must not parse');
  });
}

const keiner = { skip: !(vorhanden.rekordcrate || vorhanden.kaitai) && 'no foreign reader installed' };
test('negative control: a corrupted row index group makes at least one foreign reader fail, a clean copy parses with all', keiner, async () => {
  const sauber = exportPdb();
  const heil = await fremdLesen(schreibe('f/export.pdb', sauber), 'pdb');
  assert.ok(heil.every((r) => r.ok), JSON.stringify(heil.map((r) => r.fehler)));
  // First data page of the track table: table 0 opens at page 1 (index page), its data page is page 2. The row offsets sit at the page end,
  // the first slot of group 0 is the last u16 of the page minus the 4 bytes of the masks; point it past the end of the page.
  const kaputt = Buffer.from(sauber);
  const seite2 = 2 * SEITE;
  const slot0 = seite2 + SEITE - 4 - 2;
  kaputt.writeUInt16LE(0xfff0, slot0);
  const r = await fremdLesen(schreibe('g/export.pdb', kaputt), 'pdb');
  assert.ok(r.some((x) => !x.ok), `no reader noticed an offset beyond the page: ${JSON.stringify(r.map((x) => x.ok))}`);
});

test('fremd_pruefen.sh: exit 0 on a clean PIONEER folder, non-zero when one file is corrupted', { skip: !beide && 'both foreign readers are needed' }, () => {
  const ordner = path.join(tmp, 'stick', 'PIONEER');
  schreibe('stick/PIONEER/rekordbox/export.pdb', exportPdb());
  schreibe('stick/PIONEER/rekordbox/exportExt.pdb', exportExtPdb());
  schreibe('stick/PIONEER/USBANLZ/P000/00000001/ANLZ0000.DAT', anlzDat());
  const lauf = (args) => spawnSync('bash', [PRUEF, ...args], { encoding: 'utf8', env: process.env });
  const gut = lauf([ordner]);
  assert.equal(gut.status, 0, gut.stdout + gut.stderr);
  schreibe('stick/PIONEER/USBANLZ/P000/00000001/ANLZ0000.DAT', anlzDat().subarray(0, 40));
  const schlecht = lauf([ordner]);
  assert.notEqual(schlecht.status, 0, 'a truncated ANLZ file must fail the check');
  assert.equal(lauf([]).status, 2, 'no argument is a usage error');
});
