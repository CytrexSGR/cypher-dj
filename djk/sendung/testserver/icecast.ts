// Loopback Icecast for the tests and for the "test server" of the Broadcast page. It is a tool, not a product service: the binary comes from
// the distribution package (system install, a .deb unpacked into a cache, or apt-get download as a fallback), nothing is installed system-wide,
// no root is needed, and it only ever listens on 127.0.0.1 on ports it found free.
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export type IcecastFund = { binaer: string; wurzel: string | null; version: string };
export type IcecastFehlt = { fehlt: string };
export interface HoleOptionen {
  env?: NodeJS.ProcessEnv;
  /** Skip the system `icecast2` (tests of the other sources). */
  ohneSystem?: boolean;
  /** Skip the apt-get fallback (tests that must stay offline). */
  ohneApt?: boolean;
}

const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
const PROGRAMM_UNTER_WURZEL = path.join('usr', 'bin', 'icecast2');

/** Default cache folder: `$XDG_CACHE_HOME/cypherdj-test/icecast2`, else `$HOME/.cache/cypherdj-test/icecast2`. */
export function icecastCache(env: NodeJS.ProcessEnv = process.env): string {
  const basis = env.XDG_CACHE_HOME || path.join(env.HOME || os.homedir(), '.cache');
  return path.join(basis, 'cypherdj-test', 'icecast2');
}

interface Lauf { code: number | null; aus: string; fehler: string }

function laufe(programm: string, args: string[], opt: { env?: NodeJS.ProcessEnv; cwd?: string; ms?: number } = {}): Promise<Lauf> {
  return new Promise((resolve) => {
    execFile(programm, args, { env: opt.env, cwd: opt.cwd, timeout: opt.ms ?? 60000, maxBuffer: 4 * 1024 * 1024 }, (err, aus, fehler) => {
      const code = err === null ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null;
      resolve({ code, aus: String(aus), fehler: err !== null && fehler === '' ? err.message : String(fehler) });
    });
  });
}

function imPfad(name: string, pfad: string | undefined): string | null {
  for (const d of (pfad ?? '').split(path.delimiter)) {
    if (d === '') continue;
    const p = path.join(d, name);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      if (fs.statSync(p).isFile()) return p;
    } catch { /* next entry */ }
  }
  return null;
}

/** Library folders of an unpacked package tree, for LD_LIBRARY_PATH. */
function bibOrdner(wurzel: string): string[] {
  const aus: string[] = [];
  for (const basis of ['usr/lib', 'lib']) {
    const dir = path.join(wurzel, basis);
    if (!fs.existsSync(dir)) continue;
    aus.push(dir);
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && e.name.endsWith('-linux-gnu')) aus.push(path.join(dir, e.name));
  }
  return aus;
}

function ladeEnv(wurzel: string | null, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (wurzel === null) return env;
  const alt = env.LD_LIBRARY_PATH ? [env.LD_LIBRARY_PATH] : [];
  return { ...env, LD_LIBRARY_PATH: [...bibOrdner(wurzel), ...alt].join(':') };
}

async function versionVon(binaer: string, wurzel: string | null, env: NodeJS.ProcessEnv): Promise<string | null> {
  const r = await laufe(binaer, ['-v'], { env: ladeEnv(wurzel, env), ms: 10000 });
  const m = /Icecast\s+(\S+)/.exec(r.aus + r.fehler);
  return m === null ? null : m[1]!;
}

async function entpacke(debs: string[], cache: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  fs.mkdirSync(cache, { recursive: true });
  for (const deb of debs) {
    const r = await laufe('dpkg-deb', ['-x', deb, cache], { env });
    if (r.code !== 0) return `dpkg-deb -x ${path.basename(deb)} failed: ${r.fehler.trim().slice(0, 160)}`;
  }
  return null;
}

