// The plugin parameter list while a row waits for its controller: the poll updates the MIDI buttons and leaves the rows alone, so a knob under the
// mouse keeps following it.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

const { installiere, El, attrappe } = await import('./helpers/pages_mock.mjs');
const { baueParameterListe, MIDI_WARTEN_MS } = await import('../public/production/plugin_parameter.js');
const ruhe = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test('a pending MIDI learn does not rebuild the rows; the button still shows the learned knob', async () => {
  installiere();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const el = new El('div');
    attrappe.body.append(el);
    let gelernt = false;
    baueParameterListe(el, {
      holeListe: async () => ({ status: 200, j: [{ index: 0, name: 'Cutoff', wert: 0, ...(gelernt ? { knopf: 3, gelernt: true } : {}) }, { index: 1, name: 'Res', wert: 0 }] }),
      sende: async () => ({ status: 200, j: { werte: {} } }),
      midi: { lernen: async () => ({ status: 200, j: { knopf: 3 } }), loeschen: async () => ({ status: 200 }) },
    });
    await ruhe();
    const liste = el.querySelector('.p-hp-liste');
    liste.querySelector('.p-hp-midi').dispatch('click');
    await ruhe();
    const regler = liste.querySelectorAll('.p-hp-regler')[1];
    mock.timers.tick(MIDI_WARTEN_MS);
    await ruhe();
    assert.equal(liste.querySelectorAll('.p-hp-regler')[1], regler, 'still the same input under the hand');
    assert.match(liste.querySelector('.p-hp-midi').textContent, /Move a controller/);
    gelernt = true;
    mock.timers.tick(MIDI_WARTEN_MS);
    await ruhe();
    assert.equal(liste.querySelectorAll('.p-hp-regler')[1], regler, 'learned: still the same input');
    const taste = liste.querySelector('.p-hp-midi');
    assert.equal(taste.textContent, 'K3');
    assert.ok(taste.classList.contains('an') && !taste.classList.contains('wartet'));
  } finally { mock.timers.reset(); }
});
