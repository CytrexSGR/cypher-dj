// PRODUCTION V1: Lage im Arrangement (reine Funktionen)
import test from 'node:test';
import assert from 'node:assert/strict';
import { SPUR_HOEHE, linealZone, spurIndexBei, clipKasten, sichtbar, quellSpalten, notenKaesten, klammerGriff, zieheKlammer }
  from '../public/production/layout.js';

const A = { beat0: 4, pxProBeat: 10 };

test('V1 Layout: Spur unter y, Lineal-Zonen', () => {
  assert.equal(SPUR_HOEHE, 64);
  assert.equal(spurIndexBei(0, 3), 0);
  assert.equal(spurIndexBei(130, 3), 2);
  assert.equal(spurIndexBei(200, 3), -1, 'unter der letzten Spur');
  assert.equal(spurIndexBei(-1, 3), -1);
  assert.equal(linealZone(3), 'loop');
  assert.equal(linealZone(20), 'position');
});

test('V1 Layout: Clip-Kasten und Sichtbarkeit', () => {
  const k = clipKasten(A, 1, { start_beat: 8, laenge_beats: 2 });
  assert.deepEqual(k, { x: 40, y: 65, w: 20, h: 62 });
  assert.equal(sichtbar(k, 30), false);
  assert.equal(sichtbar(k, 100), true);
  assert.equal(sichtbar(clipKasten(A, 0, { start_beat: 0, laenge_beats: 2 }), 100), false, 'ganz links außerhalb');
});

test('V1 Layout: Quell-Spalten der Welle (Sekunden unverändert, Offset zählt)', () => {
  // 120 BPM: 1 Beat = 0,5 s; 10 px je Beat: 1 px = 0,05 s = 2400 Frames = 9,375 Spalten bei hop 256
  const [a, b] = quellSpalten({ offset_s: 0 }, 120, 256, 10, 0);
  assert.equal(a, 0);
  assert.equal(b, 9.375);
  const [c] = quellSpalten({ offset_s: 1 }, 120, 256, 10, 0);
  assert.equal(c, 187.5, 'offset 1 s = 48000/256 Spalten');
  const [d] = quellSpalten({ offset_s: 0 }, 60, 256, 10, 10);
  assert.equal(d, 187.5, '60 BPM: Pixel 10 = Beat 1 = 1 s');
});

test('V1 Layout: Notenvorschau (hoch oben, Länge am Clip-Ende gekappt)', () => {
  const clip = { laenge_beats: 4, noten: [{ beat: 0, laenge: 1, ton: 36 }, { beat: 1, laenge: 8, ton: 48 }, { beat: 5, laenge: 1, ton: 40 }] };
  const k = { x: 100, y: 0, w: 40, h: 62 };
  const r = notenKaesten(clip, k, 10);
  assert.equal(r.length, 2, 'Note hinter dem Clip-Ende fällt weg');
  assert.ok(r[1].y < r[0].y, 'Ton 48 liegt über Ton 36');
  assert.equal(r[0].x, 100);
  assert.equal(r[1].w, 30, 'Länge bis Clip-Ende (Beat 4)');
  assert.deepEqual(notenKaesten({ laenge_beats: 4, noten: [] }, k, 10), []);
});

test('V1 Layout: Griff der Loop-Klammer', () => {
  const loop = { an: true, von_beat: 8, bis_beat: 16 };   // x 40 .. 120
  assert.equal(klammerGriff(A, loop, 42), 'von');
  assert.equal(klammerGriff(A, loop, 118), 'bis');
  assert.equal(klammerGriff(A, loop, 80), 'mitte');
  assert.equal(klammerGriff(A, loop, 200), null);
  assert.equal(klammerGriff(A, null, 80), null);
});

test('V1 Layout: Klammer ziehen hält bis − von ≥ 1 und rastet', () => {
  const s = { von_beat: 8, bis_beat: 16 };
  assert.deepEqual(zieheKlammer(s, 'bis', 16, 40.3, 4), { von_beat: 8, bis_beat: 40 });
  assert.deepEqual(zieheKlammer(s, 'bis', 16, -50, 4), { von_beat: 8, bis_beat: 9 }, 'nie kürzer als 1 Beat');
  assert.deepEqual(zieheKlammer(s, 'von', 8, 30, 1), { von_beat: 15, bis_beat: 16 });
  assert.deepEqual(zieheKlammer(s, 'von', 8, -30, 1), { von_beat: 0, bis_beat: 16 });
  assert.deepEqual(zieheKlammer(s, 'mitte', 10, 13.2, 1), { von_beat: 11, bis_beat: 19 });
  assert.deepEqual(zieheKlammer(s, 'neu', 33, 0.4, 4), { von_beat: 0, bis_beat: 32 }, 'rückwärts gezogen');
  assert.deepEqual(zieheKlammer(s, 'neu', 5, 5.1, 4), { von_beat: 4, bis_beat: 8 }, 'Klick ohne Zug: ein Rasterschritt');
  // Negativ-Kontrolle: Raster aus, Zug um 0 lässt die Klammer, wie sie war
  assert.deepEqual(zieheKlammer(s, 'mitte', 10, 10, 0), { von_beat: 8, bis_beat: 16 });
});

