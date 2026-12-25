// Every shipped panel as the device window shows it, in a headless Chrome: does anything lie on something else, is a knob hidden, does the page
// scroll? Renders each panel with the page's own stylesheets and baueFrontplatte, with blocks of the height of what stands above and below the
// plate in the window (head line, controller line, waveform, MIDI FX line). Prints one JSON line per panel and width; writes screenshots.
//   node check/panel_surfaces.mjs --graphs <folder with graph files> --out <folder> [--panels <folder>] [--only a,b] [--sizes 1920x1080,2560x1440]
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteBrowser } from './cdp.mjs';
import { ladePanel, normalisierePanel } from '../graphs.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PANELE = path.resolve(UI, '..', 'instruments', 'modular_dsp', 'paneele');
const PUBLIC = path.join(UI, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

/** One panel as the page gets it: checked and with its knob ranges when the graph is there, else normalised without ranges. */
export function panelFuer(name, panele, graphen) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-panel-'));
  try {
    fs.mkdirSync(path.join(ordner, 'panels'));
    fs.copyFileSync(path.join(panele, `${name}.json`), path.join(ordner, 'panels', `${name}.json`));
    let p = null;
    try { fs.copyFileSync(path.join(graphen, `${name}.json`), path.join(ordner, `${name}.json`)); p = ladePanel(name, ordner); } catch { /* no graph */ }
    if (p?.panel) return { panel: p.panel, regler: p.regler, graph: true };
    return { panel: normalisierePanel(JSON.parse(fs.readFileSync(path.join(panele, `${name}.json`), 'utf8'))), regler: p?.regler ?? {}, graph: false };
  } finally { fs.rmSync(ordner, { recursive: true, force: true }); }
}

function harness() {
  const links = [...fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => `<link rel="stylesheet" href="/${m[1]}">`);
  return `<!doctype html><meta charset="utf-8">${links.join('')}<body class="geraet-fenster"><div id="geraet-fenster">
<div style="height:34px"></div><div class="gf-ctl" style="height:24px;padding:0;margin-bottom:10px"></div>
<div class="gf-platte"><div class="gf-geraet" id="host"></div><div style="height:34px"></div></div></div>
<script type="module">
import { baueFrontplatte, vorgaben } from '/panel.js';
import { passePlatte } from '/panel_fit.js';
let fp = null;
window.zeige = async (name) => {
  const j = await (await fetch('/panel/' + name)).json();
  fp?.zerstoere();
  const host = document.getElementById('host');
  const vor = vorgaben(j.panel);
  host.replaceChildren();
  fp = baueFrontplatte(host, { panel: j.panel, regler: j.regler, adapter: { get: (n) => vor[n], set() {} }, breit: true,
    kopf: (kz) => { kz.innerHTML = '<div class="fp-presetzeile" style="height:24px"></div>'; } });
  const welle = document.createElement('div');
  welle.className = 'wv wv-large';
  welle.style.cssText = 'margin:8px 0;background:#0b0c10';
  host.prepend(welle);
  passePlatte(host, host.querySelector('.frontplatte'));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return messe(host);
};
function messe(host) {
  const platte = host.querySelector('.frontplatte');
  const zellen = [...platte.querySelectorAll('.fp-zelle')];
  const sichtbar = zellen.filter((z) => z.getClientRects().length);
  const teile = [];
  for (const z of sichtbar) for (const e of z.querySelectorAll('.fp-name, .fp-wert, .fp-knopf, .fp-schalter, .fp-option, .fp-bahn, .fp-xy, .fp-kurve, .fp-skalatext, .fp-hebel, .fp-feld')) {
    const r = e.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) teile.push({ z, e, r, id: z.dataset.id + ' ' + (e.getAttribute('class') || e.tagName).split(' ')[0] });
  }
  const ueberlappt = [];
  for (let i = 0; i < teile.length; i++) for (let k = i + 1; k < teile.length; k++) {
    const a = teile[i], b = teile[k];
    if (a.z === b.z) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 1.5 && y > 1.5) ueberlappt.push(a.id + ' / ' + b.id);
  }
  const beschnitten = sichtbar.filter((z) => { const s = z.closest('.fp-sektion').getBoundingClientRect(), r = z.getBoundingClientRect(); return r.right > s.right + 1.5 || r.left < s.left - 1.5; }).map((z) => z.dataset.id);
  const r = platte.getBoundingClientRect(), oben = r.top + document.body.scrollTop;
  return { zellen: zellen.length, verborgen: zellen.length - sichtbar.length, ueberlappt, beschnitten,
    rollt: Math.max(0, Math.round(r.bottom + document.body.scrollTop - innerHeight)), quer: Math.max(0, Math.round(r.right - innerWidth), document.body.scrollWidth - document.body.clientWidth), oben: Math.round(oben),
    hoehe: Math.round(platte.getBoundingClientRect().height), zoom: Number(platte.style.zoom || 1), offen: platte.classList.contains('fp-offen') };
}
window.bereit = true;
</script>`;
}

