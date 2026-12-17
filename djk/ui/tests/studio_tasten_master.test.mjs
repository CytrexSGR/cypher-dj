// STUDIO (workbench) and TRACKER bar: keys are the key master (bedien/key.css, `.tb`), choices and switches are the chip master (bedien/chip.css).
// The five workbench key classes are hooks only: they place a key, they never colour or shape it. Static test (reads the files, no instance).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const pub = new URL('../public/', import.meta.url);
const lies = (p) => readFileSync(new URL(p, pub), 'utf8');
const dateien = (ordner, ende) => readdirSync(new URL(ordner, pub)).filter((f) => f.endsWith(ende)).map((f) => `${ordner}${f}`);

const KLASSEN = ['w-effekt-knopf', 'w-smp-knopf', 'w-ins-knopf', 'w-schnitt-knopf', 'w-karte-knopf', 'w-knopf', 'w-spurneu', 'w-laenge'];
const LOOK = /(^|[;{\s])(background(-color)?|border(-color|-radius|-style)?|color|font-size|font-weight|letter-spacing|text-transform)\s*:/;

// the rules of a stylesheet: [selector, body]
const regeln = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);

test('the workbench key classes carry no look in the stylesheets of the workbench', () => {
  const fehler = [];
  for (const f of dateien('werkbank/', '.css')) {
    for (const [wahl, rumpf] of regeln(lies(f))) {
      for (const k of KLASSEN) {
        // a selector that names the key class as its own subject (not a descendant like `.w-spurrechts .meter`)
        const letzter = wahl.split(',').map((s) => s.trim().split(/\s+/).pop());
        if (letzter.some((s) => s.includes(`.${k}`)) && !/\.w-drop/.test(wahl) && LOOK.test(rumpf)) fehler.push(`${f}: ${wahl} { ${rumpf.trim()} }`);
      }
    }
  }
  assert.deepEqual(fehler, []);
});

test('every place that builds a workbench key class sets .tb', () => {
  const fehler = [];
  for (const f of dateien('werkbank/', '.js')) {
    const q = lies(f);
    for (const k of ['w-effekt-knopf', 'w-smp-knopf', 'w-ins-knopf', 'w-schnitt-knopf', 'w-karte-knopf', 'w-spurneu', 'w-knopf']) {
      for (const m of q.matchAll(new RegExp(`['"\`]([^'"\`]*\\b${k}\\b[^'"\`]*)['"\`]`, 'g'))) {
        const s = m[1];
        if (/\[|data-w=|\.w-|querySelector|:not/.test(s) && !/^[\w\s-]+$/.test(s)) continue;   // selectors, not class lists
        if (!/(^|\s)tb(\s|$)/.test(s)) fehler.push(`${f}: ${s}`);
      }
    }
  }
  assert.deepEqual(fehler, []);
});

test('the top bar keys (UNDO, REDO, export, analyse, shelf) are keys of the master', () => {
  assert.match(lies('werkbank/kopf.js'), /data-w="undo" class="tb"/);
  assert.match(lies('werkbank/kopf.js'), /data-w="redo" class="tb"/);
  for (const [f, s] of [['export.js', "'w-export tb'"], ['analysis.js', "'w-export tb w-analyse-auf'"], ['sound_runde.js', "'w-export tb w-runde-auf'"],
    ['mix_runde.js', "'w-export tb w-mix-auf'"], ['zu_seq.js', "'w-export tb w-zu-seq'"], ['regal.js', "'w-regal-auf tb'"]]) {
    assert.ok(lies(`werkbank/${f}`).includes(s), `${f} ${s}`);
  }
});

test('the LENGTH choice is a group of chips; the active one takes the colour of the area (no own rule)', () => {
  const k = lies('werkbank/kopf.js');
  assert.match(k, /class="chip-gruppe w-laengen" role="group"/);
  assert.match(k, /class="chip w-laenge"/);
  assert.doesNotMatch(lies('werkbank/kopf.css'), /w-laenge\.an|--d3/);
});

test('the track row keys: no non-master branch is left (M, S, delete are .tb, the new-track key too)', () => {
  const css = lies('werkbank/tracks.css');
  assert.doesNotMatch(css, /w-knopf:not\(\.tb\)/);
  assert.doesNotMatch(css, /var\(--warn\)[^\n]*w-knopf|w-knopf[^\n]*var\(--warn\)/);
  assert.match(lies('werkbank/tracks.js'), /`w-knopf tb tb-klein tb-\$\{rolle\}`|w-knopf tb tb-klein/);
});

test('TRACKER bar: keys are .tb with the function colour, the column switches are switch chips', () => {
  const k = lies('tracker/kopf.js');
  assert.match(k, /art === 'schalter' \? 't-knopf chip chip-schalter' : 't-knopf tb'/);
  assert.match(k, /knopf\(`sp-\$\{u\}`, text, titel, \{ art: 'schalter' \}\)/);
  assert.match(k, /t-gruppe chip-gruppe/);
  assert.doesNotMatch(lies('tracker/tracker.css'), /t-knopf\.an/);
  assert.match(lies('tracker/neu.js'), /'t-knopf tb'/);
  assert.match(lies('tracker/import.js'), /'t-knopf tb'/);
});

test('the dock stylesheet does not overrule the key master on a .tb key (SAVE AS / DELETE on the shelf cards)', () => {
  const fehler = [];
  for (const f of dateien('dock/', '.css')) {
    for (const [wahl, rumpf] of regeln(lies(f))) {
      if (!LOOK.test(rumpf)) continue;
      for (const s of wahl.split(',').map((x) => x.trim())) {
        const teile = s.split(/\s+/);
        const letzter = teile[teile.length - 1];
        if (/\.w-karte-knopf|\.w-effekt-knopf/.test(letzter) && !/:not\(\.tb\)/.test(letzter)) fehler.push(`${f}: ${s}`);
      }
    }
  }
  assert.deepEqual(fehler, []);
  assert.match(lies('werkbank/regal.js'), /'w-karte-knopf tb tb-klein tb-gefahr', MODUL_TEXT\.weg/);   // DELETE is the danger key of the master
});

test('the window keys of the dock (ON/OFF, native, List, move, close) are .tb; a toggle lights with .an and says aria-pressed', () => {
  const q = lies('dock/window.js');
  assert.doesNotMatch(q, /knopf\('w-effekt-knopf', /);
  assert.equal([...q.matchAll(/knopf\('w-effekt-knopf tb', /g)].length, 8);
  assert.match(q, /const druck = \(b, ist\) => \{ b\.setAttribute\('aria-pressed', String\(ist\)\); b\.classList\.toggle\('an', ist\); \};/);
  assert.match(q, /druck\(an, ist\)/);
  assert.match(q, /druck\(nativ, /);
  assert.match(q, /druck\(schalter, zeigtListe\)/);
  assert.equal([...q.matchAll(/setAttribute\('aria-pressed'/g)].length, 1, 'only druck() sets aria-pressed');
});
