// LOWLINE task 18: the text notation of the bass track kind. The six step lanes of the voice (k25..k30) have the names acc slide penv penvd mod tune
// in `werte`, in the unit of the knob; the reader puts a `sprung` point on every note in every one of the six lanes (neutral value when unset);
// `^` is a slide on a bass track like on an RB-338 unit; `richtung` and `n/8` round trip; k31 is written by the machine and refused in the text.
// Pure model and text tests, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { pruefeProjekt } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText, BASS_BAHNEN } from '../project/machine_text.ts';

const LATCHED = [24, 25, 26, 27, 28, 29, 30];     // k25..k31 as indices 0..63
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => {
  const p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  return p;
};
const valide = (p) => { const u = pruefeProjekt(JSON.parse(JSON.stringify(p))); assert.ok('projekt' in u, JSON.stringify(u)); };
const gruppeAn = (p, platz) => p.gruppen.find((g) => g.id === p.plaetze[platz - 1].gruppe);
const spurenVon = (p, g) => p.spuren.filter((s) => s.ausgang?.id === g.id);
const lowline = () => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'lowline' });
const takt16 = () => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
const frei = (...spuren) => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren });

// the text applied to the machine on place 1; returns the project and the cell of track 1 in slot 1
function schreibe(p, text) {
  const b = maschinenTextBefehle(p, 1, text);
  assert.ok(Array.isArray(b), JSON.stringify(b));
  const q = lauf(p, ...b);
  valide(q);
  return { p: q, zelle: spurenVon(q, gruppeAn(q, 1))[0].mzellen[0] };
}
const bahn = (z, k) => z.huellkurven.find((h) => h.ziel === `geraet.k${k}`);
const punkte = (z, k) => bahn(z, k).punkte.map((x) => [x.beat, x.wert]);
const nah = (a, b) => assert.equal(a.length, b.length) || a.forEach(([beat, w], i) => {
  assert.ok(Math.abs(beat - b[i][0]) < 1e-9 && Math.abs(w - b[i][1]) < 1e-6, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
});

// notes at the beats 0, 0.5, 1.5 (steps 0, 2, 6 of 1/16)
const KOPF = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1 . . . e1 . . . . . . . . .\n';

test('werte acc on a bass track writes a k25 point on every note, and the other five lanes carry their neutral value there', () => {
  const { zelle } = schreibe(lowline(), `${KOPF}werte acc  1/16  1 . . . . . 1 .\n`);
  nah(punkte(zelle, 25), [[0, 1], [0.5, 0], [1.5, 1]]);
  nah(punkte(zelle, 26), [[0, 0], [0.5, 0], [1.5, 0]]);
  nah(punkte(zelle, 27), [[0, 0], [0.5, 0], [1.5, 0]]);
  nah(punkte(zelle, 28), [[0, 0.5], [0.5, 0.5], [1.5, 0.5]]);   // decay step 5 of 1..9
  nah(punkte(zelle, 29), [[0, 0.5], [0.5, 0.5], [1.5, 0.5]]);   // mod step 0 of -64..64
  nah(punkte(zelle, 30), [[0, 0.5], [0.5, 0.5], [1.5, 0.5]]);   // fine tune 0 of -50..50
  assert.ok(zelle.huellkurven.every((h) => h.punkte.every((q) => q.form === 'sprung')));
  assert.equal(bahn(zelle, 31), undefined, 'k31 is written by the unroller, never by the text');
});

test('a cell without any step lane still gets the six lanes, all neutral', () => {
  const { zelle } = schreibe(lowline(), KOPF);
  assert.deepEqual(zelle.huellkurven.map((h) => h.ziel), [25, 26, 27, 28, 29, 30].map((k) => `geraet.k${k}`));
  assert.equal(punkte(zelle, 25).length, 3);
});

test('the aliases take the unit of the knob: steps for penv and penvd, -64..64 for mod, cents for tune', () => {
  const { zelle } = schreibe(lowline(), `${KOPF}`
    + 'werte penv  1/16  3 . 9 . . . 0 .\nwerte penvd  1/16  1 . 9 . . . . .\nwerte mod  1/16  64 . -64 . . . . .\n'
    + 'werte tune  1/16  25 . -50 . . . 12.5 .\nwerte slide  1/16  . . 1 . . . . .\n');
  nah(punkte(zelle, 27), [[0, 3 / 9], [0.5, 1], [1.5, 0]]);
  nah(punkte(zelle, 28), [[0, 0], [0.5, 1], [1.5, 0.5]]);
  nah(punkte(zelle, 29), [[0, 1], [0.5, 0], [1.5, 0.5]]);
  nah(punkte(zelle, 30), [[0, 0.75], [0.5, 0], [1.5, 0.625]]);
  nah(punkte(zelle, 26), [[0, 0], [0.5, 1], [1.5, 0]]);
});

test('the raw form werte k25..k30 stays a knob position and fills the other lanes the same way', () => {
  const { zelle } = schreibe(lowline(), `${KOPF}werte k29  1/16  .75 . . . . . . .\n`);
  nah(punkte(zelle, 29), [[0, 0.75], [0.5, 0.5], [1.5, 0.5]]);
  assert.equal(punkte(zelle, 25).length, 3);
});

test('a lane of another knob (k8) is kept as written, the six step lanes follow it', () => {
  const { zelle } = schreibe(lowline(), `${KOPF}werte k8  1/16  .2 . . . . . .9 .\n`);
  assert.deepEqual(zelle.huellkurven.map((h) => h.ziel).slice(0, 2), ['geraet.k8', 'geraet.k25']);
  assert.equal(zelle.huellkurven.length, 7);
});

test('a chord and a note lane on the 1/32 grid: one point per distinct start beat', () => {
  const zellen = (an) => Array.from({ length: 32 }, (_, i) => an[i] ?? '.').join(' ');
  const { zelle } = schreibe(lowline(), `muster 1  1bar\nspur 1\nnoten bass  1/32  ${zellen({ 0: 'c1+g1', 2: 'd1', 16: 'e1' })}\n`
    + `werte acc  1/32  ${zellen({ 0: '1', 16: '1' })}\n`);
  nah(punkte(zelle, 25), [[0, 1], [0.25, 0], [2, 1]]);
});

test('the aliases are refused with a reason: on a takt16 track, on an RB-338 unit, in a cell without a note, out of range, twice', () => {
  const t16 = leseMaschinenText(`${KOPF}werte acc  1/16  1\n`, 'takt16', 16, ['bk']);
  assert.match(t16.text, /^line 4: werte acc: the step lanes \(acc slide penv penvd mod tune\) exist on a LOWLINE or RAWLINE bass track only/);
  const rb = leseMaschinenText('muster 1\nspur 1\nnoten bass 1/16 c1\nwerte tune 1/16 5\n', 'rb338', 2, ['rb', 'rb']);
  assert.match(rb.text, /exist on a LOWLINE or RAWLINE bass track only/);
  const f = leseMaschinenText(`${KOPF}werte mod  1/16  1\n`, 'frei', 2, ['bk', 'bass']);
  assert.match(f.text, /exist on a LOWLINE or RAWLINE bass track only/, 'track 1 of the free box is a bk track');
  const leer = leseMaschinenText(`${KOPF}werte acc  1/16  . 1\n`, 'lowline', 1, ['bass']);
  assert.match(leer.text, /^line 4, cell 1: no note starts in this cell/);
  assert.match(leseMaschinenText(`${KOPF}werte penv  1/16  10\n`, 'lowline', 1, ['bass']).text, /penv: a whole number 0\.\.9 expected, got 10/);
  assert.match(leseMaschinenText(`${KOPF}werte penv  1/16  2.5\n`, 'lowline', 1, ['bass']).text, /penv: a whole number 0\.\.9 expected, got 2\.5/);
  assert.match(leseMaschinenText(`${KOPF}werte penvd  1/16  0\n`, 'lowline', 1, ['bass']).text, /penvd: a whole number 1\.\.9 expected/);
  assert.match(leseMaschinenText(`${KOPF}werte tune  1/16  51\n`, 'lowline', 1, ['bass']).text, /tune: a number -50\.\.50 expected/);
  assert.match(leseMaschinenText(`${KOPF}werte acc  1/16  2\n`, 'lowline', 1, ['bass']).text, /acc: a number 0\.\.1 expected/);
  assert.match(leseMaschinenText(`${KOPF}werte acc  1/16  1\nwerte acc  1/16  1\n`, 'lowline', 1, ['bass']).text, /werte acc: twice in the track/);
  assert.match(leseMaschinenText(`${KOPF}werte acc  1/16  1\nwerte k25  1/16  1\n`, 'lowline', 1, ['bass']).text, /werte k25: twice in the track/);
});

test('k31 (slide time) is refused in the text: the machine writes it from the gates', () => {
  const r = leseMaschinenText(`${KOPF}werte k31  1/16  .5\n`, 'lowline', 1, ['bass']);
  assert.match(r.text, /^line 4: werte k31: the slide time is written by the machine itself/);
});

test('^ (slide) is accepted on a bass track like on an RB-338 unit, in a lowline machine and in a free box, and refused on a graph track', () => {
  const t = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1^ d1 . . e1 . . .\n';
  for (const [typ, arten] of [['lowline', ['bass']], ['frei', ['bass']]]) {
    const m = leseMaschinenText(t, typ, 1, arten);
    assert.ok(Array.isArray(m), JSON.stringify(m));
    const n = m[0].spuren[0].zelle.noten;
    assert.equal(n[0].laenge, 0.25 + 0.125, 'until the next start plus half a cell');
  }
  assert.match(leseMaschinenText(t, 'takt16', 1, ['bk']).text, /slide \^ exists on the RB-338 only/);
  assert.match(leseMaschinenText(t, 'frei', 1, ['bk']).text, /slide \^ exists on an RB-338 unit or a LOWLINE or RAWLINE bass track only/);
  assert.ok(Array.isArray(leseMaschinenText(t, 'rb338', 1, ['rb'])));
});

test('richtung pp2 and 3/8 round trip through the writer and the reader of a lowline machine', () => {
  const text = `${KOPF}richtung pp2\nbed bass  1/16  3/8 . 5/8 . . . . .\nwerte acc  1/16  1 . . . . . 1 .\n`;
  const { p, zelle } = schreibe(lowline(), text);
  assert.equal(zelle.richtung, 'pp2');
  assert.deepEqual(zelle.noten.map((n) => n.bed), ['3/8', '5/8', undefined]);
  const aus = schreibeMusterText(p, 1, 1);
  assert.match(aus, /^richtung pp2$/m);
  assert.match(aus, /^bed bass {2}1\/16 {2}3\/8 \. 5\/8/m);
  const { zelle: nochmal } = schreibe(lowline(), aus);
  assert.deepEqual(nochmal.richtung, zelle.richtung);
  assert.deepEqual(nochmal.noten, zelle.noten);
  assert.deepEqual(nochmal.huellkurven, zelle.huellkurven);
});

test('the writer says the step lanes by their names, in the unit of the knob, and leaves a neutral lane out', () => {
  const text = `${KOPF}werte acc  1/16  1 . . . . . . .\nwerte mod  1/16  -12 . 7 . . . . .\nwerte tune  1/16  . . . . . . 3 .\n`;
  const { p, zelle } = schreibe(lowline(), text);
  const aus = schreibeMusterText(p, 1, 1);
  assert.match(aus, /^werte acc {2}1\/16 {2}1 \. \. \./m, aus);
  assert.match(aus, /^werte mod {2}1\/16 {2}-12 \. 7 \./m, aus);
  assert.match(aus, /^werte tune {2}1\/16 /m, aus);
  assert.doesNotMatch(aus, /werte (slide|penv|penvd)/, 'a lane that is neutral everywhere is not written');
  assert.doesNotMatch(aus, /werte k2\d/, aus);
  assert.deepEqual(schreibe(lowline(), aus).zelle.huellkurven, zelle.huellkurven);
});

test('a bass track in a free box reads and writes the aliases too, a graph track next to it keeps werte k<n>', () => {
  const p = frei('bk:lowline-stimme', 'bk:takt-stimme');
  const text = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1 .\nwerte acc  1/16  1 . 1 .\n';
  const b = maschinenTextBefehle(p, 1, text);
  assert.ok(Array.isArray(b), JSON.stringify(b));
  const q = lauf(p, ...b);
  const aus = schreibeMusterText(q, 1, 1);
  assert.match(aus, /^werte acc /m, aus);
  const g = maschinenTextBefehle(p, 1, 'muster 1\nspur 2\nnoten t 36 1/16 x.x.\nwerte k3  1/16  .5 . . .\n');
  assert.ok(Array.isArray(g), JSON.stringify(g));
  assert.equal(g[0].zelle.huellkurven.length, 1, 'no step lanes are added to a graph track');
  assert.match(maschinenTextBefehle(p, 1, 'muster 1\nspur 2\nnoten t 36 1/16 x.x.\nwerte acc 1/16 1\n').text, /LOWLINE or RAWLINE bass track only/);
});

test('the unroller hands the voice the lane values of each note: accent on the written steps only, plus the derived slide time', () => {
  const { p, zelle } = schreibe(lowline(), `${KOPF}werte acc  1/16  1 . . . . . 1 .\nwerte tune  1/16  . . 20 . . . . .\n`);
  const m = gruppeAn(p, 1).maschine;
  const ev = rolleZeileAus(m, [{ id: 'c', name: 'c', farbe: 1, ...zelle }], { rastend: () => new Set(LATCHED) }).strom[0].einlauf.n.filter((e) => e[3] === 1);
  assert.equal(ev.length, 3);
  const wert = (e, k) => e[4].find((t) => t[0] === k - 1)[1];
  assert.deepEqual(ev.map((e) => wert(e, 25)), [1, 0, 1]);
  assert.deepEqual(ev.map((e) => Math.round(wert(e, 30) * 1000) / 1000), [0.5, 0.7, 0.5]);
  assert.ok(ev.every((e) => e[4].some((t) => t[0] === 30)), 'k31 present on every note');
});

test('BASS_BAHNEN agrees with the knob table of lowline_vorgaben.py: knob, range and neutral value of the six lanes', () => {
  const py = readFileSync(new URL('../../instruments/modular_dsp/lowline_vorgaben.py', import.meta.url), 'utf8');
  assert.equal(BASS_BAHNEN.length, 6);
  for (const b of BASS_BAHNEN) {
    const m = new RegExp(`\\(${b.k},\\s*"[a-z_]+",\\s*"[^"]+",\\s*(-?[0-9.]+),\\s*(-?[0-9.]+),\\s*0,\\s*(-?[0-9.]+),\\s*1\\)`).exec(py);
    assert.ok(m, `knob ${b.k} (latched, linear) in KNOEPFE`);
    assert.equal(b.lo, Number(m[1]), `${b.alias} lo`);
    assert.equal(b.hi, Number(m[2]), `${b.alias} hi`);
    assert.equal(b.neutral, Number(m[3]), `${b.alias} neutral = the default of the knob`);
  }
  assert.deepEqual(BASS_BAHNEN.map((b) => b.alias), ['acc', 'slide', 'penv', 'penvd', 'mod', 'tune']);
  assert.deepEqual(BASS_BAHNEN.map((b) => b.k), [25, 26, 27, 28, 29, 30]);
});

// the page route as the hand tool uses it: neu {typ: lowline}, text {platz, text}, text {platz, muster} (the real graph of the voice, latched knobs)
async function routenAufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  for (const n of ['lowline-stimme', 'fx-delay-sync']) {
    fs.copyFileSync(new URL(`../../instruments/modular_dsp/demos/${n}.json`, import.meta.url), path.join(bk, `${n}.json`));
  }
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  let id = 1000;
  const ctx = { ...z.ctx, sende: () => ++id, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas',
    verteile: () => {} };
  const roh = maschinenBereich(ctx, z.zugang, {});
  return { z, roh, ctx };
}

