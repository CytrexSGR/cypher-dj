// First stick (plan task 10, stage 1 acceptance): the command line on the synthetic fixture. Round trip through our readers, structure against the
// descriptor, the oracle, both foreign readers (skipped when absent), the target rule (ziel_belegt and the marker), the grid offset of the
// measured kind and the options. Everything is built from generated audio in temp folders: no library, no studio path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { baueFixtur, mitCues, CUE_FARBEN } from './fixtur.ts';
import { laufe, parseArgs, pruefeExport } from '../export_main.ts';
import { liesExport } from '../pdb/leser.ts';
import { liesAnlz } from '../anlz/leser.ts';
import { anlzDatei } from '../names.ts';
import { kuerze, TEXT_MAX } from '../pdb/tabellen.ts';
import { VERSATZ_SAMPLES } from '../zeitbasis.ts';
import { CdjFehler, GRUND_TEXT } from '../reasons.ts';
import { fremdLesen, fremdVorhanden } from './fremd.mjs';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const MAIN = path.join(HIER, '..', 'export_main.ts');
const PRUEF = path.join(HIER, '..', 'werkzeuge', 'fremd_pruefen.sh');
const ORAKEL = path.join(HIER, 'orakel', 'pdb_orakel.py');
const DESKRIPTOR = JSON.parse(fs.readFileSync(path.join(HIER, 'daten', 'referenz_struktur.json'), 'utf8'));
const vorhanden = fremdVorhanden();
const FREMD_FEHLT = !(vorhanden.rekordcrate && vorhanden.kaitai) && 'foreign readers not installed';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-erster-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const neuerOrdner = (name) => { const p = path.join(tmp, name); fs.mkdirSync(p, { recursive: true }); return p; };

const fixtur = await baueFixtur(neuerOrdner('quelle'));
const ALLE_SHAS = fixtur.tracks.flatMap((t) => ['--sha', t.sha]);
const DATUM = ['--datum', '2026-01-02'];

