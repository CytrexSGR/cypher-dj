// Wave 29 T1: the hand tool `tempo` names the refusal tempo_karte and what to do about it.
import { projAendernVoll } from './support/proj_change_full.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE_LIVE } from '../hand_live.ts';

const tempo = WERKZEUGE_LIVE.find((w) => w.name === 'tempo').description;

test('T1: the tempo tool names the refusal tempo_karte and both ways out', () => {
  assert.match(tempo, /409 tempo_karte/);
  assert.match(tempo, /project with a tempo map/);
  assert.match(tempo, /proj_transport tempo_karte_aus/, 'switching the map off is the first way out');
  assert.match(tempo, /proj_aendern tempo_punkt|change the map/, 'changing the map is the second');
});

// Wave 29 T4: the MIDI import tool no longer says tempo changes are "NOT mapped": they become tempo map entries.
test('T4: proj_midi_import says the tempo changes of the file become tempo map entries', async () => {
  const { WERKZEUGE_PROJ } = await import('../hand_proj.ts');
  const t = WERKZEUGE_PROJ.find((w) => w.name === 'proj_midi_import').description;
  assert.doesNotMatch(t, /counted, NOT mapped/);
  assert.match(t, /tempo map/);
  assert.match(t, /midi_tempo_rampe/);
});

// Tempo map 2: freeze, bounce, resample, merge, the export and recording follow the map; the hand says so and names the stamp.
test('tempo map 2: proj_aendern names karten_stempel and no longer says freeze is refused', async () => {
  const { WERKZEUGE_PROJ } = await import('../hand_proj.ts');
  const t = projAendernVoll(WERKZEUGE_PROJ.find((w) => w.name === 'proj_aendern').description);
  assert.match(t, /karten_stempel/);
  assert.match(t, /tempo_im_clip when the map under it changes/);
  assert.match(t, /loop recording needs the same tempo at both loop ends \(tempo_karte\)/);
  assert.doesNotMatch(t, /freeze, bounce, resample, merge and a recording across a change are refused/);
  for (const n of ['proj_freeze', 'proj_bounce', 'proj_resample', 'proj_zusammenfuehren', 'proj_aufnahme']) {
    assert.match(WERKZEUGE_PROJ.find((w) => w.name === n).description, /tempo map[^.]*karten_stempel/, n);
  }
});