async function pruefeCache(cache: string, env: NodeJS.ProcessEnv): Promise<IcecastFund | null> {
  const binaer = path.join(cache, PROGRAMM_UNTER_WURZEL);
  if (!fs.existsSync(binaer)) return null;
  const version = await versionVon(binaer, cache, env);
  return version === null ? null : { binaer, wurzel: cache, version };
}

/** Sonames the unpacked binary needs and the system does not have. */
async function fehlendeBibliotheken(cache: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  const r = await laufe('ldd', [path.join(cache, PROGRAMM_UNTER_WURZEL)], { env: ladeEnv(cache, env) });
  return r.aus.split('\n').filter((z) => z.includes('not found')).map((z) => z.trim().split(/\s+/)[0]!);
}

/** apt-get download of icecast2 and, where `ldd` shows missing libraries, of the not yet installed packages it depends on. */
async function ladeMitApt(cache: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const lade = path.join(cache, '.dl');
  fs.mkdirSync(lade, { recursive: true });
  const erst = await laufe('apt-get', ['download', 'icecast2'], { env, cwd: lade, ms: 120000 });
  if (erst.code !== 0) return `apt-get download icecast2 failed: ${(erst.fehler || erst.aus).trim().split('\n').pop()!.slice(0, 160)}`;
  const debs = (): string[] => fs.readdirSync(lade).filter((n) => n.endsWith('.deb')).map((n) => path.join(lade, n));
  let fehler = await entpacke(debs(), cache, env);
  if (fehler !== null) return fehler;
  const fehlend = await fehlendeBibliotheken(cache, env);
  if (fehlend.length === 0) return null;
  const abh = await laufe('apt-cache', ['depends', '--recurse', '--no-recommends', '--no-suggests', '--no-conflicts', '--no-breaks',
    '--no-replaces', '--no-enhances', 'icecast2'], { env });
  const kandidaten: string[] = [];
  for (const zeile of abh.aus.split('\n')) {
    if (zeile === '' || /^[\s<]/.test(zeile)) continue;
    const q = await laufe('dpkg-query', ['-W', '-f', '${Status}', zeile.trim()], { env });
    if (!q.aus.includes('install ok installed')) kandidaten.push(zeile.trim());
  }
  if (kandidaten.length > 0) {
    const r = await laufe('apt-get', ['download', ...kandidaten], { env, cwd: lade, ms: 180000 });
    if (r.code !== 0) return `apt-get download of the libraries failed: ${(r.fehler || r.aus).trim().split('\n').pop()!.slice(0, 160)}`;
  }
  const groesse = debs().reduce((s, d) => s + fs.statSync(d).size, 0);
  if (groesse > MAX_DOWNLOAD_BYTES) return `the downloaded packages are ${groesse} bytes, above the limit of ${MAX_DOWNLOAD_BYTES}`;
  fehler = await entpacke(debs(), cache, env);
  if (fehler !== null) return fehler;
  const noch = await fehlendeBibliotheken(cache, env);
  return noch.length === 0 ? null : `libraries still missing after the download: ${noch.join(', ')}`;
}

/**
 * Finds an Icecast binary. Order: (1) the system `icecast2`, (2) `CYPHERDJ_ICECAST_DEB` (a .deb or a folder of .deb files, unpacked with
 * `dpkg-deb -x` into `cache`), (3) an earlier unpack in `cache`, (4) `apt-get download` (only where apt lists exist).
 * `{ fehlt }` names every source that was tried and why it did not work.
 */
