// Gemeinsame Test-Hilfen für Mediathek und Sets (aus tests/media_library.test.mjs herausgezogen, Plan sets-mit-tracks 1.1)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Oberflaeche } from '../../server.ts';
import { alleRegler } from '../../areas/proj/mapping.ts';
import { neuesProjekt } from '../../project/model_types.ts';
import { baueBestand } from './inventory.mjs';
import { schreibeLeerenRing } from './ring.mjs';
import { starteWirtProzess, schreibeWirtStatus } from './instrument_host_process.mjs';
export const HIER = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HIER, '..', '..', '..', '..');
import { K, TEST_INSTANZ, belegeTestInstanz, serverInstanzSetzen, starteOberflaeche } from './instance.mjs';
export { K };
belegeTestInstanz();   // Plan d1-s1 Task 1: zweite Suite auf demselben Buchstaben scheitert laut statt mit „attrappe rc 3“
export const HOST = os.hostname();
export const warte = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha = (n) => crypto.createHash('sha256').update(`objekt-${n}`).digest('hex');
export const mid = (n) => sha(n).slice(0, 16);

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS werk(werk_id INTEGER PRIMARY KEY, schluessel_art TEXT NOT NULL, schluessel TEXT NOT NULL,
  UNIQUE(schluessel_art, schluessel));
CREATE TABLE IF NOT EXISTS objekt(inhalt_sha256 TEXT PRIMARY KEY, klang_sha256 TEXT, werk_id INTEGER REFERENCES werk, bytes INTEGER,
  dauer_s REAL, format TEXT, samplerate INTEGER, kanaele INTEGER, erstmals_gesehen TEXT);
CREATE TABLE IF NOT EXISTS fundort(host TEXT NOT NULL, pfad TEXT NOT NULL, inhalt_sha256 TEXT REFERENCES objekt,
  wurzel TEXT, laufwerk TEXT, groesse INTEGER, mtime REAL, zuletzt_gesehen TEXT, erreichbar INTEGER,
  PRIMARY KEY(host, pfad));
CREATE INDEX IF NOT EXISTS fundort_sha ON fundort(inhalt_sha256);
CREATE TABLE IF NOT EXISTS angabe(id INTEGER PRIMARY KEY, inhalt_sha256 TEXT NOT NULL, feld TEXT NOT NULL,
  wert TEXT NOT NULL, quelle TEXT NOT NULL, quelle_ref TEXT, erhoben_am TEXT NOT NULL, ersetzt_durch INTEGER);
CREATE INDEX IF NOT EXISTS angabe_akt ON angabe(inhalt_sha256, feld) WHERE ersetzt_durch IS NULL;
CREATE TABLE IF NOT EXISTS marke(inhalt_sha256 TEXT, quelle TEXT, art TEXT, nummer INTEGER, start_s REAL,
  laenge_s REAL, bpm REAL, name TEXT);
CREATE TABLE IF NOT EXISTS liste(id INTEGER PRIMARY KEY, quelle TEXT, name TEXT, pfad TEXT);
CREATE TABLE IF NOT EXISTS listen_eintrag(liste_id INTEGER, position INTEGER, inhalt_sha256 TEXT);
CREATE TABLE IF NOT EXISTS abruf(quelle TEXT, schluessel TEXT, status TEXT, versuche INTEGER DEFAULT 0,
  naechster_versuch TEXT, letzte_meldung TEXT, PRIMARY KEY(quelle, schluessel));
CREATE TABLE IF NOT EXISTS rang(quelle TEXT PRIMARY KEY, rang INTEGER);
CREATE VIEW IF NOT EXISTS aktuell AS
  SELECT a.inhalt_sha256, a.feld, a.wert, a.quelle, a.erhoben_am FROM angabe a JOIN rang r ON r.quelle = a.quelle
  WHERE a.ersetzt_durch IS NULL AND a.id = (
    SELECT a2.id FROM angabe a2 JOIN rang r2 ON r2.quelle = a2.quelle
    WHERE a2.inhalt_sha256 = a.inhalt_sha256 AND a2.feld = a.feld AND a2.ersetzt_durch IS NULL
    ORDER BY r2.rang, a2.erhoben_am DESC LIMIT 1);
