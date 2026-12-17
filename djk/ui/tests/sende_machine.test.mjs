// Broadcast page, scene `maschine`: the pure grid helper (public/sende/szenen/machine_grid.js). Synthetic stands for RB-338, TAKT-16 and LOWLINE
// (shapes of GET /maschine/stand and of the text of GET /maschine/text), plus the knob ramp event of the probe fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  aktuellerSchritt, bewegterKnopf, knoepfeVon, knopfName, kopfText, leseMusterText, panelNamen, rampenWert, rampeRest, rasterVon, schritteVon, tonName,
  tonVon,
} from '../public/sende/szenen/machine_grid.js';

const probe = JSON.parse(fs.readFileSync(new URL('../public/sende/probe_ereignisse.json', import.meta.url), 'utf8'));

const RB_TEXT = `muster 3  1bar
spur 1  1bar
noten bass  1/16  c1! ~ . c1^ d#1 . . c2 | . . c1 . . . . .
werte vel  1/16  . . . . . . . . . . 80 . . . . .
spur 2  2bar  speed 1/2
noten bass  1/16  c2 . . . . . . . | . . . . . . . . | e2 . . . . . . . | . . . . . . . .
`;
const TAKT_TEXT = `muster 1  1bar
spur 1
noten t36 36  1/16  x...x...x.o.x...
spur 2
noten t38 38  1/16  ....X.......X...
spur 3  1/2bar
noten t42 42  1/16  x.x.x.x.
`;
const LOW_TEXT = `muster 2  1bar
spur 1
noten bass  1/16  c1 . c1 . d#1 . . c2 c1 . . . c1 . . .
werte acc  1/16  1 . . . . . . . . . . . 1 . . .
werte slide  1/16  . . . . 1 . . . . . . . . . . .
`;

test('note names: c3 = 60, round trip, flats and sharps', () => {
  assert.equal(tonName(60), 'c3');
  assert.equal(tonName(37), 'c#1');
  assert.equal(tonVon('c1'), 36);
  assert.equal(tonVon('d#1'), 39);
  assert.equal(tonVon('bb2'), 58);
  assert.equal(tonVon('x9'), null);
});

test('text reader: RB-338 pitched lane with accent, slide, tie, velocity lane, own length and speed', () => {
  const t = leseMusterText(RB_TEXT);
  assert.equal(t.muster, 3);
  const u1 = t.spuren[1];
  assert.equal(u1.laenge_beats, 4);
  const c1 = u1.noten.filter((n) => n.beat === 0)[0];
  assert.deepEqual([c1.ton, c1.akzent, c1.vel, c1.laenge], [36, true, 127, 0.5]);   // c1! tied over the next cell
  const slide = u1.noten.find((n) => n.beat === 0.75);
  assert.equal(slide.slide, true);
  assert.equal(u1.noten.find((n) => n.beat === 2.5).vel, 80);                       // `werte vel` lane overrides
  assert.equal(u1.noten.length, 5);
  const u2 = t.spuren[2];
  assert.equal(u2.laenge_beats, 8);
  assert.equal(u2.tempo_faktor, 0.5);
  assert.deepEqual(u2.noten.map((n) => [n.beat, n.ton]), [[0, 48], [4, 52]]);
});

test('text reader: trigger lanes of a TAKT-16 become notes per track', () => {
  const t = leseMusterText(TAKT_TEXT);
  assert.deepEqual(t.spuren[1].noten.map((n) => [n.beat, n.vel]), [[0, 100], [1, 100], [2, 100], [2.5, 60], [3, 100]]);
  assert.equal(t.spuren[2].noten.length, 2);
  assert.equal(t.spuren[2].noten[0].akzent, true);                   // X = 127
  assert.equal(t.spuren[3].laenge_beats, 2);
});

test('text reader: ignores comments, unknown lines and empty text', () => {
  assert.deepEqual(leseMusterText('').spuren, {});
  const t = leseMusterText('; nothing\nmuster 1  1bar\nspur 1\nkit cutoff .4\nnoten x 1/16 c1 ; why\nchance bass 1/16 50\n');
  assert.equal(t.spuren[1].noten.length, 1);
});

