// Rack take (project/rack_take.ts): a step grid per pad that is written as ONE marked block at the end of a stream's pattern text.
// The rules: quantise with the play-in engine, ODUB adds, REPL replaces per pass only the range between the first and the last played step, an empty pass
// removes nothing, UNDO PASS puts the previous block back byte for byte, and the user's own code before (and after) the block is never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  leeresGitter, rasterTeilung, renderBlock, leseText, schreibeBlock, ersetzeBlockText, spielePass, mischePass, schritteJe, bringeAufTeilung, TakeFehler,
} from '../project/rack_take.ts';

const EIN = (raster = '1/16', extra = {}) => ({ raster, staerke: 100, swing: 50, vel: 'roh', ...extra });
const NAME = (n) => ({ 36: 'bd', 42: 'hh', 38: 'sd' }[n] ?? null);
const gitter0 = (o = {}) => leeresGitter({ teilung: 4, takte: 1, proTakt: 4, ...o });
const reihe = (g, ton) => g.reihen.find((r) => r.ton === ton)?.vel ?? [];
const schritteVon = (g, ton) => reihe(g, ton).flatMap((v, i) => (v > 0 ? [i] : []));
const spiel = (g, roh, art = 'odub', einst = EIN()) => spielePass(g, roh, einst, { anker: 0, name: NAME }, art);
const treffer = (beat, ton = 36, vel = 100) => ({ beat, ton, vel });

