// Master field (bedien/field.css): menu, text input, textarea, checkbox and radio have ONE look. A component sizes a field with the tokens, widths and flex rules;
// it never draws its own background, border, radius or colour (the `background:` shorthand would also delete the arrow of a menu and the tick of a checkbox).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const alle = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : alle(path.join(d, e.name))) : [path.join(d, e.name)]));
const dateien = alle(PUBLIC);
const css = dateien.filter((f) => f.endsWith('.css'));
const html = dateien.filter((f) => f.endsWith('.html'));
const rel = (f) => path.relative(PUBLIC, f);

/** Flat list of { selektor, koerper } of a stylesheet (at-rule wrappers such as @media are looked through, @keyframes and @font-face skipped). */
export function regeln(text) {
  const ohne = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const aus = [];
  const lies = (s) => {
    let i = 0;
    while (i < s.length) {
      const auf = s.indexOf('{', i);
      if (auf < 0) break;
      const kopf = s.slice(i, auf).trim().replace(/^[^{}]*;/, '').trim();
      let tiefe = 1, j = auf + 1;
      while (j < s.length && tiefe) { if (s[j] === '{') tiefe++; else if (s[j] === '}') tiefe--; j++; }
      const inhalt = s.slice(auf + 1, j - 1);
      if (/^@(media|supports|layer)/.test(kopf)) lies(inhalt);
      else if (!kopf.startsWith('@')) aus.push({ selektor: kopf, koerper: inhalt });
      i = j;
    }
  };
  lies(ohne);
  return aus;
}

