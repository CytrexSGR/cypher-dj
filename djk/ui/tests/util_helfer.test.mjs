// util.js: the helpers shared by the page modules (klemme, esc, standardRuf, neueHolen). The OLD copies are frozen below as the reference: the shared
// helpers must give the same results as the code they replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import { klemme, esc, standardRuf, neueHolen } from '../public/util.js';

// --- frozen reference copies (as they stood before the merge) ---
const klemmeAlt = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const escAlt = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// the 8-line blocks of werkbank.js / tracker.js (no hook), production.js / window_project.js (hook merkeAntwort)
const holenAlt = (post, fetchFn) => ({
  async holeJson(weg, koerper) {
    try { const r = await post(weg, koerper); let j = null; try { j = await r.json(); } catch { /* empty */ } return { status: r.status, j }; }
    catch (e) { return { status: 0, j: { fehler: 'netz', text: e.message } }; }
  },
  async holeGet(weg) {
    try { const r = await fetchFn(weg); let j = null; try { j = await r.json(); } catch { /* empty */ } return { status: r.status, j }; }
    catch (e) { return { status: 0, j: { fehler: 'netz', text: e.message } }; }
  },
});
const holenAltMitHaken = (post, fetchFn, merkeAntwort) => ({
  async holeJson(weg, koerper) {
    try { const r = await post(weg, koerper); let j = null; try { j = await r.json(); } catch { /* leer */ } return merkeAntwort({ status: r.status, j }); }
    catch (e) { return merkeAntwort({ status: 0, j: { fehler: 'netz', text: e.message } }); }
  },
  async holeGet(weg) {
    try { const r = await fetchFn(weg); let j = null; try { j = await r.json(); } catch { /* leer */ } return merkeAntwort({ status: r.status, j }); }
    catch (e) { return merkeAntwort({ status: 0, j: { fehler: 'netz', text: e.message } }); }
  },
});

// a small deterministic generator, so a failure is reproducible
const zufall = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

test('klemme: table (borders, NaN, infinities, lo == hi)', () => {
  assert.equal(klemme(5, 0, 10), 5);
  assert.equal(klemme(-1, 0, 10), 0);
  assert.equal(klemme(11, 0, 10), 10);
  assert.equal(klemme(0, 0, 10), 0);
  assert.equal(klemme(10, 0, 10), 10);
  assert.equal(klemme(Infinity, 0, 10), 10);
  assert.equal(klemme(-Infinity, 0, 10), 0);
  assert.equal(klemme(7, 3, 3), 3);
  assert.equal(klemme(3, 3, 3), 3);
  assert.ok(Number.isNaN(klemme(NaN, 0, 10)));
  assert.ok(Object.is(klemme(-0, 0, 10), 0) || Object.is(klemme(-0, 0, 10), -0));
});

test('klemme: equals the other nesting Math.max(lo, Math.min(hi, x)) for lo <= hi (10^4 random values)', () => {
  const z = zufall(7);
  for (let i = 0; i < 10000; i++) {
    const a = (z() - 0.5) * 2000, b = (z() - 0.5) * 2000, x = (z() - 0.5) * 4000;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    assert.ok(Object.is(klemme(x, lo, hi), klemmeAlt(x, lo, hi)), `${x} ${lo} ${hi}`);
  }
  for (const x of [NaN, Infinity, -Infinity, 0, -0, 5]) assert.ok(Object.is(klemme(x, 1, 1), klemmeAlt(x, 1, 1)));
});

test('esc: the five characters, null and undefined give empty text, other values become text', () => {
  assert.equal(esc('a"b\'c&d'), 'a&quot;b&#39;c&amp;d');
  assert.equal(esc('<img onerror=x>'), '&lt;img onerror=x&gt;');
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
  assert.equal(esc(0), '0');
  assert.equal(esc(false), 'false');
  assert.equal(esc('&amp;'), '&amp;amp;');
  assert.equal(esc('plain'), 'plain');
});

test('esc: equals the frozen copy over random strings of the special characters', () => {
  const z = zufall(11), zeichen = ['&', '<', '>', '"', "'", 'a', ' ', 'ä', '\n', '`'];
  for (let i = 0; i < 2000; i++) {
    let s = '';
    for (let k = Math.floor(z() * 12); k > 0; k--) s += zeichen[Math.floor(z() * zeichen.length)];
    assert.equal(esc(s), escAlt(s));
  }
});

