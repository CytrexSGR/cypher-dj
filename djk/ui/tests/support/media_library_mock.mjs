// A stand-in for `python -m mediathek` (cypher-mediathek) in the tests of the folder scan: it knows `scan` and `katalog` and writes rows with the
// same layout (fundort, objekt, angabe, rang, view aktuell) into the library file it is given. Nothing outside that file is touched.
// Use as a program: `node media_library_mock.mjs <plan.json> [-m mediathek] --db <file> scan [--quellen F] --nur <root>`; the plan is
// { rc?, stderr?: string[], offline?: boolean, warteMs?: number, rows?: Row[] }; every call is appended to `<plan>.log`, the pid is written to `<plan>.pid`.
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS objekt(inhalt_sha256 TEXT PRIMARY KEY, klang_sha256 TEXT, werk_id INTEGER, bytes INTEGER,
  dauer_s REAL, format TEXT, samplerate INTEGER, kanaele INTEGER, erstmals_gesehen TEXT);
CREATE TABLE IF NOT EXISTS fundort(host TEXT NOT NULL, pfad TEXT NOT NULL, inhalt_sha256 TEXT, wurzel TEXT, laufwerk TEXT, groesse INTEGER,
  mtime REAL, zuletzt_gesehen TEXT, erreichbar INTEGER, PRIMARY KEY(host, pfad));
CREATE TABLE IF NOT EXISTS angabe(id INTEGER PRIMARY KEY, inhalt_sha256 TEXT NOT NULL, feld TEXT NOT NULL, wert TEXT NOT NULL, quelle TEXT NOT NULL,
  quelle_ref TEXT, erhoben_am TEXT NOT NULL, ersetzt_durch INTEGER);
CREATE INDEX IF NOT EXISTS angabe_akt ON angabe(inhalt_sha256, feld) WHERE ersetzt_durch IS NULL;
CREATE TABLE IF NOT EXISTS rang(quelle TEXT PRIMARY KEY, rang INTEGER);
CREATE VIEW IF NOT EXISTS aktuell AS
  SELECT a.inhalt_sha256, a.feld, a.wert, a.quelle, a.erhoben_am FROM angabe a JOIN rang r ON r.quelle = a.quelle
  WHERE a.ersetzt_durch IS NULL AND a.id = (
    SELECT a2.id FROM angabe a2 JOIN rang r2 ON r2.quelle = a2.quelle
    WHERE a2.inhalt_sha256 = a.inhalt_sha256 AND a2.feld = a.feld AND a2.ersetzt_durch IS NULL
    ORDER BY r2.rang, a2.erhoben_am DESC LIMIT 1);
`;

/** Row: { sha, pfad, wurzel, typ, erreichbar?: 0|1 (default 1), host?: string (default this host) }. Creates the file when it is absent. */
export function legeAn(dbPfad, rows) {
  const db = new DatabaseSync(dbPfad);
  try {
    db.exec('PRAGMA journal_mode=WAL');
    db.exec(SCHEMA);
    db.exec("INSERT OR REPLACE INTO rang VALUES('regel', 10)");
    const t = '2026-12-08T00:00:00+00:00';
    for (const r of rows) {
      db.prepare('INSERT OR IGNORE INTO objekt(inhalt_sha256, bytes, dauer_s, erstmals_gesehen) VALUES(?,?,?,?)').run(r.sha, 1000, 200, t);
      db.prepare('INSERT OR REPLACE INTO fundort VALUES(?,?,?,?,?,?,?,?,?)')
        .run(r.host ?? os.hostname(), r.pfad, r.sha, r.wurzel, 'system', 1000, 1, t, r.erreichbar ?? 1);
      if (!db.prepare("SELECT 1 FROM angabe WHERE inhalt_sha256 = ? AND feld = 'typ'").get(r.sha)) {
        db.prepare("INSERT INTO angabe(inhalt_sha256, feld, wert, quelle, erhoben_am) VALUES(?, 'typ', ?, 'regel', ?)").run(r.sha, r.typ, t);
      }
    }
  } finally { db.close(); }
}

function haupt(argv) {
  const [planDatei, ...rest] = argv;
  const plan = JSON.parse(fs.readFileSync(planDatei, 'utf8'));
  const args = rest[0] === '-m' ? rest.slice(2) : rest;
  fs.appendFileSync(`${planDatei}.log`, `${JSON.stringify({ args })}\n`);
  fs.writeFileSync(`${planDatei}.pid`, String(process.pid));
  const db = args[args.indexOf('--db') + 1];
  const wort = args.find((a, i) => i > 0 && !a.startsWith('--') && args[i - 1] !== '--db' && args[i - 1] !== '--quellen' && args[i - 1] !== '--nur');
  if (wort === 'katalog') { process.stdout.write('{"gebaut":false}\n'); return; }
  const nur = args[args.indexOf('--nur') + 1];
  setTimeout(() => {
    if ((plan.rc ?? 0) !== 0) { for (const z of plan.stderr ?? []) process.stderr.write(`${z}\n`); process.exit(plan.rc); }
    legeAn(db, plan.rows ?? []);
    const zusammen = { gesehen: (plan.rows ?? []).length, neu_gehasht: 0, neue_objekte: 0, offline_wurzeln: plan.offline ? [nur] : [], katalog: {} };
    process.stdout.write(`${JSON.stringify(zusammen)}\n`);
  }, plan.warteMs ?? 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) haupt(process.argv.slice(2));
