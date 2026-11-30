// FIND MIX window (public/werkbank/mix_runde.js): the top bar button, the four places, keys 1 to 4, COMPARE, PICK and the event that opens the window,
// run through bindeWerkbank against the DOM stand-in (the routes answer from fixtures; fetch is mocked).
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeWerkbank } = await import('../public/werkbank/werkbank.js');

const post = (w, k) => fetch(w, { method: 'POST', body: JSON.stringify(k) });
const ruhe = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };
const modul = (rev = 3) => ({
  name: 'M', rev, werkbank: { schema: 1 }, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 }, master: { fader_db: 0, inserts: [] },
  spuren: [{ id: 's1', nr: 1, name: 'Bass', art: 'instrument', farbe: '#e0a33e', clips: [], geraet: { art: 'intern', name: 'sampler' } }], returns: [],
});
const platz = (p, extra = {}) => ({
  platz: p, text: `move ${p}`, wort: 'brighter', staerke: 2.5, hoerbar: true, pegel_db: 0, ausgleich_db: 0, gemessen: true, merkmale: null, hinweise: [], ...extra,
});
const LAGE = () => ({
  runde: 5, rev: 3, zustand: 'fertig', grund: 'more air', von_beat: 0, bis_beat: 16, aktiv: 'A',
  plaetze: [platz('A', { text: 'current mix', wort: '', staerke: 0 }), platz('B', { pegel_db: 1.2 }), platz('C', { text: 'move C', hoerbar: false, staerke: 0.4 }),
    platz('D', { abgelehnt: { grund: 'kette_voll', text: 'The insert chain is full.', befehl_index: 1 }, gemessen: false, wort: '' })],
  vergleich: { an: false, platz: null, klingt: 'A', ab_beat: null },
});
const ANRUFE = (methode, url) => attrappe.anrufe.filter((a) => a.methode === methode && a.url === url);

let wurzel, w, zustand;   // zustand: what GET /proj/mix/runde answers (null = 404)
// every window a test builds is closed afterwards (clears its polling timers), as in the FIND SOUND test
const gebaut = [];
afterEach(() => { for (const x of gebaut.splice(0)) x.querySelectorAll('[data-w="fenster-zu"]').forEach((b) => b.dispatch('click')); });
const $w = (n) => wurzel.querySelector(`[data-w="${n}"]`);
const text = (n) => $w(n).textContent;
const fenster = () => wurzel.querySelectorAll('[data-w="fenster"]');
function aufbau({ start = LAGE(), plan = { weg: 'proj', rev: 3, label: 'Find mix: move B', befehle: [{ befehl: 'regler_setzen' }] }, antworten = {} } = {}) {
  zustand = start;
  installiere({ antworten: {
    'GET /proj/aktuell': { j: { slug: 'm', projekt: modul() } }, 'GET /proj/liste': { j: [] }, 'GET /proj/werkbank/vorlagen': { j: { vorlagen: [] } },
    'GET /graphen': { j: { graphen: [] } }, 'GET /proj/kits': { j: { kits: [] } },
    'GET /proj/mix/runde': () => (zustand ? { j: zustand } : { code: 404, j: { grund: 'keine_runde', text: 'There is no round.' } }),
    'POST /proj/mix/hoeren': (k) => ({ j: { ...(zustand ?? LAGE()), aktiv: k.platz, vergleich: { an: !!k.vergleich, platz: k.vergleich ? k.platz : null, klingt: k.platz, ab_beat: null } } }),
    'POST /proj/mix/waehlen': { j: plan }, 'POST /proj/mix/ende': { j: { ok: true } }, ...antworten } });
  wurzel = document.createElement('section');
  w = bindeWerkbank({ post, wurzel, frage: () => true });
  gebaut.push(wurzel);
}
const start = async (opt) => { aufbau(opt); w.zeige(); await ruhe(); $w('mix-auf').dispatch('click'); await ruhe(); };

test('FIND MIX sits in the top bar after FIND SOUND and opens one window', async () => {
  await start();
  const kinder = $w('kopf').elemente.map((e) => e.getAttribute('data-w'));
  assert.ok(kinder.indexOf('mix-auf') === kinder.indexOf('runde-auf') + 1, kinder.join());
  assert.equal(text('mix-auf'), 'FIND MIX');
  assert.equal(fenster().length, 1);
  assert.equal(fenster()[0].getAttribute('data-fenster-id'), 'mix');
  $w('mix-auf').dispatch('click'); await ruhe();
  assert.equal(fenster().length, 1);
});

