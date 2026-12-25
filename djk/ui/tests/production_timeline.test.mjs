// PRODUCTION V1: Zeitachse (reine Funktionen). Rot → grün → Mutation: check/mutate.mjs, Befehle im Plan d1-v1-seite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RASTER, rasterBeats, neueAnsicht, beatZuX, xZuBeat, rasten, zoomUm, scrolle, linealStufen, positionText, linealText,
  linien, kopfImLoop, folgeFenster, FOLGE_ANKER, PX_PRO_BEAT_MAX, PX_PRO_BEAT_MIN } from '../public/production/timeline.js';

// Task 13: the meter n/4 (the default 4/4 keeps every older call as it was)
test('meter n/4: position, ruler text, bar lines and the BAR raster follow beatsProTakt', async () => {
  const z = await import('../public/production/timeline.js');
  assert.equal(z.beatsProTakt([3, 4]), 3); assert.equal(z.beatsProTakt([4, 4]), 4);
  assert.equal(z.beatsProTakt(undefined), 4, 'a project without the field is 4/4');
  assert.equal(z.positionText(5.25, 3), '2.3.2');
  assert.equal(z.positionText(5.25), '2.2.2');
  assert.equal(z.positionText(3, 3), '2.1.1');
  assert.equal(z.rasterBeats('takt', 3), 3); assert.equal(z.rasterBeats('takt'), 4); assert.equal(z.rasterBeats('beat', 3), 1);
  const l3 = z.linien({ beat0: 0, pxProBeat: 100 }, 800, 3).filter((l) => l.takt).map((l) => l.beat);
  assert.deepEqual(l3, [0, 3, 6]);
  assert.deepEqual(z.linien({ beat0: 0, pxProBeat: 100 }, 800).filter((l) => l.takt).map((l) => l.beat), [0, 4, 8]);
});

test('V1 Zeitachse: Beat ↔ Pixel hin und zurück', () => {
  const a = { beat0: 8, pxProBeat: 20 };
  assert.equal(beatZuX(a, 8), 0);
  assert.equal(beatZuX(a, 12), 80);
  assert.equal(xZuBeat(a, 80), 12);
  assert.deepEqual(neueAnsicht(), { beat0: 0, pxProBeat: 24 });
});

test('V1 Zeitachse: Raster-Werte und Rasten (OFF lässt den Beat stehen)', () => {
  assert.deepEqual(RASTER.map((r) => r.text), ['1/16', '1/8', '1/4', 'BAR', 'OFF']);
  assert.equal(rasterBeats('takt'), 4);
  assert.equal(rasterBeats('unbekannt'), 1, 'unbekannter Wert: Vorgabe 1/4');
  assert.equal(rasten(4.3, 1), 4);
  assert.equal(rasten(4.6, 1), 5);
  assert.equal(rasten(5.9, 4), 4);
  assert.equal(rasten(6.1, 4), 8);
  assert.equal(rasten(1.13, 0.25), 1.25);
  // Negativ-Kontrolle: Raster aus und ein Beat, der schon auf dem Raster liegt, bleiben unverändert
  assert.equal(rasten(4.37, 0), 4.37);
  assert.equal(rasten(12, 4), 12);
});

test('V1 Zeitachse: Zoom um den Mauszeiger lässt den Beat unter dem Zeiger stehen', () => {
  const a = { beat0: 16, pxProBeat: 20 };
  for (const [f, x] of [[2, 300], [0.5, 300], [1.25, 7], [3, 999]]) {
    const b = zoomUm(a, f, x);
    assert.ok(Math.abs(xZuBeat(b, x) - xZuBeat(a, x)) < 1e-9, `Faktor ${f} an x ${x}`);
    assert.equal(b.pxProBeat, 20 * f);
  }
  // an der linken Kante: beat0 fiele unter 0 → 0, der Beat unter dem Zeiger darf dann wandern
  const z = zoomUm({ beat0: 0, pxProBeat: 20 }, 0.5, 400);
  assert.equal(z.beat0, 0);
  assert.equal(zoomUm(a, 1e6, 0).pxProBeat, PX_PRO_BEAT_MAX);
  assert.equal(zoomUm(a, 1e-6, 0).pxProBeat, PX_PRO_BEAT_MIN);
});

test('V1 Zeitachse: Scrollen nie vor Beat 0', () => {
  assert.equal(scrolle({ beat0: 4, pxProBeat: 10 }, 40).beat0, 8);
  assert.equal(scrolle({ beat0: 4, pxProBeat: 10 }, -400).beat0, 0);
});