test('playhead: step from beat, cell length and speed', () => {
  const o = { abBeat: 8, laengeBeats: 4, tempoFaktor: 1 };
  assert.equal(aktuellerSchritt({ ...o, beat: 7.9 }), -1);                 // not started
  assert.equal(aktuellerSchritt({ ...o, beat: 8 }), 0);
  assert.equal(aktuellerSchritt({ ...o, beat: 8.26 }), 1);
  assert.equal(aktuellerSchritt({ ...o, beat: 9 }), 4);
  assert.equal(aktuellerSchritt({ ...o, beat: 11.99 }), 15);
  assert.equal(aktuellerSchritt({ ...o, beat: 12 }), 0);                   // wraps at the cell end
  // speed 1/2: the cell lasts 8 beats
  assert.equal(aktuellerSchritt({ ...o, tempoFaktor: 0.5, beat: 10 }), 4);
  assert.equal(aktuellerSchritt({ ...o, tempoFaktor: 0.5, beat: 15.9 }), 15);
  // speed 2: the cell lasts 2 beats
  assert.equal(aktuellerSchritt({ ...o, tempoFaktor: 2, beat: 9 }), 8);
  // a 2 bar cell has 32 steps
  assert.equal(aktuellerSchritt({ abBeat: 0, laengeBeats: 8, beat: 7.5 }), 30);
  // no length or no anchor: nothing
  assert.equal(aktuellerSchritt({ abBeat: 0, laengeBeats: 0, beat: 1 }), -1);
  assert.equal(aktuellerSchritt({ abBeat: undefined, laengeBeats: 4, beat: 1 }), -1);
});

test('steps of a cell: note, accent, slide, hold, chord shows the lowest pitch', () => {
  const m = leseMusterText(RB_TEXT).spuren[1];
  const s = schritteVon(m, m.laenge_beats);
  assert.equal(s.length, 16);
  assert.deepEqual([s[0].an, s[0].ton, s[0].akzent, s[0].halten], [true, 36, true, false]);
  assert.equal(s[1].halten, true);                                        // the tie of c1!
  assert.equal(s[1].an, false);
  assert.equal(s[3].slide, true);
  assert.equal(s[2].an, false);
  assert.equal(s[7].ton, 48);
  const chord = schritteVon({ noten: [{ beat: 0, ton: 52, vel: 100, laenge: 0.25 }, { beat: 0, ton: 48, vel: 100, laenge: 0.25 }] }, 4);
  assert.deepEqual([chord[0].ton, chord[0].toene], [48, 2]);
  assert.equal(schritteVon(null, 2).length, 8);
});

test('RB-338 raster: two unit rows, 16 steps, playhead per unit with its own speed', () => {
  const t = leseMusterText(RB_TEXT);
  const eintrag = {
    typ: 'rb338',
    spuren: [
      { nr: 1, name: 'M2.1', zellen: [null, null, { laenge_beats: 4 }], laeuft: { muster: 3, ab_beat: 16 }, muster: t.spuren[1], werte: { cutoff: 0.2 } },
      { nr: 2, name: 'M2.2', zellen: [null, null, { laenge_beats: 8, tempo_faktor: 0.5 }], laeuft: { muster: 3, ab_beat: 16 }, muster: t.spuren[2], werte: {} },
    ],
  };
  const r = rasterVon(eintrag, 2, 17.5);
  assert.equal(r.wort, 'RB-338');
  assert.equal(r.zeilen.length, 2);
  assert.equal(r.laeuft, true);
  const [a, b] = r.zeilen;
  assert.equal(a.schritte.length, 16);
  assert.equal(a.aktiv, 6);                                              // 1.5 beat after the anchor = step 6
  assert.equal(a.spielt, 3);
  assert.equal(a.schritte[0].akzent, true);
  assert.equal(a.akzentBahn[0], true);
  assert.equal(a.slideBahn[3], true);
  assert.equal(b.anzahl, 32);                                            // 2 bar cell = 32 steps (page 0 shown)
  assert.equal(b.aktiv, 3);                                              // pos = 1.5 * 0.5 = 0.75 beat = step 3
  assert.equal(kopfText(2, r.typ), 'PLACE 2 · RB-338');
});