export async function holeIcecast(cache: string, opt: HoleOptionen = {}): Promise<IcecastFund | IcecastFehlt> {
  const env = opt.env ?? process.env;
  const versucht: string[] = [];

  if (opt.ohneSystem === true) versucht.push('system icecast2: skipped');
  else {
    const b = imPfad('icecast2', env.PATH);
    if (b === null) versucht.push('system icecast2: not in PATH');
    else {
      const v = await versionVon(b, null, env);
      if (v !== null) return { binaer: b, wurzel: null, version: v };
      versucht.push(`system icecast2 at ${b}: no version answer`);
    }
  }

  const deb = env.CYPHERDJ_ICECAST_DEB;
  if (!deb) versucht.push('CYPHERDJ_ICECAST_DEB: not set');
  else {
    let debs: string[] = [];
    try {
      debs = fs.statSync(deb).isDirectory()
        ? fs.readdirSync(deb).filter((n) => n.endsWith('.deb')).sort().map((n) => path.join(deb, n))
        : [deb];
    } catch { /* reported below */ }
    if (debs.length === 0) versucht.push(`CYPHERDJ_ICECAST_DEB: no .deb found at ${deb}`);
    else {
      const f = await entpacke(debs, cache, env);
      const fund = f === null ? await pruefeCache(cache, env) : null;
      if (fund !== null) return fund;
      versucht.push(`CYPHERDJ_ICECAST_DEB: ${f ?? `unpacked ${debs.length} file(s) but no working ${PROGRAMM_UNTER_WURZEL} came out`}`);
    }
  }

  const altes = await pruefeCache(cache, env);
  if (altes !== null) return altes;
  versucht.push(`cache ${cache}: no working unpack`);

  if (opt.ohneApt === true) versucht.push('apt-get download: skipped');
  else {
    const f = await ladeMitApt(cache, env);
    if (f === null) {
      const fund = await pruefeCache(cache, env);
      if (fund !== null) return fund;
      versucht.push('apt-get download: unpacked but the binary does not run');
    } else versucht.push(f);
  }
  return { fehlt: versucht.join('; ') };
}

const PORT_WARTE_MS = 5000;

/** True when something accepts connections on this loopback port. */
const hoertZu = (port: number): Promise<boolean> => new Promise((resolve) => {
  const c = net.connect({ host: '127.0.0.1', port });
  c.once('connect', () => { c.destroy(); resolve(true); });
  c.once('error', () => resolve(false));
});

/**
 * The given ports for the server: each must be free to bind. A port that something listens on is an error at once; one that only refuses the bind
 * (TIME_WAIT, a socket still closing) is tried again for up to `PORT_WARTE_MS`.
 */
async function nimmPorts(erster: number, n: number): Promise<number> {
  const bis = Date.now() + PORT_WARTE_MS;
  for (let i = 0; i < n; i++) {
    const port = erster + i;
    for (;;) {
      const s = net.createServer();
      const fehler = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
        s.once('error', (e) => resolve(e));
        s.listen(port, '127.0.0.1', () => resolve(null));
      });
      if (fehler === null) { await new Promise((r) => s.close(r)); break; }
      if (fehler.code !== 'EADDRINUSE' || (await hoertZu(port)) || Date.now() > bis) {
        throw new Error(`testserver_port_belegt: loopback port ${port} is in use (${fehler.code ?? 'error'})`);
      }
      await warte(100);
    }
  }
  return erster;
}

/** `n` consecutive free loopback ports: bind port 0, then try the neighbours, close all, hand the first out. */
async function freiePorts(n: number): Promise<number> {
  const binde = (port: number): Promise<net.Server | null> => new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(null));
    s.listen(port, '127.0.0.1', () => resolve(s));
  });
  for (let versuch = 0; versuch < 30; versuch++) {
    const erster = await binde(0);
    if (erster === null) continue;
    const basis = (erster.address() as net.AddressInfo).port;
    const offen: net.Server[] = [erster];
    for (let i = 1; i < n; i++) {
      const s = await binde(basis + i);
      if (s === null) break;
      offen.push(s);
    }
    await Promise.all(offen.map((s) => new Promise((r) => s.close(r))));
    if (offen.length === n) return basis;
  }
  throw new Error(`no ${n} consecutive free loopback ports found`);
}

