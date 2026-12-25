// The XY pad in the effect centre of the DJ view. KNOBS | XY PAD swaps the two FX units and COLOR for the field (the choice stays in this browser).
// The gesture itself runs in the page server (areas/xy_pad), one for every window and for the two learned controller knobs: this file only says where
// the finger is, and draws what the server reports, with a short trail in the style of the live pictures.
import { $, $$, melde, postJson } from './page_state.js';
import { neuesGeraetLernen } from './device_learn.js';
import { padFinger } from './xy_pad_finger.js';

const MITTE_SCHLUESSEL = 'djk-xy-mitte';
export const TRAIL_MS = 700;

let stand = null;             // the last GET /xy-pad
let spur = [];                // trail points {x, y, t} of the values
let finger = null;            // the pointer that lies on the field (xy_pad_finger.js)
let bild = 0;                 // rAF handle
let lernen = null;

/** What a position reads: the name of its step, else percent. */
export function padText(param, p) {
  if (!param) return '';
  const s = param.steps;
  return s ? String(s[Math.round(Math.min(1, Math.max(0, p)) * (s.length - 1))]) : `${Math.round(p * 100)} %`;
}

const feld = () => $('#xypad .xy-feld');
const param = (achse) => stand?.params.find((p) => p.key === stand[achse]);

function zeigeWerte() {
  if (!stand) return;
  const w = $('#xypad');
  for (const a of ['x', 'y']) {
    const p = param(a);
    $(`.xy-w${a}`, w).textContent = p ? `${p.label} ${padText(p, stand.pos[a])}` : '';
  }
  $('[data-xy-hold]', w).classList.toggle('an', !!stand.held);
  $('[data-xy-hold]', w).setAttribute('aria-pressed', String(!!stand.held));
  w.classList.toggle('xy-laeuft', stand.phase !== 'idle');
  male();
}

function baueWahl() {
  if (!stand) return;
  const w = $('#xypad');
  const ziele = $('.xy-ziele', w), oben = ziele.scrollTop;
  ziele.replaceChildren(...stand.targets.map((t) => {
    const b = document.createElement('button');
    b.className = 'chip'; b.textContent = t.short ?? t.id; b.title = t.label; b.dataset.xyZiel = t.id;
    b.classList.toggle('an', t.id === stand.target);
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(t.id === stand.target));
    b.addEventListener('click', () => sende({ target: t.id }));
    return b;
  }));
  ziele.scrollTop = oben;
  zeigeGewaehlt(ziele);
  $('.xy-name', w).textContent = stand.targets.find((t) => t.id === stand.target)?.label ?? '';
  for (const s of $$('[data-xy-achse]', w)) {
    const achse = s.dataset.xyAchse;
    s.replaceChildren(...stand.params.map((p) => {
      const o = document.createElement('option');
      o.value = p.key; o.textContent = p.label;
      return o;
    }));
    s.value = stand[achse];
  }
  zeigeWerte();
}

/** Many effects: the chips scroll, and the chosen one is brought into view. */
function zeigeGewaehlt(ziele) {
  const r = $('.chip.an', ziele)?.getBoundingClientRect?.(), z = ziele.getBoundingClientRect?.();
  if (r && z && (r.top < z.top || r.bottom > z.bottom)) ziele.scrollTop += r.top - z.top - (z.height - r.height) / 2;
}

async function sende(koerper) {
  let r;
  try { r = await postJson('/xy-pad', koerper); } catch (e) { melde(`XY pad: not sent (${e.message})`, true); return; }
  if (!r.ok) { melde(`XY pad: ${r.j?.fehler === 'no_effect' ? 'that channel holds no effect' : r.j?.fehler ?? `HTTP ${r.code}`}`, true); return; }
  const neu = !stand || r.j.target !== stand.target || r.j.x !== stand.x || r.j.y !== stand.y || r.j.targets.length !== stand.targets.length;
  stand = r.j;
  if (neu) baueWahl(); else zeigeWerte();
}