test('RB-338 raster: a 2 bar cell pages by 16 steps and follows the head', () => {
  const t = leseMusterText(RB_TEXT);
  const spur = { nr: 2, laeuft: { muster: 3, ab_beat: 0 }, zellen: [null, null, { laenge_beats: 8 }], muster: { ...t.spuren[2], tempo_faktor: 1 } };
  const eintrag = { typ: 'rb338', spuren: [spur] };
  const vorn = rasterVon(eintrag, 1, 1).zeilen[0];
  assert.deepEqual([vorn.seite, vorn.seiten, vorn.anzahl, vorn.aktiv], [0, 2, 32, 4]);
  assert.equal(vorn.schritte[0].ton, 48);
  const hinten = rasterVon(eintrag, 1, 5).zeilen[0];
  assert.deepEqual([hinten.seite, hinten.aktiv], [1, 4]);                // step 20 = page 1, column 4
  assert.equal(hinten.schritte[0].ton, 52);
});

test('TAKT-16 raster: one row per track, up to 16, trigger steps, silent track stays empty', () => {
  const t = leseMusterText(TAKT_TEXT);
  const spuren = Array.from({ length: 20 }, (_, i) => ({ nr: i + 1, name: `T${i + 1}`, zellen: [{ laenge_beats: 4 }],
    laeuft: i < 3 ? { muster: 1, ab_beat: 0 } : null, muster: t.spuren[i + 1] }));
  const r = rasterVon({ typ: 'takt16', spuren }, 1, 0.5);
  assert.equal(r.wort, 'TAKT-16');
  assert.equal(r.zeilen.length, 16);
  assert.deepEqual(r.zeilen[0].schritte.map((s) => (s.an ? 1 : 0)).join(''), '1000100010101000');
  assert.equal(r.zeilen[0].aktiv, 2);
  assert.equal(r.zeilen[2].anzahl, 8);                                   // half bar cell
  assert.equal(r.zeilen[2].ausserhalb.filter(Boolean).length, 8);        // steps 9..16 do not exist
  assert.equal(r.zeilen[5].aktiv, -1);                                   // not playing
  assert.equal(r.zeilen[5].spielt, null);
});

test('LOWLINE raster: one row, accent and slide lanes from the text', () => {
  const t = leseMusterText(LOW_TEXT);
  const r = rasterVon({ typ: 'lowline', spuren: [
    { nr: 1, zellen: [null, { laenge_beats: 4 }], laeuft: { muster: 2, ab_beat: 4 }, muster: t.spuren[1] },
    { nr: 2, zellen: [] },
  ] }, 4, 6);
  assert.equal(r.zeilen.length, 1);                                      // the voice has one track
  assert.equal(r.lowline, true);
  const z = r.zeilen[0];
  assert.deepEqual(z.akzentBahn.map((x) => (x ? 1 : 0)).join(''), '1000000000001000');
  assert.deepEqual(z.slideBahn.map((x) => (x ? 1 : 0)).join(''), '0000100000000000');
  assert.equal(z.aktiv, 8);
});

const RAW_TEXT = `muster 1  1bar
spur 1
noten bass  1/16  c1! . c1^L4 . d#1 . . c2L2 c1 . . . c1L8 . . .
werte acc  1/16  1 . . . . . . . . . . . 1 . . .
`;

