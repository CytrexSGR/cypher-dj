// Crate file kiste.json (rollslip task 18, spec 3.8, INTERFACES 6.5): the page server lists the working stock in a file next to it and tells the core
// (/k/kiste). Pure writer tests against a fixture stock and a library stand-in, then one run through the real page server and the core stand-in.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schreibeKiste, kistePfad, KisteSchreiber, KISTE_MAX } from '../box.ts';
import { inArbeitsbestand } from '../working_inventory.ts';
import { baueBestand } from './support/inventory.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-kiste-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const SCHEMAS = fileURLToPath(new URL('../../contract/schemas/', import.meta.url));
const schema = (n) => JSON.parse(fs.readFileSync(path.join(SCHEMAS, `${n}.schema.json`), 'utf8'));
const ALT = 'a1b2c3d4e5f60001', NEU = 'a1b2c3d4e5f60002', STEMS = 'a1b2c3d4e5f60003';

// Small JSON-schema check for exactly the keywords kiste.schema.json and defs.schema.json use (the real check is the contract's Python test)
function pruefe(wert, s, wurzel, pfad = '$') {
  if (s.$ref) {
    const [datei, zeiger] = s.$ref.split('#');
    const ziel = (datei ? schema(datei.replace('.schema.json', '')) : wurzel);
    return pruefe(wert, zeiger.split('/').filter(Boolean).reduce((a, k) => a[k], ziel), ziel, pfad);
  }
  const fehler = [];
  const art = Array.isArray(wert) ? 'array' : wert === null ? 'null' : Number.isInteger(wert) ? 'integer' : typeof wert;
  if (s.const !== undefined && wert !== s.const) fehler.push(`${pfad}: const`);
  if (s.type && !(s.type === art || (s.type === 'number' && art === 'integer'))) return [`${pfad}: type ${s.type}, is ${art}`];
  if (typeof wert === 'string' && s.pattern && !new RegExp(s.pattern).test(wert)) fehler.push(`${pfad}: pattern ${s.pattern}`);
  if (typeof wert === 'number' && s.minimum !== undefined && wert < s.minimum) fehler.push(`${pfad}: minimum`);
  if (typeof wert === 'number' && s.exclusiveMinimum !== undefined && wert <= s.exclusiveMinimum) fehler.push(`${pfad}: exclusiveMinimum`);
  if (art === 'object') {
    for (const k of s.required ?? []) if (!(k in wert)) fehler.push(`${pfad}: ${k} fehlt`);
    for (const [k, v] of Object.entries(s.properties ?? {})) if (k in wert) fehler.push(...pruefe(wert[k], v, wurzel, `${pfad}.${k}`));
  }
  if (art === 'array') {
    if (s.minItems !== undefined && wert.length < s.minItems) fehler.push(`${pfad}: minItems`);
    if (s.items) wert.forEach((x, i) => fehler.push(...pruefe(x, s.items, wurzel, `${pfad}[${i}]`)));
  }
  return fehler;
}
const gueltig = (datei) => { const s = schema('kiste'); assert.deepEqual(pruefe(datei, s, s), []); };

// A stock with three materials: ALT (basis, one version at 128), NEU (stems), STEMS is not created here (used by the copy test)
function bauBestaende(name) {
  const dir = path.join(tmp, name);
  const bestand = baueBestand(path.join(dir, 'bestand'), [
    { material_id: ALT, titel: 'Alpha' }, { material_id: NEU, titel: 'Beta', stems: true }, { material_id: STEMS, titel: 'Gamma', basis_bpm: 124 }]);
  return { dir, bestand, ab: path.join(dir, 'ab') };
}
// the real copy path puts a version into the stock (fassung.json byte-identical to the store)
const kopiere = (b, mid, bpm = 128) => inArbeitsbestand(b.bestand, b.ab, mid, bpm, 1);
const setzeFassung = (b, mid, bpm, aend) => {   // patch a version in the stock (the store stays as it is)
  const p = path.join(b.ab, mid, 'fassungen', `${Math.round(bpm * 1000)}_r1`, 'fassung.json');
  fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), ...aend }));
};
const bibliothek = (tabelle) => ({ felder: (mids) => new Map(mids.filter((m) => tabelle[m]).map((m) => [m, tabelle[m]])) });
const ohneBibliothek = { felder: () => { throw new Error('mediathek_fehlt'); } };
const lies = (b) => JSON.parse(fs.readFileSync(kistePfad(b.ab), 'utf8'));

