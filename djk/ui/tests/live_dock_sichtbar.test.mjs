// The live dock ticks only while the EFFECTS tab is on screen; a collapsed drawer (body.lib-zu) counts as off, so the tick closes windows and popover.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere();
const { effekteSichtbar } = await import('../public/live_dock/host.js');

const wurzel = ({ da = true, hidden = false, zu = false } = {}) => ({
  querySelector: (s) => (s === '#effekte' && da ? { hidden } : null),
  body: { classList: { contains: (c) => c === 'lib-zu' && zu } },
});

// imported before the first test: node ends a file whose registered tests are done while a later top-level import is still under way (seen under load)
const { schliesseKanalFace } = await import('../public/live_dock/host.js');
const { oeffneFace, offenesFace } = await import('../public/face/frame.js');
const { neuesDokument } = await import('./support/face_dom.mjs');

test('effekteSichtbar: shown and open is visible; hidden, missing or a collapsed drawer is not', () => {
  assert.equal(effekteSichtbar(wurzel()), true);
  assert.equal(effekteSichtbar(wurzel({ hidden: true })), false);
  assert.equal(effekteSichtbar(wurzel({ da: false })), false);
  assert.equal(effekteSichtbar(wurzel({ zu: true })), false, 'lib-zu hides the tab');
});


test('schliesseKanalFace: the channel compressor face closes with the tab, another face stays', () => {
  const takt = { an: () => 'h', aus() {} };
  const baustein = { bauen: () => ({ aktualisiere() {}, zerstoere() {} }) };
  const dok = neuesDokument();
  oeffneFace({ id: 'face:kanal:ch1', titel: 'COMPRESSOR', wurzel: dok, takt, ...baustein });
  assert.equal(offenesFace(dok).id, 'face:kanal:ch1');
  schliesseKanalFace(dok);
  assert.equal(offenesFace(dok), null);
  oeffneFace({ id: 'face:insert:i1', titel: 'EQ', wurzel: dok, takt, ...baustein });
  schliesseKanalFace(dok);
  assert.equal(offenesFace(dok)?.id, 'face:insert:i1');
  schliesseKanalFace(neuesDokument());   // nothing open: no error
});