test('route: neu lowline, then the bass text with step lanes, richtung and n/8 is written, read back and written again unchanged', async (t) => {
  const { z, roh, ctx } = await routenAufbau(t);
  const neu = await roh.neu({ platz: 1, typ: 'lowline' }, 'andreas');
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const text = 'muster 1  1bar\nspur 1\nrichtung pp2\nnoten bass  1/16  c1! ~ . c1^ d#1 . . c2 | . . . . c1 . g1 ~\n'
    + 'werte acc  1/16  1 . . . . . . . . . . . 1 . . .\nwerte tune  1/16  . . . . 12 . . . . . . . . . . .\n'
    + 'bed bass  1/16  3/8 . . . . . . . . . . . . . . .\n';
  const a = await roh.text({ platz: 1, text }, 'andreas').catch((e) => alsAntwort(e, ctx));
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const zelle = z.projekt().spuren.find((x) => x.mzellen).mzellen[0];
  assert.equal(zelle.richtung, 'pp2');
  assert.deepEqual(zelle.huellkurven.map((h) => h.ziel), [25, 26, 27, 28, 29, 30].map((k) => `geraet.k${k}`));
  const aus = roh.textLesen(new URL('http://x/maschine/text?platz=1&muster=1')).j.text;
  assert.match(aus, /^richtung pp2$/m, aus);
  assert.match(aus, /^werte acc /m, aus);
  assert.match(aus, /^werte tune .*12/m, aus);
  const b = await roh.text({ platz: 1, text: aus }, 'andreas').catch((e) => alsAntwort(e, ctx));
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.equal(roh.textLesen(new URL('http://x/maschine/text?platz=1&muster=1')).j.text, aus, 'the text of the second write reads back the same');
});

