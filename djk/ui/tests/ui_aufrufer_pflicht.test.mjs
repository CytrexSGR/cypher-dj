// The UI caller guard (plan: werkstatt/cypher-dj/nur-agent/ergebnis.md, section 4). Rule: every route of the page server needs a caller in the browser
// UI (a path literal in djk/ui/public, or a `// ui-ruft: METHOD /path` claim next to a composed call), or a `nurAgent: 'Art: Grund'` mark at its registration,
// or (frozen) a line in djk/tools/ui_luecken.txt. Sub-routes of the prefix routes come from djk/tools/ui_unterrouten.txt.
// Reads: support/routen_golden.json (this test builds the same router as routes_golden.test.mjs), djk/tools/ui_luecken.txt, djk/tools/ui_unterrouten.txt.
//
// Verdicts. Always red: a malformed list or mark, a list line whose route is gone, a claim that names no route, a mark that duplicates a list line, a
// prefix route without sub-route lines. Red as pin drift ("[pin]", djk/tools/pins_follow_up.sh strikes the line): a list line whose route now has a caller.
// A route that has no caller, no mark and no list line is the guard's real finding. It is only REPORTED while SCHARF is off and fails when it is on.
//
// KNOWN HOLE: a `// ui-ruft: METHOD /path` claim is bound to an existing route, not to a real call. The test only checks that the claim names a route
// (method and placeholders compared); it does not check that the code next to the comment makes the call. A stale, copied or only-to-silence-the-guard
// claim passes and counts as a caller. Treat a claim as something to check in review (see djk/tools/ci/README.md, "UI caller guard").
// REPORT: while SCHARF is off the `[ui-sperre]` lines are the only sign of a new route without caller; pins_follow_up.sh prints them (pre-push, CI stage 1).
//
// SCHARF is off for now: the parallel Strudel machine (feat/rack) adds /rack/* routes whose UI caller comes one wave later. Switch it on when
// "R1 done" is merged: set SCHARF_VORGABE below to true (or run with CYPHERDJ_UI_SPERRE_SCHARF=1, 0 forces it off), then commit; from then on a new route
// without caller, mark or line makes pre-push (pins_follow_up.sh --pruefen) and CI red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pinsSchreiben, pinText } from './support/pins.mjs';
import * as U from './support/ui_aufrufer.mjs';

const SCHARF_VORGABE = false;
const SCHARF = process.env.CYPHERDJ_UI_SPERRE_SCHARF === '1' ? true : process.env.CYPHERDJ_UI_SPERRE_SCHARF === '0' ? false : SCHARF_VORGABE;

const ui = (dateien) => {
  const literale = [], ruft = [], texte = new Map();
  for (const [rel, text] of Object.entries(dateien)) { const r = U.liesUiDatei(rel, text); literale.push(...r.literale); ruft.push(...r.ruft); texte.set(rel, text); }
  return { literale, ruft, texte };
};
const bewerte = (tabelle, dateien = {}, luecken = []) => U.bewerte({ tabelle, unterrouten: [], ui: ui(dateien), luecken: luecken.map((name) => ({ name, kategorie: 'NUTZER' })) });
const POST_X = U.festeZeile('POST', '/neu/weg');

// ---- the rules, one case that must turn red and one that must stay green --------------------------------------------------------------

test('rule: a new route without caller, mark and line is found; a caller, a mark or a line covers it', () => {
  assert.deepEqual(bewerte([POST_X]).ohne, ['POST /neu/weg']);
  assert.deepEqual(bewerte([POST_X], { 'a.js': "await holeJson('/neu/weg', {});" }).ohne, []);
  assert.deepEqual(bewerte([U.festeZeile('POST', '/neu/weg', { nurAgent: 'Diagnose: only the agent reads this one' })]).ohne, []);
  assert.deepEqual(bewerte([POST_X], {}, ['POST /neu/weg']).ohne, []);
});

test('rule: the method of the caller counts when it is known, an unknown method counts as a caller', () => {
  assert.deepEqual(bewerte([POST_X], { 'a.js': "const r = await holeGet('/neu/weg');" }).ohne, ['POST /neu/weg'], 'GET caller of a POST route is no caller');
  assert.deepEqual(bewerte([POST_X], { 'a.js': "const r = await wasAuchImmer('/neu/weg');" }).ohne, [], 'unknown method counts');
  assert.deepEqual(bewerte([POST_X], { 'a.js': "// await holeJson('/neu/weg', {});\n/* holeJson('/neu/weg') */" }).ohne, ['POST /neu/weg'], 'a comment is no caller');
});

