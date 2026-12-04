// One dock stage 5b, task 4: slice 1 in a real page. The filled live cards of the EFFECTS tab (DJ view), tried once in headless Chrome against the page
// stub, NOT against the running app. A script installed before the page loads answers GET /klang (bass = RB-338, melody = Cypher Modular in the host),
// POST /klang params and param, /geraete/panel?art=rb338 with the shipped panel, /graphen, /graphen/panel, /lage, /regler, /griff, and records every POST.
// The limiter reading is injected
// through the stub's event stream. Screenshots go to ~/messungen/2026-12-04-one-dock-5b/.
// What the stub cannot show: sound, real host values, real gain reduction from audio, the Surge XT card (slice 2). Without google-chrome the tests are skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { starteSeite, warte, LAGE_ATTRAPPE } from '../check/page_mock.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const AUS = path.join(os.homedir(), 'messungen/2026-12-04-one-dock-5b');
const WURZEL = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const RB_PANEL = JSON.parse(fs.readFileSync(path.join(WURZEL, 'djk/instruments/modular_dsp/paneele/rb338.json'), 'utf8'));
const sse = (s, a, f) => s.post('/attrappe/sse', { a, f });

// The Cypher Modular graph of the melody host: section "lead" is named first by layout.rows,
// so the first row is P4..P9 (six knobs), not P1..P8 of section order.
const knob = (n) => ({ id: `k${n}`, type: 'knob', label: `P${n}`, bind: { param: `k${n}` }, default: 0.5 });
const LEAD_PANEL = { format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'lead-saw' }, title: 'lead-saw', akzent: 'orange',
  sections: [{ id: 'rest', title: 'REST', cols: 3, controls: [1, 2, 3].map(knob) },
    { id: 'lead', title: 'LEAD', cols: 3, controls: [4, 5, 6, 7, 8, 9].map(knob) }],
  layout: { rows: [['lead'], ['rest']] } };
const LEAD_NAMEN = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, `P${n}`]));
const GRAPHEN = [
  { name: 'lead-saw', art: 'instrument', kategorie: 'lead', prinzip: 'subtraktiv', regler_namen: LEAD_NAMEN },
  { name: 'echo-tape', art: 'effekt', kategorie: 'delay', regler_namen: {} },
];
const RB_HOST = { Cutoff: 0.31, Resonance: 0.2, 'Env Mod': 0.5, Decay: 0.4, Accent: 0.6, Volume: 0.8, Square: 0 };
const MEL_HOST = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`Knob ${n}`, 0.5]));
const MEL_NAMEN = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`Knob ${n}`, `P${n}`]));
const LAGE = { ...LAGE_ATTRAPPE, decks: [{ deck: 1, status: 2, titel: 'Night Drive' }] };
const VORHER = `(() => {
  window.__gesendet = [];
  const f = window.fetch.bind(window);
  const host = { bass: ${JSON.stringify(RB_HOST)}, melodie: ${JSON.stringify(MEL_HOST)} };   // the host remembers what was posted, like the real one
  const json = (j) => Promise.resolve(new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }));
  window.fetch = (u, o = {}) => {
    const w = String(u).replace(location.origin, '');
    let body = null;
    if (o.method === 'POST') { try { body = JSON.parse(o.body); } catch {} window.__gesendet.push({ w, body }); }
    if (w === '/graphen') return json({ graphen: ${JSON.stringify(GRAPHEN)}, geladen: { 'deck/1': 'echo-tape' } });
    if (w.startsWith('/graphen/panel')) return json(w.includes('lead-saw') ? { panel: ${JSON.stringify(LEAD_PANEL)}, regler: {} } : { panel: null });
    if (w === '/geraete/panel?art=rb338') return json({ panel: ${JSON.stringify(RB_PANEL)}, parameter: [] });
    if (w === '/klang' && !o.method) {
      return json({ bass: { art: 'vst3:rb338', klang: 'rb-1', plugin: 'RB-338' }, melodie: { art: 'vst3:baukasten', klang: 'mod-1' } });
    }
    if (w === '/klang') {
      if (body?.aktion === 'params') {
        return json(body.gruppe === 'bass' ? { ok: true, params: host.bass } : { ok: true, params: host.melodie, namen: ${JSON.stringify(MEL_NAMEN)} });
      }
      if (body?.aktion === 'param' && host[body.gruppe]) host[body.gruppe][body.name] = body.wert;
      return json({ ok: true });
    }
    if (w === '/lage') return json(${JSON.stringify(LAGE)});
    if (/^\\/(regler|griff|graph|controller\\/fokus)$/.test(w)) return json({ quittung: { status: 0 } });
    return f(u, o);
  };
})();`;

async function seite(t, breite = 1920, hoehe = 1080) {
  const s = await starteSeite({ breite, hoehe });
  t.after(() => s.stoppe());
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: VORHER });
  await s.b.oeffne(s.url); await warte(1500);
  await s.b.klick('[data-bereich="effekte"]');
  await warte(2600);   // one /lage round (every 2 s), the host plates load once
  return s;
}
const gesendet = (s, w) => s.w(`window.__gesendet.filter((x) => x.w === ${JSON.stringify(w)}).map((x) => x.body)`);
const leere = (s) => s.w('window.__gesendet.length = 0');
const karte = (id) => `document.querySelector('#live-dock [data-strang="${id}"]')`;
const knoepfe = (s, id) => s.w(
  `[...${karte(id)}.querySelectorAll('[data-w="karte-knopf"]')].map((e) => [e.dataset.param, e.querySelector('.w-dreh-name').textContent])`);
const bild = (s, name) => { fs.mkdirSync(AUS, { recursive: true }); return s.b.bild(path.join(AUS, `${name}.png`)); };
const knopfNamen = (panel) => panel.sections.flatMap((x) => x.controls).filter((c) => c.type === 'knob').map((c) => c.label);

