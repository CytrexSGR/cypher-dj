// Machine to arrangement dialog (public/production/machine_arrangement.js): the pure parts and the binder with a minimal fake DOM (one POST, report line).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ketteParsen, tasteAnhaengen, bankTasten, laufTexte, positionVorgabe, positionParsen, einfuegeGruppen, arrangementKoerper, berichtZeilen,
  bindeMaschineArrangement, MASCHINE_ARRANGEMENT_FEHLER,
} from '../public/production/machine_arrangement.js';
import { FEHLER_TEXT, fehlerText } from '../public/production/production.js';

test('chain parsing: numbers 1..16, blanks and commas, at most 64 entries', () => {
  assert.deepEqual(ketteParsen('1 1 2 16'), { kette: [1, 1, 2, 16] });
  assert.deepEqual(ketteParsen(' 3,4  5 '), { kette: [3, 4, 5] });
  assert.match(ketteParsen('0').fehler, /Pattern 0 does not exist/);
  assert.match(ketteParsen('1 17').fehler, /Pattern 17 does not exist/);
  assert.match(ketteParsen('1 x').fehler, /not a pattern number/);
  assert.match(ketteParsen('1.5').fehler, /not a pattern number/);
  assert.match(ketteParsen('').fehler, /empty/);
  assert.equal(ketteParsen(Array(64).fill(1).join(' ')).kette.length, 64);
  assert.match(ketteParsen(Array(65).fill(1).join(' ')).fehler, /at most 64/);
});

test('bank keys append to the line; the 65th is refused; empty slots are dimmed', () => {
  assert.equal(tasteAnhaengen('', 3).text, '3');
  assert.equal(tasteAnhaengen('1 2', 16).text, '1 2 16');
  const voll = Array(64).fill(1).join(' ');
  const r = tasteAnhaengen(voll, 2);
  assert.equal(r.text, voll); assert.match(r.fehler, /at most 64/);
  const t = bankTasten([1, 3]);
  assert.equal(t.length, 16);
  assert.deepEqual(t.filter((x) => !x.leer).map((x) => x.nr), [1, 3]);
});

test('run labels: launches, bars, fill, open run', () => {
  const t = laufTexte([
    { nr: 2, start_beat: 16, eintraege: [{}, {}, {}], fill: [{ an: 1, beat: 20 }], stopp_beat: 48 },
    { nr: 1, start_beat: 0, eintraege: [{}], fill: [], stopp_beat: 4 },
    { nr: 3, start_beat: 64, eintraege: [{}], fill: [] },
  ]);
  assert.equal(t[0].text, 'Run 2: 3 launches, 8 bars, fill, from beat 16');
  assert.equal(t[1].text, 'Run 1: 1 launch, 1 bar, from beat 0');
  assert.equal(t[2].text, 'Run 3: 1 launch, still running, from beat 64');
  assert.deepEqual(t.map((x) => x.nr), [2, 1, 3]);
});

test('position: the playhead snapped to the bar, start marker as fallback; typed value parsed', () => {
  assert.equal(positionVorgabe(9.3, 0, [4, 4]), 8);
  assert.equal(positionVorgabe(10.4, 0, [3, 4]), 9);
  assert.equal(positionVorgabe(null, 6, [4, 4]), 8);
  assert.equal(positionVorgabe(null, null, undefined), 0);
  assert.deepEqual(positionParsen('12.5'), { beat: 12.5 });
  assert.ok(positionParsen('-1').fehler); assert.ok(positionParsen('x').fehler);
});

test('into-group offers only groups with an insert prefix', () => {
  const g = einfuegeGruppen({ gruppen: [{ id: 'g1', name: 'RB-338 Live B' }, { id: 'g2', name: 'Drums' }, { id: 'g3', name: 'TAKT-16 Hats' }] });
  assert.deepEqual(g.map((x) => x.id), ['g1', 'g3']);
  assert.deepEqual(einfuegeGruppen(null), []);
});

test('request body: exactly one of kette and lauf, group only when chosen', () => {
  const live = { art: 'live', platz: 2, typ: 'rb338', name: 'Live B', muster: [1] };
  assert.deepEqual(arrangementKoerper({ rev: 4, quelle: live, modus: 'kette', kette: [1, 2], abBeat: 8, gruppeId: '' }),
    { rev: 4, quelle: { art: 'live', platz: 2 }, ab_beat: 8, kette: [1, 2] });
  assert.deepEqual(arrangementKoerper({ rev: 4, quelle: live, modus: 'lauf', kette: [1], lauf: 3, abBeat: 0, gruppeId: 'g1' }),
    { rev: 4, quelle: { art: 'live', platz: 2 }, ab_beat: 0, lauf: 3, gruppe_id: 'g1' });
  assert.deepEqual(arrangementKoerper({ rev: 1, quelle: { art: 'modul', slug: 'hats', name: 'Hats' }, modus: 'kette', kette: [1], abBeat: 0 }).quelle, { art: 'modul', slug: 'hats' });
});

