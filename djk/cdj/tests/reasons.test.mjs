// Reason codes (spec 6): every code used under djk/cdj and djk/ui/areas/cdj has a non-empty English text; all 26 codes of the table exist
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GRUND_TEXT, CdjFehler, textVon } from '../reasons.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const WURZELN = [path.join(HIER, '..'), path.join(HIER, '../../ui/areas/cdj')];

// the codes of the table in spec section 6
const SPEC_6 = ['kein_stick', 'stick_fremd', 'stick_unbenannt', 'stick_name_vergeben', 'stick_nur_lesen', 'stick_dateisystem', 'stick_voll', 'stick_weg',
  'plan_veraltet', 'plan_fehlt', 'export_laeuft', 'musik_laeuft', 'ki_gestoppt', 'track_ohne_datei', 'format_nicht_unterstuetzt', 'datei_zu_gross',
  'welle_fehlt', 'unterbrochen_musik', 'kein_raster', 'zeitbasis_ungeprueft', 'name_unzulaessig', 'pfad_zu_lang', 'cover_unlesbar', 'zu_viele_tracks',
  'pdb_pruefung', 'ziel_belegt'];

// English here means printable ASCII, no umlauts, none of the common German words of the old server messages
const DEUTSCH = /\b(der|die|das|den|dem|und|nicht|kein|keine|keinen|ist|sind|fehlt|mit|ohne|oder|noch|nur|wird|bitte|datei)\b/i;
const englisch = (t) => typeof t === 'string' && t.trim().length > 3 && /^[\x20-\x7e]+$/.test(t) && !DEUTSCH.test(t);

/** Codes a source text passes to `new CdjFehler('...')` or lists in a `fehler: '...'` or `grund: '...'` field. */
export function codesAusQuelltext(text) {
  const out = new Set();
  for (const m of text.matchAll(/new\s+CdjFehler\(\s*['"`]([a-z][a-z0-9_]*)['"`]/g)) out.add(m[1]);
  for (const m of text.matchAll(/\b(?:fehler|grund)\s*:\s*['"`]([a-z][a-z0-9_]*)['"`]/g)) out.add(m[1]);
  return out;
}

function tsDateien(ordner, ergebnis = []) {
  if (!fs.existsSync(ordner)) return ergebnis;
  for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'build') continue;
    const p = path.join(ordner, e.name);
    if (e.isDirectory()) tsDateien(p, ergebnis);
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) ergebnis.push(p);
  }
  return ergebnis;
}

test('the extraction finds the three ways a code is named, and nothing else', () => {
  const src = "throw new CdjFehler('kein_stick');\nthrow new CdjFehler(\n  \"stick_voll\", 'detail');\nreturn { fehler: 'plan_fehlt', text: 'x' };\n" +
    "const r = { grund: `kein_raster` };\nconst a = 'not_a_code_here';\nconst b = { fehler2: 'nope' };\n";
  assert.deepEqual([...codesAusQuelltext(src)].sort(), ['kein_raster', 'kein_stick', 'plan_fehlt', 'stick_voll']);
});

test('every code of the spec 6 table is present with an English text', () => {
  assert.equal(SPEC_6.length, 26);
  assert.equal(new Set(SPEC_6).size, 26);
  for (const c of SPEC_6) assert.ok(englisch(GRUND_TEXT[c]), `${c}: ${JSON.stringify(GRUND_TEXT[c])}`);
});

test('every text in the table is English and every code is lower-case snake case', () => {
  for (const [c, t] of Object.entries(GRUND_TEXT)) {
    assert.match(c, /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/, c);
    assert.ok(englisch(t), `${c}: ${JSON.stringify(t)}`);
  }
});

test('every code used under djk/cdj and djk/ui/areas/cdj has an English text', () => {
  const dateien = WURZELN.flatMap((w) => tsDateien(w)).filter((p) => path.basename(p) !== 'reasons.ts');
  assert.ok(dateien.some((p) => p.endsWith(path.join('pdb', 'strings.ts'))), 'positive control: the scan sees the package sources');
  const ohne = [];
  for (const p of dateien) {
    for (const c of codesAusQuelltext(fs.readFileSync(p, 'utf8'))) {
      if (!englisch(GRUND_TEXT[c])) ohne.push(`${path.relative(HIER, p)}: ${c}`);
    }
  }
  assert.deepEqual(ohne, [], 'codes without an English text');
});

test('negative control: a code without a text is caught by the same check', () => {
  const geaendert = { ...GRUND_TEXT };
  delete geaendert.kein_stick;
  assert.equal(englisch(geaendert.kein_stick), false);
  assert.equal(englisch(''), false);
  assert.equal(englisch('kein Stick vorhanden'), false);
});

test('CdjFehler carries the code, an optional detail and the English text; textVon falls back for an unknown code', () => {
  const e = new CdjFehler('stick_voll', 'short by 12 MiB');
  assert.ok(e instanceof Error);
  assert.equal(e.code, 'stick_voll');
  assert.equal(e.detail, 'short by 12 MiB');
  assert.equal(e.name, 'CdjFehler');
  assert.equal(e.message, GRUND_TEXT.stick_voll);
  assert.equal(new CdjFehler('kein_stick').detail, undefined);
  assert.equal(textVon('kein_stick'), GRUND_TEXT.kein_stick);
  assert.match(textVon('zz_unbekannt'), /zz_unbekannt/);
  assert.ok(englisch(textVon('zz_unbekannt')));
});
