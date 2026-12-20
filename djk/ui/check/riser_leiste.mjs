// Browser check of the RISER bar of a loop deck (riser sampler plan task 8): real page, real CSS and real view.js / riser.js on a test instance
// (check/stack.mjs), headless Chrome at 1920 x 1080 and 1366 x 768. The loop deck stand and the riser routes are answered by a stand-in inside the page
// (the test stack holds no loop deck and no riser pads), so the bar, its layout and its writes can be seen and measured; nothing reaches a live studio.
//   node check/riser_leiste.mjs [--instanz i] [--ausgabe <folder>]      writes riser-1920.png, riser-1366.png and prints OK / FEHL lines
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { starteStapel } from './stack.mjs';
import { starteBrowser } from './cdp.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({ options: { instanz: { type: 'string', default: 'i' }, ausgabe: { type: 'string' }, halten: { type: 'boolean' } } });
if (!/^[a-i]$/.test(opt.instanz)) throw new Error('the stack (leitstand) allows instances a to i');
process.env.CYPHERDJ_TEST_INSTANZ = opt.instanz;
const ORDNER = opt.ausgabe ? path.resolve(opt.ausgabe) : path.join(HIER, 'ergebnisse', `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}-riser-leiste`);
fs.mkdirSync(ORDNER, { recursive: true });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
let fehl = 0;
const notiere = (k, ok, text) => { if (!ok) fehl++; process.stdout.write(`${ok ? 'OK  ' : 'FEHL'} ${k}: ${text}\n`); };

// the stand-in of the page: a loop deck 1 in riser layout (pads 1 to 16 as cells of tracks 1 and 2, their risers in tracks 3 and 4)
const ATTRAPPE = `(() => {
  const sha = (n) => String(n).padStart(2, '0').repeat(32);
  const zelle = (n, name, art) => ({ id: 'z' + n, name, farbe: n % 16, art, sha256: sha(n), beats: 2, bpm: 128, gain_db: 0, frames: 48000 });
  const woerter = ['hello', 'good', 'night', 'again', 'we', 'rise', 'higher', 'now', 'fire', 'water', 'earth', 'air', 'one', 'two', 'three', 'go'];
  const spur = (nr) => ({ spur_id: 's' + nr, nr, name: 'L1.' + nr, fader_db: -3, mute: false, filter: 0, send: {}, eq: {}, kill: {}, fx: {}, effekt: null, lauf: { zelle: null },
    zellen: Array.from({ length: 8 }, (_, i) => {
      const p = nr <= 2 ? (nr - 1) * 8 + i + 1 : (nr - 3) * 8 + i + 1;
      return nr <= 2 ? zelle(p, woerter[p - 1], 'einmal') : zelle(p + 20, woerter[p - 1] + ' riser', 'einmal');
    }) });
  let einst = { art: 'verb', menge: 0.5, charakter: 'voll', bewegung: false, raster: '1/16', gefuehl: 'gerade', mix: 0.7 };
  const lagen = ['bereit', 'bereit', 'rendert', 'bereit', 'veraltet', 'bereit', 'fehler', 'bereit', 'bereit', 'keiner', 'bereit', 'rendert', 'bereit', 'bereit', 'veraltet', 'bereit'];
  const text = () => ({ menge: einst.art === 'verb' ? (0.5 + 4.5 * einst.menge ** 1.3).toFixed(2) + ' s' : Math.round(2 + 12 * einst.menge) + ' \\u00d7 ' + einst.raster });
  window.__rufe = [];
  const echt = window.fetch.bind(window);
  const antwort = (j, code = 200) => Promise.resolve(new Response(JSON.stringify(j), { status: code, headers: { 'content-type': 'application/json' } }));
  window.fetch = (u, o) => {
    const url = String(u), body = o?.body ? JSON.parse(o.body) : null;
    if (url === '/lage') return echt(u, o).then(async (r) => { const j = await r.json(); j.plaetze = [{ typ: 'loops', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]; return antwort(j); });
    if (url.startsWith('/loopdeck/stand')) return antwort({ ok: true, beat: 0, bpm: 128, decks: { 1: { gruppe_id: 'g1', platz: 1, raster: 'takt', spuren: [1, 2, 3, 4].map(spur) }, 2: null } });
    if (url.startsWith('/riser/stand')) return antwort({ ok: true, einstellung: einst, text: text(), farbe: [124, 124, 64], rendert: 2, fehler: [{ pad: 7, grund: 'render_fehler' }],
      pads: lagen.map((l, i) => ({ pad: i + 1, name: woerter[i], riser: l, laenge_s: l === 'bereit' ? 2.33 : null, laenge_beats: null })) });
    if (url === '/riser/einstellen') { window.__rufe.push(['einstellen', body]); const { deck, ...t } = body; einst = { ...einst, ...t }; return antwort({ ok: true, einstellung: einst, rendert: 1 }); }
    if (url === '/riser/spielen') { window.__rufe.push(['spielen', body]); return antwort({ ok: true, riser: 'voll' }); }
    return echt(u, o);
  };
})();`;

