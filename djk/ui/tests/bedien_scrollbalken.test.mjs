// The ONE scrollbar of the page (bedien/scrollbalken.css) and the wheel for the dock rows (dock/blocks.js radSchiebtReihe).
// Andreas 2026-12-19, PRODUCTION view: "es ist mir sehr schwer gefallen die scrollbalken die die jeweilige ebene scrollen zu bewegen".
// Pins: thick, clear contrast, a hover state, one rule for Chrome (::-webkit-scrollbar) and Firefox (scrollbar-* in @supports not selector), no second rule that
// overrules it (Chrome ignores ::-webkit-scrollbar on an element that sets scrollbar-width or scrollbar-color), the dock mask leaves the bar free, the wheel moves a row.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (...t) => fs.readFileSync(path.join(PUBLIC, ...t), 'utf8');
const ohneKommentar = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const master = ohneKommentar(lies('bedien', 'scrollbalken.css'));
const theme = lies('bedien', 'theme.css');
const token = (css, name) => new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1].trim();

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const kontrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// imported before the first test: node ends a file whose registered tests are done while a later top-level import is still under way (seen under load)
installiere();
const { radSchiebtReihe, baueReihen, mk } = await import('../public/dock/blocks.js');
const { neuerDrehknopf } = await import('../public/dock/drehknopf.js');

test('the master scrollbar is at least 14 px thick, has a thumb with a minimum length, hover and drag states, and a corner', () => {
  const dicke = Number(/--sb-dicke:\s*(\d+)px/.exec(master)?.[1]);
  assert.ok(dicke >= 14, `--sb-dicke ${dicke}`);
  assert.match(master, /\*::-webkit-scrollbar \{ width: var\(--sb-dicke\); height: var\(--sb-dicke\); \}/);
  assert.match(master, /\*::-webkit-scrollbar-thumb \{[^}]*min-width: \d+px; min-height: \d+px/);
  const minLaenge = Number(/min-height: (\d+)px/.exec(master)[1]);
  assert.ok(minLaenge >= 32, `thumb minimum ${minLaenge}`);
  assert.match(master, /\*::-webkit-scrollbar-thumb:hover \{ background: var\(--sb-hover\)/);
  assert.match(master, /\*::-webkit-scrollbar-thumb:active \{ background: var\(--sb-zieh\)/);
  assert.match(master, /\*::-webkit-scrollbar-corner/);
});

test('the thumb has at least 3:1 against the track and against the panel of the dock; hover is lighter than the resting thumb', () => {
  const feld = theme.includes('--bg:') ? token(theme, '--bg') : null;
  const panel = token(theme, '--panel');
  const daumen = token(master, '--sb-daumen'), hover = token(master, '--sb-hover');
  assert.match(daumen, /^#[0-9a-f]{6}$/i); assert.match(hover, /^#[0-9a-f]{6}$/i);
  assert.equal(token(master, '--sb-feld'), 'var(--bg)');
  assert.ok(kontrast(daumen, feld) >= 3, `thumb on track ${kontrast(daumen, feld).toFixed(2)}`);
  assert.ok(kontrast(daumen, panel) >= 3, `thumb on panel ${kontrast(daumen, panel).toFixed(2)}`);
  assert.ok(kontrast(hover, feld) > kontrast(daumen, feld), 'hover is stronger');
});

test('Firefox: scrollbar-width and scrollbar-color exist in the master only inside @supports not selector(::-webkit-scrollbar)', () => {
  const m = /@supports not selector\(::-webkit-scrollbar\) \{([^}]*)\}/.exec(master);
  assert.ok(m, '@supports branch');
  assert.match(m[1], /scrollbar-width: auto/);
  assert.match(m[1], /scrollbar-color: var\(--sb-daumen\) var\(--sb-feld\)/);
  assert.doesNotMatch(master.replace(m[0], ''), /scrollbar-(width|color)/);
});

test('every page that loads the palette loads the scrollbar master straight after it', () => {
  const seiten = ['index.html', 'sende.html', 'einstellungen/index.html', 'cdj/index.html', 'sendung/display.html', 'sendung/index.html'];
  for (const s of seiten) {
    const html = lies(...s.split('/'));
    const m = /<link rel="stylesheet" href="((?:\.\.\/)?)bedien\/theme\.css">\s*\n\s*<link rel="stylesheet" href="\1bedien\/scrollbalken\.css">/.exec(html);
    assert.ok(m, `${s}: scrollbalken.css right after theme.css`);
  }
});

test('no other stylesheet sets scrollbar-width or scrollbar-color (Chrome would then ignore the master on that element); "none" hides, two named places keep their own', () => {
  const ausnahmen = new Set(['bedien/scrollbalken.css', 'tracker/tracker.css', 'loopdeck/loopdeck.css']);   // tracker: own grid view; loopdeck: 4 px rows of the loop deck (not PRODUCTION)
  const rest = [];
  const geh = (d) => { for (const e of fs.readdirSync(path.join(PUBLIC, d), { withFileTypes: true })) {
    const rel = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') geh(rel); } else if (e.name.endsWith('.css')) {
      for (const m of ohneKommentar(lies(rel)).matchAll(/scrollbar-(width|color):\s*([^;}]+)/g)) rest.push({ datei: rel, regel: m[0] });
    } } };
  geh('');
  const falsch = rest.filter((r) => !ausnahmen.has(r.datei) && !/scrollbar-width:\s*none/.test(r.regel));
  // style.css keeps the thin bar of the DJ FX column (a column that must not take room from its knobs); it is not a PRODUCTION container
  const ohneFx = falsch.filter((r) => !(r.datei === 'style.css' && r.regel === 'scrollbar-width: thin'));
  assert.deepEqual(ohneFx, [], 'a second scrollbar rule overrules the master');
  const prod = ohneKommentar(lies('production', 'production.css'));
  assert.doesNotMatch(prod, /scrollbar-color|scrollbar-width:\s*(thin|auto)/);
  assert.doesNotMatch(ohneKommentar(lies('dock', 'dock.css')), /scrollbar-(color|width)/);
});

