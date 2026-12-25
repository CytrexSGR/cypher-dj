import test from 'node:test';
import assert from 'node:assert/strict';
import { dekodiere } from '../../contract/mock_core/osc.mjs';
import { kompiliere } from '../src/compile.mjs';
import { Planer } from '../src/planner.mjs';
import { teile } from '../src/window.mjs';

// Kit wie kit.json: bd:0 → 0, hh:0 → 1, hh:1 → 2
const KIT = { name: 't', note: new Map([['bd:0', 0], ['hh:0', 1], ['hh:1', 2]]), bank: new Map([['bd', 1], ['hh', 2]]) };
const m = (t) => kompiliere(t).muster;

function welt() {
  const bundles = [];
  const p = new Planer({ strom: 1, kit: KIT, sende: (b) => bundles.push(b), jetztUs: () => 0 });
  const fenster = () => bundles.map((b) => {
    const d = dekodiere(b);
    const [kopf, ...evs] = d.elemente;
    return { groesse: b.length, ab: kopf.werte[4], bis: kopf.werte[5], sendung: kopf.werte[1], kappe: kopf.werte[3],
      evs: evs.map((e) => ({ muster: e.werte[1], note: e.werte[3], beat: e.werte[4], velocity: e.werte[6] })) };
  });
  return { p, bundles, fenster };
}

test('a long set of pattern changes keeps only what can still sound, and after a kern restart the current pattern plays', () => {
  const w = welt();
  const bd = m('s("bd*4")'), hh = m('s("hh*4")');
  w.p.setze(bd, -Infinity);
  for (let i = 1; i <= 200; i++) w.p.setze(i % 2 ? hh : bd, 8 * i);   // the change applies at the next bar, 8 i + 4
  assert.ok(w.p.plan.length <= 2, `${w.p.plan.length} entries after 200 changes`);
  // the pattern before the last change still sounds up to its bar, the new one from there on
  w.p.setze(hh, 2000);
  w.p.horizont = -Infinity;
  w.bundles.length = 0;
  w.p.takt(499);   // beats 2000 to 2008: bd up to 2004, hh from there
  assert.deepEqual(w.fenster().flatMap((x) => x.evs.map((e) => e.note)), [0, 0, 0, 0, 1, 1, 1, 1]);
  w.p.setze(bd, 3000);   // current: bd, the one before: hh, with its change bar still ahead of a clock that starts again
  w.p.vergiss();   // the kern counts from 0 again
  w.bundles.length = 0;
  w.p.takt(0);
  assert.deepEqual(w.fenster().flatMap((x) => x.evs.map((e) => e.note)), Array(8).fill(0), 'the current pattern, not silence or an old one');
});

test('takt(0) schickt die Takte 2 und 3 (Beats 4 bis 12) lückenlos', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(0);
  const f = w.fenster();
  assert.equal(f[0].ab, 4);
  assert.equal(f.at(-1).bis, 12);
  assert.deepEqual(f.flatMap((x) => x.evs.map((e) => e.beat)), [4, 5, 6, 7, 8, 9, 10, 11]);
  assert.ok(f.every((x) => x.evs.every((e) => e.note === 0 && e.muster === 1)));
});

test('dichtes Muster: jedes Bundle <= 1400 Bytes und <= 20 Ereignisse, Teilfenster lückenlos', () => {
  const w = welt();
  w.p.setze(m('s("hh*16, bd*4")'), -Infinity);
  w.p.takt(0);
  const f = w.fenster();
  assert.ok(f.length >= 2);
  assert.ok(f.every((x) => x.groesse <= 1400 && x.evs.length <= 20), JSON.stringify(f.map((x) => [x.groesse, x.evs.length])));
  for (let i = 1; i < f.length; i++) assert.equal(f[i].ab, f[i - 1].bis);
  assert.equal(f.flatMap((x) => x.evs).length, 2 * (16 + 4) * 1);   // 2 Takte · 20 Ereignisse
});

