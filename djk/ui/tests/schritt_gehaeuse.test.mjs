// The step cells of the compact housings (TAKT trig keys, LOWLINE and RAWLINE cells) are master steps (bedien/schritt.css): each cell carries `.sz`, the
// running light is the master class `.lauf`, and the housing sheets draw no cell look of their own (no background, border, radius, running-light shadow or outline).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const M = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'maschine');
const lies = (f) => fs.readFileSync(path.join(M, f), 'utf8');
const ohneKommentar = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

const GEHAEUSE = [
  { name: 'TAKT', js: 'bar.js', css: 'machine.css', zelle: 'tk-trig', bauer: /taste\('sz tk-trig'/, raster: /'tk-trigs sz-vars'/ },
  { name: 'LOWLINE', js: 'lowline.js', css: 'lowline.css', zelle: 'll-zelle', bauer: /taste\('sz ll-zelle'/, raster: /'ll-gitter sz-vars'/ },
  { name: 'RAWLINE', js: 'rawline_schritte.js', css: 'rawline.css', zelle: 'rw-zelle', bauer: /taste\(`sz rw-zelle/, raster: /'rw-gitter sz-vars'/ },
];

for (const g of GEHAEUSE) {
  test(`${g.name}: cells are master steps and the running light is .lauf`, () => {
    const js = lies(g.js);
    assert.match(js, g.bauer, 'every cell carries .sz');
    assert.match(js, g.raster, 'the grid carries the master variables (.sz-vars)');
    assert.match(js, /classList\.toggle\('lauf'/, 'the playhead is the master class');
    assert.doesNotMatch(js, /classList\.toggle\('laeuft'/, 'no own playhead class on a cell');
  });

  test(`${g.name}: the sheet draws no own cell look`, () => {
    const regeln = [...ohneKommentar(lies(g.css)).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const zellen = regeln.filter((r) => new RegExp(`\\.${g.zelle}(?![\\w-])`).test(r.sel));
    assert.ok(zellen.length > 0);
    for (const r of zellen) {
      assert.doesNotMatch(r.sel, /\.laeuft/, `${r.sel}: no own running light`);
      assert.doesNotMatch(r.body, /(^|[;\s])border(-radius|-color)?\s*:/, `${r.sel}: the master draws border and radius`);
      assert.doesNotMatch(r.body, /\boutline\s*:/, `${r.sel}: the master draws the selection`);
      assert.doesNotMatch(r.body, /\bfilter\s*:/, `${r.sel}: the master lights a running step`);
      // a background or a shadow only on a state the master does not know (euclid hit, masked by euclid, loop cover) or as the p-lock mark that yields to the running light
      if (/\bbackground\s*:/.test(r.body)) assert.match(r.sel, /\.(verdeckt|euklid|deckt)/, `${r.sel}: no own background`);
      if (/\bbox-shadow\s*:/.test(r.body)) assert.match(r.sel, /\.lock:not\(\.lauf\)/, `${r.sel}: a shadow would hide the running light`);
    }
  });
}
