// Messages reach another person and their AI: no text in quotes of a shipped program names the owner. The protocol value 'andreas' (lower case),
// identifiers and comments stay as they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DJK = path.resolve(import.meta.dirname, '../..');
const SKIP = new Set(['tests', 'test', 'check', 'node_modules', 'sende']);

function dateien(ordner) {
  return fs.readdirSync(ordner, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(ordner, e.name);
    if (e.isDirectory()) return SKIP.has(e.name) ? [] : dateien(p);
    return /\.(ts|js)$/.test(e.name) ? [p] : [];
  });
}

test('no quoted text of the page server, the conductor, the generator tools, djk-start and the workshop words names the owner', () => {
  const liste = [...dateien(path.join(DJK, 'ui')), ...dateien(path.join(DJK, 'conductor', 'src')),
    ...['generator/djk-muster', 'generator/djk-fx', 'start/djk-start', 'workshop/werkstatt/worte.py'].map((d) => path.join(DJK, d))];
  const funde = [];
  for (const datei of liste) {
    fs.readFileSync(datei, 'utf8').split('\n').forEach((zeile, i) => {
      if (/^\s*(\/\/|\*|\/\*|#)/.test(zeile)) return;
      const code = zeile.replace(/(^|\s)\/\/\s.*$/, '');
      // a quoted text with the name as a word; the pattern of the page that recognises such texts (snap_modell FUER_CYPHER) is no text
      if ((code.match(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g) ?? []).some((s) => /\bAndreas\b/.test(s))) funde.push(`${path.relative(DJK, datei)}:${i + 1}`);
    });
  }
  assert.deepEqual(funde, []);
});
