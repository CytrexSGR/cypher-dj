// Content lane, slice 1 (C13), task 12: the production adapter between the host-neutral lane surface (public/inhalt/) and the page. No browser, no server:
// a fake fetch stands in for the routes of djk/contract/inhalt.md. A correction the adapter posts is checked with the contract's own pruefeStueck.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefeInhaltAdapter } from '../public/inhalt/contract.js';
import { bindeInhaltLane } from '../public/inhalt/operation.js';
import { baueLane } from '../public/inhalt/geometrie.js';
import { neuerInhaltAdapter, tonartEintrag, akkordEintrag, TONARTEN_24, INHALT_FEHLER, sichtLeer } from '../public/production/inhalt_adapter.js';
import { hinweisText, hinweisKnoepfe } from '../public/production/inhalt_track.js';
import { nachladenNoetig } from '../public/production/stems.js';
import { fehlerText } from '../public/production/production.js';
import { pruefeStueck } from '../inhalt/envelope.ts';
import { sicht } from './inhalt_fixture.mjs';

const SHA = 'a'.repeat(64);
const ANSICHT = { von_beat: 0, bis_beat: 8, px_je_beat: 40, hoehe: 90 };
const clip = (extra = {}) => ({ id: 'c1', art: 'audio', name: 'x', start_beat: 8, laenge_beats: 16, quelle: { sha256: SHA }, offset_s: 0, ...extra });
const projekt = (c = clip()) => ({ rev: 1, tempo_bpm: 120, taktart: [3, 4], spuren: [{ id: 's1', art: 'audio', clips: [c] }] });
// the answer of GET /proj/clip/:id/inhalt: the fixture view without the lane fields
const antwort = () => { const { von_beat, bis_beat, px_je_beat, hoehe, taktart, ...rest } = sicht(); return rest; };

function aufbau({ get = { status: 200, j: antwort() }, post = { status: 200, j: {} }, editor = async () => null, p = projekt() } = {}) {
  const gets = [], posts = [], melden = [];
  const ctx = {
    st: { slug: 'proj', projekt: p }, fehlerText,
    holeGet: async (weg) => { gets.push(weg); return typeof get === 'function' ? get(weg) : get; },
    holeJson: async (weg, koerper) => { posts.push([weg, koerper]); return typeof post === 'function' ? post(weg, koerper) : post; },
    melde: (t, f) => melden.push([t, f]),
  };
  const a = neuerInhaltAdapter(ctx, 'c1', { ansicht: () => ANSICHT, editor });
  return { ctx, a, gets, posts, melden };
}

test('the adapter passes pruefeInhaltAdapter and builds the view from a fake fetch', async () => {
  const t = aufbau();
  assert.equal(pruefeInhaltAdapter(t.a), null);
  assert.equal(t.a.sicht(), null, 'nothing before the first read');
  await t.a.lade();
  assert.deepEqual(t.gets, ['/proj/clip/c1/inhalt?art=beats,takte,tonarten,akkorde,stimmung']);
  const s = t.a.sicht();
  assert.equal(t.a.zustand().zustand, 'da');
  assert.equal(s.quelle_sha, SHA);
  assert.deepEqual([s.von_beat, s.bis_beat, s.px_je_beat, s.hoehe], [0, 8, 40, 90], 'the lane fields come from the host');
  assert.deepEqual(s.taktart, { zaehler: 3, nenner: 4 }, 'the meter of the project');
  assert.equal(s.arten.tonarten.eintraege.length, 2);
});

test('no content: a 404 inhalt_unbekannt or a view without entries says "No content yet", a failed read says why', async () => {
  let t = aufbau({ get: { status: 404, j: { fehler: 'inhalt_unbekannt' } } });
  await t.a.lade();
  assert.equal(t.a.zustand().zustand, 'keiner'); assert.equal(t.a.sicht(), null); assert.equal(hinweisText(t.a), 'No content yet');
  t = aufbau({ get: { status: 200, j: { clip_id: 'c1', quelle_sha: SHA, arten: { beats: { grad: 'initial', eintraege: [] } } } } });
  await t.a.lade();
  assert.equal(t.a.zustand().zustand, 'keiner');
  assert.ok(sichtLeer({ arten: {} }) && !sichtLeer(antwort()));
  t = aufbau({ get: { status: 409, j: { fehler: 'kein_audioclip' } } });
  await t.a.lade();
  assert.equal(t.a.zustand().zustand, 'fehler'); assert.equal(hinweisText(t.a), INHALT_FEHLER.kein_audioclip);
});

