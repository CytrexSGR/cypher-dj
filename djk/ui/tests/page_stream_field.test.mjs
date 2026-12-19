// Strudel field in STUDIO, PRODUCTION and TRACKER (stream_field.js): a fold-out field in the bar of each view with the same pattern editor as the Strudel place
// of the DJ view (neueInstanz): choice of the stream, PLAY, the text of a refusal, STOP. The page runs against the DOM stand-in; no browser, no studio.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const warte = () => new Promise((r) => setTimeout(r, 30));
const q = (w, s) => w.querySelectorAll(s)[0];
const nurPosts = (von = 0) => attrappe.anrufe.slice(von).filter((a) => a.methode !== 'GET');
// the bar of each view the field sits in, and the body class that shows the view
const ANSICHTEN = { werkbank: '#werkbank [data-w="kopf"]', produktion: '#produktion .p-transport', tracker: '#tracker [data-t="kopf"]' };
let live;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /strudel': { j: { text: 's("bd*4")', status: null, autonom: true, von: 'cypher' } },
      'GET /lage': { j: { plaetze: null, container: [{ art: 'leer' }, { art: 'leer' }, { art: 'leer' }, { art: 'leer' }] } },
    },
  });
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  El.prototype.setPointerCapture ??= function setPointerCapture() {};
  El.prototype.hasPointerCapture ??= function hasPointerCapture() { return true; };
  El.prototype.releasePointerCapture ??= function releasePointerCapture() {};
  Object.defineProperty(El.prototype, 'clientHeight', { get() { return 100; }, configurable: true });
  await import('../public/app.js');
  live = (await import('../public/live_view.js')).live;
  await warte();
});

for (const [ansicht, wahl] of Object.entries(ANSICHTEN)) {
  const leiste = () => q(attrappe.body, wahl);
  const taste = () => q(leiste(), '[data-strom-feld-taste]');
  const feld = () => q(leiste(), '[data-strom-feld]');
  const zeile = (n) => feld().querySelectorAll('.instanz').find((z) => z.dataset.strom === String(n));

  test(`${ansicht}: the bar has the STRUDEL key and a folded field`, () => {
    assert.ok(leiste(), 'the bar exists');
    assert.ok(taste(), 'the key exists');
    assert.equal(feld().hidden, true, 'folded at the start');
    assert.equal(taste().getAttribute('aria-expanded'), 'false');
  });

  test(`${ansicht}: opening shows the target choice and the editor of the stream, folding hides it again`, async () => {
    taste().click(); await warte();
    assert.equal(feld().hidden, false);
    assert.equal(taste().getAttribute('aria-expanded'), 'true');
    const ziel = q(feld(), 'select.strom-feld-ziel');
    assert.deepEqual(ziel.querySelectorAll('option').map((o) => o.attrs.value), ['1', '2', '3']);
    assert.equal(q(zeile(1), '.muster-feld').value, 's("bd*4")', 'the editor reads the pattern the server holds');
    assert.equal(zeile(1).hidden, false);
    assert.equal(zeile(2).hidden, true, 'only the chosen stream is shown');
    taste().click(); await warte();
    assert.equal(feld().hidden, true);
  });

  test(`${ansicht}: choosing BASS shows its row; PLAY sends POST /strudel {strom, text}`, async () => {
    attrappe.antworten['POST /strudel'] = { j: { ok: true } };
    if (feld().hidden) { taste().click(); await warte(); }
    const ziel = q(feld(), 'select.strom-feld-ziel');
    ziel.value = '2'; ziel.dispatch('change'); await warte();
    assert.equal(zeile(2).hidden, false);
    assert.equal(zeile(1).hidden, true);
    const von = attrappe.anrufe.length;
    q(zeile(2), '.muster-feld').value = 'note("c2 c2")';
    q(zeile(2), '.muster-senden').click(); await warte();
    const p = nurPosts(von);
    assert.deepEqual(p.map((a) => `${a.methode} ${a.url}`), ['POST /strudel']);
    assert.deepEqual(p[0].koerper, { text: 'note("c2 c2")', strom: 2 });
  });

  test(`${ansicht}: a refusal shows its text under the field and the text stays; STOP sends silence and keeps the text`, async () => {
    if (feld().hidden) { taste().click(); await warte(); }
    attrappe.antworten['POST /strudel'] = { code: 409, j: { fehler: 'kein_strudel_modul', text: 'no Strudel module is placed' } };
    const ziel = q(feld(), 'select.strom-feld-ziel');
    ziel.value = '3'; ziel.dispatch('change'); await warte();
    const z = zeile(3);
    q(z, '.muster-feld').value = 'note("e3")';
    q(z, '.muster-senden').click(); await warte();
    assert.equal(q(z, '.muster-fehler').textContent, 'no Strudel module is placed');
    assert.equal(q(z, '.muster-feld').value, 'note("e3")');
    attrappe.antworten['POST /strudel'] = { j: { ok: true } };
    const von = attrappe.anrufe.length;
    q(z, '.muster-stopp').click(); await warte();
    const stille = nurPosts(von).filter((a) => a.url === '/strudel');
    assert.equal(stille.length, 1);
    assert.deepEqual(stille[0].koerper, { text: 'silence', strom: 3 });
    assert.equal(q(z, '.muster-feld').value, 'note("e3")', 'STOP keeps the text in the field');
  });
}