test('the loop deck rows keep their own 4 px bar without the master border (a 3 px border would eat a 4 px bar)', () => {
  assert.match(lies('loopdeck', 'loopdeck.css'), /\.ld-spur \.zellen::-webkit-scrollbar-thumb, \.ld-szenenzeilen::-webkit-scrollbar-thumb \{[^}]*border: 0; min-height: 0; min-width: 0;/);
});

test('the dock row mask fades the cards at the right edge but leaves the scrollbar strip unmasked', () => {
  const css = ohneKommentar(lies('dock', 'dock.css'));
  const regel = /\.w-dock-geteilt \.w-dock-karten \{([^}]*)\}/.exec(css)?.[1];
  assert.ok(regel, 'rule');
  for (const p of ['-webkit-mask', 'mask']) {
    assert.match(regel, new RegExp(`${p}-image: linear-gradient\\(to right, #000 calc\\(100% - 48px\\), transparent\\), linear-gradient\\(#000, #000\\)`));
    assert.match(regel, new RegExp(`${p}-size: 100% calc\\(100% - var\\(--sb-dicke, 16px\\)\\), 100% var\\(--sb-dicke, 16px\\)`));
    assert.match(regel, new RegExp(`${p}-position: top, bottom`));
    assert.match(regel, new RegExp(`${p}-repeat: no-repeat`));
  }
});

test('the arrangement scrollbar strip is as high as the master bar (a 14 px box would cut a 16 px bar)', () => {
  const prod = ohneKommentar(lies('production', 'production.css'));
  assert.match(prod, /\.p-hleiste \{[^}]*height: var\(--sb-dicke, 16px\);/);
  assert.match(prod, /\.p-arr \{[^}]*grid-template-rows: [^;]*minmax\(0, 1fr\) var\(--sb-dicke, 16px\);/, 'and so is the grid row that holds it (a 14 px row let the strip stick out of the clipped box)');
});

test('README: the scrollbar has a row in the master table', () => {
  assert.match(lies('bedien', 'README.md'), /\| scrollbar \(every scrolling container of a page that loads `theme\.css`\) \| `scrollbalken\.css`/);
});

