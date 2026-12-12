// Wave Editor mini, the page (public/production/wave_mini_operation.js) on stand-in elements: the flow open -> select -> fade + normalise -> as slice into kit,
// every write one request, errors on the status line, the slip drag, the op chips. Elements are compared with assert.ok(a === b), never assert.equal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, installiereDom } from './support/dom_mock.mjs';
import { bindeWaveMini, waveGeruest } from '../public/production/wave_mini_operation.js';
import { AKTIONEN } from '../public/production/wave_mini.js';

const SHA = 'a'.repeat(64);
const clip = (x = {}) => ({ id: 'c1', art: 'audio', name: 'Snare Hit', start_beat: 0, laenge_beats: 4, offset_s: 0, gain_db: 0, quelle: { sha256: SHA }, warp: null, ...x });
const spur = (clips, extra = {}) => ({ id: 's1', name: 'Audio', clips, ...extra });
const kitSpur = { id: 'k1', name: 'Kit', clips: [], geraet: { art: 'intern', name: 'kit', kit: 'drums' } };

function aufbau({ spuren = [spur([clip()])], antworten = {} } = {}) {
  const abbau = installiereDom();
  const w = element('div'), kinder = {};
  const mach = (n, tag = 'span') => { const e = element(tag); e.getBoundingClientRect = () => ({ width: n === 'canvas' ? 1000 : 500, height: 100 }); e.focus = () => { e.fokus = true; }; e.select = () => {}; e.style = {}; e.getContext = () => null; e.dataset.w = n; return e; };
  for (const n of ['canvas', 'uebersicht', 'info', 'ops', 'hilfe', 'kitzeile', 'kitname', 'kitvorschau', 'kitok', 'kitzu']) kinder[n] = mach(n, n === 'canvas' || n === 'uebersicht' ? 'canvas' : n === 'kitname' ? 'input' : 'span');
  kinder.kitzeile.hidden = true;
  const knoepfe = AKTIONEN.map((a) => { const k = mach('k', 'button'); k.dataset.a = a.id; return k; });
  w.querySelector = (sel) => kinder[/data-w="([^"]+)"/.exec(sel)?.[1]] ?? null;
  w.querySelectorAll = () => knoepfe;
  const post = [], melden = [], befehle = [], gets = [];
  const st = { projekt: { rev: 5, tempo_bpm: 120, taktart: [4, 4], spuren }, auswahl: ['c1'], raster: 0.25 };
  const ctx = { st, beimBild: [], $: () => null,
    holeGet: async (weg) => { gets.push(weg); const k = weg.split('?')[0]; return antworten[k] ?? ({ '/wave/lies': { status: 200, j: { frames: 96000, spitze_db: -12, lufs: -20 } }, '/wave/spitzen': { status: 200, j: { min: [-0.5, -0.4], max: [0.5, 0.4] } },
      '/wave/nulldurchgang': { status: 200, j: { frames: JSON.parse(`[${/frames=([^&]*)/.exec(weg)?.[1] ?? ''}]`).map((f) => f + 7) } } })[k] ?? { status: 404, j: {} }; },
    holeJson: async (weg, koerper) => { post.push([weg, koerper]); const r = antworten[weg]; return typeof r === 'function' ? r(koerper) : r ?? { status: 200, j: { rev: st.projekt.rev + 1, text: 'ok' } }; },
    ladeAktuell: async () => { st.projekt = { ...st.projekt, rev: st.projekt.rev + 1 }; },
    aendere: async (label, b) => { befehle.push([label, b]); },
    schreiber: { leerWarten: async () => {}, undo: () => { befehle.push(['undo']); }, redo: () => { befehle.push(['redo']); } },
    melde: (t, f) => melden.push([t, f]), antwortText: (r) => r.j?.text ?? 'error' };
  const teil = bindeWaveMini(ctx, w, { audio: (url) => { const a = { url, gespielt: 0, pausiert: 0, addEventListener() {}, play() { a.gespielt++; return Promise.resolve(); }, pause() { a.pausiert++; } }; audios.push(a); return a; } });
  const audios = [];
  const zeigen = async () => { teil.zeige({ clip: st.projekt.spuren[0].clips[0], spur: st.projekt.spuren[0] }); await st.waveMini.fertig(); await new Promise((ok) => setTimeout(ok, 0)); };
  const feuer = (el, n, e = {}) => { for (const f of el.ereignisse[n] ?? []) f({ preventDefault() {}, stopPropagation() {}, ...e }); };
  const taste = (key, e = {}) => feuer(w, 'keydown', { key, target: canvasZiel(kinder.canvas), ...e });
  const canvasZiel = (el) => el;
  const zieh = (x0, x1, y = 20, e = {}) => { feuer(kinder.canvas, 'pointerdown', { offsetX: x0, offsetY: y, button: 0, pointerId: 1, ...e }); feuer(kinder.canvas, 'pointermove', { offsetX: x1, offsetY: y, ...e }); feuer(kinder.canvas, 'pointerup', { offsetX: x1, offsetY: y, pointerId: 1 }); };
  const fertig = async () => { await st.waveMini.fertig(); await new Promise((ok) => setTimeout(ok, 0)); await st.waveMini.fertig(); };
  return { st, ctx, w, k: kinder, knoepfe, teil, post, melden, befehle, gets, audios, zeigen, taste, zieh, fertig, feuer, abbau };
}

