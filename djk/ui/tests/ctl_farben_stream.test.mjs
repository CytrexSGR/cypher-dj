// The Strudel knobs in the LED colours of the controller (ctl_farben_stream.js): the rank of a box among the boxes one place drives, as lc3.py box_raenge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

let ctlFarbIndex, faerbePlatte;
test.before(async () => { installiere({ html: '' }); ({ ctlFarbIndex, faerbePlatte } = await import('../public/ctl_farben_stream.js')); });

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
