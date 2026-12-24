// Every refusal for "no headphones" names the remedy: the setting Headphones on the SETTINGS page and a restart of the studio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GRUND_TEXT as SERVER } from '../http/reasons.ts';
import { HOERBANK_TEXTE } from '../presets/hoerbank.ts';
import { GRUND_TEXT as BENCH_PAGE } from '../public/browser/hoerbank_logic.js';

const REMEDY = /SETTINGS, Audio, Headphones, then restart the studio/;
// two texts are not exported: read the line of the source
const fromSource = (file) => {
  const line = fs.readFileSync(new URL(file, import.meta.url), 'utf8').split('\n').find((l) => /kein_kopfhoerer: '/.test(l));
  return /kein_kopfhoerer: '((?:[^'\\]|\\.)*)'/.exec(line ?? '')?.[1] ?? '';
};

test('library preview, listening bench, kit and preset preview: the text says where to choose headphones', () => {
  const texts = {
    server: SERVER.kein_kopfhoerer, bench: HOERBANK_TEXTE.kein_kopfhoerer, bench_no_output: HOERBANK_TEXTE.kein_ausgang,
    bench_page: BENCH_PAGE.kein_kopfhoerer, bench_page_no_output: BENCH_PAGE.kein_ausgang,
    preset_route: fromSource('../presets/austausch_routes.ts'), library_page: fromSource('../public/prelisten_view.js'),
  };
  for (const [where, text] of Object.entries(texts)) {
    assert.match(text, REMEDY, `${where}: ${text}`);
    assert.doesNotMatch(text, /FiiO|—/, where);
  }
});