test('RAWLINE raster: one row, word, accent and slide lanes, loop outline over the covered steps', () => {
  const t = leseMusterText(RAW_TEXT);
  const n = t.spuren[1].noten;
  assert.deepEqual(n.filter((x) => x.schleife).map((x) => [x.beat, x.schleife]), [[0.5, 4], [1.75, 2], [3, 8]]);
  assert.equal(n.find((x) => x.beat === 0.5).slide, true);              // `^` and `L4` on one token
  const r = rasterVon({ typ: 'rawline', spuren: [
    { nr: 1, zellen: [{ laenge_beats: 4 }], laeuft: { muster: 1, ab_beat: 0 }, muster: t.spuren[1] },
    { nr: 2, zellen: [] },
  ] }, 3, 1);
  assert.equal(r.wort, 'RAWLINE');
  assert.equal(r.rawline, true);
  assert.equal(r.zeilen.length, 1);
  assert.equal(kopfText(3, 'rawline'), 'PLACE 3 · RAWLINE');
  const z = r.zeilen[0];
  assert.equal(z.akzentBahn.map((x) => (x ? 1 : 0)).join(''), '1000000000001000');
  // the `^` on step 2 glides into the NEXT note (step 4): the slide shows on the target step, as in the housing
  assert.equal(z.slideBahn.map((x) => (x ? 1 : 0)).join(''), '0000100000000000');
  assert.equal(z.slideZiel, true);
  // L4 on step 2 covers steps 2..5, L2 on step 7 covers 7..8, L8 on step 12 covers 12..13
  assert.equal(z.schleifeBahn.join(','), '0,0,4,0,0,0,0,2,0,0,0,0,8,0,0,0');
  assert.equal(z.schleifeBedeckt.map((x) => (x ? 1 : 0)).join(''), '0011110110001100');
  assert.equal(z.aktiv, 4);
});

test('RAWLINE raster: a cell without loops has no outline; other types never get one', () => {
  const z = rasterVon({ typ: 'rawline', spuren: [{ nr: 1, laeuft: { muster: 1, ab_beat: 0 }, zellen: [{ laenge_beats: 4 }],
    muster: leseMusterText(LOW_TEXT).spuren[1] }] }, 1, 0).zeilen[0];
  assert.equal(z.schleifeBahn.every((x) => x === 0), true);
  assert.equal(z.schleifeBedeckt.every((x) => !x), true);
});

test('step rate: the text line `schritt` is read per track, absent = null', () => {
  const t = (w) => leseMusterText(`muster 1  1bar\nspur 1\n${w}noten bass  1/16  c1\n`).spuren[1].schritt;
  assert.equal(t(''), null);
  assert.equal(t('schritt 1/8\n'), 0.5);
  assert.equal(t('schritt 1/32\n'), 0.125);
  assert.equal(t('schritt 1/16t\n'), 1 / 6);
  assert.equal(t('schritt 1/16\n'), 0.25);
});

test('step rate: playhead and steps follow the cell step (0.5, 0.125, 1/6)', () => {
  const o = { abBeat: 0, laengeBeats: 4 };
  assert.equal(aktuellerSchritt({ ...o, beat: 1, schrittBeats: 0.5 }), 2);
  assert.equal(aktuellerSchritt({ ...o, beat: 1, schrittBeats: 0.125 }), 8);
  assert.equal(aktuellerSchritt({ ...o, beat: 1, schrittBeats: 1 / 6 }), 6);
  assert.equal(aktuellerSchritt({ ...o, beat: 3.99, schrittBeats: 1 / 6 }), 23);
  assert.equal(schritteVon(null, 4, 0.5).length, 8);
  assert.equal(schritteVon(null, 4, 1 / 6).length, 24);
  assert.equal(schritteVon(null, 4, 0.125).length, 32);
  const s = schritteVon({ noten: [{ beat: 1 / 3, ton: 40, vel: 100, laenge: 1 / 3 }, { beat: 0.5, ton: 41, vel: 100, laenge: 0.5 }] }, 4, 1 / 6);
  assert.deepEqual([s[2].an, s[2].ton, s[2].halten, s[3].an, s[3].ton, s[4].halten], [true, 40, false, true, 41, true]);
});

