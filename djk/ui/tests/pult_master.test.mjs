// DJ desk and header on the masters (bedien/key.css, bedien/chip.css): header keys, place type, K keys, FX keys and COLOR chips, REC lengths, pads, LOAD A..D.
// Static pins on the markup and the rules: Chrome shows the look, here the classes that carry it are fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installiere, serialisiere } from './helpers/pages_mock.mjs';
import { typenVon } from '../public/slots.js';
import { pultPlaceNumbers, pultFixedPlaces } from '../public/pult.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');
const html = lies('index.html'), css = lies('style.css'), taste = lies('bedien/key.css');
installiere({ html });   // the stand-in page: the places, strips and heads the page builds from the pult table
const tag = (id) => { const m = html.match(new RegExp(`<(?:button|a)[^>]*id="${id}"[^>]*>`)); assert.ok(m, id); return m[0]; };
const klassen = (t) => (t.match(/class="([^"]*)"/)?.[1] ?? '').split(/\s+/);

test('the header keys are master keys; REC MIX is the record role, Stop Cypher the danger role in its colour', () => {
  for (const id of ['browser-knopf', 'mitschnitt-knopf', 'mitschnitt-projekt-knopf', 'sendung-knopf', 'einstellungen-knopf', 'cdj-knopf', 'kopplung-knopf', 'snap-knopf', 'phones-knopf', 't-annehmen', 't-verwerfen', 't-stopp', 't-freigabe', 't-agentlog']) {
    assert.ok(klassen(tag(id)).includes('tb'), `${id} is a .tb`);
  }
  assert.ok(klassen(tag('mitschnitt-knopf')).includes('tb-rec'));
  assert.ok(klassen(tag('t-annehmen')).includes('tb-bestaetigen'));
  assert.ok(['tb-gefahr', 'tb-bereich'].every((k) => klassen(tag('t-stopp')).includes(k)));
  assert.doesNotMatch(html, /taste-c/);
  assert.doesNotMatch(css, /\.taste-c/);
  assert.match(taste, /a\.tb \{[^}]*text-decoration: none/);
});

