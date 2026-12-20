// PRODUCTION (ADR 049): the automatic element description of a plugin's parameters. One pure module for the page (plugin_panel.js), the page server
// (plugins/plugin_panel_build.ts) and the tests. Input: the rows the host lists, joined with the host's description (see plugins/parameter_lines.ts):
//   {index, name, min, max, vorgabe, einheit, wert, symbol?, gruppe?, typ?: 'eingang'|'ausgang', hints?: [names], art?: 'schalter'|'liste'|'ganzzahl'|'stetig',
//    stufen?: [labels], schritte?: n, kurve?: 'log'}
// Output: one descriptor per control row ({q, id, label, art, ...}) and the sections of the panel. The stored plugin state and the parameter indices
// are never touched: a control binds the row's index, nothing else.
export const PANEL_MAX = 64;      // controls on a panel (the rest stays reachable through the list)
export const BOX_MAX = 8;         // controls per section: a box is whole on a controller page
export const SPIELEN_MAX = 8;     // controls that play: the eight encoders of a Launchkey page
const kuerze = (s, n) => { const t = String(s ?? ''); return t.length <= n ? t : t.slice(0, n).trimEnd(); };
const endlich = (x) => typeof x === 'number' && Number.isFinite(x);

/** the stage names of a row as the panel's selector shows them (2..8), else null: `stufen` as texts, or `schritte` as a count (the integers min..min+n-1 the plugin takes) */
export function stufenVon(q) {
  if (Array.isArray(q?.stufen) && q.stufen.length >= 2 && q.stufen.length <= 8) return q.stufen.map((o, i) => kuerze(String(o).trim() || String(i + 1), 12));
  if (Number.isInteger(q?.schritte) && q.schritte >= 2 && q.schritte <= 8) return Array.from({ length: q.schritte }, (_, i) => String(endlich(q.min) ? Math.round(q.min) + i : i + 1));
  return null;
}

/** a stage name as a scale label of at most 6 characters: the list prefix ("a - ") and the word "note" go, "(Triplet)" becomes "T" */
export function kurzStufe(text, i = 0) {
  let t = String(text ?? '').trim().replace(/^[a-z0-9]{1,2}\s+-\s+/i, '').replace(/\s+notes?\b/i, '').replace(/\s*\(triplet\)/i, 'T').trim();
  if (!t) t = String(i + 1);
  return kuerze(t.replace(/\s+/g, ''), 6) || String(i + 1);
}

const label = (q) => kuerze(String(q.name ?? '').trim() || `Param ${q.index}`, 24);
const saubere = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 22);

/** is the row a control? Outputs (meters) and read-only parameters are shown by the plugin, not set from the panel */
export function istRegler(q) {
  return !!q && q.index !== undefined && q.index !== null && q.typ !== 'ausgang' && !(Array.isArray(q.hints) && q.hints.includes('read_only'));
}

/** how the row is controlled: 'schalter' | 'waehler' (selector, 2..8 stages) | 'rastknopf' (knob drawn as select, 9..16) | 'stufenknopf' (knob with 17..128 stages) | 'knopf' */
export function artVon(q) {
  const st = stufenVon(q);
  if (q.art === 'schalter') return { art: 'schalter', steps: 2 };
  if (st) return { art: 'waehler', steps: st.length, optionen: st };
  const n = Array.isArray(q.stufen) ? q.stufen.length : Number.isInteger(q.schritte) ? q.schritte : 0;
  if (n >= 9 && n <= 16) {
    const namen = Array.isArray(q.stufen) ? q.stufen.map((s, i) => kurzStufe(s, i)) : Array.from({ length: n }, (_, i) => String(endlich(q.min) ? Math.round(q.min) + i : i + 1).slice(0, 6));
    return { art: 'rastknopf', steps: n, namen };
  }
  if (n >= 17 && n <= 128) return { art: 'stufenknopf', steps: n };
  return { art: 'knopf' };
}

// words that make a parameter a playing one, best first; a parameter without a hit plays only when the panel has fewer than SPIELEN_MAX hits
const SPIEL_WOERTER = [/dry.?wet|\bmix\b|\bwet\b/i, /cut.?off|\bfreq/i, /resonance|\breso|\bq\b/i, /feedback/i, /\btime\b|\bdelay\b|\bdivis/i, /decay|release|\bsize\b|\broom\b/i,
  /drive|distort|\bgain\b|\blevel\b|\bvolume\b/i, /attack/i, /\brate\b|\bspeed\b|\bdepth\b|amount/i, /thresh|\bratio\b/i, /\btone\b|\bbright|\bwidth\b/i];
const SETUP_WOERTER = /bypass|enable|\binvert\b|\bon\/off\b|sync\b|dotted|\bmode\b|\bphase\b/i;

/** the rows chosen as playing (at most SPIELEN_MAX): the word list in its order, then the rest in the plugin's own order; switches that look like setup never play */
export function spielIndizes(zeilen) {
  const frei = zeilen.filter((q) => !(artVon(q).art === 'schalter' && SETUP_WOERTER.test(String(q.name ?? q.symbol ?? ''))));
  const gewaehlt = [];
  for (const re of SPIEL_WOERTER) for (const q of frei) if (gewaehlt.length < SPIELEN_MAX && !gewaehlt.includes(q) && re.test(String(q.name ?? q.symbol ?? ''))) gewaehlt.push(q);
  for (const q of frei) if (gewaehlt.length < SPIELEN_MAX && !gewaehlt.includes(q) && artVon(q).art !== 'schalter') gewaehlt.push(q);
  return gewaehlt;
}