test('a later failed read keeps the last good view; an older answer never overwrites a newer one', async () => {
  const antworten = [{ status: 200, j: antwort() }, { status: 500, j: { fehler: 'intern' } }];
  const t = aufbau({ get: () => antworten.shift() });
  await t.a.lade(); await t.a.lade();
  assert.equal(t.a.zustand().zustand, 'da');
  assert.ok(t.a.zustand().text.length > 0);
  let ersteFrei;
  const u = aufbau({ get: (weg) => (u.gets.length === 1 ? new Promise((ok) => { ersteFrei = () => ok({ status: 404, j: { fehler: 'inhalt_unbekannt' } }); }) : { status: 200, j: antwort() }) });
  const erste = u.a.lade(); await 0;
  await u.a.lade();                       // the newer read lands first
  ersteFrei(); await erste;               // the older one lands later and is dropped
  assert.equal(u.a.zustand().zustand, 'da');
});

// a click on a lane stand-in: the real surface bound to a fake element, the real adapter behind it
async function klicke(t, x, y) {
  const handler = new Map(), element = { addEventListener: (n, f) => handler.set(n, f), removeEventListener() {} };
  bindeInhaltLane(element, t.a);
  await handler.get('pointerdown')({ button: 0, offsetX: x, offsetY: y, clientX: x, clientY: y });
}
const stueck = (art, k) => ({ achse: 's', von: 'andreas', zeit: '2026-12-02T08:00:00Z', ...k });
const zeilen = baueLane(sicht()).zeilen;

test('a key edit posts the expected piece to the correction route and reads the view again', async () => {
  const t = aufbau({ editor: async () => ({ aktion: 'speichern', eintrag: tonartEintrag('A minor') }) });
  await t.a.lade();
  await klicke(t, 100, zeilen.tonart[0] + 3);
  assert.equal(t.posts.length, 1);
  const [weg, k] = t.posts[0];
  assert.equal(weg, `/inhalt/${SHA}/tonarten/korrektur`);
  assert.deepEqual(k.bereich, [0, 2]);
  assert.equal(k.grad, 'justiert');
  assert.deepEqual([k.eintraege[0].name, k.eintraege[0].grundton, k.eintraege[0].s], ['A minor', 3, 0]);
  assert.equal(pruefeStueck('tonarten', stueck('tonarten', k)), null, 'the contract accepts the piece');
  assert.equal(t.gets.length, 2, 'the view was read again after the correction');
});

test('a chord edit and a confirm are pieces the contract accepts', async () => {
  let aktion = { aktion: 'speichern', eintrag: akkordEintrag('Am7') };
  const t = aufbau({ editor: async () => aktion });
  await t.a.lade();
  await klicke(t, 20, zeilen.akkord[0] + 3);                       // chord 0
  assert.equal(t.posts[0][0], `/inhalt/${SHA}/akkorde/korrektur`);
  assert.equal(pruefeStueck('akkorde', stueck('akkorde', t.posts[0][1])), null);
  assert.equal(t.posts[0][1].eintraege[0].name, 'Am7');
  aktion = { aktion: 'bestaetigen' };
  await klicke(t, 100, zeilen.tonart[0] + 3);
  assert.equal(t.posts[1][1].grad, 'bestaetigt');
  assert.equal(pruefeStueck('tonarten', stueck('tonarten', t.posts[1][1])), null);
});

test('"bar 1 here" posts a takte piece and then a beats piece; both pass the contract (no view-only field in them)', async () => {
  const t = aufbau({ editor: async () => ({ aktion: 'speichern' }) });
  await t.a.lade();
  await klicke(t, 200, 5);                                          // the bar line at beat index 5
  assert.deepEqual(t.posts.map((x) => x[0]), [`/inhalt/${SHA}/takte/korrektur`, `/inhalt/${SHA}/beats/korrektur`]);
  assert.equal(pruefeStueck('takte', stueck('takte', t.posts[0][1])), null);
  assert.equal(pruefeStueck('beats', stueck('beats', t.posts[1][1])), null);
});

