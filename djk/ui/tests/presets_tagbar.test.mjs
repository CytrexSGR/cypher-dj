// The tag bar of the preset panel (public/presets.js): order, what stays while it is folded, the key that unfolds it.
// No browser: the measuring half runs against a fake root that answers a layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { panelHtml, PresetPanel, tagsNachHaeufigkeit, tagsSichtbar } from '../public/presets.js';
import { bauePresetsAbschnitt } from '../public/browser/sektion_presets.js';
import { element } from './support/dom_mock.mjs';

const p = (slug, geraet, tags, name = slug) => ({ herkunft: 'werk', geraet, slug, name, tags, beschreibung: null });
const LISTE = [
  p('a', 'komp', ['bus', 'warm']), p('b', 'komp', ['bus', 'drums']), p('c', 'komp', ['bus', 'warm']),
  p('d', 'eq', ['air'], 'sparkle d'), p('e', 'eq', ['warm', 'air'], 'sparkle e'), p('f', 'eq', ['zap']),
];
const LEER = { q: '', tag: '', geraet: '', herkunft: '' };
const namen = (l) => l.map((x) => `${x.tag}:${x.anzahl}`);

test('tags: most frequent of the filtered list first, then the alphabet; the chosen tag is not counted against the others', () => {
  assert.deepEqual(namen(tagsNachHaeufigkeit(LISTE, LEER)), ['bus:3', 'warm:3', 'air:2', 'drums:1', 'zap:1']);
  // a search narrows the counts; the words that no listed preset carries stay, at the end
  assert.deepEqual(namen(tagsNachHaeufigkeit(LISTE, { ...LEER, q: 'sparkle' })), ['air:2', 'warm:1', 'bus:0', 'drums:0', 'zap:0']);
  // picking a tag does not reshuffle the bar
  assert.deepEqual(namen(tagsNachHaeufigkeit(LISTE, { ...LEER, tag: 'zap' })), namen(tagsNachHaeufigkeit(LISTE, LEER)));
  // the device filter decides which tags exist, as before
  assert.deepEqual(namen(tagsNachHaeufigkeit(LISTE, { ...LEER, geraet: 'komp' })), ['bus:3', 'warm:2', 'drums:1']);
});

const chip = (breite, anzahl = 1, fest = false) => ({ breite, zaehlt: anzahl > 0, fest });
const MASS = { breite: 100, luecke: 4, zeilen: 3, taste: 60 };

test('folded bar: what wraps into the rows together with the key; a chosen tag stays; tags without a preset in the list go first', () => {
  const zeigt = (chips, mass = MASS) => tagsSichtbar(chips, mass).map((x) => (x ? 1 : 0)).join('');
  // 48 + 4 + 48 = 100: two a row. Three rows with the key (60) alone in the third: four chips.
  assert.equal(zeigt(Array.from({ length: 10 }, () => chip(48))), '1111000000');
  // a narrow key shares the third row with one chip
  assert.equal(zeigt(Array.from({ length: 10 }, () => chip(48)), { ...MASS, taste: 40 }), '1111100000');
  // the chosen one is rare (at the end): it takes the place of the last frequent one
  assert.equal(zeigt([...Array.from({ length: 9 }, () => chip(48)), chip(48, 1, true)]), '1110000001');
  // chosen and without any preset in the list: still there
  assert.equal(zeigt([...Array.from({ length: 9 }, () => chip(48)), chip(48, 0, true)]), '1110000001');
  // everything fits: nothing is folded away, so no key is needed
  assert.equal(zeigt([chip(48), chip(48), chip(48, 0)]), '111');
  // too many to fit: the ones without a preset are not shown even where there is room
  assert.equal(zeigt([chip(48), chip(48, 0), chip(48, 0), chip(48, 0), chip(48, 0), chip(48, 0), chip(48, 0)]), '1000000');
});

const zustand = (extra = {}) => ({ liste: LISTE, geraete: [], filter: { ...LEER }, ...extra });
const leisteVon = (h) => /<div class="preset-tagleiste[^>]*>(?:<div class="preset-tagkasten">[\s\S]*?<\/div>)?[\s\S]*?<\/div>/.exec(h)[0];

