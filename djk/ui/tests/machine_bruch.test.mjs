// Groove machines, fraction condition n/8 (lowline Task 16): fixed hit pattern of n hits in 8 passes, K, model check, text reader and writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rolleZeileAus, pruefeMaschinenZeile } from '../project/machine_ausrollen.ts';
import { leseMaschinenText } from '../project/machine_text.ts';
import { pruefeProjekt, MASCHINEN_ZELLEN } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

const takt = { typ: 'takt16', raster: 'takt' };
const info = { rastend: () => new Set() };
let nr = 0;
const note = (beat, ton, extra = {}) => ({ id: `n${++nr}`, beat, laenge: 0.25, ton, vel: 100, ...extra });
const zelle = (noten, id = 'c1') => ({ id, name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten });
const einrow = (zellen) => rolleZeileAus(takt, zellen, info);
const toene = (s, idx) => (idx === 0 ? s.einlauf : s.schleife[idx - 1]).n.filter((e) => e[3] === 1).map((e) => e[1]);
// number of sounding notes in the first `passes` passes in time (einlauf first, then the loop repeating over K)
const spiele = (z, passes) => {
  const r = einrow([z]), s = r.strom[0];
  return Array.from({ length: passes }, (_, i) => (i === 0 ? toene(s, 0) : toene(s, 1 + ((i - 1) % r.K))).length);
};

// spec 3.2, passes 0..7 (x = plays)
const MUSTER = { 1: 'x.......', 2: 'x...x...', 3: 'x..x..x.', 4: 'x.x.x.x.', 5: 'x.xx.xx.', 6: 'x.xxx.xx', 7: 'x.xxxxxx' };

test('n/8: the hit pattern of the table for passes 0..7 and exactly 8n hits in 64 passes', () => {
  for (let n = 1; n <= 7; n++) {
    const z = zelle([note(0, 36, { bed: `${n}/8` })]);
    const p = spiele(z, 64);
    assert.deepEqual(p.slice(0, 8).map((x) => (x ? 'x' : '.')).join(''), MUSTER[n], `${n}/8`);
    assert.equal(p.reduce((a, b) => a + b, 0), 8 * n, `${n}/8 hits in 64 passes`);
    assert.deepEqual(p.slice(8, 16), p.slice(0, 8), `${n}/8 repeats every 8 passes`);
  }
});

test('K: a row with n/8 is a multiple of 8, with chance on another note a multiple of 16', () => {
  const K = (...zs) => einrow(zs).K;
  assert.equal(K(zelle([note(0, 36, { bed: '3/8' })])), 8);
  assert.equal(K(zelle([note(0, 36, { bed: '7/8' }), note(1, 36, { bed: '1:2' })])), 8);
  assert.equal(K(zelle([note(0, 36, { bed: '5/8' }), note(1, 36, { chance: 50 })])), 16);
  assert.equal(K(zelle([note(0, 36, { bed: '5/8' }), note(1, 36, { bed: '2:3' })])), 24);
  assert.equal(pruefeMaschinenZeile(takt, [zelle([note(0, 36, { bed: '2/8' })])], info), null);
});

test('n/8 and a:b on different notes of one cell play independently', () => {
  const s = einrow([zelle([note(0, 36, { bed: '2/8' }), note(1, 38, { bed: '1:2' })])]).strom[0];
  const aus = Array.from({ length: 8 }, (_, i) => toene(s, i === 0 ? 0 : i));
  assert.deepEqual(aus.map((t) => t.includes(36)), [true, false, false, false, true, false, false, false]);
  assert.deepEqual(aus.map((t) => t.includes(38)), [true, false, true, false, true, false, true, false]);
});

// a live container with a hand-built machine beside the loop player (which has group 1 and the tracks 1 to 8); `f` gets the machine's track
const mut = (f) => {
  const p = livePlayer([{ typ: 'maschine', gruppe: 'g2' }, { typ: 'track' }, { typ: 'track' }, { typ: 'track' }], 'm');
  p.gruppen.push({ id: 'g2', nr: 2, name: 'MASCHINE 1', farbe: '#8a8f98', fader_db: 0, pan: 0, mute: false, solo: false, gefaltet: false,
    maschine: { typ: 'rb338', raster: 'takt' } });
  p.spuren.push({ id: 's9', nr: 9, name: 'M1.1', farbe: '#336699', art: 'instrument', geraet: { art: 'intern', name: 'rb338', parameter: {} }, fader_db: 0,
    pan: 0, mute: false, solo: false, clips: [], ausgang: { art: 'gruppe', id: 'g2' }, mzellen: Array.from({ length: MASCHINEN_ZELLEN }, () => null) });
  p.naechste_id = { ...p.naechste_id, spur: 10, gruppe: 3 };
  f(p.spuren.at(-1));
  const u = pruefeProjekt(JSON.parse(JSON.stringify(p)));
  return 'fehler' in u ? (typeof u.fehler === 'string' ? u.fehler : JSON.stringify(u.fehler)) : null;
};
const mitBed = (bed) => mut((spur) => {
  spur.mzellen[0] ={ id: 'z1', name: 'A01', farbe: 1, art: 'midi', laenge_beats: 4, noten: [note(0, 36, { bed })] };
});

