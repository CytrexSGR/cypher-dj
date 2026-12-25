// GRAPH view (wave 4, D6): the sixth view. It draws GET /graph/studio at three zoom levels (pult -> modul -> block) as plain SVG; nothing here writes except
// the graph picker, which loads through POST /graph/platz. app.js calls bindeGraph() once; the view switch calls zeige()/verberge(); while visible the current
// level is polled every 2 s (no stream work). svgText() is pure (answer in, markup out) so a test can build the SVG for a fixture.
import { layoutSchichten } from './layout.js';
import { pultPlaceIds } from '../pult.js';
import { graphAblehnung } from '../graph_ablehnung.js';
import { latenzGrund } from '../effects.js';
import { esc } from '../util.js';
import { entryName, deviceName, deviceShort, deviceTip, SHORT_MAX } from '../device_names.js';
import { knopfSvgText } from '../bedien/button.js';   // the master knob

export const GRAPH_TEXT = {
  pult: 'Console',
  leerPlatz: 'Empty slot',
  keinePlatz: 'This place takes no graph.',
  laden: 'Loading…',
  waehlen: 'Choose a graph',
  aus: 'Off',
  knoepfe: 'Knobs',
  kaputt: 'The graph view could not be read',
};
// the refusal codes of GET /graph/studio that carry no text of their own: one sentence that says what to do
const FEHLER_SATZ = {
  kein_liveprojekt: 'The live set is not open. Open the live set to see the modules of its containers here.',
  leerer_container: 'This container is empty. Put a module into it to see it here.',
};
// node kinds and sub lines the server sends under their internal (German) names, as the page words them
const ART_WORT = {
  gruppe: 'Group', leer: 'Empty', eingang: 'Input', ausgang: 'Output', spur: 'Track', wahl: 'Select', leitung: 'Wire', transponiere: 'Transpose',
  saett: 'Saturator', glatt: 'Smooth', puls: 'Pulse', saege: 'Saw', rauschen: 'Noise', dreieck: 'Triangle', akkord: 'Chord', krume: 'Crumble',
  komp: 'Compressor', roehre: 'Tube', konst: 'Constant', falter: 'Folder', kreuz: 'Crossfade', kamm: 'Comb', faltung: 'Convolver', tonhoehe: 'Pitch',
  saite: 'String', trommeln: 'Drums', schieber: 'Slider', funktion: 'Function', takt: 'Clock', rueckwaerts: 'Reverse', folger: 'Follower', metall: 'Metal',
  regler: 'Knob', note: 'Note', notenwahl: 'Note select', hall: 'Reverb', baukasten: 'Modular', feder: 'Spring', kennlinie: 'Curve', labor: 'Lab', maschine: 'Machine',
};
const artWort = (s) => ART_WORT[s] ?? s;
const MAX_ZOOM0 = 1.5;
export const POLL_MS = 2000;
const KNOPF_SPALTE = { b: 190, h: 30, luecke: 60 };   // the compact knob column of a block graph, left of the layered boxes

const kurz = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const zahl = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '–');

/** Sub line of a node: what it is (module kind, container type, device, graph node kind). */
function unterzeile(k) {
  const i = k.info ?? {};
  return artWort(i.modul ?? i.typ ?? i.spur_art ?? i.fx ?? k.art);
}

/** A back edge (feedback: the target lies left of the source, or in the same column): out of the right edge of the source into the gap behind it, up (or down)
 *  to a lane above (below) every box that lies between the two ends, along that lane, and down into the gap before the target. The lane is the one closer to the
 *  ends, above on a tie; the way stays inside the layout width (the gaps are 70 wide, the legs sit 24 off the boxes).
 *  Parallel back edges (`nr` of `von`, in the order of the answer) take the same side and nest: the outer one gets the lane 16 farther out (room for the label above each lane) and its legs 6 farther
 *  from the boxes, and starts and ends 6 lower (above) or higher (below), so no two of them cross. Returns the lane `yd` and the spot `lx`, `ly` for the label (just above its lane). */