// ---- the wheel ----------------------------------------------------------------------------------------------------------------------------------
const reihe = (o = {}) => ({ scrollLeft: 0, scrollWidth: 2000, clientWidth: 500, ...o });
const rad = (o = {}) => { const e = { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, defaultPrevented: false, geprueft: 0, preventDefault() { this.defaultPrevented = true; this.geprueft++; }, ...o }; return e; };

test('wheel: a plain wheel over an overflowing row scrolls it sideways and takes the event', () => {
  const r = reihe(), e = rad();
  assert.equal(radSchiebtReihe(e, r), true);
  assert.equal(r.scrollLeft, 100);
  assert.equal(e.geprueft, 1);
  const hoch = rad({ deltaY: -40 }); r.scrollLeft = 300;
  radSchiebtReihe(hoch, r);
  assert.equal(r.scrollLeft, 260);
});

test('wheel: line mode (Firefox) is scaled to pixels', () => {
  const r = reihe();
  radSchiebtReihe(rad({ deltaY: 3, deltaMode: 1 }), r);
  assert.equal(r.scrollLeft, 3 * 40);
});

test('wheel: a knob or fader that took the wheel (defaultPrevented) leaves the row alone, so does Ctrl and a row that does not overflow', () => {
  let r = reihe();
  assert.equal(radSchiebtReihe(rad({ defaultPrevented: true }), r), false);
  assert.equal(radSchiebtReihe(rad({ ctrlKey: true }), r), false);
  assert.equal(r.scrollLeft, 0);
  r = reihe({ scrollWidth: 500 });
  const e = rad();
  assert.equal(radSchiebtReihe(e, r), false);
  assert.equal(e.geprueft, 0, 'the page scrolls on');
});

test('wheel: at the end of the row in the wheel direction the event goes on (the dock or page scrolls), the other direction still works', () => {
  const r = reihe({ scrollLeft: 1500 });   // the end: 2000 - 500
  const e = rad({ deltaY: 100 });
  assert.equal(radSchiebtReihe(e, r), false);
  assert.equal(e.geprueft, 0);
  assert.equal(radSchiebtReihe(rad({ deltaY: -100 }), r), true);
  assert.equal(r.scrollLeft, 1400);
  const anfang = reihe();
  assert.equal(radSchiebtReihe(rad({ deltaY: -100 }), anfang), false);
});

test('wheel: a sideways gesture (trackpad, |dx| > |dy|) is left to the browser, which scrolls sideways itself', () => {
  const r = reihe(), e = rad({ deltaX: 80, deltaY: 5 });
  assert.equal(radSchiebtReihe(e, r), false);
  assert.equal(r.scrollLeft, 0);
  assert.equal(e.geprueft, 0);
});

test('wheel: Shift+wheel moves the row whether the system reports it as deltaY or as deltaX', () => {
  let r = reihe();
  assert.equal(radSchiebtReihe(rad({ shiftKey: true, deltaY: 100 }), r), true);
  assert.equal(r.scrollLeft, 100);
  r = reihe();
  assert.equal(radSchiebtReihe(rad({ shiftKey: true, deltaY: 0, deltaX: 100 }), r), true);
  assert.equal(r.scrollLeft, 100);
});

test('wheel: baueReihen wires the row, its label and the gap between: each scrolls the card row; a knob that prevents the default first is respected', () => {
  const dock = mk('div', 'w-dock');
  const { reihen } = baueReihen(dock, [{ key: 'spuren', titel: 'TRACKS', w: 'dock-spuren' }], false);
  const karten = reihen.spuren, zeile = karten.parent;
  Object.assign(karten, { scrollLeft: 0, scrollWidth: 3000, clientWidth: 600 });
  const etikett = zeile.elemente[0];
  assert.ok(etikett.klassen.has('w-dock-etikett'));
  zeile.listeners.wheel[0](rad());   // one listener on the zeile covers the label, the cards and the gaps (a wheel from inside bubbles up to it)
  assert.equal(karten.scrollLeft, 100);
  zeile.listeners.wheel[0](rad({ defaultPrevented: true }));
  assert.equal(karten.scrollLeft, 100, 'a knob took it');
});

