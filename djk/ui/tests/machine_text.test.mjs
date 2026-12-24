// Groove machines S7: the text notation of machine patterns (machine_text.ts) and its routes POST/GET /maschine/text. The core side is a double as in
// machine_route.test.mjs; the live container is the real proj session of support/live_modul.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { leseMaschinenText, schreibeMusterText } from '../project/machine_text.ts';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';

async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  // the TAKT voice graph does not exist in the repo yet: fm-bass with every knob latched (lock lanes need latched knobs)
  const g = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), 'utf8'));
  for (const k of g.knoten) if (k.art === 'regler') k.rastet = 1;
  fs.writeFileSync(path.join(bk, 'takt-stimme.json'), JSON.stringify(g));
  // the graph of the DELAY return that every new machine owns
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  let id = 1000;
  const ctx = { ...z.ctx, sende: () => ++id, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas',
    verteile: () => {} };
  const roh = maschinenBereich(ctx, z.zugang, {});
  const bereich = {
    text: async (d, q = 'andreas') => { try { return await roh.text(d, q); } catch (e) { return alsAntwort(e, ctx); } },
    lesen: (platz, muster) => { try { return roh.textLesen(new URL(`http://x/maschine/text?platz=${platz}&muster=${muster}`));
      } catch (e) { return alsAntwort(e, ctx); } },
    neu: async (d) => roh.neu(d, 'andreas'),
  };
  const zelle = (spur, slot) => z.projekt().spuren.filter((s) => s.mzellen).sort((a, b) => a.nr - b.nr)[spur - 1].mzellen[slot - 1];
  return { ...z, bereich, zelle, roh };
}

const RB = `muster 1  1bar
spur 1  kit cutoff .4 env_mod .75
noten bass  1/16  c1! ~ . c1^ d#1 . . c2 | . . . . c1 . g1 ~
werte len  1/16  . . . . . . . .5 . . . . . . . .
retrig bass  1/16  . . . . . . . r9 . . . . . . . .
`;
// canonical form of RB written back (the writer's own layout): the round trip of THIS text must be identical
async function schreibe(z, platz, text) {
  const a = await z.bereich.text({ platz, text });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  return a;
}

test('rb338 text addresses unit 2', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 2, typ: 'rb338' });
  const a = await z.bereich.text({ platz: 2, text: 'muster 1  1bar\nspur 2  1bar\nnoten bass 1/16 c1 . d1 .\n' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const spuren = z.projekt().spuren.filter((x) => x.mzellen).sort((x, y) => x.nr - y.nr);
  assert.deepEqual(spuren.map((x) => x.name), ['B.1', 'B.2']);
  assert.equal(spuren[0].mzellen[0], null, 'unit 1 stays unchanged');
  assert.equal(spuren[1].mzellen[0].noten.length, 2, 'cell 1 of unit 2 holds the notes');
  const b = await z.bereich.text({ platz: 2, text: 'muster 1  1bar\nspur 3  1bar\nnoten bass 1/16 c1 . d1 .\n' });
  assert.equal(b.code, 400, JSON.stringify(b.j));
  assert.match(b.j.text, /1\.\.2/);
  assert.equal(z.projekt().spuren.filter((x) => x.mzellen).every((x) => x.mzellen.slice(1).every((c) => c === null)), true, 'nothing written');
});