test('when the takte piece is refused the beats piece is not sent, and the reason is said', async () => {
  const t = aufbau({ editor: async () => ({ aktion: 'speichern' }), post: { status: 400, j: { fehler: 'korrektur_ungueltig', text: 'reihenfolge: s not increasing' } } });
  await t.a.lade();
  await klicke(t, 200, 5);
  assert.equal(t.posts.length, 1);
  assert.deepEqual(t.melden, [[`${INHALT_FEHLER.korrektur_ungueltig}: reihenfolge: s not increasing`, true]]);
});

test('a failed POST shows fehlerText: an own reason by its table, any other by the page table; the view is not read again', async () => {
  let t = aufbau({ editor: async () => ({ aktion: 'speichern', eintrag: tonartEintrag('C major') }), post: { status: 409, j: { fehler: 'aufnahme_laeuft' } } });
  await t.a.lade();
  await klicke(t, 100, zeilen.tonart[0] + 3);
  assert.deepEqual(t.melden, [[INHALT_FEHLER.aufnahme_laeuft, true]]);
  assert.equal(t.gets.length, 1);
  t = aufbau({ editor: async () => ({ aktion: 'speichern', eintrag: tonartEintrag('C major') }), post: { status: 503, j: null } });
  await t.a.lade();
  await klicke(t, 100, zeilen.tonart[0] + 3);
  assert.equal(t.melden[0][0], fehlerText({ status: 503, j: null }));
  assert.equal(t.melden[0][1], true);
});

test('the entries of the editor: 24 keys, chords by akkordSymbol, all valid pieces', () => {
  assert.equal(TONARTEN_24.length, 24);
  assert.equal(new Set(TONARTEN_24.map((k) => k.name)).size, 24);
  for (const k of TONARTEN_24) {
    const p = stueck('tonarten', { bereich: [0, 1e9], grad: 'justiert', eintraege: [{ ...tonartEintrag(k.name), s: 0, viertel: 0 }] });
    assert.equal(pruefeStueck('tonarten', p), null, k.name);
  }
  assert.deepEqual([tonartEintrag('A minor').grundton, tonartEintrag('Bb major').grundton, tonartEintrag('F# major').grundton], [3, -2, 6], 'ARA circle-of-fifths index from C');
  assert.equal(tonartEintrag('H major'), null);
  // contract and producer (djk/inhalt/adapter_key.py): every scale tone 255, the rest 0; 1 to 13 are chord degrees only (found 2026-12-02)
  assert.deepEqual(tonartEintrag('C major').intervalle, [255, 0, 255, 0, 255, 255, 0, 255, 0, 255, 0, 255]);
  assert.deepEqual(tonartEintrag('D minor').intervalle, [255, 0, 255, 255, 0, 255, 0, 255, 255, 0, 255, 0]);
  const a = akkordEintrag('Am7');
  assert.deepEqual([a.name, a.grundton, a.bass], ['Am7', 3, 3]);
  assert.deepEqual(a.intervalle, [1, 0, 0, 2, 0, 0, 0, 3, 0, 0, 4, 0]);
  assert.equal(akkordEintrag('C#').grundton, 7);
  assert.equal(pruefeStueck('akkorde', stueck('akkorde', { bereich: [0, 1], grad: 'justiert', eintraege: [{ ...a, s: 0, viertel: 0 }] })), null);
  assert.throws(() => akkordEintrag('H'), /akkord: 'H' has no root/);
  assert.throws(() => akkordEintrag('Cxyz'), /unknown quality/);
});

