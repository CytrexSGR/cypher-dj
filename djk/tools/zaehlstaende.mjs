#!/usr/bin/env node
// zaehlstaende.mjs: the counts that tests pin (command registry, hand tools, router table), computed from the code and stored once in
// djk/tests/zaehlstaende.json. Tests read the json instead of a literal; a count that moved is pin drift with one fix:
//   node djk/tools/zaehlstaende.mjs             compare: exit 1 and name every count that differs
//   node djk/tools/zaehlstaende.mjs --schreiben rewrite the json (djk/tools/pins_follow_up.sh does this)
// Sources: befehle_gesamt = keys of the command registry (ui/project/commands.ts); befehle_main = the historic NAMEN_MAIN list in
// commands_table.test.mjs (a frozen list: its length changes only when someone edits that list); hand_werkzeuge = tool entries in hand/hand.ts
// (read only, the same count hand_presets.test.mjs takes); routen = router table and probe size in ui/tests/support/routen_golden.json
// (written by routes_golden.test.mjs from the real router, so run the route golden first); routen_nur_agent = registrations with a
// `nurAgent: '...'` mark (ui/**/*.ts, not router.ts); ui_luecken = lines of djk/tools/ui_luecken.txt (the frozen list of routes without a UI caller,
// ui/tests/ui_aufrufer_pflicht.test.mjs): both are meant to move, ui_luecken only down.
// The shipped sound stock: graphs (demos and recipes), graphs_with_knobs (the demos that have regler nodes), fx_panels, devices (geraete.json), block_types
// (src/uebersetzen/arten.rs), factory_presets and the modular ones among them.
// Doc numbers: a count in a document is wrapped as `<!-- zahl:KEY -->120<!-- /zahl -->` (KEY = a key of the json). --schreiben fills every marker
// of ZAHL_DOKUMENTE from the json; the compare mode names a stale one. The public export strips the markers (docs/veroeffentlichung/export.py). Every marked
// document is written in place; there are no translation copies.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DJK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const JSON_DATEI = path.join(DJK, 'tests', 'zaehlstaende.json');

