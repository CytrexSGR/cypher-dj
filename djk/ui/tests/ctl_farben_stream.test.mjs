// The Strudel knobs in the LED colours of the controller (ctl_farben_stream.js): the rank of a box among the boxes one place drives, as lc3.py box_raenge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

let ctlFarbIndex, ctlFarben, faerbePlatte, faerbeGehaeuse, farbe;
test.before(async () => { installiere({ html: '' }); ({ ctlFarbIndex, ctlFarben, faerbePlatte, faerbeGehaeuse } = await import('../public/ctl_farben_stream.js')); farbe = await import('../public/ctl_farbe.js'); });

test('boxes are ranked per place in ascending order; knobs without a box or path get no colour', () => {
  const z = [
    { pfad: 'erz/2/bk/6', platz: 2, box: 0 }, { pfad: 'erz/2/bk/7', platz: 2, box: 0 },
    { pfad: 'erz/2/bk/1', platz: 2, box: 3 }, { pfad: 'erz/2/bk/3', platz: 2, box: 5 },
    { pfad: 'erz/2/bk/8', platz: 2 }, { platz: 2, box: 1 },
  ];
  const m = ctlFarbIndex(z);
  assert.deepEqual([...m], [['erz/2/bk/6', 0], ['erz/2/bk/7', 0], ['erz/2/bk/1', 1], ['erz/2/bk/3', 2]]);
});
test('two places: each ranks its own boxes, the lower place wins a path both drive; junk is ignored', () => {
  const m = ctlFarbIndex([{ pfad: 'erz/3/bk/1', platz: 4, box: 2 }, { pfad: 'erz/3/bk/1', platz: 2, box: 7 }, { pfad: 'erz/3/bk/2', platz: 4, box: 9 }]);
  assert.equal(m.get('erz/3/bk/1'), 0, 'place 2: its only box is rank 0');
  assert.equal(m.get('erz/3/bk/2'), 1, 'place 4: box 9 after box 2');
  assert.equal(ctlFarbIndex(null).size, 0);
});

test('an instrument panel takes the LED colours: knob arcs and section titles by box rank, a knob nobody drives stays plain (2026-12-19)', () => {
  const liste = document.createElement('div');
  liste.innerHTML = '<div class="fp-sektion" data-sektion="osc"><div class="fp-sektionstitel">OSC</div><div class="fp-zelle" data-param="k6"></div><div class="fp-zelle" data-param="k7"></div></div>'
    + '<div class="fp-sektion" data-sektion="flt"><div class="fp-sektionstitel">FILTER</div><div class="fp-zelle" data-param="k1"></div></div>'
    + '<div class="fp-sektion" data-sektion="frei"><div class="fp-zelle" data-param="k9"></div></div>';
  const z = [{ pfad: 'erz/2/bk/6', platz: 2, box: 0 }, { pfad: 'erz/2/bk/7', platz: 2, box: 0 }, { pfad: 'erz/2/bk/1', platz: 2, box: 1 }, { pfad: 'erz/3/bk/9', platz: 2, box: 2 }];
  faerbePlatte(liste, 'erz/2', z);
  const zelle = (p) => liste.querySelector(`.fp-zelle[data-param="${p}"]`);
  assert.equal(zelle('k6').dataset.ctlFarbe, '0');
  assert.equal(zelle('k1').dataset.ctlFarbe, '1');
  assert.equal(zelle('k9').dataset.ctlFarbe, undefined, 'k9 is driven on erz/3, not on this channel');
  const [osc, flt, frei] = liste.querySelectorAll('.fp-sektion');
  assert.equal(osc.dataset.ctlBox, '1');
  assert.equal(flt.dataset.ctlBox, '1');   // the colour value itself is a style property, which the page dummy does not keep (checked in the browser)
  assert.equal(frei.dataset.ctlBox, undefined);
  faerbePlatte(liste, 'erz/2', []);   // the controller lets go: the marks go
  assert.equal(zelle('k6').dataset.ctlFarbe, undefined);
  assert.equal(osc.dataset.ctlBox, undefined);
});

