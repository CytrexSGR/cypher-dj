// INHALT (content lane, C13): clicks on the lane against an element and an adapter made of stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bindeInhaltLane, stueckFuerSegment, BIS_ENDE } from '../public/inhalt/operation.js';
import { bereichsSicht } from '../inhalt/area_view.ts';
import { baueLane } from '../public/inhalt/geometrie.js';
import { sicht } from './inhalt_fixture.mjs';

function aufbau({ antwort = null, s = sicht() } = {}) {
  const handler = new Map(), editor = [], stuecke = [], zeichen = [];
  const adapter = {
    sicht: () => s,
    oeffneEditor: (art, vorgabe, wo) => { editor.push({ art, vorgabe, wo }); return Promise.resolve(typeof antwort === 'function' ? antwort(art) : antwort); },
    korrigiere: (art, stueck) => { stuecke.push({ art, stueck }); return Promise.resolve(); },
    neuZeichnen: () => zeichen.push(1),
  };
  const element = { addEventListener: (n, f) => handler.set(n, f), removeEventListener: (n) => handler.delete(n) };
  const b = bindeInhaltLane(element, adapter);
  const l = baueLane(s ?? sicht());
  const klick = async (x, y, o = {}) => { await handler.get('pointerdown')({ button: 0, offsetX: x, offsetY: y, clientX: x + 100, clientY: y + 50, ...o }); };
  return { b, klick, editor, stuecke, zeichen, handler, l };
}

test('an incomplete adapter is refused', () => {
  assert.throws(() => bindeInhaltLane({ addEventListener() {} }, { sicht() {} }), /lacks: oeffneEditor, korrigiere, neuZeichnen/);
});

test('a click on nothing, a beat, a gap or with another button asks nothing', async () => {
  const t = aufbau();
  await t.klick(80, 5); await t.klick(100, t.l.zeilen.akkord[0] + 3); await t.klick(500, 5); await t.klick(42, 5, { button: 2 });
  assert.equal(t.editor.length, 0);
});

test('the editor gets kind, the stored entry without view fields, and the place', async () => {
  const t = aufbau();
  await t.klick(100, t.l.zeilen.tonart[0] + 3);
  assert.equal(t.editor[0].art, 'tonarten');
  assert.equal(t.editor[0].vorgabe.name, 'C major');
  for (const k of ['grad', 'beat', 'quell_s', 'kopie']) assert.ok(!(k in t.editor[0].vorgabe), k);
  assert.deepEqual(t.editor[0].wo, { x: 200, y: t.l.zeilen.tonart[0] + 53, art: 'tonart', index: 0 });
  assert.equal(t.stuecke.length, 0, 'cancelled: nothing written');
  assert.equal(t.zeichen.length, 0);
});

test('saving a key: range from the segment in source seconds, one entry, grade justiert', async () => {
  const neu = { grundton: -3, name: 'A minor' };
  const t = aufbau({ antwort: { eintrag: neu } });
  await t.klick(100, t.l.zeilen.tonart[0] + 3);
  assert.equal(t.stuecke.length, 1);
  const { art, stueck } = t.stuecke[0];
  assert.equal(art, 'tonarten');
  assert.deepEqual(stueck.bereich, [0, 2], 'first segment starts at 0 and ends at the next entry second');
  assert.equal(stueck.grad, 'justiert');
  assert.equal(stueck.eintraege.length, 1);
  assert.deepEqual([stueck.eintraege[0].grundton, stueck.eintraege[0].name, stueck.eintraege[0].s, stueck.eintraege[0].viertel], [-3, 'A minor', 0, 0]);
  assert.ok(!('grad' in stueck.eintraege[0]) && !('beat' in stueck.eintraege[0]));
  assert.equal(t.zeichen.length, 1);
});

test('the last segment reaches beyond the source; a later segment starts at its own second', async () => {
  const t = aufbau({ antwort: { eintrag: { name: 'E minor', grundton: 1 } } });
  await t.klick(250, t.l.zeilen.tonart[0] + 3);
  assert.deepEqual(t.stuecke[0].stueck.bereich, [2, BIS_ENDE]);
});

test('a chord piece ends at the next entry even when that is a gap entry', async () => {
  const t = aufbau({ antwort: { eintrag: { name: 'Cm' } } });
  await t.klick(40, t.l.zeilen.akkord[0] + 3);
  const { art, stueck } = t.stuecke[0];
  assert.equal(art, 'akkorde');
  assert.deepEqual(stueck.bereich, [0, 1]);
  assert.equal(stueck.eintraege[0].name, 'Cm');
});

test('confirm re-sends the same entry with grade bestaetigt, changing nothing', async () => {
  const t = aufbau({ antwort: { aktion: 'bestaetigen' } });
  await t.klick(250, t.l.zeilen.akkord[0] + 3);
  const { art, stueck } = t.stuecke[0];
  assert.equal(art, 'akkorde');
  assert.equal(stueck.grad, 'bestaetigt');
  assert.deepEqual(stueck.bereich, [2, BIS_ENDE]);
  assert.equal(stueck.eintraege[0].name, 'G');
  assert.equal(stueck.eintraege[0].s, 2);
});