// Fix 10: ein Zug endet mit pointerup, pointercancel oder lostpointercapture, genau einmal, und räumt alle Hörer ab
import { zugVerfolgen, ZUG_ENDEN } from '../public/production/layout.js';
test('V1 Layout: Zug endet bei pointerup, pointercancel und lostpointercapture (einmal, Hörer abgeräumt)', () => {
  assert.deepEqual([...ZUG_ENDEN].sort(), ['lostpointercapture', 'pointercancel', 'pointerup']);
  for (const ende of ZUG_ENDEN) {
    const ziel = new EventTarget(), log = [];
    zugVerfolgen(ziel, () => log.push('bewegt'), () => log.push('ende'));
    ziel.dispatchEvent(new Event('pointermove')); ziel.dispatchEvent(new Event('pointermove'));
    ziel.dispatchEvent(new Event(ende));
    ziel.dispatchEvent(new Event('pointermove'));                                   // nach dem Ende bewegt sich nichts mehr
    for (const n of ZUG_ENDEN) ziel.dispatchEvent(new Event(n));                    // auch kein zweites Ende (pointerup löst danach lostpointercapture aus)
    assert.deepEqual(log, ['bewegt', 'bewegt', 'ende'], ende);
  }
  // Negativ-Kontrolle: ein fremdes Ereignis beendet den Zug nicht
  const ziel = new EventTarget(), log = [];
  zugVerfolgen(ziel, () => log.push('bewegt'), () => log.push('ende'));
  ziel.dispatchEvent(new Event('pointerenter')); ziel.dispatchEvent(new Event('pointermove'));
  assert.deepEqual(log, ['bewegt']);
});

// Fix 11: Text nur bei Änderung schreiben (jedes Schreiben in textContent ersetzt den Textknoten, im Bildtakt 60 mal je Sekunde)
import { setzeText } from '../public/production/layout.js';
const zaehlend = () => ({ schreibungen: 0, _t: '', get textContent() { return this._t; }, set textContent(v) { this._t = v; this.schreibungen++; } });
test('V1 Layout: setzeText schreibt nur, wenn sich der Text ändert', () => {
  const el = zaehlend();
  for (let i = 0; i < 100; i++) setzeText(el, '1.1.1');
  assert.equal(el.schreibungen, 1, 'hundert Bilder, ein Schreiben');
  setzeText(el, '1.2.1'); setzeText(el, '1.2.1');
  assert.equal(el.schreibungen, 2);
  assert.equal(el.textContent, '1.2.1');
  // Negativ-Kontrollen: ein Wechsel zurück wird geschrieben; was anderer Code dazwischen schrieb, wird nachgezogen
  setzeText(el, '1.1.1');
  assert.equal(el.schreibungen, 3);
  el._t = 'fremd';
  setzeText(el, '1.1.1');
  assert.equal(el.textContent, '1.1.1');
  assert.equal(el.schreibungen, 4, 'der Knoten zeigte etwas anderes: nachgezogen');
});

// Task 2 (backlog production): drag in the ruler sets the loop
import { zugGriff, linealAbsicht, loopText, GRIFF_TOLERANZ, LINEAL_ZUG_PX } from '../public/production/layout.js';

