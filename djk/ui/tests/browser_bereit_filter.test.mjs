// LIBRARY section, readiness filter (library plan task 20): the pure match, the batched reads of /vorbereitung/stand?sha= (200 at once, never
// for the filter ALL) and the track list filtered by it. The search request of the list is the same as without the filter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiereDom } from './support/dom_mock.mjs';
import { BEREIT_FILTER, BEREIT_STAPEL, bereitPasst, holeBereit, filtereBereit } from '../public/browser/vorbereitung_line.js';
import { baueBibliothekAbschnitt } from '../public/browser/sektion_library.js';

const sha = (n) => n.toString(16).padStart(64, '0');
const ok = (j) => ({ status: 200, j });
const eintrag = (o = {}) => ({ stufen: {}, vollstaendig: false, kaputt: false, zustand: null, ...o });

test('the filters are ALL, PREPARED and NEEDS ATTENTION; ALL passes everything, an unknown track only passes ALL', () => {
  assert.deepEqual(BEREIT_FILTER.map((f) => f.id), ['alle', 'bereit', 'achtung']);
  assert.deepEqual(BEREIT_FILTER.map((f) => f.titel), ['ALL', 'PREPARED', 'NEEDS ATTENTION']);
  assert.equal(bereitPasst('alle', undefined), true);
  assert.equal(bereitPasst('bereit', undefined), false);
  assert.equal(bereitPasst('achtung', undefined), false);
  assert.equal(bereitPasst('bereit', eintrag({ vollstaendig: true })), true);
  assert.equal(bereitPasst('bereit', eintrag({ vollstaendig: true, kaputt: true })), false, 'a prepared track that is broken is not prepared');
  assert.equal(bereitPasst('bereit', eintrag()), false);
  assert.equal(bereitPasst('achtung', eintrag({ kaputt: true })), true);
  assert.equal(bereitPasst('achtung', eintrag({ zustand: 'fehler' })), true);
  assert.equal(bereitPasst('achtung', eintrag({ zustand: 'offen' })), false);
  assert.equal(bereitPasst('achtung', eintrag({ vollstaendig: true })), false);
});

test('holeBereit asks in batches of 200, merges the answers and gives {} for a failed batch', async () => {
  assert.equal(BEREIT_STAPEL, 200);
  const shas = Array.from({ length: 450 }, (_, i) => sha(i + 1));
  const urls = [];
  const host = {
    holeGet: async (url) => {
      urls.push(url);
      const frage = new URL(url, 'http://x').searchParams.get('sha').split(',');
      return ok({ ok: true, bereit: Object.fromEntries(frage.map((s) => [s, eintrag({ vollstaendig: true })])) });
    },
  };
  const r = await holeBereit(host, shas);
  assert.equal(urls.length, 3);
  assert.deepEqual(urls.map((u) => new URL(u, 'http://x').searchParams.get('sha').split(',').length), [200, 200, 50]);
  assert.ok(urls.every((u) => u.startsWith('/vorbereitung/stand?sha=')));
  assert.equal(Object.keys(r).length, 450);
  assert.deepEqual(await holeBereit(host, []), {});
  assert.equal(urls.length, 3, 'no ids, no request');
  const eine = ok({ bereit: { [sha(300)]: eintrag({ vollstaendig: true }) } });
  const kaputt = { holeGet: async (url) => (url.includes(sha(1)) ? { status: 404, j: null } : eine) };
  const teil = await holeBereit(kaputt, shas);
  assert.deepEqual(Object.keys(teil), [sha(300)], 'the failed batch is missing, the others stay');
  assert.deepEqual(await holeBereit({ holeGet: async () => { throw new Error('offline'); } }, [sha(1)]), {});
});

test('filtereBereit: ALL makes no request; a filter keeps the matching rows in their order; an area that is not there keeps the list', async () => {
  const zeilen = [1, 2, 3, 4].map((n) => ({ name: `T${n}`, sha: sha(n) }));
  const gets = [];
  const antwort = ok({ bereit: { [sha(1)]: eintrag({ vollstaendig: true }), [sha(3)]: eintrag({ kaputt: true }), [sha(4)]: eintrag({ vollstaendig: true }) } });
  const host = { holeGet: async (url) => { gets.push(url); return antwort; } };
  assert.equal(await filtereBereit(host, zeilen, 'alle'), zeilen);
  assert.equal(gets.length, 0);
  assert.deepEqual((await filtereBereit(host, zeilen, 'bereit')).map((z) => z.name), ['T1', 'T4']);
  assert.deepEqual((await filtereBereit(host, zeilen, 'achtung')).map((z) => z.name), ['T3']);
  assert.equal(gets.length, 2);
  const weg = { holeGet: async () => ({ status: 404, j: null }) };
  assert.deepEqual(await filtereBereit(weg, zeilen, 'bereit'), [], 'no answer: nothing is known to be prepared');
  assert.deepEqual((await filtereBereit(host, [{ name: 'no sha' }], 'bereit')), []);
});