test('the file sits next to the working stock; two materials give a file valid against kiste.schema.json', async () => {
  const b = bauBestaende('zwei');
  await kopiere(b, ALT); await kopiere(b, NEU);
  setzeFassung(b, NEU, 128, { tore: { raster: { ok: true }, headroom: { ok: true } }, nur_fuer_andreas: true, beats: 352 });
  const lib = bibliothek({ [ALT]: { titel: 'Nightshift', kuenstler: 'Nobody', mix: 'Original Mix', bpm: 124.86, camelot: '8A' },
    [NEU]: { titel: 'Zebra', kuenstler: null, mix: null, bpm: 126, camelot: '08b' } });
  const r = schreibeKiste({ arbeitsbestand: b.ab, mediathek: lib, sample: 1800000.7 });
  assert.equal(r.pfad, path.join(b.dir, 'kiste.json'), 'next to the working stock, as the core looks for it');
  assert.equal(r.geschrieben, true);
  const k = lies(b);
  gueltig(k);
  assert.deepEqual([k.version, k.geaendert_sample], [1, 1800000]);
  assert.deepEqual(k.eintraege.map((e) => e.material_id), [ALT, NEU], 'sorted by title: Nobody - Nightshift, then Zebra');
  const [a, n] = k.eintraege;
  assert.deepEqual([a.titel, a.quelle_bpm, a.camelot, a.lufs, a.tore_ok, a.nur_fuer_andreas],
    ['Nobody - Nightshift - Original Mix', 124.86, '8A', -14, false, false], 'a version without gate verdicts is not tore_ok');
  assert.deepEqual(a.fassungen, [{ basis_bpm: 128, fassung: 1, stems: false }]);
  assert.deepEqual([n.titel, n.camelot, n.tore_ok, n.nur_fuer_andreas, n.dauer_beats], ['Zebra', '8B', true, true, 352]);
  assert.deepEqual(n.fassungen, [{ basis_bpm: 128, fassung: 1, stems: true }], 'stems from analyse_quelle');
  assert.deepEqual(fs.readdirSync(b.dir).filter((x) => x.includes('.tmp') || x.includes('.teil')), [], 'atomic: no temp file is left');
});

test('every version of a material is listed; the scalar fields follow the highest version', async () => {
  const b = bauBestaende('versionen');
  await kopiere(b, ALT); await inArbeitsbestand(b.bestand, b.ab, STEMS, 124, 1);
  // a second version r2 of ALT in the stock (the page writes what it finds)
  const r1 = path.join(b.ab, ALT, 'fassungen', '128000_r1'), r2 = path.join(b.ab, ALT, 'fassungen', '128000_r2');
  fs.cpSync(r1, r2, { recursive: true });
  fs.writeFileSync(path.join(r2, 'fassung.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(r1, 'fassung.json'), 'utf8')), fassung: 2,
    lautheit: { lufs_integriert: -9.5 }, tore: { a: { ok: true } } }));
  schreibeKiste({ arbeitsbestand: b.ab, mediathek: bibliothek({}), sample: 0 });
  const k = lies(b);
  gueltig(k);
  const e = k.eintraege.find((x) => x.material_id === ALT);
  assert.deepEqual(e.fassungen.map((f) => f.fassung), [1, 2]);
  assert.deepEqual([e.lufs, e.tore_ok], [-9.5, true], 'lufs and gates of r2');
  assert.equal(k.eintraege.find((x) => x.material_id === STEMS).fassungen[0].basis_bpm, 124);
});