test('route: a refused text names the line, writes nothing, and the aliases are refused on a takt16 machine', async (t) => {
  const { z, roh, ctx } = await routenAufbau(t);
  assert.equal((await roh.neu({ platz: 1, typ: 'lowline' }, 'andreas')).code, 200);
  const text = 'muster 1\nspur 1\nnoten bass 1/16 c1 . d1 .\nwerte penv 1/16 12\n';
  const schlecht = await roh.text({ platz: 1, text }, 'andreas').catch((e) => alsAntwort(e, ctx));
  assert.equal(schlecht.code, 400, JSON.stringify(schlecht.j));
  assert.match(schlecht.j.text, /line 4, cell 0: penv: a whole number 0\.\.9 expected, got 12/);
  assert.equal(z.projekt().spuren.find((x) => x.mzellen).mzellen[0], null, 'nothing written');
});

// Spec 3.5: every writer keeps a point per note in each of the six lanes, not only the text reader. A note added by the hand tool (`noten`/`dazu`)
// must not inherit accent, slide or any other lane value from the note before it; a removed note takes its points with it.
const basSpur = (p) => spurenVon(p, gruppeAn(p, 1))[0];
const dazu = (p, ...noten) => lauf(p, { befehl: 'maschine_noten_setzen', spur_id: basSpur(p).id, slot: 1, weg: [], dazu: noten });
const NEUTRAL = { 25: 0, 26: 0, 27: 0, 28: 0.5, 29: 0.5, 30: 0.5 };