`;

// 4 Werke: 1 = zwei Objekte (a1 beatport/Rang 2, a2 andreas/Rang 0; Datei nur bei a2), 2 = House-Track mit fehlender Datei
// (zweiter Fundort auf FREMDEM Host, dessen Pfad existiert), 3 = Loop (typ loop, darf nie erscheinen), 4 = Track mit
// Shell-Zeichen im Titel und vorhandener Datei.
export function baueMediathek(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const daten = path.join(dir, 'musik'); fs.mkdirSync(daten);
  const dateien = { a2: path.join(daten, 'wolf.mp3'), fremd: path.join(daten, 'fremd.mp3'), v4: path.join(daten, 'vier.flac') };
  for (const p of Object.values(dateien)) fs.writeFileSync(p, 'x');
  const db = new DatabaseSync(path.join(dir, 'mediathek.sqlite'));
  db.exec(SCHEMA);
  for (const [q, r] of [['andreas', 0], ['werkstatt', 1], ['beatport', 2], ['tag_mik', 3], ['tag', 6], ['analyse', 7]]) db.prepare('INSERT INTO rang VALUES (?,?)').run(q, r);
  fs.mkdirSync(path.join(daten, 'Zwerg_live/Core Library/Samples/Multisamples/Grand Piano'), { recursive: true });
  fs.writeFileSync(path.join(daten, 'Zwerg_live/Core Library/Samples/Multisamples/Grand Piano/GrandPiano C3 mf.aif'), 'x');
  for (let w = 1; w <= 4; w++) db.prepare('INSERT INTO werk VALUES (?,?,?)').run(w, 'test', `w${w}`);
  const obj = (n, werk, dauer, erst) => db.prepare('INSERT INTO objekt(inhalt_sha256, werk_id, dauer_s, erstmals_gesehen) VALUES (?,?,?,?)').run(sha(n), werk, dauer, erst);
  obj(1, 1, 301.5, '2026-01-01'); obj(2, 1, 305.0, '2026-02-01'); obj(3, 2, 200.0, '2026-01-01'); obj(4, 3, 4.0, '2026-01-01'); obj(5, 4, 180.0, '2026-01-01');
  let id = 0;
  const ang = (n, feld, wert, quelle, am) => db.prepare('INSERT INTO angabe(id, inhalt_sha256, feld, wert, quelle, erhoben_am) VALUES (?,?,?,?,?,?)').run(++id, sha(n), feld, wert, quelle, am);
  // Werk 1: titel von beatport (Rang 2) am Objekt 1 und von andreas (Rang 0) am Objekt 2 → Rang gewinnt über Objekte
  ang(1, 'typ', 'track', 'tag', '2026-01-01'); ang(2, 'typ', 'track', 'tag', '2026-01-01');
  ang(1, 'titel', 'Techno Wolf', 'beatport', '2026-03-01'); ang(2, 'titel', 'Tech Wolf (Edit)', 'andreas', '2026-01-02');
  ang(1, 'kuenstler', 'Alpha', 'beatport', '2026-03-01');
  ang(1, 'bpm', '126', 'beatport', '2026-03-01'); ang(2, 'bpm', '127.5', 'beatport', '2026-03-05');   // Gleichstand im Rang → jüngstes gewinnt
  ang(1, 'camelot', '8A', 'beatport', '2026-03-01');
  ang(1, 'energie', '7', 'tag_mik', '2026-01-01'); ang(2, 'energie', '6', 'analyse', '2026-10-10');  // MIK schlägt die Analyse
  ang(1, 'genre', 'Techno', 'tag', '2026-01-01'); ang(2, 'genre', 'Tech House', 'tag', '2026-05-01');  // Gleichstand → 2026-05
  ang(2, 'mix', 'Extended Mix', 'beatport', '2026-03-01');
  // Werk 2
  ang(3, 'typ', 'track', 'tag', '2026-01-01'); ang(3, 'titel', 'House Thing', 'beatport', '2026-03-01'); ang(3, 'kuenstler', 'Beta', 'beatport', '2026-03-01');
  ang(3, 'bpm', '122', 'beatport', '2026-03-01'); ang(3, 'camelot', '5B', 'beatport', '2026-03-01'); ang(3, 'genre', 'House', 'tag', '2026-01-01');
  ang(3, 'energie', '5', 'analyse', '2026-10-10');   // ohne MIK füllt die Analyse
  // Werk 3: Loop
  ang(4, 'typ', 'loop', 'tag', '2026-01-01'); ang(4, 'titel', 'Tech Loop', 'beatport', '2026-03-01'); ang(4, 'bpm', '126', 'beatport', '2026-03-01');
  // Werk 4
  ang(5, 'typ', 'track', 'tag', '2026-01-01'); ang(5, 'titel', '$(touch PWNED); "x" \'y\'', 'beatport', '2026-03-01'); ang(5, 'kuenstler', 'Gamma', 'beatport', '2026-03-01');
  ang(5, 'bpm', '140', 'beatport', '2026-03-01'); ang(5, 'camelot', '1A', 'beatport', '2026-03-01');
  // Klänge (Plan klaenge T1): 11 = oneshot Ableton-geschützt, 12 = oneshot offen mit Datei, 13 = impuls, 14 = loop; ohne Werk
  obj(11, null, 1.5, '2026-01-01'); obj(12, null, 2.0, '2026-01-01'); obj(13, null, 0.8, '2026-01-01'); obj(14, null, 7.5, '2026-01-01');
  const wz = path.join(daten, 'Zwerg_live');   // Wurzel mit Suchwort ('live', '_') im Präfix: die Textsuche darf es nicht treffen
  const kp = { 11: path.join(wz, 'Packs/Upright/Samples/Piano C3.aif'), 12: path.join(wz, 'Core Library/Samples/Multisamples/Grand Piano/GrandPiano C3 mf.aif'),
    13: path.join(wz, 'Core Library/Convolution Reverb/IRs/Plate.aif'), 14: path.join(wz, 'loops/dark-pad-01.wav') };
  ang(11, 'typ', 'oneshot', 'tag', '2026-01-01'); ang(11, 'pack', 'Upright', 'tag', '2026-01-01'); ang(11, 'kategorie', 'Samples', 'tag', '2026-01-01'); ang(11, 'schutz', 'ableton', 'tag', '2026-01-01');
  ang(12, 'typ', 'oneshot', 'tag', '2026-01-01'); ang(12, 'pack', 'Multisamples', 'tag', '2026-01-01'); ang(12, 'kategorie', 'Grand Piano', 'tag', '2026-01-01'); ang(12, 'instrument', 'piano', 'tag', '2026-01-01');
  ang(13, 'typ', 'impuls', 'tag', '2026-01-01'); ang(13, 'pack', 'Convolution Reverb', 'tag', '2026-01-01');
  ang(14, 'typ', 'loop', 'tag', '2026-01-01'); ang(14, 'bpm', '128', 'tag', '2026-01-01'); ang(14, 'camelot', '8A', 'tag', '2026-01-01'); ang(14, 'titel', 'Dark Pad 01', 'tag', '2026-01-01');
  const fund = (n, host, pfad) => db.prepare('INSERT INTO fundort(host, pfad, inhalt_sha256, erreichbar) VALUES (?,?,?,1)').run(host, pfad, sha(n));
  fund(1, HOST, path.join(daten, 'gibt-es-nicht-a1.mp3')); fund(2, HOST, dateien.a2);
  fund(3, HOST, path.join(daten, 'gibt-es-nicht-w2.mp3')); fund(3, 'anderer-host', dateien.fremd);
  fund(5, HOST, dateien.v4);
  for (const n of [11, 12, 13, 14]) { fund(n, HOST, kp[n]); db.prepare('UPDATE fundort SET wurzel = ? WHERE pfad = ?').run(wz, kp[n]); }
  // 15 = Klang NUR auf fremdem Host: darf in /klaenge und in der Karte nicht vorkommen
  obj(15, null, 1.0, '2026-01-01'); ang(15, 'typ', 'oneshot', 'tag', '2026-01-01'); ang(15, 'pack', 'Fremdpack', 'tag', '2026-01-01'); fund(15, 'anderer-host', '/zz/Fremdklang.wav');
  fund(11, 'anderer-host', '/zz/Piano C3 Kopie.aif');
  db.exec(`INSERT INTO liste VALUES (1,'traktor','Back Yard',NULL),(2,'traktor','_LOOPS',NULL),(3,'m3u','Mixed',NULL)`);
  const le = db.prepare('INSERT INTO listen_eintrag VALUES (?,?,?)');
  le.run(1, 1, sha(5)); le.run(1, 2, sha(1)); le.run(1, 3, sha(5)); le.run(3, 1, sha(3));
  db.close();
  return { dir, db: path.join(dir, 'mediathek.sqlite'), dateien, daten };
}

// Attrappen-Einleser: protokolliert seine Argumente (eins je Zeile, Trenner ---) und gibt die JSON-Zeile aus
export function baueEinleser(dir, { schlaf = 0, ausgabe = '{"status":"neu","material_id":"x"}', rc = 0 } = {}) {
  const log = path.join(dir, 'einleser.log'), skript = path.join(dir, 'python-attrappe.sh');
  fs.writeFileSync(skript, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\nprintf -- '---\\n' >> '${log}'\n${schlaf ? `sleep ${schlaf}\n` : ''}echo 'rauschen vor der Zeile'\necho '${ausgabe}'\nexit ${rc}\n`, { mode: 0o755 });
  return { skript, log, laeufe: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('---\n').filter(Boolean) : []) };
}