test('standardRuf: method, headers and body go to fetch; code and j come back; an empty or broken body gives j = {}', async () => {
  const echt = globalThis.fetch, aufrufe = [];
  try {
    globalThis.fetch = async (pfad, opt) => { aufrufe.push([pfad, opt]); return { status: 201, json: async () => ({ ok: 1 }) }; };
    assert.deepEqual(await standardRuf('POST', '/x', { a: 1 }), { code: 201, j: { ok: 1 } });
    assert.deepEqual(aufrufe[0], ['/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }]);
    assert.deepEqual(await standardRuf('GET', '/y'), { code: 201, j: { ok: 1 } });
    assert.deepEqual(aufrufe[1], ['/y', { method: 'GET', headers: {}, body: undefined }]);
    globalThis.fetch = async () => ({ status: 204, json: async () => { throw new Error('empty'); } });
    assert.deepEqual(await standardRuf('DELETE', '/z'), { code: 204, j: {} });
  } finally { globalThis.fetch = echt; }
});

// the cases both variants (old block and neueHolen) are fed with
const antwort = (status, j) => ({ status, json: async () => { if (j === undefined) throw new SyntaxError('empty'); return j; } });
const faelle = {
  '200 + JSON': () => antwort(200, { ok: true }),
  '200 empty': () => antwort(200, undefined),
  '409 + JSON': () => antwort(409, { fehler: 'projekt_offen' }),
  '200 + null JSON': () => antwort(200, null),
  'call throws': () => { throw new Error('boom'); },
  'call rejects': () => Promise.reject(new Error('refused')),
};

test('neueHolen without hook: result and the calls made equal the old 8-line block in every case, POST and GET', async () => {
  for (const [name, f] of Object.entries(faelle)) {
    const logAlt = [], logNeu = [];
    const mach = (log) => ({
      post: async (...a) => { log.push(['post', ...a]); return f(); },
      fetchFn: async (...a) => { log.push(['get', ...a]); return f(); },
    });
    const alt = holenAlt(mach(logAlt).post, mach(logAlt).fetchFn);
    const neu = neueHolen(mach(logNeu));
    assert.deepEqual(await neu.holeJson('/p', { a: 1 }), await alt.holeJson('/p', { a: 1 }), name);
    assert.deepEqual(await neu.holeGet('/g'), await alt.holeGet('/g'), name);
    assert.deepEqual(logNeu, logAlt, name);
    assert.equal(logNeu.length, 2, name);
  }
});

test('neueHolen with hook: results and the hook calls (count, arguments) equal the old block with merkeAntwort', async () => {
  for (const [name, f] of Object.entries(faelle)) {
    const post = async () => f(), fetchFn = async () => f();
    const logAlt = [], logNeu = [];
    const alt = holenAltMitHaken(post, fetchFn, (r) => { logAlt.push(structuredClone(r)); return { ...r, markiert: true }; });
    const neu = neueHolen({ post, fetchFn, nachAntwort: (r) => { logNeu.push(structuredClone(r)); return { ...r, markiert: true }; } });
    assert.deepEqual(await neu.holeJson('/p', 1), await alt.holeJson('/p', 1), name);
    assert.deepEqual(await neu.holeGet('/g'), await alt.holeGet('/g'), name);
    assert.deepEqual(logNeu, logAlt, name);
    assert.equal(logNeu.length, 2, name);
  }
});

test('neueHolen: the hook runs also on the network error branch; a throwing hook is called twice like the old block (try, then catch)', async () => {
  const neuLog = [], altLog = [];
  const haken = (log) => (r) => { log.push(r.status); if (r.status === 200) throw new Error('hook'); return r; };
  const post = async () => antwort(200, { a: 1 });
  const alt = holenAltMitHaken(post, post, haken(altLog));
  const neu = neueHolen({ post, fetchFn: post, nachAntwort: haken(neuLog) });
  assert.deepEqual(await neu.holeJson('/p'), await alt.holeJson('/p'));
  assert.deepEqual(neuLog, altLog);
  assert.deepEqual(neuLog, [200, 0]);
});

test('neueHolen: the default fetchFn is the global fetch called with the path only (looked up at call time)', async () => {
  const echt = globalThis.fetch, args = [];
  try {
    globalThis.fetch = async (...a) => { args.push(a); return antwort(200, { z: 1 }); };
    const { holeGet } = neueHolen({ post: async () => antwort(200, {}) });
    assert.deepEqual(await holeGet('/liste'), { status: 200, j: { z: 1 } });
    assert.deepEqual(args, [['/liste']]);
  } finally { globalThis.fetch = echt; }
});