test('four rows are drawn from the state; the sounding one is marked; refused and inaudible places are greyed with their reason', async () => {
  await start();
  assert.match(text('mix-platz-A'), /current mix/);
  assert.equal($w('mix-platz-A').getAttribute('aria-pressed'), 'true');
  assert.match(text('mix-platz-B'), /move B/); assert.match(text('mix-platz-B'), /brighter/); assert.match(text('mix-platz-B'), /2\.5/); assert.match(text('mix-platz-B'), /\+1\.2 dB/);
  assert.equal($w('mix-platz-B').getAttribute('aria-pressed'), 'false');
  assert.match(text('mix-platz-C'), /not audible/);
  assert.ok($w('mix-platz-C').classList.contains('w-mix-grau'));
  assert.match(text('mix-platz-D'), /The insert chain is full\./);
  assert.ok($w('mix-platz-D').classList.contains('w-mix-grau'));
  assert.equal($w('mix-platz-D').disabled, true);
  assert.equal(text('mix-stand'), 'more air');
});

test('key 2 listens to B, key 3 on a refused place posts nothing', async () => {
  await start();
  $w('mix-koerper').dispatch('keydown', { key: '2' }); await ruhe();
  assert.deepEqual(ANRUFE('POST', '/proj/mix/hoeren').map((a) => a.koerper), [{ platz: 'B', runde: 5 }]);
  assert.equal($w('mix-platz-B').getAttribute('aria-pressed'), 'true');
  $w('mix-koerper').dispatch('keydown', { key: '4' }); await ruhe();
  assert.equal(ANRUFE('POST', '/proj/mix/hoeren').length, 1, 'D is refused: nothing posted');
  $w('mix-platz-D').dispatch('click'); await ruhe();
  assert.equal(ANRUFE('POST', '/proj/mix/hoeren').length, 1);
});

test('c compares the selected place with A; a second c plays the place steadily', async () => {
  await start();
  $w('mix-koerper').dispatch('keydown', { key: '2' }); await ruhe();
  $w('mix-koerper').dispatch('keydown', { key: 'c' }); await ruhe();
  assert.deepEqual(ANRUFE('POST', '/proj/mix/hoeren').at(-1).koerper, { platz: 'B', runde: 5, vergleich: true });
  assert.equal($w('mix-vergleich').getAttribute('aria-pressed'), 'true');
  $w('mix-vergleich').dispatch('click'); await ruhe();
  assert.deepEqual(ANRUFE('POST', '/proj/mix/hoeren').at(-1).koerper, { platz: 'B', runde: 5 });
  assert.equal($w('mix-vergleich').getAttribute('aria-pressed'), 'false');
});

test('PICK asks for the plan, writes it as one undo step, then ends the round', async () => {
  await start();
  const geschrieben = [];
  w.ctx.aendere = async (label, befehle) => { geschrieben.push([label, befehle, ANRUFE('POST', '/proj/mix/ende').length]); return true; };
  assert.equal($w('mix-waehlen').disabled, true, 'A sounds: nothing to pick');
  $w('mix-platz-B').dispatch('click'); await ruhe();
  $w('mix-waehlen').dispatch('click'); await ruhe();
  assert.deepEqual(ANRUFE('POST', '/proj/mix/waehlen').map((a) => a.koerper), [{ platz: 'B', runde: 5 }]);
  assert.deepEqual(geschrieben, [['Find mix: move B', [{ befehl: 'regler_setzen' }], 0]], 'written before the end');
  assert.equal(ANRUFE('POST', '/proj/mix/ende').length, 1);
});

test('a plan for an old revision is not written and says so', async () => {
  await start({ plan: { weg: 'proj', rev: 2, label: 'x', befehle: [{ befehl: 'regler_setzen' }] } });
  const geschrieben = [];
  w.ctx.aendere = async (l, b) => { geschrieben.push([l, b]); return true; };
  $w('mix-platz-B').dispatch('click'); await ruhe();
  $w('mix-waehlen').dispatch('click'); await ruhe();
  assert.deepEqual(geschrieben, []);
  assert.match(text('mix-stand'), /was not written/);
  assert.equal(ANRUFE('POST', '/proj/mix/ende').length, 0);
});