test('Wechsel bei Beat 10,3 gilt ab Beat 12 und ersetzt das schon geschickte [12, 20)', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(2);                                   // Beat 8: schickt [12, 20)
  w.bundles.length = 0;
  const ab = w.p.setze(m('s("hh*2")'), 10.3);
  assert.equal(ab, 12);
  const f = w.fenster();
  assert.equal(f[0].ab, 12);
  assert.equal(f.at(-1).bis, 20);
  assert.deepEqual(f.flatMap((x) => x.evs.map((e) => [e.beat, e.note, e.muster])),
    [[12, 1, 2], [14, 1, 2], [16, 1, 2], [18, 1, 2]]);
});

test('Wechsel kurz vor dem Takt (11,9) gilt erst ab dem nächsten (16)', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(2);
  assert.equal(w.p.setze(m('s("hh*2")'), 11.9), 16);
});

test('unbekannter Klang wird gemeldet und nicht geschickt; gain wird velocity; n wählt im Bank-Ring', () => {
  const w = welt();
  w.p.setze(m('s("bd xyz hh:1 hh:3").gain("0.5 1 1 1")'), -Infinity);
  const unbekannt = w.p.takt(0);
  assert.deepEqual([...unbekannt], ['xyz']);
  const evs = w.fenster().flatMap((x) => x.evs).filter((e) => e.beat < 8);
  assert.deepEqual(evs.map((e) => [e.beat, e.note]), [[4, 0], [6, 2], [7, 2]]);   // hh:3 → 3 mod 2 = hh:1
  assert.equal(evs[0].velocity, 1, 'gain is no longer folded into velocity on a kit stream (W2-D)');
});

test('Negativ-Kontrolle: ohne Muster ein leeres Fenster (Stille ersetzt), keine Ereignisse', () => {
  const w = welt();
  w.p.takt(0);
  const f = w.fenster();
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].ab, f[0].bis, f[0].evs.length], [4, 12, 0]);
});

test('teile: was auf einem Beat nicht in ein Bundle passt, ist ein Fehler', () => {
  const evs = Array.from({ length: 22 }, () => ({ beat: 4, param: [] }));   // 22 · 60 > 1 312
  assert.throws(() => teile(evs, 4, 8), /passen auf Beat 4 nicht in ein Bundle/);
  assert.equal(teile(evs.slice(0, 21), 4, 8).length, 1);                    // 21 · 60 = 1 260 passt
});

// Scheibe 3 (§4.8 Parameter-Schwanz): begin/end aus Strudel kommen als Paare (nr, wert) an /erz/ev, nur wenn ungleich
// der Vorgabe; Bundle-Größe nach Bytes; unbekannte Strudel-Felder werden gemeldet, nicht still verschluckt.
test('begin/end werden als Schwanz geschickt, Vorgabewerte nicht', () => {
  const w = welt();
  w.p.setze(m('s("bd bd").begin("0 0.5").end("1 0.75")'), -Infinity);
  w.p.takt(0);
  const els = w.bundles.flatMap((b) => dekodiere(b).elemente.slice(1)).filter((e) => e.werte[4] < 8);   // zwei Schläge je Takt: Beat 4 und 6
  assert.deepEqual(els.map((e) => [e.werte[4], e.typen, e.werte.slice(7)]),
    [[4, 'iiiiddf', []], [6, 'iiiiddfifif', [0, 0.5, 1, 0.75]]]);
});

test('slice(4, …) wird zu begin/end je Stück', () => {
  const w = welt();
  w.p.setze(m('s("bd*4").slice(4, "0 2 1 3")'), -Infinity);
  w.p.takt(0);
  const els = w.bundles.flatMap((b) => dekodiere(b).elemente.slice(1)).filter((e) => e.werte[4] < 8);
  const par = els.map((e) => Object.fromEntries(Array.from({ length: (e.werte.length - 7) / 2 }, (_, k) => [e.werte[7 + 2 * k], e.werte[8 + 2 * k]])));
  assert.deepEqual(par.map((x) => [x[0] ?? 0, x[1] ?? 1]), [[0, 0.25], [0.5, 0.75], [0.25, 0.5], [0.75, 1]]);
});

