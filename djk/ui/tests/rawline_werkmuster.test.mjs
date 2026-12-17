// RAWLINE task 27: the pattern sets that belong to the eight factory presets (presets/factory/modular/rawline-stimme-muster.txt).
// The repo ships no saved boxes (a box is a workbench module of the user's project store, see AUFRUF.md "maschine boxen"), so each set is machine text
// (`maschine text`): every set is read by the parser of a rawline machine without an error, has 2 to 4 patterns with notes in every cell, and uses the
// accents and slides of the voice; the file as a whole also holds loop rolls and a changed step rate.
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { leseMaschinenText } from '../project/machine_text.ts';

// the words that must not appear in a pattern, built from pieces so that this file does not contain them itself
const FREMDE_NAMEN = new RegExp([['30', '3'].join(''), ['acid', 'king'].join('')].join('|'), 'i');

const DATEI = new URL('../presets/factory/modular/rawline-stimme-muster.txt', import.meta.url);
const NAMEN = ['acid mid', 'rubber low', 'scream accent', 'wide stack', 'band crunch', 'duck pump', 'chop lead', 'dub echo'];
const slug = (n) => `rawline-stimme-${n.replace(' ', '-')}`;

const saetze = () => {
  const aus = new Map();
  let kopf = null;
  for (const zeile of fs.readFileSync(DATEI, 'utf8').split('\n')) {
    const m = /^;; box (\S+)\s*$/.exec(zeile);
    if (m) { kopf = m[1]; aus.set(kopf, []); }
    if (kopf) aus.get(kopf).push(zeile);
  }
  return new Map([...aus].map(([k, v]) => [k, v.join('\n')]));
};

const accWerte = (zelle) => zelle.huellkurven.find((h) => h.ziel === 'geraet.k25').punkte.map((p) => p.wert);
const slideWerte = (zelle) => zelle.huellkurven.find((h) => h.ziel === 'geraet.k26').punkte.map((p) => p.wert);

test('the file holds one pattern set per preset, in the order of the presets', () => {
  assert.deepEqual([...saetze().keys()], NAMEN.map(slug));
});

for (const name of NAMEN) {
  test(`pattern set "${name}": the rawline parser reads it, 2 to 4 patterns, notes in every cell, an accent and a slide`, () => {
    const text = saetze().get(slug(name));
    const r = leseMaschinenText(text, 'rawline', 1, ['bass']);
    assert.ok(Array.isArray(r), JSON.stringify(r));
    assert.ok(r.length >= 2 && r.length <= 4, `${r.length} patterns`);
    assert.deepEqual(r.map((m) => m.nr), r.map((_, i) => i + 1), 'patterns 1..n');
    let akzente = 0, slides = 0;
    for (const m of r) {
      assert.equal(m.spuren.length, 1);
      const z = m.spuren[0].zelle;
      assert.ok(z.noten.length >= 2, `pattern ${m.nr}: ${z.noten.length} notes`);
      akzente += accWerte(z).filter((w) => w === 1).length;
      slides += slideWerte(z).filter((w) => w === 1).length;
    }
    assert.ok(akzente >= 1, 'no accent in the set');
    assert.ok(slides >= 1, 'no slide in the set');
  });
}

test('the file as a whole uses loop rolls and a step rate other than the default', () => {
  const alles = [...saetze().values()].join('\n');
  assert.match(alles, /![^ ]*L\d|[a-g]#?\d\^?L\d/, 'a loop roll');
  assert.match(alles, /^schritt 1\/(8|32|16t)/m, 'a step rate line');
  for (const [k, text] of saetze()) {
    assert.doesNotMatch(text, FREMDE_NAMEN, `${k}: neutral names only`);
  }
});