test('an editor answer with neither entry nor a known action writes nothing', async () => {
  const t = aufbau({ antwort: {} });
  await t.klick(100, t.l.zeilen.tonart[0] + 3);
  const u = aufbau({ antwort: { aktion: 'zerstoere' } });
  await u.klick(100, u.l.zeilen.tonart[0] + 3);
  assert.equal(t.stuecke.length + u.stuecke.length, 0);
});

test('bar 1 here: a takte piece at the clicked beat quarter and a beats piece with eins moved', async () => {
  const t = aufbau({ antwort: { aktion: 'speichern' } });
  await t.klick(200, 5);                        // beat index 5, quarter 5.2, source second 2.6
  assert.deepEqual(t.editor[0].vorgabe, { beat: 5, quell_s: 2.6, viertel: 5.2 });
  assert.equal(t.stuecke.length, 2);
  const [a, b] = t.stuecke;
  assert.equal(a.art, 'takte');
  assert.deepEqual(a.stueck.eintraege, [{ zaehler: 4, nenner: 4, s: 2.6, viertel: 5.2 }]);
  assert.equal(a.stueck.grad, 'justiert');
  assert.equal(b.art, 'beats');
  assert.deepEqual(b.stueck.eintraege.map((e) => e.eins), [false, true, false, false, false, true, false, false], 'every 4th beat from index 5 backwards and forwards: 1 and 5');
  assert.equal(b.stueck.eintraege[5].s, 2.6);
  assert.ok(b.stueck.bereich[0] <= 0.1 && b.stueck.bereich[1] > 3.6);
});

test('bar 1 at another beat moves the pattern', async () => {
  const s = sicht();
  s.arten.beats.eintraege[2].eins = true;       // user clicks a bar line that is at index 2 now
  const t = aufbau({ s, antwort: { aktion: 'speichern' } });
  await t.klick(80, 5);
  assert.deepEqual(t.stuecke[1].stueck.eintraege.map((e) => e.eins), [false, false, true, false, false, false, true, false]);
});

test('bar 1 here needs the quarter from the view: without it nothing is written', async () => {
  const s = sicht();
  delete s.arten.beats.eintraege[1].viertel;
  const t = aufbau({ s, antwort: { aktion: 'speichern' } });
  await t.klick(40, 5);
  assert.equal(t.stuecke.length, 0);
});

test('confirming a downbeat confirms the bars and the beats of the view', async () => {
  const t = aufbau({ antwort: { aktion: 'bestaetigen' } });
  await t.klick(40, 5);
  assert.deepEqual(t.stuecke.map((x) => [x.art, x.stueck.grad]), [['takte', 'bestaetigt'], ['beats', 'bestaetigt']]);
  assert.equal(t.stuecke[1].stueck.eintraege.length, 8);
});

test('a null view does nothing; after beende the element no longer reacts', async () => {
  const t = aufbau();
  t.b.beende();
  assert.equal(t.handler.has('pointerdown'), false);
  const n = aufbau({ s: null });
  await n.klick(40, 5);
  assert.equal(n.editor.length + n.stuecke.length, 0);
});

// The real region view in front of the real click code: a trimmed or looped clip must not change the source outside what it shows.
const TEMPO = { art: 'tempo', grad: 'erkannt', erzeuger: {}, eintraege: [{ s: 0, viertel: 0 }, { s: 200, viertel: 400 }] };
const quelle = (art, eintraege) => ({ art, grad: 'erkannt', erzeuger: {}, eintraege });
const akkorde = (...ss) => quelle('akkorde', ss.map((s) => ({ grundton: 0, bass: 0, intervalle: [1, 0, 0, 0, 2, 0, 0, 3, 0, 0, 0, 0], name: `at${s}`, s, viertel: s * 2 })));
const beatListe = (bis) => quelle('beats', Array.from({ length: bis * 2 }, (_, i) => ({ s: i / 2, eins: i % 4 === 0, konf: null })));
const takte = (...paare) => quelle('takte', paare.map(([s, zaehler]) => ({ zaehler, nenner: 4, s, viertel: s * 2 })));
const clipSicht = (clip, us) => ({ ...sicht(), px_je_beat: 40, von_beat: 0, bis_beat: clip.laenge_beats,
  arten: Object.fromEntries(us.map((u) => [u.art, bereichsSicht({ id: 'c1', art: 'audio', start_beat: 0, ...clip }, 120, u, TEMPO)])) });
const GETRIMMT = { offset_s: 70, laenge_beats: 120 };                  // source seconds 70..130 at 120 BPM
const LOOP = { offset_s: 0, loop_beats: 80, laenge_beats: 240 };       // source seconds 0..40, three passes

