// Modulation view of a Baukasten track (public/production/modulation_view.js): MOD button, table, factory/track badge, one spur_aendern per edit,
// reset, refusals shown at the row, knob badge and ring. Fake DOM, no browser; the schreiber test uses the real neuerSchreiber.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bindeModulation, fehlerIndex } from '../public/production/modulation_view.js';
import { neuerSchreiber } from '../public/production/writer.js';
import { katalogVon } from '../modulation_catalog.ts';

class K {
  constructor(tag) { this.tag = tag; this.kinder = []; this.attr = {}; this.ev = {}; this.dataset = {}; this.textContent = ''; this.hidden = false; this.eltern = null; this.klassen = new Set(); this.style = {};
    this.classList = { add: (c) => this.klassen.add(c), remove: (c) => this.klassen.delete(c), toggle: (c, an) => ((an ?? !this.klassen.has(c)) ? this.klassen.add(c) : this.klassen.delete(c)), contains: (c) => this.klassen.has(c) }; }
  set className(v) { this.klassen = new Set(String(v).split(' ').filter(Boolean)); }
  get className() { return [...this.klassen].join(' '); }
  setAttribute(k, v) { this.attr[k] = String(v); if (k === 'class') this.className = v; }
  append(...k) { for (const x of k) if (x && typeof x === 'object') { x.eltern = this; this.kinder.push(x); } }
  appendChild(x) { this.append(x); return x; }
  replaceChildren(...k) { this.kinder = []; this.append(...k); }
  remove() { if (this.eltern) this.eltern.kinder = this.eltern.kinder.filter((x) => x !== this); this.eltern = null; }
  addEventListener(t, f) { (this.ev[t] ??= []).push(f); }
  removeEventListener() {}
  getBoundingClientRect() { return { left: 0, top: 0, bottom: 10 }; }
  feuere(t) { for (const f of this.ev[t] ?? []) f({ stopPropagation() {}, target: this }); }
  alles(aus = []) { aus.push(this); for (const k of this.kinder) k.alles(aus); return aus; }
  treffer(sel) { if (/^[a-z]+$/.test(sel)) return this.alles().slice(1).filter((x) => x.tag === sel); const m = /^(?:\.([\w-]+))?(?:\[data-param\])?$/.exec(sel); const kl = sel.startsWith('.fp-zelle') ? 'fp-zelle' : (m?.[1] ?? null); return this.alles().slice(1).filter((x) => (kl ? x.klassen.has(kl) : true) && (!sel.includes('[data-param]') || x.dataset.param)); }
  querySelectorAll(sel) { return this.treffer(sel); }
  querySelector(sel) { return this.treffer(sel)[0] ?? null; }
  finde(kl) { return this.alles().filter((x) => x.klassen.has(kl)); }
}
const DOK = { createElement: (t) => new K(t), createElementNS: (_n, t) => new K(t) };

const G = { knoten: [{ id: 'note', art: 'note' }, { id: 'k_res', art: 'regler', nr: 2, min: 0, max: 1 }, { id: 'lfo1', art: 'lfo' }, { id: 'f', art: 'svf' }, { id: 'o', art: 'ausgang' }], kanten: [{ von: 'k_res.aus', nach: 'f.reso' }], regler_namen: { 2: 'Resonance' } };
const KAT = katalogVon('g', G);
const FABRIK = [{ quelle: 'lfo1.aus', ziel: 'f.reso', tiefe: 0.4 }];

function aufbau({ eigen, ok = true, fehler = null } = {}) {
  const kopf = new K('div'); kopf.className = 'fp-kopf';
  const zelle = new K('div'); zelle.className = 'fp-zelle'; zelle.dataset.param = 'k2';
  const knopfDiv = new K('div'); knopfDiv.className = 'fp-knopf'; const svg = new K('svg'); knopfDiv.append(svg); zelle.append(knopfDiv);
  const platte = new K('div'); platte.className = 'frontplatte'; platte.append(kopf, zelle);
  const host = new K('div');
  const spur = { id: 's1', name: 'Acid', geraet: { name: 'bk', graph: 'g', ...(eigen ? { modulation: eigen } : {}) } };
  const befehle = [], schreiber = { letzterFehler: fehler };
  const ctx = { st: { projekt: { spuren: [spur] } }, schreiber,
    aendereAus: async (rechne) => { const x = rechne({ spuren: [spur] }); befehle.push(x); if (ok && x) spur.geraet = x.befehle[0].geraet; return ok; } };
  const ans = bindeModulation({ ctx, spurId: 's1', geraet: spur.geraet, kat: KAT, werk: FABRIK, namen: { k2: 'Resonance' }, bereiche: { 2: { min: 0, max: 1 } }, platte, host, fp: { werte: () => ({ k2: 0.5 }) }, dokument: DOK });
  return { ans, kopf, zelle, svg, host, befehle, spur, schreiber };
}
const marke = (a) => a.tafel.finde('fp-modmarke')[0].textContent;