test('V1 Zeitachse: Lineal-Stufen, Positionstext, Linien', () => {
  assert.deepEqual(linealStufen(24), { haupt: 4, neben: 0.5 });
  assert.deepEqual(linealStufen(2), { haupt: 32, neben: 4 });
  assert.deepEqual(linealStufen(400), { haupt: 0.25, neben: 0.25 });
  assert.equal(positionText(0), '1.1.1');
  assert.equal(positionText(5.25), '2.2.2');
  assert.equal(positionText(31.75), '8.4.4');
  assert.equal(linealText(32, 4), '9');
  assert.equal(linealText(5, 1), '2.2');
  const l = linien({ beat0: 0, pxProBeat: 24 }, 200);
  assert.equal(l[0].beat, 0);
  assert.ok(l.every((x) => x.x >= 0 && x.x <= 200));
  assert.deepEqual(l.filter((x) => x.haupt).map((x) => x.text), ['1', '2', '3'], '200 px bei 24 px/Beat: Beat 0, 4, 8');
  assert.ok(l.filter((x) => x.takt).every((x) => x.beat % 4 === 0));
  const versetzt = linien({ beat0: 3.9, pxProBeat: 24 }, 100);
  assert.ok(versetzt[0].beat >= 3.9, 'keine Linie links vom Rand');
});

test('V1 Zeitachse: Kopf in der Loop-Klammer gefaltet, aber nur wenn das letzte projekt_beat unter bis lag (Spec 2.2)', () => {
  const loop = { an: true, von_beat: 0, bis_beat: 32 };
  assert.equal(kopfImLoop(33.5, loop, 31.9), 1.5);
  assert.equal(kopfImLoop(31.9, loop, 31), 31.9);
  assert.equal(kopfImLoop(65, loop, 30), 1);
  assert.equal(kopfImLoop(-2, { an: true, von_beat: 4, bis_beat: 8 }, 0), -2, 'vor von: nicht falten');
  // Start hinter bis: der Kern springt „beim Erreichen von bis“, hier erreicht er es nie, also läuft er ungefaltet weiter
  assert.equal(kopfImLoop(40.5, loop, 40), 40.5, 'letzte Meldung hinter bis: nicht falten');
  assert.equal(kopfImLoop(40.5, loop, 32), 40.5, 'letzte Meldung genau auf bis: der Kern ist schon darüber');
  // noch keine Meldung: nichts erfinden, nicht falten
  assert.equal(kopfImLoop(33.5, loop, null), 33.5);
  assert.equal(kopfImLoop(33.5, loop, undefined), 33.5);
  // Negativ-Kontrolle: Loop aus oder fehlend
  assert.equal(kopfImLoop(33.5, { ...loop, an: false }, 31), 33.5);
  assert.equal(kopfImLoop(33.5, null, 31), 33.5);
});

// Andreas 2026-12-01: „weich/stetig mitlaufen statt umblättern“. Der Kopf steht im Fenster fest auf einem Drittel von links,
// sobald er es erreicht; davor läuft er von links bis dorthin (Fenster bleibt bei Beat 0). Das Fenster liegt auf ganzen Pixeln.
test('FOLLOW weich: Kopf läuft bis ein Drittel, dann steht er fest und das Fenster läuft stetig mit', () => {
  const breite = 1000, px = 10, anker = breite * FOLGE_ANKER;   // 100 Beats sichtbar
  assert.ok(Math.abs(FOLGE_ANKER - 1 / 3) < 1e-9);
  let a = { beat0: 0, pxProBeat: px };
  assert.equal(folgeFenster(a, 20, breite), null, 'vor dem Anker bleibt das Fenster bei 0: nichts zu tun');
  assert.equal(folgeFenster({ beat0: 40, pxProBeat: px }, 10, breite), 0, 'Kopf vor dem Anker, Fenster davor: zurück auf 0');
  let letzteX = null, letztesB0 = 0;
  for (let k = 0; k <= 30000; k++) {   // 0 bis 300 Beats in Schritten von 0,01 Beat
    const kopf = k / 100;
    const b0 = folgeFenster(a, kopf, breite);
    if (b0 !== null) a = { ...a, beat0: b0 };
    const x = (kopf - a.beat0) * px;
    assert.ok(a.beat0 >= letztesB0, `beat0 läuft nie zurück (Beat ${kopf})`);
    assert.ok(a.beat0 - letztesB0 <= 0.01 + 1 / px + 1e-9, `kein Sprung des Fensters (Beat ${kopf}: ${a.beat0 - letztesB0})`);
    letztesB0 = a.beat0;
    if (kopf >= anker / px + 0.1) assert.ok(Math.abs(x - anker) <= 0.5 + 1e-6, `Kopf steht bei ${anker} px, war ${x} (Beat ${kopf})`);
    else if (kopf <= anker / px) assert.equal(a.beat0, 0);
    if (letzteX !== null && kopf < anker / px) assert.ok(x >= letzteX, 'vor dem Anker läuft der Kopf nur nach rechts');
    letzteX = x;
  }
  assert.equal(a.beat0 * px, Math.round(a.beat0 * px), 'das Fenster liegt auf ganzen Pixeln (keine unscharfen Striche)');
  assert.equal(folgeFenster(a, 300, breite), null, 'schon an Ort und Stelle: null, kein neues Objekt je Bild');
});