// Waits for a CONDITION of a starting stapel (kern connected, first clock tick). The cap only bounds a real hang: a fixed 2 s lost against a loaded runner.
const ATTRAPPE_START_CAP_MS = 60000;
async function warteAufStapel(bedingung, capMs = 30000) {
  for (const t0 = Date.now(); !bedingung() && Date.now() - t0 < capMs; ) await warte(10);
}
export async function stapel(t, { mediathek, python, bestand, einleserModul, sammlungen, loops, katalog, vorhoeren, musterBibliothek, musterSets, musterStarter, musterOrdner, welleFfmpeg, welleZeitlimit, loopWerkzeug, proj, geraete, stems, lernen, presets, kollektionen, attrappe, portFristMs, reglerVorbelegt = true, auftragEcht = false, workshopMissing } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-mt-'));
  const ab = path.join(fs.mkdtempSync('/dev/shm/djk-mt-test-'), 'material');
  fs.mkdirSync(ab, { recursive: true });
  // Paket S3 (Auftrag 16 a, Muster der Leitstand-Tests aus K3): eigene kern.toml im tmp-Ordner, sonst liest die Attrappe die echte
  // ~/.config/cypherdj-<i>/kern.toml (ein unbekannter Schlüssel dort ließe jeden Stapel mit rc 2 scheitern). arr_ordner ist der Arbeitsordner des
  // Servers: ein Freeze der Attrappe (K3) schreibt seine Datei dorthin, nie nach ~/.cache/cypherdj-<i>/arr.
  const arbeitsordner = proj?.arbeitsordner ?? path.join(tmp, 'arr');
  const konfig = path.join(tmp, 'kern.toml');
  // attrappe (1.8 S4b): { toml: extra kern.toml lines, env: extra environment of the stand-in }, e.g. start_bpm = 200 and the test hook ATTRAPPE_EINSATZ_VERZUG_MS
  fs.writeFileSync(konfig, `# Stapel-Test (tests/support/media_library.mjs)\narr_ordner = ${JSON.stringify(arbeitsordner)}\n${attrappe?.toml ?? ''}`);
  const att = spawn(process.execPath, [path.join(REPO, 'djk/contract/mock_core.mjs'), '--frisch', '--arbeitsbestand', ab, '--konfig', konfig,
    '--zustand', path.join(tmp, 'zustand.json')], { env: { ...process.env, CYPHERDJ_INSTANZ: TEST_INSTANZ, ...(attrappe?.env ?? {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  // Hang cap (a real hang only: the stand-in prints its line within a second or two): an attrappe that neither prints nor exits would hold the file forever
  // (a normal run hung 22 minutes here). So it fails with a message and the stand-in is killed.
  await new Promise((ok, f) => {
    const frist = setTimeout(() => { att.kill('SIGKILL'); f(new Error(`attrappe: no start line within ${ATTRAPPE_START_CAP_MS} ms (instance ${TEST_INSTANZ}, a stand-in left behind on its port?)`)); }, ATTRAPPE_START_CAP_MS);
    att.stdout.once('data', (d) => { clearTimeout(frist); ok(d); });
    att.once('exit', (c) => { clearTimeout(frist); f(new Error(`attrappe rc ${c}`)); });
  });
  let laufend = null;   // Plan d1-s1 Task 1: erst nach gelungenem starte() gesetzt; Attrappe und Ordner räumen auch, wenn der Start scheitert
  t.after(async () => {
    if (laufend) await laufend.stoppe();
    if (att.exitCode === null && att.signalCode === null) {
      const zu = new Promise((r) => att.once('exit', r)); att.kill('SIGTERM');
      const hart = setTimeout(() => att.kill('SIGKILL'), 10000);   // a stand-in that ignores TERM must not hold the file's end forever
      await zu; clearTimeout(hart);
    }
    fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(path.dirname(ab), { recursive: true, force: true });
  });
  // V2 Fix F16 (Spec 6.33): Hüllen und alle tmpd()-Ordner (loops, kits, welle, muster, hc, raster, wirt) im eigenen tmp-Ordner des Stapels, den
  // t.after wegräumt; vorher lagen sie direkt unter TMPDIR und blieben je Stapel liegen (Suite-Lauf: 2348 Einträge). Übergebene Ordner bleiben.
  const huellen = path.join(fs.mkdtempSync(path.join(tmp, 'djk-huellen-')), 'huellen'); schreibeLeerenRing(path.dirname(huellen) + '/huellen');
  const tmpd = (n) => fs.mkdtempSync(path.join(tmp, `djk-${n}-`));
  const bestandDir = bestand ?? baueBestand(path.join(tmp, 'bestand'), []);
  const log = [];
  const optionen = { port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: bestandDir, arbeitsbestand: ab,
    kernPruefmodus: true, loops: loops ?? tmpd('loops'), kits: tmpd('kits'), welleCache: tmpd('welle'), musterOrdner: musterOrdner ?? tmpd('muster'), musterBibliothek, musterSets, musterStarter: musterStarter ?? '', hotcueOrdner: tmpd('hc'),
    rasterOrdner: tmpd('raster'), huellen, wirtOrdner: tmpd('wirt'), mediathek, katalog, vorhoeren, python, welleFfmpeg, welleZeitlimit, loopWerkzeug, einleserModul, sammlungen, log: (z) => log.push(z),
    // library plan task 11: a test never starts the queue command unless it asks for the real one (auftragEcht)
    ...(auftragEcht ? {} : { auftragStart: null }),
    // D1 S2: nie ~/.cache oder /dev/shm der Instanz. Fix3 G8: Projektwurzel, Arbeitsordner und damit auch <arbeitsordner>.zaehler (Spec 6.31) liegen im
    // eigenen tmp-Ordner des Stapels, den t.after wegräumt (vorher tmpd(): je Lauf ein djk-proj-*, ein djk-arr-* und ein .zaehler unter TMPDIR, nie entfernt)
    proj: { wurzel: path.join(tmp, 'proj'), ...(proj ?? {}), arbeitsordner },
    stems, workshopMissing,
    geraete: { konfigPfad: path.join(tmp, 'geraete.json'), kantenPfad: path.join(tmp, 'eingaenge-kanten'), cacheMs: 0, erkenne: async () => ({ audio: [], midi: [] }), ...(geraete ?? {}) },
    lernen: { ordner: path.join(tmp, 'controller'), geraeteKonfig: path.join(tmp, 'geraete.json'), ...(lernen ?? {}) },   // S19: never ~/.config
    ...(presets ? { presets } : {}), ...(kollektionen ? { kollektionen } : {}) };   // 1.16 rest T1.4: only when given, the default stays unchanged
  serverInstanzSetzen(t);   // Nachzug R2 (m4): die Testinstanz gilt auch im Server, nie der Betrieb
  // CI 241: the page port was held by a connection of another process; the start threw after the abo socket was bound, nothing closed it, and every later
  // stapel() of the file failed with "bind EADDRINUSE" on the abo port. So: wait for the page port, and close whatever a failed start has opened.
  const o = new Oberflaeche(optionen);
  await starteOberflaeche(o, portFristMs);
  laufend = o;
  await warteAufStapel(() => o.kern.zustand === 'verbunden');
  assert.equal(o.kern.zustand, 'verbunden');
  // the stand-in's first clock tick follows the connection: a POST /spur right after the start answered 409 keine_uhr under load (proj_fix_a5_spur, routing)
  await warteAufStapel(() => !!o.kern.uhr);
  // The real core reports its whole regulator table on the first hello of a generation; the stand-in (--frisch) only reports rows it has changed. So the first
  // open of every test sent all ~20000 pool rows one packet after the other (200 packets, 12 s of the 13 to 14 s of a test that opens one project). The stand-in
  // holds every row at the default the page computes for an empty project (checked row by row), so the page is told what a real core would have said:
  // a free slot's row at its default is not sent again (areas/proj/mapping.ts alleInsertRegler, `bekannt`). Used slots and changed rows still go out.
  // reglerVorbelegt: false keeps the old behaviour for a test that wants the full table sent.
  if (reglerVorbelegt) { const lage = o.proj.sitzung.lage; for (const r of alleRegler(neuesProjekt('stapel'))) lage.nimm('/e/regler', { pfad: r.pfad, wert: r.wert }); }
  // optionen: D1 S2 Fix4 J1, ein zweiter Server auf denselben Ordnern und derselben Attrappe (Server-Neustart im Test)
  return { o, log, url: `http://127.0.0.1:${47300 + K}`, bestandDir, att, optionen };   // att: Plan d1-s1 Task 5 (SSE-Meldung kern)
}

// Paket 1.18 (Erhebung 2026-10-20): /proj/freeze lehnt ohne Produktions-Wirt arr1 mit wirt_fehlt ab. Der Stapel hat einen eigenen leeren Wirt-Ordner;
// wer einen Freeze fährt, legt hier die Status-Datei an, die djk-instrumente --arr1 schreibt (wirt-arr1.json: bereit:true, pid eines lebenden
// instrument_host.py; S3-Fix W2 — hier ein Stellvertreter, der bei t.after endet).
export async function startArr1(stapelErgebnis, t) {
  schreibeWirtStatus(stapelErgebnis.optionen.wirtOrdner, { pid: (await starteWirtProzess(t)).pid });
}

export const hole = (url, pfad) => fetch(url + pfad).then(async (r) => ({ code: r.status, j: await r.json() }));
export const post = (url, pfad, daten, kopf = {}) => fetch(url + pfad, { method: 'POST', headers: { 'content-type': 'application/json', ...kopf }, body: JSON.stringify(daten) })
  .then(async (r) => ({ code: r.status, j: await r.json() }));
export const ids = (r) => r.j.treffer.map((x) => x.werk_id);
export const tmpMt = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-mtdb-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return baueMediathek(d); };
