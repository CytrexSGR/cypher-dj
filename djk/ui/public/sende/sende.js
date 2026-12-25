// Broadcast page wiring: store, director, scenes, 30 fps loop (only while visible), 250 ms crossfade, caption line, band row.
// Read only: nothing here writes to the server.
import { erzeugeZustand, sauber } from './state.js';
import { erstelleRegie } from './regie.js';
import { CONTAINER } from '../kanaele.js';
import { ladeSzenen } from './szenen/index.js';

const probe = new URLSearchParams(location.search).get('probe') === '1';
const buehne = document.getElementById('buehne'), zeile = document.getElementById('zeile'), baender = document.getElementById('baender');
const bg = baender.getContext('2d');
const FADE_MS = 250, FRAME_MS = 1000 / 30, ZEILE_MS = 9000;

// fit the 1920x1080 frame into any window (OBS captures at exactly 1920x1080: scale 1)
function passe() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  const r = document.getElementById('rahmen');
  r.style.transform = `scale(${s})`;
  r.style.left = `${(innerWidth - 1920 * s) / 2}px`; r.style.top = `${(innerHeight - 1080 * s) / 2}px`;
}
addEventListener('resize', passe); passe();

// scenes: a missing or broken module is skipped
const szenen = await ladeSzenen();
const store = erzeugeZustand({ probe });
const z = store.z;
const regie = erstelleRegie(szenen);
store.onEreignis((e) => regie.eingang(e, z, Date.now()));

// two layers for the crossfade: the new scene fades in over the old one, then the old one leaves
let vorne = null;   // { szene, schicht }
function schicht() { const d = document.createElement('div'); d.className = 'schicht'; buehne.appendChild(d); return d; }
function wechsle(akt) {
  // a scene is one module object with one state: cut to itself (another target), the old picture has to go BEFORE the new one mounts (no
  // crossfade), else its delayed unmount() takes the new content off the stage
  if (vorne?.szene === akt.szene) {
    try { vorne.szene.unmount(); } catch (e) { console.error('scene unmount', e); }
    vorne.schicht.remove(); vorne = null;
  }
  const alt = vorne, d = schicht();
  try { akt.szene.mount(d, z, akt.ereignis); } catch (e) { console.error('scene mount', akt.szene.id, e); d.remove(); return; }
  vorne = { szene: akt.szene, schicht: d };
  if (!alt) { d.classList.add('an'); return; }   // first frame: no fade
  requestAnimationFrame(() => d.classList.add('an'));
  alt.schicht.classList.remove('an');
  setTimeout(() => { try { alt.szene.unmount(); } catch (e) { console.error('scene unmount', e); } alt.schicht.remove(); if (hinten === alt) hinten = null; }, FADE_MS + 30);
  hinten = alt;
}
let hinten = null;

// readable channel names; never a file, slug or path
function kanalName(kanal) {
  const m = /^erz\/(\d+)$/.exec(kanal);
  if (m) { const s = z.stroeme[m[1]]; return sauber(s?.name) ?? `Stream ${m[1]}`; }
  const feste = { ...Object.fromEntries(CONTAINER.map((c) => [c.pfad, `Deck ${c.id}`])), master: 'Master' };
  if (feste[kanal]) return feste[kanal];
  const b = /^bus\/(\d+)$/.exec(kanal); if (b) return `Bus ${b[1]}`;
  return null;
}
function zeichneBaender(cssFarben) {
  bg.clearRect(0, 0, 1920, 136);
  const reihe = Object.entries(z.pegel).map(([k, v]) => ({ name: kanalName(k), db: Math.max(Number(v?.l) || -90, Number(v?.r) || -90), spitze: Number(v?.spitze) }))
    .filter((x) => x.name && x.db > -60).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 8);
  if (!reihe.length) return;
  const breite = 1920 / reihe.length;
  reihe.forEach((x, i) => {
    const x0 = i * breite + 28, w = breite - 56, pegel = Math.min(1, Math.max(0, (x.db + 60) / 60));
    bg.fillStyle = cssFarben.line; bg.fillRect(x0, 74, w, 30);
    bg.fillStyle = x.db > -3 ? cssFarben.kill : (i % 2 ? cssFarben.b : cssFarben.a); bg.fillRect(x0, 74, w * pegel, 30);
    bg.fillStyle = cssFarben.text; bg.font = '500 30px system-ui, sans-serif'; bg.textBaseline = 'alphabetic'; bg.fillText(x.name, x0, 56);
  });
}

let zeileText = '';
function zeigeZeile(jetzt) {
  let t = '';
  if (z.ansage && jetzt - z.ansage.zeit < ZEILE_MS) t = z.ansage.text;
  else { const e = z.letzte[0]; if (e && typeof e.label === 'string' && jetzt - e.t < ZEILE_MS) t = e.label; }
  if (t !== zeileText) { zeileText = t; if (t) zeile.textContent = t; zeile.classList.toggle('an', !!t); }
}

const css = getComputedStyle(document.documentElement);
const farben = Object.fromEntries(['line', 'text', 'a', 'b', 'kill'].map((k) => [k, css.getPropertyValue(`--${k}`).trim()]));
let letzte = 0;
function bild(t) {
  requestAnimationFrame(bild);
  if (document.hidden || t - letzte < FRAME_MS - 1) return;   // 30 fps at most, nothing while hidden
  const dt = letzte ? t - letzte : FRAME_MS; letzte = t;
  const jetzt = Date.now();
  const akt = regie.tick(z, jetzt);
  if (akt) wechsle(akt);
  for (const s of [vorne, hinten]) { if (s) { try { s.szene.update(z, dt); } catch (e) { console.error('scene update', e); } } }
  zeigeZeile(jetzt); zeichneBaender(farben);
}
store.start();
requestAnimationFrame(bild);