test('FOLLOW weich: Sprung, Loop-Wiederkehr, Zoom und Breite setzen das Fenster sofort sauber neu auf', () => {
  const a = { beat0: 266.7, pxProBeat: 10 };   // Kopf bei 300 steht auf einem Drittel von 1000 px
  assert.equal(folgeFenster(a, 300, 1000), null);
  assert.equal(folgeFenster(a, 8, 1000), 0, 'Sprung nach vorn im Song (Loop-Wiederkehr, Cue): Fenster sofort zurück');
  assert.equal(folgeFenster(a, 150, 1000), 116.7, 'Sprung auf Beat 150: Kopf wieder auf dem Anker');
  assert.equal(folgeFenster(a, 700, 1000), 666.7, 'Sprung weit nach hinten');
  // Zoom: ein anderes pxProBeat zeigt weniger Beats, der Anker bleibt ein Drittel der Breite
  assert.equal(folgeFenster({ beat0: 0, pxProBeat: 40 }, 100, 1200), 90, '1200 px / 40 = 30 Beat sichtbar, Anker bei 10 Beat');
  // eine schmale oder unbekannte Breite stürzt nicht ab und liefert nie NaN
  assert.equal(folgeFenster({ beat0: 5, pxProBeat: 10 }, 50, 0), 50, 'Breite 0: beat0 = Kopf');
  assert.equal(folgeFenster({ beat0: 5, pxProBeat: 10 }, 50, Number.NaN), null, 'Breite NaN: nichts tun');
  assert.equal(folgeFenster({ beat0: 5, pxProBeat: 0 }, 50, 1000), null, 'pxProBeat 0: nichts tun');
});

// Andreas 2026-10-30: „ich kann in der ansicht nicht vorscrollen“ (nur Rad, keine sichtbare Leiste). Leiste unter dem Arrangement.
test('Scrollleiste: Inhalt reicht über das Projektende hinaus, Lage folgt beat0, zurück ohne Verlust', async () => {
  const { projektEnde, leiste, ausLeiste } = await import('../public/production/timeline.js');
  const p = { spuren: [{ clips: [{ start_beat: 0, laenge_beats: 32 }, { start_beat: 352, laenge_beats: 32 }] }, { clips: [] }] };
  assert.equal(projektEnde(p), 384);
  assert.equal(projektEnde(null), 0);
  const a = { beat0: 100, pxProBeat: 4 };
  const l = leiste(a, 384, 800);
  assert.ok(l.inhaltPx >= 384 * 4 + 800, `Inhalt ${l.inhaltPx}: das Ende muss an den linken Rand scrollbar sein`);
  assert.equal(l.links, 400);
  assert.deepEqual(ausLeiste(a, 1000), { beat0: 250, pxProBeat: 4 });
  assert.equal(ausLeiste(a, -5).beat0, 0, 'nie vor Beat 0');
  // ein leeres Projekt und eine Ansicht hinter dem Ende: die Leiste klemmt die Ansicht nicht zurück
  assert.ok(leiste({ beat0: 500, pxProBeat: 4 }, 0, 800).inhaltPx >= 500 * 4 + 800);
});

test('S2 T6 fix 5: another project drops the chosen lane targets, the same project keeps them', async () => {
  const { laneZustandBeiProjekt } = await import('../public/production/timeline_operation.js');
  const st = { laneZiel: new Map([['s1', 'pan'], ['s2', 'mute']]), laneOffen: new Set(['s1', 'g1', 'r1', 'r12', 'master']) };
  laneZustandBeiProjekt(st, false);
  assert.equal(st.laneZiel.size, 2, 'same project (a new revision): kept');
  assert.equal(st.laneOffen.size, 5, 'same project: every open row kept');
  laneZustandBeiProjekt(st, true);
  assert.equal(st.laneZiel.size, 0, 'another project: dropped');
  assert.deepEqual([...st.laneOffen], ['s1', 'g1'], 'tracks and groups stay (slice 1 leftover); returns and master are collapsed by default');
});

