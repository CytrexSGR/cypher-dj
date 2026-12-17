// Probe of the settings page (settings plan task 11). No studio and no test instance: a page server built from the real settings routes, the
// real registry, temp files and a stub runner serves public/ on a port of its own (port 0); headless Chrome looks at it.
// Call: node check/probe_einstellungen.mjs [--erststart] [evidence folder]   (default: a folder in the temp directory)
// --erststart: the guided first start instead of the settings list (settings plan task 12): a stub /quellen, a stub runner for djk-starter and djk-doctor.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { starteBrowser } from './cdp.mjs';
import { erwartungen } from './probe_browse_helpers.mjs';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen, quelleAusKopf } from '../http/transport.ts';
import { EinstellungenDienst } from '../einstellungen/dienst.ts';
import { ladeRegister } from '../einstellungen/register.ts';
import { einstellungenBereich } from '../areas/einstellungen/area.ts';
import { senkenBereich } from '../areas/einstellungen/sinks.ts';
import { BausteinDienst, ladeBausteine } from '../einstellungen/blocks.ts';
import { bausteineBereich } from '../areas/einstellungen/blocks_routes.ts';
import { importeBereich } from '../areas/importe/area.ts';
import { ImportDienst, erlaubteWurzeln } from '../importe.ts';
import { quellenBereich } from '../areas/quellen/area.ts';
import { erststartBereich } from '../areas/einstellungen/erststart.ts';
import { ErststartDienst } from '../einstellungen/erststart.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(HIER, '..', 'public');
const REGISTER = path.resolve(HIER, '..', '..', 'config', 'einstellungen.json');
const BAUSTEINE = path.resolve(HIER, '..', '..', 'config', 'bausteine.json');
const MODUS = process.argv.includes('--erststart');
const BELEG = process.argv.slice(2).find((x) => !x.startsWith('--')) ?? path.join(os.tmpdir(), 'einstellungen-probe-belege');
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
let fehl = 0;
const pruefe = (ok, was) => { console.log(`${ok ? 'OK  ' : 'FEHL'} ${was}`); if (!ok) fehl++; };

const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'einst-probe-')));
const heim = path.join(d, 'heim');
fs.mkdirSync(path.join(heim, 'sounds'), { recursive: true });
fs.mkdirSync(path.join(d, 'bei_start'));   // "a studio has started": pending state is judged against it
const kern = path.join(d, 'cypherdj-kern');
fs.writeFileSync(kern, '#!/bin/bash\nexit 0\n', { mode: 0o755 });
let klingt = false;
let instanzJetzt = '';   // a getter below lets the probe look at the page as a test instance
const register = ladeRegister(REGISTER);
const dienst = new EinstellungenDienst({
  register, umgebungsDatei: path.join(d, 'umgebung.env'), kernToml: path.join(d, 'kern.toml'), leitstandToml: path.join(d, 'leitstand.toml'),
  startEnv: path.join(d, 'start.env'), beiStart: path.join(d, 'bei_start'), seitenUmwelt: { PATH: process.env.PATH }, kernProgramm: kern,
  fuehreAus: async () => ({ code: 0, aus: '' }), klingt: () => klingt, get instanz() { return instanzJetzt; }, djk: path.join(d, 'djk'), home: d,
  senken: () => ['alsa_output.stub'],
});
const router = new Router();
let quelle = 'andreas', port = 0;
const ctx = { log: () => {}, quelle: () => quelle };
// the guided first start: stub sources (in memory), a stub runner (the real djk-starter and djk-doctor are never run), the marker in the temp folder
const wurzeln = [];
const quellenStub = { zeige: async () => ({ datei: path.join(d, 'quellen.toml'), wurzeln }), weg: async () => ({ datei: '', wurzeln }),
  dazu: async (e) => { wurzeln.push({ name: e.name, art: e.art, pfad: e.pfad, wechselplatte: false, katalog: true, regal: false, erreichbar: true }); return { datei: '', wurzeln }; } };