// ---- the section ----
const treffer = [1, 2, 3, 4].map((n) => ({ typ: 'track', sha: sha(n), titel: `Song ${n}`, pfad_da: true }));
const finde = (e, pr) => (pr(e) ? e : (e.kinder ?? []).map((k) => finde(k, pr)).find(Boolean));
const alle = (e, pr, aus = []) => { if (pr(e)) aus.push(e); (e.kinder ?? []).forEach((k) => alle(k, pr, aus)); return aus; };
const taste = (w, text) => finde(w, (e) => e.textContent === text && e.ereignisse?.click);
const klick = async (b) => { await b.ereignisse.click[0]({ stopPropagation() {} }); await new Promise((r) => setTimeout(r, 10)); };
const namen = (w) => alle(w, (e) => e.dataset?.sha).map((e) => e.dataset.sha);

async function baue(bereit) {
  const rueck = installiereDom();
  const roh = globalThis.document.createElement;
  // the stand-in keeps children when textContent is set: here an empty text clears them, as a browser does
  globalThis.document.createElement = (t) => {
    const e = roh(t); e.style = {};
    let text = '';
    Object.defineProperty(e, 'textContent', { get: () => text, set: (v) => { text = v; if (v === '') e.kinder.length = 0; } });
    return e;
  };
  const gets = [];
  const host = {
    melde() {}, holeJson: async () => ok({ ok: true }),
    holeGet: async (url) => {
      gets.push(url);
      if (url === '/bibliothek/stand') return ok({ phase: 'ruht', fertig: 0, gesamt: null, letzter_bau: null, fremd: false, leer: false });
      if (url === '/bibliothek/quellen') return ok({ datei: 'b.json', quellen: [{ pfad: '/m', typ: 'auto', fehlt: false }] });
      if (url.startsWith('/vorbereitung/stand?sha=')) return bereit(url);
      if (url.startsWith('/vorbereitung/')) return { status: 404, j: null };
      return ok({ gesamt: 4, treffer, dateien: [] });
    },
  };
  const a = baueBibliothekAbschnitt(host, { ohneDom: true });
  await a.laden();
  return { a, gets, rueck };
}

test('section: filter buttons on the track tab only; PREPARED and NEEDS ATTENTION cut the list, ALL restores it, the search stays the same', async () => {
  const s = await baue(() => ok({ bereit: { [sha(2)]: eintrag({ vollstaendig: true }), [sha(3)]: eintrag({ zustand: 'fehler' }) } }));
  try {
    assert.equal(taste(s.a.wurzel, 'NEEDS ATTENTION'), undefined, 'not on the one-shot tab');
    await klick(taste(s.a.wurzel, 'TRACKS'));
    assert.deepEqual(namen(s.a.wurzel), [sha(1), sha(2), sha(3), sha(4)]);
    const suchen = s.gets.filter((u) => u.startsWith('/stoebern'));
    assert.deepEqual(suchen.at(-1), '/stoebern?typ=track&limit=200');
    assert.equal(s.gets.filter((u) => u.startsWith('/vorbereitung/stand?sha=')).length, 0, 'ALL asks nothing');
    await klick(taste(s.a.wurzel, 'PREPARED'));
    assert.deepEqual(namen(s.a.wurzel), [sha(2)]);
    assert.equal(s.gets.filter((u) => u.startsWith('/stoebern')).at(-1), '/stoebern?typ=track&limit=200', 'the filter does not change the search');
    await klick(taste(s.a.wurzel, 'NEEDS ATTENTION'));
    assert.deepEqual(namen(s.a.wurzel), [sha(3)]);
    await klick(taste(s.a.wurzel, 'ALL'));
    assert.deepEqual(namen(s.a.wurzel), [sha(1), sha(2), sha(3), sha(4)]);
    await klick(taste(s.a.wurzel, 'ONE-SHOTS'));
    assert.equal(taste(s.a.wurzel, 'NEEDS ATTENTION'), undefined, 'leaving the track tab hides the filter');
  } finally { s.rueck(); }
});

test('section: a filter with no match says so instead of showing an empty list', async () => {
  const s = await baue(() => ok({ bereit: {} }));
  try {
    await klick(taste(s.a.wurzel, 'TRACKS'));
    await klick(taste(s.a.wurzel, 'PREPARED'));
    assert.deepEqual(namen(s.a.wurzel), []);
    assert.ok(finde(s.a.wurzel, (e) => e.textContent === 'No track matches this filter'));
  } finally { s.rueck(); }
});