test('rule: a template path with a placeholder matches a parameter route, a fixed word under a placeholder needs the word quoted in the file', () => {
  assert.deepEqual(bewerte([U.festeZeile('POST', '/s/:x/an')], { 'a.js': 'await holeJson(`/s/${id}/an`, {});' }).ohne, []);
  const suche = U.festeZeile('POST', '/presets/suche');
  assert.deepEqual(bewerte([suche], { 'a.js': 'const p = (id) => `/presets/${id.replace(":", "/")}`;' }).ohne, ['POST /presets/suche'], 'any /presets/* literal is not every preset route');
  assert.deepEqual(bewerte([suche], { 'a.js': "const w = '/suche'; const p = (id) => `/presets/${id}`;" }).ohne, [], 'the word is quoted in the file: it can be the composed path');
});

test('rule: ui-ruft names a composed call; a claim without a route is red', () => {
  const t = [U.festeZeile('POST', '/presets/hoerbank/weiter')];
  const a = { 'h.js': "// ui-ruft: POST /presets/hoerbank/weiter\nawait aktion(t.aktion);" };
  assert.deepEqual(bewerte(t, a).ohne, []);
  assert.deepEqual(bewerte(t, a).ruftOhneRoute, []);
  const b = { 'h.js': '// ui-ruft: POST /presets/hoerbank/gibt-es-nicht' };
  assert.deepEqual(bewerte(t, b).ohne, ['POST /presets/hoerbank/weiter']);
  assert.equal(bewerte(t, b).ruftOhneRoute.length, 1);
  assert.deepEqual(bewerte(t, { 'h.js': '// ui-ruft: GET /presets/hoerbank/weiter' }).ohne, ['POST /presets/hoerbank/weiter'], 'the method of the claim counts');
  const muster = [U.festeZeile('POST', '/proj/spur/:spur/geraet/fenster')];
  assert.deepEqual(bewerte(muster, { 'p.js': '// ui-ruft: POST /proj/spur/:id/geraet/fenster' }).ohne, [], 'a claim may name the placeholder as it likes');
});

test('rule: nurAgent needs a known kind and a reason of at least 20 characters', () => {
  const m = (s) => bewerte([U.festeZeile('POST', '/x/y', { nurAgent: s })]).nurAgentFalsch.length;
  assert.equal(m('Diagnose: the agent reads the counter, the page shows it elsewhere'), 0);
  assert.equal(m('Brücke: a bridge calls this, never the page'), 0);
  assert.equal(m('nur der Agent'), 1, 'no kind');
  assert.equal(m('Egal: aus Prinzip nur der Agent hier'), 1, 'unknown kind');
  assert.equal(m('Diagnose: kurz'), 1, 'reason too short');
  assert.equal(m(''), 1);
  assert.equal(m(42), 1, 'not a string');
});

test('rule: a nurAgent route that gets a caller is a warning, not red; on a path list it covers the paths without a caller', () => {
  const r = bewerte([U.festeZeile('POST', '/x/y', { nurAgent: 'Altpfad: kept for the agent, the page uses another' })], { 'a.js': "holeJson('/x/y')" });
  assert.equal(r.nurAgentMitAufrufer.length, 1);
  assert.deepEqual(r.ohne, []);
  const liste = ['/deck/start', '/deck/stopp'].map((p) => U.festeZeile('POST', p, { art: 'liste', nurAgent: 'Absicht: the page uses /deck/start; the stop is the agents own' }));
  const l = bewerte(liste, { 'a.js': "holeJson('/deck/start')" });
  assert.deepEqual([l.nurAgentMitAufrufer, l.ohne], [[], []]);
});

test('rule: a list line whose route got a caller is pin drift and is struck; a line without a route is red; a mark and a line together are red', () => {
  const t = [POST_X];
  const mit = bewerte(t, { 'a.js': "holeJson('/neu/weg')" }, ['POST /neu/weg']);
  assert.deepEqual(mit.listeMitAufrufer.map((x) => x.split(' now has')[0]), ['POST /neu/weg']);
  const text = '# head\nPOST /neu/weg # NUTZER # x\nGET /bleibt # NUTZER # y\n';
  assert.equal(U.streicheErledigte(text, ['POST /neu/weg']), '# head\nGET /bleibt # NUTZER # y\n');
  assert.equal(bewerte(t, {}, ['POST /weg/ist']).listeOhneRoute.length, 1);
  assert.equal(bewerte([U.festeZeile('POST', '/x/y', { nurAgent: 'Diagnose: the agent reads the counter, nothing else' })], {}, ['POST /x/y']).listeUndMarke.length, 1);
});

test('lists: the line format and the categories are checked', () => {
  const ok = U.parseLuecken('# c\nPOST /a/b # NUTZER # reason\nGET /c # UNKLAR # reason\n');
  assert.deepEqual([ok.zeilen.length, ok.fehler.length], [2, 0]);
  assert.equal(U.parseLuecken('POST /a/b # NUTZER\n').fehler.length, 1, 'no reason');
  assert.equal(U.parseLuecken('POST /a/b # VIELLEICHT # reason\n').fehler.length, 1, 'unknown category');
  assert.equal(U.parseLuecken('POST a/b # NUTZER # reason\n').fehler.length, 1, 'no leading slash');
  assert.equal(U.parseUnterrouten('POST /a/:x # parent\nkaputt\n').filter((z) => z.fehler).length, 1);
});