test('Bundles bleiben mit Schwanz unter 1 400 Bytes und lückenlos', () => {
  const w = welt();
  w.p.setze(m('s("hh*16, bd*4").begin(0.1).end(0.9)'), -Infinity);
  w.p.takt(0);
  const f = w.fenster();
  assert.ok(f.every((x) => x.groesse <= 1400), JSON.stringify(f.map((x) => x.groesse)));
  for (let i = 1; i < f.length; i++) assert.equal(f[i].ab, f[i - 1].bis);
  assert.equal(f.flatMap((x) => x.evs).length, 40);
});

test('unbekannte Strudel-Felder werden gemeldet (hpenv), bekannte nicht (speed seit P3-kit, crush seit W2-D)', () => {
  const w = welt();
  w.p.setze(m('s("bd").speed(2).crush(4).hpenv(2).begin(0.5).gain(0.8)'), -Infinity);
  w.p.takt(0);
  assert.deepEqual([...w.p.felder], ['hpenv']);
});

// Task 1.4 Review Fund 1: Felder sammeln über alle Takte des Musters, nicht nur bis zur ersten Meldung
test('Felder eines späten Zweigs (alle 4 Takte) kommen nach dem ersten Takt noch dazu', () => {
  const w = welt();
  w.p.setze(m('stack(s("bd").hpenv(2), s("<~ ~ ~ bd>").size(0.3))'), -Infinity);
  w.p.takt(0);
  assert.deepEqual([...w.p.felder], ['hpenv']);
  for (let n = 1; n < 6; n++) w.p.takt(n);
  assert.deepEqual([...w.p.felder].sort(), ['hpenv', 'roomsize']);
});

// Fund 2: ein neues Muster verdrängt die Felder des alten
test('zwei Musterwechsel vor dem nächsten Takt: Felder des verdrängten Musters sind weg', () => {
  const w = welt();
  w.p.setze(m('s("bd")'), -Infinity);
  w.p.takt(0);
  w.p.setze(m('s("bd").hpenv(2)'), 1);
  w.p.setze(m('s("bd").gain(0.8)'), 1.5);
  w.p.takt(1);
  assert.deepEqual([...w.p.felder], []);
});

test('slice meldet keine Felder (Strudels internes _slices ist kein Parameter)', () => {
  const w = welt();
  w.p.setze(m('s("bd*4").slice(4, "0 1 2 3")'), -Infinity);
  w.p.takt(0);
  assert.deepEqual([...w.p.felder], []);
});

// Bug t_bffc3708 (2) (live jam 2026-11-07): `stille` writes `silence` into every stream. The window of the silence only replaced
// events that had not started; a note that was already sounding (hartsync-lead on erz/3, long note) rang on to the end of its own
// duration, nothing told the kern to end it. A silent pattern now ships its first window with kappe = 1 (/erz/fenster 4th field):
// the kern ends the notes of the stream that still sound at ab_beat. Patterns that are not silent never set it.
const MIDI = { midi: true };
function midiWelt() {
  const bundles = [];
  const p = new Planer({ strom: 3, kit: MIDI, sende: (b) => bundles.push(b), jetztUs: () => 0 });
  const kappen = () => bundles.map((b) => { const [kopf, ...evs] = dekodiere(b).elemente; return { ab: kopf.werte[4], bis: kopf.werte[5], kappe: kopf.werte[3], n: evs.length }; });
  return { p, bundles, kappen };
}