let holt = null;
function hole() {   // several events in a row (graphs of a project) are one read
  holt ??= setTimeout(async () => {
    holt = null;
    try { const r = await fetch('/xy-pad'); if (r.ok) { stand = await r.json(); baueWahl(); } } catch { /* the pad keeps what it shows */ }
  }, 120);
}

/** Events of the page stream (stream.js). Nothing is read while the field is not shown: it reads afresh when it opens. */
export function xyPadEreignis(a, f) {
  const w = $('#xypad');
  if (!w || w.hidden) return;
  if (a === 'lernen') { lernen?.ereignis(f); return; }
  if (a === 'graphen' || a === 'taktart' || a === 'stand') { hole(); return; }
  if (a === '/e/regler') { if (f.pfad?.endsWith('/order')) hole(); return; }   // a reordered chain: its chips are numbered by their places
  if (a === '/e/fx') { if (stand && f.einheit === Number(stand.target.slice(2)) && stand.phase === 'idle') hole(); return; }
  if (a !== 'xypad' || !stand) return;
  if (f.choice || f.target !== stand.target) { hole(); return; }
  Object.assign(stand, { pos: f.pos, phase: f.phase, held: f.held });
  if (f.phase !== 'idle' && f.phase !== 'tail') spur.push({ x: f.pos.x, y: f.pos.y, t: performance.now() });
  zeigeWerte();
}

// ---------- the field ----------
function male() {
  if (bild) return;
  bild = requestAnimationFrame(zeichne);
}
function zeichne() {
  bild = 0;
  const f = feld(), c = f && $('canvas', f);
  if (!c?.getContext || !stand || f.offsetParent === null) { spur = []; return; }
  const b = f.clientWidth, h = f.clientHeight;
  if (c.width !== b || c.height !== h) { c.width = b; c.height = h; }
  const g = c.getContext('2d'), jetzt = performance.now(), stil = getComputedStyle(f);
  const farbe = stil.getPropertyValue('--xy-farbe').trim() || '#2fd6c3', gitter = '#242730';   // the colours of the live pictures (beat_fx_picture.js)
  g.clearRect(0, 0, b, h);
  g.strokeStyle = gitter; g.lineWidth = 1;
  for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(Math.round(b * i / 4) + 0.5, 0); g.lineTo(Math.round(b * i / 4) + 0.5, h); g.moveTo(0, Math.round(h * i / 4) + 0.5); g.lineTo(b, Math.round(h * i / 4) + 0.5); g.stroke(); }
  const xp = (v) => 6 + v * (b - 12), yp = (v) => h - 6 - v * (h - 12);
  spur = spur.filter((p) => jetzt - p.t < TRAIL_MS);
  g.strokeStyle = farbe; g.lineCap = 'round';
  for (let i = 1; i < spur.length; i++) {
    const alt = (jetzt - spur[i].t) / TRAIL_MS;
    g.globalAlpha = 1 - alt; g.lineWidth = 1 + 4 * (1 - alt);
    g.beginPath(); g.moveTo(xp(spur[i - 1].x), yp(spur[i - 1].y)); g.lineTo(xp(spur[i].x), yp(spur[i].y)); g.stroke();
  }
  const an = stand.phase !== 'idle', x = xp(stand.pos.x), y = yp(stand.pos.y);
  g.globalAlpha = an ? 0.45 : 0.2; g.lineWidth = 1;
  g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.moveTo(0, y); g.lineTo(b, y); g.stroke();
  g.globalAlpha = 1; g.fillStyle = farbe;
  g.beginPath(); g.arc(x, y, an ? 7 : 4, 0, 2 * Math.PI); g.fill();
  const lies = finger?.point();
  if (lies) { g.lineWidth = 2; g.beginPath(); g.arc(xp(lies.x), yp(lies.y), 13, 0, 2 * Math.PI); g.stroke(); }
  if (spur.length) male();
}