test('dazu on a bass cell writes a neutral point per lane at the new note, so it does not inherit the accent of the note before', () => {
  const { p } = schreibe(lowline(), `${KOPF}werte acc  1/16  1 . . . . . . .\n`);
  const q = dazu(p, { beat: 1, laenge: 0.25, ton: 38, vel: 100 });
  valide(q);
  const z = basSpur(q).mzellen[0];
  nah(punkte(z, 25), [[0, 1], [0.5, 0], [1, 0], [1.5, 0]]);
  for (const k of [26, 27, 28, 29, 30]) nah(punkte(z, k), [[0, NEUTRAL[k]], [0.5, NEUTRAL[k]], [1, NEUTRAL[k]], [1.5, NEUTRAL[k]]]);
  assert.ok(z.huellkurven.every((h) => h.punkte.every((x) => x.form === 'sprung')));
  const g = gruppeAn(q, 1);
  const zeile = rolleZeileAus(g.maschine, [{ id: 'c', name: 'c', farbe: 1, ...z }], { rastend: () => new Set(LATCHED) });
  const ev = zeile.strom[0].einlauf.n.filter((e) => e[3] === 1);
  assert.equal(ev.find((e) => e[0] === 1)[4].find((x) => x[0] === 24)[1], 0, 'the new note plays with accent 0');
});

