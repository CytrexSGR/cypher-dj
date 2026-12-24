import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reglerInfo, fxInfo, colorName, beatFxArt, colorArt, formatWert, normiere, knopfNamen, sauber, BEAT_FX_ARTEN, COLOR_ARTEN }
  from '../public/sende/szenen/controls_names.js';

const ctx = { stroeme: { 3: { rolle: 'Grand piano', name: 'piano_grand-01' }, 5: { rolle: null, name: 'Bass' }, 6: { name: 'my_slug-name' } } };

test('stream fader is a fader with a readable stream name', () => {
  const i = reglerInfo('erz/3/fader', ctx);
  assert.equal(i.kind, 'fader');
  assert.equal(i.name, 'Stream 3 · Grand piano · Fader');
  assert.equal(i.unit, 'dB');
  assert.deepEqual([i.min, i.max], [-60, 0]);
});
test('stream name falls back to instrument, then bare number; slugs never show', () => {
  assert.equal(reglerInfo('erz/5/filter', ctx).name, 'Stream 5 · Bass · Filter');
  assert.equal(reglerInfo('erz/6/filter', ctx).name, 'Stream 6 · Filter');
  assert.equal(reglerInfo('erz/9/filter', ctx).name, 'Stream 9 · Filter');
  assert.equal(sauber('a/b/c.wav'), null);
  assert.equal(sauber('kick_loop_03'), null);
  assert.equal(sauber('Grand piano'), 'Grand piano');
});
test('filter, eq, send, kill, bk on a stream', () => {
  assert.equal(reglerInfo('erz/3/filter', ctx).kind, 'knob');
  assert.equal(reglerInfo('erz/3/eq/tief', ctx).name, 'Stream 3 · Grand piano · Low EQ');
  assert.equal(reglerInfo('erz/3/send/1', ctx).name, 'Stream 3 · Grand piano · Beat FX 1 send');
  assert.equal(reglerInfo('erz/3/send/3', ctx).label, 'Remix send');
  assert.equal(reglerInfo('erz/3/kill/hoch', ctx).schalter, true);
  assert.equal(reglerInfo('erz/3/bk/4', ctx).name, 'Stream 3 · Grand piano · Knob 4');
});
test('bk knob names come from GET /graph/plaetze', () => {
  const nm = knopfNamen({ plaetze: [{ id: 'strom/3', knopf_praefix: 'strom/3/bk/', knoepfe: [{ k: 1, name: 'Cutoff' }, { k: 2, name: 'Hall send' }] },
    { id: 'deck/1', knopf_praefix: 'deck/1/bk/', knoepfe: [{ k: 1, name: 'Drive' }] }] });
  const c = { ...ctx, knopfName: nm };
  assert.equal(reglerInfo('erz/3/bk/2', c).name, 'Stream 3 · Grand piano · Hall send');
  assert.equal(reglerInfo('deck/1/bk/1', c).name, 'Place A · Drive');
  assert.equal(reglerInfo('deck/1/bk/9', c).label, 'Knob 9');
  assert.equal(reglerInfo('erz/3/bk/1', c).unit, '%');
});
test('place strips and buses', () => {
  assert.equal(reglerInfo('deck/1/fader').name, 'Place A · Fader');
  assert.equal(reglerInfo('pad/2/fader').kind, 'fader');
  assert.equal(reglerInfo('pad/1/eq/hoch').name, 'Place C · High EQ');
  assert.equal(reglerInfo('deck/2/stem/vocals').label, 'Vocals stem');
  assert.equal(reglerInfo('bus/2/fader').name, 'Bus 2 · Fader');
  assert.equal(reglerInfo('bus/1/mb/mitte/ratio').label, 'Mid band ratio');
});
test('master, duck, colour, crossfader', () => {
  assert.equal(reglerInfo('master/pegel').name, 'Master level');
  assert.equal(reglerInfo('master/kleber').name, 'Master glue');
  assert.equal(reglerInfo('master/bk/2').name, 'Master · Knob 2');
  assert.equal(reglerInfo('duck/tiefe').unit, 'dB');
  assert.equal(reglerInfo('duck/release').unit, 'ms');
  assert.equal(reglerInfo('xfader').kind, 'knob');
  assert.equal(reglerInfo('color/param').name, 'Colour FX amount');
});
test('beat fx and remix return rows', () => {
  assert.equal(reglerInfo('fx/1/rueckkopplung').name, 'Beat FX 1 · Feedback');
  assert.equal(reglerInfo('fx/2/rueckkopplung', { fxArt: { 2: 7 } }).name, 'Beat FX 2 · Ping pong · Feedback');
  assert.equal(reglerInfo('fx/3/bk/1').name, 'Remix · Knob 1');
});
test('beat fx arts 1..12 and colour kinds', () => {
  assert.deepEqual(BEAT_FX_ARTEN.map((_, i) => beatFxArt(i + 1)), ['Echo', 'Flanger', 'Phaser', 'Filter', 'Reverb', 'Delay', 'Ping pong', 'Trans', 'Roll', 'Slip roll', 'Vinyl brake', 'Spiral']);
  assert.equal(beatFxArt(13), null);
  assert.deepEqual(COLOR_ARTEN.map((_, i) => colorArt(i)), ['Filter', 'Space', 'Dub echo', 'Sweep', 'Noise', 'Crush']);
  assert.equal(colorName(2), 'Colour FX · Dub echo');
  assert.equal(colorName(), 'Colour FX');
  assert.equal(fxInfo(1, 12, 'Feedback').name, 'Beat FX 1 · Spiral · Feedback');
  assert.equal(fxInfo(3, null, 'Wet').name, 'Remix · Wet');
  assert.equal(fxInfo(2, null, 'a/b.wav').name, 'Beat FX 2 · Amount');
  assert.equal(fxInfo(7, 1, 'x'), null);
});
test('arrangement and unknown paths', () => {
  assert.equal(reglerInfo('spur/4/fader').name, 'Track 4 · Fader');
  assert.equal(reglerInfo('grp/2/fader').name, 'Group 2 · Fader');
  assert.equal(reglerInfo('ret/1/hall/an').schalter, true);
  assert.equal(reglerInfo('plug/2/k5').name, 'Plugin 2 · Knob 5');
  assert.equal(reglerInfo('plugi/2/k5').name, 'Plugin instrument 2 · Knob 5');
  assert.equal(reglerInfo('unsinn/x'), null);
  assert.equal(reglerInfo(null), null);
});
test('value text and normalisation', () => {
  const f = reglerInfo('erz/3/fader', ctx);
  assert.equal(formatWert(f, -12), '-12.0 dB');
  assert.equal(formatWert(f, -200), '-inf dB');
  assert.equal(normiere(f, -30), 0.5);
  assert.equal(normiere(f, -200), 0);
  assert.equal(formatWert(reglerInfo('erz/3/bk/1'), 0.5), '50 %');
  assert.equal(formatWert(reglerInfo('erz/3/filter'), -0.25), '-25 %');
  assert.equal(formatWert(reglerInfo('erz/3/kill/tief'), 1), 'ON');
  assert.equal(formatWert(reglerInfo('erz/3/komp/ratio'), 4), '4.0 : 1');
  assert.equal(formatWert(reglerInfo('color/art'), 3), 'Sweep');
  assert.equal(formatWert(reglerInfo('erz/3/color/art'), -1), 'Follow');
  assert.equal(formatWert(f, NaN), '');
});

test('the key source and the analyser channel take their top from the pult table', async () => {
  const { pultPlaceNumbers, pultMixMaster } = await import('../public/pult.js');
  assert.deepEqual(['min', 'max'].map((k) => reglerInfo('deck/1/komp/sc', ctx)[k]), [0, pultPlaceNumbers.length]);
  assert.deepEqual(['min', 'max'].map((k) => reglerInfo('spektrum/kanal', ctx)[k]), [0, pultMixMaster + 1]);
});