test('held note, then silence at beat 10.3: the replacing window [12, 20) carries kappe = 1 and no events', () => {
  const w = midiWelt();
  w.p.setze(m('note("c3").slow(4)'), -Infinity);   // one note of 16 beats
  w.p.takt(2);                                     // beat 8: ships [12, 20)
  w.bundles.length = 0;
  assert.equal(w.p.setze(m('silence'), 10.3), 12);
  assert.deepEqual(w.kappen(), [{ ab: 12, bis: 20, kappe: 1, n: 0 }]);
});

test('the flag sits on the replacing window only; the bar windows after it do not repeat it', () => {
  const w = midiWelt();
  w.p.setze(m('note("c3*16")'), -Infinity);
  w.p.takt(2);
  w.bundles.length = 0;
  w.p.setze(m('silence'), 10.3);
  assert.deepEqual(w.kappen().map((x) => x.kappe), [1]);   // silence is one empty window
  w.p.takt(3);
  assert.ok(w.kappen().slice(1).every((x) => x.kappe === 0), JSON.stringify(w.kappen()));
});

test('negative controls: a pattern with notes never sets kappe, neither does a plain bar window, nor the very first pattern', () => {
  const w = midiWelt();
  w.p.setze(m('note("c3").slow(4)'), -Infinity);
  w.p.takt(0);
  w.p.takt(1);
  w.p.setze(m('note("e3 g3")'), 5.0);
  w.p.takt(2);
  assert.ok(w.kappen().every((x) => x.kappe === 0), JSON.stringify(w.kappen()));
  const e = midiWelt();
  e.p.setze(m('silence'), -Infinity);   // nothing was shipped yet, nothing can ring
  e.p.takt(0);
  assert.ok(e.kappen().every((x) => x.kappe === 0), JSON.stringify(e.kappen()));
});

test('silence in other spellings is silence too (s("~"), note("~ ~")); a pattern with an onset within 16 bars of ab is not', () => {
  for (const [text, still] of [['silence', true], ['s("~")', true], ['note("~ ~")', true], ['note("c3 ~ ~ ~").slow(4)', false], ['note("c3")', false]]) {
    const w = midiWelt();
    w.p.setze(m('note("c3").slow(4)'), -Infinity);
    w.p.takt(2);
    w.bundles.length = 0;
    w.p.setze(m(text), 10.3);
    assert.equal(w.kappen()[0].kappe, still ? 1 : 0, text);
  }
});

// Review t_bffc3708 Minor 3: istStille asks cycle by cycle and stops at the first onset (a dense stack costs one cycle, not 16, before the window goes out)
test('istStille stops at the first cycle with an onset; a silent pattern is asked 16 cycles in a row from ab / 4, not from cycle 0', () => {
  const p = new Planer({ strom: 3, kit: MIDI, sende: () => {}, jetztUs: () => 0 });
  const fragen = [];
  const mit = (ab_zyklus) => ({ queryArc: (a, b) => { fragen.push([a, b]); return a <= ab_zyklus && ab_zyklus < b ? [{ hasOnset: () => true }] : []; } });
  assert.equal(p.istStille(mit(3), 12), false);
  assert.deepEqual(fragen, [[3, 4]], 'an onset in the very first cycle: one query');
  fragen.length = 0;
  assert.equal(p.istStille(mit(5), 12), false);
  assert.deepEqual(fragen, [[3, 4], [4, 5], [5, 6]], 'stops in the cycle that has the onset');
  fragen.length = 0;
  assert.equal(p.istStille(mit(18), 12), false);   // the last cycle of the 16 from cycle 3 is 18
  assert.equal(fragen.length, 16);
  fragen.length = 0;
  assert.equal(p.istStille(mit(19), 12), true);    // cycle 19 is one too far
  assert.equal(fragen.length, 16);
  assert.deepEqual([fragen[0], fragen.at(-1)], [[3, 4], [18, 19]]);
  fragen.length = 0;
  assert.equal(p.istStille(mit(0), -Infinity), false);   // no ab yet (first pattern): from cycle 0
  assert.deepEqual(fragen, [[0, 1]]);
});