export async function starteHarness({ panele = PANELE, graphen }) {
  const server = http.createServer((q, a) => {
    const u = new URL(q.url, 'http://x');
    const sende = (code, typ, text) => { a.writeHead(code, { 'content-type': typ, 'cache-control': 'no-store' }); a.end(text); };
    if (u.pathname === '/') return sende(200, MIME['.html'], harness());
    if (u.pathname.startsWith('/panel/')) return sende(200, 'application/json', JSON.stringify(panelFuer(u.pathname.slice(7), panele, graphen)));
    const f = path.join(PUBLIC, decodeURIComponent(u.pathname));
    if (f.startsWith(PUBLIC + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) return sende(200, MIME[path.extname(f)] ?? 'application/octet-stream', fs.readFileSync(f));
    return sende(404, 'application/json', '{"fehler":"nicht_da"}');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}/`, stoppe: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

/** A browser on the harness at one window size: messe(name) renders a panel and returns its measurement. */
export async function oeffneFlaeche(url, breite, hoehe) {
  const b = await starteBrowser({ breite, hoehe });
  await b.oeffne(url, 30000);
  for (let i = 0; i < 300 && !(await b.werte('window.bereit === true')); i++) await new Promise((r) => setTimeout(r, 20));
  return {
    b,
    messe: (name) => b.werte(`window.zeige(${JSON.stringify(name)})`),
    async bild(datei) {   // the whole page, also what lies below the window: the viewport grows for the picture
      const h = await b.werte('Math.max(innerHeight, document.body.scrollHeight)');
      await b.sende('Emulation.setDeviceMetricsOverride', { width: breite, height: h, deviceScaleFactor: 1, mobile: false });
      const r = await b.sende('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
      fs.writeFileSync(datei, Buffer.from(r.data, 'base64'));
      await b.sende('Emulation.setDeviceMetricsOverride', { width: breite, height: hoehe, deviceScaleFactor: 1, mobile: false });
    },
    stoppe: () => b.zu(),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
  const panele = arg('panels', PANELE), graphen = arg('graphs', path.join(os.homedir(), '.config/cypherdj/baukasten')), aus = arg('out', fs.mkdtempSync(path.join(os.tmpdir(), 'djk-panels-')));
  const nur = arg('only', null)?.split(',');
  const namen = fs.readdirSync(panele).filter((f) => f.endsWith('.json') && f !== 'kategorien.json').map((f) => f.slice(0, -5)).filter((n) => !nur || nur.includes(n)).sort();
  fs.mkdirSync(aus, { recursive: true });
  const h = await starteHarness({ panele, graphen });
  const zeilen = [];
  for (const groesse of arg('sizes', '1920x1080,2560x1440').split(',')) {
    const [breite, hoehe] = groesse.split('x').map(Number);
    const f = await oeffneFlaeche(h.url, breite, hoehe);
    for (const name of namen) {
      let m;
      try { m = await f.messe(name); await f.bild(path.join(aus, `${name}-${breite}.jpg`)); } catch (e) { m = { fehler: String(e.message).slice(0, 200) }; }
      const z = { name, breite, ...m };
      zeilen.push(z);
      process.stdout.write(`${JSON.stringify({ ...z, ueberlappt: z.ueberlappt?.slice(0, 6), n_ueberlappt: z.ueberlappt?.length })}\n`);
    }
    await f.stoppe();
  }
  fs.writeFileSync(path.join(aus, 'measure.json'), JSON.stringify(zeilen, null, 1));
  await h.stoppe();
}
