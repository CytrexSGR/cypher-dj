// SLICES → TRACK on the production page (public/production/slices_track.js, card t_8ec3d888 point 4c follow-up): the pure parts and the binding with the DOM stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, installiereDom } from './support/dom_mock.mjs';
import { schnittZeilen, spurKoerper, erfolgText, bindeSlicesSpur, SLICES_FEHLER } from '../public/production/slices_track.js';
import { FEHLER_TEXT, fehlerText } from '../public/production/production.js';

const LISTE = { schnitte: [{ id: 'amen-0001', name: 'Amen Break', bpm: 126, beats: 4, scheiben: 4 }, { id: 'b-0002', name: 'Bell', bpm: 128, beats: 8, scheiben: 8 }] };

test('rows: one per cut, the tempo remark only where the cut differs from the project', () => {
  const z = schnittZeilen(LISTE, 128);
  assert.deepEqual(z.map((x) => x.id), ['amen-0001', 'b-0002']);
  assert.match(z[0].text, /Amen Break · 4 slices · 126 BPM \(project 128 BPM: hits move to the project grid, slices keep their length\)/);
  assert.equal(z[1].text, 'Bell · 8 slices · 128 BPM');
  assert.equal(schnittZeilen(LISTE, null)[0].text, 'Amen Break · 4 slices · 126 BPM');
  assert.deepEqual(schnittZeilen({}, 128), []);
});

test('request body and success line', () => {
  assert.deepEqual(spurKoerper('a', ''), { id: 'a' });
  assert.deepEqual(spurKoerper('a', '  Chops '), { id: 'a', name: 'Chops' });
  assert.equal(erfolgText({ kit: 'brk', klaenge: [1, 2] }), 'Slices on a new track: 2 pads, kit brk (one undo step)');
  assert.match(erfolgText({ kit: 'brk', klaenge: [1], tempo: { text: 'the slices keep their pitch and length (no stretch)' } }), /1 pad, kit brk .*\. the slices keep their pitch and length \(no stretch\)$/);
});

test('every reason of the panel has an English page text', () => {
  for (const [k, t] of Object.entries(SLICES_FEHLER)) {
    assert.equal(FEHLER_TEXT[k], t);
    assert.doesNotMatch(fehlerText({ status: 409, j: { fehler: k } }), /Rejected/);
  }
});

test('binding: the button needs a project, opens the list, ADD TRACK posts the picked cut and reloads', async () => {
  installiereDom();
  const el = {}; for (const n of ['meldung', 'verlauf-liste']) el[n] = element();
  const posts = [], meldungen = []; let geladen = 0;
  const st = { projekt: null, slug: null };
  const ctx = { st, $: (n) => el[n], beimProjekt: [], melde: (t, f) => meldungen.push([t, !!f]), schreiber: { leerWarten: async () => {} },
    holeGet: async (w) => ({ status: 200, j: w === '/sampler/liste' ? LISTE : null }),
    holeJson: async (w, k) => { posts.push([w, k]); return { status: 200, j: { kit: 'amen', klaenge: [1, 2, 3, 4], tempo: { text: 'no stretch' } } }; },
    antwortText: () => 'x', ladeAktuell: () => { geladen++; } };
  const gruppen = []; el.meldung.before = (g) => gruppen.push(g); let feld = null; el['verlauf-liste'].before = (f) => { feld = f; };
  bindeSlicesSpur(ctx);
  const knopf = gruppen[0].kinder[0];
  assert.equal(knopf.dataset.p, 'slices-spur');
  assert.equal(knopf.disabled, true);
  st.projekt = { rev: 1, tempo_bpm: 128 }; st.slug = 'p'; for (const h of ctx.beimProjekt) h();
  assert.equal(knopf.disabled, false);
  await knopf.ereignisse.click[0]();
  assert.equal(feld.hidden, false);
  const [, liste, name, los] = feld.kinder;
  assert.equal(liste.kinder.length, 2);
  name.value = 'Chops';
  await los.ereignisse.click[0]();
  assert.deepEqual(posts, [['/sampler/scheiben_spur', { id: 'amen-0001', name: 'Chops' }]]);
  assert.equal(geladen, 1);
  assert.equal(feld.hidden, true);
  assert.match(meldungen.at(-1)[0], /^Slices on a new track: 4 pads, kit amen .*no stretch$/);
});

test('binding: after a refused request or a network error ADD TRACK is usable again', async () => {
  installiereDom();
  const el = {}; for (const n of ['meldung', 'verlauf-liste']) el[n] = element();
  const antworten = [{ status: 409, j: { fehler: 'kit_vorhanden' } }, new Error('network down'), { status: 200, j: { kit: 'amen', klaenge: [1] } }];
  const meldungen = []; let posts = 0;
  const st = { projekt: { rev: 1, tempo_bpm: 128 }, slug: 'p' };
  const ctx = { st, $: (n) => el[n], beimProjekt: [], melde: (t, f) => meldungen.push([t, !!f]), schreiber: { leerWarten: async () => {} },
    holeGet: async () => ({ status: 200, j: LISTE }),
    holeJson: async () => { const a = antworten[posts++]; if (a instanceof Error) throw a; return a; },
    antwortText: () => 'x', ladeAktuell: () => {} };
  const gruppen = []; el.meldung.before = (g) => gruppen.push(g); let feld = null; el['verlauf-liste'].before = (f) => { feld = f; };
  bindeSlicesSpur(ctx);
  for (const h of ctx.beimProjekt) h();
  await gruppen[0].kinder[0].ereignisse.click[0]();
  const los = feld.kinder[3];
  await los.ereignisse.click[0]().catch(() => {});
  assert.equal(los.disabled, false, 'after the refusal');
  await los.ereignisse.click[0]().catch(() => {});
  assert.equal(los.disabled, false, 'after the network error');
  await los.ereignisse.click[0]();
  assert.equal(posts, 3, 'every click went out');
  assert.equal(meldungen.some(([, f]) => f), true, 'the refusal was shown');
});
