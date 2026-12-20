// DJ desk and header on the masters (bedien/key.css, bedien/chip.css): header keys, place type, K keys, FX keys and COLOR chips, REC lengths, pads, LOAD A..D.
// Static pins on the markup and the rules: Chrome shows the look, here the classes that carry it are fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');
const html = lies('index.html'), css = lies('style.css'), taste = lies('bedien/key.css');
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
  assert.equal((html.match(/class="platzwahl chip-gruppe"/g) ?? []).length, 4);
  const knoepfe = html.match(/<button data-platz-typ="\w+"[^>]*>/g) ?? [];
  assert.equal(knoepfe.length, 28);
  assert.ok(knoepfe.every((k) => klassen(k).includes('chip')));
  for (const [nr, f] of [[1, '--a'], [2, '--b'], [3, '--l1'], [4, '--l2']]) assert.match(css, new RegExp(`\\.platzkopf\\[data-platz-kopf="${nr}"\\] \\{ --farbe: var\\(${f}\\); \\}`));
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
  assert.match(lies('page_state.js'), /KLASSE_LADEN = \{ 1: 'a', 2: 'b', 3: 'c', 4: 'd' \}/);
  for (const d of ['library_view.js', 'deck_view.js']) assert.match(lies(d), /`laden tb tb-klein tb-bereich \$\{klasseLaden\(n\)\}`/);
  assert.match(css, /\.laden\.a \{ --farbe: var\(--a\); \} \.laden\.b \{ --farbe: var\(--b\); \} \.laden\.c \{ --farbe: var\(--l1\); \} \.laden\.d \{ --farbe: var\(--l2\); \}/);
  assert.doesNotMatch(css, /\.laden\.d3/);
  assert.doesNotMatch(css, /\.pad\.(shot|loop) \{ background: #/);
});

// What the static pins above cannot see: the cascade and the width. Real Chrome, the real sheets and the real markup of index.html without its scripts.
const CHROME = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } });
function messen(breite) {
  const seite = html.replace(/<script\b[\s\S]*?<\/script>/g, '').replace('<head>', `<head><base href="file://${PUBLIC}/"><style>*, *::before, *::after { transition: none !important; animation: none !important; }</style>`);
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
  assert.equal(w.platz.length, 4);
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
  assert.doesNotMatch(css, /\.kxlaengen button/);
  assert.match(lies('channel_export_view.js'), /createElement\('button'\);\s*k\.className = 'chip chip-klein'/);
  for (const id of ['bpm-minus', 'bpm-plus', 'schublade', 'gross']) assert.ok(klassen(tag(id)).includes('tb'), `${id} is a .tb`);
  assert.doesNotMatch(css, /\.feld\.tempo button:not\(\.tb\)/);
});