// Tempo map task 17: seconds under the bar labels, the length of a clip in seconds.
// The acceptance map: 120 up to beat 64, a step to 140 (one beat), at beat 96 a ramp over 32 beats down to 100.
// By hand: beat 64 at 32 s; beat 92 at 32 + 60/130 + 27*60/140 = 44.03 s; beat 124 is 28 beats into the ramp: 140 t - 1.25 t^2 = 1680, t = 13.668 s, so 45.747 + 13.668 = 59.415 s.
const KARTE17 = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
test('task 17: ruler seconds text m:ss of the acceptance map at bars 16, 24, 32', async () => {
  const { linealSekText } = await import('../public/production/timeline.js');
  assert.equal(linealSekText(64, KARTE17, 120), '0:32');    // bar 16
  assert.equal(linealSekText(92, KARTE17, 120), '0:44');    // bar 24
  assert.equal(linealSekText(124, KARTE17, 120), '0:59');   // bar 32
  assert.equal(linealSekText(0, KARTE17, 120), '0:00');
  assert.equal(linealSekText(160, KARTE17, 120), '1:21');   // 80.95 s
  assert.equal(linealSekText(7200, undefined, 120), '1:00:00', 'an hour and more get h:mm:ss');
});

test('task 17: without a map the labels at 120 are beat * 0.5 seconds', async () => {
  const { linealSekText, linien } = await import('../public/production/timeline.js');
  for (const beat of [0, 4, 16, 64, 100, 128, 240]) {
    const s = beat * 0.5;
    assert.equal(linealSekText(beat, undefined, 120), `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`);
    assert.equal(linealSekText(beat, [], 120), linealSekText(beat, undefined, 120));
  }
  const a = { beat0: 0, pxProBeat: 10 };
  assert.deepEqual(linien(a, 800, 4), linien(a, 800, 4, null, null), 'no seconds asked: the lines are the old ones');
  assert.ok(linien(a, 800, 4).every((l) => !('sek' in l)));
  const l = linien(a, 800, 4, null, { karte: undefined, basis: 120 }).filter((x) => x.haupt);
  assert.ok(l.length > 2 && l.every((x) => x.sek === linealSekText(x.beat, undefined, 120)));
  assert.ok(linien(a, 800, 4, null, { karte: undefined, basis: 120 }).filter((x) => !x.haupt).every((x) => x.sek === null));
});

test('task 17: moving a step moves the labels behind it', async () => {
  const { linien } = await import('../public/production/timeline.js');
  const a = { beat0: 0, pxProBeat: 4 };
  const bei = (karte, beat) => linien(a, 800, 4, null, { karte, basis: 120 }).find((l) => l.beat === beat).sek;
  assert.equal(bei(KARTE17, 128), '1:02');                                   // 61.75 s
  assert.equal(bei([{ beat: 32, bpm: 140 }, ...KARTE17.slice(1)], 128), '0:59');   // the step earlier: 29.75 s at beat 64, 59.46 s at beat 128
  assert.equal(bei(KARTE17, 32), '0:16', 'before the step nothing moved');
});

test('task 17: a clip shows its length in seconds, over the map', async () => {
  const { clipSekText } = await import('../public/production/timeline.js');
  const clip = (start, laenge) => ({ start_beat: start, laenge_beats: laenge });
  assert.equal(clipSekText(clip(0, 16), undefined, 120), '8.0 s');
  assert.equal(clipSekText(clip(0, 16), KARTE17, 120), '8.0 s', 'ahead of the first step');
  assert.equal(clipSekText(clip(64, 32), KARTE17, 120), '13.7 s', 'one beat of the step (0.46 s) and 31 beats at 140 (13.29 s)');
  assert.equal(clipSekText(clip(96, 32), KARTE17, 120), '16.0 s', 'the ramp 140 to 100 over 32 beats takes 32*60/120');
  // a step moves under the clip: its length changes
  assert.equal(clipSekText(clip(60, 8), KARTE17, 120), '3.7 s');                       // 2 s at 120, then 0.46 + 1.29 s
  assert.equal(clipSekText(clip(60, 8), [{ beat: 66, bpm: 140 }], 120), '3.9 s');    // the step moved under the clip: 3 s, then 0.46 + 0.43 s
});

test('a new or newly opened project starts at bar 1 with the zoom kept; the same project keeps its place', async () => {
  const { viewForProject } = await import('../public/production/timeline_operation.js');
  const view = { beat0: 152, pxProBeat: 24 };
  assert.deepEqual(viewForProject(view, true), { beat0: 0, pxProBeat: 24 });
  assert.equal(viewForProject(view, false), view);
});
