// Every place strip of the console shows in the lage and in the mix tool, compressor, graph knob and preset path lists, not only the strips that
// have a player or are pad places.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LAGE_KANALZUG, LAGE_PFL, LAGE_SEND, LAGE_FARBE, BK_ZEILE, WERKZEUG_PFAD, kompAbweichend } from '../server_kopf.ts';
import { kanalArtVon } from '../presets/apply.ts';
import { pultContainerPfad } from '../../contract/pult.ts';

test('the strip rows of every place pass the lage filters', () => {
  for (const s of pultContainerPfad) {
    for (const zeile of ['fader', 'trim', 'eq/tief', 'kill/hoch', 'filter']) assert.ok(LAGE_KANALZUG.test(`${s}/${zeile}`), `${s}/${zeile}`);
    assert.ok(LAGE_SEND.test(`${s}/send/1`), `${s}/send/1`);
    assert.ok(LAGE_PFL.test(`${s}/pfl`), `${s}/pfl`);
    assert.ok(LAGE_FARBE.test(`${s}/color/art`), `${s}/color/art`);
    assert.ok(BK_ZEILE.test(`${s}/bk/1`), `${s}/bk/1`);
    assert.ok(WERKZEUG_PFAD.test(`${s}/gate/an`) && WERKZEUG_PFAD.test(`${s}/util/breite`), `${s} mix tools`);
    assert.ok(kompAbweichend(`${s}/komp/an`, 1), `${s}/komp/an`);
  }
});

test('a preset sees every place strip as a source channel', () => {
  for (const s of pultContainerPfad) assert.ok(kanalArtVon(s), s);
});

test('the graph knob row pattern names the strip and the knob number, in that order, on every place strip', async () => {
  const { BK_ZEILE } = await import('../server_kopf.ts');
  for (const k of pultContainerPfad) assert.deepEqual([...BK_ZEILE.exec(`${k}/bk/7`)], [`${k}/bk/7`, k, '7'], k);
});