test('no round shows the hint', async () => {
  await start({ start: null });
  assert.equal($w('mix-hinweis').hidden, false);
  assert.equal(text('mix-hinweis'), 'No mix round. Ask Cypher for one.');
});

test('the event mix_runde opens the window; closing it ends the round', async () => {
  aufbau(); w.zeige(); await ruhe();
  assert.equal(fenster().length, 0);
  w.ereignis('mix_runde', { runde: 5, zustand: 'misst' }); await ruhe();
  assert.equal(fenster().length, 1);
  assert.match(text('mix-platz-B'), /move B/);
  $w('fenster-zu').dispatch('click'); await ruhe();
  assert.equal(ANRUFE('POST', '/proj/mix/ende').length, 1);
});

const mitLage = async (f) => { const l = LAGE(); f(l); await start({ start: l }); };
const platzB = (l) => l.plaetze[1];

test('a place shows its strip line: name, word, strength and level difference', async () => {
  await mitLage((l) => { platzB(l).streifen = { art: 'spur', id: 's1', name: 'Bass', staerke: 3.14, wort: 'darker', pegel_db: -2.24 }; });
  assert.match($w('mix-platz-B').querySelector('[data-w="mix-streifen"]').textContent, /Bass.*darker.*3\.1.*-2\.2 dB/);
  assert.equal($w('mix-platz-C').querySelector('[data-w="mix-streifen"]'), null);
});

test('hints show as short tags', async () => {
  await mitLage((l) => { platzB(l).hinweise = ['true_peak', 'mono_tief', 'pegel_ungeglichen']; });
  const tags = $w('mix-platz-B').querySelectorAll('[data-w="mix-hinweis-tag"]').map((e) => e.textContent);
  assert.deepEqual(tags, ['peaks over -1 dBTP', 'bass out of phase', 'not level matched']);
});

test('gleich_wie shows "sounds like B"', async () => {
  await mitLage((l) => { l.plaetze[2].gleich_wie = 'B'; });
  assert.match(text('mix-platz-C'), /sounds like B/);
});

test('a refused place shows its reason and the command number', async () => {
  await start();
  assert.match(text('mix-platz-D'), /The insert chain is full\./);
  assert.match(text('mix-platz-D'), /command 2/);
});

test('while measuring a progress line counts the measured places', async () => {
  await mitLage((l) => { l.zustand = 'misst'; l.plaetze[2].gemessen = false; l.plaetze[3].gemessen = false; delete l.plaetze[3].abgelehnt; });
  assert.match(text('mix-stand'), /measuring.*2.*4/);
});

test('an error state shows its text', async () => {
  await mitLage((l) => { l.zustand = 'fehler'; l.text = 'The render failed.'; });
  assert.equal(text('mix-stand'), 'The render failed.');
});

test('a stale round says so and keys do nothing', async () => {
  await mitLage((l) => { l.zustand = 'veraltet'; });
  assert.equal(text('mix-stand'), 'The mix changed; ask for a new round.');
  $w('mix-koerper').dispatch('keydown', { key: '2' }); await ruhe();
  $w('mix-koerper').dispatch('keydown', { key: 'c' }); await ruhe();
  $w('mix-platz-B').dispatch('click'); await ruhe();
  assert.equal(ANRUFE('POST', '/proj/mix/hoeren').length, 0);
  assert.equal($w('mix-waehlen').disabled, true);
  assert.equal($w('mix-vergleich').disabled, true);
});

test('PICK that the project refuses keeps the round and the window open and says so in the state line', async () => {
  await start();
  w.ctx.aendere = async () => false;
  $w('mix-platz-B').dispatch('click'); await ruhe();
  $w('mix-waehlen').dispatch('click'); await ruhe();
  assert.equal(ANRUFE('POST', '/proj/mix/ende').length, 0, 'the round is not ended');
  assert.equal(fenster().length, 1, 'the window stays');
  assert.match(text('mix-stand'), /refused the pick/);
});