test('trimmed clip: the first and the last shown chord end at their neighbours in the SOURCE, not at 0 and beyond the source', () => {
  const s = clipSicht(GETRIMMT, [akkorde(0, 30, 60, 90, 120, 150)]);
  assert.deepEqual(s.arten.akkorde.eintraege.map((e) => e.name), ['at60', 'at90', 'at120']);
  assert.deepEqual([0, 1, 2].map((i) => stueckFuerSegment(s, 'akkorde', i, 'justiert').bereich), [[60, 90], [90, 120], [120, 150]]);
  const kurz = clipSicht({ offset_s: 70, laenge_beats: 8 }, [akkorde(0, 30, 60, 90)]);   // only the carried chord is in view
  assert.deepEqual(stueckFuerSegment(kurz, 'akkorde', 0, 'justiert').bereich, [60, 90]);
  const ganz = clipSicht({ offset_s: 0, laenge_beats: 400 }, [akkorde(1, 30)]);           // the whole source: 0 and beyond, as before
  assert.deepEqual([0, 1].map((i) => stueckFuerSegment(ganz, 'akkorde', i, 'justiert').bereich), [[0, 30], [30, BIS_ENDE]]);
  const entry = stueckFuerSegment(s, 'akkorde', 0, 'justiert').eintraege[0];
  assert.deepEqual(Object.keys(entry).sort(), ['bass', 'grundton', 'intervalle', 'name', 's', 'viertel'], 'only stored fields go into a piece');
});

test('looped clip: a chord of any pass gets the range of the source', () => {
  const s = clipSicht(LOOP, [akkorde(0, 30)]);
  assert.equal(s.arten.akkorde.eintraege.length, 6);
  for (const i of [0, 1, 2, 3, 4, 5]) assert.deepEqual(stueckFuerSegment(s, 'akkorde', i, 'justiert').bereich, i % 2 ? [30, BIS_ENDE] : [0, 30], `entry ${i}`);
});

const steigend = (l) => l.every((e, i) => i === 0 || e.s > l[i - 1].s);

test('looped clip: BAR 1 HERE and CONFIRM write every beat once, in source order, in every pass', async () => {
  const vonZwei = beatListe(100);
  vonZwei.eintraege.forEach((e, i) => { e.eins = i % 4 === 1; });     // bar one on the second beat of the source
  const us = [vonZwei, takte([0, 4])];
  for (const aktion of ['speichern', 'bestaetigen']) {
    const s = clipSicht(LOOP, us);
    const t = aufbau({ s, antwort: { aktion } });
    await t.klick(40 * 81, 5);                                       // the second pass, its second beat: source second 0.5
    const [a, b] = t.stuecke;
    assert.deepEqual([a.art, b.art], ['takte', 'beats']);
    assert.equal(a.stueck.eintraege.length, 1);
    assert.equal(b.stueck.eintraege.length, 80);
    assert.ok(steigend(b.stueck.eintraege), `${aktion}: positions strictly increasing`);
    assert.deepEqual(b.stueck.bereich, [0, 39.5 + 1e-6]);
    if (aktion === 'speichern') assert.deepEqual(b.stueck.eintraege.slice(0, 6).map((e) => e.eins), [false, true, false, false, false, true]);
  }
});

test('trimmed clip: confirming a bar line leaves the meter entries outside the clip alone', async () => {
  const s = clipSicht(GETRIMMT, [beatListe(180), takte([0, 4], [90, 3], [150, 4])]);
  assert.equal(s.arten.takte.eintraege.length, 1, 'bar 1 of the source is not in view');
  const t = aufbau({ s, antwort: { aktion: 'bestaetigen' } });
  await t.klick(0, 5);
  assert.deepEqual(t.stuecke[0].stueck.bereich, [90, 150]);
  assert.deepEqual(t.stuecke[0].stueck.eintraege, [{ zaehler: 3, nenner: 4, s: 90, viertel: 180 }]);
});

test('no view-only field reaches a piece: no viertel in beats entries, no angeschnitten in segment entries (the entries of the contract are strict)', async () => {
  const s = sicht();
  s.arten.tonarten.eintraege[1].angeschnitten = true;
  const t = aufbau({ s, antwort: (art) => (art === 'takt' ? { aktion: 'speichern' } : { aktion: 'bestaetigen' }) });
  await t.klick(40, 5);
  assert.ok(t.stuecke.every((x) => x.stueck.eintraege.every((e) => !('viertel' in e) || x.art === 'takte')), 'viertel only on takte entries');
  t.stuecke.length = 0;
  await t.klick(100 + 200, t.l.zeilen.tonart[0] + 3);   // second key segment
  assert.equal(t.stuecke[0].art, 'tonarten');
  assert.ok(!('angeschnitten' in t.stuecke[0].stueck.eintraege[0]));
});