test('bar html: a labelled group in frequency order with the unfolding key behind the chips', () => {
  const zu = leisteVon(panelHtml(zustand()));
  assert.match(zu, /^<div class="preset-tagleiste" role="group" aria-label="Tags">/);
  assert.deepEqual([...zu.matchAll(/data-preset-tag="([^"]+)" data-preset-n="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`), ['bus:3', 'warm:3', 'air:2', 'drums:1', 'zap:1']);
  assert.match(zu, /<\/button><\/div><button type="button" data-preset-aktion="tags-mehr" class="preset-tags-mehr tb tb-klein" aria-expanded="false"[^>]*>5 more tags <span aria-hidden="true">▾<\/span><\/button><\/div>$/,
    'the key stands behind the chip box, not inside it: it covers no chip');
  const auf = leisteVon(panelHtml(zustand({ merker: { tagsOffen: true } })));
  assert.match(auf, /^<div class="preset-tagleiste offen"/);
  assert.match(auf, /aria-expanded="true"[^>]*>Fewer tags <span aria-hidden="true">▴<\/span>/);
  assert.match(panelHtml(zustand({ liste: [] })), /<div class="preset-tagleiste" role="group" aria-label="Tags"><\/div>/, 'no tags: an empty bar, which the style hides');
});

// A root that answers the queries of the panel with elements carrying a layout: chips 48 x 18 (two a row in the unfolded box), the key 60,
// the bar as wide as the panel, starting OBEN px under the panel's upper edge (as in the dock). Unfolded, the chips stand in a box of KASTEN px
// that scrolls; folded, that box has no box of its own (display: contents). focus() on a hidden key does nothing, as in a browser.
const REIHE = 22, KASTEN = 84, OBEN = 72;
function messbareWurzel(breite = 100, hoehe = 1000) {
  const hoerer = {};
  const w = { innerHTML: '', clientWidth: breite, clientHeight: hoehe, clientTop: 0, scrollTop: 0, fokus: [],
    addEventListener(art, f) { (hoerer[art] ??= []).push(f); }, feuere(art, ev) { for (const f of hoerer[art] ?? []) f(ev); },
    getBoundingClientRect: () => ({ top: 0, bottom: w.clientHeight }) };
  const suche = { value: '', setSelectionRange() {}, focus() { w.fokus.push('search'); } };
  let alt = null, leiste = null;
  const baue = () => {
    const offen = /class="preset-tagleiste offen"/.test(w.innerHTML);
    let oben = 0;
    const kasten = { style: {}, classList: { contains: (k) => k === 'preset-tagkasten' } };
    const chips = [...w.innerHTML.matchAll(/data-preset-tag="([^"]+)" data-preset-n="(\d+)" class="chip chip-klein( an)?"/g)].map(([, tag, n, an]) => {
      const c = { hidden: false, dataset: { presetTag: tag, presetN: n }, classList: { contains: (k) => k === 'an' && !!an },
        getBoundingClientRect() {
          const top = OBEN - w.scrollTop + 3 + Math.floor(chips.filter((x) => !x.hidden).indexOf(c) / 2) * REIHE - kasten.scrollTop;
          return { width: 48, height: 18, top, bottom: top + 18 };
        },
        focus() { if (!c.hidden) w.fokus.push(tag); } };
      return c;
    });
    const inhalt = () => Math.ceil(chips.filter((x) => !x.hidden).length / 2) * REIHE + 2;
    Object.defineProperties(kasten, {
      clientHeight: { get: () => (offen && w.clientWidth ? Math.min(inhalt(), parseFloat(kasten.style.maxHeight) || KASTEN) : 0) },
      scrollTop: { get: () => oben, set: (v) => { oben = offen ? Math.max(0, Math.min(v, inhalt() - kasten.clientHeight)) : 0; } },
    });
    kasten.getBoundingClientRect = () => ({ top: OBEN - w.scrollTop, bottom: OBEN - w.scrollTop + kasten.clientHeight, height: kasten.clientHeight });
    kasten.querySelector = () => chips.find((c) => c.classList.contains('an')) ?? null;
    const taste = !w.innerHTML.includes('data-preset-aktion="tags-mehr"') ? null : { hidden: false, innerHTML: '', dataset: { presetAktion: 'tags-mehr' },
      getBoundingClientRect() { const top = OBEN - w.scrollTop + (offen ? kasten.clientHeight + 4 : 2 * REIHE); return { width: 60, height: 18, top, bottom: top + 18 }; },
      focus() { if (!taste.hidden) w.fokus.push('tags-mehr'); } };
    return { chips, taste, kasten, get clientWidth() { return w.clientWidth; }, getBoundingClientRect: () => ({ top: OBEN - w.scrollTop }),
      querySelector: (s) => (s === '.preset-tagkasten' ? (chips.length ? kasten : null) : taste), querySelectorAll: () => chips };
  };
  w.querySelector = (s) => {
    if (s === '[data-preset-feld="q"]') return suche;
    if (s !== '.preset-tagleiste' && s !== '.preset-tagkasten') return null;
    if (alt !== w.innerHTML) { alt = w.innerHTML; leiste = baue(); }
    return s === '.preset-tagleiste' ? leiste : leiste.querySelector(s);
  };
  // every redraw brings new elements, also one that writes the same text again
  let html = '';
  Object.defineProperty(w, 'innerHTML', { get: () => html, set: (v) => { html = v; alt = null; } });
  return w;
}
const viele = Array.from({ length: 12 }, (_, i) => p(`n${i}`, 'komp', [`t${String(i).padStart(2, '0')}`]));
const gezeigt = (w) => w.querySelector('.preset-tagleiste').chips.filter((c) => !c.hidden).map((c) => c.dataset.presetTag);
const taste = (w) => w.querySelector('.preset-tagleiste').taste;
const klick = (dataset, detail = 1) => ({ detail, target: { closest: (s) => (s === '[data-preset-aktion]' ? { disabled: false, dataset } : null) } });

test('panel: the folded bar hides by measure and counts what it hides; unfolding survives redraws and filter changes', () => {
  const w = messbareWurzel();
  const panel = new PresetPanel(w);
  panel.z.liste = viele;
  panel.zeige();
  assert.deepEqual(gezeigt(w), ['t00', 't01', 't02', 't03']);
  assert.equal(taste(w).hidden, false);
  assert.equal(taste(w).innerHTML, '8 more tags <span aria-hidden="true">▾</span>');
  panel.setzeFilter({ tag: 't11' });
  assert.deepEqual(gezeigt(w), ['t00', 't01', 't02', 't11'], 'the chosen tag stays visible');
  panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
  assert.equal(gezeigt(w).length, 12);
  assert.match(w.innerHTML, /aria-expanded="true"/);
  panel.setzeFilter({ q: 'n1' });
  assert.equal(gezeigt(w).length, 12, 'still unfolded after a redraw');
  panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
  assert.match(w.innerHTML, /aria-expanded="false"/);
  // a list whose tags all fit needs no key, folded or not
  panel.setzeFilter({ q: '', tag: '' });
  panel.z.liste = viele.slice(0, 3);
  panel.zeige();
  assert.equal(taste(w).hidden, true);
  assert.equal(gezeigt(w).length, 3);
});

test('panel: a shared memory keeps the bar unfolded in a panel that is built anew; a bar without a width is left alone', () => {
  const merker = { tagsOffen: false };
  const erstes = new PresetPanel(messbareWurzel(), { merker });
  erstes.z.liste = viele;
  erstes.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
  const w = messbareWurzel();
  const zweites = new PresetPanel(w, { merker });
  zweites.z.liste = viele;
  zweites.zeige();
  assert.match(w.innerHTML, /aria-expanded="true"/);
  const eigenes = messbareWurzel(), fremd = new PresetPanel(eigenes);
  fremd.z.liste = viele;
  fremd.zeige();
  assert.match(eigenes.innerHTML, /aria-expanded="false"/, 'negative control: a panel with its own memory starts folded');
  const versteckt = messbareWurzel(0);
  const drittes = new PresetPanel(versteckt);
  drittes.z.liste = viele;
  drittes.zeige();
  assert.equal(gezeigt(versteckt).length, 12);
  versteckt.clientWidth = 100;
  drittes.kuerzeTags();
  assert.equal(gezeigt(versteckt).length, 4, 'shown later: the next fit folds it');
});

test('panel: a key pressed by keyboard keeps the focus across the redraw, a mouse click moves no focus', () => {
  const w = messbareWurzel();
  const panel = new PresetPanel(w);
  panel.z.liste = viele;
  panel.zeige();
  panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }, 1));
  panel.ereignis('click', klick({ presetAktion: 'tag', presetTag: 't05' }, 1));
  assert.deepEqual(w.fokus, []);
  panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }, 0));
  panel.ereignis('click', klick({ presetAktion: 'tag', presetTag: 't01' }, 0));
  assert.deepEqual(w.fokus, ['tags-mehr', 't01']);
});

// 40 tags, 20 rows of two in the unfolded box: t00 is in row 1, t38 in row 20
const lang = Array.from({ length: 40 }, (_, i) => p(`n${i}`, 'komp', [`t${String(i).padStart(2, '0')}`]));
const kasten = (w) => w.querySelector('.preset-tagkasten');
const chipVon = (w, tag) => w.querySelector('.preset-tagleiste').chips.find((c) => c.dataset.presetTag === tag);
const imKasten = (w, tag) => {
  const k = kasten(w).getBoundingClientRect(), c = chipVon(w, tag).getBoundingClientRect();
  return c.top >= k.top && c.bottom <= k.bottom;
};
const offenesPanel = (w = messbareWurzel(), host = {}) => {
  const panel = new PresetPanel(w, host);
  panel.z.liste = lang;
  panel.zeige();
  panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
  return panel;
};

test('unfolded: the scroll position survives every redraw, also the one a click on a tag further down makes', () => {
  const w = messbareWurzel(), panel = offenesPanel(w);
  kasten(w).scrollTop = 200;
  panel.ereignis('click', klick({ presetAktion: 'tag', presetTag: 't20' }));
  assert.equal(kasten(w).scrollTop, 200);
  assert.ok(imKasten(w, 't20'), 'the chosen tag is in sight');
  panel.zeige();
  assert.equal(kasten(w).scrollTop, 200, 'a redraw for any other reason');
  // the hand scrolls away from the chosen tag: a redraw leaves the box where it is
  kasten(w).scrollTop = 40;
  panel.zeige();
  assert.equal(kasten(w).scrollTop, 40);
});

test('unfolded: a newly chosen tag is brought into sight, and so is the chosen one when the box opens', () => {
  const w = messbareWurzel(), panel = offenesPanel(w);
  panel.setzeFilter({ tag: 't38' });
  assert.ok(kasten(w).scrollTop > 0);
  assert.ok(imKasten(w, 't38'));
  panel.setzeFilter({ tag: 't01' });
  assert.ok(imKasten(w, 't01'), 'upwards too');
  panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
  panel.setzeFilter({ tag: 't38' });
  panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
  assert.ok(imKasten(w, 't38'));
});

test('unfolded: a panel built anew takes over the scroll position, also one reached after the last redraw', () => {
  const merker = { tagsOffen: false };
  const w = messbareWurzel(), erstes = offenesPanel(w, { merker });
  erstes.binde();
  kasten(w).scrollTop = 120;
  w.feuere('scroll', { target: kasten(w) });
  const neu = messbareWurzel(), zweites = new PresetPanel(neu, { merker });
  zweites.z.liste = lang;
  zweites.zeige();
  assert.equal(kasten(neu).scrollTop, 120);
});

test('keyboard: letting a rare chosen tag go puts the focus on the fold key, a tag still shown keeps it', () => {
  const w = messbareWurzel();
  const panel = new PresetPanel(w);
  panel.z.liste = viele;
  panel.setzeFilter({ tag: 't11' });
  panel.ereignis('click', klick({ presetAktion: 'tag', presetTag: 't11' }, 0));
  assert.equal(chipVon(w, 't11').hidden, true, 'it went behind the key');
  assert.deepEqual(w.fokus, ['tags-mehr']);
  panel.setzeFilter({ tag: 't00' });
  panel.ereignis('click', klick({ presetAktion: 'tag', presetTag: 't00' }, 0));
  assert.deepEqual(w.fokus, ['tags-mehr', 't00']);
  // a search without a hit: the bar holds the chosen tag alone, and when that one goes the search field takes the focus
  panel.setzeFilter({ q: 'nothing like this', tag: 't11' });
  panel.ereignis('click', klick({ presetAktion: 'tag', presetTag: 't11' }, 0));
  assert.deepEqual(w.fokus, ['tags-mehr', 't00', 'search']);
});

test('a search without a hit leaves no lone key: the bar is empty, or holds the chosen tag alone', () => {
  const ohne = { ...LEER, q: 'nothing like this' };
  for (const offen of [false, true]) {
    const merker = { tagsOffen: offen };
    assert.equal(leisteVon(panelHtml(zustand({ filter: ohne, merker }))), '<div class="preset-tagleiste" role="group" aria-label="Tags"></div>');
    const gewaehlt = leisteVon(panelHtml(zustand({ filter: { ...ohne, tag: 'zap' }, merker })));
    assert.deepEqual([...gewaehlt.matchAll(/data-preset-tag="([^"]+)"/g)].map((m) => m[1]), ['zap']);
    assert.doesNotMatch(gewaehlt, /tags-mehr/);
  }
});

test('a low panel gets as many rows as show without scrolling; unfolded, the box fits and the key is brought into the panel', () => {
  const hoch = messbareWurzel(200, 1000), flach = messbareWurzel(200, OBEN + 25);
  for (const w of [hoch, flach]) { const panel = new PresetPanel(w); panel.z.liste = viele; panel.zeige(); }
  assert.equal(gezeigt(hoch).length, 8, 'three rows');
  assert.equal(gezeigt(flach).length, 2, 'one row, the key in it');
  assert.equal(taste(flach).innerHTML, '10 more tags <span aria-hidden="true">▾</span>');
  const w = messbareWurzel(100, 97), panel = offenesPanel(w);
  assert.ok(taste(w).getBoundingClientRect().bottom <= w.clientHeight, 'the key that folds it shows');
  assert.ok(w.querySelector('.preset-tagleiste').getBoundingClientRect().top >= 0, 'and the top of the box');
  assert.ok(kasten(w).clientHeight + 4 + 18 <= w.clientHeight);
  panel.zeige();
  assert.ok(taste(w).getBoundingClientRect().bottom <= w.clientHeight);
});

test('the width watcher fits the bar again when the panel gets another width or height', () => {
  const alt = [globalThis.ResizeObserver, globalThis.requestAnimationFrame];
  let melde = null, beobachtet = null;
  globalThis.ResizeObserver = class { constructor(f) { melde = f; } observe(el) { beobachtet = el; } };
  globalThis.requestAnimationFrame = (f) => f();
  try {
    const w = messbareWurzel(100);
    const panel = new PresetPanel(w).binde();
    panel.z.liste = viele;
    panel.zeige();
    assert.equal(beobachtet, w);
    assert.equal(gezeigt(w).length, 4);
    w.clientWidth = 200;
    melde();
    assert.equal(gezeigt(w).length, 8);
    w.clientHeight = OBEN + 25;
    melde();
    assert.equal(gezeigt(w).length, 2);
    // hidden and shown again, unfolded: the box stands where it stood
    const u = messbareWurzel(100), offen = offenesPanel(u).binde();
    kasten(u).scrollTop = 200;
    u.feuere('scroll', { target: kasten(u) });
    u.clientWidth = 0;
    melde();
    kasten(u).scrollTop = 0;   // a browser may drop the position of a box that was not shown
    u.clientWidth = 100;
    melde();
    assert.equal(kasten(u).scrollTop, 200);
    assert.equal(offen.z.merker.tagsOffen, true);
  } finally { [globalThis.ResizeObserver, globalThis.requestAnimationFrame] = alt; }
});

// A browser loses the scroll position of a box that was not shown: it clamps it (browser column, the box is wider for a moment) and says
// so with a scroll event, or it drops it and the next redraw (the dock tab loads its list again) comes before the size watcher.
test('unfolded: closed and shown again, the box stands where it stood, whatever the browser did to it in between', () => {
  const alt = [globalThis.ResizeObserver, globalThis.requestAnimationFrame];
  let melde = null;
  globalThis.ResizeObserver = class { constructor(f) { melde = f; } observe() {} };
  globalThis.requestAnimationFrame = (f) => f();
  try {
    for (const [fall, zurueck] of [
      ['clamped, scroll event first', (w) => { kasten(w).scrollTop = 120; w.feuere('scroll', { target: kasten(w) }); }],
      ['dropped, redraw first', (w, panel) => { kasten(w).scrollTop = 0; panel.zeige(); }],
    ]) {
      const w = messbareWurzel(), panel = offenesPanel(w).binde();
      kasten(w).scrollTop = 200;
      w.feuere('scroll', { target: kasten(w) });
      w.clientWidth = 0;
      melde();
      w.clientWidth = 100;
      zurueck(w, panel);
      melde();
      assert.equal(kasten(w).scrollTop, 200, fall);
      // once it is fitted again, the hand's scrolling counts as before
      kasten(w).scrollTop = 60;
      w.feuere('scroll', { target: kasten(w) });
      panel.zeige();
      assert.equal(kasten(w).scrollTop, 60, fall);
    }
  } finally { [globalThis.ResizeObserver, globalThis.requestAnimationFrame] = alt; }
});

test('unfolded: a search or another filter starts the box at the top, where the matching words are; the chosen tag stays in sight', () => {
  const w = messbareWurzel(), panel = offenesPanel(w);
  kasten(w).scrollTop = 200;
  panel.setzeFilter({ q: 'n1' });
  assert.equal(kasten(w).scrollTop, 0, 'a search reorders the words: the old position would show the ones without a match');
  kasten(w).scrollTop = 80;
  panel.zeige();
  assert.equal(kasten(w).scrollTop, 80, 'the same search drawn again keeps the place');
  panel.setzeFilter({ q: '' });
  assert.equal(kasten(w).scrollTop, 0);
  kasten(w).scrollTop = 200;
  panel.setzeFilter({ geraet: 'komp' });
  assert.equal(kasten(w).scrollTop, 0, 'another device');
  panel.setzeFilter({ tag: 't38' });
  kasten(w).scrollTop = 0;
  panel.setzeFilter({ q: 'n' });
  assert.ok(imKasten(w, 't38'), 'the chosen one is brought into sight');
});

test('a low panel: folding takes back the scroll that unfolding made, so search and filters show again', () => {
  for (const vorher of [0, 10]) {
    const w = messbareWurzel(100, 97), panel = new PresetPanel(w);
    panel.z.liste = lang;
    panel.zeige();
    w.scrollTop = vorher;
    panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
    assert.ok(w.scrollTop > vorher, 'unfolding brings the key into the panel');
    panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
    assert.equal(w.scrollTop, vorher);
  }
  // a panel with room was not scrolled: folding leaves alone where the hand put it
  const w = messbareWurzel(100, 1000), panel = offenesPanel(w);
  w.scrollTop = 30;
  panel.ereignis('click', klick({ presetAktion: 'tags-mehr' }));
  assert.equal(w.scrollTop, 30);
});

test('browser column: the section built anew on a change of view keeps the tag bar unfolded', () => {
  const alt = globalThis.document;
  globalThis.document = { createElement: (t) => Object.assign(element(t), { append() {} }) };   // the section also appends plain text; nothing of the tree is read
  const auf = klick({ presetAktion: 'tags-mehr' });
  try {
    const erste = bauePresetsAbschnitt({}).panel;
    erste.z.liste = viele;
    erste.ereignis('click', auf);
    const zweite = bauePresetsAbschnitt({}).panel;
    zweite.z.liste = viele;
    zweite.zeige();
    assert.match(zweite.wurzel.innerHTML, /aria-expanded="true"/);
    zweite.ereignis('click', auf);   // folded again, for whatever builds the section next
    assert.match(zweite.wurzel.innerHTML, /aria-expanded="false"/);
  } finally { globalThis.document = alt; }
});

test('style: the unfolded chips scroll in their own box and no key sticks over them', () => {
  const css = readFileSync(new URL('../public/presets.css', import.meta.url), 'utf8');
  assert.match(css, /\.preset-tagkasten \{ display: contents; \}/);
  assert.match(css, /\.preset-tagleiste\.offen \.preset-tagkasten \{[^}]*overflow-y: auto/);
  assert.doesNotMatch(css, /position: sticky/);
});
