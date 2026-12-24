// The SAMPLE bar of the TAKT face: the sound of the selected track with the arrows (previous and next of the same folder, kit role or cut, also
// while the pattern runs), its waveform with a draggable start and end (the sound is cut again from its source), LOAD KIT and, after a load from
// here, UNDO LOAD. Drops land on a track row, an overview row, the step keys or the bar (bindeKlangAblage). All of it is POST /maschine/klang and
// /maschine/kit (areas/live/machine_sound_route.ts); the waveform is read once per sound.
// baueKlangLeiste({ platz, nr(), graph(), sende(pfad, daten), melde?, holen?, waehleOrdner? }) -> { knoten, zeichne(), lade(spur, felder), schliesse() }
import { el } from '../page_state.js';
import { waehleOrdner } from '../browser/ordner_dialog.js';
import { istKlang, leseKlang, klangZiehbar } from './sound_drag.js';

const BREITE = 400, HOEHE = 48, GRIFF = 'ew-resize';
export const istTakt = (graph) => graph === 'takt-stimme' || /^tk-/.test(graph ?? '');
let kitsHol = null;   // the factory kits, read once per page load
/** For tests: forget the cached kit list. */
export function vergissKits() { kitsHol = null; }

export function baueKlangLeiste(opt) {
  const holen = opt.holen ?? ((pfad) => fetch(pfad));
  let zu = false, schluessel = null, sample = null, zug = null, zurueck = null;
  const knoten = el('div', 'tg-klang');
  const wort = el('span', 'tg-klang-wort', 'SAMPLE');
  const taste = (text, titel, fn) => { const b = el('button', 'tb tb-klein', text); b.setAttribute('type', 'button'); b.title = titel; b.addEventListener('click', fn); return b; };
  const vor = taste('◀', 'Previous sound of the same folder or kit', () => sende('/maschine/klang', { step: -1 }));
  const nach = taste('▶', 'Next sound of the same folder or kit', () => sende('/maschine/klang', { step: 1 }));
  const name = el('span', 'tg-klang-name', '');
  klangZiehbar(name, () => (sample ? { from: opt.nr() } : null));   // drag the name onto another track: it plays the same sound
  const welle = el('canvas', 'tg-klang-welle');
  welle.width = BREITE; welle.height = HOEHE;
  welle.title = 'Drag the start or the end: the sound is cut again from its source';
  const kit = el('select', 'tg-klang-kit'); kit.title = 'Fill the sixteen tracks from a kit or from a folder of drum sounds';
  const zurueckTaste = taste('UNDO LOAD', 'Take back the sound or kit that was just loaded', () => {
    const rev = zurueck; zurueck = null; zurueckTaste.hidden = true;
    opt.sende('/proj/undo', { rev });
  });
  zurueckTaste.hidden = true;
  knoten.append(wort, vor, name, nach, welle, kit, zurueckTaste);

  // every load: POST, then offer to take it back (only while nothing else changed the project: the undo names the revision)
  function sende(pfad, daten) {
    return Promise.resolve(opt.sende(pfad, pfad === '/maschine/kit' ? { platz: opt.platz, ...daten } : { platz: opt.platz, spur: opt.nr(), ...daten })).then((r) => {
      if (zu || !r?.ok) return r;
      // a load that changed nothing has nothing to take back (the undo would take the edit before it), and an older offer goes once the project moved on
      const rev = r.j?.rev ?? null;
      if (r.j?.changed !== false) zurueck = rev; else if (zurueck !== rev) zurueck = null;
      zurueckTaste.hidden = zurueck === null;
      if (r.j?.note) opt.melde?.(r.j.note);
      const fehlt = r.j?.missing?.length ? `No sound for ${r.j.missing.join(', ')}: those tracks keep theirs` : '';
      if (fehlt) opt.melde?.(fehlt);
      return r;
    });
  }

  const option = (wert, text) => { const o = el('option', '', text); o.setAttribute('value', wert); return o; };
  function zeichneKits(kits) { kit.replaceChildren(option('', 'LOAD KIT'), ...kits.map((k) => option(`kit:${k.slug}`, k.name)), option('ordner', 'DRUM FOLDER…')); kit.value = ''; }
  zeichneKits([]);
  kitsHol ??= Promise.resolve(holen('/maschine/kits')).then((r) => (r.ok ? r.json() : null)).then((j) => j?.kits ?? null).catch(() => null);
  kitsHol.then((kits) => { if (!kits) kitsHol = null; else if (!zu) zeichneKits(kits); });
  kit.addEventListener('change', async () => {
    const w = kit.value; kit.value = '';
    if (w.startsWith('kit:')) sende('/maschine/kit', { kit: w.slice(4) });
    else if (w === 'ordner') {
      const host = { holeGet: async (p) => { const r = await holen(p); return { status: r.status, j: await r.json().catch(() => null) }; } };
      const folder = await (opt.waehleOrdner ?? waehleOrdner)({ titel: 'Choose a folder of drum sounds', host });
      if (folder && !zu) sende('/maschine/kit', { folder });
    }
  });

  // ---------- the waveform ----------
  function male() {
    const g = welle.getContext?.('2d');
    if (!g) return;
    g.clearRect(0, 0, BREITE, HOEHE);
    if (!sample?.peaks?.length) return;
    const farbe = globalThis.getComputedStyle?.(knoten).getPropertyValue('--farbe').trim() || '#e5484d';
    const von = (zug?.kante === 'start' ? zug.wert : sample.start) * BREITE, bis = (zug?.kante === 'end' ? zug.wert : sample.end) * BREITE;
    const schritt = BREITE / sample.peaks.length;
    g.fillStyle = farbe;
    sample.peaks.forEach((p, i) => {
      const x = i * schritt, h = Math.max(1, p * (HOEHE - 2));
      g.globalAlpha = x >= von && x < bis ? 1 : 0.25;
      g.fillRect(x, (HOEHE - h) / 2, Math.max(1, schritt), h);
    });
    g.globalAlpha = 1;
    g.fillStyle = '#fff';
    for (const x of [von, bis]) { const k = Math.min(BREITE - 2, Math.max(0, x - 1)); g.fillRect(k, 0, 2, HOEHE); g.fillRect(Math.min(BREITE - 7, Math.max(0, x - 3)), 0, 7, 6); }
  }
  const stelle = (e) => Math.min(1, Math.max(0, (e.offsetX ?? 0) / (welle.clientWidth || BREITE)));
  welle.style.cursor = GRIFF;
  welle.addEventListener('pointerdown', (e) => {
    if (e.button || !sample) return;
    const x = stelle(e), kante = Math.abs(x - sample.start) <= Math.abs(x - sample.end) ? 'start' : 'end';
    zug = { kante, wert: x, ab: schluessel };
    try { welle.setPointerCapture?.(e.pointerId); } catch { /* no capture: pointerup on the canvas still ends it */ }
    male();
  });
  welle.addEventListener('pointermove', (e) => {
    if (!zug || !sample) return;
    const x = stelle(e);
    zug.wert = zug.kante === 'start' ? Math.min(x, sample.end - 0.001) : Math.max(x, sample.start + 0.001);
    male();
  });
  welle.addEventListener('pointerup', () => {
    const z = zug; zug = null;
    if (!z || !sample || z.ab !== schluessel) { male(); return; }
    const wert = Math.round(Math.min(1, Math.max(0, z.wert)) * 1000) / 1000;
    if (Math.abs(wert - sample[z.kante]) < 0.002) { male(); return; }
    sample = { ...sample, [z.kante]: wert };
    male();
    sende('/maschine/klang', { [z.kante]: wert }).then((r) => {
      // refused or not taken: the handles showed something that did not happen, so the sound is read again
      if (!zu && (!r?.ok || r.j?.changed === false)) { schluessel = null; zeichne(); }
    });
  });
  welle.addEventListener('pointercancel', () => { zug = null; male(); });

  // ---------- reading ----------
  function zeigeName(graph) {
    const t = sample?.name ?? (graph === 'takt-stimme' ? 'noise (no sample)' : '…');
    name.textContent = t;
    name.title = sample ? `${sample.name} · ${sample.source}${sample.step ? ` · ${sample.step.index} of ${sample.step.count}` : ''} · drag onto another track to copy it` : t;
  }
  async function lies(k, graph) {
    try {
      const r = await holen(`/maschine/klang?platz=${opt.platz}&spur=${opt.nr()}`);
      if (!r.ok) return;
      const j = await r.json();
      if (zu || schluessel !== k || j.graph !== graph) return;   // another track or sound meanwhile
      sample = j.sample;
      zeigeName(graph); male();
    } catch { if (schluessel === k) schluessel = null; }   // the page server is gone: ask again at the next draw
  }
  function zeichne() {
    if (zu) return;
    const graph = opt.graph();
    knoten.hidden = !istTakt(graph);
    if (knoten.hidden) { schluessel = null; sample = null; return; }
    const k = `${opt.nr()}|${graph}`;
    if (k === schluessel) return;
    schluessel = k; sample = null; zug = null;
    zeigeName(graph); male();
    if (graph !== 'takt-stimme') lies(k, graph);
  }
  return { knoten, zeichne, lade: (spur, felder) => sende('/maschine/klang', { spur, ...felder }), schliesse() { zu = true; knoten.remove(); } };
}

