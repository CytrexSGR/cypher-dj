// Wave Editor extended window (design docs/wave-editor-design.md 6.1, 6.6, 8.2): the waveform of any audio, markers found by the server (words, hits, pauses)
// that you move, add and delete by hand, the slices they make with names you edit, a kit export, a rack pad target and a stutter. The server does the finding and the cutting
// (POST /wave/marker, /wave/scheiben, /wave/bereich_kit, /wave/stotter); this page only shows and edits. UI texts English.

// ---- pure helpers (run anywhere) ---------------------------------------------------------------------------------------------------------------

export const BAHNEN = ['wort', 'silbe', 'anschlag', 'pause', 'hand'];
export const BAHN_NAME = { wort: 'words', silbe: 'syllables', anschlag: 'hits', pause: 'pauses', hand: 'hand' };
export const BAHN_FARBE = { wort: 'var(--m-wort)', silbe: 'var(--m-silbe)', anschlag: 'var(--m-anschlag)', pause: 'var(--m-pause)', hand: 'var(--m-hand)' };
export const RASTER = [2, 3, 4, 5, 6, 7, 8, 12, 16, 24, 32, 48, 64];

/** The frame under a horizontal pixel of a view `breite` pixels wide over `frames` frames, kept inside the audio. */
export function frameBeiX(x, breite, frames) {
  if (!(breite > 0) || !(frames > 0)) return 0;
  return Math.max(0, Math.min(frames - 1, Math.round(x / breite * frames)));
}
export const xBeiFrame = (frame, breite, frames) => (frames > 0 ? frame / frames * breite : 0);

/** Seconds as `m:ss.mmm` (below a minute `s.mmm`). */
export function zeitText(frames, sr = 48000) {
  const s = frames / sr, m = Math.floor(s / 60), r = s - m * 60;
  return m > 0 ? `${m}:${r.toFixed(3).padStart(6, '0')}` : r.toFixed(3);
}

/** Move a marker to `frame`; a pause keeps its length. The result stays inside 0..frames-1 and never reorders by accident: the caller sorts. */
export function schiebeMarker(m, frame, frames) {
  const laenge = m.bis !== undefined ? m.bis - m.frame : null;
  let f = Math.max(0, Math.min(frames - 1, Math.round(frame)));
  if (laenge !== null) f = Math.min(f, Math.max(0, frames - 1 - laenge));
  return { ...m, frame: f, ...(laenge !== null ? { bis: f + laenge } : {}) };
}

/** A new marker of the lane `art` at `frame`; words get a placeholder text, pauses a short length. */
export function neuerMarker(art, frame, frames, sr = 48000) {
  const f = Math.max(0, Math.min(frames - 1, Math.round(frame)));
  if (art === 'pause') return { art, frame: f, bis: Math.min(frames, f + Math.round(0.15 * sr)) };
  if (art === 'wort' || art === 'silbe') return { art, frame: f, text: art === 'wort' ? 'word' : '-' };
  return { art, frame: f };
}

/** Markers sorted by frame, each with a stable `id` for the page (ids are not sent). */
export function sortiere(liste) {
  return [...liste].sort((a, b) => a.frame - b.frame || BAHNEN.indexOf(a.art) - BAHNEN.indexOf(b.art));
}

/** The markers the server needs for the slice art: only those of that art (a hand cut uses the hand lane). */
export function markerFuerSchnitt(liste, art) {
  return liste.filter((m) => m.art === art).map(({ id, ...m }) => m); // eslint-disable-line no-unused-vars
}

/** The slices with the names the user typed over the found ones (keyed by the start frame, so a move of another marker keeps them). */
export function mitNamen(scheiben, namen) {
  return scheiben.map((s) => (Object.hasOwn(namen, s.von) ? { ...s, name: namen[s.von] || undefined } : s));
}