const TEILE = (selektor) => selektor.split(/,(?![^()]*\))/).map((t) => t.trim()).filter(Boolean);
/** The last compound of a selector names a field element: select, textarea or an input that is not a fader (range). */
export function trifftFeld(teil) {
  const letzter = teil.replace(/::?[a-z-]+(\([^)]*\))?/g, (m) => (/^:(not|is|where)\(/.test(m) ? '' : '')).split(/[\s>+~]+/).pop();
  if (!/^(select|textarea|input)(?![a-z-])/.test(letzter)) return false;
  return !/\[type=["']?range/.test(teil);
}

/** Classes that sit on a field element in the sources: <input class="x">, el('select', 'x'), createElement('input') followed by className = 'x'. `nurFeld` = never seen on another element
 *  (a class like .w-rknopf that a button shares is no field class: its button rules are none of the lint's business, the master protects the padding of a menu itself). */
export function feldKlassen(quellen) {
  const feld = new Set(), sonst = new Set(), select = new Set();
  const merke = (tag, klassen) => { for (const k of klassen.split(/\s+/).filter((x) => x && !/[${}]/.test(x))) { if (/^(select|input|textarea)$/.test(tag)) { feld.add(k); if (tag === 'select') select.add(k); } else sonst.add(k); } };
  for (const t of quellen) {
    for (const m of t.matchAll(/<([a-z0-9]+)\b[^>]*?\bclass="([^"]+)"/g)) merke(m[1], m[2]);
    for (const m of t.matchAll(/\bel\('([a-z0-9]+)',\s*'([^']+)'/g)) merke(m[1], m[2]);
    for (const m of t.matchAll(/createElement\('(input|select|textarea)'\)[^\n]*?\.className\s*=\s*'([^']+)'/g)) merke(m[1], m[2]);
  }
  return { nurFeld: new Set([...feld].filter((k) => !sonst.has(k))), select: new Set([...select].filter((k) => !sonst.has(k))) };
}
const quellen = dateien.filter((f) => /\.(js|html)$/.test(f)).map((f) => fs.readFileSync(f, 'utf8'));
const { nurFeld, select: nurSelect } = feldKlassen(quellen);
/** The last compound names a class that only fields wear. */
const trifftFeldKlasse = (teil, menge) => { const letzter = teil.replace(/::?[a-z-]+(\([^)]*\))?/g, '').split(/[\s>+~]+/).pop(); return [...letzter.matchAll(/\.([A-Za-z0-9_-]+)/g)].some((m) => menge.has(m[1])); };
const ERLAUBT = new Set(['#bpm', '.sq-folgenname']);   // the tempo display and the inline name of a sequence look like labels until hovered
const VERBOTEN = /(^|;)\s*(background|background-color|background-image|border|border-radius|color)\s*:/;

test('field.css: the master exists and defines the tokens and every field type', () => {
  const t = fs.readFileSync(path.join(PUBLIC, 'bedien', 'field.css'), 'utf8');
  for (const v of ['--feld-grund', '--feld-rand', '--feld-fokus', '--feld-radius', '--feld-hoehe', '--feld-schrift', '--feld-pad-x', '--feld-pfeil', '--feld-haken', '--feld-gesperrt-deckkraft']) assert.ok(t.includes(v + ':'), v);
  for (const s of ['select', 'textarea', 'input[type="text"]', 'input[type="number"]', 'input[type="search"]', 'input[type="checkbox"]', 'input[type="radio"]', ':focus-visible', ':disabled']) assert.ok(t.includes(s), s);
  assert.match(t, /:where\(select, textarea, input:not\(\[type\]\)/, 'the base rule has zero specificity');
});

test('every page that loads bedien.css loads field.css after it', () => {
  for (const f of html) {
    const t = fs.readFileSync(f, 'utf8');
    if (!/bedien\/bedien\.css/.test(t)) continue;
    assert.match(t, /bedien\/feld\.css/, rel(f));
    assert.ok(t.indexOf('bedien/bedien.css') < t.indexOf('bedien/field.css'), `${rel(f)}: field.css after bedien.css`);
  }
});

test('the standalone pages with fields take the master field (settings, CDJ, broadcast, wave editor)', () => {
  // spektral.html is left out on purpose: its own light and dark palette uses other variable names (--rand, --acc), the master would not follow it.
  for (const f of ['einstellungen/index.html', 'cdj/index.html', 'sendung/index.html', 'wave-editor/index.html']) {
    const t = fs.readFileSync(path.join(PUBLIC, f), 'utf8');
    assert.match(t, /bedien\/feld\.css/, f);
  }
  for (const f of ['einstellungen/index.html', 'cdj/index.html', 'sendung/index.html']) {
    const t = fs.readFileSync(path.join(PUBLIC, f), 'utf8');
    assert.match(t, /bedien\/bedien\.css/, f);
    assert.match(t, /bedien\/taste\.css/, f);
  }
});

test('no component draws its own field: background, border, radius and colour of select, input and textarea come from field.css only', () => {
  const funde = [];
  for (const f of css) {
    if (/bedien[\\/]feld\.css$/.test(f) || /wave-editor[\\/]spektral\.css$/.test(f)) continue;   // spektral: see above
    for (const { selektor, koerper } of regeln(fs.readFileSync(f, 'utf8'))) {
      if (!VERBOTEN.test(koerper)) continue;
      for (const teil of TEILE(selektor)) if (trifftFeld(teil) && !ERLAUBT.has(teil)) funde.push(`${rel(f)}: ${teil} { ${koerper.trim().slice(0, 80)} }`);
    }
  }
  assert.deepEqual(funde, []);
});

test('no field class draws its own field either: .strom-plus, .reg-ziel, .w-schnitt-pause and every class that only an input, a menu or a textarea wears', () => {
  const funde = [];
  for (const f of css) {
    if (/bedien[\\/]feld\.css$/.test(f) || /wave-editor[\\/]spektral\.css$/.test(f)) continue;
    for (const { selektor, koerper } of regeln(fs.readFileSync(f, 'utf8'))) {
      for (const teil of TEILE(selektor)) {
        if (trifftFeldKlasse(teil, nurFeld) && !ERLAUBT.has(teil) && VERBOTEN.test(koerper)) funde.push(`${rel(f)}: ${teil} { ${koerper.trim().slice(0, 80)} }`);
        if ((trifftFeldKlasse(teil, nurSelect) || /(^|[\s>+~])select(?![a-z-])[^\s>+~]*$/.test(teil.replace(/::?[a-z-]+(\([^)]*\))?/g, ''))) && /(^|;)\s*padding(-left|-right|-inline[a-z-]*)?\s*:/.test(koerper)) funde.push(`${rel(f)}: ${teil} sets the padding of a menu (the room of the arrow is the master's): ${koerper.trim().slice(0, 60)}`);
      }
    }
  }
  assert.deepEqual(funde, []);
});

test('feldKlassen() finds the classes of fields in templates, el() calls and createElement lines', () => {
  const { nurFeld: n, select: s } = feldKlassen([`<select class="a b" data-x><input class="c ">\n<button class="a2"><button class="w-rknopf"><select class="w-rknopf">`, `const x = el('input', 'd'); const y = el('select', 'e f');\nconst i = document.createElement('input'); i.className = 'g'; el('span', 'h')`]);
  assert.deepEqual([...n].sort(), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  assert.deepEqual([...s].sort(), ['a', 'b', 'e', 'f']);
});

test('the menu keeps room for its arrow whatever a class pads: the master sets the padding of a select with !important', () => {
  const t = fs.readFileSync(path.join(PUBLIC, 'bedien', 'field.css'), 'utf8');
  assert.match(t, /\nselect \{ padding-left: var\(--feld-pad-x\) !important; padding-right: calc\(var\(--feld-pad-x\) \+ var\(--feld-pfeil-platz\)\) !important; \}/);
  assert.match(t, /padding: 0 min\(var\(--feld-pad-x\), var\(--feld-eingabe-pad-x\)\)/, 'an input never pads wider than --feld-eingabe-pad-x (ch widths keep their room)');
});

test('regeln() and trifftFeld() read selectors correctly', () => {
  assert.equal(regeln('@media (x) { a { b: c; } }\n@keyframes k { 50% { opacity: 1; } }\nd, e { f: g; }').map((r) => r.selektor).join('|'), 'a|d, e');
  assert.ok(trifftFeld('.p-detail select') && trifftFeld('.a input[type="number"]') && trifftFeld('.a input:disabled') && trifftFeld('textarea'));
  assert.ok(!trifftFeld('.a input[type=range]') && !trifftFeld('.p-detail button') && !trifftFeld('.selectbox') && !trifftFeld('.a .input-zeile'));
});

test('the menu arrow and the checkbox tick are background images: no field rule outside field.css sets a background shorthand (checked above); the master sets them', () => {
  const t = fs.readFileSync(path.join(PUBLIC, 'bedien', 'field.css'), 'utf8');
  assert.match(t, /:where\(select\) \{[^}]*background-image: var\(--feld-pfeil\)/);
  assert.match(t, /input\[type="checkbox"\]:checked\) \{[^}]*var\(--feld-haken\)/);
});

test('the instrument picker button is a member of the field family: its look is only in field.css, no other sheet draws it', () => {
  const m = fs.readFileSync(path.join(PUBLIC, 'bedien', 'field.css'), 'utf8');
  assert.match(m, /button\.graphwahl-knopf \{[^}]*background: var\(--feld-grund\)[^}]*border-radius: var\(--feld-radius\)/);
  for (const f of css.filter((x) => rel(x) !== path.join('bedien', 'field.css'))) {
    for (const r of regeln(fs.readFileSync(f, 'utf8'))) {
      if (!/graphwahl-knopf/.test(r.selektor) || /\.(gw-name|gw-pfeil)/.test(r.selektor)) continue;
      assert.doesNotMatch(r.koerper, /(^|;|\s)(background(-color)?|border(-color|-radius)?|color|padding)\s*:/, `${rel(f)}: ${r.selektor} draws its own look`);
    }
  }
});