test('rb338: accent, slide and tie become notes; slide = overlap into the next note of another pitch, tie = one longer note', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'rb338' });
  await schreibe(z, 1, `muster 2  1bar\nspur 1\nnoten bass  1/16  c1! ~ . c1^ d#1 . . c2\n`);
  const c = z.zelle(1, 2);
  assert.equal(c.name, 'A02');
  assert.equal(c.laenge_beats, 4);
  const n = c.noten.map(({ beat, laenge, ton, vel }) => [beat, laenge, ton, vel]);
  assert.deepEqual(n, [[0, 0.5, 36, 127], [0.75, 0.375, 36, 100], [1, 0.25, 39, 100], [1.75, 0.25, 48, 100]].map(([b, l, ton, v]) => [b, l, ton, v]));
  // the tie is ONE note of 2 cells, never two notes of one pitch
  assert.equal(c.noten.filter((x) => x.ton === 36 && x.beat < 0.5).length, 1);
  // the slide (c1 at 0.75, 0.375 long) reaches into the next note at 1 (another pitch): the unroller ends it with art 2 at that start
  const r = rolleZeileAus({ typ: 'rb338', raster: 'takt' }, [c], { rastend: () => new Set() });
  const ev = r.strom[0].einlauf.n;
  assert.ok(ev.some((e) => e[0] === 1 && e[1] === 36 && e[3] === 2), JSON.stringify(ev));
  assert.ok(ev.some((e) => e[0] === 0.5 && e[1] === 36 && e[3] === 0), 'the tied note ends at 0.5 with a plain off');
});

test('slide over the pass seam wraps to the first note; a slide into the same pitch and a slide on a takt16 are refused', () => {
  const ok = leseMaschinenText('muster 1 1bar\nspur 1\nnoten b 1/16 c1 . . . . . . . . . . . . . . d1^', 'rb338', 1);
  assert.ok(Array.isArray(ok), JSON.stringify(ok));
  const note = ok[0].spuren[0].zelle.noten.find((x) => x.ton === 38);
  assert.equal(note.beat, 3.75);
  assert.ok(note.beat + note.laenge > 4, 'reaches past the seam into the first note');
  const gleich = leseMaschinenText('muster 1 1bar\nspur 1\nnoten b 1/16 c1^ . . . c1', 'rb338', 1);
  assert.equal(gleich.grund, 'argument_ungueltig');
  assert.match(gleich.text, /^line 3, cell 0: .*ANOTHER pitch/);
  const takt = leseMaschinenText('muster 1 1bar\nspur 1\nnoten b 1/16 c1^ . . . d1', 'takt16', 16);
  assert.match(takt.text, /^line 3, cell 0: .*RB-338 only/);
});

test('round trip rb338: write the text, read it back, the same text; one pattern line per track; kit, len lane, retrig', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'rb338' });
  await schreibe(z, 1, RB);
  const a = z.bereich.lesen(1, 1);
  assert.equal(a.code, 200);
  const text = a.j.text;
  assert.match(text, /^muster 1  1bar\nspur 1  kit cutoff \.4 env_mod \.75\nnoten bass  1\/16  /);
  assert.match(text, /\nretrig bass  1\/16  .*r9/);
  // the identical text again: same model, same text
  const vor = JSON.stringify(z.zelle(1, 1));
  await schreibe(z, 1, text);
  assert.equal(z.bereich.lesen(1, 1).j.text, text);
  assert.deepEqual(JSON.parse(JSON.stringify(z.zelle(1, 1))).noten.map(({ id, ...x }) => x), JSON.parse(vor).noten.map(({ id, ...x }) => x));
  assert.deepEqual(z.zelle(1, 1).regler, { cutoff: 0.4, env_mod: 0.75 });
  assert.equal(z.zelle(1, 1).noten.find((x) => x.retrig).retrig.rate, 9);
});

const TAKT = `muster 4  2bar
spur 1  1bar  speed 1/2  kit k1 .5 k2 .2
noten kick 36  1/16  x...x...x.o.X...
bed kick  1/16  1:2 . . . 3:4 . . . !fill . pre . !1st . . .
chance kick  1/16  . . . . 50 . . . . . 25 . . . . .
werte k2  1/16  .2 . . . . . . . .9 . . . . . . .
spur 3
noten notes  1/16  c2 . . c2+e2 . . . . g2 ~ ~ .
euklid c2 3 8  r1 1  tro 2  op xor
spur 5  2bar
noten hat 42  1/16  x.x.x.x.x.x.x.x. | x.x.x.x.x.x.x.x.
`;