test('dazu at the beat of an existing note adds no second point; a note start in a lane that had no points gets all six lanes', () => {
  const { p } = schreibe(lowline(), `${KOPF}werte acc  1/16  1 . . . . . . .\n`);
  const q = dazu(p, { beat: 0, laenge: 0.25, ton: 43, vel: 90 });
  nah(punkte(basSpur(q).mzellen[0], 25), [[0, 1], [0.5, 0], [1.5, 0]]);
  const p1 = lowline();
  const leer = lauf(p1, { befehl: 'maschine_zelle_setzen', spur_id: basSpur(p1).id, slot: 1,
    zelle: { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten: [] } });
  const w = dazu(leer, { beat: 2, laenge: 0.25, ton: 36, vel: 100 });
  valide(w);
  assert.deepEqual(basSpur(w).mzellen[0].huellkurven.map((h) => h.ziel), [25, 26, 27, 28, 29, 30].map((k) => `geraet.k${k}`));
  nah(punkte(basSpur(w).mzellen[0], 28), [[2, 0.5]]);
});

test('weg on a bass cell removes the lane points of the removed note, and the lanes of the last note with it', () => {
  const { p, zelle } = schreibe(lowline(), `${KOPF}werte acc  1/16  1 . 1 . . . 1 .\n`);
  const eine = zelle.noten.find((n) => n.beat === 0.5);
  const q = lauf(p, { befehl: 'maschine_noten_setzen', spur_id: basSpur(p).id, slot: 1, weg: [eine.id], dazu: [] });
  valide(q);
  nah(punkte(basSpur(q).mzellen[0], 25), [[0, 1], [1.5, 1]]);
  for (const k of [26, 27, 28, 29, 30]) assert.equal(punkte(basSpur(q).mzellen[0], k).length, 2);
  const alle = basSpur(q).mzellen[0].noten.map((n) => n.id);
  const leer = lauf(q, { befehl: 'maschine_noten_setzen', spur_id: basSpur(q).id, slot: 1, weg: alle, dazu: [] });
  assert.equal(basSpur(leer).mzellen[0].huellkurven, undefined, 'no notes, no lanes');
});