test('ANALYSE posts the clip, and the SSE end message {inhalt} reads the view again; other clips and other messages are ignored', async () => {
  const t = aufbau({ get: { status: 404, j: { fehler: 'inhalt_unbekannt' } } });
  await t.a.lade();
  assert.deepEqual(await t.a.analysiere(), { ok: true });
  assert.deepEqual(t.posts[0], ['/inhalt/analyse', { clip_id: 'c1' }]);
  assert.equal(t.a.zustand().laeuft, true); assert.equal(hinweisText(t.a), 'Analysing…');
  t.a.ereignis('proj', { inhalt: { clip_id: 'c2', zustand: 'fertig' } });
  t.a.ereignis('proj', { rev: 4 });
  t.a.ereignis('stand', { inhalt: { zustand: 'fertig' } });
  await 0;
  assert.equal(t.gets.length, 1);
  t.a.ereignis('proj', { inhalt: { clip_id: 'c1', zustand: 'fertig' } });
  await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(t.gets.length, 2);
  assert.equal(t.a.zustand().laeuft, false);
  const f = aufbau({ post: { status: 409, j: { fehler: 'analyse_laeuft' } } });
  assert.deepEqual(await f.a.analysiere(), { ok: false });
  assert.deepEqual(f.melden, [[INHALT_FEHLER.analyse_laeuft, true]]);
});

test('CANCEL at the progress: POST /inhalt/analyse/abbrechen, the note "Analysing…" ends at once and the view is read again; a refusal is told', async () => {
  const t = aufbau({ get: { status: 404, j: { fehler: 'inhalt_unbekannt' } } });
  await t.a.lade();
  await t.a.analysiere();
  assert.equal(t.a.zustand().laeuft, true);
  assert.deepEqual(await t.a.abbrechen(), { ok: true });
  assert.deepEqual(t.posts.at(-1), ['/inhalt/analyse/abbrechen', {}]);
  assert.equal(t.a.zustand().laeuft, false); assert.equal(hinweisText(t.a), 'No content yet');
  await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(t.gets.length, 2, 'the view is read again');
  const f = aufbau({ post: { status: 503, j: { fehler: 'analyse_fehlt', text: 'no job here' } } });
  await f.a.lade();
  assert.deepEqual(await f.a.abbrechen(), { ok: false });
  assert.equal(f.melden.length, 1); assert.equal(f.melden[0][1], true);
  const e = aufbau(); e.a.ende();
  assert.deepEqual(await e.a.abbrechen(), { ok: false }); assert.equal(e.posts.length, 0, 'after ende nothing is sent');
});

test('the note buttons: ANALYSE when there is no content and nothing runs, CANCEL only while an analysis runs', () => {
  assert.deepEqual(hinweisKnoepfe({ zustand: 'keiner', laeuft: false }), { analyse: true, abbrechen: false });
  assert.deepEqual(hinweisKnoepfe({ zustand: 'keiner', laeuft: true }), { analyse: false, abbrechen: true });
  assert.deepEqual(hinweisKnoepfe({ zustand: 'da', laeuft: true }), { analyse: false, abbrechen: true }, 're-analysing a clip that has content');
  assert.deepEqual(hinweisKnoepfe({ zustand: 'da', laeuft: false }), { analyse: false, abbrechen: false });
  assert.deepEqual(hinweisKnoepfe({ zustand: 'fehler', laeuft: false }), { analyse: false, abbrechen: false });
});

test('an {inhalt} message is no reason to reload the project', () => {
  assert.equal(nachladenNoetig('proj', { inhalt: { zustand: 'fertig' } }, { sichtbar: true, slug: 'p', rev: 1, eigene: () => false }), false);
  assert.equal(nachladenNoetig('proj', { slug: 'p', rev: 2 }, { sichtbar: true, slug: 'p', rev: 1, eigene: () => false }), true, 'unchanged for a project revision');
});

test('after ende the adapter reads and writes nothing', async () => {
  const t = aufbau({ editor: async () => ({ aktion: 'speichern', eintrag: tonartEintrag('C major') }) });
  await t.a.lade();
  t.a.ende();
  await t.a.lade(); await t.a.korrigiere('tonarten', { bereich: [0, 1], eintraege: [], grad: 'justiert' });
  assert.equal(t.gets.length, 1); assert.equal(t.posts.length, 0);
});

test('projektNeu reads at the first sight of the clip and again when the clip moved (after a short pause), not for an unrelated change', async () => {
  const t = aufbau();
  t.a.projektNeu(); await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(t.gets.length, 1);
  t.a.projektNeu(); await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(t.gets.length, 1, 'same clip: no read');
  t.ctx.st.projekt = projekt(clip({ start_beat: 12 }));
  t.a.projektNeu(); await new Promise((ok) => setTimeout(ok, 220));
  assert.equal(t.gets.length, 2);
  t.a.ende();
});