test('a sparse pattern counts from ab, not from cycle 0: slow(32) has its onset in cycle 0, none in the 16 cycles from cycle 3', () => {
  const w = midiWelt();
  w.p.setze(m('note("c3").slow(4)'), -Infinity);
  w.p.takt(2);
  w.bundles.length = 0;
  w.p.setze(m('note("c3").slow(32)'), 10.3);   // ab = 12 = cycle 3
  assert.equal(w.kappen()[0].kappe, 1);
  const v = midiWelt();   // control: the same pattern asked from cycle 0 would have an onset; a pattern with its onset at cycle 18 is not silent
  v.p.setze(m('note("c3").slow(4)'), -Infinity);
  v.p.takt(2);
  v.bundles.length = 0;
  v.p.setze(m('note("<~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ c3>")'), 10.3);   // onset in cycle 15 (every 16)
  assert.equal(v.kappen()[0].kappe, 0);
});

test('only the first window of a split replacing range carries kappe (schicke called directly with a dense pattern)', () => {
  const w = midiWelt();
  w.p.setze(m('note("c3*16, e3*16")'), -Infinity);
  w.p.horizont = 20;
  w.p.schicke(12, 20, true);
  const k = w.kappen();
  assert.ok(k.length >= 2, `needs a split: ${k.length} window(s)`);
  assert.deepEqual(k.map((x) => x.kappe), [1, ...k.slice(1).map(() => 0)]);
});

// ---- Plan studio-taktart T1: the bar is proTakt beats ----
const evBeats = (f) => f.flatMap((x) => x.evs.map((e) => e.beat));

test('proTakt 3: takt(0) sends beats 3 to 9 without a gap', () => {
  const bundles = [];
  const p = new Planer({ strom: 1, kit: KIT, sende: (b) => bundles.push(b), jetztUs: () => 0, taktart: 3 });
  p.setze(m('s("bd*3")'), -Infinity);
  p.takt(0);
  const k = bundles.map((b) => dekodiere(b).elemente[0].werte);
  assert.equal(k[0][4], 3);
  assert.equal(k.at(-1)[5], 9);
  for (let i = 1; i < k.length; i++) assert.equal(k[i][4], k[i - 1][5]);
});

test('proTakt 3: naechsterTakt(4.9) is 6 and naechsterTakt(5.8) is 9', () => {
  const p = new Planer({ strom: 1, kit: KIT, sende: () => {}, taktart: 3 });
  assert.equal(p.naechsterTakt(4.9), 6);
  assert.equal(p.naechsterTakt(5.8), 9);
});

test('setzeTaktart(3, 12.3) after 4/4 takes effect at 15, not 16, and re-sends from 15', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(2);                                   // [12, 20) in 4/4
  w.bundles.length = 0;
  w.p.setzeTaktart(3, 12.3);
  const f = w.fenster();
  assert.equal(f[0].ab, 15);
  assert.equal(f.at(-1).bis, 21);
  assert.deepEqual(evBeats(f).slice(0, 3), [15, 15.75, 16.5]);
});

test('setzeTaktart(3, ...) replaces the window already sent beyond 15: no doubled, no missing note at the seam', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(2);
  const alt = evBeats(w.fenster());              // 12..19 in 4/4
  w.bundles.length = 0;
  w.p.setzeTaktart(3, 12.3);
  const neu = evBeats(w.fenster());
  const wirksam = [...alt.filter((b) => b < 15), ...neu];   // what the kern holds after the replacement
  const soll = [12, 13, 14];
  for (let b = 15; b < 21; b += 0.75) soll.push(b);
  assert.deepEqual(wirksam, soll);
});

