// Mini view of a Track place and the side columns of the DJ view (platz_mini.js, 2026-11-14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ladeMini, speichereMini, istMini, umschalten, ordneSpalten } from '../public/platz_mini.js';

const speicher = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('mini state survives a reload and ignores junk', () => {
  const s = speicher();
  speichereMini(s, new Set([2, 1]));
  assert.deepEqual([...ladeMini(s)].sort(), [1, 2]);
  s.setItem('djk-platz-mini', '[10, "x", 3]');
  assert.deepEqual([...ladeMini(s)], [3]);
  s.setItem('djk-platz-mini', '{');
  assert.equal(ladeMini(s).size, 0);
  assert.equal(ladeMini(null).size, 0);
  const kaputt = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(ladeMini(kaputt).size, 0);
  speichereMini(kaputt, new Set([1]));   // must not throw
});

test('only a place that shows a track can be mini', () => {
  const layout = ['track', 'track', 'strudel', 'loops'];
  const mini = new Set([1, 3]);
  assert.equal(istMini(layout, mini, 1), true);
  assert.equal(istMini(layout, mini, 2), false);
  assert.equal(istMini(layout, mini, 3), false);   // Strudel never folds, even with a stale flag
});

test('umschalten flips one place and leaves the input alone', () => {
  const a = new Set([1]);
  const b = umschalten(a, 2), c = umschalten(b, 1);
  assert.deepEqual([...a], [1]);
  assert.deepEqual([...b].sort(), [1, 2]);
  assert.deepEqual([...c], [2]);
});

test('page: two side columns hold the places, top place first', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const s of ['l', 'r']) assert.match(html, new RegExp(`<div class="seitenspalte" data-seite="${s}"></div>`));
  // U2: the heads are built from the pult table (page_build.js baueKopf), one MINI key each; index.html holds none
  assert.equal((html.match(/data-platz-mini/g) ?? []).length, 0);
  assert.match(readFileSync(new URL('../public/page_build.js', import.meta.url), 'utf8'), /'data-platz-mini': true/);
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.seitenspalte \{ display: contents; \}/);   // the Studio view keeps its grid areas
  assert.match(css, /\.seitenspalte > \[data-platz\]\.mini \{ flex: 0 0 auto; \}/);
});

test('ordneSpalten moves nothing when the columns already hold the nodes in order: a move would end a running knob drag (2026-12-18)', () => {
  const spalten = {};
  const neueSpalte = () => { const s = { children: [], zuege: 0, append(k) { const i = this.children.indexOf(k); if (i >= 0) this.children.splice(i, 1); this.children.push(k); this.zuege += 1; } }; return s; };
  spalten.l = neueSpalte(); spalten.r = neueSpalte();
  const knoten = {}, koepfe = {};
  for (const p of [1, 2, 3, 4]) { knoten[p] = { name: `k${p}` }; koepfe[p] = { name: `h${p}` }; }
  const $ = (sel) => { const m = /data-seite="(\w)"/.exec(sel); if (m) return spalten[m[1]]; const k = /data-platz-kopf="(\d)"/.exec(sel); return k ? koepfe[k[1]] : null; };
  ordneSpalten($, (p) => knoten[p]);
  assert.deepEqual(spalten.l.children.map((x) => x.name), ['h1', 'k1', 'h3', 'k3']);
  const vorher = spalten.l.zuege + spalten.r.zuege;
  ordneSpalten($, (p) => knoten[p]);
  assert.equal(spalten.l.zuege + spalten.r.zuege, vorher, 'the second call moves nothing');
  knoten[3] = { name: 'k3neu' };   // another node for place 3: the column is ordered again
  ordneSpalten($, (p) => knoten[p]);
  assert.deepEqual(spalten.l.children.map((x) => x.name).filter((n) => n !== 'k3'), ['h1', 'k1', 'h3', 'k3neu'], 'the nodes of the places in order at the end (the old node stays, hidden by the page)');
});