/** Which track (1..n) a drop on `ziel` means, and the node to light; null: no track there. */
export function zielVon(ziel, gewaehlt) {
  const zeile = ziel?.closest?.('.ma-spur-zeile[data-spur]');
  if (zeile) return { spur: Number(zeile.dataset.spur), knoten: zeile };
  const reihe = ziel?.closest?.('.tu-uebersicht .sz-zeile[data-zeile]');
  if (reihe) return { spur: Number(reihe.dataset.zeile) + 1, knoten: reihe };
  // the machine window of the DJ view: its rows count from 1, and a row is a track only where it has a track key (the RB-338 rows are units)
  const fenster = ziel?.closest?.('.ma-seq .sz-zeile[data-zeile]');
  if (fenster?.querySelector('.ma-spur-kachel')) return { spur: Number(fenster.dataset.zeile), knoten: fenster };
  const flaeche = ziel?.closest?.('.tg-klang, .tk-trigs');
  return flaeche ? { spur: gewaehlt(), knoten: flaeche } : null;
}

/** Drops of sounds on `wurzel` (the housing, or the machine of a place on the DJ view). `laden(spur, felder)` posts the load; `gilt()` false: nothing
 *  is taken here (another kind of machine). */
export function bindeKlangAblage(wurzel, { gewaehlt, laden, gilt = () => true }) {
  let lit = null;
  const licht = (k) => { if (lit === k) return; lit?.classList.remove('ablage'); lit = k; lit?.classList.add('ablage'); };
  wurzel.addEventListener('dragover', (e) => {
    if (!istKlang(e)) return;
    const z = gilt() ? zielVon(e.target, gewaehlt) : null;
    licht(z?.knoten ?? null);
    if (!z) return;
    e.preventDefault(); e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  wurzel.addEventListener('dragleave', (e) => { if (lit && !lit.contains?.(e.relatedTarget)) licht(null); });
  wurzel.addEventListener('dragend', () => licht(null));
  wurzel.addEventListener('drop', (e) => {
    licht(null);
    if (!istKlang(e) || !gilt()) return;
    const z = zielVon(e.target, gewaehlt), felder = leseKlang(e);
    if (!z || !felder) return;
    e.preventDefault(); e.stopPropagation();
    if (felder.from === z.spur) return;   // dropped on itself
    laden(z.spur, felder);
  });
}