test('MOD button opens the table; no own list shows the factory list with the factory badge', () => {
  const a = aufbau();
  assert.ok(a.kopf.kinder.includes(a.ans.taste), 'the button sits in the plate title bar');
  assert.equal(a.ans.tafel.hidden, true);
  a.ans.taste.feuere('click');
  assert.equal(a.ans.tafel.hidden, false);
  assert.equal(marke(a.ans), 'factory');
  assert.equal(a.ans.tafel.finde('fp-mod-zeile').length, 1);
  assert.equal(a.ans.tafel.finde('fp-mod-zurueck').length, 0, 'no reset while on factory');
  a.ans.taste.feuere('click');
  assert.equal(a.ans.tafel.hidden, true);
});

test('+ SLOT is one spur_aendern that copies the factory list into the track and adds a slot', async () => {
  const a = aufbau();
  a.ans.taste.feuere('click');
  a.ans.tafel.finde('fp-mod-neu')[0].feuere('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(a.befehle.length, 1);
  const b = a.befehle[0].befehle;
  assert.equal(b.length, 1); assert.equal(b[0].befehl, 'spur_aendern'); assert.equal(b[0].spur_id, 's1');
  assert.equal(b[0].geraet.modulation.length, 2);
  assert.deepEqual(b[0].geraet.modulation[0], FABRIK[0]);
  assert.equal(b[0].geraet.graph, 'g', 'the whole device is written');
  assert.equal(marke(a.ans), 'track');
});

test('depth, bypass and delete are one command each; reset removes the key', async () => {
  const a = aufbau({ eigen: [FABRIK[0], { quelle: 'note.velocity', ziel: 'f.reso', tiefe: 0.1 }] });
  a.ans.taste.feuere('click');
  assert.equal(marke(a.ans), 'track');
  const zahl = a.ans.tafel.finde('fp-mod-zahl')[0]; zahl.value = '0.7'; zahl.feuere('change');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(a.befehle.at(-1).befehle[0].geraet.modulation[0].tiefe, 0.7);
  a.ans.tafel.finde('fp-mod-bypass')[0].kinder[0].checked = true; a.ans.tafel.finde('fp-mod-bypass')[0].kinder[0].feuere('change');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(a.befehle.at(-1).befehle[0].geraet.modulation[0].bypass, 1);
  a.ans.tafel.finde('fp-mod-loeschen')[1].feuere('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(a.befehle.at(-1).befehle[0].geraet.modulation.length, 1);
  assert.equal(a.befehle.length, 3, 'one command per edit');
  a.ans.tafel.finde('fp-mod-zurueck')[0].feuere('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal('modulation' in a.befehle.at(-1).befehle[0].geraet, false);
  assert.equal(marke(a.ans), 'factory');
});

test('a refusal is shown at the row named in the server text', async () => {
  const a = aufbau({ eigen: [FABRIK[0], { quelle: 'note.velocity', ziel: 'f.reso', tiefe: 0.1 }], ok: false,
    fehler: { status: 400, j: { fehler: 'modulation_ungueltig', text: 'slots[1].via: unknown source' } } });
  a.ans.taste.feuere('click');
  const z = a.ans.tafel.finde('fp-mod-zahl')[0]; z.value = '0.3'; z.feuere('change');
  await new Promise((r) => setTimeout(r, 0));
  const zeilen = a.ans.tafel.finde('fp-mod-zeile');
  assert.equal(zeilen[0].finde('fp-mod-fehler').length, 0);
  const f = zeilen[1].finde('fp-mod-fehler');
  assert.equal(f.length, 1); assert.equal(f[0].textContent, 'slots[1].via: unknown source'); assert.equal(f[0].attr.role, 'alert');
  assert.equal(fehlerIndex('slots[3].tiefe: x'), 3); assert.equal(fehlerIndex('no index'), null);
});

test('the knob that is a target gets a counter badge and a ring; a knob without slots gets none', () => {
  const a = aufbau();
  const b = a.zelle.finde('fp-modzahl');
  assert.equal(b.length, 1); assert.equal(b[0].textContent, '1');
  const ring = a.svg.finde('fp-modring');
  assert.equal(ring.length, 1); assert.match(ring[0].attr.d, /^M/);
  const leer = aufbau({ eigen: [] });
  assert.equal(leer.zelle.finde('fp-modzahl').length, 0); assert.equal(leer.svg.finde('fp-modring').length, 0);
});

test('the schreiber keeps the last refusal for the view and clears it after an accepted write', async () => {
  const antworten = [{ status: 400, j: { fehler: 'modulation_ungueltig', text: 'slots[0].tiefe: bad' } }, { status: 200, j: { rev: 2, projekt: { rev: 2 } } }];
  const s = neuerSchreiber({ holeJson: async () => antworten.shift(), beiProjekt: () => {}, beiFehler: () => {} });
  s.setze('p', 1);
  assert.equal(s.letzterFehler, null);
  assert.equal(await s.aendereMit(() => ({ label: 'x', befehle: [{ befehl: 'spur_aendern' }] })), false);
  assert.equal(s.letzterFehler.j.text, 'slots[0].tiefe: bad');
  assert.equal(await s.aendereMit(() => ({ label: 'x', befehle: [{ befehl: 'spur_aendern' }] })), true);
  assert.equal(s.letzterFehler, null);
});