test('router table: a pattern function is read through its regex, a prefix function without one becomes a prefix row', () => {
  const eintraege = [
    { bereich: 'a', route: { methode: 'GET', pfad: '/fest', schutz: 'offen', handler: () => {} } },
    { bereich: 'a', route: { methode: 'POST', pfad: ['/l/eins', '/l/zwei'], schutz: 'fremdePost', handler: () => {}, nurAgent: 'Diagnose: the agent counts these two' } },
    { bereich: 'b', route: { methode: 'GET', pfad: (p) => /^\/dyn\/([^/.]+)\/ist$/.test(p), schutz: 'offen', handler: () => {} } },
    { bereich: 'c', route: { methode: '*', pfad: (p) => p.startsWith('/praefix/'), schutz: 'offen', handler: () => {} } },
  ];
  const t = U.tabelleAusRouter({ tabelle: () => eintraege });
  assert.deepEqual(t.map((r) => [r.name, r.art]), [['GET /fest', 'fest'], ['POST /l/eins', 'liste'], ['POST /l/zwei', 'liste'], ['GET /dyn/:x/ist', 'muster'], ['* (praefix:c)', 'praefix']]);
  assert.equal(t[1].nurAgent, 'Diagnose: the agent counts these two');
  const u = U.unterrouten(t, 'GET /praefix/:x # c\nPOST /praefix/neu # c\nGET /fest # twice\n');
  assert.equal(u.probleme.length, 2, u.probleme.join(' | '));   // no prefix accepts GET /fest, and it is a registered route of its own
  assert.ok(u.probleme.every((x) => x.includes('GET /fest')));
  assert.ok(u.probleme.some((x) => x.includes('registered route of its own')), 'a sub-route line that is a registered route of its own is out of date');
  assert.equal(U.unterrouten(t, '').probleme.length, 1, 'a prefix route without lines');
});

// ---- the real tree -----------------------------------------------------------------------------------------------------------------------

test('the page server: every route has a caller, a mark or a line (reported while SCHARF is off)', async (t) => {
  const tabelle = await U.routenTabelle();
  const uiLit = U.ladeUiLiterale();
  const l = U.luecken();
  const un = U.unterrouten(tabelle, U.unterroutenText());
  const r = U.bewerte({ tabelle, unterrouten: un.zeilen, ui: uiLit, luecken: l.zeilen });
  const doppelt = l.zeilen.map((z) => z.name).filter((n, i, a) => a.indexOf(n) !== i);

  if (r.listeMitAufrufer.length && pinsSchreiben()) {
    const text = fs.readFileSync(U.LUECKEN_DATEI, 'utf8');
    fs.writeFileSync(U.LUECKEN_DATEI, U.streicheErledigte(text, r.listeMitAufrufer.map((x) => x.split(' now has')[0])));
    r.listeMitAufrufer.length = 0;
  }
  for (const w of r.nurAgentMitAufrufer) t.diagnostic(`warning: ${w}`);
  if (r.ohne.length) {
    const kopf = `[ui-sperre] ${r.ohne.length} route(s) without a UI caller, a nurAgent mark or a line in ui_luecken.txt (${SCHARF ? 'FAILS' : 'report only, SCHARF is off'}):`;
    const ausweg = 'Ways out: build the caller in djk/ui/public (right), or mark the registration `nurAgent: \'Art: Grund\'` (only when the page really needs none), '
      + 'or put `// ui-ruft: METHOD /path` next to a composed call the search cannot see. Never add a line to ui_luecken.txt.';
    console.log([kopf, ...r.ohne.map((n) => `  ${n}`), ausweg].join('\n'));
  }
  t.diagnostic(`routes ${r.gezaehlt.routen}, with caller ${r.gezaehlt.mitAufrufer}, nurAgent ${r.gezaehlt.nurAgent}, list ${r.gezaehlt.liste}, without ${r.ohne.length}`);

  assert.deepEqual(l.fehler, [], 'ui_luecken.txt is malformed');
  assert.deepEqual(un.probleme, [], 'ui_unterrouten.txt is out of step with the router');
  assert.deepEqual(doppelt, [], 'a route twice in ui_luecken.txt');
  assert.deepEqual(r.nurAgentFalsch, [], 'a nurAgent mark is malformed: "Art: Grund", the kind one of ' + U.ARTEN.join(', ') + ', the reason at least ' + U.GRUND_MIN + ' characters');
  assert.deepEqual(r.listeUndMarke, []);
  assert.deepEqual(r.ruftOhneRoute, [], 'a ui-ruft claim names no route (renamed or removed?)');
  assert.deepEqual(r.listeOhneRoute, []);
  assert.deepEqual(r.listeMitAufrufer, [], pinText('ui_luecken.txt lists routes that have a caller now'));
  if (SCHARF) assert.deepEqual(r.ohne, [], 'routes without a UI caller, a nurAgent mark or a line in ui_luecken.txt');
});