test('the RAWLINE full view takes the LED colours: knob boxes, section titles and EQ handles by box rank on the learn paths of its track (2026-12-19)', () => {
  const g = document.createElement('div');
  g.innerHTML = '<div class="rw-sektion" data-sektion="filter"><span class="rw-sektion-name">FILTER</span><div class="rw-knopf-box" data-regler="k9"><div class="knopf"></div></div><div class="rw-knopf-box" data-regler="k10"><div class="knopf"></div></div></div>'
    + '<div class="rw-sektion" data-sektion="ton"><span class="rw-sektion-name">TONE</span><div class="rw-knopf-box" data-regler="k6"><div class="knopf"></div></div></div>'
    + '<div class="rl-sektion" data-sektion="echo"><span class="rl-sektion-name">ECHO</span><div class="rl-regler" data-regler="k29"><div class="knopf"></div></div></div>'
    + '<div class="rl-band" data-band="0"><span class="rl-band-name">LOW</span><div class="rl-regler" data-regler="k56"><div class="knopf"></div></div></div>'
    + '<svg><circle class="rl-griff" data-griff="k59"></circle><line class="rl-kante" data-kante="k62"></line></svg>';
  // box = the position of the section in the panel (rawline-stimme.json): FILTER 0, TONE 3, ECHO 4, LOW 13, EQ 12
  const z = [{ pfad: 'spur/2/bk/9', platz: 1, box: 0 }, { pfad: 'spur/2/bk/10', platz: 1, box: 0 }, { pfad: 'spur/2/bk/29', platz: 1, box: 4 }, { pfad: 'spur/2/bk/56', platz: 1, box: 13 },
    { pfad: 'spur/2/bk/59', platz: 1, box: 12 }, { pfad: 'spur/3/bk/6', platz: 1, box: 3 }];
  faerbeGehaeuse(g, 'spur/2/bk/', z);
  const regler = (nr) => g.querySelector(`[data-regler="k${nr}"]`);
  assert.equal(regler(9).dataset.ctlFarbe, '0');
  assert.equal(regler(10).dataset.ctlFarbe, '0', 'one box, one colour');
  assert.equal(regler(29).dataset.ctlFarbe, '2', 'ECHO: rank 2 of the boxes the place drives (FILTER 0, TONE 3 of another track, ECHO 4)');
  assert.equal(regler(56).dataset.ctlFarbe, '4', 'the LOW band drive is the last of five boxes');
  assert.equal(regler(6).dataset.ctlFarbe, undefined, 'k6 is driven on spur/3, not on this track');
  assert.equal(g.querySelector('[data-griff="k59"]').dataset.ctlFarbe, '3', 'the EQ box is rank 3');
  assert.equal(g.querySelector('[data-kante="k62"]').dataset.ctlFarbe, undefined, 'k62 is not driven');
  const [filter, ton, echo, low] = [...g.querySelectorAll('.rw-sektion, .rl-sektion, .rl-band')];
  assert.equal(filter.dataset.ctlBox, '1'); assert.equal(echo.dataset.ctlBox, '1'); assert.equal(low.dataset.ctlBox, '1');
  assert.equal(ton.dataset.ctlBox, undefined);
  faerbeGehaeuse(g, '', z);   // the housing lost its track: the marks go
  assert.equal(regler(9).dataset.ctlFarbe, undefined);
  assert.equal(filter.dataset.ctlBox, undefined);
  assert.equal(g.querySelector('[data-griff="k59"]').dataset.ctlFarbe, undefined);
});

test('the LOWLINE full view takes the LED colours the same way: knob boxes and section titles by box rank, selector boxes count, the housing names its track (2026-12-19)', () => {
  const g = document.createElement('div');
  g.innerHTML = '<div class="ll-sektion" data-sektion="filter"><span class="ll-sektion-name">FILTER</span><div class="ll-knopf-box" data-regler="k9"><div class="knopf"></div></div><div class="ll-knopf-box" data-regler="k12"></div></div>'
    + '<div class="ll-sektion" data-sektion="mod"><span class="ll-sektion-name">MOD</span><div class="ll-knopf-box" data-regler="k13"><div class="knopf"></div></div></div>'
    + '<div class="ll-sektion" data-sektion="amp"><span class="ll-sektion-name">AMP</span><div class="ll-knopf-box" data-regler="k6"><div class="knopf"></div></div></div>';
  // box = the position of the section in lowline-stimme.json: FILTER 1, MOD 3, AMP 4 (AMP is not driven here)
  const z = [{ pfad: 'spur/1/bk/9', platz: 1, box: 1 }, { pfad: 'spur/1/bk/12', platz: 1, box: 1 }, { pfad: 'spur/1/bk/13', platz: 1, box: 3 }];
  faerbeGehaeuse(g, 'spur/1/bk/', z);
  const regler = (nr) => g.querySelector(`[data-regler="k${nr}"]`);
  assert.equal(regler(9).dataset.ctlFarbe, '0'); assert.equal(regler(12).dataset.ctlFarbe, '0', 'a selector box of the same box takes the colour too');
  assert.equal(regler(13).dataset.ctlFarbe, '1', 'MOD is rank 1 of the two boxes the place drives');
  assert.equal(regler(6).dataset.ctlFarbe, undefined);
  const [filter, mod, amp] = [...g.querySelectorAll('.ll-sektion')];
  assert.equal(filter.dataset.ctlBox, '1'); assert.equal(mod.dataset.ctlBox, '1'); assert.equal(amp.dataset.ctlBox, undefined);
  faerbeGehaeuse(g, '', z);
  assert.equal(regler(9).dataset.ctlFarbe, undefined); assert.equal(filter.dataset.ctlBox, undefined);
});

