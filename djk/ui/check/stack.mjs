// Prüfstapel für Scheibe 60m: Kern-Attrappe (13) + Zähl-Relais + Leitstand (21) + Seiten-Server + Anzeige-Sonde am
// Leitstand-WS. Alles auf einer Prüfinstanz (Z2, Vorgabe g), kein JACK, kein Ton. 60m-Nachtrag: die Attrappe liest
// wie der echte Kern nur aus dem Arbeitsbestand; dorthin kopiert der Seiten-Server beim Laden (working_inventory.ts).
// Der Arbeitsbestand des Stapels ist ein eigener tmpfs-Ordner /dev/shm/djk60m-<i>-XXXXXX/material, beim Stoppen weg.
// Direkt aufgerufen: node check/stack.mjs <ordner> [instanz]  → läuft bis SIGTERM/SIGINT.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteRelais } from './relay.mjs';
import { hauptCheckout } from '../server.ts';
import { erststartDateiFuer, markiere } from '../einstellungen/erststart.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const OB = path.resolve(HIER, '..');
const REPO = path.resolve(OB, '..', '..');
// The library folder `bestand/` is not tracked, so a git worktree has none: A2, A2b and A3 of acceptance.mjs failed in every
// worktree ("fixture not in the library", 2026-11-04). Fall back to the library of the main checkout, like pythonVorgabe in server.ts.
export function bestandVorgabe(repo = REPO) {
  const eigen = path.join(repo, 'bestand');
  if (fs.existsSync(eigen)) return eigen;
  const haupt = hauptCheckout(repo);
  return haupt !== null && haupt !== repo && fs.existsSync(path.join(haupt, 'bestand')) ? path.join(haupt, 'bestand') : eigen;
}
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

function bereit(p, name, muster) {
  return new Promise((ok, fehler) => {
    let aus = '';
    p.stdout.on('data', (d) => { aus += d; if (aus.includes(muster)) ok(); });
    p.once('exit', (c) => fehler(new Error(`${name} endete mit ${c}: ${aus}`)));
  });
}

// proj (D1 S3, Auftrag 14 e: Proben gegen den echten Server): { wurzel, arbeitsordner } gibt dem Seiten-Server eigene Ordner für Projekte und
// Wiedergaben (--proj-wurzel, --arr-ordner) und der Kern-Attrappe eine eigene kern.toml mit demselben arr_ordner (ein Freeze schreibt seine Datei
// dorthin, nie nach ~/.cache/cypherdj-<i>/arr). Ohne proj bleibt alles wie bisher (die Projekt-Attrappe beantwortet /proj/* vor dem Server).
// Guided first start: a fresh test instance has no marker and no music source, so the studio page would send every browser probe to the guide. The stack
// therefore points the page at its own umgebung.env in the folder of the run (never the home's config folder) and writes the marker next to it, with the
// same path function the page uses, unless the caller asks for the guide (`erststart: true`) or sets CYPHERDJ_UMGEBUNG itself.
export function erststartUmwelt(ordner, env = {}, erststart = false) {
  const umgebung = env.CYPHERDJ_UMGEBUNG ?? path.join(ordner, 'umgebung.env');
  if (!erststart) markiere(erststartDateiFuer(umgebung), 'uebersprungen');
  return { ...env, CYPHERDJ_UMGEBUNG: umgebung };
}