/** The body of a kit export: slices with a name keep it, the others stay unnamed (the server numbers them t01, t02). */
export function kitKoerper(quelle, kit, scheiben) {
  return { quelle, neu: kit, scheiben: scheiben.map((s) => ({ von: s.von, bis: s.bis, ...(s.name ? { name: s.name } : {}) })) };
}

/** The body of "to rack pad": the ranges go onto the pads of the running kit from `note`, one pad per range (the kit is edited in place, live). */
export function padKoerper(quelle, note, bereiche) {
  return { quelle, scheiben: bereiche.map((s) => ({ von: s.von, bis: s.bis, ...(s.name ? { name: s.name } : {}) })), pad: { note } };
}

/** The pad number typed in the field: a whole number from 0 to 255, else null. */
export function padNummer(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n <= 255 ? n : null;
}

/** A region dragged on the waveform from pixel `x1` to `x2` of a view `breite` wide over `frames` frames: {von, bis} in frames, null when the drag is shorter than
 *  `minPx` pixels (a click, which clears the region). Either direction of the drag gives the same region. */
export function regionVonZug(x1, x2, breite, frames, minPx = 4) {
  if (Math.abs(x2 - x1) < minPx) return null;
  const a = frameBeiX(Math.min(x1, x2), breite, frames), b = frameBeiX(Math.max(x1, x2), breite, frames);
  return b > a ? { von: a, bis: b } : null;
}

/** The Analysis settings as the body of /wave/marker. */
export function markerAnfrage(quelle, e) {
  const arten = [];
  if (e.wort) arten.push('wort');
  if (e.wort && e.einheit === 'silbe') arten.push('silbe');
  if (e.anschlag) arten.push('anschlag');
  if (e.pause) arten.push('pause');
  return { quelle, arten, empfindlichkeit: e.empfindlichkeit, pause_ms: e.pause_ms, schwelle_db: e.schwelle_db, einheit: e.einheit, transkript: e.transkript };
}

// ---- the page ----------------------------------------------------------------------------------------------------------------------------------

const BAHN_H = 22;