// every .ts file under djk/ui except tests, node_modules and the router's own definition
function nurAgentMarken(ordner) {
  let n = 0;
  for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
    const p = path.join(ordner, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'tests' && e.name !== 'public') n += nurAgentMarken(p); }
    else if (e.name.endsWith('.ts') && p !== path.join(DJK, 'ui', 'http', 'router.ts')) n += (fs.readFileSync(p, 'utf8').match(/\bnurAgent:\s*['"`]/g) ?? []).length;
  }
  return n;
}
const MODULAR = path.join(DJK, 'instruments', 'modular_dsp');
const files = (dir, end) => fs.readdirSync(dir).filter((x) => x.endsWith(end) && x !== 'MANIFEST.json');
const FACTORY = path.join(DJK, 'ui', 'presets', 'factory');
function stock() {
  const demos = files(path.join(MODULAR, 'demos'), '.json');
  const knobs = (d) => JSON.parse(fs.readFileSync(path.join(MODULAR, 'demos', d), 'utf8')).knoten?.some((k) => k.art === 'regler');
  return {
    graphs: demos.length + files(path.join(MODULAR, 'demos', 'recipes'), '.json').length,
    graphs_with_knobs: demos.filter(knobs).length,
    fx_panels: files(path.join(MODULAR, 'paneele'), '.json').filter((x) => x.startsWith('fx-')).length,
    devices: JSON.parse(fs.readFileSync(path.join(MODULAR, 'geraete.json'), 'utf8')).length,
    block_types: (fs.readFileSync(path.join(MODULAR, 'src', 'uebersetzen', 'arten.rs'), 'utf8').match(/ArtDef \{ art: "/g) ?? []).length,
    factory_presets: fs.readdirSync(FACTORY, { recursive: true }).filter((x) => String(x).endsWith('.preset.json')).length,
    modular_presets: files(path.join(FACTORY, 'modular'), '.preset.json').length,
  };
}
const luecken = () => fs.readFileSync(path.join(DJK, 'tools', 'ui_luecken.txt'), 'utf8').split('\n').filter((z) => z.trim() && !z.startsWith('#')).length;

export async function berechne() {
  const { PRO_BEFEHL } = await import(path.join(DJK, 'ui', 'project', 'commands.ts'));
  const tabelle = fs.readFileSync(path.join(DJK, 'ui', 'tests', 'commands_table.test.mjs'), 'utf8');
  const main = tabelle.match(/const NAMEN_MAIN = \[([^\]]*)\];/s);
  if (!main) throw new Error('NAMEN_MAIN not found in commands_table.test.mjs');
  const { handQuelle } = await import(path.join(DJK, 'hand', 'tests', 'support', 'hand_source.mjs'));
  const hand = handQuelle().split('\n').filter((z) => z.startsWith("  { name: '")).length;
  const routen = JSON.parse(fs.readFileSync(path.join(DJK, 'ui', 'tests', 'support', 'routen_golden.json'), 'utf8'));
  const { INSERT_PFADE } = await import(path.join(DJK, 'ui', 'project', 'insert_key.ts'));
  return {
    insert_pfad_laenge_max: Math.max(...INSERT_PFADE.map((p) => p.length)),
    befehle_gesamt: Object.keys(PRO_BEFEHL).length,
    befehle_main: (main[1].match(/'[^']+'/g) ?? []).length,
    hand_werkzeuge: hand,
    routen_tabelle: routen.tabelle.length,
    routen_probe: routen.n,
    routen_nur_agent: nurAgentMarken(path.join(DJK, 'ui')),
    ui_luecken: luecken(),
    ...stock(),
  };
}

const REPO = path.resolve(DJK, '..');
export const ZAHL_DOKUMENTE = ['djk/hand/AUFRUF.md',
  ...['README.md', 'docs/features.md', 'docs/production.md', 'docs/reference.md', 'docs/cypher-modular.md'].map((d) => `docs/veroeffentlichung/public/${d}`)];
const MARKE = /<!-- zahl:([a-z_]+) -->(.*?)<!-- \/zahl -->/g;

/** Every marker of the document files against `soll`: [{datei, key, ist, soll}] for the stale ones; `schreibe` rewrites the files. */
export function dokumentZahlen(soll, schreibe = false) {
  const falsch = [];
  const neueTexte = new Map();
  for (const rel of ZAHL_DOKUMENTE) {
    const datei = path.join(REPO, rel);
    if (!fs.existsSync(datei)) continue;
    const text = fs.readFileSync(datei, 'utf8');
    const neu = text.replace(MARKE, (ganz, key, ist) => {
      if (!(key in soll)) throw new Error(`${rel}: marker zahl:${key} is not a key of zaehlstaende.json`);
      if (ist !== String(soll[key])) falsch.push({ datei: rel, key, ist, soll: soll[key] });
      return `<!-- zahl:${key} -->${soll[key]}<!-- /zahl -->`;
    });
    if (neu !== text) neueTexte.set(rel, neu);
  }
  if (schreibe) {
    for (const [rel, neu] of neueTexte) fs.writeFileSync(path.join(REPO, rel), neu);
  }
  return falsch;
}

export function lies() { return JSON.parse(fs.readFileSync(JSON_DATEI, 'utf8')); }

if (import.meta.url === `file://${process.argv[1]}`) {
  const ist = await berechne();
  if (process.argv.includes('--schreiben')) {
    fs.mkdirSync(path.dirname(JSON_DATEI), { recursive: true });
    fs.writeFileSync(JSON_DATEI, JSON.stringify(ist, null, 1) + '\n');
    console.log(`zaehlstaende: wrote ${path.relative(process.cwd(), JSON_DATEI)}`);
    for (const f of dokumentZahlen(ist, true)) console.log(`zaehlstaende: ${f.datei}: ${f.key} ${f.ist} -> ${f.soll}`);
  } else {
    const soll = fs.existsSync(JSON_DATEI) ? lies() : {};
    const falsch = Object.keys({ ...ist, ...soll }).filter((k) => ist[k] !== soll[k]);
    for (const k of falsch) console.log(`[pin] count ${k}: json ${soll[k]}, code ${ist[k]}: run djk/tools/pins_follow_up.sh`);
    const doku = dokumentZahlen(soll);
    for (const f of doku) console.log(`[pin] doc ${f.datei}: zahl:${f.key} says ${f.ist}, zaehlstaende.json ${f.soll}: run djk/tools/pins_follow_up.sh`);
    if (falsch.length || doku.length) process.exit(1);
    console.log('zaehlstaende: all counts match');
  }
}