test('report: one line plus hints (silent tracks, kit knobs, live turns)', () => {
  const b = { gruppe_name: 'RB-338 Live B', spuren: [{ name: 'RB1', clips: 3, verbunde: 1 }], stumm: ['T2'], beats: 24,
    hinweise: ['live knob turns are not part of the arrangement', 'RB1: decay changes across the sequence (0.42 .. 0.80); the arrangement holds 0.42'] };
  const z = berichtZeilen(b);
  assert.equal(z.zeile, 'Group "RB-338 Live B": 1 track, 3 clips (1 linked), 24 beats (one undo step)');
  assert.deepEqual(z.hinweise, ['Silent tracks not created: T2', ...b.hinweise]);
  assert.match(berichtZeilen(undefined).zeile, /one undo step/);
});

test('refusal texts are in FEHLER_TEXT, English', () => {
  for (const g of Object.keys(MASCHINE_ARRANGEMENT_FEHLER)) {
    assert.equal(FEHLER_TEXT[g], MASCHINE_ARRANGEMENT_FEHLER[g]);
    assert.doesNotMatch(FEHLER_TEXT[g], /[äöüÄÖÜß]/);
    assert.equal(fehlerText({ status: 409, j: { fehler: g } }), FEHLER_TEXT[g]);
  }
});

// --- binder with a minimal fake DOM
function fakeDom() {
  const mk = (tag) => {
    const e = { tag, dataset: {}, children: [], listeners: {}, hidden: false, value: '', textContent: '', disabled: false, className: '', classList: { toggle() {} },
      append(...k) { this.children.push(...k); }, replaceChildren(...k) { this.children = k; }, before() {}, after() {}, setAttribute() {},
      addEventListener(n, f) { (this.listeners[n] ??= []).push(f); } };
    return e;
  };
  const alle = (e, f, o = []) => { if (f(e)) o.push(e); for (const k of e.children) alle(k, f, o); return o; };
  return { mk, alle };
}
test('binder: opens with the sources, writes one POST with the chain, shows the report line', async () => {
  const { mk, alle } = fakeDom();
  globalThis.document = { createElement: mk };
  const posts = [], meldungen = [];
  const st = { slug: 'p', projekt: { rev: 7, taktart: [4, 4], gruppen: [] }, kopfBeat: 9, start: 0 };
  const ctx = {
    st, $: () => mk('x'), beimProjekt: [], schreiber: { leerWarten: async () => {} }, ladeAktuell() {}, fehlerText,
    melde: (t, f) => meldungen.push([t, !!f]),
    holeGet: async (w) => w === '/proj/maschinen'
      ? { status: 200, j: { quellen: [{ art: 'live', platz: 2, typ: 'rb338', name: 'Live B', muster: [1, 2], laeufe: 0 }] } }
      : { status: 200, j: { laeufe: [] } },
    holeJson: async (w, k) => { posts.push([w, k]); return { status: 200, j: { rev: 8, bericht: { gruppe_name: 'RB-338 Live B', spuren: [{ name: 'RB1', clips: 2, verbunde: 1 }], stumm: [], hinweise: ['live knob turns are not part of the arrangement'], beats: 12 } } }; },
  };
  const sektion = [];
  globalThis.document.createElement = (t) => { const e = mk(t); sektion.push(e); return e; };
  bindeMaschineArrangement(ctx);
  ctx.beimProjekt[0]();
  const knopf = sektion.find((e) => e.dataset.p === 'ma-oeffnen');
  const dialog = sektion.find((e) => e.dataset.p === 'ma-dialog');
  assert.equal(knopf.disabled, false);
  await knopf.listeners.click[0]();
  assert.equal(dialog.hidden, false);
  const sel = (p) => alle(dialog, (e) => e.dataset.p === p)[0];
  sel('ma-kette').value = '1 1 2';
  assert.equal(sel('ma-pos').value, '8');
  await sel('ma-los').listeners.click[0]();
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0], ['/proj/maschine_arrangement', { rev: 7, quelle: { art: 'live', platz: 2 }, ab_beat: 8, kette: [1, 1, 2] }]);
  assert.equal(meldungen.at(-1)[0], 'Group "RB-338 Live B": 1 track, 2 clips (1 linked), 12 beats (one undo step). live knob turns are not part of the arrangement');
  assert.equal(dialog.hidden, true);
  // a bad chain sends nothing
  await knopf.listeners.click[0]();
  sel('ma-kette').value = '1 17';
  await sel('ma-los').listeners.click[0]();
  assert.equal(posts.length, 1); assert.equal(meldungen.at(-1)[1], true);
  // the page's message line lies behind the dialog: the dialog says it itself
  assert.equal(sel('ma-fehler').textContent, meldungen.at(-1)[0]);
  sel('ma-kette').value = '';
  await sel('ma-los').listeners.click[0]();
  assert.match(sel('ma-fehler').textContent, /^The chain is empty/);
  delete globalThis.document;
});