test('round trip takt16: bed, chance, retrig, euclid, lock lane, kit, speed, own length; spur 2 stays empty', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'takt16' });
  await schreibe(z, 1, TAKT);
  const c1 = z.zelle(1, 4), c3 = z.zelle(3, 4), c5 = z.zelle(5, 4);
  assert.equal(z.zelle(2, 4), null);
  assert.deepEqual([c1.laenge_beats, c1.tempo_faktor, c1.regler], [4, 0.5, { k1: 0.5, k2: 0.2 }]);
  assert.deepEqual([c3.laenge_beats, c5.laenge_beats], [8, 8]);
  assert.deepEqual(c1.huellkurven, [{ ziel: 'geraet.k2', punkte: [{ beat: 0, wert: 0.2, form: 'sprung' }, { beat: 2, wert: 0.9, form: 'sprung' }] }]);
  const kick = c1.noten.filter((n) => n.bed !== undefined || n.chance !== undefined).map((n) => [n.beat, n.bed, n.chance]);
  assert.deepEqual(kick, [[0, '1:2', undefined], [1, '3:4', 50], [2, '!fill', undefined], [2.5, 'pre', 25], [3, '!1st', undefined]]);
  assert.deepEqual(c3.zeilen, { 48: { euklid: { p1: 3, p2: 8, r1: 1, r2: 0, tro: 2, op: 'xor' } } });
  const akkord = c3.noten.filter((n) => n.beat === 0.75).map((n) => n.ton).sort();
  assert.deepEqual(akkord, [48, 52]);
  assert.equal(c3.noten.find((n) => n.ton === 55).laenge, 0.75, 'tie of 3 cells = one note');
  const a = z.bereich.lesen(1, 4);
  assert.equal(a.code, 200);
  const text = a.j.text;
  assert.match(text, /^muster 4  2bar\nspur 1  1bar  speed 1\/2  kit k1 \.5 k2 \.2\nnoten t36 36  1\/16/);
  // the written text is a fixed point: writing it again changes nothing
  const rev = z.projekt().rev;
  await schreibe(z, 1, text);
  assert.ok(z.projekt().rev > rev);
  assert.equal(z.bereich.lesen(1, 4).j.text, text);
});

test('error lines name line and cell; nothing is written when one line is wrong (all or nothing)', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'takt16' });
  const bad = async (text) => z.bereich.text({ platz: 1, text });
  const fall = [
    ['spur 1\nnoten a 1/16 c1', /^line 1: spur: the text starts with muster|^line 1: spur/],
    ['muster 1\nspur 1\nnoten a 1/16 c1 . q9', /^line 3, cell 2: q9/],
    ['muster 1\nspur 1\nnoten a 1/16 c1 ~ ~\nbed a 1/16 1:9', /^line 4, cell 0: 1:9/],
    ['muster 1\nspur 1\nnoten a 1/16 c1 . . . c1\nchance a 1/16 . 50', /^line 4, cell 1: no note starts in this cell/],
    ['muster 1\nspur 1\nnoten a 1/16 c1\nchance a 1/16 100', /^line 4, cell 0: chance takes an integer 1..99/],
    ['muster 1\nspur 1\nnoten a 1/16 . ~', /^line 3, cell 1: a tie/],
    ['muster 1\nspur 1\nnoten a 1/16 c1\nretrig a 1/16 r17', /^line 4, cell 0: r17/],
    ['muster 1\nspur 1\neuklid c2 17 8', /^line 3: euklid: the pulses p1 and p2 are at most 16/],
    ['muster 1\nspur 17', /^line 2: spur: an integer 1..16/],
    ['muster 1\nspur 1\nnoten a 1/16 c1 c1 c1 c1 c1 c1 c1 c1 c1 c1 c1 c1 c1 c1 c1 c1 c1', /^line 3: 17 cells, the pattern has 16/],
    ['muster 1\nspur 1 kit cutoff .4', /^line 2: kit cutoff: k1\.\.k64/],
    ['muster 1\nspur 1\nfoo bar', /^line 3: foo: unknown line/],
  ];
  for (const [text, re] of fall) {
    const a = await bad(text);
    assert.equal(a.code, 400, text);
    assert.equal(a.j.fehler, 'argument_ungueltig', text);
    assert.match(a.j.text ?? '', re, text);
  }
  // second track wrong: the first track of the same text is not written either
  const a = await bad('muster 3\nspur 1\nnoten a 1/16 c1\nspur 2\nnoten a 1/16 zz');
  assert.equal(a.code, 400);
  assert.equal(z.zelle(1, 3), null);
  // a model refusal inside the list (a lock lane on an unlatched... or a refused unroll) keeps the write whole as well
  const leer = await bad('   ');
  assert.equal(leer.code, 400);
  assert.equal((await z.bereich.text({ platz: 2, text: 'muster 1\nspur 1\nnoten a 1/16 c1' })).j.fehler, 'maschine_fehlt');
  assert.equal((await z.bereich.text({ platz: 1, text: 'muster 1', extra: 1 })).j.fehler, 'argument_unbekannt');
  assert.equal(z.bereich.lesen(1, 17).j.fehler, 'argument_ungueltig');
  assert.equal(z.bereich.lesen(3, 1).j.fehler, 'maschine_fehlt');
});