test('setzeTaktart on the same value sends nothing, also on a 4/4 planer', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(2);
  w.bundles.length = 0;
  w.p.setzeTaktart(4, 12.3);
  assert.equal(w.bundles.length, 0);
  assert.equal(w.p.proTakt, 4);
});

test('setzeTaktart(4, ...) back from 3 applies at the next multiple of 4', () => {
  const bundles = [];
  const p = new Planer({ strom: 1, kit: KIT, sende: (b) => bundles.push(b), taktart: 3 });
  p.setze(m('s("bd*4")'), -Infinity);
  p.takt(3);                                     // [12, 18)
  bundles.length = 0;
  p.setzeTaktart(4, 13.1);
  assert.equal(dekodiere(bundles[0]).elemente[0].werte[4], 16);
});

test('setzeTaktart growing the bar: no silent gap when the new bar line lies beyond the window already sent', () => {
  for (const [alt, neu, takt, jetzt] of [[3, 12, 4, 13], [2, 12, 2, 5.1], [4, 12, 4, 23.8]]) {
    const bundles = [];
    const p = new Planer({ strom: 1, kit: KIT, sende: (b) => bundles.push(b), taktart: alt });
    p.setze(m('s("bd*4")'), -Infinity);
    p.takt(takt);
    const gesendet = p.horizont;
    bundles.length = 0;
    p.setzeTaktart(neu, jetzt);
    const von = p.naechsterTakt(jetzt);
    const k = bundles.map((b) => dekodiere(b).elemente[0].werte);
    assert.ok(von > gesendet || alt === 4, `case ${alt}->${neu} must reach the gap`);
    assert.ok(k.length > 0);
    assert.ok(k[0][4] <= Math.min(von, gesendet), `${alt}->${neu}: new windows start at ${k[0][4]}, old horizon ${gesendet}`);
    for (let i = 1; i < k.length; i++) assert.equal(k[i][4], k[i - 1][5]);
    assert.ok(k.at(-1)[5] >= von + 2 * neu);
  }
});

// Strudel common bar task 2: setzeAuf starts a pattern exactly at the landing beat or reports missed (null)
test('setzeAuf: exact landing beat replaces the window already sent like setze', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(2);                                   // Beat 8: sends [12, 20)
  w.bundles.length = 0;
  const nr = w.p.nr;
  assert.equal(w.p.setzeAuf(m('s("hh*2")'), 10.3, 0, 16), 16);
  assert.equal(w.p.nr, nr + 1);
  const f = w.fenster();
  assert.equal(f[0].ab, 16);
  assert.equal(f.at(-1).bis, 20);
  assert.deepEqual(f.flatMap((x) => x.evs.map((e) => [e.beat, e.note, e.muster])), [[16, 1, nr + 1], [18, 1, nr + 1]]);
});

test('setzeAuf: a landing beat closer than 0.25 beat or past is missed and changes nothing', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(2);
  w.bundles.length = 0;
  const vorher = { nr: w.p.nr, plan: w.p.plan.slice(), horizont: w.p.horizont };
  for (const jetzt of [15.8, 17, 16]) {
    assert.equal(w.p.setzeAuf(m('s("hh*2")'), jetzt, 0, 16), null, `now ${jetzt}`);
  }
  assert.equal(w.p.setzeAuf(m('s("hh*2")'), -Infinity, 0, 16), null);
  assert.equal(w.bundles.length, 0);
  assert.equal(w.p.nr, vorher.nr);
  assert.deepEqual(w.p.plan, vorher.plan);
  assert.equal(w.p.horizont, vorher.horizont);
  assert.equal(w.p.setzeAuf(m('s("hh*2")'), 15.75, 0, 16), 16);   // exactly 0.25 beat away still lands
});

