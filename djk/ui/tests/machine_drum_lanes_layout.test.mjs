// The drum lanes of the step face in a real Chrome (the DOM stand-in has no layout): the thirteen drums of a 909 or an 808 stay compact, so that VEL,
// LEN and PROB of the TRIG page below them are still on a 1920 x 1080 screen, and every step key stays big enough to hit. Without google-chrome the
// test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, warte } from '../check/page_mock.mjs';
import { TROMMEL_KARTEN } from '../project/trommel_map.ts';

const CHROME = fs.existsSync('/usr/bin/google-chrome');

test('thirteen drum lanes take at most 225 px and each step key is at least 14 px high', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await starteSeite({ breite: 1920, hoehe: 1080 });
  t.after(() => s.stoppe());
  await s.b.oeffne(s.url);
  await warte(500);
  const lanes = JSON.stringify(TROMMEL_KARTEN['drums-909']);
  const m = await s.w(`(async () => {
    const { baueArtFeld } = await import('/maschine/bar_kind.js');
    const field = baueArtFeld({ art: () => ({ kind: 'drum', lanes: ${lanes} }), tonart: () => null, zelle: () => null, neueZelle: () => ({ laenge_beats: 4, noten: [] }),
      spur: () => 1, seite: () => 0, schritte: () => 16, gehalten: () => [], vorgabe: () => ({}), schreibe: () => {}, zeichne: () => {} });
    const face = document.createElement('div');
    face.className = 'tk-face';
    face.style.cssText = 'position:fixed;left:0;top:0;width:1300px;z-index:999';
    face.append(field.knoten);
    document.body.append(face);
    field.zeichne();
    const keys = [...field.knoten.querySelectorAll('.tk-punkt')].map((b) => b.getBoundingClientRect().height);
    const names = [...field.knoten.querySelectorAll('.tk-bahn-name')].map((b) => b.scrollHeight - b.clientHeight);
    return { lanes: names.length, height: field.knoten.getBoundingClientRect().height, lowest: Math.min(...keys), cut: Math.max(...names) };
  })()`);
  assert.equal(m.lanes, 13);
  assert.ok(m.height <= 225, `the lanes take ${m.height} px`);
  assert.ok(m.lowest >= 14, `a step key is ${m.lowest} px high`);
  assert.ok(m.cut <= 1, `a drum name is cut by ${m.cut} px`);
});
