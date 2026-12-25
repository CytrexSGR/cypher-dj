// The FIRE key of Build Up under a hand: a click of any length reaches the core as a press and a release (public/panel_send.js), and a held
// switch is never merged away on a project stage. What the key shows is in build_key.test.mjs and panel_big_key.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalisierePanel, reglerBereiche } from '../graphs.ts';
import { baueFrontplatte } from '../public/panel.js';
import { panelSender, EDGE_GAP_MS } from '../public/panel_send.js';
import { baueInsertAdapter } from '../public/production/inserts.js';
import { werksgraphPfad } from './werksgraph_path.mjs';

const PANEL = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/paneele/fx-build-up.json', import.meta.url), 'utf8'));
const GRAPH = JSON.parse(fs.readFileSync(werksgraphPfad('fx-build-up'), 'utf8'));

// ---- a clock and timers that the test moves -----------------------------------------------------------------------------------------------------
function uhr() {
  let t = 0, id = 0;
  const warten = new Map();
  return {
    jetzt: () => t,
    warte: (f, ms) => { warten.set(++id, { f, um: t + ms }); return id; },
    async vor(ms) {
      const ende = t + ms;
      for (;;) {
        for (let i = 0; i < 20; i++) await Promise.resolve();
        const naechst = [...warten].filter(([, w]) => w.um <= ende).sort((a, b) => a[1].um - b[1].um)[0];
        if (!naechst) break;
        warten.delete(naechst[0]);
        t = naechst[1].um;
        naechst[1].f();
      }
      t = ende;
    },
  };
}

test('a switch edge goes out at once, the release after the press was answered and not closer than the gap', async () => {
  const u = uhr(), gesendet = [];
  let antworte;
  const set = panelSender((param, v) => { gesendet.push([param, v, u.jetzt()]); return new Promise((ok) => { antworte = ok; }); }, u);
  set('k1', 1, { edge: true });
  set('k1', 0, { edge: true });   // an instant click
  await u.vor(0);
  assert.deepEqual(gesendet, [['k1', 1, 0]], 'the press alone, at once');
  await u.vor(500);
  assert.equal(gesendet.length, 1, 'the release waits for the answer to the press');
  antworte();
  await u.vor(0);
  assert.deepEqual(gesendet[1], ['k1', 0, 500]);
  antworte();
  // answered at once: the two still stand apart, so the core sees the press in a cycle of its own
  const schnell = [];
  const u2 = uhr();
  const s2 = panelSender((param, v) => { schnell.push([v, u2.jetzt()]); return Promise.resolve(); }, u2);
  s2('k1', 1, { edge: true });
  s2('k1', 0, { edge: true });
  await u2.vor(200);
  assert.deepEqual(schnell, [[1, 0], [0, EDGE_GAP_MS]]);
});

test('a knob still sends its latest value every 40 ms, and a refused send does not stop the edges', async () => {
  const u = uhr(), gesendet = [];
  const set = panelSender((param, v) => { gesendet.push([param, v, u.jetzt()]); return v === 1 ? Promise.reject(new Error('down')) : Promise.resolve(); }, u);
  set('k3', 0.1); set('k3', 0.2); set('k3', 0.3);
  await u.vor(39);
  assert.equal(gesendet.length, 0);
  await u.vor(1);
  assert.deepEqual(gesendet, [['k3', 0.3, 40]]);
  set('k1', 1, { edge: true }); set('k1', 0, { edge: true });
  await u.vor(200);
  assert.deepEqual(gesendet.slice(1).map((x) => x[1]), [1, 0]);
});

test('a held switch on a project stage is written press and release, never merged', () => {
  const geschrieben = [];
  const ctx = { st: { projekt: { spuren: [], returns: [] } }, aendere: (label, befehle, schluessel) => geschrieben.push([befehle[0].wert, schluessel]) };
  const adapter = baueInsertAdapter(ctx, { id: 's1', name: 'Track' }, 'i1');
  adapter.set('k1', 1, { edge: true });
  adapter.set('k1', 0, { edge: true });
  adapter.set('k3', 0.4);
  assert.deepEqual(geschrieben, [[1, null], [0, null], [0.4, 'i1:k3']]);
});

// ---- the panel ----------------------------------------------------------------------------------------------------------------------------------
class K {
  constructor(tag) {
    this.tag = tag; this.kinder = []; this.attr = {}; this.ev = {}; this.dataset = {}; this.textContent = ''; this.tabIndex = -1; this.hidden = false;
    this.style = { vars: {}, setProperty: (k, v) => { this.style.vars[k] = v; } };
    const klassen = new Set();
    this.classList = { add: (c) => klassen.add(c), remove: (c) => klassen.delete(c), toggle: (c, an) => (an ?? !klassen.has(c) ? klassen.add(c) : klassen.delete(c)), contains: (c) => klassen.has(c) };
    this.klassen = klassen;
  }
  set className(v) { for (const c of String(v).split(' ')) if (c) this.klassen.add(c); }
  get className() { return [...this.klassen].join(' '); }
  setAttribute(k, v) { this.attr[k] = String(v); if (k === 'class') this.className = v; }
  getAttribute(k) { return this.attr[k]; }
  append(...k) { for (const x of k) if (x && typeof x === 'object') x.eltern = this; this.kinder.push(...k); }
  replaceChildren() { this.kinder = []; }
  addEventListener(t, f) { (this.ev[t] ??= []).push(f); }
  setPointerCapture() {}
  focus() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 100 }; }
  feuere(t, e = {}) { const ev = { preventDefault() {}, pointerId: 1, button: 0, shiftKey: false, detail: 1, clientX: 0, clientY: 0, target: this, ...e }; for (let x = this; x; x = x.eltern) for (const f of x.ev[t] ?? []) f(ev); return ev; }
  finde(klasse, aus = []) { if (this.klassen.has(klasse)) aus.push(this); for (const k of this.kinder) k.finde?.(klasse, aus); return aus; }
}
const DOK = { createElement: (t) => new K(t), createElementNS: (_n, t) => new K(t), addEventListener() {}, removeEventListener() {} };

test('an instant click on FIRE is a press and a release, both marked as edges; a knob is no edge', () => {
  const host = new K('div'), stand = { k1: 0, k2: 0.4 }, gesetzt = [];
  const adapter = { get: (n) => stand[n], set: (n, v, wie) => { stand[n] = v; gesetzt.push([n, v, wie?.edge === true]); }, lernPfad: (n) => `master/bk/${n.slice(1)}` };
  baueFrontplatte(host, { panel: normalisierePanel(PANEL), regler: reglerBereiche(GRAPH), adapter, dokument: DOK });
  const key = host.finde('fp-bigkey')[0];
  key.feuere('pointerdown');
  key.feuere('pointerup');
  assert.deepEqual(gesetzt, [['k1', 1, true], ['k1', 0, true]]);
  host.finde('fp-option')[0].feuere('click');
  assert.equal(gesetzt.at(-1)[2], false);
});