function bindeFeld() {
  const f = feld();
  finger = padFinger({ send: sende });
  const punkt = (e) => {
    const r = f.getBoundingClientRect(), k = (v) => Math.min(1, Math.max(0, v));
    return { x: k((e.clientX - r.left - 6) / (r.width - 12)), y: k((r.bottom - 6 - e.clientY) / (r.height - 12)) };
  };
  f.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (!finger.down(e.pointerId, punkt(e))) return;   // a second finger on the field: the first one keeps the grip
    f.setPointerCapture?.(e.pointerId); male();
  });
  f.addEventListener('pointermove', (e) => { if (finger.move(e.pointerId, punkt(e))) male(); });
  for (const art of ['pointerup', 'pointercancel', 'lostpointercapture']) f.addEventListener(art, (e) => { if (finger.up(e.pointerId)) male(); });
  if (globalThis.ResizeObserver) new ResizeObserver(() => male()).observe(f);
}

// ---------- MIDI: one controller knob each for X and Y ----------
const api = async (weg, daten) => { const r = await fetch(weg, daten === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten) }); return { status: r.status, j: await r.json() }; };
function zeigeLernen() {
  const s = lernen.stand();
  for (const b of $$('#xypad [data-xy-midi]')) {
    const pfad = `modul/pad/${b.dataset.xyMidi}`;
    b.classList.toggle('wartet', s.wartet === pfad);
    b.classList.toggle('an', s.gelernt.has(pfad));
    b.title = s.wartet === pfad ? 'Turn the controller knob now (click again to cancel)'
      : s.gelernt.has(pfad) ? `A controller knob moves ${b.dataset.xyMidi.toUpperCase()} (click to learn another, right click removes it)`
        : `Click, then turn a controller knob: it moves ${b.dataset.xyMidi.toUpperCase()}`;
  }
}
function bindeMidi() {
  lernen = neuesGeraetLernen({ holeJson: api, holeGet: (w) => api(w), melde: (t, fehler) => { if (fehler) melde(t, true); }, beiStand: zeigeLernen });
  for (const b of $$('#xypad [data-xy-midi]')) {
    const pfad = `modul/pad/${b.dataset.xyMidi}`;
    b.addEventListener('click', () => lernen.lerne(pfad));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); lernen.vergiss(pfad); });
  }
}

// ---------- KNOBS | XY PAD ----------
function zeigeMitte(pad) {
  const mitte = $('#fxmitte');
  mitte.classList.toggle('xy-an', pad);
  $('#xypad').hidden = !pad;
  if (!pad) $('#xypad').classList.remove('xy-gross');
  for (const b of $$('[data-xy-zeigen]', mitte)) { const an = (b.dataset.xyZeigen === 'pad') === pad; b.classList.toggle('an', an); b.setAttribute('aria-pressed', String(an)); }
  if (pad) { hole(); void lernen.lade(); male(); }
}

export function bindeXyPad() {
  const w = $('#xypad');
  if (!w) return;
  for (const b of $$('[data-xy-zeigen]')) b.addEventListener('click', () => {
    const pad = b.dataset.xyZeigen === 'pad';
    try { localStorage.setItem(MITTE_SCHLUESSEL, pad ? 'pad' : 'knoepfe'); } catch { /* the choice holds until the reload */ }
    zeigeMitte(pad);
  });
  for (const s of $$('[data-xy-achse]', w)) s.addEventListener('change', () => sende({ [s.dataset.xyAchse]: s.value }));
  $('[data-xy-hold]', w).addEventListener('click', () => sende({ hold: !stand?.held }));
  const gross = (an) => { w.classList.toggle('xy-gross', an); male(); };
  $('[data-xy-gross]', w).addEventListener('click', () => gross(!w.classList.contains('xy-gross')));
  w.addEventListener('keydown', (e) => { if (e.key === 'Escape') gross(false); });
  bindeFeld();
  bindeMidi();
  let gewaehlt = 'knoepfe';
  try { gewaehlt = localStorage.getItem(MITTE_SCHLUESSEL) ?? gewaehlt; } catch { /* knobs */ }
  zeigeMitte(gewaehlt === 'pad');
}