test('the markup holds every action as a button and the canvas names the page binds', () => {
  const m = waveGeruest();
  for (const a of AKTIONEN) assert.ok(m.includes(`data-a="${a.id}"`), a.id);
  for (const n of ['canvas', 'uebersicht', 'info', 'ops', 'kitzeile', 'kitname', 'kitok', 'kitzu']) assert.ok(m.includes(`data-w="${n}"`), n);
});

test('open, select, fade in, normalise, as slice into a new kit: one request each, no dialog', async () => {
  const t = aufbau();
  try {
    await t.zeigen();
    assert.ok(t.gets.some((g) => g.startsWith('/wave/lies?clip_id=c1')), 'the buffer is read');
    assert.equal(t.st.waveMini.frames(), 96000);
    assert.match(t.k.info.textContent, /drag to select/);
    t.zieh(100, 400);                                              // the view is wider than the clip window: pixels map to frames
    const sel = t.st.waveMini.auswahl();
    assert.ok(sel && sel.bis > sel.von + 4, 'a range is selected');
    assert.match(t.k.info.textContent, /selection/);
    t.taste('i'); await t.fertig();
    assert.equal(t.post.length, 1);
    assert.equal(t.post[0][0], '/wave/anwenden');
    assert.deepEqual(t.post[0][1], { rev: 5, clip_id: 'c1', ops: [{ op: 'fade', bereich: sel, richtung: 'ein', kurve: 'equal_power' }], label: 'Wave fade in' });
    t.taste('n'); await t.fertig();
    assert.equal(t.post[1][0], '/wave/anwenden');
    assert.equal(t.post[1][1].rev, 6, 'the second write carries the rev of the reload');
    assert.deepEqual(t.post[1][1].ops, [{ op: 'normalisieren', art: 'spitze', ziel: -1, bereich: sel }]);
    t.taste('k');
    assert.equal(t.k.kitzeile.hidden, false, 'the pad name row opens');
    assert.equal(t.k.kitname.value, 'Snare Hit');
    assert.equal(t.k.kitvorschau.textContent, 'pad snare_hit');
    t.feuer(t.k.kitname, 'keydown', { key: 'Enter', target: t.k.kitname }); // the key goes to the row, not twice
    t.feuer(t.w, 'keydown', { key: 'Enter', target: t.k.kitname });
    await t.fertig();
    const kit = t.post.find(([w]) => w === '/wave/bereich_kit');
    assert.ok(kit, 'bereich_kit was posted');
    assert.deepEqual(kit[1], { quelle: { clip_id: 'c1' }, scheiben: [{ von: sel.von, bis: sel.bis, name: 'snare_hit' }], neu: 'wave_snare_hit' }, 'no rev: the route takes none');
    assert.equal(t.befehle.at(-1)[1][0].befehl, 'spur_neu', 'a new kit gets a kit track');
    assert.equal(t.befehle.at(-1)[1][0].geraet.name, 'kit');
    assert.equal(t.k.kitzeile.hidden, true);
  } finally { t.abbau(); }
});

test('with a kit track the pad goes into a copy of its kit and the track points at the copy', async () => {
  const t = aufbau({ spuren: [spur([clip()]), kitSpur], antworten: { '/wave/bereich_kit': { status: 200, j: { kit: 'drums-2', kopie_von: 'drums', text: 'kit drums-2' } } } });
  try {
    await t.zeigen();
    t.zieh(100, 400);
    t.taste('k');
    t.k.kitname.value = 'Clap 2';
    t.feuer(t.k.kitname, 'input', {});
    assert.equal(t.k.kitvorschau.textContent, 'pad clap_2');
    t.feuer(t.w, 'keydown', { key: 'Enter', target: t.k.kitname });
    await t.fertig();
    const kit = t.post.find(([w]) => w === '/wave/bereich_kit')[1];
    assert.equal(kit.kit, 'drums');
    assert.equal(kit.neu, undefined);
    assert.deepEqual(t.befehle.at(-1)[1], [{ befehl: 'spur_aendern', spur_id: 'k1', geraet: { art: 'intern', name: 'kit', kit: 'drums-2' } }]);
  } finally { t.abbau(); }
});

test('Esc in the pad row closes it without a request; a key without a selection says so and sends nothing', async () => {
  const t = aufbau();
  try {
    await t.zeigen();
    t.taste('i'); t.taste('Delete'); t.taste('k');
    assert.equal(t.post.length, 0);
    assert.equal(t.melden.length, 3);
    assert.ok(t.melden.every(([, fehler]) => fehler === true));
    t.zieh(100, 400); t.taste('k');
    assert.equal(t.k.kitzeile.hidden, false);
    t.feuer(t.w, 'keydown', { key: 'Escape', target: t.k.kitname });
    assert.equal(t.k.kitzeile.hidden, true);
    await t.fertig();
    assert.equal(t.post.length, 0);
  } finally { t.abbau(); }
});