test('ctl_farbe: a fixed colour is a triple of integers 0..127; the LED hex is the scaled colour, the text reads on it, the readable tone keeps the hue', () => {
  assert.deepEqual(farbe.farbeVon({ farbe: [127, 0, 0] }), [127, 0, 0]);
  for (const schlecht of [undefined, {}, { farbe: 'red' }, { farbe: [1, 2] }, { farbe: [128, 0, 0] }, { farbe: [-1, 0, 0] }, { farbe: [1.5, 0, 0] }, { farbe: [true, 0, 0] }]) assert.equal(farbe.farbeVon(schlecht), null);
  assert.equal(farbe.ledHex([127, 0, 0]), '#ff0000');
  assert.equal(farbe.ledHex([0, 127, 51]), '#00ff66');
  assert.equal(farbe.ledHex([64, 0, 0]), '#810000');   // the dark shade of a family
  assert.equal(farbe.ledText([127, 127, 127]), '#000');
  assert.equal(farbe.ledText([0, 0, 127]), '#fff');
  assert.equal(farbe.ledText([0, 127, 0]), '#000');
  assert.equal(farbe.ledText([32, 0, 0]), '#fff');
  assert.equal(farbe.lesbarHex([127, 0, 0]), '#ff4040');
  assert.equal(farbe.lesbarHex([32, 0, 0]), '#ff4040', 'a dark shade reads like its family');
  assert.equal(farbe.festeFarbe({ pfad: 'x' }), null);
  assert.deepEqual(farbe.festeFarbe({ familie: 'filter', farbe: [127, 0, 0] }), { schluessel: 'filter:127-0-0', led: '#ff0000', text: '#fff', lesbar: '#ff4040' });
});

test('ctlFarben: the fixed colour of a box schema wins over the rank; without it the rank colour as before; the lower place wins a path both drive', () => {
  const m = ctlFarben([
    { pfad: 'erz/2/bk/1', platz: 2, box: 5, familie: 'echo', farbe: [0, 0, 127] },
    { pfad: 'erz/2/bk/2', platz: 2, box: 6, familie: 'echo', farbe: [0, 0, 64] },
    { pfad: 'erz/2/bk/3', platz: 2, box: 7 },
    { pfad: 'erz/2/bk/4', platz: 2, box: 8, farbe: [200, 0, 0] },
    { pfad: 'erz/2/bk/9', platz: 4, box: 1, familie: 'filter', farbe: [127, 0, 0] },
    { pfad: 'erz/2/bk/9', platz: 3, box: 1, familie: 'echo', farbe: [0, 0, 127] },
  ]);
  assert.equal(m.get('erz/2/bk/1').schluessel, 'echo:0-0-127');
  assert.equal(m.get('erz/2/bk/1').led, '#0000ff');
  assert.equal(m.get('erz/2/bk/2').schluessel, 'echo:0-0-64');
  assert.equal(m.get('erz/2/bk/3').schluessel, '2', 'no colour: the rank of its box among the boxes of the place (5, 6, 7, 8)');
  assert.equal(m.get('erz/2/bk/4').schluessel, '3', 'a damaged colour falls back to the rank');
  assert.equal(m.get('erz/2/bk/9').schluessel, 'echo:0-0-127', 'place 3 wins over place 4');
  assert.equal(ctlFarben(null).size, 0);
});

test('the panels and the housing take the fixed colour: the mark carries the family and the colour, a second box of the family a darker one', () => {
  const liste = document.createElement('div');
  liste.innerHTML = '<div class="fp-sektion" data-sektion="a"><div class="fp-zelle" data-param="k1"></div></div><div class="fp-sektion" data-sektion="b"><div class="fp-zelle" data-param="k2"></div></div>';
  const z = [{ pfad: 'erz/2/bk/1', platz: 2, box: 0, familie: 'mod_lfo', farbe: [51, 127, 0] }, { pfad: 'erz/2/bk/2', platz: 2, box: 1, familie: 'mod_lfo', farbe: [26, 64, 0] }];
  faerbePlatte(liste, 'erz/2', z);
  assert.equal(liste.querySelector('[data-param="k1"]').dataset.ctlFarbe, 'mod_lfo:51-127-0');
  assert.equal(liste.querySelector('[data-param="k2"]').dataset.ctlFarbe, 'mod_lfo:26-64-0');
  const g = document.createElement('div');
  g.innerHTML = '<div class="ll-sektion"><div class="ll-knopf-box" data-regler="k9"><div class="knopf"></div></div></div>';
  faerbeGehaeuse(g, 'spur/1/bk/', [{ pfad: 'spur/1/bk/9', platz: 1, box: 3, familie: 'filter', farbe: [127, 0, 0] }]);
  assert.equal(g.querySelector('[data-regler="k9"]').dataset.ctlFarbe, 'filter:127-0-0');
  assert.equal(g.querySelector('.ll-sektion').dataset.ctlBox, '1');
});
