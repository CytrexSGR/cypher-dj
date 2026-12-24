// Bibliothek, SETS, MODULES, PRESETS and der Browser links in PRODUCTION benutzen die Master (Regel 1 und 3 in bedien/README.md):
// Tasten auf .tb, Reiter und Filter auf .chip, keine eigenen Pillen mehr, Bereichsfarbe ueber --farbe.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');

test('library tabs and the type filter are chips, the library keys are .tb', () => {
  const html = lies('index.html');
  assert.match(html, /class="reiter chip-gruppe chip-reiter"/);
  assert.match(html, /<button class="chip chip-tab[^"]*" data-reiter="tracks"/);
  assert.match(html, /class="st-typen chip-gruppe"/);
  for (const id of ['set-neu', 'set-alle', 'set-loeschen', 'lib-mehr', 'st-zurueck', 'st-weiter']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*class="[^"]*\\btb\\b|class="[^"]*\\btb\\b[^"]*"[^>]*id="${id}"`), `${id} is a .tb key`);
  }
});

test('LOAD, PREPARE, +SET, +LIST and the loop keys carry .tb and no own size or colour set', () => {
  for (const f of ['deck_view.js', 'library_view.js', 'browse_table.js', 'prelisten_view.js', 'loopdeck/target_knoepfe.js', 'module_library.js']) {
    assert.match(lies(f), /\btb tb-klein\b/, `${f} uses .tb tb-klein`);
  }
  const style = lies('style.css');
  assert.doesNotMatch(style, /\.laden\s*\{[^}]*padding:\s*3px 14px/);
  assert.doesNotMatch(style, /\.reiter button\b/);
  assert.doesNotMatch(style, /\.st-typen button\b/);
  assert.match(lies('bedien/key.css'), /\.tb-bereich/);
  assert.match(lies('page_state.js'), /klasseLaden = \(n\) => pultPlaceIds\[pultContainerPlayer\.indexOf\(n\)\]\?\.toLowerCase\(\)/);   // the LOAD key colour class is the place letter in lower case (a, b, c, d: one_source_page_tables.test.mjs)
  assert.match(lies('page_state.js'), /ladeFarbe = \(n\) => platzFarbe\(SEITE, pultContainerPlayer\.indexOf\(n\) \+ 1\)/);   // U2: LOAD A..D take the place colour of the pult table inline (--farbe); the loop rows (laden l1, l2) have their own
  assert.doesNotMatch(style, /\.laden\.c \{/);
  assert.match(style, /\.laden\.l1 \{ --farbe: var\(--l1\)/);
});

test('presets: keys .tb, tags and tag filter as chips, no own pills in presets.css', () => {
  const js = lies('presets.js');
  assert.match(js, /chip chip-klein/);
  assert.match(js, /chip-fest chip-klein/);
  const css = lies('presets.css');
  assert.doesNotMatch(css, /\.preset-tagleiste button/);
  assert.doesNotMatch(css, /\.preset-tags i\s*\{/);
});

test('PRODUCTION browser: keys .b-taste are .tb, tabs and tag chips are .chip, no semi-transparent white', () => {
  for (const f of ['pflege_panel', 'sektion_bibliothek', 'sektion_boxen', 'sektion_geraete', 'sektion_kits', 'sektion_presets', 'sektion_projekte', 'vorbereitung_zeile']) {
    const src = lies(`browser/${f}.js`);
    assert.doesNotMatch(src, /'b-taste'(?!\s*\+)/, `${f}: no bare b-taste`);
    assert.match(src, /b-taste tb tb-klein/, `${f}: b-taste tb tb-klein`);
  }
  assert.match(lies('browser/sektion_library.js'), /chipKnopf/);
  assert.match(lies('browser/suche.js'), /b-chip chip chip-klein chip-schalter/);
  const css = lies('browser/browser.css');
  assert.doesNotMatch(css, /rgba\(255, 255, 255/);
  assert.doesNotMatch(css, /#browser \.b-taste \{[^}]*font-size/);
});

// Nicht nur "irgendwo kommt .tb vor": jede erzeugte Taste dieser Bereiche traegt die Klasse (sonst fehlt ihr der Look, weil die alten Regeln weg sind).
test('every key the preset row, the list rows and the tree create is a .tb key', () => {
  const zusatz = lies('browser/sektion_presets.js');
  for (const m of zusatz.matchAll(/<(button|a)\b[^>]*data-preset-aktion="(vorschau|export)"[^>]*>/g)) {
    assert.match(m[0], /class="[^"]*\btb tb-klein\b/, `${m[2]} (${m[1]}) is .tb tb-klein`);
  }
  assert.equal([...zusatz.matchAll(/data-preset-aktion="(vorschau|export)"/g)].length >= 3, true, 'PREVIEW and both EXPORT variants are checked');
  const detail = lies('browse_detail.js');
  assert.match(detail, /className = `laden tb tb-klein \$\{klasse\}`/, 'up / down / remove of a list row');
  assert.match(detail, /className = 'st-mini tb tb-klein'/, 'rename / trash in the tree');
  const style = lies('style.css');
  assert.doesNotMatch(style, /button\.hoch/);
  assert.doesNotMatch(style, /\.st-mini\s*\{[^}]*(padding|font-size|border-radius)/);
});

test('DELETE, CLEAR and REMOVE: one function, one colour (.tb-gefahr)', () => {
  assert.match(lies('browser/sektion_kits.js'), /lo\.classList\.add\('tb-gefahr'\)/);
  assert.match(lies('browser/sektion_projekte.js'), /'tb-gefahr'\)\);\s*\n\s*\}/);
  assert.match(lies('browser/sektion_library.js'), /weg\.classList\.add\('tb-gefahr'\)/);
  assert.match(lies('browser/sektion_devices.js'), /gefahr\(taste\('REMOVE'/);
  assert.match(lies('browser/sektion_collections.js'), /tb-gefahr/);
});

test('the media type chips use the chip master size, and a tab says which one is selected', () => {
  assert.doesNotMatch(lies('production/production.css'), /\.st-typen button\s*\{[^}]*font-size:\s*10px;\s*padding:\s*2px 6px/);
  const html = lies('index.html');
  assert.match(html, /data-typ="track" class="chip an" role="tab" aria-selected="true"/);
  assert.match(html, /data-typ="loop" class="chip" role="tab" aria-selected="false"/);
  assert.match(lies('library_view.js'), /aria-selected/);
  assert.match(lies('browse_detail.js'), /setAttribute\('aria-selected'/);
});