function rueckPfad(a, c, boxen, x1, y1, x2, y2, versatz, nr = 0, von = 1) {
  const band = boxen.filter((b) => b.x + b.b > x2 - 24 && b.x < x1 + 24);   // the columns the lane runs across (the ends included)
  const oben = Math.min(...band.map((b) => b.y)) - 14, unten = Math.max(...band.map((b) => b.y + b.h)) + 14;
  const mitte = (y1 + y2) / 2 - versatz;   // the middle of the ends without the side-by-side offset: the same side for every parallel edge
  const hoch = Math.abs(oben - mitte) <= Math.abs(unten - mitte);
  const aussen = hoch ? nr : von - 1 - nr, yd = hoch ? oben - 16 * aussen : unten + 16 * aussen;
  const g = 24 + 6 * aussen, xa = x1 + g, xb = x2 - g;
  const ym1 = (y1 + yd) / 2, ym2 = (yd + y2) / 2;
  return { d: `M${x1} ${y1} C${xa} ${y1} ${xa} ${ym1} ${xa} ${yd} L${xb} ${yd} C${xb} ${ym2} ${xb} ${y2} ${x2} ${y2}`, yd, lx: (xa + xb) / 2, ly: yd - 4,
    belegt: { hoch, yd, xa, xb, ya: y1, yb: y2 } };
}

const LABEL = 20;   // two lanes of one side keep this far apart: the dB label of a back edge sits above its lane (12 high)
/** The legs and lanes a forward detour has to stay clear of: `belegt` is the list of `belegt` entries of the back edges drawn before. */
const beinFrei = (x, yA, yd, hoch, belegt) => !belegt.some((r) => r.hoch === hoch && [[r.xa, r.ya], [r.xb, r.yb]].some(([rx, ry]) => Math.abs(rx - x) < 4
  && Math.min(yA, yd) < Math.max(ry, r.yd) && Math.max(yA, yd) > Math.min(ry, r.yd)));

/** Path of an edge from box a to box c. A forward edge that would run through a foreign box leaves its column, runs above or below every box between the two
 *  columns and comes back in the gap before the target. */