export async function starteStapel(ordner, instanz = 'g', env = {}, { bestand = bestandVorgabe(), vorher, serverArgs = [], proj = null, erststart = false } = {}) {
  fs.mkdirSync(ordner, { recursive: true });
  env = erststartUmwelt(ordner, env, erststart);
  const abWurzel = fs.mkdtempSync(`/dev/shm/djk60m-${instanz}-`);
  const k = 1000 * (instanz.charCodeAt(0) - 96);
  const ports = { kern: 47100 + k, relais: 47199 + k, ls_ws: 47200 + k, ls_abo: 47110 + k, abo: 47150 + k, http: 47300 + k };
  const kinder = [];
  const sonde = { nachrichten: [] };
  let relais = null;
  let sondeLog = null;
  // Befund 2: dieselbe Aufräumung für Stopp und für einen Start, der unterwegs scheitert (Kind endet, Sonde, vorher):
  // Sonde zu, Kinder in umgekehrter Reihenfolge beenden, Relais zu, Arbeitsbestand in /dev/shm weg.
  let aufgeraeumt = false;
  const aufraeumen = async () => {
    if (aufgeraeumt) return;
    aufgeraeumt = true;
    try { sonde.ws?.close(); } catch { /* schon zu */ }
    for (const p of [...kinder].reverse()) {
      const zu = new Promise((r) => (p.exitCode !== null || p.signalCode !== null ? r() : p.once('exit', r)));
      p.kill('SIGTERM');
      await Promise.race([zu, warte(3000)]);
      if (p.exitCode === null && p.signalCode === null) { p.kill('SIGKILL'); await Promise.race([zu, warte(1000)]); }
    }
    relais?.stoppe();
    if (sondeLog !== null) fs.closeSync(sondeLog);
    fs.rmSync(abWurzel, { recursive: true, force: true });
  };
  const ab = path.join(abWurzel, 'material');
  const setId = '2026-09-26_6000';
  try {
    fs.mkdirSync(ab);
    vorher?.(ab);
    const logs = (name) => fs.openSync(path.join(ordner, `${name}.log`), 'a');
    const starte = (name, args, extra = {}) => {
      const out = logs(name);
      const p = spawn(process.execPath, ['--no-warnings', ...args], { env: { ...process.env, CYPHERDJ_INSTANZ: instanz, ...extra },
        stdio: ['ignore', 'pipe', out] });
      fs.closeSync(out); // das Kind hat seine eigene Kopie
      p.stdout.on('data', (d) => fs.appendFileSync(path.join(ordner, `${name}.log`), d));
      kinder.push(p);
      return p;
    };
    const kernKonfig = [];
    if (proj) {
      fs.writeFileSync(path.join(ordner, 'kern.toml'), `# Prüfstapel (check/stack.mjs, proj)\narr_ordner = ${JSON.stringify(proj.arbeitsordner)}\n`);
      kernKonfig.push('--konfig', path.join(ordner, 'kern.toml'));
      serverArgs = [...serverArgs, '--proj-wurzel', proj.wurzel, '--arr-ordner', proj.arbeitsordner];
    }
    const att = starte('attrappe', [path.join(REPO, 'djk/contract/mock_core.mjs'), '--frisch', '--arbeitsbestand',
      ab, ...kernKonfig, '--zustand', path.join(ordner, 'zustand_attrappe.json')]);
    await bereit(att, 'attrappe', 'attrappe_kern:');
    relais = await starteRelais({ hoeren: ports.relais, kern: ports.kern, log: path.join(ordner, 'relais.jsonl') });
    fs.writeFileSync(path.join(ordner, 'leitstand.toml'),
      `version = 1\nws_port = ${ports.ls_ws - k}\nabo_port = ${ports.ls_abo - k}\nsets = "${path.join(ordner, 'sets')}"\n`);
    const ls = starte('leitstand', [path.join(REPO, 'djk/conductor/src/conductor.ts'), '--konfig', path.join(ordner, 'leitstand.toml'),
      '--kern-port', String(ports.relais), '--set-id', setId]);
    await bereit(ls, 'leitstand', 'leitstand:');
    const srv = starte('server', [path.join(OB, 'server.ts'), '--kern-port', String(ports.relais), '--log', path.join(ordner, 'server.jsonl'),
      '--bestand', bestand, '--arbeitsbestand', ab, '--ziel-kurve', 'attrappe_linear', ...serverArgs], env);
    await bereit(srv, 'server', 'oberflaeche:');
    // Anzeige-Sonde: zweiter, unabhängiger Leser am Leitstand-WS (Rolle anzeige), protokolliert jede Nachricht
    sondeLog = fs.openSync(path.join(ordner, 'sonde.jsonl'), 'a');
    await new Promise((ok, fehler) => {
      const ws = new WebSocket(`ws://127.0.0.1:${ports.ls_ws}/`);
      sonde.ws = ws;
      ws.onopen = () => ws.send(JSON.stringify({ v: 1, seq: 1, von: 'anzeige', typ: 'hallo', zeit: { sample: 0, beat: 0, takt: 1, phrase: 1 },
        daten: { rolle: 'anzeige', name: 'sonde60m', protokoll: 1 } }));
      ws.onmessage = (m) => {
        const n = JSON.parse(m.data);
        sonde.nachrichten.push({ t: Date.now(), n });
        if (n.typ !== 'takt') fs.writeSync(sondeLog, JSON.stringify({ t: Date.now(), typ: n.typ, daten: n.daten }) + '\n');
        if (n.typ === 'willkommen') ok();
      };
      ws.onerror = () => fehler(new Error('Sonde: WS-Fehler'));
    });
    await warte(300);
  } catch (e) {
    await aufraeumen();
    throw e;
  }
  const journal = path.join(ordner, 'sets', setId, 'journal.jsonl');
  return { ports, relais, sonde, journal, ab, url: `http://127.0.0.1:${ports.http}/`, stoppe: aufraeumen };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ordner = path.resolve(process.argv[2] ?? path.join(OB, 'check', 'ergebnisse', 'stapel'));
  const s = await starteStapel(ordner, process.argv[3] ?? 'g');
  process.stdout.write(`stapel: ${s.url} leitstand ws ${s.ports.ls_ws} relais ${s.ports.relais} → kern ${s.ports.kern} ordner ${ordner}\n`);
  const ende = async () => { await s.stoppe(); process.exit(0); };
  process.on('SIGTERM', ende);
  process.on('SIGINT', ende);
}