test('wheel: while the dock itself scrolls vertically a plain wheel is left to it (the way down to the next row), Shift+wheel still moves the row', () => {
  const dock = { scrollHeight: 700, clientHeight: 338 };   // 1366x768: the dock is 44vh high and holds three rows
  const r = reihe(), e = rad();
  assert.equal(radSchiebtReihe(e, r, dock), false);
  assert.equal(r.scrollLeft, 0);
  assert.equal(e.geprueft, 0, 'the dock scrolls on');
  const s = rad({ shiftKey: true });
  assert.equal(radSchiebtReihe(s, r, dock), true);
  assert.equal(r.scrollLeft, 100);
  assert.equal(radSchiebtReihe(rad(), r, { scrollHeight: 400, clientHeight: 400 }), true, 'a dock that fits (2560x1440) gives the plain wheel to the row');
  assert.equal(radSchiebtReihe(rad(), reihe(), { scrollHeight: 401, clientHeight: 400 }), true, 'one pixel of rounding is no overflow');
});

test('wheel: baueReihen hands the dock to the rule, so a vertically scrolling dock keeps its wheel', () => {
  const dock = mk('div', 'w-dock');
  const { reihen } = baueReihen(dock, [{ key: 'spuren', titel: 'TRACKS', w: 'dock-spuren' }], false);
  const karten = reihen.spuren, zeile = karten.parent;
  Object.assign(karten, { scrollLeft: 0, scrollWidth: 3000, clientWidth: 600 });
  Object.assign(dock, { scrollHeight: 700, clientHeight: 338 });
  zeile.listeners.wheel[0](rad());
  assert.equal(karten.scrollLeft, 0);
  zeile.listeners.wheel[0](rad({ shiftKey: true }));
  assert.equal(karten.scrollLeft, 100);
});

test('wheel: a REAL knob in the row takes the wheel before the row listener sees it (bubbling order), the bare card around it moves the row', () => {
  const dock = mk('div', 'w-dock');
  const { reihen } = baueReihen(dock, [{ key: 'spuren', titel: 'TRACKS', w: 'dock-spuren' }], false);
  const karten = reihen.spuren;
  Object.assign(karten, { scrollLeft: 0, scrollWidth: 3000, clientWidth: 600 });
  let wert = 0.5;
  const karte = mk('div', 'w-karte');
  const knopf = neuerDrehknopf({ w: 'karte-knopf', name: 'Size', titel: 'Size', lies: () => wert, setze: (v) => { wert = v; }, text: (v) => v.toFixed(2), vorgabe: 0.3 });
  knopf.frisch();
  karte.append(knopf); karten.append(karte);
  // the browser order: the target first, then every parent; one event object, whose preventDefault is real
  const bubble = (ziel, o) => { const ev = { deltaX: 0, deltaY: -100, deltaMode: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...o };
    for (let el = ziel; el; el = el.parent) for (const f of el.listeners?.wheel ?? []) f(ev);
    return ev; };
  const ev = bubble(knopf, {});
  assert.equal(ev.defaultPrevented, true, 'the knob took the wheel');
  assert.equal(karten.scrollLeft, 0, 'the row did not move');
  assert.ok(wert > 0.5, 'the knob turned');
  const leer = bubble(karte, { deltaY: 100 });
  assert.equal(leer.defaultPrevented, true);
  assert.equal(karten.scrollLeft, 100, 'a wheel over the bare card moves the row');
});

test('the two wave editor pages do not load the palette (their own --bg and no --a), so they are the named exception and keep the browser scrollbar', () => {
  for (const s of ['index.html', 'spektral.html']) {
    const html = lies('wave-editor', s);
    assert.doesNotMatch(html, /bedien\/theme\.css/, `${s}: with theme.css it would have to load the master too`);
    assert.doesNotMatch(html, /scrollbalken\.css/);
  }
  assert.doesNotMatch(lies('wave-editor', 'spektral.css'), /--a:/, 'the master drags in --a: add the master only together with that token');
  const readme = lies('bedien', 'README.md');
  assert.match(readme, /wave-editor\/index\.html/);
  for (const n of ['.fxmitte', 'tracker/tracker.css', 'loopdeck/loopdeck.css']) assert.ok(readme.includes(n), `README names the exception ${n}`);
});