test('a refused write shows the reason and a stale rev reloads', async () => {
  const t = aufbau({ antworten: { '/wave/anwenden': { status: 409, j: { fehler: 'rev_veraltet', text: 'the project changed' } } } });
  try {
    await t.zeigen();
    t.zieh(100, 400); t.taste('r'); await t.fertig();
    assert.deepEqual(t.melden.at(-1), ['the project changed', true]);
    assert.equal(t.st.projekt.rev, 6, 'reloaded');
  } finally { t.abbau(); }
});

test('TRIM is a clip_aendern with the selection as window; the buttons act like the keys; undo and redo go to the writer', async () => {
  const t = aufbau();
  try {
    await t.zeigen();
    t.zieh(100, 400);
    const sel = t.st.waveMini.auswahl();
    t.feuer(t.knoepfe.find((k) => k.dataset.a === 'trim'), 'click', {});
    await t.fertig();
    assert.equal(t.post.length, 0, 'nothing rendered');
    const b = t.befehle.at(-1)[1][0];
    assert.equal(b.befehl, 'clip_aendern'); assert.equal(b.clip_id, 'c1');
    assert.ok(Math.abs(b.offset_s - sel.von / 48000) < 1e-6);
    t.feuer(t.knoepfe.find((k) => k.dataset.a === 'undo'), 'click', {});
    t.feuer(t.knoepfe.find((k) => k.dataset.a === 'redo'), 'click', {});
    assert.deepEqual(t.befehle.slice(-2).map((x) => x[0]), ['undo', 'redo']);
    t.taste('z', { ctrlKey: true });
    assert.equal(t.befehle.slice(-1)[0][0], 'redo', 'Ctrl+Z is left to the page');
  } finally { t.abbau(); }
});

test('AS CLIP posts bereich_clip behind the last clip; the clip stays open', async () => {
  const t = aufbau();
  try {
    await t.zeigen();
    t.zieh(100, 400); t.taste('c'); await t.fertig();
    const [weg, k] = t.post[0];
    assert.equal(weg, '/wave/bereich_clip');
    assert.equal(k.clip_id, 'c1'); assert.equal(k.spur_id, 's1'); assert.equal(k.start_beat, 4); assert.equal(k.rev, 5);
    assert.equal(t.st.waveMini.clipId(), 'c1');
  } finally { t.abbau(); }
});

test('the slip: dragging the window bar sends one offset change and plays the new start', async () => {
  const t = aufbau({ spuren: [spur([clip({ offset_s: 0.5 })])] });
  try {
    await t.zeigen();
    t.zieh(300, 400, 95);                                          // y in the bottom bar (height 100)
    await t.fertig();
    assert.equal(t.post.length, 0);
    const b = t.befehle.at(-1)[1][0];
    assert.equal(b.befehl, 'clip_aendern'); assert.equal(b.clip_id, 'c1');
    assert.ok(b.offset_s > 0.5, 'dragged right: later material');
    assert.equal(t.st.waveMini.auswahl(), null, 'no selection came out of it');
    assert.equal(t.audios.length, 1);
    assert.match(t.audios[0].url, /^\/wave\/vorhoer\?clip_id=c1&von=\d+&bis=\d+$/);
    assert.equal(t.audios[0].gespielt, 1);
  } finally { t.abbau(); }
});

test('SPACE plays the selection and stops it again; zero crossing snap moves both edges', async () => {
  const t = aufbau();
  try {
    await t.zeigen();
    t.zieh(100, 400);
    const sel = t.st.waveMini.auswahl();
    t.taste(' ');
    assert.equal(t.audios.length, 1);
    assert.ok(t.audios[0].url.includes(`von=${sel.von}&bis=${sel.bis}`));
    t.taste(' ');
    assert.equal(t.audios[0].pausiert, 1);
    t.taste('z'); await t.fertig();
    const s2 = t.st.waveMini.auswahl();
    assert.equal(s2.von, sel.von + 7); assert.equal(s2.bis, sel.bis + 7);
  } finally { t.abbau(); }
});

test('the op chips list the edit list; a click takes the step out in replace mode', async () => {
  const ops = [{ op: 'gain', db: -1 }, { op: 'umkehren' }];
  const t = aufbau({ spuren: [spur([clip({ bearbeitung: { schema: 1, original: SHA, ops, version: 1 } })])] });
  try {
    await t.zeigen();
    assert.equal(t.k.ops.kinder.length, 2);
    t.feuer(t.k.ops.kinder[0], 'click', {});
    await t.fertig();
    assert.deepEqual(t.post[0][1].ops, [{ op: 'umkehren' }]);
    assert.equal(t.post[0][1].modus, 'ersetzen');
  } finally { t.abbau(); }
});

test('a warped clip refuses the edits and says why', async () => {
  const t = aufbau({ spuren: [spur([clip({ warp: { an: true } })])] });
  try {
    await t.zeigen();
    t.taste('r');
    assert.equal(t.post.length, 0);
    assert.match(t.k.info.textContent, /WARP off/);
  } finally { t.abbau(); }
});