test('an unreadable library gives the material id as title and still a valid file', async () => {
  const b = bauBestaende('ohne_bibliothek');
  await kopiere(b, ALT);
  const r = schreibeKiste({ arbeitsbestand: b.ab, mediathek: ohneBibliothek, sample: 5 });
  assert.equal(r.geschrieben, true);
  const k = lies(b);
  gueltig(k);
  assert.equal(k.eintraege[0].titel, ALT);
  assert.equal(k.eintraege[0].quelle_bpm, 128, 'without a library tempo the base tempo of the version stands in');
  assert.equal(k.eintraege[0].camelot_unbekannt, true, 'the schema needs a key: the placeholder says that it is none');
});

test('the store index fills what the library does not know (title, key, source tempo)', async () => {
  const b = bauBestaende('index');
  await kopiere(b, ALT);
  const r = schreibeKiste({ arbeitsbestand: b.ab, mediathek: ohneBibliothek, bestand: b.bestand, sample: 5 });
  assert.equal(r.geschrieben, true);
  const e = lies(b).eintraege[0];
  assert.deepEqual([e.titel, e.camelot, e.quelle_bpm, e.camelot_unbekannt], ['Alpha', '8A', 124, undefined]);
});

test('folders that are no material, copy leftovers and broken versions are left out; an empty stock gives an empty valid list', async () => {
  const b = bauBestaende('rest');
  assert.equal(schreibeKiste({ arbeitsbestand: b.ab, mediathek: bibliothek({}), sample: 0 }).geschrieben, true, 'no stock folder at all');
  assert.deepEqual(lies(b).eintraege, []);
  gueltig(lies(b));
  await kopiere(b, ALT);
  fs.mkdirSync(path.join(b.ab, '.kopie-1-1', 'fassungen'), { recursive: true });
  fs.mkdirSync(path.join(b.ab, 'nicht_eine_id', 'fassungen', '128000_r1'), { recursive: true });
  fs.mkdirSync(path.join(b.ab, NEU, 'fassungen', '128000_r1'), { recursive: true });   // a version folder without fassung.json
  fs.mkdirSync(path.join(b.ab, STEMS, 'fassungen', '124000_r1'), { recursive: true });
  fs.writeFileSync(path.join(b.ab, STEMS, 'fassungen', '124000_r1', 'fassung.json'), '{"schema": 1, ');   // unreadable
  schreibeKiste({ arbeitsbestand: b.ab, mediathek: bibliothek({}), sample: 0 });
  assert.deepEqual(lies(b).eintraege.map((e) => e.material_id), [ALT]);
});

test('at most 256 entries (the core refuses more); nothing is rewritten while the content is the same', async () => {
  const b = bauBestaende('viele');
  await kopiere(b, ALT);
  const vorlage = path.join(b.ab, ALT);
  for (let i = 0; i < KISTE_MAX + 4; i++) {
    const mid = `b${String(i).padStart(15, '0')}`;
    const ziel = path.join(b.ab, mid);
    fs.cpSync(vorlage, ziel, { recursive: true });
    const p = path.join(ziel, 'fassungen', '128000_r1', 'fassung.json');
    fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), material_id: mid }));
  }
  const eingabe = { arbeitsbestand: b.ab, mediathek: bibliothek({}), sample: 10 };
  assert.equal(schreibeKiste(eingabe).geschrieben, true);
  assert.equal(lies(b).eintraege.length, KISTE_MAX);
  gueltig(lies(b));
  const m0 = fs.statSync(kistePfad(b.ab)).mtimeMs;
  assert.equal(schreibeKiste({ ...eingabe, sample: 99999 }).geschrieben, false, 'only the sample stamp differs');
  assert.equal(fs.statSync(kistePfad(b.ab)).mtimeMs, m0);
});

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
function schreiber(b, extra = {}) {
  const gesendet = [];
  let verbunden = true;
  const s = new KisteSchreiber({ arbeitsbestand: b.ab, mediathek: bibliothek({}), sample: () => 42, verbunden: () => verbunden,
    sende: () => gesendet.push(Date.now()), ...extra });
  return { s, gesendet, trenne: () => { verbunden = false; }, verbinde: () => { verbunden = true; } };
}