const lauefe = [];
const erstDatei = path.join(d, 'erststart.json');
const erst = new ErststartDienst({
  erststartDatei: erstDatei, umgebung: path.join(d, 'umgebung.env'), instanz: 'e', djk: path.join(d, 'djk'), quellen: () => quellenStub.zeige(),
  heim: () => path.join(os.homedir(), 'cypherdj'),
  lauf: async (cmd) => {
    lauefe.push(path.basename(cmd[0]));
    await warte(cmd[0].endsWith('djk-doctor') ? 1500 : 800);
    return cmd[0].endsWith('djk-doctor') ? { code: 1, aus: '[OK] core is installed\n[OK] audio server answers\n[PROBLEM] port 47311 is used by another program  ->  stop that program\n' }
      : { code: 0, aus: 'installed graphs\ninstalled kits\nkept loops\n' };
  },
});
router.melde(erststartBereich(ctx, erst, { port: () => port }));
router.melde(quellenBereich(ctx, quellenStub));
router.melde(einstellungenBereich(ctx, dienst, { port: () => port }));
router.melde(senkenBereich(ctx, { lauf: async (_p, a) => (a[0] === 'get-default-sink' ? 'alsa_output.stub\n' : '0\talsa_output.stub\tPipeWire\ts16le 2ch 48000Hz\tRUNNING\n'), programm: 'pactl' }));
// building blocks (task 15): a fake user manager. Nothing here runs systemctl or djk-baustein.
const units = { 'cypherdj-kern': [412 * 1048576, 9e9], 'cypherdj-oberflaeche': [96 * 1048576, 2e9], 'cypherdj-erzeuger': [61 * 1048576, 1e9], 'cypherdj-erzeuger2': [58 * 1048576, 1e9], 'cypherdj-erzeuger3': [57 * 1048576, 1e9] };
const UNIT_VON = { bk_stroeme: ['cypherdj-erzeuger-bk', 61], instrumente: ['cypherdj-wirt-bass', 310], arr1: ['cypherdj-wirt-arr1', 280], arr2: ['cypherdj-wirt-arr2', 280], pult: ['cypherdj-pult', 20] };
const befehle = [];
const fakeSystemd = async (cmd) => {
  if (cmd.includes('list-units')) return { code: 0, aus: Object.keys(units).map((n) => `${n}.service loaded active running x`).join('\n') + '\n' };
  if (cmd.includes('show')) { const u = units[cmd[cmd.length - 1].replace(/\.service$/, '')]; return { code: 0, aus: u ? `ActiveState=active\nMemoryCurrent=${u[0]}\nCPUUsageNSec=${u[1]}\n` : 'ActiveState=inactive\nMemoryCurrent=[not set]\nCPUUsageNSec=[not set]\n' }; }
  befehle.push(cmd);
  const [id, aktion] = cmd.slice(-2);
  if (id === 'strudel') for (const n of ['cypherdj-erzeuger', 'cypherdj-erzeuger2', 'cypherdj-erzeuger3']) { if (aktion === 'an') units[n] = [58 * 1048576, 0]; else delete units[n]; }
  else if (UNIT_VON[id]) { if (aktion === 'an') units[UNIT_VON[id][0]] = [UNIT_VON[id][1] * 1048576, 0]; else delete units[UNIT_VON[id][0]]; }
  return { code: 0, aus: '' };
};
for (const n of Object.keys(units)) { const u = units[n]; setInterval(() => { u[1] += 2e8; }, 500).unref(); }
router.melde(bausteineBereich(ctx, new BausteinDienst({ bausteine: ladeBausteine(BAUSTEINE), fuehreAus: fakeSystemd, klingt: () => klingt, get instanz() { return instanzJetzt; }, djk: '/stub/djk', fensterMs: 2000, schlafe: () => warte(300) }), { port: () => port }));
const erlaubt = () => erlaubteWurzeln({ heim, wurzeln: [] });
router.melde(importeBereich(ctx, new ImportDienst({ importeOrdner: () => path.join(d, 'importe'), projektAudioOrdner: () => null, heute: () => '2026-12-14', erlaubt }), { port: () => port, erlaubt }));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = http.createServer(async (q, a) => {
  quelle = quelleAusKopf(q);
  const url = new URL(q.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/hauptseite.html') {   // stands in for the studio page: only the script that opens the guide
    a.writeHead(200, { 'content-type': MIME['.html'] });
    return a.end('<!doctype html><meta charset="utf-8"><title>studio</title><link rel="icon" href="data:,"><body>studio page<script type="module" src="erststart_start.js"></script>');
  }
  const r = router.finde(q.method ?? '', url.pathname);
  if (r) {
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    return r.handler(q, a, url);
  }
  const datei = path.join(PUBLIC, url.pathname);
  if (!datei.startsWith(PUBLIC + path.sep) || !fs.existsSync(datei) || !fs.statSync(datei).isFile()) return json(a, 404, { fehler: 'keine_route' });
  a.writeHead(200, { 'content-type': MIME[path.extname(datei)] ?? 'application/octet-stream' });
  a.end(fs.readFileSync(datei));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
port = server.address().port;
const URL_SEITE = `http://127.0.0.1:${port}/einstellungen/index.html`;

const b = await starteBrowser({ breite: 1280, hoehe: 900 });
const { erwarte, konsolePruefen } = erwartungen(b, pruefe);
const q = (js) => b.werte(js);
const zeilen = () => q('document.querySelectorAll(".zeile").length');
const warteBis = async (js, ms = 4000) => { for (let t = 0; t < ms; t += 100) { if (await q(js)) return true; await warte(100); } return false; };
const setzeFeld = (id, wert) => q(`(() => { const f = document.querySelector('[data-id="${id}"] input[type=text]'); f.value = ${JSON.stringify(wert)}; f.dispatchEvent(new Event('change')); return true; })()`);
async function haupt() {
  pruefe(await b.oeffne(URL_SEITE, 15000), 'the page loads');
  pruefe(await warteBis('document.querySelectorAll(".zeile").length > 0'), 'rows are listed');
  const gruppen = await q('[...document.querySelectorAll("[data-gruppe]")].map((s) => s.dataset.gruppe)');
  const reihe = ['orte', 'bibliothek', 'audio', 'leistung', 'programme', 'controller', 'sendung', 'zugriff', 'bausteine'];
  pruefe(gruppen.length > 0 && gruppen.every((g, i) => i === 0 || reihe.indexOf(g) > reihe.indexOf(gruppen[i - 1])), `sections in group order (${gruppen.join(', ')})`);
  pruefe(!gruppen.includes('entwicklung'), 'no development section');
  const nutzer = await zeilen();
  await b.bild(path.join(BELEG, 'einstellungen-1280.png'));

  await q('document.querySelector("#einst-experte").click()');
  pruefe(await warteBis(`document.querySelectorAll(".zeile").length > ${nutzer}`), `Advanced shows more rows (${nutzer} -> ${await zeilen()})`);
  await b.bild(path.join(BELEG, 'einstellungen-erweitert-1280.png'));
  await q('document.querySelector("#einst-experte").click()');
  pruefe(await warteBis(`document.querySelectorAll(".zeile").length === ${nutzer}`), 'Advanced off hides them again');

  pruefe((await q('document.querySelector("#einst-balken").hidden')) === true, 'no pending bar at first');

  // the folder picker writes a value
  const heimZeile = '[data-id="orte.heim"]';
  pruefe((await q(`document.querySelector('${heimZeile} .quelle').textContent`)) === 'default', 'home folder: source says default');
  await b.klick(`${heimZeile} button:not(.klein)`);
  pruefe(await warteBis('!!document.querySelector(".b-dialog .b-dialog-zeile")'), 'picker opens with the roots');
  await b.klick('.b-dialog .b-dialog-zeile');
  await warte(400);
  await b.bild(path.join(BELEG, 'einstellungen-ordnerwahl.png'));
  await q('[...document.querySelectorAll(".b-dialog-fuss button")].find((x) => x.textContent === "CHOOSE").click()');
  pruefe(await warteBis(`document.querySelector('${heimZeile} .quelle').textContent === 'file'`), 'home folder: source says file after choosing');
  pruefe((await q(`document.querySelector('${heimZeile} input[type=text]').value`)) === heim, 'home folder: field shows the chosen folder');
  pruefe(/CYPHERDJ_HEIM="[^"]*heim"/.test(fs.readFileSync(path.join(d, 'umgebung.env'), 'utf8')), 'the value is in the settings file');
  pruefe(await warteBis('!document.querySelector("#einst-balken").hidden'), 'the pending bar appears');
  pruefe(/studio/.test(await q('document.querySelector("#einst-balken .text").textContent')), 'the bar names the studio');

  // a page-restart entry (an expert one): change it, the bar names the page too; a wrong value shows its error in the row
  await q('document.querySelector("#einst-experte").click()');
  const seitenId = 'orte.export_genannt', falschId = 'programme.ffmpeg';
  pruefe(await warteBis(`!!document.querySelector('[data-id="${seitenId}"]')`), 'Advanced: the expert rows are there');
  await setzeFeld(seitenId, 'my-name');
  pruefe(await warteBis('/page and the studio/.test(document.querySelector("#einst-balken .text").textContent)'), `${seitenId} is added to the bar as a page restart`);
  erwarte(/\/einstellungen\//, 400);
  await setzeFeld(falschId, 'no-such-program-xyz');
  pruefe(await warteBis(`document.querySelector('[data-id="${falschId}"] .zeilenfehler').textContent.length > 0`), 'a wrong value shows its error in the row');
  pruefe(!/no-such-program-xyz/.test(fs.readFileSync(path.join(d, 'umgebung.env'), 'utf8')), 'the wrong value did not reach the file');
  await b.bild(path.join(BELEG, 'einstellungen-erweitert-fehler-1280.png'));
  await q('document.querySelector("#einst-experte").click()');

  // Apply now: refused while music sounds (the route's text is shown, the button is off), then without a start state (its own text)
  klingt = true;
  erwarte(/\/einstellungen\/anwenden/, 409);
  await b.klick('[data-rolle="anwenden"]');
  pruefe(await warteBis('document.querySelector("[data-rolle=anwenden]").disabled === true'), 'Apply now is off while music sounds');
  pruefe(/music is playing/.test(await q('document.querySelector("#einst-balken .grund").textContent')), 'the reason is shown');
  await b.bild(path.join(BELEG, 'einstellungen-balken-musik.png'));
  klingt = false;
  pruefe(await warteBis('document.querySelector("[data-rolle=anwenden]").disabled === false', 7000), 'Apply now is on again after a pause');

  // building blocks: the section, the cost, switching, the refusals and the autostart switch
  pruefe(await warteBis('!document.querySelector("#einst-bausteine").hidden && document.querySelectorAll("[data-baustein]").length === 19'), 'the blocks section lists 19 blocks');
  const bz = (id) => `[data-baustein="${id}"]`;
  pruefe((await q(`document.querySelector('${bz('strudel')} .ram').textContent`)) === '176 MiB', 'strudel shows its memory (3 generators)');
  pruefe(/^\d+\.\d %$/.test(await q(`document.querySelector('${bz('kern')} .cpu').textContent`)), 'the core shows a cpu share');
  pruefe((await q(`document.querySelector('${bz('bk_stroeme')}').dataset.zustand`)) === 'aus', 'bk_stroeme is off');
  pruefe((await q('document.querySelector("#einst-bausteine [data-rolle=summe] .ram").textContent')) !== '–', 'the total memory is shown');
  await b.bild(path.join(BELEG, 'bausteine-1280.png'));
  pruefe(await q('(() => { const a = document.querySelector("#einst-abschnitte"), s = document.querySelector("#einst-bausteine"); return Boolean(a.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING); })()'), 'the blocks section sits after all setting groups');
  pruefe((await q('document.querySelectorAll("#einst-abschnitte [data-id^=\\"bausteine.\\"]").length')) === 0, 'the autostart settings are not listed a second time in the groups');
  await q('window.scrollTo(0, document.body.scrollHeight)');
  await b.bild(path.join(BELEG, 'einstellungen-unten-1280.png'));
  await q('window.scrollTo(0, 0)');
  await b.klick(`${bz('bk_stroeme')} [data-rolle=baustein-schalter]`);
  pruefe(await warteBis(`document.querySelector('${bz('bk_stroeme')}')?.dataset.zustand === 'an'`, 8000), 'switching bk_stroeme on makes it run');
  pruefe(befehle.some((c) => c[c.indexOf('--instanz') + 1] === '' && c.slice(-2).join(' ') === 'bk_stroeme an'), 'djk-baustein got the own (empty) instance explicitly');
  await b.klick(`${bz('instrumente')} [data-rolle=baustein-schalter]`);
  pruefe(await warteBis(`document.querySelector('${bz('instrumente')}')?.dataset.zustand === 'an'`, 8000), 'instrumente starts while strudel runs');
  erwarte(/\/bausteine\/strudel/, 409);
  await b.klick(`${bz('strudel')} [data-rolle=baustein-schalter]`);
  pruefe(await warteBis(`/instrumente/.test(document.querySelector('${bz('strudel')} .zeilenfehler').textContent)`, 8000), 'strudel off is refused: instrumente needs it');
  pruefe((await q(`document.querySelector('${bz('strudel')}').dataset.zustand`)) === 'an', 'strudel still runs');
  klingt = true;
  await b.klick(`${bz('arr1')} [data-rolle=baustein-schalter]`);   // starting while music sounds is fine
  pruefe(await warteBis(`document.querySelector('${bz('arr1')}')?.dataset.zustand === 'an'`, 8000), 'starting a block is allowed while music sounds');
  erwarte(/\/bausteine\/arr1/, 409);
  await b.klick(`${bz('arr1')} [data-rolle=baustein-schalter]`);
  pruefe(await warteBis(`/music is playing/.test(document.querySelector('${bz('arr1')} .zeilenfehler').textContent)`, 8000), 'stopping while music sounds is refused with its reason');
  klingt = false;
  await b.bild(path.join(BELEG, 'bausteine-refused-1280.png'));
  await b.klick(`${bz('arr1')} [data-rolle=autostart]`);
  pruefe(await warteBis(`document.querySelector('${bz('arr1')} [data-rolle=autostart]').checked === true`, 5000), 'the autostart switch of arr1 turns on');
  for (let n = 0; n < 40 && !/CYPHERDJ_AUTOSTART_ARR1="?1"?/.test(fs.readFileSync(path.join(d, 'umgebung.env'), 'utf8')); n++) await warte(100);
  pruefe(/CYPHERDJ_AUTOSTART_ARR1="?1"?/.test(fs.readFileSync(path.join(d, 'umgebung.env'), 'utf8')), 'the autostart setting is in the settings file');
  pruefe((await q('document.querySelector("#einst-bausteine").getBoundingClientRect().width > 0')) === true, 'the section is visible');

  // a test instance: the controller bridge belongs to the main studio, its switches are off in the DOM (generic: from `gesperrt`)
  instanzJetzt = 'b';
  await q('location.reload()');
  pruefe(await warteBis('document.querySelectorAll("[data-baustein]").length === 19', 9000), 'the blocks load again as a test instance');
  pruefe(await q(`document.querySelector('${'[data-baustein="pult"]'} [data-rolle=baustein-schalter]').disabled`) === true, 'pult: the run switch is disabled on a test instance');
  pruefe(await q(`document.querySelector('${'[data-baustein="pult"]'} [data-rolle=autostart]').disabled`) === true, 'pult: the autostart switch is disabled on a test instance');
  pruefe(/main studio/.test(await q('document.querySelector(\'[data-baustein="pult"] .sperre\').textContent')), 'pult: the reason is shown');
  pruefe(await q(`document.querySelector('[data-baustein="strudel"] [data-rolle=baustein-schalter]').disabled`) === false, 'strudel: the run switch stays usable');
  await b.bild(path.join(BELEG, 'bausteine-testinstanz-1280.png'));
  instanzJetzt = '';

  // a narrow window
  await b.sende('Emulation.setDeviceMetricsOverride', { width: 800, height: 900, deviceScaleFactor: 1, mobile: false });
  await warte(300);
  await b.bild(path.join(BELEG, 'einstellungen-800.png'));
  pruefe((await q('document.documentElement.scrollWidth <= innerWidth')) === true, 'no horizontal scroll at 800 px');
  await b.sende('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 1, mobile: false });
  await warte(300);
  pruefe((await q('document.documentElement.scrollWidth <= innerWidth')) === true, 'no horizontal scroll at 400 px');
  await b.bild(path.join(BELEG, 'bausteine-400.png'));
  konsolePruefen();
}

async function fuehrung() {
  const basis = `http://127.0.0.1:${port}`;
  const text = (sel) => q(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`);
  const hauptseite = (n) => b.oeffne(`${basis}/hauptseite.html${n ?? ''}`, 15000);

  // 1. the studio page opens the guide when there is no marker and no music source; ?erststart=0 keeps it quiet
  pruefe(await hauptseite('?erststart=0'), 'the studio page loads quietly');
  await warte(600);
  pruefe((await q('location.pathname')) === '/hauptseite.html', '?erststart=0: no redirect');
  pruefe(await hauptseite(), 'the studio page loads');
  pruefe(await warteBis('location.pathname === "/einstellungen/index.html" && location.search === "?erststart=1"'), 'the studio page opens the guide');
  pruefe(await warteBis('!document.querySelector("#einst-fuehrung").hidden && !!document.querySelector("[data-rolle=musik-waehlen]")'), 'the guide shows step 1');
  pruefe((await q('document.querySelector("#einst-abschnitte").offsetParent === null')) === true, 'the settings list is hidden behind the guide');
  pruefe(/Step 1 of 3/.test(await text('#einst-fuehrung h2')), 'step 1 of 3');
  await b.bild(path.join(BELEG, 'erststart-1-musik.png'));

  // NEXT without a folder: stays, with the reason
  await b.klick('[data-rolle=weiter]');
  pruefe(/music folder/i.test(await text('#einst-fuehrung .zeilenfehler')) && /Step 1 of 3/.test(await text('#einst-fuehrung h2')), 'step 1 does not advance without a folder');

  // the folder picker
  await b.klick('[data-rolle=musik-waehlen]');
  pruefe(await warteBis('!!document.querySelector(".b-dialog .b-dialog-zeile")'), 'the picker opens');
  await b.klick('.b-dialog .b-dialog-zeile');
  await warte(300);
  await q('[...document.querySelectorAll(".b-dialog-fuss button")].find((x) => x.textContent === "CHOOSE").click()');
  pruefe(await warteBis(`document.querySelector("[data-rolle=musik-pfad]").textContent === ${JSON.stringify(heim)}`), 'the chosen music folder is shown');
  await b.bild(path.join(BELEG, 'erststart-1-musik-gewaehlt.png'));
  await b.klick('[data-rolle=weiter]');

  // 2. output: a test instance starts on the silent sink
  pruefe(await warteBis('/Step 2 of 3/.test(document.querySelector("#einst-fuehrung h2").textContent)'), 'step 2 of 3');
  const optionen = await q('[...document.querySelectorAll("#einst-fuehrung .option")].map((x) => x.textContent)');
  pruefe(optionen.length === 2 && /alsa_output.stub/.test(optionen[0]) && /Silent/.test(optionen[1]), `outputs listed (${optionen.join(' | ')})`);
  pruefe((await q('document.querySelector("#einst-fuehrung input[type=radio]:checked").value')) === 'cypher_stumm', 'a test instance preselects the silent output');
  await b.bild(path.join(BELEG, 'erststart-2-ausgabe.png'));
  await q('document.querySelectorAll("#einst-fuehrung input[type=radio]")[0].click()');
  await b.klick('[data-rolle=weiter]');

  // 3. home: shown, kept
  pruefe(await warteBis('/Step 3 of 3/.test(document.querySelector("#einst-fuehrung h2").textContent)'), 'step 3 of 3');
  pruefe((await text('[data-rolle=heim-pfad]')) === path.join(os.homedir(), 'cypherdj'), 'the resolved home folder is shown');
  await b.bild(path.join(BELEG, 'erststart-3-heim.png'));
  await b.klick('[data-rolle=weiter]');

  // closing run: progress, result
  pruefe(await warteBis('/Preparing starter content/.test(document.querySelector("[data-rolle=fortschritt]")?.textContent ?? "")'), 'progress: starter content');
  await b.bild(path.join(BELEG, 'erststart-4-starter.png'));
  pruefe(await warteBis('/Checking the system/.test(document.querySelector("[data-rolle=fortschritt]")?.textContent ?? "")', 8000), 'progress: system check');
  pruefe(await warteBis('!!document.querySelector("[data-rolle=fertig]")', 12000), 'the result is shown');
  pruefe(/something to look at/.test(await text('[data-rolle=fortschritt]')) && /PROBLEM\] port 47311/.test(await text('#einst-fuehrung .protokoll')), 'a doctor PROBLEM line is shown');
  await b.bild(path.join(BELEG, 'erststart-5-ergebnis.png'));
  pruefe(lauefe.join() === 'djk-starter,djk-doctor', 'the stub runner got starter then doctor');
  pruefe(wurzeln.length === 1 && wurzeln[0].art === 'track' && wurzeln[0].pfad === heim, 'the music folder was added as a track source through /quellen');
  const env = fs.existsSync(path.join(d, 'umgebung.env')) ? fs.readFileSync(path.join(d, 'umgebung.env'), 'utf8') : '';
  pruefe(/CYPHERDJ_MASTER="alsa_output.stub"/.test(env) && !/CYPHERDJ_HEIM/.test(env), 'audio.master written, the home folder not (kept)');
  pruefe(fs.existsSync(erstDatei) && JSON.parse(fs.readFileSync(erstDatei, 'utf8')).grund === 'abschluss', 'the marker is written next to the settings file');
  pruefe(await warteBis('!document.querySelector("#einst-balken").hidden'), 'Apply now is offered: a studio restart is pending');
  await b.bild(path.join(BELEG, 'erststart-6-anwenden.png'));
  await b.klick('[data-rolle=fertig]');
  pruefe(await warteBis('document.querySelector("#einst-fuehrung").hidden && document.querySelectorAll(".zeile").length > 0'), 'the settings list shows after the guide');

  // the marker keeps the guide away
  pruefe(await hauptseite(), 'the studio page loads again');
  await warte(700);
  pruefe((await q('location.pathname')) === '/hauptseite.html', 'with the marker the studio page stays');

  // skipping writes the marker as well
  fs.rmSync(erstDatei);
  wurzeln.length = 0;
  pruefe(await b.oeffne(`${basis}/einstellungen/index.html?erststart=1`, 15000), 'the guide opens again for the skip test');
  pruefe(await warteBis('!!document.querySelector("[data-rolle=ueberspringen]")'), 'skip is offered');
  await b.klick('[data-rolle=ueberspringen]');
  pruefe(await warteBis('document.querySelector("#einst-fuehrung").hidden'), 'skipping ends the guide');
  pruefe(fs.existsSync(erstDatei) && JSON.parse(fs.readFileSync(erstDatei, 'utf8')).grund === 'uebersprungen', 'skipping wrote the marker');
  pruefe(wurzeln.length === 0, 'skipping added no source');

  // narrow window
  fs.rmSync(erstDatei);
  await b.sende('Emulation.setDeviceMetricsOverride', { width: 400, height: 800, deviceScaleFactor: 1, mobile: false });
  pruefe(await b.oeffne(`${basis}/einstellungen/index.html?erststart=1`, 15000), 'the guide opens at 400 px');
  await warteBis('!!document.querySelector("[data-rolle=musik-waehlen]")');
  await b.bild(path.join(BELEG, 'erststart-400.png'));
  pruefe((await q('document.documentElement.scrollWidth <= innerWidth')) === true, 'no horizontal scroll at 400 px');
  konsolePruefen();
}

try { await (MODUS ? fuehrung() : haupt()); } finally {
  await b.zu();
  server.close();
  fs.rmSync(d, { recursive: true, force: true });
}
process.exit(fehl ? 1 : 0);