/** Runs the CLI function on a fresh target; the first run of every test file section shares `ersterLauf`. */
async function lauf(ziel, args, z = fixtur) {
  return laufe(['--ordner', ziel, '--cache', path.join(tmp, 'cache'), ...DATUM, ...args], z);
}
const ZIEL = neuerOrdner('stick-eins');
const bericht = await lauf(ZIEL, ['--liste', fixtur.liste]);
// the full cue fixture on the measured kind (see the .EXT section below); written here because top-level awaits belong before the first test
const CUE_ZIEL = neuerOrdner('stick-cues');
const cueBericht = await lauf(CUE_ZIEL, ['--liste', fixtur.liste, '--memory-cues'], mitCues(fixtur, true));
const pdb = (n = 'export.pdb') => fs.readFileSync(path.join(ZIEL, 'PIONEER', 'rekordbox', n));
const baum = (wurzel) => {
  const aus = [];
  const geh = (rel) => {
    for (const e of fs.readdirSync(path.join(wurzel, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) geh(r); else aus.push(r);
    }
  };
  geh('');
  return aus.sort();
};

// ---------------------------------------------------------------- the report and the tree

test('report: six tracks, nothing refused, no warnings, the playlist in the posting order', () => {
  assert.equal(bericht.tracks, 6);
  assert.deepEqual(bericht.abgelehnt, []);
  assert.deepEqual(bericht.hinweise.filter((h) => h.code !== 'zeitbasis_ungeprueft'), []);
  assert.deepEqual(bericht.listen.map((l) => [l.slug, l.tracks]), [[fixtur.liste, 6]]);
});

test('the tree: both databases, .DAT, .EXT and .2EX per track, the audio, the marker, and nothing else', () => {
  const dateien = baum(ZIEL);
  assert.ok(dateien.includes(path.join('PIONEER', 'rekordbox', 'export.pdb')));
  assert.ok(dateien.includes(path.join('PIONEER', 'rekordbox', 'exportExt.pdb')));
  assert.ok(dateien.includes(path.join('PIONEER', 'cdj-stick.json')));
  for (const endung of ['DAT', 'EXT', '2EX']) assert.equal(dateien.filter((d) => d.endsWith(`ANLZ0000.${endung}`)).length, 6, endung);
  assert.equal(dateien.filter((d) => d.startsWith('Contents')).length, 6);
  assert.deepEqual(dateien.filter((d) => /\.tmp/.test(d)), [], 'no temporary name is left behind');
  assert.equal(dateien.length, 6 + 18 + 3, 'audio + (DAT, EXT, 2EX) + (export.pdb, exportExt.pdb, marker)');
  const marke = JSON.parse(fs.readFileSync(path.join(ZIEL, 'PIONEER', 'cdj-stick.json'), 'utf8'));
  assert.equal(typeof marke.tool, 'string');
});

// ---------------------------------------------------------------- round trip

test('round trip: liesExport shows 6 tracks and one playlist in order; every row has its file and its ANLZ file', () => {
  const r = liesExport(pdb());
  assert.equal(r.tracks.length, 6);
  assert.deepEqual(r.hinweise, []);
  assert.equal(r.listen.length, 1);
  const reihenfolge = ['3', '1', '2', '6', '5', '4'].map((n) => fixtur.tracks[Number(n) - 1]);
  const ids = r.listen[0].tracks;
  assert.equal(ids.length, 6);
  const nachId = new Map(r.tracks.map((t) => [t.id, t]));
  assert.deepEqual(ids.map((id) => nachId.get(id).titel), reihenfolge.map((t) => kuerze(t.titel.trim(), TEXT_MAX)), 'playlist order is the posting order');
  for (const t of r.tracks) {
    const audio = path.join(ZIEL, t.stick_pfad);
    assert.ok(fs.statSync(audio).isFile(), `audio file of ${t.id}`);
    assert.equal(t.groesse, fs.statSync(audio).size, 'the row carries the size of the copied file');
    const anlz = path.join(ZIEL, t.analyse_pfad);
    assert.ok(fs.statSync(anlz).isFile(), `ANLZ file of ${t.id}`);
    assert.equal(t.analyse_pfad, anlzDatei(path.posix.dirname(t.analyse_pfad), 'DAT'));
    assert.equal(t.datum_hinzu, '2026-01-02');
  }
  const k = fixtur.tracks.find((t) => t.art === 'mp3_cbr');
  const gelesen = r.tracks.find((t) => t.titel === kuerze(k.titel.trim(), TEXT_MAX));
  assert.equal(gelesen.dateityp, 'mp3');
  assert.equal(gelesen.bpm_x100, 12000);
  assert.equal(gelesen.kuenstler, k.kuenstler);
  assert.equal(gelesen.tonart, '8A');
  for (const t of fixtur.tracks) {
    const g = r.tracks.find((x) => x.titel === kuerze(t.titel.trim(), TEXT_MAX));
    assert.ok(g, `track ${t.art} is in the database`);
    assert.equal(g.dateityp, t.dateityp);
    assert.equal(g.rate_hz, t.rate_hz);
    assert.equal(g.groesse, fs.statSync(t.pfad).size, `size of ${t.art}`);
    assert.ok(fs.readFileSync(path.join(ZIEL, g.stick_pfad)).equals(fs.readFileSync(t.pfad)), `audio of ${t.art} is a byte copy`);
  }
});

test('the .DAT of every track reads back: section order of the descriptor, PPTH equals the row path', () => {
  const r = liesExport(pdb());
  const soll = DESKRIPTOR.anlz.dat.karten[0];
  for (const t of r.tracks) {
    const abschnitte = liesAnlz(fs.readFileSync(path.join(ZIEL, t.analyse_pfad)));
    assert.deepEqual(abschnitte.map((s) => s.tag), soll, `section order of track ${t.id}`);
    const ppth = abschnitte.find((s) => s.tag === 'PPTH');
    const roh = Buffer.from(ppth.nutz.subarray(0, ppth.nutz.length - 2)).swap16().toString('utf16le');
    assert.equal(roh, t.stick_pfad);
  }
});

test('PQTZ: the measured kind (MP3, CBR, LAME) is shifted by the offset, every other kind is written as the studio has it, within 1 ms', () => {
  const r = liesExport(pdb());
  const versatzMs = VERSATZ_SAMPLES / 44100 * 1000;
  for (const t of fixtur.tracks) {
    const g = r.tracks.find((x) => x.titel === kuerze(t.titel.trim(), TEXT_MAX));
    const pqtz = liesAnlz(fs.readFileSync(path.join(ZIEL, g.analyse_pfad))).find((s) => s.tag === 'PQTZ');
    const n = pqtz.kopf.readUInt32BE(8);
    assert.equal(n, t.beats.length, `beat count of ${t.art}`);
    const soll = t.art === 'mp3_cbr' ? versatzMs : 0;
    for (let i = 0; i < n; i++) {
      const nr = pqtz.nutz.readUInt16BE(8 * i);
      const ms = pqtz.nutz.readUInt32BE(8 * i + 4);
      assert.ok(Math.abs(ms - (t.beats[i].s * 1000 + soll)) <= 1, `${t.art} beat ${i}: ${ms} ms`);
      assert.equal(nr, t.beats[i].eins ? 1 : ((i % 4) + 1), `${t.art} beat ${i} number`);
      assert.equal(pqtz.nutz.readUInt16BE(8 * i + 2), 12000, `${t.art} tempo`);
    }
  }
});

// ---------------------------------------------------------------- structure and the oracle

test('structure: 20 tables in export.pdb, 9 in exportExt.pdb, the table types of the descriptor, index page first', () => {
  const d = DESKRIPTOR.pdb.dateien;
  const r = liesExport(pdb());
  assert.deepEqual(r.tabellen.map((t) => t.typ), d['export.pdb'].tabellen.map((t) => t.typ));
  assert.ok(r.tabellen.every((t) => t.flags[0] === 0x64));
  const e = liesExport(pdb('exportExt.pdb'));
  assert.deepEqual(e.tabellen.map((t) => t.typ), d['exportExt.pdb'].tabellen.map((t) => t.typ));
  assert.ok(e.tabellen.every((t) => t.zeilen === 0 && t.seiten === 1));
});

test('the Python oracle reads the written export.pdb as our reader does', () => {
  const datei = path.join(ZIEL, 'PIONEER', 'rekordbox', 'export.pdb');
  const aus = JSON.parse(execFileSync('python3', ['-I', ORAKEL, datei], { encoding: 'utf8', maxBuffer: 64 << 20 }));
  assert.deepEqual(aus.tabellen.map((t) => t.typ), [...Array(20).keys()]);
});

// ---------------------------------------------------------------- foreign readers

test('foreign readers: rekordcrate and the Kaitai parser read every file of the tree', { skip: FREMD_FEHLT }, () => {
  const p = spawnSync('bash', [PRUEF, path.join(ZIEL, 'PIONEER')], { encoding: 'utf8' });
  assert.equal(p.status, 0, p.stdout + p.stderr);
  assert.match(p.stdout, /fremd_pruefen: 20 files, 0 failures/);
});

test('foreign readers, negative control: a broken section length in a .DAT is a failure', { skip: FREMD_FEHLT }, () => {
  const kopie = neuerOrdner('kaputt');
  fs.cpSync(path.join(ZIEL, 'PIONEER'), path.join(kopie, 'PIONEER'), { recursive: true });
  const t = liesExport(pdb()).tracks[0];
  const datei = path.join(kopie, t.analyse_pfad);
  const b = fs.readFileSync(datei);
  b.writeUInt32BE(b.readUInt32BE(8) + 4, 8);                 // PMAI states a wrong file size
  fs.writeFileSync(datei, b);
  const p = spawnSync('bash', [PRUEF, path.join(kopie, 'PIONEER')], { encoding: 'utf8' });
  assert.equal(p.status, 1, p.stdout + p.stderr);
  assert.match(p.stdout, /FAIL/);
});

// ---------------------------------------------------------------- .EXT and .2EX (task 14)

const EXT_KARTE = DESKRIPTOR.anlz.ext.karten.find((k) => !k.includes('PQT2'));
const EX2_KARTE = DESKRIPTOR.anlz.ex2.karten[0];
const kartenVon = (datei) => liesAnlz(fs.readFileSync(datei)).map((a) => a.tag);

test('every track has all three ANLZ files: .EXT without PQT2 and .2EX in the order of the descriptor, the same PPTH in each', () => {
  for (const t of liesExport(pdb()).tracks) {
    const ordner = path.join(ZIEL, path.posix.dirname(t.analyse_pfad));
    assert.deepEqual(kartenVon(path.join(ordner, 'ANLZ0000.EXT')), EXT_KARTE, `.EXT of ${t.id}`);
    assert.deepEqual(kartenVon(path.join(ordner, 'ANLZ0000.2EX')), EX2_KARTE, `.2EX of ${t.id}`);
    const ppthVon = (n) => liesAnlz(fs.readFileSync(path.join(ordner, n))).find((a) => a.tag === 'PPTH').nutz.toString('hex');
    assert.equal(ppthVon('ANLZ0000.EXT'), ppthVon('ANLZ0000.DAT'));
    assert.equal(ppthVon('ANLZ0000.2EX'), ppthVon('ANLZ0000.DAT'));
  }
});

// the cue stick: measured kind offset 2109 samples = 47.82 ms, rounded half up per time; hot cue n at 0.5 n - 0.25 s
const cuePdb = () => liesExport(fs.readFileSync(path.join(CUE_ZIEL, 'PIONEER', 'rekordbox', 'export.pdb')));
const ersterPfad = (kind) => {
  const t = fixtur.tracks[0];
  const g = cuePdb().tracks.find((x) => x.titel === kuerze(t.titel.trim(), TEXT_MAX));
  return path.join(CUE_ZIEL, path.posix.dirname(g.analyse_pfad), `ANLZ0000.${kind}`);
};
const HEISS_MS = [298, 798, 1298, 1798, 2298, 2798, 3298, 3798];
const ANLZ_ORAKEL = path.join(HIER, 'orakel', 'anlz_orakel.py');
const orakelDatei = (datei) => JSON.parse(execFileSync('python3', ['-I', ANLZ_ORAKEL, datei], { encoding: 'utf8', maxBuffer: 64 << 20 }));

test('cue fixture: the run reports six tracks and no refusal', () => {
  assert.equal(cueBericht.tracks, 6);
  assert.deepEqual(cueBericht.abgelehnt, []);
});

test('the .EXT of the track with a cue file carries the eight hot cues, the loop and the derived memory cues, in both cue forms', () => {
  const d = orakelDatei(ersterPfad('EXT'));
  for (const tag of ['PCOB', 'PCO2']) {
    const [heiss, speicher] = d.abschnitte.filter((a) => a.tag === tag);
    assert.deepEqual(heiss.felder.cues.map((c) => c.hot), [1, 2, 3, 4, 5, 6, 7, 8], `${tag} slots`);
    assert.deepEqual(heiss.felder.cues.map((c) => c.zeit), HEISS_MS, `${tag} times`);
    assert.deepEqual(heiss.felder.cues.map((c) => c.schleife), [0, 2798, 0, 0, 0, 0, 0, 0], `${tag}: the loop of slot 2 ends 2000 ms after its start`);
    assert.deepEqual(speicher.felder.cues.map((c) => c.zeit), [48, 4048, 6048, 7048], `${tag} memory cues: bar one, drop, break, outro`);
  }
  const b = fs.readFileSync(ersterPfad('EXT'));
  const komm = Buffer.from('Cue 8', 'utf16le').swap16().toString('hex');
  assert.ok(b.toString('hex').includes(komm), 'the cue names are comments');
});

test('without --memory-cues the memory lists stay empty and the hot cues are the same', async () => {
  const ziel = neuerOrdner('cues-ohne-memory');
  await lauf(ziel, ['--sha', fixtur.tracks[0].sha], mitCues(fixtur, true));
  const t = liesExport(fs.readFileSync(path.join(ziel, 'PIONEER', 'rekordbox', 'export.pdb'))).tracks[0];
  const d = orakelDatei(path.join(ziel, path.posix.dirname(t.analyse_pfad), 'ANLZ0000.EXT'));
  const listen = d.abschnitte.filter((a) => a.tag === 'PCOB');
  assert.equal(listen[0].felder.anzahl, 8);
  assert.equal(listen[1].felder.anzahl, 0);
});

test('a track without a waveform gets a .EXT with its cues and no .2EX', async () => {
  const ohne = { ...mitCues(fixtur, true), welleLesen: () => null, welleRechnen: async () => { throw new Error('no decoder'); } };
  const ziel = neuerOrdner('ext-ohne-welle');
  const b = await lauf(ziel, ['--sha', fixtur.tracks[0].sha], ohne);
  assert.equal(b.tracks, 1);
  const t = liesExport(fs.readFileSync(path.join(ziel, 'PIONEER', 'rekordbox', 'export.pdb'))).tracks[0];
  const ordner = path.join(ziel, path.posix.dirname(t.analyse_pfad));
  assert.deepEqual(kartenVon(path.join(ordner, 'ANLZ0000.EXT')), ['PMAI', 'PPTH', 'PCOB', 'PCOB', 'PCO2', 'PCO2']);
  assert.ok(!fs.existsSync(path.join(ordner, 'ANLZ0000.2EX')));
  assert.deepEqual(orakelDatei(path.join(ordner, 'ANLZ0000.EXT')).abschnitte.find((a) => a.tag === 'PCOB').felder.anzahl, 8);
});

test('foreign readers: rekordcrate and the Kaitai parser read all three ANLZ files of the cue stick', { skip: FREMD_FEHLT }, () => {
  const p = spawnSync('bash', [PRUEF, path.join(CUE_ZIEL, 'PIONEER')], { encoding: 'utf8' });
  assert.equal(p.status, 0, p.stdout + p.stderr);
  assert.match(p.stdout, /fremd_pruefen: 20 files, 0 failures/);
});

test('foreign readers, negative control: a cut .EXT and a wrong PMAI size in a .2EX are failures', { skip: FREMD_FEHLT }, () => {
  for (const [endung, verdirb] of [['EXT', (b) => b.subarray(0, b.length - 30)], ['2EX', (b) => { b.writeUInt32BE(b.readUInt32BE(8) + 4, 8); return b; }]]) {
    const kopie = neuerOrdner(`kaputt-${endung}`);
    fs.cpSync(path.join(CUE_ZIEL, 'PIONEER'), path.join(kopie, 'PIONEER'), { recursive: true });
    const datei = path.join(kopie, path.relative(CUE_ZIEL, ersterPfad(endung)));
    fs.writeFileSync(datei, verdirb(fs.readFileSync(datei)));
    const p = spawnSync('bash', [PRUEF, path.join(kopie, 'PIONEER')], { encoding: 'utf8' });
    assert.equal(p.status, 1, `${endung}: ${p.stdout}${p.stderr}`);
    assert.match(p.stdout, new RegExp(`FAIL .*ANLZ0000\\.${endung}`));
  }
});

test('rekordcrate reads back hot cue slots, colors, loop end and PWVC gains; Kaitai sees the same chain', { skip: FREMD_FEHLT }, async () => {
  const ext = await fremdLesen(ersterPfad('EXT'), 'anlz');
  const rc = ext.find((r) => r.werkzeug === 'rekordcrate');
  assert.ok(rc.ok, rc.fehler);
  const inhalt = (art, liste) => rc.json.sections.map((x) => x.content[art]).filter(Boolean).find((c) => c.list_type === liste);
  const erweitert = inhalt('ExtendedCueList', 'HotCues');
  assert.deepEqual(erweitert.cues.map((c) => c.hot_cue), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(erweitert.cues.map((c) => c.time), HEISS_MS);
  assert.deepEqual(erweitert.cues.map((c) => c.hot_cue_color_rgb), CUE_FARBEN.map((f) => [1, 3, 5].map((i) => parseInt(f.slice(i, i + 2), 16))));
  assert.deepEqual(erweitert.cues.map((c) => c.comment), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Cue ${n}`));
  assert.equal(erweitert.cues[1].cue_type, 'Loop');
  assert.equal(erweitert.cues[1].loop_time, 2798);
  const klassisch = inhalt('CueList', 'HotCues');
  assert.deepEqual(klassisch.cues.map((c) => c.time), HEISS_MS);
  assert.equal(klassisch.cues[1].loop_time, 2798);
  assert.deepEqual(inhalt('ExtendedCueList', 'MemoryCues').cues.map((c) => c.time), [48, 4048, 6048, 7048]);
  const ka = ext.find((r) => r.werkzeug === 'kaitai');
  assert.deepEqual(ka.json.abschnitte.map((a) => a.tag), EXT_KARTE.slice(1), 'Kaitai lists the sections after PMAI');
  const ex2 = await fremdLesen(ersterPfad('2EX'), 'anlz');
  const rc2 = ex2.find((r) => r.werkzeug === 'rekordcrate');
  assert.ok(rc2.ok, rc2.fehler);
  const gain = rc2.json.sections.map((x) => x.content.Waveform3BandCalibration).find(Boolean);
  assert.deepEqual([gain.low_gain, gain.mid_gain, gain.high_gain], [80, 100, 100]);
  assert.deepEqual(ex2.find((r) => r.werkzeug === 'kaitai').json.abschnitte.map((a) => a.tag), EX2_KARTE.slice(1));
});

// ---------------------------------------------------------------- the target

test('a non-empty target without our marker is ziel_belegt, and nothing is written into it', async () => {
  const ziel = neuerOrdner('fremd-belegt');
  fs.writeFileSync(path.join(ziel, 'vorher.txt'), 'mine');
  await assert.rejects(lauf(ziel, ALLE_SHAS), (e) => e instanceof CdjFehler && e.code === 'ziel_belegt');
  assert.deepEqual(fs.readdirSync(ziel), ['vorher.txt']);
  const rb = neuerOrdner('fremd-rekordbox');
  fs.mkdirSync(path.join(rb, 'PIONEER', 'rekordbox'), { recursive: true });
  fs.writeFileSync(path.join(rb, 'PIONEER', 'rekordbox', 'export.pdb'), 'x');
  await assert.rejects(lauf(rb, ALLE_SHAS), (e) => e.code === 'ziel_belegt');
  assert.equal(fs.readFileSync(path.join(rb, 'PIONEER', 'rekordbox', 'export.pdb'), 'utf8'), 'x', 'a foreign database is never overwritten');
});

test('a second run into a target with our marker is allowed and gives the same bytes; an empty or new folder is fine', async () => {
  const ziel = neuerOrdner('zweimal');
  const a = await lauf(ziel, ALLE_SHAS);
  const vorher = ['export.pdb', 'exportExt.pdb'].map((n) => fs.readFileSync(path.join(ziel, 'PIONEER', 'rekordbox', n)));
  const b = await lauf(ziel, ALLE_SHAS);
  assert.equal(a.tracks, 6);
  assert.equal(b.tracks, 6);
  ['export.pdb', 'exportExt.pdb'].forEach((n, i) => assert.ok(fs.readFileSync(path.join(ziel, 'PIONEER', 'rekordbox', n)).equals(vorher[i]), n));
  assert.equal(baum(ziel).length, 27);
  const neu = path.join(tmp, 'gibt-es-noch-nicht', 'ziel');
  assert.equal((await lauf(neu, ['--sha', fixtur.tracks[0].sha])).tracks, 1);
});

test('the writer never follows a symlink inside the target and never writes outside it', async () => {
  const ziel = neuerOrdner('mit-link');
  await lauf(ziel, ['--sha', fixtur.tracks[0].sha]);
  const aussen = neuerOrdner('aussen');
  const inhalt = fs.readdirSync(path.join(ziel, 'Contents'));
  fs.rmSync(path.join(ziel, 'Contents'), { recursive: true });
  fs.symlinkSync(aussen, path.join(ziel, 'Contents'));
  assert.ok(inhalt.length > 0);
  await assert.rejects(lauf(ziel, ['--sha', fixtur.tracks[0].sha]), (e) => e instanceof CdjFehler && e.code === 'ziel_belegt');
  assert.deepEqual(fs.readdirSync(aussen), [], 'nothing was written through the link');
});

// ---------------------------------------------------------------- refusals, options

test('an unknown sha is refused with its reason and the other tracks continue', async () => {
  const ziel = neuerOrdner('abgelehnt');
  const falsch = 'f'.repeat(64);
  const b = await lauf(ziel, ['--sha', fixtur.tracks[0].sha, '--sha', falsch, '--sha', fixtur.tracks[1].sha]);
  assert.equal(b.tracks, 2);
  assert.deepEqual(b.abgelehnt.map((a) => [a.sha, a.grund]), [[falsch, 'track_ohne_datei']]);
  assert.equal(b.abgelehnt[0].text, GRUND_TEXT.track_ohne_datei);
});

test('without a grid: refused as kein_raster by default, exported without PQTZ and with BPM from the catalog under --ohne-raster', async () => {
  const ohne = { ...fixtur, inhalt: () => null };
  const sha = fixtur.tracks[3].sha;
  const a = await lauf(neuerOrdner('kein-raster-a'), ['--sha', sha], ohne);
  assert.equal(a.tracks, 0);
  assert.deepEqual(a.abgelehnt.map((x) => x.grund), ['kein_raster']);
  const ziel = neuerOrdner('kein-raster-b');
  const b = await lauf(ziel, ['--sha', sha, '--ohne-raster'], ohne);
  assert.equal(b.tracks, 1);
  const r = liesExport(fs.readFileSync(path.join(ziel, 'PIONEER', 'rekordbox', 'export.pdb')));
  assert.equal(r.tracks[0].bpm_x100, 12000);
  const tags = liesAnlz(fs.readFileSync(path.join(ziel, r.tracks[0].analyse_pfad))).map((s) => s.tag);
  assert.ok(!tags.includes('PQTZ') && tags.includes('PWAV'), tags.join(','));
});

test('a track without a waveform is exported with the welle_fehlt warning, without PWAV and PWV2', async () => {
  const ohne = { ...fixtur, welleLesen: () => null, welleRechnen: async () => { throw new Error('no decoder'); } };
  const ziel = neuerOrdner('ohne-welle');
  const b = await lauf(ziel, ['--sha', fixtur.tracks[0].sha], ohne);
  assert.equal(b.tracks, 1);
  assert.deepEqual(b.hinweise.filter((h) => h.code === 'welle_fehlt').map((h) => h.sha), [fixtur.tracks[0].sha]);
  const r = liesExport(fs.readFileSync(path.join(ziel, 'PIONEER', 'rekordbox', 'export.pdb')));
  const tags = liesAnlz(fs.readFileSync(path.join(ziel, r.tracks[0].analyse_pfad))).map((s) => s.tag);
  assert.ok(tags.includes('PQTZ') && !tags.includes('PWAV') && !tags.includes('PWV2'), tags.join(','));
});

test('a waveform missing from every cache is computed once at export, for that track only', async () => {
  const rechnet = [];
  const nur = fixtur.tracks[1].sha;
  const z = { ...fixtur, welleLesen: (sha) => (sha === nur ? null : fixtur.welleLesen(sha)),
    welleRechnen: async (sha, pfad) => { rechnet.push(sha); return fixtur.welleRechnen(sha, pfad); } };
  const ziel = neuerOrdner('rechnen-ziel');
  const b = await lauf(ziel, ['--sha', fixtur.tracks[0].sha, '--sha', nur], z);
  assert.equal(b.tracks, 2);
  assert.deepEqual(rechnet, [nur]);
  assert.equal(b.hinweise.filter((h) => h.code === 'welle_fehlt').length, 0);
  const r = liesExport(fs.readFileSync(path.join(ziel, 'PIONEER', 'rekordbox', 'export.pdb')));
  for (const t of r.tracks) {
    assert.ok(liesAnlz(fs.readFileSync(path.join(ziel, t.analyse_pfad))).some((s) => s.tag === 'PWAV'), `PWAV of ${t.titel}`);
  }
});

test('arguments: both forms of a list, repeated shas, defaults and errors', () => {
  const a = parseArgs(['--ordner', '/x', '--sha', 'a', '--sha', 'b', '--liste', 'l1', '--liste', 'l2', '--ohne-raster', '--cache', '/c']);
  assert.deepEqual([a.ordner, a.shas, a.listen, a.ohneRaster, a.cache], ['/x', ['a', 'b'], ['l1', 'l2'], true, '/c']);
  const d = parseArgs(['--ordner', '/x', '--sha', 'a']);
  assert.equal(d.ohneRaster, false);
  assert.match(d.datum, /^\d{4}-\d{2}-\d{2}$/);
  assert.throws(() => parseArgs([]), /--ordner/);
  assert.throws(() => parseArgs(['--ordner', '/x']), /--sha or --liste/);
  assert.throws(() => parseArgs(['--ordner', '/x', '--sha', 'a', '--nope']), /unknown option --nope/);
  assert.throws(() => parseArgs(['--ordner', '/x', '--sha', 'a', '--datum', '2026-13-45']), /--datum/);
});

test('the process entry without arguments exits with 2 and a usage line, and writes nothing', () => {
  const p = spawnSync('node', [MAIN], { encoding: 'utf8' });
  assert.equal(p.status, 2);
  assert.match(p.stderr, /usage: export_main\.ts --ordner/);
});

// ---------------------------------------------------------------- the self check of the database

test('pruefeExport: a database that does not read back, or holds another track count, is pdb_pruefung', () => {
  const b = pdb();
  assert.doesNotThrow(() => pruefeExport(b, 6, 1));
  assert.throws(() => pruefeExport(b, 5, 1), (e) => e instanceof CdjFehler && e.code === 'pdb_pruefung');
  assert.throws(() => pruefeExport(b, 6, 2), (e) => e.code === 'pdb_pruefung');
  assert.throws(() => pruefeExport(b.subarray(0, b.length - 100), 6, 1), (e) => e.code === 'pdb_pruefung');
});