test('the type of a place is a master chip group in the colour of its place', () => {
  // U2: the heads are built from the pult table (page_build.js): one choice per head, the keys are master chips, the colour of the head is the place colour of the table
  assert.doesNotMatch(html, /platzwahl/);
  // a place of a fixed kind (the loop player's) shows no choice
  assert.equal(document.querySelectorAll('.platzwahl.chip-gruppe').length, pultPlaceNumbers.length - pultFixedPlaces.length);
  const knoepfe = document.querySelectorAll('[data-platz-typ]');
  assert.equal(knoepfe.length, pultPlaceNumbers.reduce((s, n) => s + typenVon(n).length, 0));   // loops is the loop player's place, a module place has no player types
  assert.ok(knoepfe.every((k) => k.classList.contains('chip')));
  assert.doesNotMatch(css, /\.platzkopf\[data-platz-kopf="\d"\] \{ --farbe/);
  assert.match(lies('page_build.js'), /kopf\.style\.setProperty\('--farbe', platzFarbe\(SEITE, platz\)\)/);
  assert.doesNotMatch(css, /\.platzwahl button\b[^{]*\{[^}]*(background|color):/);
  const gesperrt = css.match(/\.platzwahl \.chip:disabled:not\(\.an\) \{ opacity: ([\d.]+)/);
  assert.ok(gesperrt && Number(gesperrt[1]) >= 0.5, 'a locked type stays legible');
});

test('the K keys are master keys, the strips give them only a size', () => {
  const k = html.match(/<button class="kill schalter[^"]*"/g) ?? [];
  assert.equal(k.length, 3);
  assert.ok(k.every((t) => t.includes('tb tb-mute')));
  assert.doesNotMatch(css, /\.kill\.an \{/);
});

test('the FX keys and COLOR types are master keys and chips; the colours are --farbe of their unit', () => {
  assert.ok(klassen(tag('fx-routing')).includes('tb'));
  assert.equal((html.match(/<button data-fx-art class="tb tb-klein"/g) ?? []).length, 2);
  const arten = html.match(/<button data-colorart="\d" [^>]*>/g) ?? [];
  assert.equal(arten.length, 6);
  assert.ok(arten.every((t) => klassen(t).includes('chip')));
  assert.match(css, /\.fxeinheit\.colorfx \{ --farbe: var\(--warn\); \}/);   // two classes: bedien.css sets --farbe on .fxeinheit and loads later
  assert.doesNotMatch(css, /\.colorfx \[data-colorart\]\.an \{/);
  assert.doesNotMatch(css, /\[data-fx-routing\]\.an \{/);
});

test('the REC lengths are master chips, REC the record key', () => {
  assert.match(html, /<div class="reclaenge chip-gruppe"/);
  const l = html.match(/<button data-recbeats="\d+"[^>]*>/g) ?? [];
  assert.equal(l.length, 6);
  assert.ok(l.every((t) => klassen(t).includes('chip') && klassen(t).includes('chip-klein')));
  assert.ok(klassen(tag('rec-knopf')).includes('tb-rec'));
  assert.match(lies('loop_rec_view.js'), /k\.className = 'chip chip-klein'/);
  assert.doesNotMatch(css, /\.reclaenge button\.an \{/);
});

test('pads, EXPORT and LOAD A..D are master keys; LOAD takes the colour of its place: A teal, B orange, C pink, D blue', () => {
  assert.match(lies('deck_griffe.js'), /p\.className = 'tb tb-klein pad leer'/);
  assert.match(lies('deck_griffe.js'), /p\.className = `tb tb-klein pad \$\{/);
  assert.match(lies('live_view.js'), /className = 'exportknopf tb tb-klein'/);
  assert.match(lies('page_state.js'), /klasseLaden = \(n\) => pultPlaceIds\[pultContainerPlayer\.indexOf\(n\)\]\?\.toLowerCase\(\)/);   // the class is the letter of the player's place in lower case: a, b, c, d (one_source_page_tables.test.mjs pins the values)
  for (const d of ['library_view.js', 'deck_view.js']) assert.match(lies(d), /`laden tb tb-klein tb-bereich \$\{klasseLaden\(n\)\}`/);
  assert.doesNotMatch(css, /\.laden\.a \{/);   // U2: the colour of LOAD A..D is set inline from the pult table (ladeFarbe in page_state.js)
  for (const d of ['library_view.js', 'deck_view.js']) assert.match(lies(d), /style\.setProperty\('--farbe', ladeFarbe\(n\)\)/);
  assert.doesNotMatch(css, /\.laden\.d3/);
  assert.doesNotMatch(css, /\.pad\.(shot|loop) \{ background: #/);
});

// What the static pins above cannot see: the cascade and the width. Real Chrome, the real sheets and the real markup of index.html without its scripts.
const CHROME = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } });
function messen(breite) {
  // the places of the page are built by script: the stand-in builds the heads, each head gets a whole grid row here (the probe runs no scripts: no side columns, and the width of a cell would decide). The width of the chip group is the pin;
  // the real page at 1366 px shows head 1 31 px too narrow for MINI and the chips, before U2 as well (measured on the page of the base commit)
  let seite = html.replace('</main>', `${document.querySelectorAll('.platzkopf').map((k) => serialisiere(k).replace('<div ', '<div style="grid-column: 1 / -1" ')).join('')}</main>`);
  seite = seite.replace(/<script\b[\s\S]*?<\/script>/g, '').replace('<head>', `<head><base href="file://${PUBLIC}/"><style>*, *::before, *::after { transition: none !important; animation: none !important; }</style>`);
  const probe = `<script>
let aus = {}; try { const z = (e) => e.getBoundingClientRect(), cs = (e) => getComputedStyle(e);
const cfx = document.querySelector('#colorfx'), chip = cfx.querySelector('.chip');
const probeKnopf = document.createElement('div'); probeKnopf.style.color = 'var(--warn)'; document.body.append(probeKnopf);
chip.classList.add('an');
aus.warn = cs(probeKnopf).color; aus.cfxFarbe = cs(cfx).getPropertyValue('--farbe').trim(); aus.chipAn = cs(chip).backgroundColor;
aus.iw = innerWidth;
aus.platz = [...document.querySelectorAll('.platzwahl')].map((w) => { const k = w.closest('.platzkopf'); return { rechts: z(w).right - z(k).right, breite: z(w).width, sw: k.scrollWidth - k.clientWidth }; });
const kill = document.querySelector('#zug-vorlage').content.querySelector('.kill').cloneNode(true); document.body.append(kill); aus.killText = cs(kill).color; aus.killDim = (() => { probeKnopf.style.color = 'var(--dim)'; return cs(probeKnopf).color; })();
} catch (f) { aus = { fehler: String(f) }; }
const pre = document.createElement('pre'); pre.id = 'out'; pre.textContent = JSON.stringify(aus); document.body.append(pre);
</script>`;
  const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pult-master-')), 'probe.html');
  fs.writeFileSync(datei, seite.replace('</body>', probe + '</body>'));
  const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files', `--window-size=${breite},900`, '--virtual-time-budget=3000', '--dump-dom', 'file://' + datei],
    { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).toString();
  fs.rmSync(path.dirname(datei), { recursive: true, force: true });
  return JSON.parse(dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

test('in a real Chrome: the active COLOR type is filled in warning orange, not in the master light of .fxeinheit', { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
  const w = messen(1920);
  assert.notEqual(w.chipAn, 'rgba(0, 0, 0, 0)');
  assert.equal(w.chipAn, w.warn, `the active chip is ${w.chipAn}, orange is ${w.warn} (--farbe of #colorfx = ${w.cfxFarbe})`);
});

test('in a real Chrome at 1366 px: the type chips stay inside the place head, K keys rest in the dim text colour', { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
  const w = messen(1366);
  assert.equal(w.fehler, undefined, w.fehler);
  assert.equal(w.platz.length, pultPlaceNumbers.length - pultFixedPlaces.length);
  for (const p of w.platz) {
    assert.ok(p.rechts <= 0.5, `the type chips overhang the place head by ${p.rechts} px`);
    assert.ok(p.sw <= 0.5, `the place head scrolls by ${p.sw} px`);
    assert.ok(p.breite <= 370, `the type chips are ${p.breite} px wide (they were 366 px before the masters)`);
  }
  assert.equal(w.killText, w.killDim);
});

test('the view switch, the bottom-panel tabs and the export lengths are master chips, no component look of their own', () => {
  const gruppe = (klasse) => { const m = html.match(new RegExp(`<div class="${klasse}[^"]*"[^>]*>([\\s\\S]*?)</div>`)); assert.ok(m, klasse); return m; };
  const ansicht = gruppe('ansicht chip-gruppe');
  assert.ok((ansicht[1].match(/<button [^>]*>/g) ?? []).length >= 5);
  assert.ok((ansicht[1].match(/<button [^>]*>/g) ?? []).every((b) => klassen(b).includes('chip')));
  const bereich = gruppe('bereich chip-gruppe chip-reiter');
  const reiter = bereich[1].match(/<button [^>]*>/g) ?? [];
  assert.equal(reiter.length, 5);
  assert.ok(reiter.every((b) => klassen(b).includes('chip') && klassen(b).includes('chip-tab')));
  assert.doesNotMatch(css, /^\.(ansicht|bereich) button[^{]*\{/m);
  assert.doesNotMatch(css, /\.ld-laengen button|\.rec-menu button[^{]*\{[^}]*(background|color):/);
  assert.match(lies('record_lengths.js'), /el\('button', 'tb tb-klein'/, 'the length keys are master keys');
  for (const id of ['bpm-minus', 'bpm-plus', 'schublade', 'gross']) assert.ok(klassen(tag(id)).includes('tb'), `${id} is a .tb`);
  assert.doesNotMatch(css, /\.feld\.tempo button:not\(\.tb\)/);
});