test('step rate: a rawline cell with `schritt` is drawn in its own step, beats and bars follow', () => {
  const eintrag = (zellSchritt, muster) => ({ typ: 'rawline', spuren: [{ nr: 1, zellen: [{ laenge_beats: 4, schritt: zellSchritt }],
    laeuft: { muster: 1, ab_beat: 0 }, muster }] });
  const t = leseMusterText('muster 1  1bar\nspur 1\nschritt 1/8\nnoten bass  1/8  c1 . c2 . d#1 . . c1\n');
  const z = rasterVon(eintrag(0.5, t.spuren[1]), 1, 1.2).zeilen[0];
  assert.deepEqual([z.schrittBeats, z.anzahl, z.seiten, z.aktiv], [0.5, 8, 1, 2]);
  assert.deepEqual(z.schritte.slice(0, 8).map((x) => x.ton), [36, null, 48, null, 39, null, null, 36]);
  assert.equal(z.ausserhalb.filter(Boolean).length, 8);                 // 8 of the 16 cells exist
  assert.equal(z.beatBahn.slice(0, 8).map((x) => (x ? 1 : 0)).join(''), '10101010');
  // the zelle field alone (text without the line) gives the same rate; 1/16t: 24 steps = two pages, bar 1 of 1
  const d = rasterVon(eintrag(1 / 6, { noten: [] }), 1, 2.5).zeilen[0];
  assert.deepEqual([d.schrittBeats, d.anzahl, d.seiten, d.seite, d.aktiv, d.takte], [1 / 6, 24, 2, 0, 15, 1]);
  assert.equal(d.beatBahn.map((x) => (x ? 1 : 0)).join(''), '1000001000001000');
  // no `schritt` anywhere: the old 16 steps a bar
  const alt = rasterVon(eintrag(undefined, { noten: [] }), 1, 0).zeilen[0];
  assert.deepEqual([alt.schrittBeats, alt.anzahl], [0.25, 16]);
});

test('knob names come from the panel of the graph; without it the type table or KNOB n', () => {
  const panel = { sections: [{ id: 'a', controls: [{ type: 'knob', label: 'Cutoff', bind: { param: 'k9' } },
    { type: 'selector', label: 'Wave', bind: { param: 'k7' }, options: ['Saw'] }, { type: 'matrix', label: 'x' }] }] };
  const namen = panelNamen(panel);
  assert.deepEqual(namen, { k9: 'CUTOFF', k7: 'WAVE' });
  assert.equal(knopfName('k9', namen), 'CUTOFF');
  assert.equal(knopfName('k9'), 'KNOB 9');
  assert.equal(knopfName('k25', namen), 'ACCENT');                     // the lowline lane names stay
  assert.deepEqual(knoepfeVon('rawline', { k9: 0.5, k3: 0.1 }, namen).map((x) => x.label), ['ENV MOD', 'CUTOFF']);
  assert.deepEqual(panelNamen(null), {});
  assert.equal(bewegterKnopf({ param: 'Knob 9', nach: 0.6 }).key, 'k9');         // the regie event says `Knob 9`; the stand and the panel say k9
  assert.equal(bewegterKnopf({ param: 'Cutoff', nach: 0.6 }).key, 'Cutoff');
});

test('empty place and a stopped machine', () => {
  assert.equal(rasterVon(null, 1, 0), null);
  const r = rasterVon({ typ: 'frei', spuren: [{ nr: 1, zellen: [], laeuft: { muster: null, ab_beat: 0 } }] }, 3, 10);
  assert.equal(r.wort, 'FREE BOX');
  assert.equal(r.laeuft, false);
  assert.equal(r.zeilen[0].aktiv, -1);
  assert.equal(r.zeilen[0].schritte.every((s) => !s.an), true);
});