export interface StartOptionen {
  cache: string;
  ordner: string;
  quellPasswort: string;
  adminPasswort: string;
  /** When set, a Shoutcast-compatible listener takes the next two ports: listeners on port+1, sources on port+2. */
  shoutcastMount?: string;
  /**
   * Metadata charset of every mount (`<mount><mount-name>/*</mount-name><charset>..</charset></mount>`). Default `UTF-8`, so a title sent as UTF-8 is stored
   * and shown as sent. `null` leaves the option out (stock server: titles are converted to ISO8859-1, characters outside it become `&#NNNN;`).
   */
  titelZeichensatz?: string | null;
  /**
   * The first of the ports the server takes (three with `shoutcastMount`) instead of free ones, so a test can stop the server and start it again on the same
   * port. A port that is in use is the error `testserver_port_belegt` naming it; one that only needs a moment (TIME_WAIT after `stopp()`) is retried for 5 s.
   */
  port?: number;
}
export interface LaufenderIcecast {
  port: number;
  shoutcastPort?: number;
  shoutcastQuellPort?: number;
  pid: number;
  version: string;
  /** The server's own error log (inside `ordner`); the helper's redacted output is `helfer.log` next to it. */
  log: string;
  /** Resolves when the server process has ended, whoever ended it. */
  ende: Promise<void>;
  stopp(): Promise<void>;
}

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The Debian package ships the style sheets as absolute symlinks into /etc/icecast2, which dangle in an unpacked tree. The test server gets its own
 * web and admin root in `ordner` with every file resolved (against the unpacked tree first, then the system) and copied.
 */
function baueWurzeln(share: string, wurzel: string | null, ordner: string): { web: string; admin: string } {
  const aus = { web: path.join(ordner, 'web'), admin: path.join(ordner, 'admin') };
  // Icecast 2.5 ships sub-folders (assets/css, assets/img, includes), so the copy recurses.
  const kopiere = (von: string, nach: string): void => {
    fs.mkdirSync(nach, { recursive: true });
    for (const name of fs.readdirSync(von)) {
      const quelle = path.join(von, name);
      let ziel = quelle;
      if (!fs.existsSync(quelle)) {
        const ln = fs.readlinkSync(quelle);
        ziel = wurzel !== null && fs.existsSync(path.join(wurzel, ln)) ? path.join(wurzel, ln) : ln;
      }
      if (fs.statSync(ziel).isDirectory()) kopiere(ziel, path.join(nach, name));
      else fs.copyFileSync(ziel, path.join(nach, name));
    }
  };
  for (const art of ['web', 'admin'] as const) kopiere(path.join(share, art), aus[art]);
  return aus;
}

function konfig(o: StartOptionen, port: number, wurzeln: { web: string; admin: string }, mitShoutcast: boolean): string {
  const zeichensatz = o.titelZeichensatz === undefined ? 'UTF-8' : o.titelZeichensatz;
  const mountZeile = zeichensatz === null ? '' : `  <mount><mount-name>/*</mount-name><charset>${xml(zeichensatz)}</charset></mount>\n`;
  return `<icecast>
  <limits><clients>50</clients><sources>4</sources><queue-size>524288</queue-size><client-timeout>30</client-timeout>
    <header-timeout>15</header-timeout><source-timeout>10</source-timeout><burst-on-connect>1</burst-on-connect><burst-size>65535</burst-size></limits>
  <authentication>
    <source-password>${xml(o.quellPasswort)}</source-password><relay-password>${xml(o.quellPasswort)}</relay-password>
    <admin-user>admin</admin-user><admin-password>${xml(o.adminPasswort)}</admin-password>
  </authentication>
  <hostname>localhost</hostname><location>test</location><admin>test@localhost</admin>
  <listen-socket><port>${port}</port><bind-address>127.0.0.1</bind-address></listen-socket>
${mitShoutcast ? `  <listen-socket><port>${port + 1}</port><bind-address>127.0.0.1</bind-address>` +
    `<shoutcast-mount>${xml(o.shoutcastMount!)}</shoutcast-mount></listen-socket>\n` : ''}  <fileserve>1</fileserve>
${mountZeile}  <paths><basedir>${xml(o.ordner)}</basedir><logdir>${xml(o.ordner)}</logdir><webroot>${xml(wurzeln.web)}</webroot>
    <adminroot>${xml(wurzeln.admin)}</adminroot></paths>
  <logging><accesslog>access.log</accesslog><errorlog>error.log</errorlog><loglevel>3</loglevel></logging>
  <security><chroot>0</chroot></security>
</icecast>
`;
}

