// The record of the page (generated page plan, task 1): the views of the three moments of check/page_moments.mjs, each with the geometry of every
// rendered element (check/page_geometry.js), the result of the layout audit (check/layout_check.js) and a screenshot.
//   node check/page_record.mjs <fixture folder> <screenshot folder>     writes <view>.json (geometry + audit) and <view>.png
// Headless Chrome only (check/cdp.mjs), the page runs against the project stub on free ports (check/page_mock.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteSeite, bis } from './page_mock.mjs';
import { momentSkript } from './page_moments.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const GEOMETRIE = fs.readFileSync(path.join(HIER, 'page_geometry.js'), 'utf8');
const PRUEFUNG = fs.readFileSync(path.join(HIER, 'layout_check.js'), 'utf8');

// name: moment, view ('dj' | 'studio' | 'gross'), size
export const ANSICHTEN = [
  { name: 'dj-m1-2560x1440', moment: 'M1', ansicht: 'dj', breite: 2560, hoehe: 1440 },
  { name: 'dj-m2-2560x1440', moment: 'M2', ansicht: 'dj', breite: 2560, hoehe: 1440 },
  { name: 'dj-m3-2560x1440', moment: 'M3', ansicht: 'dj', breite: 2560, hoehe: 1440 },
  { name: 'studio-m1-2560x1440', moment: 'M1', ansicht: 'studio', breite: 2560, hoehe: 1440 },
  { name: 'gross-m1-2560x1440', moment: 'M1', ansicht: 'gross', breite: 2560, hoehe: 1440 },
  { name: 'dj-m1-1920x1080', moment: 'M1', ansicht: 'dj', breite: 1920, hoehe: 1080 },
  { name: 'dj-m1-1366x768', moment: 'M1', ansicht: 'dj', breite: 1366, hoehe: 768 },
];

const warteAuf = { M1: `document.querySelector('.deck[data-deck="2"] [data-status]')?.textContent === 'PLAYING'`,
  M2: `document.querySelectorAll('.platzkopf [data-platz-text]').length >= 4 && [...document.querySelectorAll('.platzkopf [data-platz-text]')].every((e) => e.textContent) && !!document.querySelector('.stemsplatz .st-zeile')`,
  M3: `!!document.querySelector('#live-zu:not([hidden])')` };

// Shows one view and returns { geometrie, pruefung }; `bildDatei` (optional) gets the screenshot. `skript` replaces the moment script (tests with another page table).
export async function messeAnsicht(a, { bildDatei = null, vorher = null, port = 0 } = {}) {
  const s = await starteSeite({ breite: a.breite, hoehe: a.hoehe, port });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript(a.moment) });
    if (vorher) await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: vorher });
    await s.b.oeffne(s.url);
    const ok = await bis(s, warteAuf[a.moment], (v) => v === true, 20000);
    if (ok !== true) throw new Error(`${a.name}: the moment did not show (${warteAuf[a.moment]})`);
    if (a.ansicht === 'studio') await s.b.klick('[data-ansicht="werkbank"]');
    if (a.ansicht === 'gross') await s.b.klick('#gross');
    await new Promise((r) => setTimeout(r, 1200));
    const geometrie = await s.w(`(() => { ${GEOMETRIE}; return seitenGeometrie(document); })()`);
    const pruefung = await s.w(`(() => { ${PRUEFUNG}; return layoutPruefung(document, {}); })()`);
    if (bildDatei) await s.b.bild(bildDatei);
    const fehler = s.b.konsole.filter((k) => k.typ === 'error' || k.typ === 'exception').map((k) => k.text);
    return { geometrie, pruefung, fehler };
  } finally { await s.stoppe(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [fixtures, bilder] = process.argv.slice(2);
  if (!fixtures || !bilder) { process.stderr.write('usage: node check/page_record.mjs <fixture folder> <screenshot folder>\n'); process.exit(2); }
  fs.mkdirSync(fixtures, { recursive: true }); fs.mkdirSync(bilder, { recursive: true });
  for (const a of ANSICHTEN) {
    const r = await messeAnsicht(a, { bildDatei: path.join(bilder, `${a.name}.png`) });
    fs.writeFileSync(path.join(fixtures, `${a.name}.json`), `${JSON.stringify({ name: a.name, pruefung: r.pruefung, geometrie: r.geometrie })}\n`);
    process.stdout.write(`${a.name}: ${r.geometrie.length} elements, ${r.fehler.length} console errors${r.fehler.length ? ` (${r.fehler.slice(0, 3).join(' | ')})` : ''}\n`);
  }
}