test('a stream track of the strudel group of the live project is offered as a target when the field opens', async () => {
  const leiste = q(attrappe.body, ANSICHTEN.werkbank);
  const feld = q(leiste, '[data-strom-feld]'), taste = q(leiste, '[data-strom-feld-taste]');
  if (!feld.hidden) taste.click();   // folded: the project is read when the field opens (the 1 s tick of the open field does the same, timers do not run here)
  live.projekt = {
    live: true, rev: 1, plaetze: [], returns: [], gruppen: [{ id: 'g2', name: 'STRUDEL', strudel: {} }],
    spuren: [{ id: 's5', nr: 15, name: 'S5', art: 'strom', strom: 5, ausgang: { art: 'gruppe', id: 'g2' }, fader_db: 0, pan: 0, mute: false, solo: false, clips: [] }],
  };
  taste.click(); await warte();
  assert.deepEqual(q(feld, 'select.strom-feld-ziel').querySelectorAll('option').map((o) => o.attrs.value), ['1', '2', '3', '5']);
  assert.ok(feld.querySelectorAll('.instanz').some((z) => z.dataset.strom === '5'), 'the row of the stream exists');
  live.projekt = null;
});

test('the stream chosen in a field is remembered per viewer (one value for the three views)', async () => {
  const gewaehlt = (wahl) => q(q(attrappe.body, wahl), 'select.strom-feld-ziel').value;
  const leiste = q(attrappe.body, ANSICHTEN.tracker);
  const feld = q(leiste, '[data-strom-feld]');
  if (feld.hidden) { q(leiste, '[data-strom-feld-taste]').click(); await warte(); }
  const ziel = q(feld, 'select.strom-feld-ziel');
  ziel.value = '2'; ziel.dispatch('change'); await warte();
  assert.equal(gewaehlt(ANSICHTEN.tracker), '2');
  assert.equal(globalThis.localStorage.getItem('djk-strom-feld-ziel'), '2');
});

test('TRACKER without a project: the bar stays shown with the STRUDEL key (a stream needs no project)', () => {
  const kopf = q(attrappe.body, ANSICHTEN.tracker);
  assert.equal(kopf.hidden, false, 'the bar is not hidden');
  assert.ok(kopf.classList.contains('t-ohne-projekt'), 'marked: CSS shows only the Strudel key and field in it');
  assert.equal(q(attrappe.body, '#tracker [data-t="raster"]').hidden, true, 'the rest of the view stays hidden without a project');
});

test('a remembered stream of the project survives a field that opens before the project is loaded', async () => {
  const leiste = q(attrappe.body, ANSICHTEN.werkbank);
  const feld = q(leiste, '[data-strom-feld]'), taste = q(leiste, '[data-strom-feld-taste]');
  const projekt = () => ({ live: true, rev: 1, plaetze: [], returns: [], gruppen: [{ id: 'g2', name: 'STRUDEL', strudel: {} }],
    spuren: [{ id: 's5', nr: 15, name: 'S5', art: 'strom', strom: 5, ausgang: { art: 'gruppe', id: 'g2' }, fader_db: 0, pan: 0, mute: false, solo: false, clips: [] }] });
  const ziel = () => q(feld, 'select.strom-feld-ziel');
  if (!feld.hidden) taste.click();
  live.projekt = projekt();
  taste.click(); await warte();
  ziel().value = '5'; ziel().dispatch('change'); await warte();
  taste.click();   // folded
  live.projekt = null;
  taste.click(); await warte();   // opens before the project is there: only 1, 2, 3 are offered
  assert.equal(ziel().value, '1');
  assert.equal(globalThis.localStorage.getItem('djk-strom-feld-ziel'), '5', 'the remembered choice is not overwritten by the fallback');
  taste.click();
  live.projekt = projekt();
  taste.click(); await warte();   // the project is there: the remembered stream is back
  assert.equal(ziel().value, '5');
  taste.click();
  live.projekt = null;
});

test('Escape in the field leaves the text box (as on the DJ view) and does not reach the keys of the view', () => {
  const leiste = q(attrappe.body, ANSICHTEN.produktion);
  const feld = q(leiste, '[data-strom-feld]');
  const ta = q(feld, '.muster-feld');
  let blur = 0, gestoppt = 0;
  ta.blur = () => { blur++; };
  ta.dispatch('keydown', { key: 'Escape', stopPropagation() { gestoppt++; } });
  assert.equal(blur, 1, 'the text box lets go of the focus');
  assert.ok(gestoppt >= 1, 'the view does not see the key');
});

test('the field says it sends to the live stream, not to a clip', () => {
  const kopf = q(q(attrappe.body, ANSICHTEN.produktion), '.strom-feld-kopf');
  assert.match(q(kopf, '.strom-feld-hinweis').textContent, /stream.*not.*clip/i);
});

test('the stylesheet keeps the inputs of the field at their own width inside the PRODUCTION bar', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  assert.match(css, /\.p-transport \.strom-feld input\s*\{[^}]*width:\s*auto/);
});

test('W24 U3 in the field of STUDIO, PRODUCTION and TRACKER the Strudel hint has its own line and neither replaces nor squeezes the state line', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  const regel = (sel) => new RegExp(`${sel.replace(/[.[\]()+:]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  assert.match(regel('.strom-feld .musterzeile'), /flex-wrap:\s*wrap/, 'the row wraps instead of squeezing');
  const h = regel('.strom-feld .muster-hinweis');
  assert.match(h, /flex:\s*1 0 100%/, 'the hint takes a whole line');
  assert.match(h, /order:\s*9/, 'and sits after the keys');
  assert.match(css, /\.strom-feld \.muster-hinweis:not\(\[hidden\]\) \+ \.muster-stand \{ display: block; \}/, 'the state line stays where the small deck would hide it');
  assert.match(css, /\.muster-hinweis:not\(\[hidden\]\) \+ \.muster-stand \{ display: none; \}/, 'the small DJ deck keeps its rule (wave 23)');
});