/** the control rows of a list, at most PANEL_MAX: the playing ones first, then the plugin's order; returned in the plugin's order */
export function reglerZeilen(liste) {
  const alle = (Array.isArray(liste) ? liste : []).filter(istRegler);
  if (alle.length <= PANEL_MAX) return alle;
  const spiel = spielIndizes(alle), rest = alle.filter((q) => !spiel.includes(q));
  const nehmen = new Set([...spiel, ...rest].slice(0, PANEL_MAX));
  return alle.filter((q) => nehmen.has(q));
}

/** the sections: the plugin's own groups, else a shared first word of the names, else blocks of BOX_MAX. A group over BOX_MAX is cut into blocks. [{title, rows}] */
export function gruppiere(zeilen) {
  const teile = (titel, rows) => {
    const aus = [];
    for (let i = 0; i * BOX_MAX < rows.length; i++) aus.push({ titel: rows.length > BOX_MAX ? `${kuerze(titel, 20)} ${i + 1}` : titel, rows: rows.slice(i * BOX_MAX, (i + 1) * BOX_MAX) });
    return aus;
  };
  const nach = (schluessel) => {
    const m = new Map();
    for (const q of zeilen) { const k = schluessel(q); if (!m.has(k)) m.set(k, []); m.get(k).push(q); }
    return m;
  };
  const gruppen = nach((q) => String(q.gruppe ?? '').trim());
  const benannt = [...gruppen].filter(([t]) => t !== ''), ohne = gruppen.get('') ?? [];
  // the plugin's own groups win when at least two of them hold half of the rows or more; a few rows of the root group (Bypass, Program) do not discard them: they follow as OTHER
  if (benannt.length >= 2 && benannt.reduce((n, [, r]) => n + r.length, 0) * 2 >= zeilen.length) {
    return [...benannt.flatMap(([t, r]) => teile(kuerze(t, 24), r)), ...(ohne.length ? teile('OTHER', ohne) : [])];
  }
  const wort = nach((q) => { const w = String(q.name ?? '').trim().split(/\s+/); return w.length >= 2 ? w[0] : ''; });
  const mehrere = [...wort].filter(([k, r]) => k && r.length >= 2);
  if (mehrere.length >= 2 && mehrere.reduce((n, [, r]) => n + r.length, 0) >= zeilen.length * 0.6) {   // most rows share a leading word: those words are the boxes
    const aus = [], uebrig = [];
    for (const [k, r] of wort) { if (k && r.length >= 2) aus.push(...teile(k, r)); else uebrig.push(...r); }
    if (uebrig.length) aus.push(...teile('OTHER', uebrig));
    return aus;
  }
  const aus = [];
  for (let s = 0; s * BOX_MAX < zeilen.length; s++) {
    const von = s * BOX_MAX + 1, teil = zeilen.slice(s * BOX_MAX, (s + 1) * BOX_MAX);
    aus.push({ titel: `PARAMETERS ${von}-${von + teil.length - 1}`, rows: teil });
  }
  return aus;
}

/** one control of the panel for a row, with the element description (ADR 046): steps, display, role, prio, short */
export function reglerVon(q, { id, spiel = null } = {}) {
  const a = artVon(q);
  const c = { id: id ?? `p${saubere(q.index)}`, label: label(q), bind: { param: String(q.index) } };
  const wert = endlich(q.wert) ? Math.min(1, Math.max(0, q.wert)) : null;
  if (a.art === 'waehler') {
    c.type = 'selector'; c.options = a.optionen; c.steps = a.steps; c.display = 'select';
    c.default = Math.min(a.steps - 1, Math.max(0, Math.round((wert ?? 0) * (a.steps - 1))));
  } else if (a.art === 'schalter') {
    c.type = 'switch'; c.steps = 2;
    if (wert !== null) c.default = wert >= 0.5 ? 1 : 0;
  } else {
    c.type = 'knob';
    if (wert !== null && wert !== 0.5) c.default = wert;
    if (q.einheit) c.unit = kuerze(q.einheit, 8);
    if (a.art === 'rastknopf') { c.steps = a.steps; c.display = 'select'; c.scale = { labels: a.namen }; }
    else if (a.art === 'stufenknopf') c.steps = a.steps;
  }
  if (spiel !== null) { c.role = 'play'; c.prio = spiel; } else c.role = 'setup';
  c.short = kuerze(label(q).toUpperCase(), 12);
  return c;
}

/** The sections of the automatic panel of a list: [{id, title, cols, role, controls}]. Control ids come from the plugin's symbol when it has one (unique, else `p<index>`). */
export function abschnitte(liste) {
  const rows = reglerZeilen(liste);
  const spiel = spielIndizes(rows);
  const ids = new Set();
  const idVon = (q) => {
    const s = saubere(q.symbol);
    const id = s && /^[a-z0-9]/.test(s) ? s : `p${saubere(q.index)}`;
    if (!ids.has(id)) { ids.add(id); return id; }
    const neu = `p${saubere(q.index)}`; ids.add(neu); return neu;
  };
  return gruppiere(rows).map((g, i) => {
    const controls = g.rows.map((q) => reglerVon(q, { id: idVon(q), spiel: spiel.includes(q) ? spiel.indexOf(q) + 1 : null }));
    return { id: `s${i + 1}`, title: kuerze(g.titel, 24), cols: Math.min(4, controls.length), role: controls.some((c) => c.role === 'play') ? 'play' : 'setup', controls };
  });
}