test('setzeAuf on an empty plan is silent before the landing beat; a later setze drops it', () => {
  const w = welt();
  assert.equal(w.p.setzeAuf(m('s("bd*4")'), 9, 0, 24), 24);
  w.p.takt(2);                                   // Beat 8: [12, 20)
  w.p.takt(3);                                   // [16, 24)
  w.p.takt(4);                                   // [20, 28)
  const evs = w.fenster().flatMap((x) => x.evs.map((e) => e.beat));
  assert.ok(evs.length > 0 && evs.every((b) => b >= 24), JSON.stringify(evs));
  assert.equal(w.p.setze(m('s("hh*2")'), 10.3), 12);   // a second PLAY replaces the group entry at 24 as today
  assert.deepEqual(w.p.plan.map((p) => p.ab), [12]);
});

// Rollslip Task 10: /erz/cc entries (44 bytes each) take part in the bundle split; the split is gap-free and never cuts inside one beat.
test('a window with 40 CCs splits into bundles under 1400 bytes, gap-free, and keeps every CC', () => {
  const bundles = [];
  const p = new Planer({ strom: 1, kit: { midi: true }, sende: (b) => bundles.push(b), jetztUs: () => 0 });
  p.setze(m('stack(note("c2*4"), ccn(74).ccv(sine.range(0,127).segment(20)))'), -Infinity);
  p.takt(0);   // bars 2 and 3: 8 beats, 40 CCs and 8 notes
  const f = bundles.map((b) => {
    const d = dekodiere(b);
    return { groesse: b.length, ab: d.elemente[0].werte[4], bis: d.elemente[0].werte[5],
      adr: d.elemente.slice(1).map((e) => e.adresse), cc: d.elemente.filter((e) => e.adresse === '/erz/cc') };
  });
  assert.ok(f.length >= 2, 'it does not fit into one bundle');
  assert.ok(f.every((x) => x.groesse <= 1400 && x.cc.length <= 64), JSON.stringify(f.map((x) => [x.groesse, x.cc.length])));
  for (let i = 1; i < f.length; i++) assert.equal(f[i].ab, f[i - 1].bis);
  assert.equal(f.reduce((s, x) => s + x.cc.length, 0), 40);
  assert.equal(f.reduce((s, x) => s + x.adr.filter((a) => a === '/erz/ev').length, 0), 8);
  const c0 = f.flatMap((x) => x.cc)[0].werte;
  assert.equal(c0[0], 1, 'strom 1');
  assert.equal(c0[2], 74, 'cc number');
  for (const x of f) for (const c of x.cc) assert.ok(c.werte[3] >= x.ab && c.werte[3] < x.bis, 'a CC lies inside its own window');
});

test('teile: a CC and a note on one beat stay in one bundle, the CC first', () => {
  const evs = [{ beat: 4, param: [] }];
  const ccs = [{ beat: 4, cc: 74, wert: 0.5 }];
  const t = teile(evs, 4, 8, undefined, ccs);
  assert.equal(t.length, 1);
  assert.equal(t[0].ccs.length, 1);
  assert.equal(teile(evs, 4, 8).at(0).ccs.length, 0, 'without CCs the field is empty (callers that know nothing of CCs)');
});

test('teile: CCs alone are cut between beats, and what does not fit on one beat is an error', () => {
  const ccs = Array.from({ length: 31 }, (_, i) => ({ beat: 4 + Math.floor(i / 2), cc: 74, wert: 0 }));   // 31 · 44 = 1 364 > 1 312
  const t = teile([], 4, 24, undefined, ccs);
  assert.ok(t.length >= 2);
  assert.equal(t.reduce((s, x) => s + x.ccs.length, 0), 31);
  for (let i = 1; i < t.length; i++) assert.equal(t[i].ab, t[i - 1].bis);
  const dicht = Array.from({ length: 30 }, () => ({ beat: 4, cc: 74, wert: 0 }));   // 30 · 44 = 1 320 > 1 312 on a single beat
  assert.throws(() => teile([], 4, 8, undefined, dicht), /passen auf Beat 4 nicht in ein Bundle/);
});