test('model check: 1/8..7/8 are accepted; 0/8, 8/8, 9/8, !3/8, 3/16 and 1/8 with spaces are refused naming the condition', () => {
  for (let n = 1; n <= 7; n++) assert.equal(mitBed(`${n}/8`), null, `${n}/8`);
  for (const b of ['0/8', '8/8', '9/8', '!3/8', '3/16', '3/7', ' 3/8', '3/8 ', '10/8']) assert.match(mitBed(b) ?? '', /bed/, b);
});

test('text reader: n/8 tokens in a bed line, refusals with line and cell', () => {
  const lies = (t) => leseMaschinenText(`muster 1\nspur 1\n${t}`, 'takt16', 16);
  const r = lies('noten a 1/16 c1 c1 c1 c1 c1 c1 c1 c1\nbed a 1/16 1/8 2/8 3/8 4/8 5/8 6/8 7/8 1:2');
  assert.ok(Array.isArray(r), JSON.stringify(r));
  assert.deepEqual(r[0].spuren[0].zelle.noten.map((n) => n.bed), ['1/8', '2/8', '3/8', '4/8', '5/8', '6/8', '7/8', '1:2']);
  for (const [tok, re] of [['0/8', /^line 4, cell 0: 0\/8/], ['8/8', /^line 4, cell 0: 8\/8/],
    ['9/8', /^line 4, cell 0: 9\/8/], ['!3/8', /^line 4, cell 0: !3\/8/]]) {
    const u = lies(`noten a 1/16 c1\nbed a 1/16 ${tok}`);
    assert.ok(!Array.isArray(u), tok);
    assert.match(u.text ?? u.fehler ?? JSON.stringify(u), re, tok);
  }
});

async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  const g = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), 'utf8'));
  for (const k of g.knoten) if (k.art === 'regler') k.rastet = 1;
  fs.writeFileSync(path.join(bk, 'takt-stimme.json'), JSON.stringify(g));
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  let id = 1000;
  const ctx = { ...z.ctx, sende: () => ++id, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas',
    verteile: () => {} };
  const roh = maschinenBereich(ctx, z.zugang, {});
  const wrap = async (f) => { try { return await f(); } catch (e) { return alsAntwort(e, ctx); } };
  return { ...z, roh, text: (d) => wrap(() => roh.text(d, 'andreas')), neu: (d) => roh.neu(d, 'andreas'),
    lesen: (platz, muster) => wrap(() => roh.textLesen(new URL(`http://x/maschine/text?platz=${platz}&muster=${muster}`))),
    zelle: (spur, slot) => z.projekt().spuren.filter((s) => s.mzellen).sort((a, b) => a.nr - b.nr)[spur - 1].mzellen[slot - 1] };
}

test('round trip: n/8 survives write, read and write again as a fixed point', async (t) => {
  const z = await aufbau(t);
  await z.neu({ platz: 1, typ: 'takt16' });
  const text = 'muster 1  1bar\nspur 1\nnoten a 36 1/16 x...x...x...x...\nbed a  1/16  3/8 . . . 1:2 . . . 7/8 . . . !fill . . .\n';
  const a = await z.text({ platz: 1, text });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(z.zelle(1, 1).noten.map((n) => n.bed), ['3/8', '1:2', '7/8', '!fill']);
  const gelesen = z.lesen(1, 1);
  const out = (await gelesen).j.text;
  assert.match(out, /bed t36 {2}1\/16 {2}3\/8 \. \. \. 1:2 \. \. \. 7\/8 \. \. \. !fill/);
  assert.equal((await z.text({ platz: 1, text: out })).code, 200);
  assert.equal((await z.lesen(1, 1)).j.text, out);
});