test('Task 2 zugGriff: an OFF bracket is grabbed only at its edges, a drag inside it makes a new range', () => {
  const L = { von_beat: 8, bis_beat: 16 };   // x 40 .. 120
  assert.equal(GRIFF_TOLERANZ, 8);
  assert.equal(LINEAL_ZUG_PX, 4);
  assert.equal(zugGriff(A, { ...L, an: true }, 80), 'mitte');
  assert.equal(zugGriff(A, { ...L, an: false }, 80), 'neu');
  for (const an of [true, false]) {
    assert.equal(zugGriff(A, { ...L, an }, 42), 'von');
    assert.equal(zugGriff(A, { ...L, an }, 118), 'bis');
    assert.equal(zugGriff(A, { ...L, an }, 47), 'von', '7 px from the left edge');
    assert.equal(zugGriff(A, { ...L, an }, 33), 'von', '7 px outside the left edge');
    assert.equal(zugGriff(A, { ...L, an }, 31), 'neu', '9 px outside the left edge');
    assert.equal(zugGriff(A, { ...L, an }, 200), 'neu');
  }
  assert.equal(zugGriff(A, { ...L, an: true }, 49), 'mitte', '9 px inside, bracket ON');
  assert.equal(zugGriff(A, { ...L, an: false }, 49), 'neu', '9 px inside, bracket OFF');
  assert.equal(zugGriff(A, null, 80), 'neu');
});
test('Task 2 linealAbsicht: a click in the position zone sets the start, a drag of 4 px or more becomes a loop drag', () => {
  assert.equal(linealAbsicht('position', 3), 'start');
  assert.equal(linealAbsicht('position', 4), 'loop');
  assert.equal(linealAbsicht('loop', 0), 'loop');
});
// Task 6 (backlog production): a group gets a lane row directly under its header row
import { zeilenFuer, zeilenTabelle } from '../public/production/layout.js';
const spT6 = (id, g) => ({ id, name: id, clips: [], ...(g ? { ausgang: { art: 'gruppe', id: g } } : {}) });
const P6 = () => ({ spuren: [spT6('s1', 'g1'), spT6('s2', 'g1'), spT6('s3')], gruppen: [{ id: 'g1', nr: 1, name: 'G1', gefaltet: false }] });
test('Task 6 layout: the lane row of an open group sits under its header row, the members move down by 48', () => {
  const ohne = zeilenFuer(P6());
  const mit = zeilenFuer(P6(), [], new Map(), new Set(['g1']));
  assert.deepEqual(ohne.map((z) => z.art), ['gruppe', 'spur', 'spur', 'spur']);
  assert.deepEqual(mit.map((z) => z.art), ['gruppe', 'lane', 'spur', 'spur', 'spur']);
  assert.deepEqual(mit[1], { art: 'lane', gruppe: 0, y: ohne[0].y + 28, h: 48 });
  assert.equal(mit[2].y, ohne[1].y + 48);
  assert.equal(mit[4].y, ohne[3].y + 48);
  assert.deepEqual(zeilenFuer(P6(), [], new Map(), new Set()), ohne, 'an empty set: byte-equal to today');
  assert.deepEqual(zeilenFuer(P6(), [], new Map()), ohne);
});
test('Task 6 layout: a folded group keeps its lane row, an id that matches no group adds no row', () => {
  const p = P6(); p.gruppen[0].gefaltet = true;
  const mit = zeilenFuer(p, [], new Map(), new Set(['g1']));
  assert.deepEqual(mit.map((z) => z.art), ['gruppe', 'lane', 'spur', 'spur', 'spur']);
  assert.deepEqual(mit.slice(2, 4).map((z) => z.h), [0, 0], 'the folded members stay hidden');
  assert.deepEqual(zeilenFuer(P6(), [], new Map(), new Set(['g9', 's1'])), zeilenFuer(P6()), 'an unknown id adds no row (the track id s1 is no group)');
  assert.deepEqual(zeilenFuer(null, [], new Map(), new Set(['g1'])), []);
});
test('Task 6 layout: zeilenTabelle takes the open groups as its last parameter; without a layout they are ignored', () => {
  assert.deepEqual(zeilenTabelle(2, [], new Map(), null, new Set([0])), zeilenTabelle(2));
});
test('Task 2 loopText: bars and length', () => {
  assert.equal(loopText({ von_beat: 560, bis_beat: 592 }), 'Bar 141 to 148 · 8 bars');
  assert.equal(loopText({ von_beat: 0, bis_beat: 4 }), 'Bar 1 to 1 · 1 bar');
});

test('marker strip: the ruler keeps its 28 px and its zones, the strip above it adds its own 16 px (the stylesheet has the same numbers)', async () => {
  const { LINEAL_HOEHE, LOOP_ZONE } = await import('../public/production/layout.js');
  const { MARKER_LEISTE_HOEHE } = await import('../public/production/marker.js');
  const { readFileSync } = await import('node:fs');
  assert.equal(LINEAL_HOEHE, 28); assert.equal(LOOP_ZONE, 12);
  assert.equal(MARKER_LEISTE_HOEHE, 16);
  const css = readFileSync(new URL('../public/production/production.css', import.meta.url), 'utf8');
  assert.match(css, /\.p-arr \{[^}]*grid-template-rows: 16px 16px auto 28px minmax\(0, 1fr\) var\(--sb-dicke, 16px\)/);   // row 1 the tempo lane, row 2 the markers, row 3 the chord lane row (hidden = no height)
  const { HARMONIE_ZEILE_HOEHE } = await import('../public/production/harmonie_line.js');
  assert.match(css, new RegExp(`\\.p-harmonie-zeile \\{[^}]*height: ${HARMONIE_ZEILE_HOEHE}px`));
  assert.match(css, /\.p-lineal \{[^}]*height: 28px/);
});