// The wire check: the bundles the planer builds for a window with CCs are accepted by the mock core (types, ranges, window), none refused.
test('the mock core takes the planer bundles with CCs and counts every CC as inserted', async () => {
  const { fahre } = await import('../../contract/mock_core/sequences_fast.mjs');
  const { sende, erwarte, q } = await import('../../contract/mock_core/tests/help.mjs');
  const r = fahre([sende(1000, ['/erz/strom', 'hsis', 1, 'erzeuger', 1, 'midi:1:1']), erwarte(3000, q(1, 'erzeuger', 3))]);
  assert.ok(r.ok, r.fehler.join('\n'));
  const K = r.kern;
  const aus = [];
  K.sendeFn = (x) => aus.push(x);
  const p = new Planer({ strom: 1, kit: { midi: true }, sende: (b) => K.empfange(b), jetztUs: () => 0 });
  p.setze(m('stack(note("c2*4"), ccn(74).ccv(sine.range(0,127).segment(20)))'), -Infinity);
  p.takt(0);
  assert.deepEqual(aus.filter((x) => x.adresse === '/e/protokollfehler'), []);
  const quittungen = aus.filter((x) => x.adresse === '/erz/quittung').map((x) => x.werte);
  assert.ok(quittungen.length >= 2);
  assert.equal(quittungen.reduce((s, w) => s + w[4], 0), 48, 'eight notes and 40 CCs inserted (insert counter is the fifth field)');
});

test('more notes on one beat than a bundle holds: the rest is dropped and counted, the stream process does not throw', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(0);
  w.bundles.length = 0;
  w.p.setze(m(`stack(${Array(30).fill('s("bd")').join(', ')})`), 4);
  w.p.takt(8);
  assert.ok(w.p.ueberzaehligNoten > 0, 'counted');
  assert.ok(w.fenster().every((f) => f.groesse <= 1400));
  assert.ok(w.fenster().some((f) => f.evs.length > 10), 'the notes that fit still sound');
});

// t_0bd1b391 (24 Dec 2026, live): the core came back on a new time axis without /e/neustart; the horizon stayed at beat ~146,940
test('the clock goes back far: a pattern change sends a few windows, not every bar up to the old horizon', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  w.p.takt(36500);   // beats 146,004 to 146,012
  w.bundles.length = 0;
  assert.equal(w.p.clockWentBack(18.5), true);
  w.p.takt(4);
  const f = w.fenster();
  assert.deepEqual([f[0].ab, f.at(-1).ab, f.at(-1).evs.length], [20, 28, 0], 'two bars, then the empty window');
  assert.ok(f.at(-1).bis > 1e9, 'it clears whatever the old clock left in the queue of the core');
  assert.deepEqual(f.flatMap((x) => x.evs.map((e) => e.beat)), [20, 21, 22, 23, 24, 25, 26, 27]);
  w.bundles.length = 0;
  w.p.setze(m('s("hh*4")'), 18.6);
  assert.ok(w.bundles.length <= 3, `${w.bundles.length} windows after a pattern change`);
  assert.equal(w.p.clockWentBack(18.7), false, 'told once');
  w.bundles.length = 0;
  w.p.takt(5);
  assert.ok(w.fenster().every((x) => x.bis < 100), 'the clearing window goes out once');
});

test('the clock check stays quiet in normal running, also right after the longest bar became the shortest', () => {
  const w = welt();
  w.p.setze(m('s("bd*4")'), -Infinity);
  assert.equal(w.p.clockWentBack(0), false, 'nothing sent yet');
  for (let n = 0; n < 50; n++) { w.p.takt(n); assert.equal(w.p.clockWentBack(4 * n - 0.25), false); }
  w.p.setzeTaktart(12, 200);
  w.p.takt(17);
  w.p.setzeTaktart(2, 204);
  assert.equal(w.p.clockWentBack(204), false);
});