const OHNE = { skip: !CHROME && 'no google-chrome' };

test('S2 plays RB-338 in the host: plate knobs on the card; turning Cutoff posts the host parameter; OPEN shows the same value', OHNE, async (t) => {
  const s = await seite(t);
  const soll = knopfNamen(RB_PANEL);
  assert.ok(soll.length >= 6 && soll.length <= 8, `the plate has ${soll.length} knobs`);
  const k = await knoepfe(s, 'erz/2');
  assert.deepEqual(k.map((x) => x[1]), soll, 'the knobs are named like the plate');
  assert.ok(k.every((x) => x[0].startsWith('host:')), JSON.stringify(k));
  const lesen = `${karte('erz/2')}.querySelector('[data-param="host:cutoff"] .w-dreh-wert').textContent`;
  assert.ok((await s.w(lesen)).length > 0, 'the host value is read');
  await bild(s, 'karte-bass');
  await leere(s);
  await s.b.ziehe('#live-dock [data-strang="erz/2"] [data-param="host:cutoff"]', 0, -40);
  await warte(300);
  const klang = (await gesendet(s, '/klang')).filter((b) => b.aktion === 'param');
  assert.ok(klang.length >= 1 && klang.every((b) => b.gruppe === 'bass' && b.name === 'Cutoff' && typeof b.wert === 'number'), JSON.stringify(klang));
  const wert = await s.w(lesen);
  await s.w(`${karte('erz/2')}.querySelector('[data-w="karte-auf"]').click()`); await warte(900);
  const fenster = 'document.querySelector(\'[data-fenster-id="live:inst:erz/2"]\')';
  assert.ok(await s.w(`!!${fenster}?.querySelector('.frontplatte')`), 'OPEN shows the plate');
  const imFace = await s.w(`${fenster}.querySelector('.fp-zelle[data-param="cutoff"] [aria-valuetext]').getAttribute('aria-valuetext')`);
  assert.equal(imFace, wert, 'face and card show the same Cutoff value');
  await bild(s, 'karte-bass-offen');
});

test('S3 plays Cypher Modular in the host: the card shows the first row of the graph panel (layout.rows[0])', OHNE, async (t) => {
  const s = await seite(t);
  const k = await knoepfe(s, 'erz/3');
  assert.deepEqual(k.map((x) => x[1]), ['P4', 'P5', 'P6', 'P7', 'P8', 'P9']);
  assert.ok(k.every((x) => x[0].startsWith('host:k')), JSON.stringify(k));
  await leere(s);
  await s.w(`${karte('erz/3')}.querySelector('[data-param="host:k5"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))`);
  await warte(300);
  const p = (await gesendet(s, '/klang')).filter((b) => b.aktion === 'param');
  assert.deepEqual(p.map((b) => [b.gruppe, b.name]), [['melodie', 'Knob 5']]);
  await bild(s, 'karte-melodie');
});

test('MASTER: LEVEL, GLUE, meter, GR bar; LEVEL sends what the DJ master knob sends for master/pegel; a limiter reading fills the bar', OHNE, async (t) => {
  const s = await seite(t);
  const k = await knoepfe(s, 'master');
  assert.deepEqual(k.map((x) => x[1]).slice(0, 2), ['LEVEL', 'GLUE']);
  assert.deepEqual(k.map((x) => x[0]).slice(0, 2), ['pegel', 'kleber']);
  assert.ok(await s.w(`!!${karte('master')}.querySelector('.meter.senkrecht[data-kanal="master"]')`), 'the meter');
  assert.ok(await s.w(`!!${karte('master')}.querySelector('.w-karte-gr')`), 'the GR bar');
  assert.equal(await s.w(`${karte('master')}.querySelector('.w-karte-gr > i').style.height`), '0%', 'no limiter reading yet');
  // what the DJ master knob sends: its handle position goes through griffZuMidi; the card knob sends the same conversion of the position of the card.
  await leere(s);
  await s.w(`${karte('master')}.querySelector('[data-param="pegel"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
  await warte(400);
  const griffe = await gesendet(s, '/griff');
  assert.ok(griffe.length >= 1 && griffe.every((g) => g.pfad === 'master/pegel'), JSON.stringify(griffe));
  const erwartet = await s.w(`(async () => {
    const m = await import('/kurven.js');
    const x0 = m.GRIFF.pegel.stellung(m.vorgabe('master/pegel'));
    return m.griffZuMidi('master/pegel', x0 - 0.02);
  })()`);
  assert.equal(griffe.at(-1).u, erwartet, 'the same conversion as the DJ master knob');
  // the DJ master knob itself sends the same path
  await leere(s);
  const dj = await s.b.ziehe('[data-griff="pegel"]', 0, 20).then(() => warte(300)).then(() => gesendet(s, '/griff'));
  assert.ok(dj.length >= 1 && dj.every((g) => g.pfad === 'master/pegel'), 'the DJ master knob sends master/pegel: ' + JSON.stringify(dj));
  // an injected limiter reading fills the bar
  const arr = setInterval(() => sse(s, '/zustand/arr', { nr: 1, status: 2, limiter_db: -6 }).catch(() => {}), 100);
  t.after(() => clearInterval(arr));
  await warte(600);
  const hoehe = parseFloat(await s.w(`${karte('master')}.querySelector('.w-karte-gr > i').style.height`));
  assert.ok(hoehe > 15 && hoehe < 35, `6 dB of 24 dB: ${hoehe}%`);
  assert.match(await s.w(`${karte('master')}.querySelector('.w-karte-gr').title`), /GR 6\.0 dB/);
  await bild(s, 'karte-master');
});
