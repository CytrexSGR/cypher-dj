// SOUND column of the Strudel place (strudel_sound.js, 2026-11-14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { knopfNamen } from '../public/effects.js';

test('the four knobs are the first four named knobs of the loaded instrument', () => {
  const graphen = [{ name: 'juno-pad', regler_namen: { 1: 'Cutoff', 2: 'Resonance', 3: 'Env amount', 4: 'Attack', 5: 'Release' } }, { name: 'saite', regler_namen: { 1: 'Helligkeit', 2: 'Ausklang' } }];
  assert.deepEqual(knopfNamen(graphen, 'juno-pad'), [[1, 'Cutoff'], [2, 'Resonance'], [3, 'Env amount'], [4, 'Attack']]);
  assert.deepEqual(knopfNamen(graphen, 'saite'), [[1, 'Helligkeit'], [2, 'Ausklang']]);
  assert.equal(knopfNamen(graphen, ''), null);   // the host plays: no knobs here
});

test('a knob name of a graph file is text on the sound strip, never markup', async () => {
  const { installiere, attrappe } = await import('./helpers/pages_mock.mjs');
  installiere();
  const { baueSoundStimme, auffrischeSound } = await import('../public/strudel_sound.js');
  const { graphenGeladen, graphenInfo } = await import('../public/graphs_view.js');
  const { stromKanal } = await import('../public/kanaele.js');
  graphenInfo.graphen = [{ name: 'boese', regler_namen: { 1: '12" width <dry' } }];
  graphenGeladen[stromKanal(2)] = 'boese';
  const stimme = baueSoundStimme(2);
  attrappe.body.append(stimme);
  auffrischeSound();
  const html = stimme.querySelector('.sound-knoepfe').innerHTML;
  assert.ok(html.includes('<span>12&quot; width &lt;dry</span>'), html);
  assert.ok(html.includes('aria-label="12&quot; width &lt;dry"'), html);
  assert.ok(html.includes('title="12&quot; width &lt;dry ·'), html);
});