test('knobs: RB-338 shows its eight, others the keys they carry', () => {
  const rb = knoepfeVon('rb338', { cutoff: 0.2, resonanz: 1.4 });
  assert.equal(rb.length, 8);
  assert.deepEqual(rb.find((k) => k.key === 'cutoff'), { key: 'cutoff', label: 'CUTOFF', wert: 0.2 });
  assert.equal(rb.find((k) => k.key === 'resonanz').wert, 1);            // clamped
  assert.equal(rb.find((k) => k.key === 'tune').wert, null);             // not known yet
  const takt = knoepfeVon('takt16', { k10: 0.5, k2: 0.1, name: 'x', k3: 0.3 });
  assert.deepEqual(takt.map((k) => k.key), ['k2', 'k3', 'k10']);
  assert.equal(knopfName('k25'), 'ACCENT');
  assert.equal(knopfName('env_mod'), 'ENV MOD');
  assert.equal(knopfName('k7'), 'KNOB 7');
});

test('probe event: RB-338 cutoff 0.2 -> 0.7 over 16 bars on place 2, unit 1', () => {
  const e = probe.ereignisse.find((x) => x.a === 'regie' && x.f.art === 'maschine');
  assert.ok(e, 'the probe holds a machine ramp event');
  const k = bewegterKnopf(e.f);
  assert.deepEqual([k.spur, k.key, k.label, k.von, k.nach, k.takte], [1, 'cutoff', 'CUTOFF', 0.2, 0.7, 16]);
  assert.equal(e.f.ziel.platz, 2);
  assert.equal(kopfText(e.f.ziel.platz, 'rb338'), 'PLACE 2 · RB-338');
  const r = { von: k.von, nach: k.nach, takte: k.takte, abBeat: 32 };
  assert.equal(rampenWert({ ...r, beat: 20 }), 0.2);
  assert.ok(Math.abs(rampenWert({ ...r, beat: 32 + 32 }) - 0.45) < 1e-9);   // half way = 8 bars = 32 beats
  assert.equal(rampenWert({ ...r, beat: 1000 }), 0.7);
  assert.equal(rampenWert({ ...r, abBeat: null, beat: 40 }), null);
  assert.equal(rampeRest({ takte: 16, abBeat: 32, beat: 64 }), 8);
  assert.equal(rampeRest({ takte: 16, abBeat: 32, beat: 500 }), 0);
});

test('moved knob from the raw machine event and from events without a knob', () => {
  const k = bewegterKnopf({ platz: 2, spur: 2, werte: { resonanz: 0.6 } });
  assert.deepEqual([k.spur, k.key, k.nach, k.von], [2, 'resonanz', 0.6, null]);
  assert.equal(bewegterKnopf({ art: 'maschine', ziel: { platz: 1 }, label: 'launch' }), null);
  assert.equal(bewegterKnopf(null), null);
});