test('a write says what it wrote in short: patterns, tracks, the number of notes, and warnings only about what needs attention', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'takt16' });
  const a = await z.bereich.text({ platz: 1, text: 'muster 2\nspur 3\nnoten a 36 1/16 x...x...\nspur 1\nnoten a 38 1/16 ..x.\nmuster 1\nspur 1\nnoten a 36 1/16 ....\n' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.patterns, a.j.tracks, a.j.notes], [[1, 2], [1, 3], 3]);
  assert.deepEqual(a.j.warnings, ['pattern 1 track 1 is written without a note']);
  const b = await z.bereich.text({ platz: 1, text: 'muster 2\nspur 1\nnoten a 38 1/16 x...\n' });
  assert.deepEqual([b.j.patterns, b.j.tracks, b.j.notes, b.j.warnings], [[2], [1], 1, []]);
  // a write onto the pattern a track plays is heard from the next pass only: said once per track
  const id = z.projekt().spuren.filter((s) => s.mzellen).sort((x, y) => x.nr - y.nr)[0].id;
  z.roh.ereignis('/uhr', { beat: 8, bpm: 120 });
  z.roh.ereignis('/zustand/zelle', { spur: id, zelle: 2, ab_beat: 4, wartend: -1, wartend_ab: 0, verwaist: 0 });
  const c = await z.bereich.text({ platz: 1, text: 'muster 2\nspur 1\nnoten a 38 1/16 ..x.\n' });
  assert.deepEqual(c.j.warnings, ['track 1 plays pattern 2 now: the change is heard from its next pass']);
});

test('a text with several patterns and tracks is ONE undo step; the pattern of a lock lane on an rb338 is refused', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'takt16' });
  const rev0 = z.projekt().rev;
  const a = await z.bereich.text({ platz: 1,
    text: 'muster 1\nspur 1\nnoten a 36 1/16 x...\nspur 2\nnoten a 38 1/16 ..x.\nmuster 2\nspur 1\nnoten a 36 1/16 xxxx\n' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.rev, rev0 + 1, 'one revision');
  assert.ok(z.zelle(1, 1) && z.zelle(2, 1) && z.zelle(1, 2));
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200);
  assert.deepEqual([z.zelle(1, 1), z.zelle(2, 1), z.zelle(1, 2)], [null, null, null]);
  const rb = leseMaschinenText('muster 1\nspur 1\nnoten a 1/16 c1\nwerte k3 1/16 .5', 'rb338', 1);
  assert.match(rb.text, /^line 4: werte k<n>: lock lanes exist on a takt16 only/);
});

test('writer says what it cannot write; GET text of an empty row is the head only', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'rb338' });
  assert.equal(z.bereich.lesen(1, 5).j.text, 'muster 5  1bar\n');
  const c = { name: 'X', farbe: 0, art: 'midi', laenge_beats: 4, noten: [
    { beat: 0, laenge: 0.2, ton: 36, vel: 90 }, { beat: 0.1, laenge: 0.2, ton: 38, vel: 100 }, { beat: 1, laenge: 0.25, ton: 40, vel: 100, wdh: 2 }] };
  const a = await z.roh.zelle({ platz: 1, spur: 1, slot: 5, zelle: c }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const text = z.bereich.lesen(1, 5).j.text;
  assert.match(text, /; not written .*1 note\(s\) with wdh or versatz, 1 off-grid note\(s\)/);
  assert.match(text, /werte vel  1\/16  90/, 'a velocity off the accent scale gets its lane');
  assert.match(text, /werte len  1\/16  \.8/, 'a length off the token length gets its lane');
  // the comment does not break a read
  await schreibe(z, 1, text);
  assert.equal(z.zelle(1, 5).noten.length, 1);
});