const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Starts a loopback Icecast on a free port with the given credentials; `stopp()` ends exactly that child (by its pid) and removes the pid file. */
export async function starteIcecast(opt: StartOptionen): Promise<LaufenderIcecast> {
  const fund = await holeIcecast(opt.cache);
  if ('fehlt' in fund) throw new Error(`no Icecast available: ${fund.fehlt}`);
  fs.mkdirSync(opt.ordner, { recursive: true });
  const share = path.join(fund.wurzel ?? '/', 'usr', 'share', 'icecast2');
  const mitShoutcast = opt.shoutcastMount !== undefined;
  const port = opt.port === undefined ? await freiePorts(mitShoutcast ? 3 : 1) : await nimmPorts(opt.port, mitShoutcast ? 3 : 1);
  const konfigDatei = path.join(opt.ordner, 'icecast.xml');
  fs.writeFileSync(konfigDatei, konfig(opt, port, baueWurzeln(share, fund.wurzel, opt.ordner), mitShoutcast), { mode: 0o600 });
  fs.chmodSync(konfigDatei, 0o600);

  const geheim = [opt.quellPasswort, opt.adminPasswort].filter((g) => g !== '');
  const schwaerze = (text: string): string => geheim.reduce((t, g) => t.split(g).join('***'), text);
  const helferLog = path.join(opt.ordner, 'helfer.log');
  const serverLog = path.join(opt.ordner, 'error.log');
  let letzte = '';
  const kind: ChildProcess = spawn(fund.binaer, ['-c', konfigDatei], {
    env: ladeEnv(fund.wurzel, process.env), stdio: ['ignore', 'pipe', 'pipe'], cwd: opt.ordner,
  });
  const nimm = (d: Buffer): void => {
    const t = schwaerze(d.toString('utf8'));
    letzte = (letzte + t).slice(-600);
    try { fs.appendFileSync(helferLog, t); } catch { /* log is best effort */ }
  };
  kind.stdout!.on('data', nimm);
  kind.stderr!.on('data', nimm);
  let beendet = false;
  const ende = new Promise<void>((resolve) => {
    for (const ereignis of ['exit', 'error']) kind.once(ereignis, () => { beendet = true; resolve(); });
  });
  const pid = kind.pid;
  if (pid === undefined) throw new Error(`Icecast did not start: ${schwaerze(letzte)}`);
  const pidDatei = path.join(opt.ordner, 'icecast.pid');
  fs.writeFileSync(pidDatei, `${pid}\n`);

  let gestoppt: Promise<void> | null = null;
  const stopp = (): Promise<void> => {
    gestoppt ??= (async () => {
      if (!beendet) {
        kind.kill('SIGTERM');
        await Promise.race([ende, warte(5000)]);
        if (!beendet) { kind.kill('SIGKILL'); await ende; }
      }
      fs.rmSync(pidDatei, { force: true });
    })();
    return gestoppt;
  };

  const bis = Date.now() + 15000;
  for (;;) {
    if (beendet) throw new Error(`Icecast ended while starting: ${schwaerze(letzte).trim() || 'no output, see error.log'}`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/status-json.xsl`, { signal: AbortSignal.timeout(2000) });
      if (r.status === 200) break;
    } catch { /* not listening yet */ }
    if (Date.now() > bis) { await stopp(); throw new Error(`Icecast did not answer in 15 s: ${schwaerze(letzte).trim()}`); }
    await warte(50);
  }
  const aus: LaufenderIcecast = { port, pid, version: fund.version, log: serverLog, ende, stopp };
  if (mitShoutcast) { aus.shoutcastPort = port + 1; aus.shoutcastQuellPort = port + 2; }
  return aus;
}
