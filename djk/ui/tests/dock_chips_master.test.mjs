// The keys and chips of the dock cards are the masters (rules 1 and 2 of public/bedien/README.md): stage chips and + INSERT are .chip, OPEN / CHANGE / ON /
// DELETE / CLIP / GLUE / M / S are .tb .tb-klein, and the dock sets their size only through tokens, never a font size below 10 px of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lies = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');

test('chipEl: a stage chip is a master switch chip, lit when the stage is on, dimmed when it is off', async () => {
  const { installiere } = await import('./helpers/pages_mock.mjs');
  installiere();
  const { chipEl, aufKnopf } = await import('../public/dock/blocks.js');
  const an = chipEl({ teil: 'gate', text: 'GATE', an: true, titel: 't' }, {});
  const aus = chipEl({ teil: 'comp', text: 'COMP', an: false, titel: 't' }, {});
  for (const b of [an, aus]) for (const k of ['w-chip-teil', 'chip', 'chip-schalter']) assert.ok(b.classList.contains(k), `${b.textContent} has ${k}`);
  assert.ok(an.classList.contains('an') && !an.classList.contains('aus'));
  assert.ok(aus.classList.contains('aus') && !aus.classList.contains('an'));
  const auf = aufKnopf({ auf: 'OPEN', aufTitel: 'open' }, () => {});
  for (const k of ['w-karte-auf', 'tb', 'tb-klein']) assert.ok(auf.classList.contains(k), `OPEN has ${k}`);
});

test('M and S of a card head are master keys with the function colours of mute and solo', async () => {
  const { installiere } = await import('./helpers/pages_mock.mjs');
  installiere();
  const { mischerKopf } = await import('../public/dock/mischer.js');
  const host = { schalter: { mischer: true }, projekt: () => ({ gruppen: [{ id: 'g1', name: 'G' }], returns: [] }), kopfBeat: () => null, beimBild: () => {} };
  const [m, s] = mischerKopf(host, { art: 'grp', id: 'g1', name: 'G' }, []);
  assert.deepEqual([m.dataset?.w ?? m.getAttribute('data-w'), s.dataset?.w ?? s.getAttribute('data-w')], ['karte-mute', 'karte-solo']);
  for (const k of ['tb', 'tb-klein', 'tb-mute']) assert.ok(m.classList.contains(k), `M has ${k}`);
  for (const k of ['tb', 'tb-klein', 'tb-solo']) assert.ok(s.classList.contains(k), `S has ${k}`);
});

test('every button builder of the dock names a master class (no bare knopfEl with an old class only)', () => {
  for (const f of ['dock/karten.js', 'dock/allgemein.js', 'dock/plus.js', 'dock/mischer.js', 'dock/blocks.js']) {
    for (const z of lies(f).split('\n')) {
      const m = z.match(/knopfEl\(\s*[`'"]([^`'"]*)/);
      if (!m || z.includes('export const knopfEl')) continue;
      if (z.includes('w-karte-dock w-karte-neu')) continue;   // the dashed "new" card is a card, not a key
      assert.match(m[1], /\b(tb|chip)\b/, `${f}: ${z.trim().slice(0, 100)}`);
    }
  }
});

test('dock.css draws no chip or key of its own: tokens for the size, no font below 10 px for a chip or a key', () => {
  const css = lies('dock/dock.css');
  assert.match(css, /--dock-taste-hoehe/);
  assert.match(css, /--dock-chip-hoehe/);
  const regeln = css.split('\n').filter((z) => /\.w-chip-teil|\.w-karte-auf|\.w-karte-knopf/.test(z));
  for (const z of regeln.filter((r) => !/:not\(\.tb\)/.test(r))) assert.doesNotMatch(z, /font-size:\s*([0-9]|9)px/, z.slice(0, 160));
  assert.doesNotMatch(css, /\.w-chip-teil:not\(\.aus\)/, 'the lit stage chip is the master switch chip');
  assert.doesNotMatch(css, /\.w-karte-knopf\.an \{/, 'a lit key is .tb.an');
});

test('the shelf buttons (regal.css) do not override the master keys of a dock card', () => {
  // every shelf button is a master key (.tb, regal.js): regal.css keeps no look rule for a .w-karte-knopf that is not one
  for (const z of lies('werkbank/regal.css').split('\n').filter((r) => /\.w-karte-knopf/.test(r))) assert.match(z, /:not\(\.tb\)/, z.slice(0, 160));
});

test('the page loads the chip and key masters', () => {
  const html = lies('index.html');
  assert.match(html, /bedien\/chip\.css/);
  assert.match(html, /bedien\/taste\.css/);
});