function kantenPfad(a, c, boxen, versatz = 0, nr = 0, von = 1, belegt = []) {
  const x1 = a.x + a.b, y1 = a.y + a.h / 2 + versatz, x2 = c.x, y2 = c.y + c.h / 2 + versatz;
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  const gerade = `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
  if (x2 <= x1) return rueckPfad(a, c, boxen, x1, y1, x2, y2, versatz, nr, von);
  const fremd = boxen.filter((b) => b !== a && b !== c && b.x >= x1 && b.x + b.b <= x2);
  const trifft = (x, y) => fremd.some((b) => x > b.x - 2 && x < b.x + b.b + 2 && y > b.y - 2 && y < b.y + b.h + 2);
  let kreuzt = false;
  for (let i = 1; i < 40 && !kreuzt; i++) {   // the curve at 40 points
    const t = i / 40, u = 1 - t;
    const x = u ** 3 * x1 + 3 * u * u * t * (x1 + dx) + 3 * u * t * t * (x2 - dx) + t ** 3 * x2;
    const y = u ** 3 * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y2;
    kreuzt = trifft(x, y);
  }
  if (!kreuzt) return { d: gerade };
  // the detour: a lane above or below every box between the two columns. The back edges are drawn first (`belegt`): the lane keeps LABEL off every lane of a
  // back edge on its side that runs over the same columns (it takes the other side when that one is free, else it goes outside of them), and the legs
  // step off a leg of a back edge that stands in their way. Without back edges: the lane 14 off the boxes and the legs 30 off the columns, as before.
  const oben = Math.min(...fremd.map((b) => b.y)) - 14, unten = Math.max(...fremd.map((b) => b.y + b.h)) + 14, mitte = (y1 + y2) / 2;
  const xmin = x1 + 24, xmax = x2 - 24;   // the part of the lane the detour needs: between its legs
  const nah = (hoch, yd) => belegt.some((r) => r.hoch === hoch && Math.abs(r.yd - yd) < LABEL && Math.min(r.xa, r.xb) < xmax && Math.max(r.xa, r.xb) > xmin);
  const seiten = (Math.abs(oben - mitte) <= Math.abs(unten - mitte) ? [true, false] : [false, true]).map((hoch) => ({ hoch, yd: hoch ? oben : unten }));
  let wahl = seiten.find((sd) => !nah(sd.hoch, sd.yd));
  if (!wahl) {
    wahl = { ...seiten[0] };
    for (let i = 0; i < belegt.length + 1 && nah(wahl.hoch, wahl.yd); i++) {
      const aussen = belegt.filter((r) => r.hoch === wahl.hoch).map((r) => r.yd);
      wahl.yd = wahl.hoch ? Math.min(wahl.yd, ...aussen) - LABEL : Math.max(wahl.yd, ...aussen) + LABEL;
    }
  }
  const { hoch, yd } = wahl;
  let g = 30;
  while (g < 60 && !(beinFrei(x1 + g, y1, yd, hoch, belegt) && beinFrei(x2 - g, y2, yd, hoch, belegt))) g += 6;
  const xa = x1 + g, xb = x2 - g, ym1 = (y1 + yd) / 2, ym2 = (yd + y2) / 2;
  return { d: `M${x1} ${y1} C${xa} ${y1} ${xa} ${ym1} ${xa} ${yd} L${xb} ${yd} C${xb} ${ym2} ${xb} ${y2} ${x2} ${y2}`, yd };
}

/**
 * The SVG of one answer of GET /graph/studio. `platzNamen`: slot id -> graph name (GET /graph/plaetze), for the badges.
 * Returns { svg, grenzen: {x, y, b, h}, badges } where `svg` is the inner markup (no <svg> tag) and `grenzen` the content box in svg units.
 */
/** The choices of the picker of one place: the graphs of the kinds the place takes, sorted, the loaded one always in; an effect graph whose latency exceeds the place's
 *  `latenz_max` (GET /graph/plaetze) stays listed but `gesperrt`, with the reason in its text ("0.5 ms latency: not on this place"). */
export function waehlerOptionen(platz, graphen) {
  const aktuell = platz.graph ?? '';
  const eintraege = (graphen ?? []).filter((g) => platz.arten.includes(g.art));
  const namen = eintraege.map((g) => g.name).sort((a, b) => deviceName(a).localeCompare(deviceName(b), 'en'));   // by the title
  if (aktuell && !namen.includes(aktuell)) namen.unshift(aktuell);
  return namen.map((name) => {
    const g = eintraege.find((x) => x.name === name);
    const grund = g && g.art === 'effekt' && name !== aktuell ? latenzGrund(g.latenz, platz.id, platz.latenz_max) : '';
    const text = g ? entryName(g) : deviceName(name);
    return { name, text: grund ? `${text} (${grund})` : text, gesperrt: grund !== '' };
  });
}
export function svgText(antwort, platzNamen = {}) {
  const alle = antwort?.knoten ?? [];
  const block = antwort?.ebene === 'block';
  const regler = block ? alle.filter((k) => k.art === 'regler') : [];
  const knoten = block ? alle.filter((k) => k.art !== 'regler') : alle;
  const ids = new Set(knoten.map((k) => k.id));
  const kanten = (antwort?.kanten ?? []).filter((e) => ids.has(e.von) && ids.has(e.nach));
  const l = layoutSchichten(knoten, kanten);
  const boxen = new Map(l.knoten.map((b) => [b.id, b]));
  const teile = [];
  let yMin = 0, yMax = 0;   // a detour of an edge may leave the box of the layout
  // edges first: the boxes lie over them
  // two edges between the same nodes (different ports; the answer carries no ports) are drawn side by side: a small vertical offset per parallel edge
  const parallel = new Map(), gezeichnet = new Map();
  for (const e of kanten) parallel.set(`${e.von}\n${e.nach}`, (parallel.get(`${e.von}\n${e.nach}`) ?? 0) + 1);
  // the back edges are laid first, the forward detours after them: a detour keeps clear of the lanes and legs that are taken (W28 U3); the drawing order stays
  const posten = kanten.map((e) => {
    const a = boxen.get(e.von), c = boxen.get(e.nach);
    const schl = `${e.von}\n${e.nach}`, nr = gezeichnet.get(schl) ?? 0, von = parallel.get(schl);
    gezeichnet.set(schl, nr + 1);
    return { a, c, nr, von, versatz: von > 1 ? (nr - (von - 1) / 2) * 6 : 0, rueck: c.x <= a.x + a.b };
  });
  const pfade = new Array(posten.length), belegt = [];
  for (const rueck of [true, false]) {
    posten.forEach((p, i) => {
      if (p.rueck !== rueck) return;
      pfade[i] = kantenPfad(p.a, p.c, l.knoten, p.versatz, p.nr, p.von, belegt);
      if (pfade[i].belegt) belegt.push(pfade[i].belegt);
    });
  }
  for (const [i, e] of kanten.entries()) {
    const { a, c } = posten[i];
    const x1 = a.x + a.b, y1 = a.y + a.h / 2, x2 = c.x, y2 = c.y + c.h / 2;
    const art = ['send', 'noten'].includes(e.art) ? e.art : 'signal';
    const pfad = pfade[i];
    if (pfad.yd !== undefined) { yMin = Math.min(yMin, pfad.yd); yMax = Math.max(yMax, pfad.yd); }
    teile.push(`<path class="g-kante g-${art}" d="${pfad.d}" marker-end="url(#g-pfeil)"/>`);
    if (art === 'send' && Number.isFinite(e.wert)) {
      // a back edge carries its label on its own lane; a forward edge in the middle between the ends
      const lx = pfad.lx ?? (x1 + x2) / 2, ly = pfad.ly ?? (y1 + y2) / 2 - 4;
      if (pfad.ly !== undefined) yMin = Math.min(yMin, ly - 12);   // the label may leave the picture otherwise
      teile.push(`<text class="g-wert" x="${lx}" y="${ly}" text-anchor="middle">${zahl(e.wert, 1)} dB</text>`);
    }
  }
  const badges = [];
  for (const k of knoten) {
    const b = boxen.get(k.id);
    const gehe = k.art === 'container' && antwort.ebene === 'pult' ? ` data-gehe="${esc(k.id)}"` : '';
    teile.push(`<g class="g-knoten g-art-${esc(k.art)}${gehe ? ' g-klick' : ''}" data-id="${esc(k.id)}"${gehe}>`
      + `<rect x="${b.x}" y="${b.y}" width="${b.b}" height="${b.h}" rx="7"/>`
      + `<text class="g-name" x="${b.x + 10}" y="${b.y + 17}">${esc(kurz(k.name, 20))}</text>`
      + `<text class="g-art" x="${b.x + 10}" y="${b.y + 31}">${esc(kurz(unterzeile(k), 24))}</text></g>`);
    let bx = b.x + 8;
    for (const pid of k.platz_ids ?? []) {
      const name = platzNamen[pid] || '';
      const text = name ? kurz(deviceShort(name), k.platz_ids.length > 1 ? 16 : SHORT_MAX) : '+';   // one badge under its box has room for the whole title
      const w = Math.max(22, 14 + text.length * 6.2);
      badges.push({ id: pid, graph: name });
      teile.push(`<g class="g-badge ${name ? 'g-voll' : 'g-leer'}" data-platz="${esc(pid)}" data-graph="${esc(name)}">`
        + `<title>${esc(pid)}${name ? `: ${esc(deviceTip(name))}` : `: ${GRAPH_TEXT.leerPlatz}`}</title>`
        + `<rect x="${bx}" y="${b.y + b.h - 7}" width="${w}" height="17" rx="8.5"/>`
        + `<text x="${bx + w / 2}" y="${b.y + b.h + 5}" text-anchor="middle">${esc(text)}</text></g>`);
      bx += w + 4;
    }
  }
  // knob column (block level): name, bar and value per `regler` node, sorted by knob number
  let links = 0;
  if (regler.length) {
    regler.sort((p, q) => (p.info?.nr ?? 0) - (q.info?.nr ?? 0));
    const x0 = -(KNOPF_SPALTE.b + KNOPF_SPALTE.luecke);
    links = KNOPF_SPALTE.b + KNOPF_SPALTE.luecke;
    teile.push(`<text class="g-kopf" x="${x0}" y="-8">${GRAPH_TEXT.knoepfe}</text>`);
    regler.forEach((k, i) => {
      const y = i * (KNOPF_SPALTE.h + 4), w = k.info?.wert;
      teile.push(`<g class="g-knopf" data-id="${esc(k.id)}"><rect x="${x0}" y="${y}" width="${KNOPF_SPALTE.b}" height="${KNOPF_SPALTE.h}" rx="5"/>`
        + `<text class="g-name" x="${x0 + 8}" y="${y + 13}">${esc(kurz(k.name, 18))}</text>`
        + `<text class="g-wert-k" x="${x0 + KNOPF_SPALTE.b - 40}" y="${y + 13}" text-anchor="end">${Number.isFinite(w) ? zahl(w) : '–'}</text>`
        + `${knopfSvgText(w, { x: x0 + KNOPF_SPALTE.b - 32, y: y + 3, groesse: 24 })}</g>`);   // the value as the master knob (read-only)
    });
  }
  const reglerHoehe = regler.length * (KNOPF_SPALTE.h + 4);
  const hoehe = Math.max(l.hoehe, reglerHoehe, 40, yMax);
  const grenzen = { x: -links - 30, y: Math.min(-30, yMin - 16), b: l.breite + links + 60, h: hoehe + 60 - Math.min(0, Math.min(-30, yMin - 16) + 30) };
  return { svg: teile.join(''), grenzen, badges };
}

const PFEIL = '<defs><marker id="g-pfeil" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" class="g-spitze"/></marker></defs>';
const GERUEST = `
<div class="g-pfad" data-g="pfad" role="navigation" aria-label="Graph level"></div>
<div class="g-flaeche" data-g="flaeche"></div>
<div class="g-waehler" data-g="waehler" hidden role="dialog" aria-label="Choose a graph"></div>
<div class="g-meldung" data-g="meldung" role="status"></div>
`;

/**
 * ctx: { wurzel, holeJson(url) -> {code, j}, post(url, body) -> {ok, code, j}, graphenListe() -> [{name, art}], melde(text, fehler) }.
 * Returns { zeige, verberge, zustand } for the view switch (seitenrahmen.js).
 */
export function bindeGraph({ wurzel = document.querySelector('#graph'), holeJson, post, graphenListe = () => [], melde = () => {}, takt = POLL_MS } = {}) {
  holeJson ??= async (u) => { const r = await fetch(u); return { code: r.status, j: await r.json() }; };
  post ??= async (u, d) => { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d ?? {}) }); return { ok: r.ok, code: r.status, j: await r.json() }; };
  wurzel.innerHTML = GERUEST;
  const $ = (n) => wurzel.querySelector(`[data-g="${n}"]`);
  const st = { ebene: 'pult', container: null, platz: null, pfad: [], sichtbar: false, timer: null, laeuft: false, letzte: '', namen: {}, plaetze: [], platzContainer: {}, sicht: new Map(), antwort: null };
  const schluessel = () => `${st.ebene}|${st.container ?? ''}|${st.platz ?? ''}`;
  const url = () => (st.ebene === 'pult' ? '/graph/studio?ebene=pult'
    : st.ebene === 'modul' ? `/graph/studio?ebene=modul&container=${encodeURIComponent(st.container)}`
      : `/graph/studio?ebene=block&platz=${encodeURIComponent(st.platz)}`);

  // ---- breadcrumb
  function zeichnePfad() {
    const teile = st.pfad.map((p, i) => {
      const letzt = i === st.pfad.length - 1;
      return `<button type="button" class="g-krume${letzt ? ' g-jetzt' : ''}" data-krume="${i}"${p.waehler ? ' title="Choose another graph for this slot"' : ''}>${esc(p.text)}</button>`;
    });
    $('pfad').innerHTML = teile.join('<span class="g-trenn" aria-hidden="true">&gt;</span>');
  }
  function setzePfad() {
    const p = [{ text: GRAPH_TEXT.pult, ebene: 'pult' }];
    if (st.ebene === 'modul') p.push({ text: st.container, ebene: 'modul', container: st.container });
    if (st.ebene === 'block') {
      if (st.container) p.push({ text: st.container, ebene: 'modul', container: st.container });
      p.push({ text: st.graphName ? deviceName(st.graphName) : GRAPH_TEXT.leerPlatz, waehler: st.platz });
    }
    st.pfad = p;
    zeichnePfad();
  }

  // ---- navigation
  function geheNach(ebene, o = {}) {
    st.ebene = ebene; st.container = o.container ?? null; st.platz = o.platz ?? null; st.graphName = o.graphName ?? '';
    st.letzte = ''; st.antwort = null;
    $('flaeche').innerHTML = `<div class="g-leer-text">${GRAPH_TEXT.laden}</div>`;
    setzePfad();
    void hole();
  }

  // ---- drawing with pan and zoom on the viewBox
  const rechteck = (el) => { const r = el?.getBoundingClientRect?.(); return r && r.width ? r : { left: 0, top: 0, width: 1000, height: 600 }; };
  const sichtVon = (g, r) => {   // content box -> viewBox of the element's aspect, centred
    const s = Math.max(g.b / r.width, g.h / r.height, 1 / MAX_ZOOM0);   // a small graph is not blown up beyond MAX_ZOOM0 px per unit
    const b = s * r.width, h = s * r.height;
    return { x: g.x + (g.b - b) / 2, y: g.y + (g.h - h) / 2, b, h };
  };
  const setzeSicht = (svg, v) => svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.b} ${v.h}`);
  function zeichne(antwort) {
    const { svg, grenzen } = svgText(antwort, st.namen);
    const f = $('flaeche');
    f.innerHTML = `<svg class="g-svg" data-g="svg" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Studio graph">${PFEIL}<g data-g="inhalt">${svg}</g></svg>`;
    const el = f.querySelector('[data-g="svg"]');
    const key = schluessel();
    const alt = st.sicht.get(key);
    if (!alt || !alt.beruehrt) st.sicht.set(key, { v: sichtVon(grenzen, rechteck(el)), beruehrt: false, grenzen });
    else alt.grenzen = grenzen;
    setzeSicht(el, st.sicht.get(key).v);
  }
  function zeigeText(text, mitWahl) {
    $('flaeche').innerHTML = `<div class="g-leer-text">${esc(text)}${mitWahl ? ` <button type="button" class="g-knopf-wahl" data-waehle="${esc(mitWahl)}">${GRAPH_TEXT.waehlen}</button>` : ''}</div>`;
  }

  // ---- polling
  async function hole() {
    if (st.laeuft) return;
    st.laeuft = true;
    const key = schluessel();
    try {
      const [s, p] = await Promise.all([holeJson(url()), holeJson('/graph/plaetze').catch(() => null)]);
      if (key !== schluessel()) return;   // the person went elsewhere while the answer was on its way
      if (p?.code === 200 && Array.isArray(p.j?.plaetze)) {
        st.plaetze = p.j.plaetze;
        st.namen = Object.fromEntries(p.j.plaetze.map((x) => [x.id, x.graph ?? '']));
      }
      if (st.ebene === 'block') {
        const name = st.namen[st.platz] ?? '';
        if (name !== st.graphName) { st.graphName = name; setzePfad(); }
      }
      const roh = JSON.stringify([s.code, s.j, st.namen]);
      if (roh === st.letzte) return;   // nothing changed: leave the drawing (and the pan) alone
      st.letzte = roh;
      if (s.code === 200 && s.j?.knoten) {
        st.antwort = s.j;
        if (st.ebene === 'pult') for (const k of s.j.knoten) for (const id of k.platz_ids ?? []) if (k.art === 'container') st.platzContainer[id] = k.id;
        zeichne(s.j);
      } else if (s.code === 404 && s.j?.fehler === 'kein_graph') zeigeText(GRAPH_TEXT.leerPlatz, st.platz);
      else zeigeText(s.j?.text || FEHLER_SATZ[s.j?.fehler] || s.j?.fehler || GRAPH_TEXT.kaputt, null);
    } catch (e) {
      if (key === schluessel()) { st.letzte = ''; zeigeText(`${GRAPH_TEXT.kaputt}: ${e.message}`, null); }
    } finally { st.laeuft = false; }
  }
  const starte = () => { if (st.timer) return; st.timer = setInterval(() => { void hole(); }, takt); };
  const stoppe = () => { clearInterval(st.timer); st.timer = null; };

  // ---- graph picker (the graph list of the page, loading through POST /graph/platz)
  function oeffneWaehler(id) {
    const platz = st.plaetze.find((p) => p.id === id);
    const w = $('waehler');
    w.hidden = false;
    if (!platz || !platz.arten?.length) { w.innerHTML = `<div class="g-w-text">${esc(id)}: ${GRAPH_TEXT.keinePlatz}</div><button type="button" data-w="zu">Close</button>`; return; }
    const aktuell = platz.graph ?? '';
    const optionen = waehlerOptionen(platz, graphenListe() ?? []);
    w.innerHTML = `<label>${esc(id)}</label><select data-w="wahl" aria-label="Graph for ${esc(id)}"><option value=""${aktuell ? '' : ' selected'}>${GRAPH_TEXT.aus}</option>`
      + `${optionen.map((o) => `<option value="${esc(o.name)}"${o.name === aktuell ? ' selected' : ''}${o.gesperrt ? ' disabled' : ''}>${esc(o.text)}</option>`).join('')}</select> <button type="button" data-w="zu">Close</button>`;
    w.dataset.platz = id;
  }
  const schliesseWaehler = () => { const w = $('waehler'); w.hidden = true; w.innerHTML = ''; };
  async function ladeInPlatz(id, name) {
    let r;
    try { r = await post('/graph/platz', { id, name: name || null }); } catch (e) { melde(`Page server unreachable: ${e.message}`, true); return; }
    const abgelehnt = graphAblehnung(r);
    if (abgelehnt) melde(`Graph refused: ${abgelehnt}`, true);
    schliesseWaehler();
    st.letzte = '';
    void hole();
  }

  // ---- input (delegated: the markup is replaced on every change)
  let zug = null;   // the pointer drag on the drawing
  wurzel.addEventListener('click', (e) => {
    if (zug?.bewegt) { zug = null; return; }   // a drag is no click
    const w = e.target.closest?.('[data-w]');
    if (w?.dataset.w === 'zu') { schliesseWaehler(); return; }
    const krume = e.target.closest?.('[data-krume]');
    if (krume) {
      const p = st.pfad[Number(krume.dataset.krume)];
      if (p.waehler) oeffneWaehler(p.waehler);
      else if (p.ebene === 'pult') geheNach('pult');
      else if (p.ebene === 'modul') geheNach('modul', { container: p.container });
      return;
    }
    const wahl = e.target.closest?.('[data-waehle]');
    if (wahl) { oeffneWaehler(wahl.dataset.waehle); return; }
    const badge = e.target.closest?.('.g-badge');
    if (badge) {
      const id = badge.dataset.platz, name = badge.dataset.graph;
      if (!name) { oeffneWaehler(id); return; }
      const container = st.ebene === 'modul' ? st.container : (st.platzContainer[id] ?? null);
      geheNach('block', { platz: id, container: container && pultPlaceIds.includes(container) ? container : null, graphName: name });
      return;
    }
    const gehe = e.target.closest?.('[data-gehe]');
    if (gehe) geheNach('modul', { container: gehe.dataset.gehe });
  });
  wurzel.addEventListener('change', (e) => {
    const s = e.target.closest?.('[data-w="wahl"]');
    if (s) void ladeInPlatz($('waehler').dataset.platz, s.value);
  });
  // pan: drag on the drawing; zoom: wheel around the cursor. Both only change the viewBox of the current level, which is kept across polls.
  const meet = (v, r) => { const s = Math.max(v.b / r.width, v.h / r.height); return { s, ox: (r.width - v.b / s) / 2, oy: (r.height - v.h / s) / 2 }; };
  wurzel.addEventListener('pointerdown', (e) => {
    const svg = e.target.closest?.('[data-g="svg"]');
    if (!svg || (e.button ?? 0) !== 0) return;
    zug = { svg, x: e.clientX, y: e.clientY, bewegt: false, v: { ...st.sicht.get(schluessel()).v } };
  });
  wurzel.addEventListener('pointermove', (e) => {
    if (!zug) return;
    const dx = e.clientX - zug.x, dy = e.clientY - zug.y;
    if (!zug.bewegt && Math.hypot(dx, dy) < 4) return;
    if (!zug.bewegt) zug.svg.setPointerCapture?.(e.pointerId);   // capture only once it is a drag: a plain click must still reach its badge
    zug.bewegt = true;
    const eintrag = st.sicht.get(schluessel());
    const { s } = meet(zug.v, rechteck(zug.svg));
    eintrag.v = { ...zug.v, x: zug.v.x - dx * s, y: zug.v.y - dy * s };
    eintrag.beruehrt = true;
    setzeSicht(zug.svg, eintrag.v);
  });
  const ende = () => { if (zug && !zug.bewegt) zug = null; else if (zug) setTimeout(() => { zug = null; }, 0); };   // the click that follows a drag still sees `bewegt`
  wurzel.addEventListener('pointerup', ende);
  wurzel.addEventListener('pointercancel', ende);
  wurzel.addEventListener('wheel', (e) => {
    const svg = e.target.closest?.('[data-g="svg"]');
    const eintrag = svg && st.sicht.get(schluessel());
    if (!eintrag) return;
    e.preventDefault?.();
    const r = rechteck(svg), v = eintrag.v, g = eintrag.grenzen;
    const faktor = Math.exp((e.deltaY ?? 0) * 0.0015);
    const b = Math.min(g.b * 4, Math.max(g.b / 40, v.b * faktor)), k = b / v.b;
    const { s, ox, oy } = meet(v, r);
    const cx = v.x + ((e.clientX ?? r.left) - r.left - ox) * s, cy = v.y + ((e.clientY ?? r.top) - r.top - oy) * s;   // the point under the cursor stays put
    eintrag.v = { x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k, b, h: v.h * k };
    eintrag.beruehrt = true;
    setzeSicht(svg, eintrag.v);
  }, { passive: false });

  setzePfad();
  return {
    zeige() { st.sichtbar = true; st.letzte = ''; void hole(); starte(); },
    verberge() { st.sichtbar = false; stoppe(); schliesseWaehler(); },
    zustand: st,
    hole,
  };
}