test('zelle takes the lanes of a bass cell as written (a held lane stays held); a takt16 track gets no bass lanes from a note diff', () => {
  const p0 = lowline();
  const zelle = { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4,
    noten: [{ beat: 0, laenge: 0.25, ton: 36, vel: 100 }, { beat: 1, laenge: 0.25, ton: 38, vel: 100 }],
    huellkurven: [{ ziel: 'geraet.k25', punkte: [{ beat: 0, wert: 1, form: 'sprung' }] }] };
  const q = lauf(p0, { befehl: 'maschine_zelle_setzen', spur_id: basSpur(p0).id, slot: 1, zelle });
  nah(punkte(basSpur(q).mzellen[0], 25), [[0, 1]]);
  assert.equal(bahn(basSpur(q).mzellen[0], 30), undefined);
  const t0 = takt16();
  const tSpur = spurenVon(t0, gruppeAn(t0, 1))[0];
  const t = lauf(t0, { befehl: 'maschine_zelle_setzen', spur_id: tSpur.id, slot: 1,
    zelle: { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten: zelle.noten } });
  const u = lauf(t, { befehl: 'maschine_noten_setzen', spur_id: tSpur.id, slot: 1, weg: [], dazu: [{ beat: 2, laenge: 0.25, ton: 40, vel: 100 }] });
  assert.equal(spurenVon(u, gruppeAn(u, 1))[0].mzellen[0].huellkurven, undefined, 'a takt16 track gets no bass lanes');
});