test('RAWLINE raster: slide on the target step (lock lane on the note itself, `^` onto the next note, wrap at the seam); lowline too; other types keep the source', () => {
  const zeile = (typ, text) => {
    const t = leseMusterText(text);
    return rasterVon({ typ, spuren: [{ nr: 1, zellen: [{ laenge_beats: 4 }], laeuft: { muster: 1, ab_beat: 0 }, muster: t.spuren[1] }] }, 1, 1).zeilen[0];
  };
  const bahn = (z) => z.slideBahn.map((x) => (x ? 1 : 0)).join('');
  const lock = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1 . . . e1 . . . . . . . . .\nwerte slide  1/16  . . 1 . . . . . . . . . . . . .\n';
  assert.equal(bahn(zeile('rawline', lock)), '0010000000000000');
  // `^` on the last note glides over the seam onto the first one
  const naht = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . . . d1 . . e1^ . . . . . . . .\n';
  assert.equal(bahn(zeile('rawline', naht)), '1000000000000000');
  // a single note has nothing to glide from or into
  assert.equal(bahn(zeile('rawline', 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1^ . . . . . . . . . . . . . . .\n')), '0000000000000000');
  // lowline reads the slide on the target step too (its voice latches the lock on the trig of the target note)
  const low = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1^ . d1 . . . e1 . . . . . . . . .\n';
  assert.equal(bahn(zeile('lowline', low)), '0010000000000000');
  assert.equal(zeile('lowline', low).slideZiel, true);
  // the RB-338 and the others keep the slide on the source note
  const rb = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1^ . d1 . . . e1 . . . . . . . . .\n';
  assert.equal(zeile('rb338', rb).slideZiel, false);
  // the hold marks: a note that reaches over the next start into the slide does not show its overlap step as held
  const lang = { noten: [{ beat: 0, ton: 36, vel: 100, laenge: 0.875 }, { beat: 0.75, ton: 38, vel: 100, laenge: 0.125, slide: true, slideLock: true }] };
  assert.deepEqual(schritteVon(lang, 4, 0.25, true).map((s) => (s.halten ? 1 : 0)).slice(0, 4), [0, 1, 1, 0]);
});

test('every note grid the server writes is read: 1/4, 1/8, 1/16, 1/32 and 1/16t', () => {
  const grids = { '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/16t': 1 / 6 };
  for (const [g, beats] of Object.entries(grids)) {
    const m = leseMusterText(`muster 1\n  spur 1\n    noten bass ${g} c1 . d1!\n    werte acc ${g} 1 . 1`);
    const n = m.spuren[1].noten;
    assert.equal(n.length, 2, g);
    assert.ok(Math.abs(n[1].beat - 2 * beats) < 1e-9, g);
  }
});

test('knob names fall back per machine type: a rawline k27 is not a lowline name', () => {
  assert.equal(bewegterKnopf({ param: 'Knob 27' }, 'rawline').label, 'UNISON RETRIG');
  assert.equal(knopfName('k30', undefined, 'rawline'), 'ECHO FEEDBACK');
  assert.equal(knopfName('k31', undefined, 'rawline'), 'KNOB 31');
  assert.equal(knopfName('k27', { k27: 'FROM PANEL' }, 'rawline'), 'FROM PANEL');
  assert.equal(knopfName('k27', undefined, 'lowline'), 'PITCH ENV');
  assert.equal(knoepfeVon('rawline', { k28: 0.5 })[0].label, 'ECHO TIME');
});

test('knob names of a voice machine are loaded again when the graph of the type changes (not only once per type)', async () => {
  const { panelNamenLaden, leererZustand } = await import('../public/sende/state.js');
  const panel = (label) => ({ panel: { sections: [{ id: 'a', controls: [{ type: 'knob', label, bind: { param: 'k9' } }] }] } });
  const antworten = { 'rawline-stimme': panel('Cutoff'), 'rawline-zwei': panel('Reso'), 'ohne-panel': {} };
  const gefragt = [];
  const hole = async (name) => { gefragt.push(name); return antworten[name] ?? null; };
  const z = leererZustand(), karte = new Map();
  await panelNamenLaden(z, karte, 'rawline', undefined, hole, 1000);
  assert.deepEqual(z.knopfNamen.rawline, { k9: 'CUTOFF' });
  await panelNamenLaden(z, karte, 'rawline', 'rawline-stimme', hole, 2000);
  assert.deepEqual(gefragt, ['rawline-stimme'], 'the same graph, names there: asked once');
  await panelNamenLaden(z, karte, 'rawline', 'rawline-zwei', hole, 3000);
  assert.deepEqual(z.knopfNamen.rawline, { k9: 'RESO' }, 'another graph under the type: the names of the new panel');
  await panelNamenLaden(z, karte, 'rawline', 'ohne-panel', hole, 4000);
  assert.equal(z.knopfNamen.rawline, undefined, 'a graph without a panel does not keep the names of the old one');
  await panelNamenLaden(z, karte, 'rawline', 'ohne-panel', hole, 4000 + 30000);
  assert.equal(gefragt.length, 3, 'no panel: not asked again within a minute');
  await panelNamenLaden(z, karte, 'rawline', 'ohne-panel', hole, 4000 + 61000);
  assert.equal(gefragt.length, 4, 'no panel: asked again after a minute');
  await panelNamenLaden(z, karte, 'rb338', undefined, hole, 5000);
  assert.equal(gefragt.length, 4, 'other types have no panel names');
});