test('shuffle round trip: spur block token writes cell swing and comes back', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'takt16' });
  const bahn = 'noten kick 36  1/16  x...x...x...x...';
  await schreibe(z, 1, `muster 2  1bar\nspur 1  1bar  shuffle 66\n${bahn}\nspur 2  1bar\n${bahn}\n`);
  assert.equal(z.zelle(1, 2).swing, 66);
  assert.equal(z.zelle(2, 2).swing, undefined);
  const a = z.bereich.lesen(1, 2);
  assert.match(a.j.text, /^spur 1 .*shuffle 66$/m);
  assert.equal(a.j.text.split('\n').filter((l) => l.includes('shuffle')).length, 1);
  await schreibe(z, 1, a.j.text);
  assert.equal(z.zelle(1, 2).swing, 66);
});

test('shuffle outside 51..80 is refused by the text reader', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'takt16' });
  for (const w of ['50', '81', 'x']) {
    const r = await z.bereich.text({ platz: 1, text: `muster 2  1bar\nspur 1  1bar  shuffle ${w}\nnoten kick 36  1/16  x...\n` });
    assert.notEqual(r.code, 200, `shuffle ${w}`);
  }
});

test('text reads kinds per track', () => {
  const arten = ['rb', 'bk'];
  const mit = (zeilen) => leseMaschinenText(`muster 1 1bar\n${zeilen}`, 'takt16', 2, arten);
  const gleit = 'noten b 1/16 c1 . . . d1^ . . . . . . . . . . .';
  assert.ok(Array.isArray(mit(`spur 1\n${gleit}`)), 'a slide on the rb track is accepted');
  assert.match(mit(`spur 2\n${gleit}`).text, /slide \^ exists on the RB-338/, 'a slide on the bk track is refused');
  assert.ok(Array.isArray(mit('spur 1  kit cutoff .4')), 'kit cutoff on the rb track');
  assert.ok(Array.isArray(mit('spur 2  kit k3 .4')), 'kit k3 on the bk track');
  assert.ok(!Array.isArray(mit('spur 1  kit k3 .4')), 'kit k3 on the rb track refused');
  assert.ok(!Array.isArray(mit('spur 2  kit cutoff .4')), 'kit cutoff on the bk track refused');
  assert.ok(Array.isArray(mit('spur 2\nnoten a 1/16 c1\nwerte k7 1/16 .2')), 'a lock lane on the bk track');
  assert.match(mit('spur 1\nnoten a 1/16 c1\nwerte k7 1/16 .2').text, /lock lanes/, 'refused on the rb track');
});

test('S-FEIN: a takt16 / rb338 track block with `schritt 1/32` reads steps of 0.125 beat; without the line the cell has no schritt', () => {
  for (const typ of ['takt16', 'rb338']) {
    const fein = leseMaschinenText('muster 1  1bar\nspur 1\nschritt 1/32\nnoten k  1/32  c1 . . . d1 . . .\n', typ, 1);
    assert.ok(Array.isArray(fein), JSON.stringify(fein));
    const z = fein[0].spuren[0].zelle;
    assert.equal(z.schritt, 0.125);
    assert.equal(z.laenge_beats, 4);
    assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.5]);
    const grob = leseMaschinenText('muster 1  1bar\nspur 1\nnoten k  1/16  c1 . . . d1 . . .\n', typ, 1)[0].spuren[0].zelle;
    assert.equal(grob.schritt, undefined);
    assert.deepEqual(grob.noten.map((n) => n.beat), [0, 1]);
  }
});