test('(1) hits at 0.02 and 1.01 beats on a 1/16 raster land on steps 0 and 4: `bd ~ ~ ~ bd`', () => {
  const g = spiel(gitter0(), [treffer(0.02), treffer(1.01)]);
  assert.deepEqual(schritteVon(g, 36), [0, 4]);
  const text = renderBlock(g, false);
  assert.match(text, /s\("bd ~ ~ ~ bd ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~"\)/);
  assert.match(text, /\.velocity\("0\.79 ~ ~ ~ 0\.79 ~/);
  assert.match(text, /\/\/ note 36/);
});

test('(2) the 1/8 raster puts the same hits on steps 0 and 4 of a 8-step beat pair too', () => {
  const g = spiel(gitter0(), [treffer(0.02), treffer(1.01), treffer(0.49)], 'odub', EIN('1/8'));
  assert.equal(g.teilung, 4);   // the grid stays at 4 steps per beat: 1/8 is coarser
  assert.deepEqual(schritteVon(g, 36), [0, 2, 4]);   // 0.49 -> the 1/8 slot at 0.5 = step 2
});

test('(3) a finer raster lifts the grid to the common step count and keeps what was there', () => {
  const alt = spiel(gitter0(), [treffer(0.02), treffer(1.01)]);
  const neu = spiel(alt, [treffer(0.52, 42)], 'odub', EIN('1/32'));
  assert.equal(neu.teilung, 8);
  assert.deepEqual(schritteVon(neu, 36), [0, 8]);
  assert.deepEqual(schritteVon(neu, 42), [4]);
  assert.equal(schritteJe(neu), 32);
  // a triplet raster on a 4-step grid needs 12 steps per beat; 1/16T is 6, so the common grid is 12
  const t = spiel(alt, [treffer(1 / 3, 42)], 'odub', EIN('1/16T'));
  assert.equal(t.teilung, 12);
  assert.deepEqual(schritteVon(t, 36), [0, 12]);
  assert.deepEqual(schritteVon(t, 42), [4]);
  assert.equal(rasterTeilung('1/8T'), 3);
  assert.throws(() => rasterTeilung('zelle'), TakeFehler);
});

test('(4) ODUB keeps what was there; the later hit on the same pad and step wins', () => {
  const a = spiel(gitter0(), [treffer(0.0, 36, 100), treffer(2.0, 36, 100)]);
  const b = spiel(a, [treffer(0.0, 36, 50), treffer(1.0, 42, 80)], 'odub');
  assert.deepEqual(schritteVon(b, 36), [0, 8]);
  assert.equal(reihe(b, 36)[0], 50);
  assert.deepEqual(schritteVon(b, 42), [4]);
});

test('(5) REPL over steps 4..8 clears only that range (on every pad) and keeps the steps outside', () => {
  const a = spiel(gitter0(), [treffer(0.0), treffer(1.0), treffer(1.5), treffer(2.0), treffer(3.0), treffer(1.25, 42), treffer(3.5, 42)]);
  assert.deepEqual(schritteVon(a, 36), [0, 4, 6, 8, 12]);
  // the new pass plays a snare at step 4 and another at step 8: the range 4..8 is replaced, bd at 0 and 12 and hh at 14 stay
  const b = spiel(a, [treffer(1.0, 38), treffer(2.0, 38)], 'repl');
  assert.deepEqual(schritteVon(b, 36), [0, 12]);
  assert.deepEqual(schritteVon(b, 42), [14]);
  assert.deepEqual(schritteVon(b, 38), [4, 8]);
});

test('(6) an empty pass deletes nothing, in REPL too', () => {
  const a = spiel(gitter0(), [treffer(0.0), treffer(2.0)]);
  const b = spiel(a, [], 'repl');
  assert.deepEqual(b, a);
  assert.equal(renderBlock(b, false), renderBlock(a, false));
});

test('(7) a hit of an unknown pad (no name) is dropped, not written', () => {
  const g = spiel(gitter0(), [treffer(0.0, 99), treffer(1.0, 36)]);
  assert.deepEqual(g.reihen.map((r) => r.ton), [36]);
});

test('(8) REPL is applied per pass: two passes in one call, each with its own range', () => {
  // 2 bars = 32 steps; pass 0 is beats 0..8, pass 1 is beats 8..16
  const g0 = gitter0({ takte: 2 });
  const a = spiel(g0, [treffer(0.0), treffer(1.0), treffer(6.0)]);
  assert.deepEqual(schritteVon(a, 36), [0, 4, 24]);
  const b = spiel(a, [treffer(0.5, 36), treffer(8.0 + 1.0, 42)], 'repl');   // pass 0: bd on step 2; pass 1: hh on step 4 (beat 9 - 8 = 1)
  // pass 0 clears step 2 only (first = last); pass 1 clears step 4 on every pad, so the bd on step 4 goes, the bd on 0 and 24 stays
  assert.deepEqual(schritteVon(b, 36), [0, 2, 24]);
  assert.deepEqual(schritteVon(b, 42), [4]);
});

test('(9) the block is written at the end; the text before it is untouched byte for byte', () => {
  const vor = 'stack(s("sd ~ sd ~"), s("hh*8"))\n  .gain(0.8) // my code\n';
  const g = spiel(gitter0(), [treffer(0.0), treffer(2.0)]);
  const text = schreibeBlock(vor, g);
  assert.ok(text.startsWith(vor));
  const z = leseText(text);
  assert.equal(z.vor, vor);
  assert.notEqual(z.block, null);
  assert.equal(z.nach, '');
  assert.deepEqual(z.gitter, g);
  // the user code in front turns the block into a chain; an empty text gives the plain stack
  assert.match(text, /\n\.stack\(\n/);
  assert.match(schreibeBlock('', g), /^\/\/ rack-take begin[^\n]*\nstack\(\n/);
  // a second write changes only the block
  const g2 = spiel(g, [treffer(1.0, 42)]);
  const text2 = schreibeBlock(text, g2);
  assert.ok(text2.startsWith(vor));
  assert.equal(leseText(text2).vor, vor);
});

test('(10) a text without trailing newline gets one before the block; the rest stays', () => {
  const text = schreibeBlock('s("bd*4")', spiel(gitter0(), [treffer(0.0)]));
  assert.ok(text.startsWith('s("bd*4")\n// rack-take begin'));
  assert.equal(leseText(text).vor, 's("bd*4")\n');
});

test('(11) UNDO PASS: the previous block comes back byte for byte, also when the user typed above it', () => {
  const a = spiel(gitter0(), [treffer(0.0), treffer(2.0)]);
  const t1 = schreibeBlock('s("sd*2")\n', a);
  const blockVorher = leseText(t1).block;
  const b = spiel(a, [treffer(1.0, 42)], 'odub');
  const t2 = schreibeBlock(t1, b);
  assert.notEqual(leseText(t2).block, blockVorher);
  // the user edits above the block in the meantime
  const t3 = t2.replace('s("sd*2")', 's("sd*4")');
  const zurueck = ersetzeBlockText(t3, blockVorher);
  assert.equal(zurueck, schreibeBlock('s("sd*4")\n', a));
  assert.equal(leseText(zurueck).block, blockVorher);
  // no previous block: the block goes away and the text before it stays
  assert.equal(ersetzeBlockText(t1, null), 's("sd*2")\n');
});

test('(12) a block the user edited by hand is refused, not overwritten', () => {
  const a = spiel(gitter0(), [treffer(0.0), treffer(1.0)]);
  const kaputt = schreibeBlock('', a).replace('s("bd', 's("sd');   // two different names in one pad row
  assert.throws(() => leseText(kaputt), (e) => e instanceof TakeFehler && e.grund === 'block_veraendert');
  const kaputt2 = schreibeBlock('', a).replace('// rack-take end', '');
  assert.throws(() => leseText(kaputt2), (e) => e instanceof TakeFehler && e.grund === 'block_veraendert');
});

test('(13) user code ending in a semicolon cannot take the chain: refused with its own reason', () => {
  const g = spiel(gitter0(), [treffer(0.0)]);
  assert.throws(() => schreibeBlock('s("bd*4");\n', g), (e) => e instanceof TakeFehler && e.grund === 'strichpunkt');
  // comment-only text before the block counts as empty: a plain stack, no chain
  assert.match(schreibeBlock('// notes\n', g), /\nstack\(\n/);
});

test('(14) an empty grid removes the block', () => {
  const a = spiel(gitter0(), [treffer(0.0)]);
  const t = schreibeBlock('s("sd*2")\n', a);
  assert.equal(schreibeBlock(t, gitter0()), 's("sd*2")\n');
});

test('(15) a multi-bar take carries .slow and the block reads back unchanged', () => {
  const g = spiel(gitter0({ takte: 4 }), [treffer(0.0), treffer(8.0, 42, 64), treffer(15.5, 38, 127)]);
  const text = renderBlock(g, false);
  assert.match(text, /\.slow\(4\)/);
  const z = leseText(text);
  assert.deepEqual(z.gitter, g);
  assert.equal(schritteJe(g), 64);
  // velocity survives the round trip as the whole 0..127 number
  assert.equal(reihe(z.gitter, 38)[62], 127);
});

test('(16) mischePass is pure: the grid that came in is not changed', () => {
  const a = spiel(gitter0(), [treffer(0.0)]);
  const kopie = JSON.parse(JSON.stringify(a));
  mischePass(a, [{ schritt: 4, durchlauf: 0, ton: 36, vel: 90, name: 'bd', i: 0 }], 'repl');
  assert.deepEqual(a, kopie);
});

test('(17) bringeAufTeilung refuses a grid finer than 24 steps per beat', () => {
  assert.throws(() => bringeAufTeilung(gitter0({ teilung: 8 }), 9 * 8), (e) => e instanceof TakeFehler && e.grund === 'raster_zu_fein');
});

test('(15) review fix: UNDO never replaces a block that was edited by hand, and strings with "//" are no comments', () => {
  const a = spiel(gitter0(), [treffer(0.0), treffer(1.0)]);
  const t = schreibeBlock('s("sd*2")\n', a);
  const vorher = leseText(schreibeBlock('s("sd*2")\n', spiel(gitter0(), [treffer(0.0)]))).block;
  const kaputt = t.replace('s("bd', 's("sd');   // two different names in one pad row
  assert.throws(() => ersetzeBlockText(kaputt, vorher), (e) => e instanceof TakeFehler && e.grund === 'block_veraendert');
  assert.throws(() => ersetzeBlockText(kaputt, null), (e) => e instanceof TakeFehler && e.grund === 'block_veraendert');
  // a "//" inside a string is no comment: the code ends in ";" and takes no chain
  const g = spiel(gitter0(), [treffer(0.0)]);
  assert.throws(() => schreibeBlock('s("bd").sound("http://x");\n', g), (e) => e instanceof TakeFehler && e.grund === 'strichpunkt');
  assert.throws(() => schreibeBlock("s('bd'); /* a */ // b\n", g), (e) => e instanceof TakeFehler && e.grund === 'strichpunkt');
  // a real comment after the code does not hide the end of it; a ";" inside a string or a comment does not count
  assert.match(schreibeBlock('s("bd;") // x;\n', g), /\n\.stack\(\n/);
  assert.match(schreibeBlock('s(`bd\n;`)\n/* a; */\n', g), /\n\.stack\(\n/);
});