export function baueSeite({ doc, fetchFn, fensterBreite }) {
  const $ = (id) => doc.getElementById(id);
  const z = { quelle: null, frames: 0, sr: 48000, huelle: null, marker: [], gewaehlt: null, scheiben: [], namen: {}, scheibe: null, region: null, name: '' };
  let zaehler = 0;
  const NS = 'http://www.w3.org/2000/svg';
  const melde = (text, art = '') => { const m = $('wl-meldung'); m.textContent = text; m.className = `meldung ${art}`; };
  const api = async (methode, pfad, body) => {
    const r = await fetchFn(pfad, methode === 'GET' ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const t = await r.text();
    let j = {};
    try { j = t ? JSON.parse(t) : {}; } catch { j = { text: t }; }
    if (!r.ok) throw new Error(j.text ?? j.fehler ?? `HTTP ${r.status}`);
    return j;
  };
  const query = () => `${z.quelle.art}=${encodeURIComponent(z.quelle.wert)}`;
  const quelleKoerper = () => ({ [z.quelle.art]: z.quelle.wert });
  const breite = () => Math.max(300, Math.floor($('wl-bildwrap').clientWidth || fensterBreite() - 48));

  // waveform
  function zeichneWelle() {
    const c = $('wl-welle'), b = breite();
    c.width = b;
    const g = c.getContext('2d');
    g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, b, c.height);
    if (!z.huelle) return;
    const mitte = c.height / 2;
    g.strokeStyle = '#2a2d36'; g.beginPath(); g.moveTo(0, mitte); g.lineTo(b, mitte); g.stroke();
    g.fillStyle = '#2fd6c3';
    const n = z.huelle.min.length;
    for (let k = 0; k < n; k++) {
      const x = Math.floor(k / n * b), w = Math.max(1, Math.ceil(b / n));
      const y1 = mitte - z.huelle.max[k] * mitte, y2 = mitte - z.huelle.min[k] * mitte;
      g.fillRect(x, y1, w, Math.max(1, y2 - y1));
    }
    // slices
    g.strokeStyle = 'rgba(255,255,255,.5)'; g.fillStyle = 'rgba(255,255,255,.08)';
    if (z.region) { const x1 = xBeiFrame(z.region.von, b, z.frames), x2 = xBeiFrame(z.region.bis, b, z.frames); g.fillStyle = 'rgba(47,214,195,.22)'; g.fillRect(x1, 0, Math.max(1, x2 - x1), c.height); g.strokeStyle = '#2fd6c3'; g.strokeRect(x1 + .5, .5, Math.max(1, x2 - x1 - 1), c.height - 1); g.strokeStyle = 'rgba(255,255,255,.5)'; g.fillStyle = 'rgba(255,255,255,.08)'; }
    for (const s of z.scheiben) { const x1 = xBeiFrame(s.von, b, z.frames), x2 = xBeiFrame(s.bis, b, z.frames); g.strokeRect(x1 + .5, 1, Math.max(1, x2 - x1 - 1), c.height - 2); if (s === z.scheibe) g.fillRect(x1, 0, x2 - x1, c.height); }
  }

  // marker lanes
  function zeichneBahnen() {
    const svg = $('wl-spuren'), b = breite();
    svg.setAttribute('viewBox', `0 0 ${b} ${BAHNEN.length * BAHN_H}`);
    svg.setAttribute('width', String(b)); svg.setAttribute('height', String(BAHNEN.length * BAHN_H));
    svg.replaceChildren();
    const el = (n, a, t) => { const e = doc.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); if (t !== undefined) e.textContent = t; return e; };
    BAHNEN.forEach((art, i) => {
      const y = i * BAHN_H;
      const r = el('rect', { class: 'bahn', x: 0, y, width: b, height: BAHN_H, 'data-bahn': art });
      svg.append(r);
      svg.append(el('text', { class: 'bahntext', x: 4, y: y + 14 }, BAHN_NAME[art]));
    });
    for (const m of z.marker) {
      const i = BAHNEN.indexOf(m.art), y = i * BAHN_H, x = xBeiFrame(m.frame, b, z.frames);
      const g = el('g', { class: `marke${m.id === z.gewaehlt ? ' gewaehlt' : ''}${m.zweifel ? ' zweifel' : ''}`, 'data-id': m.id, 'data-art': m.art });
      if (m.bis !== undefined) g.append(el('rect', { class: 'lueckenband', x, y: y + 2, width: Math.max(2, xBeiFrame(m.bis, b, z.frames) - x), height: BAHN_H - 4, fill: BAHN_FARBE[m.art] }));
      g.append(el('line', { x1: x, x2: x, y1: y + 2, y2: y + BAHN_H - 2, stroke: BAHN_FARBE[m.art] }));
      if (m.text) g.append(el('text', { x: x + 4, y: y + 15 }, m.text));
      g.append(el('rect', { class: 'griff', x: x - 5, y, width: 10, height: BAHN_H }));
      svg.append(g);
    }
    $('wl-legende').replaceChildren(...BAHNEN.map((a) => { const s = doc.createElement('span'); s.className = 'legende'; const i = doc.createElement('i'); i.style.background = BAHN_FARBE[a]; s.append(i, `${BAHN_NAME[a]} ${z.marker.filter((m) => m.art === a).length}`); return s; }));
  }

  // slices
  function zeichneScheiben() {
    const box = $('wl-scheiben');
    if (z.scheiben.length === 0) { box.replaceChildren(Object.assign(doc.createElement('p'), { className: 'hinweis', textContent: 'No slices yet: find markers or choose a grid.' })); $('wl-stotter').disabled = true; return; }
    box.replaceChildren(...z.scheiben.map((s, i) => {
      const d = doc.createElement('div'); d.className = `scheibe${s === z.scheibe ? ' gewaehlt' : ''}`; d.dataset.nr = String(i);
      const nr = doc.createElement('span'); nr.className = 'nr'; nr.textContent = `t${String(i + 1).padStart(2, '0')}`;
      const inp = doc.createElement('input'); inp.type = 'text'; inp.value = s.name ?? ''; inp.placeholder = 'name'; inp.setAttribute('aria-label', `Name of slice ${i + 1}`); inp.maxLength = 40;
      inp.addEventListener('change', () => { z.namen[s.von] = inp.value.trim(); s.name = inp.value.trim() || undefined; });
      const t = doc.createElement('span'); t.className = 'zeit'; t.textContent = `${zeitText(s.von, z.sr)} to ${zeitText(s.bis, z.sr)}`;
      nr.addEventListener('click', () => { z.scheibe = s; z.region = null; zeichneScheiben(); zeichneWelle(); });
      d.append(nr, inp, t);
      return d;
    }));
    $('wl-stotter').disabled = !z.scheibe || z.quelle?.art !== 'clip_id';
  }

  async function neueScheiben() {
    if (!z.quelle || z.frames === 0) return;
    const art = $('wl-schnittart').value;
    try {
      const j = await api('POST', '/wave/scheiben', art === 'raster'
        ? { frames: z.frames, art, raster: Number($('wl-raster').value) }
        : { frames: z.frames, art, marker: markerFuerSchnitt(z.marker, art) });
      z.scheiben = mitNamen(j.scheiben, z.namen);
      z.scheibe = null; z.region = null;
      melde(j.text);
    } catch (e) { z.scheiben = []; z.scheibe = null; melde(String(e.message), 'fehler'); }
    zeichneScheiben(); zeichneWelle();
  }

  const neuZeichnen = () => { zeichneWelle(); zeichneBahnen(); zeichneScheiben(); };

  async function lade() {
    melde('Loading ...');
    const info = await api('GET', `/wave/lies?${query()}`);
    z.frames = info.frames; z.name = info.name ?? '';
    const h = await api('GET', `/wave/huelle?${query()}&spalten=${Math.min(4000, breite())}`);
    z.huelle = h; z.marker = []; z.namen = {}; z.scheiben = []; z.scheibe = null; z.region = null; z.gewaehlt = null;
    $('wl-quelle').textContent = `${z.quelle.art === 'clip_id' ? 'clip' : z.quelle.art} ${z.quelle.wert} : ${info.frames} frames, ${(info.frames / z.sr).toFixed(2)} s`;
    neuZeichnen();
    melde(info.text ?? 'Loaded', 'gut');
  }

  async function analysiere() {
    if (!z.quelle) return melde('Load a source first', 'fehler');
    const knopf = $('wl-analyse'); knopf.disabled = true; $('wl-analyse-stand').textContent = 'working (a transcript run can take minutes on the GPU) ...';
    const gefragt = query();   // an analysis can take minutes: its answer belongs to this source only
    try {
      const j = await api('POST', '/wave/marker', markerAnfrage(quelleKoerper(), {
        wort: $('wl-a-wort').checked, anschlag: $('wl-a-anschlag').checked, pause: $('wl-a-pause').checked, einheit: $('wl-einheit').value,
        empfindlichkeit: Number($('wl-empf').value), pause_ms: Number($('wl-pausems').value), schwelle_db: Number($('wl-schwelle').value), transkript: $('wl-transkript').value }));
      if (query() !== gefragt) $('wl-analyse-stand').textContent = '';   // another source was loaded meanwhile
      else {
        const hand = z.marker.filter((m) => m.art === 'hand');
        z.marker = sortiere([...j.marker.map((m) => ({ ...m, id: ++zaehler })), ...hand]);
        z.gewaehlt = null;
        $('wl-analyse-stand').textContent = j.text;
        zeichneBahnen();
        await neueScheiben();
      }
    } catch (e) { $('wl-analyse-stand').textContent = ''; if (query() === gefragt) melde(String(e.message), 'fehler'); }
    knopf.disabled = false;
  }

  // editing markers
  const svgX = (ev) => { const r = $('wl-spuren').getBoundingClientRect(); return (ev.clientX - r.left) / r.width * breite(); };
  function bindeBearbeitung() {
    const svg = $('wl-spuren');
    let zieh = null;
    svg.addEventListener('pointerdown', (ev) => {
      const g = ev.target.closest?.('.marke');
      if (!g) return;
      z.gewaehlt = Number(g.dataset.id);
      zieh = z.marker.find((m) => m.id === z.gewaehlt) ?? null;
      svg.setPointerCapture?.(ev.pointerId);
      zeichneBahnen();
    });
    svg.addEventListener('pointermove', (ev) => {
      if (!zieh) return;
      const neu = schiebeMarker(zieh, frameBeiX(svgX(ev), breite(), z.frames), z.frames);
      Object.assign(zieh, neu);
      zeichneBahnen();
    });
    const los = async () => { if (!zieh) return; zieh = null; z.marker = sortiere(z.marker); zeichneBahnen(); await neueScheiben(); };
    svg.addEventListener('pointerup', los);
    svg.addEventListener('pointercancel', los);
    svg.addEventListener('dblclick', async (ev) => {
      const bahn = ev.target.closest?.('[data-bahn]');
      if (!bahn || z.frames === 0) return;
      const m = { ...neuerMarker(bahn.dataset.bahn, frameBeiX(svgX(ev), breite(), z.frames), z.frames, z.sr), id: ++zaehler };
      z.marker = sortiere([...z.marker, m]); z.gewaehlt = m.id;
      zeichneBahnen(); await neueScheiben();
    });
    doc.addEventListener('keydown', async (ev) => {
      if (ev.key !== 'Delete' || z.gewaehlt === null || ev.target.closest?.('input, select, textarea')) return;
      z.marker = z.marker.filter((m) => m.id !== z.gewaehlt); z.gewaehlt = null;
      zeichneBahnen(); await neueScheiben();
    });
  }

  async function exportiereKit() {
    const name = $('wl-kitname').value.trim();
    if (!name) return melde('Give the kit a name first', 'fehler');
    if (z.scheiben.length === 0) return melde('No slices to export', 'fehler');
    try { const j = await api('POST', '/wave/bereich_kit', kitKoerper(quelleKoerper(), name, z.scheiben)); melde(j.text, 'gut'); } catch (e) { melde(String(e.message), 'fehler'); }
  }
  // a region dragged on the waveform (a click clears it); it is what "to rack pad" takes before a selected slice
  function bindeRegion() {
    const c = $('wl-welle');
    let von = null;
    const px = (ev) => { const r = c.getBoundingClientRect(); return (ev.clientX - r.left) / (r.width || 1) * breite(); };
    c.addEventListener('pointerdown', (ev) => { if (z.frames === 0) return; von = px(ev); c.setPointerCapture?.(ev.pointerId); });
    c.addEventListener('pointermove', (ev) => {
      if (von === null) return;
      z.region = regionVonZug(von, px(ev), breite(), z.frames); z.scheibe = z.region ? null : z.scheibe;
      zeichneWelle();
    });
    const los = (ev) => {
      if (von === null) return;
      z.region = regionVonZug(von, px(ev), breite(), z.frames); von = null;
      if (z.region) { z.scheibe = null; melde(`Region ${zeitText(z.region.von, z.sr)} to ${zeitText(z.region.bis, z.sr)} selected`); }
      zeichneScheiben(); zeichneWelle();
    };
    c.addEventListener('pointerup', los);
    c.addEventListener('pointercancel', () => { von = null; });
  }

  // "to rack pad": the selected region or slice (or every slice) onto the pads of the running kit from the note in the field, in place and live
  async function zumPad(alle) {
    if (!z.quelle || z.frames === 0) return melde('Load a source first', 'fehler');
    const note = padNummer($('wl-padnote').value);
    if (note === null) return melde('Rack pad: a whole number from 0 to 255', 'fehler');
    const bereiche = alle ? z.scheiben : z.region ? [z.region] : z.scheibe ? [z.scheibe] : [];
    if (bereiche.length === 0) return melde(alle ? 'No slices yet' : 'Drag a region on the waveform or select a slice (click its number) first', 'fehler');
    try { const j = await api('POST', '/wave/bereich_kit', padKoerper(quelleKoerper(), note, bereiche)); melde(j.text, 'gut'); } catch (e) { melde(String(e.message), 'fehler'); }
  }
  async function stottere() {
    if (!z.scheibe) return melde('Select a slice first (click its number)', 'fehler');
    try {
      const proj = await api('GET', '/proj/aktuell');
      const eigen = $('wl-st-start').value.trim();
      const spur = (proj.projekt.spuren || []).find((sp) => sp.clips.some((c) => c.id === z.quelle.wert));
      // no start given: behind the last clip of the source's track, so a second stutter does not land on the first
      const start = eigen !== '' ? Number(eigen) : spur ? Math.max(0, ...spur.clips.map((c) => c.start_beat + c.laenge_beats)) : undefined;
      if (start !== undefined && !(Number.isFinite(start) && start >= 0)) return melde('Start beat: a number from 0', 'fehler');
      const j = await api('POST', '/wave/stotter', { rev: proj.projekt.rev, clip_id: z.quelle.wert, bereich: { von: z.scheibe.von, bis: z.scheibe.bis },
        ...(start !== undefined ? { start_beat: start } : {}),
        wiederholungen: Number($('wl-st-n').value), notenwert: $('wl-st-note').value, rampe_db: Number($('wl-st-rampe').value) });
      melde(j.text, 'gut');
    } catch (e) { melde(String(e.message), 'fehler'); }
  }

  function start() {
    $('wl-raster').replaceChildren(...RASTER.map((n) => Object.assign(doc.createElement('option'), { value: String(n), textContent: String(n), selected: n === 8 })));
    $('wl-empf').addEventListener('input', () => { $('wl-empf-o').textContent = Number($('wl-empf').value).toFixed(2); });
    $('wl-analyse').addEventListener('click', analysiere);
    $('wl-schnittart').addEventListener('change', neueScheiben);
    $('wl-raster').addEventListener('change', () => { if ($('wl-schnittart').value === 'raster') neueScheiben(); });
    $('wl-kit').addEventListener('click', exportiereKit);
    $('wl-stotter').addEventListener('click', stottere);
    $('wl-pad').addEventListener('click', () => zumPad(false));
    $('wl-pad-alle').addEventListener('click', () => zumPad(true));
    $('wl-quellform').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const wert = $('wl-quellwert').value.trim();
      if (!wert) return melde('Give a clip id, a path or a sha', 'fehler');
      z.quelle = { art: $('wl-quellart').value, wert };
      lade().catch((e) => melde(String(e.message), 'fehler'));
    });
    bindeBearbeitung(); bindeRegion();
    zeichneScheiben(); zeichneBahnen();
    return { z, lade, analysiere, neuZeichnen, neueScheiben, setzeQuelle(art, wert) { z.quelle = { art, wert }; $('wl-quellart').value = art; $('wl-quellwert').value = wert; return lade(); } };
  }
  return { start };
}

// ---- boot --------------------------------------------------------------------------------------------------------------------------------------

if (typeof document !== 'undefined' && typeof window !== 'undefined' && document.getElementById('wl-quellform')) {
  const s = baueSeite({ doc: document, fetchFn: (u, o) => fetch(u, o), fensterBreite: () => window.innerWidth }).start();
  const q = new URLSearchParams(location.search);
  for (const art of ['clip_id', 'pfad', 'sha']) if (q.get(art)) { s.setzeQuelle(art, q.get(art)).catch(() => {}); break; }
  let t = null;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => s.neuZeichnen(), 120); });
  window.waveEditor = s;
}