test('start sends /k/kiste once; a copy adds an entry and sends it once; a call without a change sends nothing', async () => {
  const b = bauBestaende('senden');
  await kopiere(b, ALT);
  const { s, gesendet } = schreiber(b);
  s.anlass();
  await warte(30);
  assert.equal(gesendet.length, 1, 'the start sends the list');
  assert.deepEqual(lies(b).eintraege.map((e) => e.material_id), [ALT]);
  s.anlass(); s.anlass(); await warte(30);
  assert.equal(gesendet.length, 1, 'nothing changed: nothing sent');
  await kopiere(b, NEU);
  s.anlass(); s.anlass(); s.anlass();   // three triggers in one tick are one write
  await warte(30);
  assert.equal(gesendet.length, 2, 'one send for the copy');
  assert.deepEqual(lies(b).eintraege.map((e) => e.material_id).sort(), [ALT, NEU]);
  s.stoppe();
});

test('without a connection the send waits for the core (kernDa); a hello without news sends nothing', async () => {
  const b = bauBestaende('verbindung');
  await kopiere(b, ALT);
  const { s, gesendet, trenne, verbinde } = schreiber(b);
  trenne();
  s.anlass(); await warte(30);
  assert.equal(gesendet.length, 0, 'not connected: the file is written, nothing sent');
  assert.ok(fs.existsSync(kistePfad(b.ab)));
  verbinde(); s.kernDa();
  assert.equal(gesendet.length, 1);
  s.kernDa();
  assert.equal(gesendet.length, 1, 'a core that says hello reads the file itself: nothing pending, nothing sent');
  s.stoppe();
});

test('an empty stock at the start writes a valid empty file and sends nothing; the first copy sends', async () => {
  const b = bauBestaende('leerstart');
  const { s, gesendet } = schreiber(b);
  s.anlass(); await warte(30);
  assert.deepEqual(lies(b).eintraege, []);
  gueltig(lies(b));
  assert.equal(gesendet.length, 0);
  await kopiere(b, ALT);
  s.anlass(); await warte(30);
  assert.equal(gesendet.length, 1);
  s.stoppe();
});

test('schreibeKiste reports geaendert against the previous file (no file counts as an empty list)', async () => {
  const b = bauBestaende('geaendert');
  const eingabe = { arbeitsbestand: b.ab, mediathek: bibliothek({}), sample: 1 };
  const leer = schreibeKiste(eingabe);
  assert.equal(leer.geschrieben, true);
  assert.equal(leer.geaendert, false, 'empty list, no file before: not news');
  await kopiere(b, ALT);
  assert.equal(schreibeKiste(eingabe).geaendert, true);
  assert.equal(schreibeKiste({ ...eingabe, sample: 2 }).geaendert, false);
});

test('an error while writing is logged and does not throw into the caller; the next trigger tries again', async () => {
  const b = bauBestaende('fehler');
  await kopiere(b, ALT);
  const log = [];
  const { s, gesendet } = schreiber(b, { log: (z) => log.push(z), mediathek: { felder: () => new Map() } });
  fs.mkdirSync(kistePfad(b.ab), { recursive: true });   // a directory where the file should be: rename fails
  s.anlass(); await warte(30);
  assert.equal(gesendet.length, 0);
  assert.equal(log.filter((z) => z.typ === 'kiste_fehler').length, 1, JSON.stringify(log));
  fs.rmSync(kistePfad(b.ab), { recursive: true });
  s.anlass(); await warte(30);
  assert.equal(gesendet.length, 1);
  s.stoppe();
});