const s = await starteStapel(ORDNER, opt.instanz, {}, {});
const b = await starteBrowser({ breite: 1920, hoehe: 1080 });
const w = (x) => b.werte(x);
const gross = async (breite, hoehe) => { await b.sende('Emulation.setDeviceMetricsOverride', { width: breite, height: hoehe, deviceScaleFactor: 1, mobile: false }); await warte(600); };
const mass = () => w(`(() => {
  const r = (q) => { const e = document.querySelector(q.startsWith('.loopdeck') ? q : '.loopdeck[data-deck="1"] ' + q); if (!e) return null; const x = e.getBoundingClientRect(); return { x: Math.round(x.x), y: Math.round(x.y), w: Math.round(x.width), h: Math.round(x.height) }; };
  const deck = document.querySelector('.loopdeck[data-deck="1"]'), leiste = deck.querySelector('.rs-leiste');
  return { deck: r('.loopdeck[data-deck="1"]'), leiste: r('.rs-leiste'), pads: r('.rs-pads'), steuer: r('.rs-steuer'), zelle: r('.ld-spur .zelle'), spur: r('.ld-spur'),
    seitenBreite: document.documentElement.scrollWidth, fenster: innerWidth, versteckt: leiste.hidden,
    ueberlauf: [...leiste.querySelectorAll('*')].filter((e) => { const x = e.getBoundingClientRect(), l = leiste.getBoundingClientRect(); return x.width > 0 && (x.right > l.right + 1 || x.left < l.left - 1); }).map((e) => e.className) };
})()`);
try {
  await b.sende('Page.addScriptToEvaluateOnNewDocument', { source: ATTRAPPE });
  await b.oeffne(s.url);
  for (let i = 0; i < 60 && !(await w(`!!document.querySelector('.loopdeck[data-deck="1"] .rs-leiste:not([hidden])')`)); i++) await warte(100);
  await warte(300);
  const da = await w(`!!document.querySelector('.loopdeck[data-deck="1"] .rs-leiste:not([hidden])')`);
  notiere('bar', da, 'the RISER bar shows on a deck that answers pads');
  if (opt.halten) { process.stdout.write(`URL ${s.url}\n`); await warte(600_000); }
  if (da) {
    const m = await mass();
    notiere('layout-1920', m.ueberlauf.length === 0 && m.seitenBreite <= m.fenster, `deck ${JSON.stringify(m.deck)} bar ${JSON.stringify(m.leiste)} overflow ${JSON.stringify(m.ueberlauf)} page ${m.seitenBreite}/${m.fenster}`);
    notiere('cells', m.zelle !== null && m.zelle.h >= 14, `a cell is ${m.zelle?.h} px high with the bar shown`);
    const farbe = await w(`getComputedStyle(document.querySelector('.loopdeck[data-deck="1"] .rs-titel')).color`);
    notiere('colour', farbe === 'rgb(249, 249, 129)', `title colour ${farbe} (box family [124,124,64] scaled to 0..255)`);
    const pads = await w(`[...document.querySelectorAll('.loopdeck[data-deck="1"] .rs-pad')].map((p) => p.dataset.riser + (p.disabled ? '!' : ''))`);
    notiere('pads', pads.length === 16 && pads[2] === 'rendert' && pads[4] === 'veraltet' && pads[6] === 'fehler' && pads[9] === 'keiner' && pads[0] === 'bereit', pads.join(' '));
    const zellen = await w(`['3','5','7'].map((z) => document.querySelectorAll('.loopdeck[data-deck="1"] .ld-spur')[0].querySelector('.zelle[data-zelle="' + z + '"]').dataset.riser).concat([document.querySelectorAll('.loopdeck[data-deck="1"] .ld-spur')[1].querySelector('.zelle[data-zelle="8"]').dataset.riser])`);
    notiere('cell states', zellen.join() === 'rendert,veraltet,fehler,bereit', `word cells of pads 3, 5, 7 and 16: ${zellen.join(' ')}`);
    notiere('counter', (await w(`document.querySelector('.loopdeck[data-deck="1"] .rs-zaehler').textContent`)) === 'rendering 2, 1 failed', await w(`document.querySelector('.loopdeck[data-deck="1"] .rs-zaehler').textContent`));
    await b.bild(path.join(ORDNER, 'riser-1920.png'));
    // the controls write the changed key only
    const rufe = async () => w('window.__rufe.splice(0)');
    await w(`(() => { const a = document.querySelector('.loopdeck[data-deck="1"] .rs-art'); a.value = 'echo'; a.dispatchEvent(new Event('change', { bubbles: true })); })()`); await warte(300);
    let r = await rufe();
    notiere('kind', JSON.stringify(r) === '[["einstellen",{"deck":1,"art":"echo"}]]', JSON.stringify(r));
    notiere('motion label', (await w(`document.querySelector('.loopdeck[data-deck="1"] .rs-bewegung').textContent`)) === 'Ping-pong' && (await w(`document.querySelector('.loopdeck[data-deck="1"] .rs-raster').disabled`)) === false, 'Ping-pong on a Reverse Echo, grid enabled');
    await b.klick('.loopdeck[data-deck="1"] .rs-bewegung'); await warte(300); r = await rufe();
    notiere('motion', JSON.stringify(r) === '[["einstellen",{"deck":1,"bewegung":true}]]', JSON.stringify(r));
    await b.ziehe('.loopdeck[data-deck="1"] .rs-steuer .rs-knopf', 0, -40, 6); await warte(400); r = await rufe();
    const nurMenge = r.length > 0 && r.every(([k, body]) => k === 'einstellen' && Object.keys(body).sort().join() === 'deck,menge');
    notiere('amount knob', nurMenge, `${r.length} writes, last ${JSON.stringify(r.at(-1))}; text ${await w(`document.querySelector('.loopdeck[data-deck="1"] .rs-steuer .rs-wert').textContent`)}`);
    await b.klick('.loopdeck[data-deck="1"] .rs-pad[data-pad="4"]'); await warte(300); r = await rufe();
    notiere('pad', JSON.stringify(r) === '[["spielen",{"deck":1,"pad":4}]]', JSON.stringify(r));
    await b.bild(path.join(ORDNER, 'riser-1920-echo.png'));
    // 1366 px: only not broken
    await gross(1366, 768);
    const m2 = await mass();
    notiere('layout-1366', !m2.versteckt && m2.ueberlauf.length === 0 && m2.seitenBreite <= m2.fenster, `deck ${JSON.stringify(m2.deck)} bar ${JSON.stringify(m2.leiste)} overflow ${JSON.stringify(m2.ueberlauf)} page ${m2.seitenBreite}/${m2.fenster}`);
    await b.bild(path.join(ORDNER, 'riser-1366.png'));
    await gross(1920, 1080);
    // a refusal hides the bar and the deck stays
    await w(`(() => { const f = window.fetch; window.fetch = (u, o) => String(u).startsWith('/riser/stand') ? Promise.resolve(new Response('{"ok":false,"grund":"kein_riser"}', { status: 409 })) : f(u, o); })()`);
    await w(`import('/loopdeck/view.js').then((m) => m.loopdeckEreignis('riser', { deck: 1, rendert: 0 }))`); await warte(500);
    notiere('refusal', (await w(`document.querySelector('.loopdeck[data-deck="1"] .rs-leiste').hidden`)) === true && (await w(`document.querySelectorAll('.loopdeck[data-deck="1"] .ld-spur .zelle').length`)) > 0
      && (await w(`document.querySelectorAll('.zelle[data-riser]').length`)) === 0, 'bar hidden, no cell marked, deck cells still there');
  }
  const fehler = b.konsole.filter((k) => ['error', 'exception'].includes(k.typ) && !/Failed to load resource|ERR_|404/.test(k.text));
  notiere('console', fehler.length === 0, fehler.length === 0 ? 'no errors' : JSON.stringify(fehler.slice(0, 3)));
} finally { await b.zu(); await s.stoppe(); }
process.exit(fehl ? 1 : 0);