test('sketch: body without position and group; the report names form, sections and moves', () => {
  const box = { art: 'modul', slug: 'b', name: 'Box' };
  assert.deepEqual(arrangementKoerper({ rev: 3, quelle: box, modus: 'sketch', form: 'club', minutes: 6, abBeat: 8, gruppeId: 'g1' }),
    { rev: 3, quelle: { art: 'modul', slug: 'b' }, form: 'club', minutes: 6 });
  const r = berichtZeilen({ form: 'club', form_name: 'Club techno', gruppe_name: 'Box', bars: 192, spuren: [{ name: 'T1', clips: 9, verbunde: 2 }], stumm: [],
    sections: [{ name: 'INTRO', bar: 1, bars: 16 }, { name: 'DROP', bar: 17, bars: 32 }], moves: ['filter on T5'], hinweise: ['x'], beats: 768 });
  assert.equal(r.zeile, 'Sketch "Club techno" in group "Box": 192 bars, 1 track (one undo step)');
  assert.deepEqual(r.hinweise, ['INTRO 16, DROP 32', 'Moves: filter on T5', 'x']);
});

test('binder: the SKETCH key takes the form that suits the box and writes box, form and length', async () => {
  const { mk, alle } = fakeDom();
  const posts = [], sektion = [];
  globalThis.document = { createElement: (t) => { const e = mk(t); sektion.push(e); return e; } };
  const st = { slug: 'p', projekt: { rev: 2, taktart: [4, 4], gruppen: [] } };
  const ctx = {
    st, $: () => mk('x'), beimProjekt: [], schreiber: { leerWarten: async () => {} }, ladeAktuell() {}, fehlerText, melde() {},
    holeGet: async () => ({ status: 200, j: { quellen: [{ art: 'modul', slug: 'b', typ: 'frei', name: 'Box', muster: [1], form: 'schranz' }],
      forms: [{ id: 'club', name: 'Club techno' }, { id: 'schranz', name: 'Schranz' }], minutes: [4, 6, 7] } }),
    holeJson: async (w, k) => { posts.push([w, k]); return { status: 200, j: { rev: 3 } }; },
  };
  bindeMaschineArrangement(ctx);
  ctx.beimProjekt[0]();
  const knopf = sektion.find((e) => e.dataset.p === 'ma-sketch');
  const dialog = sektion.find((e) => e.dataset.p === 'ma-dialog');
  assert.equal(knopf.disabled, false);
  await knopf.listeners.click[0]();
  const sel = (p) => alle(dialog, (e) => e.dataset.p === p)[0];
  assert.equal(sel('ma-form').value, 'schranz');
  assert.equal(sel('ma-pos'), undefined, 'a sketch asks for no position');
  sel('ma-min-7').listeners.click[0]();
  await sel('ma-los').listeners.click[0]();
  assert.deepEqual(posts, [['/proj/maschine_arrangement', { rev: 2, quelle: { art: 'modul', slug: 'b' }, form: 'schranz', minutes: 7 }]]);
  assert.equal(dialog.hidden, true);
  delete globalThis.document;
});

test('the source list says the box type in English', async () => {
  const { quellenText } = await import('../public/production/machine_arrangement.js');
  assert.equal(quellenText({ art: 'live', platz: 1, typ: 'frei', name: 'Live A' }), 'Live A (free box)');
  assert.equal(quellenText({ art: 'modul', typ: 'takt16', name: 'Break' }), 'Module Break (TAKT-16)');
});
