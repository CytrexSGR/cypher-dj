// Preset browser panel (package 1.16 "Browser"): list, filter by device, origin, tag and description, search, save current with a
// description, apply, rename, delete.
// Talks only to /presets (presets/area.ts). Pure parts first (tested in tests/presets_page.test.mjs without a browser), then the
// panel class, which renders with innerHTML and listens by delegation on its root, so it needs nothing but that one element.
// What "current values" and "apply" mean depends on where the panel sits; the page passes both in (host.aktuell, host.anwenden).
// The page imports it (app.js, 1.16 preset browser).
import { htmlText, werkzeugAnfrage } from './effects.js';
import { entityAlternation, pultStreamKind, pultStreamNumbers } from './pult.js';
import { anzeigeVon } from './instrument_groups.js';
import { deviceName, deviceShort, deviceTip, knownTitle, learnNames } from './device_names.js';
import { stromKanal } from './kanaele.js';
import { oeffneInstrumentWahl } from './instrument_choice.js';   // the graph of a Baukasten preset is chosen in the shared picker (it hides the hidden duplicates itself)
import { planMitFrage } from './preset_graph_frage.js';   // D28: a sound of another instrument asks to load it
import { bestaetige } from './dock/bestaetigen.js';
import { PRESET_TYP, presetNutzlast } from './production/preset_target.js';   // 1.16 rest U7: the drag payload (pure, shared with the drop side)

export const HERKUNFT_TEXT = { nutzer: 'MINE', werk: 'FACTORY' };
export const TYP_TEXT = { effekt: 'Effect', instrument: 'Instrument' };
export const FEHLER_TEXT = {   // short page texts; the server's own `text` wins when it sends one
  json_kaputt: 'file damaged', schema_unbekannt: 'newer format', preset_ungueltig: 'file damaged', zu_gross: 'file too large',
  beschreibung_ungueltig: 'description not valid',
};
// Labels of the description fields (the identifiers stay German, the page speaks English)
export const FELD_TEXT = { art: 'kind', unterart: 'sub-kind', charakter: 'character', genre: 'genre', einsatz: 'use', energie: 'energy', text: 'sentence', beschreibung: 'description', familie: 'kind' };
// Prefilled kind when saving a preset of a device (DECISIONS.md D15); only a suggestion, the user may pick another kind of the family
export const VORGABE_ART = { komp: 'compressor', eq: 'eq', hall: 'reverb', saett: 'saturation', rb338: 'bass',
  gate: 'compressor', multiband: 'compressor', 'kanal-limiter': 'compressor', utility: 'utility' };   // A8: the kern mix tools (no gate or limiter kind in the vocabulary)

// D30: where the DJ view takes SAVE CURRENT of a Surge preset from (null: another device, the page sends its values)
export const surgeZiele = (geraet) => (geraet === 'surge' ? [[stromKanal(2), 'Bass'], [stromKanal(3), 'Melody']].map(([kanal, name]) => ({ wert: kanal, text: `${name} instrument (${kanal})`, ziel: { art: 'kanal', kanal } })) : null);
/** What the panel says after a save; a Surge state kept as it was heard names its peak when it passes -1 dBFS. */
export function speicherText(name, j) {
  const laut = j?.hinweise?.includes('pegel_spitze') && typeof j.spitze_db === 'number';
  return `Saved ${name}${laut ? `. It peaks at ${j.spitze_db > 0 ? '+' : ''}${j.spitze_db.toFixed(1)} dBFS and can clip on a loud part: lower the Surge volume and save again` : ''}`;
}

export const presetId = (e) => `${e.herkunft}/${e.geraet}/${e.slug}`;
// The device group matches PRESET_ID of the server (presets/preset_id.ts): device ids carry hyphens ("kanal-limiter").
export function teileId(id) {
  const m = /^(werk|nutzer)\/([a-z0-9-]+)\/([a-z0-9][a-z0-9-]{0,47})$/.exec(String(id));
  return m ? { herkunft: m[1], geraet: m[2], slug: m[3] } : null;
}
/** The register id the server routes take ("werk:komp/drum-bus") from the page id ("werk/komp/drum-bus"); null for a malformed one. */
export function registerId(id) { const t = teileId(id); return t ? `${t.herkunft}:${t.geraet}/${t.slug}` : null; }
export const presetPfad = (id, was = '') => { const t = teileId(id); return t ? `/presets/${t.herkunft}/${t.geraet}/${t.slug}${was}` : null; };

// Same folding as presets/model.ts falte(): lower case, umlauts spelled out, accents dropped
export function falte(s) {
  return String(s ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '');
}
// A tag of a graph preset (device baukasten) that names a graph: the person reads that graph's title, the tag itself stays the value
const namesGraph = (e, tag) => e.geraet === 'baukasten' && (knownTitle(tag) ?? tag) !== tag;
const tagHtml = (tag) => (tag.graph ? htmlText(deviceShort(tag.tag)) : htmlText(tag.tag));
const tagTip = (tag) => (tag.graph ? ` title="${htmlText(deviceTip(tag.tag))}"` : '');

// Same search rule as presets/model.ts suchWoerter() and heuhaufen() (the list from the server carries no note)
const suchWoerter = (q) => falte(q).replace(/_/g, ' ').split(/\s+/).filter(Boolean);
function heuhaufen(e, geraete) {
  const b = e.beschreibung;
  const titles = [e.graph, ...(e.tags ?? []).filter((t) => namesGraph(e, t))].map((g) => knownTitle(g) ?? '');   // the preset is found by the title of its graph as well
  const teile = [e.name, ...(e.tags ?? []), ...titles, e.geraet, geraete.find((g) => g.id === e.geraet)?.titel ?? ''];
  if (b) teile.push(b.text, b.art, b.unterart, ...b.charakter, ...b.genre, ...b.einsatz);
  return falte(teile.join(' ')).replace(/_/g, ' ');
}

// The page filter holds single words from its selects (art, charakter, genre, einsatz) and a minimum energy. In the server's filter
// shape (model.ts Filter, GET /presets query) that is a one-word list each and energie {min}.
export function alsServerFilter(f) {
  const aus = {};
  for (const k of ['q', 'tag', 'geraet', 'herkunft']) if (f[k]) aus[k] = f[k];
  for (const k of ['art', 'charakter', 'genre', 'einsatz']) if (f[k]) aus[k] = [f[k]];
  if (f.energie) aus.energie = { min: Number(f.energie) };
  return aus;
}
// The rating filter of the browser column. `sterne` on an entry (set by browser/sektion_presets.js): 1 to 5, 0 = a favourite without a rating, absent = neither.
// 'ohne' = not rated yet; '1' also shows the favourites without a rating, since somebody marked them.
export const STERNE_FILTER = [['1', '★ and up'], ['2', '★★ and up'], ['3', '★★★ and up'], ['4', '★★★★ and up'], ['5', '★★★★★'], ['ohne', 'Not rated']];
const sterneDurch = (e, f) => (f === 'ohne' ? !e.sterne : f === '1' ? e.sterne !== undefined : (e.sterne ?? 0) >= Number(f));
const hatBeschreibungsFilter = (f) => !!(f.art || f.charakter || f.genre || f.einsatz || f.energie);

// A tag chip of "Search everything" on a preset, the rule of tags/bezuege.ts presetTags()
function traegtTag(e, tag) {
  const art = tag.slice(0, tag.indexOf(':')), wort = tag.slice(art.length + 1), b = e.beschreibung;
  if (art === 'frei') return (e.tags ?? []).includes(wort);
  if (art === 'typ') return b?.art === wort || b?.unterart === wort;
  if (art === 'energie') return String(b?.energie) === wort;
  return ['charakter', 'genre', 'einsatz'].includes(art) && !!b?.[art]?.includes(wort);
}
// Instant filter in the page over the list the server sent (same rule as passt() in presets/model.ts, without the note). `f.alle` = {text, tags} is the
// search field at the top of the browser, on top of the section's own filters.
export function filtere(liste, f, geraete = []) {
  const woerter = [...suchWoerter(f.q), ...suchWoerter(f.alle?.text)], chips = f.alle?.tags ?? [];
  return liste.filter((e) => {
    if (f.geraet && e.geraet !== f.geraet) return false;
    if (f.herkunft && e.herkunft !== f.herkunft) return false;
    if (f.sterne && !sterneDurch(e, f.sterne)) return false;
    if (e.fehler && (woerter.length || f.tag || chips.length)) return false;   // a damaged file has no searchable content (as store.ts liste)
    if (f.tag && !(e.tags ?? []).includes(f.tag)) return false;
    if (!chips.every((t) => traegtTag(e, t))) return false;
    if (hatBeschreibungsFilter(f)) {
      const b = e.beschreibung;
      if (!b) return false;
      if (f.art && b.art !== f.art) return false;
      if (f.charakter && !b.charakter.includes(f.charakter)) return false;
      if (f.genre && !b.genre.includes(f.genre)) return false;
      if (f.einsatz && !b.einsatz.includes(f.einsatz)) return false;
      if (f.energie && b.energie < Number(f.energie)) return false;
    }
    if (woerter.length === 0) return true;
    const heu = heuhaufen(e, geraete);
    return woerter.every((w) => heu.includes(w));
  });
}
// Tags of the presets the device and origin filters leave, sorted, each once
export function tagsVon(liste, f = {}) {
  const s = new Set();
  for (const e of liste) if ((!f.geraet || e.geraet === f.geraet) && (!f.herkunft || e.herkunft === f.herkunft)) for (const t of e.tags ?? []) s.add(t);
  return [...s].sort();
}

// The tag bar shows them most frequent first, then by alphabet. Counted over what the other filters leave; the chosen tag itself does
// not count, so picking one does not reshuffle the bar. Which tags exist is tagsVon (device and origin), whatever the search says.
export function tagsNachHaeufigkeit(liste, f = {}, geraete = []) {
  const anzahl = new Map(tagsVon(liste, f).map((t) => [t, 0]));
  for (const e of filtere(liste, { ...f, tag: '' }, geraete)) for (const t of new Set(e.tags ?? [])) if (anzahl.has(t)) anzahl.set(t, anzahl.get(t) + 1);
  return [...anzahl].map(([tag, n]) => ({ tag, anzahl: n })).sort((a, b) => b.anzahl - a.anzahl);   // stable sort over the alphabetic order
}

export const TAG_ZEILEN = 3;   // rows of the folded tag bar, the key for the rest included
// Which chips the folded bar keeps (true = shown). chips: [{breite, zaehlt, fest}] in bar order. All of them when they wrap into the
// rows; otherwise the pinned one plus the longest run from the front that still leaves room for the key (taste: its width).
export function tagsSichtbar(chips, { breite, luecke, zeilen, taste }) {
  const passt = (weiten) => {
    let reihen = 1, x = 0;
    for (const w of weiten) {
      if (x && x + luecke + w > breite + 0.01) { reihen++; x = w; } else x += (x ? luecke : 0) + w;
    }
    return reihen <= zeilen;
  };
  if (passt(chips.map((c) => c.breite))) return chips.map(() => true);
  const an = chips.map((c) => !!c.fest);
  for (let i = 0; i < chips.length; i++) {
    if (an[i] || !chips[i].zaehlt) continue;
    an[i] = true;
    if (!passt([...chips.filter((_, j) => an[j]).map((c) => c.breite), taste])) { an[i] = false; break; }
  }
  return an;
}
const tagTasteHtml = (offen, n) => (offen ? 'Fewer tags <span aria-hidden="true">▴</span>' : `${n} more ${n === 1 ? 'tag' : 'tags'} <span aria-hidden="true">▾</span>`);
// The chips stand in a box of their own, the key behind it: unfolded the box scrolls and the key covers no chip; folded the box has no box
// (display: contents), so chips and key wrap together. When no listed preset carries a tag (a search without a hit) only the chosen one
// stays, so that it can be let go: a key for "the rest" would stand there alone.
function tagLeisteHtml(tags, gewaehlt, offen) {
  const treffer = tags.some((t) => t.anzahl > 0);
  const chips = (treffer ? tags : tags.filter((t) => t.tag === gewaehlt)).map((e) => { const { tag: t, anzahl } = e; return `<button data-preset-aktion="tag" data-preset-tag="${htmlText(t)}" data-preset-n="${anzahl}" class="chip chip-klein${t === gewaehlt ? ' an' : ''}" aria-pressed="${t === gewaehlt}"${tagTip(e)}>${tagHtml(e)}</button>`; });
  const taste = treffer ? `<button type="button" data-preset-aktion="tags-mehr" class="preset-tags-mehr tb tb-klein" aria-expanded="${offen}" title="${offen ? 'Show only the most frequent tags' : 'Show all tags'}">${tagTasteHtml(offen, tags.length)}</button>` : '';
  return `<div class="preset-tagleiste${offen && treffer ? ' offen' : ''}" role="group" aria-label="Tags">${chips.length ? `<div class="preset-tagkasten">${chips.join('')}</div>${taste}` : ''}</div>`;
}
const RING = 3;   // px of room inside the chip box for the focus ring (presets.css: its padding)
// What orders the words of the bar: every filter but the chosen tag (tagsNachHaeufigkeit)
const filterOhneTag = ({ tag, ...rest }) => JSON.stringify(rest);
// Is the chip wholly inside what the box shows?
const imKasten = (chip, kasten) => { const c = chip.getBoundingClientRect(), k = kasten.getBoundingClientRect(); return c.top >= k.top && c.bottom <= k.bottom; };

// One value for the detail list: numbers rounded to what a knob shows, switches on/off, choices as they are
export function wertText(def, w) {
  if (!def) return String(w);
  if (def.art === 'schalter') return w ? 'on' : 'off';
  if (def.art === 'auswahl') return String(w);
  const n = Number(w);
  if (def.einheit === 'gain') return n > 0 ? `${(20 * Math.log10(n)).toFixed(1)} dB` : '-inf dB';
  const t = Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2);
  return def.einheit ? `${t} ${def.einheit}` : t;
}
export function werteZeilen(preset, geraet) {
  return Object.entries(preset.werte ?? {}).map(([name, w]) => {
    const p = geraet?.parameter.find((x) => x.name === name);
    return { name, titel: p?.titel ?? name, text: wertText(p?.def, w) };
  });
}

export function fehlerText(antwort) {
  const j = antwort?.j ?? {};
  if (j.fehler === 'beschreibung_ungueltig' && j.details) return 'the description needs fixing (see below)';
  return j.text ?? FEHLER_TEXT[j.fehler] ?? `refused (${j.fehler ?? antwort?.code ?? 'no answer'})`;
}

// Vocabulary words are shown with a space for "_" (deep_house → deep house); the value sent stays the word itself
export const wortText = (w) => String(w).replace(/_/g, ' ');
export const energieText = (n) => `${'●'.repeat(n)}${'○'.repeat(Math.max(0, 5 - n))}`;

// One description error as a sentence with the admissible words, for the save form (details from the server, or from pruefeEntwurf)
export function beschreibungsFehlerText(d) {
  const feld = FELD_TEXT[d.feld] ?? d.feld;
  const wert = d.wert === undefined ? '' : JSON.stringify(d.wert);
  const satz = {
    fehlt: `${feld}: missing`,
    unbekanntes_wort: `${feld}: ${wert} is not in the vocabulary`,
    unbekanntes_feld: `${feld}: not a description field`,
    doppelt: `${feld}: ${wert} given twice`,
    anzahl: `${feld}: wrong number of words`,
    widerspruch: `${feld}: ${Array.isArray(d.wert) ? d.wert.join(' and ') : wert} contradict each other`,
    bereich: `${feld}: ${wert} is out of range`,
    laenge: `${feld}: wrong length`,
    satz: `${feld}: must be exactly one sentence ending in . ! or ?`,
    familie: `${feld}: ${wert} does not fit this device`,
    typ: `${feld}: wrong type`,
  }[d.code] ?? `${feld}: ${d.code}`;
  return d.erlaubt?.length ? `${satz}. Allowed: ${d.erlaubt.map(wortText).join(', ')}` : satz;
}

// The save form as typed: lists are words separated by commas or spaces. Kept as text until saved, so a typo stays visible.
export const ENTWURF_FELDER = ['name', 'tags', 'art', 'unterart', 'charakter', 'genre', 'einsatz', 'energie', 'text'];
export const leererEntwurf = (art = '') => ({ name: '', tags: '', art, unterart: '', charakter: '', genre: '', einsatz: '', energie: '', text: '' });
const woerter = (s) => String(s ?? '').split(/[\s,]+/).map((w) => w.trim()).filter(Boolean);
export function beschreibungAusEntwurf(e) {
  return { art: e.art ?? '', unterart: e.unterart ?? '', charakter: woerter(e.charakter), genre: woerter(e.genre), einsatz: woerter(e.einsatz),
    energie: e.energie === '' || e.energie === undefined ? undefined : Number(e.energie), text: String(e.text ?? '').trim() };
}
// Quick check in the page before sending, against the vocabulary from GET /presets/vokabular: required fields and words from the
// lists, with the allowed words. Counts, opposites and the one-sentence rule are left to the server, whose answer has the same shape.
export function pruefeEntwurf(b, vok, typ) {
  const f = [];
  if (!vok) return f;
  const fam = vok.inhalt.familien;
  const arten = typ ? Object.keys(fam[typ] ?? {}) : [...Object.keys(fam.instrument), ...Object.keys(fam.effekt)];
  if (!b.art) f.push({ feld: 'art', code: 'fehlt', erlaubt: arten });
  else if (!arten.includes(b.art)) f.push({ feld: 'art', code: 'unbekanntes_wort', wert: b.art, erlaubt: arten });
  const unter = fam.instrument[b.art] ?? fam.effekt[b.art];
  if (unter && !b.unterart) f.push({ feld: 'unterart', code: 'fehlt', erlaubt: unter });
  else if (unter && !unter.includes(b.unterart)) f.push({ feld: 'unterart', code: 'unbekanntes_wort', wert: b.unterart, erlaubt: unter });
  for (const k of ['charakter', 'genre', 'einsatz']) {
    if (k !== 'genre' && b[k].length === 0) f.push({ feld: k, code: 'fehlt', erlaubt: vok.inhalt[k] });
    for (const w of b[k]) if (!vok.inhalt[k].includes(w)) f.push({ feld: k, code: 'unbekanntes_wort', wert: w, erlaubt: vok.inhalt[k] });
  }
  if (b.energie === undefined) f.push({ feld: 'energie', code: 'fehlt', erlaubt: [`${vok.inhalt.energie.min}..${vok.inhalt.energie.max}`] });
  if (!b.text) f.push({ feld: 'text', code: 'fehlt' });
  return f;
}

// The kern's built-in channel compressor (POST /regler <kanal>/komp/<feld>) has the same ranges as the Cypher Komp plugin but its own
// field names; knee, external sidechain and its high-pass do not exist there (knee fixed at 6 dB, mixer_dynamik.cpp komp_block).
// DECISIONS.md D9: a komp preset applied to a channel strip sets these six fields and skips the rest.
export const KERN_KOMP = { thresh: 'schwelle', ratio: 'ratio', attack: 'attack', release: 'release', makeup: 'makeup', mix: 'mix' };
export function kernKompAusPreset(werte) {
  const aus = {}, uebrig = [];
  for (const [name, w] of Object.entries(werte ?? {})) { if (KERN_KOMP[name]) aus[KERN_KOMP[name]] = w; else uebrig.push(name); }
  return { felder: aus, uebrig };
}
// 1.16 rest U3b (F1): a CHANNEL target is applied from the server's plan, not from the copies above: POST /presets/anwenden
// {id, ziel: {art: 'kanal', kanal}} answers {weg: 'regler', anfragen: [{pfad, nach}], uebersprungen}; the page then sends one
// POST /regler per request, as before. The copies above only decide which APPLY buttons are enabled; tests/presets_page.test.mjs
// holds them equal to the server mapping. `senden(pfad, daten)` is the host's POST ({code, j}).
// Returns {ok: true, anfragen, uebersprungen} or {ok: false, text}: a refusal carries the server's text and no requests.
// `id` is the REGISTER id ("werk:komp/drum-bus") that the panel hands to host.anwenden (registerId() of the page id).
export async function kanalPlanHolen(senden, id, kanal, opt = {}) {
  if (!/^(werk|nutzer):[a-z0-9-]+\/[a-z0-9][a-z0-9-]{0,47}$/.test(String(id))) return { ok: false, text: 'not a preset id', anfragen: [] };
  // D28: a sound of another instrument asks once whether to load it (opt: presetName, zielName, bestaetige); the answer then carries `graph` ({kanal, name}) to send first
  const { r, graph, abgelehnt } = await planMitFrage((body) => senden('/presets/anwenden', body), { id, ziel: { art: 'kanal', kanal } }, { presetName: opt.presetName, zielName: opt.zielName, bestaetige: opt.bestaetige });
  if (abgelehnt) return { ok: false, text: `${deviceName(graph)} was not loaded`, anfragen: [] };
  // D30: a Surge preset is no knob list but one state the bass or melody instrument loads
  if (r?.code === 200 && r.j?.weg === 'klang') return { ok: true, klang: { gruppe: r.j.gruppe, name: r.j.name }, anfragen: [], uebersprungen: [] };
  if (r?.code !== 200 || r.j?.weg !== 'regler' || !Array.isArray(r.j.anfragen)) return { ok: false, text: fehlerText(r), anfragen: [] };
  return { ok: true, anfragen: r.j.anfragen, uebersprungen: r.j.uebersprungen ?? [], ...(r.j.graph ? { graph: r.j.graph } : {}) };
}
// Applies a preset to a channel: the plan, then the graph (only when the plan carries one) and only after the core accepted it the knob requests, one by one,
// stopping at the first refusal. senden(pfad, daten) is the host's POST ({code, j}); regler(pfad, nach) sets one knob ({ok, text}). Returns {ok, text}.
// The core answers a graph load with a quittung: 2, 3 and 5 are accepted (page server graphSetzen), anything else (6 refused, no answer) sends no knob.
export async function kanalAnwenden({ senden, regler, id, kanal, kanalName, presetName, bestaetige }) {
  const plan = await kanalPlanHolen(senden, id, kanal, { presetName, zielName: kanalName ?? kanal, bestaetige });
  if (!plan.ok) return { ok: false, text: plan.text };
  if (plan.klang) {
    let r;
    try { r = await senden('/klang', { gruppe: plan.klang.gruppe, aktion: 'lade', name: plan.klang.name }); } catch (e) { return { ok: false, text: `not loaded: ${e.message}` }; }
    if (r?.code !== 200) return { ok: false, text: r?.j?.text ?? r?.j?.fehler ?? `HTTP ${r?.code}` };
    return { ok: true, text: [`channel ${kanalName ?? kanal}`, ...(r.j?.hinweise ?? [])].join('; ') };
  }
  if (plan.graph) {
    let r;
    try { r = await senden('/graph', plan.graph); } catch (e) { return { ok: false, text: `${deviceName(plan.graph.name)} was not loaded, no knob was set: ${e.message}` }; }
    const status = r?.j?.quittung?.status;
    if (r?.code !== 200 || ![2, 3, 5].includes(status)) {
      const grund = r?.code !== 200 ? (r?.j?.text ?? r?.j?.fehler ?? `HTTP ${r?.code}`) : (r?.j?.text ?? r?.j?.quittung?.grund ?? (r?.j?.quittung ? `status ${status}` : 'the core did not answer'));
      return { ok: false, text: `${deviceName(plan.graph.name)} was not loaded, no knob was set: ${grund}` };
    }
  }
  for (const a of plan.anfragen) { const r = await regler(a.pfad, a.nach); if (!r.ok) return { ok: false, text: r.text }; }
  const uebrig = plan.uebersprungen;
  return { ok: true, text: `channel ${kanalName ?? kanal}${plan.graph ? `; loaded ${deviceName(plan.graph.name)}` : ''}${uebrig.length ? `; not in the table: ${uebrig.join(', ')}` : ''}` };
}
export function presetAusKernKomp(lies) {   // lies(feld) → number | undefined
  const werte = {};
  for (const [name, feld] of Object.entries(KERN_KOMP)) { const w = lies(feld); if (typeof w === 'number' && Number.isFinite(w)) werte[name] = w; }
  return werte;
}

const optionen = (werte, gewaehlt, leer) => `<option value="">${htmlText(leer)}</option>${werte.map((w) => `<option value="${htmlText(w)}"${w === gewaehlt ? ' selected' : ''}>${htmlText(wortText(w))}</option>`).join('')}`;

function beschreibungKurz(b) {
  if (!b) return '';
  return `<span class="preset-art">${htmlText(wortText(b.art))} · ${htmlText(wortText(b.unterart))}</span>`
    + `<span class="preset-charakter">${b.charakter.map((w) => `<i class="chip-fest chip-klein">${htmlText(wortText(w))}</i>`).join('')}</span>`
    + `<span class="preset-energie" title="energy ${b.energie} of 5">${energieText(b.energie)}</span>`;
}

export function panelHtml(z) {
  const geraete = z.geraete ?? [];
  const vok = z.vok ?? null;
  const sichtbar = filtere(z.liste ?? [], z.filter, geraete);
  // the bar shows a title only when every preset that carries the tag means the graph ("lead" on an EQ preset is the word)
  const wordTags = new Set((z.liste ?? []).flatMap((e) => (e.tags ?? []).filter((t) => !namesGraph(e, t))));
  const tags = tagsNachHaeufigkeit(z.liste ?? [], z.filter, geraete).map((t) => ({ ...t, graph: !wordTags.has(t.tag) && knownTitle(t.tag) !== null }));
  const g = geraete.find((x) => x.id === z.filter.geraet);
  const kannSpeichern = !!(g && z.kannSpeichern?.(g.id));
  const ziehbar = !!z.ziehbar?.();                       // 1.16 rest U7: PRODUCTION (host.ziehbar)
  const ziele = g ? z.ziele?.(g.id) : null;              // PRODUCTION: the tracks / stages of the open project that carry this device (null: DJ view)
  const zielWahl = Array.isArray(ziele) ? (ziele.find((x) => x.wert === z.zielWahl) ?? ziele[0])?.wert : undefined;
  const aus = kannSpeichern ? '' : 'disabled';
  const ent = z.entwurf ?? leererEntwurf();
  const zeile = (e) => {
    const id = presetId(e), an = id === z.gewaehlt;
    const titel = geraete.find((x) => x.id === e.geraet)?.titel ?? e.geraet;
    const b = e.beschreibung;
    const hinweis = e.fehler ? fehlerText({ j: { fehler: e.fehler } }) : b ? `${b.text} Genre: ${b.genre.map(wortText).join(', ') || 'any'}. Use: ${b.einsatz.map(wortText).join(', ')}.` : 'Show values';
    const zieh = ziehbar && !e.fehler;   // 1.16 rest U7: in PRODUCTION a readable row is dragged onto a track or a stage
    return `<li class="preset-zeile${an ? ' an' : ''}${e.fehler ? ' kaputt' : ''}" data-preset-id="${htmlText(id)}"${zieh ? ' draggable="true" data-preset-ziehen' : ''}>
      <button class="preset-name" data-preset-aktion="waehlen" data-preset-id="${htmlText(id)}" title="${htmlText(hinweis)}">${htmlText(e.name)}</button>${z.zeilenSterne?.(e, id) ?? ''}
      <span class="preset-geraet">${htmlText(titel)}</span>
      <span class="preset-herkunft ${e.herkunft}">${HERKUNFT_TEXT[e.herkunft]}</span>${e.autor === 'cypher' ? '<span class="preset-autor" title="Saved by Cypher">by Cypher</span>' : ''}
      <span class="preset-beschreibung">${beschreibungKurz(b)}</span>
      <span class="preset-tags">${(e.tags ?? []).map((t) => { const tag = { tag: t, graph: namesGraph(e, t) }; return `<i class="chip-fest chip-klein"${tagTip(tag)}>${tagHtml(tag)}</i>`; }).join('')}${e.fehler ? `<i class="chip-fest chip-klein preset-fehler">${htmlText(FEHLER_TEXT[e.fehler] ?? e.fehler)}</i>` : ''}</span>
      <span class="preset-knoepfe">
        ${ziehbar ? '' : `<button class="tb tb-klein" data-preset-aktion="anwenden" data-preset-id="${htmlText(id)}" ${e.fehler || !z.kannAnwenden?.(e.geraet) ? 'disabled' : ''} title="Apply to the selected channel">APPLY</button>`}
        ${e.herkunft === 'nutzer' ? `<button class="tb tb-klein" data-preset-aktion="umbenennen" data-preset-id="${htmlText(id)}" ${e.fehler ? 'disabled' : ''} title="Rename">✎</button><button class="tb tb-klein tb-gefahr" data-preset-aktion="loeschen" data-preset-id="${htmlText(id)}" title="Delete (moved to the trash folder)">✕</button>` : ''}${z.zeilenZusatz?.(e, id) ?? ''}
      </span></li>`;
  };
  const d = z.detail, db = d?.beschreibung;
  const detail = d
    ? `<div class="preset-detail"><b>${htmlText(d.name)}</b>
      ${db ? `<p class="preset-satz">${htmlText(db.text)}</p><dl class="preset-bdl">
        <dt>Kind</dt><dd>${htmlText(wortText(db.art))} · ${htmlText(wortText(db.unterart))}</dd>
        <dt>Character</dt><dd>${db.charakter.map((w) => htmlText(wortText(w))).join(', ')}</dd>
        <dt>Genre</dt><dd>${db.genre.map((w) => htmlText(wortText(w))).join(', ') || 'any'}</dd>
        <dt>Use</dt><dd>${db.einsatz.map((w) => htmlText(wortText(w))).join(', ')}</dd>
        <dt>Energy</dt><dd title="${db.energie} of 5">${energieText(db.energie)}</dd></dl>` : ''}
      ${d.notiz ? `<p>${htmlText(d.notiz)}</p>` : ''}
      <dl>${werteZeilen(d, geraete.find((x) => x.id === d.geraet)).map((r) => `<dt title="${htmlText(r.name)}">${htmlText(r.titel)}</dt><dd>${htmlText(r.text)}</dd>`).join('')}</dl>
      ${d.verworfen?.length ? `<p class="preset-hinweis">Ignored (no longer in the plugin): ${d.verworfen.map(htmlText).join(', ')}</p>` : ''}</div>`
    : '';
  const I = vok?.inhalt;
  const alleArten = I ? [...Object.keys(I.familien.instrument), ...Object.keys(I.familien.effekt)] : [];
  const filterSelects = I ? `
    <select data-preset-feld="art" aria-label="Kind">${optionen(alleArten, z.filter.art, 'Any kind')}</select>
    <select data-preset-feld="charakter" aria-label="Character">${optionen(I.charakter, z.filter.charakter, 'Any character')}</select>
    <select data-preset-feld="genre" aria-label="Genre">${optionen(I.genre, z.filter.genre, 'Any genre')}</select>
    <select data-preset-feld="einsatz" aria-label="Use">${optionen(I.einsatz, z.filter.einsatz, 'Any use')}</select>
    <select data-preset-feld="energie" aria-label="Minimum energy">${optionen(['1', '2', '3', '4', '5'], z.filter.energie, 'Any energy').replace(/>(\d)</g, (_, n) => `>${n === '1' ? '1 calm' : n === '5' ? '5 peak' : `${n}+`}<`)}</select>` : '';
  const sterneSelect = z.sterneFilter ? `
    <select data-preset-feld="sterne" aria-label="Rating" title="Show only presets with this rating"><option value="">Any rating</option>${STERNE_FILTER.map(([w, t]) => `<option value="${w}"${w === z.filter.sterne ? ' selected' : ''}>${t}</option>`).join('')}</select>` : '';
  const arten = I && g ? Object.keys(I.familien[g.typ] ?? {}) : [];
  const unterarten = I && ent.art ? (I.familien.instrument[ent.art] ?? I.familien.effekt[ent.art] ?? []) : [];
  const fehlerListe = z.fehlerListe?.length
    ? `<ul class="preset-fehlerliste" role="alert">${z.fehlerListe.map((x) => `<li data-preset-fehler-feld="${htmlText(x.feld)}">${htmlText(beschreibungsFehlerText(x))}</li>`).join('')}</ul>` : '';
  const feld = (k, platz, extra = '') => `<input data-preset-entwurf="${k}" value="${htmlText(ent[k] ?? '')}" placeholder="${htmlText(platz)}" ${aus} ${extra}>`;
  const formular = `  <div class="preset-fuss">
    ${Array.isArray(ziele) && ziele.length ? `<select data-preset-ziel aria-label="Save from">${ziele.map((x) => `<option value="${htmlText(x.wert)}"${x.wert === zielWahl ? ' selected' : ''}>${htmlText(x.text)}</option>`).join('')}</select>` : ''}
    ${feld('name', g ? `Name for the current ${g.titel} settings` : 'Pick a device to save its current settings', 'maxlength="64"')}
    ${feld('tags', 'tags, comma separated')}
    ${g?.id === 'baukasten' && !Array.isArray(ziele) ? `<button type="button" class="preset-graph" data-preset-aktion="graph-wahl" data-preset-graph="${htmlText(z.graph ?? '')}" aria-label="Graph" aria-haspopup="dialog" title="Choose the instrument graph of this preset" ${aus}>${htmlText(graphText(z))} ▾</button>` : ''}
    <button class="tb" data-preset-aktion="speichern" ${aus} title="Save the current settings of the selected device as a preset; the description is required">SAVE CURRENT</button>
    <span class="preset-meldung${z.meldung?.fehler ? ' fehler' : ''}" role="status">${htmlText(z.meldung?.text ?? '')}</span>
  </div>
  <div class="preset-fuss preset-bform" aria-label="Description (required)">
    <select data-preset-entwurf="art" aria-label="Kind" ${aus}>${optionen(arten, ent.art, 'kind…')}</select>
    <select data-preset-entwurf="unterart" aria-label="Sub-kind" ${aus}>${optionen(unterarten, ent.unterart, 'sub-kind…')}</select>
    ${feld('charakter', 'character: 1 to 6 words')}
    ${feld('genre', 'genre: up to 6 words (may be empty)')}
    ${feld('einsatz', 'use: 1 to 5 words')}
    <select data-preset-entwurf="energie" aria-label="Energy" ${aus}>${optionen(['1', '2', '3', '4', '5'], String(ent.energie ?? ''), 'energy…')}</select>
    ${feld('text', 'One sentence that describes the sound.', 'maxlength="160"')}
    ${fehlerListe}
  </div>`;
  // browser column (browser plan 2, task 11): the seven fields of the form stay folded behind SAVE AS PRESET until the user opens them
  const speichern = !z.speichernFalten ? formular : z.speichernOffen
    ? `<div class="preset-fuss"><button class="tb" data-preset-aktion="speichern-zu" title="Fold the save form">CLOSE</button></div>${formular}`
    : `<div class="preset-fuss"><button class="tb" data-preset-aktion="speichern-auf" title="Save the current settings of a device as a preset">SAVE AS PRESET</button><span class="preset-meldung${z.meldung?.fehler ? ' fehler' : ''}" role="status">${htmlText(z.meldung?.text ?? '')}</span></div>`;
  return `<div class="preset-kopf" role="search">
    <select data-preset-feld="geraet" aria-label="Device"><option value="">All devices</option>${geraete.map((x) => `<option value="${htmlText(x.id)}"${x.id === z.filter.geraet ? ' selected' : ''}>${htmlText(x.titel)} · ${TYP_TEXT[x.typ]}</option>`).join('')}</select>
    <select data-preset-feld="herkunft" aria-label="Origin"><option value="">Mine and factory</option><option value="nutzer"${z.filter.herkunft === 'nutzer' ? ' selected' : ''}>Mine</option><option value="werk"${z.filter.herkunft === 'werk' ? ' selected' : ''}>Factory</option></select>
    <input type="search" data-preset-feld="q" placeholder="Search name, tag, device, description" value="${htmlText(z.filter.q ?? '')}" autocomplete="off">
  </div>
  <div class="preset-kopf preset-bfilter">${filterSelects}${sterneSelect}</div>
  ${ziehbar ? '<p class="preset-ziehen-hinweis">Drag a preset onto a track row (instrument or effect) or onto an insert stage.</p>' : ''}
  ${tagLeisteHtml(tags, z.filter.tag, !!z.merker?.tagsOffen)}
  <div class="preset-rumpf"><ul class="preset-liste" aria-label="Presets">${sichtbar.length ? sichtbar.map(zeile).join('') : `<li class="preset-leer">${z.laedt ? 'Loading…' : 'No presets match.'}</li>`}</ul>${detail}</div>
  ${speichern}`;
}

const VORGABE_HOST = {
  async holen(pfad) { const r = await fetch(pfad); return { code: r.status, j: await r.json() }; },
  async senden(pfad, daten) {
    const r = await fetch(pfad, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten ?? {}) });
    return { code: r.status, j: await r.json() };
  },
  bestaetige: (text) => bestaetige(text, { ok: 'OK' }),
  frage: (text, vorgabe) => globalThis.prompt?.(text, vorgabe) ?? null,
  ziehbar: () => false,                 // 1.16 rest U7: PRODUCTION rows are dragged onto the arrangement
  ziele: () => null,                    // 1.16 rest U7: PRODUCTION: geraet → [{wert, text, ziel}] of the open project (null: not PRODUCTION, save the values from aktuell)
  aktuell: () => null,                  // geraet → werte | null (null: this device has nothing to save here)
  anwenden: async () => ({ ok: false, text: 'nothing to apply to here' }),
  kannAnwenden: () => false,
  zeilenSterne: () => '',               // browser column: the rating beside the name (HTML)
  zeilenZusatz: () => '',               // browser column: extra buttons inside the action group of a row (HTML)
  sterneFilter: false,                  // browser column: the rating filter (the entries carry `sterne` there)
  umbenannt: () => {},                  // browser column: a preset got a new id (alt, neu: register ids); the rating follows it
  speichernFalten: false,               // browser column: fold the save form behind SAVE AS PRESET
  geaendert: () => {},                  // U7 review R1: a preset was saved, renamed or deleted (PRODUCTION: the origin marks are asked again)
};

/** The label of the graph button of the save panel: the display name of the chosen graph, or the prompt. */
const graphText = (z) => { const g = (z.graphen ?? []).find((x) => x.name === z.graph); return g ? anzeigeVon(g) : (z.graph ? deviceName(z.graph) : 'graph…'); };

export class PresetPanel {
  constructor(wurzel, host = {}) {
    this.wurzel = wurzel;
    this.host = { ...VORGABE_HOST, ...host };
    const geraet = host.geraet ?? '';
    this.z = { liste: [], geraete: [], vok: null,
      filter: { q: '', tag: '', geraet, herkunft: '', art: '', charakter: '', genre: '', einsatz: '', energie: '', sterne: '' },
      gewaehlt: null, detail: null, laedt: false, meldung: null, fehlerListe: [], entwurf: leererEntwurf(VORGABE_ART[geraet] ?? ''),
      kannAnwenden: (g) => this.host.kannAnwenden(g), kannSpeichern: (g) => { const zl = this.host.ziele(g); return Array.isArray(zl) ? zl.length > 0 : this.host.aktuell(g) !== null; },
      ziehbar: () => this.host.ziehbar(), ziele: (g) => this.host.ziele(g), zielWahl: null,
      zeilenSterne: (e, id) => this.host.zeilenSterne(e, id), zeilenZusatz: (e, id) => this.host.zeilenZusatz(e, id), sterneFilter: !!this.host.sterneFilter, speichernFalten: !!this.host.speichernFalten, speichernOffen: false,
      merker: host.merker ?? { tagsOffen: false } };   // what outlives the panel: a host that builds it anew passes the same object again
    this.gebunden = false;
  }

  zeige() { this.merkeTagStand(); this.wurzel.innerHTML = panelHtml(this.z); this.tagFilter = filterOhneTag(this.z.filter); this.zeigeSig = this.signatur(); this.kuerzeTags(); }
  // Where the unfolded chip box stands: its scroll position, the chosen tag and whether that one is in sight, and the filter its words were
  // ordered under. Kept in `merker`, read before the keys are replaced and on every scroll of the box. A box that is folded or not shown has
  // no height: what was kept stays. It stays too while the panel has another size than at the last fit (it was hidden and shows again):
  // the browser has then clamped or dropped the position by itself, and the fit that follows puts the kept one back.
  merkeTagStand() {
    const kasten = this.wurzel.querySelector?.('.preset-tagkasten');
    if (!kasten?.clientHeight || this.wurzel.clientWidth !== this.tagBreite || this.wurzel.clientHeight !== this.tagHoehe) return;
    const an = kasten.querySelector('.an');
    this.z.merker.tagsStand = { oben: kasten.scrollTop, wahl: an?.dataset.presetTag ?? null, imBlick: !!an && imKasten(an, kasten), filter: this.tagFilter };
  }
  // The folded tag bar holds TAG_ZEILEN rows, in a low panel only as many as show without scrolling. Which chips that are is tagsSichtbar's
  // business; this measures, hides and counts. Once per redraw and per change of the panel's size. Without a width (panel not shown)
  // nothing is touched: the size watcher calls again when it shows.
  kuerzeTags() {
    this.passeTagsEin();
    this.tagBreite = this.wurzel.clientWidth;
    this.tagHoehe = this.wurzel.clientHeight;
  }
  passeTagsEin() {
    const leiste = this.wurzel.querySelector?.('.preset-tagleiste');
    const kasten = leiste?.querySelector('.preset-tagkasten');
    const taste = leiste?.querySelector('[data-preset-aktion="tags-mehr"]');
    if (!kasten || !taste) return;
    const chips = [...leiste.querySelectorAll('[data-preset-tag]')];
    for (const c of chips) c.hidden = false;
    taste.hidden = false;
    kasten.style.maxHeight = '';
    const breite = leiste.clientWidth;
    if (!breite) return;
    const offen = this.z.merker.tagsOffen;
    taste.innerHTML = tagTasteHtml(false, chips.length);   // measured at its widest
    const stil = globalThis.getComputedStyle?.(leiste);
    const luecke = parseFloat(stil?.columnGap) || 4;
    const hoehe = this.wurzel.clientHeight, zeile = chips[0]?.getBoundingClientRect().height;
    // room between the top of the bar and the lower edge of the panel, with the panel not scrolled
    const platz = hoehe && leiste.getBoundingClientRect().top - this.wurzel.getBoundingClientRect().top - this.wurzel.clientTop + this.wurzel.scrollTop;
    const zeilen = hoehe && zeile ? Math.max(1, Math.min(TAG_ZEILEN, Math.floor((hoehe - platz + luecke) / (zeile + luecke)))) : TAG_ZEILEN;
    const masse = { breite, zeilen, taste: taste.getBoundingClientRect().width, luecke };
    const an = tagsSichtbar(chips.map((c) => ({ breite: c.getBoundingClientRect().width, zaehlt: Number(c.dataset.presetN) > 0, fest: c.classList.contains('an') })), masse);
    const weg = an.filter((x) => !x).length;
    taste.hidden = weg === 0;
    taste.innerHTML = tagTasteHtml(offen, weg);
    if (!offen) { chips.forEach((c, i) => { c.hidden = !an[i]; }); return; }
    // unfolded: the box and the key together are never higher than the panel
    const grenze = hoehe - taste.getBoundingClientRect().height - luecke - 2 * RING;
    if (hoehe && grenze < kasten.getBoundingClientRect().height) kasten.style.maxHeight = `${grenze}px`;
    this.stelleTagKasten(kasten);
  }
  // The new chip box stands where the old one stood, as long as the words are ordered as before; after a search or another filter it starts at
  // the top, where the matching ones are. A tag chosen since then, and one that was in sight, is in sight again.
  stelleTagKasten(kasten) {
    const alt = this.z.merker.tagsStand;
    const stand = alt && alt.filter === this.tagFilter ? alt : null;
    if (stand) kasten.scrollTop = stand.oben;
    const an = kasten.querySelector('.an');
    if (!an || (stand && stand.wahl === an.dataset.presetTag && !stand.imBlick)) return;
    const k = kasten.getBoundingClientRect(), c = an.getBoundingClientRect();
    if (c.top < k.top + RING) kasten.scrollTop -= k.top + RING - c.top;
    else if (c.bottom > k.bottom - RING) kasten.scrollTop += c.bottom - k.bottom + RING;
  }
  // In a panel too low for bar and search together, unfolding scrolls the panel down far enough for the key that folds it again;
  // folding takes that scroll back, so search and filters show again
  zeigeTagTaste() {
    if (!this.z.merker.tagsOffen) {
      if (this.panelVorTags !== undefined) this.wurzel.scrollTop = Math.min(this.wurzel.scrollTop, this.panelVorTags);
      this.panelVorTags = undefined;
      return;
    }
    const leiste = this.wurzel.querySelector?.('.preset-tagleiste');
    const taste = leiste?.querySelector('[data-preset-aktion="tags-mehr"]');
    if (!taste || !this.wurzel.clientHeight) return;
    const rand = this.wurzel.getBoundingClientRect();
    const zuTief = taste.getBoundingClientRect().bottom - rand.bottom;
    if (zuTief <= 0) return;
    this.panelVorTags = this.wurzel.scrollTop;
    this.wurzel.scrollTop += Math.min(zuTief + RING, leiste.getBoundingClientRect().top - rand.top - RING);
  }
  // A redraw replaces the keys of the bar; after a key press the focus goes to the first of these that shows
  fokusAuf(finde) {
    const leiste = this.wurzel.querySelector?.('.preset-tagleiste');
    const ziel = (leiste && finde(leiste).find((e) => e && !e.hidden)) || this.wurzel.querySelector?.('[data-preset-feld="q"]');
    ziel?.focus?.();
  }
  // 1.16 rest U7: what the panel shows of the host (draggable rows, the save targets of the open project)
  signatur() { const g = this.z.filter.geraet; return JSON.stringify([this.host.ziehbar(), g ? this.host.ziele(g) : null]); }
  // The open project or the view changed: draw again only when that changes what the panel shows (a redraw would take the focus from the form)
  aktualisiereZiele() { if (this.signatur() === this.zeigeSig) return false; this.zeige(); return true; }
  melde(text, fehler = false) { this.z.meldung = { text, fehler }; this.zeige(); }

  async lade() {
    this.z.laedt = true; this.zeige();
    try {
      if (!this.z.geraete.length) { const g = await this.host.holen('/presets/geraete'); if (g.code === 200) this.z.geraete = g.j; }
      if (!this.z.vok) { const v = await this.host.holen('/presets/vokabular'); if (v.code === 200) this.z.vok = v.j; }
      // 1.16 F2: a Baukasten preset names its graph; the instrument graphs the kern knows (a missing route only leaves the list empty)
      if (!this.z.graphen) {
        const gr = await this.host.holen('/graphen');
        this.z.graphen = gr.code === 200 && Array.isArray(gr.j?.graphen) ? gr.j.graphen.filter((x) => x.art === 'instrument') : [];
        learnNames(gr.j?.graphen);
      }
      const r = await this.host.holen('/presets');
      if (r.code !== 200) return this.melde(`Presets: ${fehlerText(r)}`, true);
      this.z.liste = r.j;
      if (this.z.gewaehlt && !this.z.liste.some((e) => presetId(e) === this.z.gewaehlt)) { this.z.gewaehlt = null; this.z.detail = null; }
    } catch (e) { return this.melde(`Page server unreachable: ${e.message}`, true); }
    finally { this.z.laedt = false; }
    this.zeige();
  }

  setzeFilter(teil) {
    Object.assign(this.z.filter, teil);
    if (teil.geraet !== undefined || teil.herkunft !== undefined) {
      if (this.z.filter.tag && !tagsVon(this.z.liste, this.z.filter).includes(this.z.filter.tag)) this.z.filter.tag = '';
    }
    if (teil.geraet !== undefined) {   // another device: the kind suggestion follows, unless the user already typed a description
      const e = this.z.entwurf;
      if (!e.unterart && !e.charakter && !e.text) { e.art = VORGABE_ART[teil.geraet] ?? ''; }
      this.z.fehlerListe = [];
    }
    this.zeige();
  }

  // Typing in the save form only updates the draft (no re-render, the caret stays); picking a kind re-renders for its sub-kinds
  setzeEntwurf(k, wert) {
    this.z.entwurf[k] = wert;
    if (k === 'art') { this.z.entwurf.unterart = ''; this.zeige(); }
  }

  async waehle(id) {
    this.z.gewaehlt = id;
    const r = await this.host.holen(presetPfad(id));
    this.z.detail = r.code === 200 ? r.j : null;
    if (r.code !== 200) return this.melde(fehlerText(r), true);
    this.zeige();
  }

  async anwenden(id) {
    const r = await this.host.holen(presetPfad(id));
    if (r.code !== 200) return this.melde(fehlerText(r), true);
    const g = this.z.geraete.find((x) => x.id === r.j.geraet);
    const ergebnis = await this.host.anwenden(r.j, g, registerId(id));
    this.melde(ergebnis?.ok ? `Applied ${r.j.name}${ergebnis.text ? ` (${ergebnis.text})` : ''}` : `Not applied: ${ergebnis?.text ?? 'refused'}`, !ergebnis?.ok);
  }

  // Save the current settings of the selected device with a description (required). The page checks the description against the
  // vocabulary first and lists every problem with the allowed words; the server checks again and its refusal is listed the same way.
  // A taken name asks before overwriting, and the overwrite carries the stamp the panel saw, so a preset changed meanwhile in another
  // tab is not silently replaced (409 veraltet).
  async speichere(entwurf = this.z.entwurf) {
    const geraet = this.z.filter.geraet;
    // 1.16 rest U7: in PRODUCTION the server reads the values of a project target (POST /presets/von_ziel); elsewhere the page sends them
    const ziele = geraet ? this.host.ziele(geraet) : null, vonZiel = Array.isArray(ziele);
    const ziel = vonZiel ? (ziele.find((x) => x.wert === this.z.zielWahl) ?? ziele[0])?.ziel : null;
    const werte = !vonZiel && geraet ? this.host.aktuell(geraet) : null;
    if (vonZiel ? !ziel : (!werte || !Object.keys(werte).length)) return this.melde('Nothing to save: pick a device that is loaded here', true);
    const name = String(entwurf.name ?? '');
    const beschreibung = beschreibungAusEntwurf(entwurf);
    const typ = this.z.geraete.find((x) => x.id === geraet)?.typ;
    const vorab = pruefeEntwurf(beschreibung, this.z.vok, typ);
    if (vorab.length) { this.z.fehlerListe = vorab; return this.melde('Not saved: the description needs fixing', true); }
    const tags = String(entwurf.tags ?? '').split(',').map((t) => t.trim()).filter(Boolean);
    if (!vonZiel && geraet === 'baukasten' && !this.z.graph) return this.melde('Not saved: pick the graph of this Baukasten preset', true);
    const koerper = vonZiel ? { ziel, name, beschreibung, tags } : { name, geraet, ...(geraet === 'baukasten' ? { graph: this.z.graph } : {}), werte, beschreibung, tags };
    const pfad = vonZiel ? '/presets/von_ziel' : '/presets';
    let r = await this.host.senden(pfad, koerper);
    if (r.code === 409 && r.j.fehler === 'name_vergeben') {
      const alt = this.z.liste.find((e) => e.herkunft === 'nutzer' && e.geraet === geraet && falte(e.name) === falte(name.trim()));
      if (!(await this.host.bestaetige(`A preset named "${name.trim()}" already exists. Overwrite it?`, { ok: 'OVERWRITE' }))) return this.melde('Not saved');
      r = await this.host.senden(pfad, { ...koerper, ueberschreiben: true, ...(!vonZiel && alt?.geaendert ? { erwartet: alt.geaendert } : {}) });
    }
    if (r.code !== 200 && r.code !== 201) {
      this.z.fehlerListe = r.j?.fehler === 'beschreibung_ungueltig' ? (r.j.details ?? []) : [];
      return this.melde(`Not saved: ${fehlerText(r)}`, true);
    }
    this.z.fehlerListe = [];
    this.z.entwurf = leererEntwurf(VORGABE_ART[geraet] ?? '');
    this.z.gewaehlt = presetId(r.j);
    this.host.geaendert();
    await this.lade();
    if (this.z.gewaehlt) await this.waehle(this.z.gewaehlt);   // lade() drops a selection the list does not hold
    if (this.z.speichernFalten) this.z.speichernOffen = false;   // the form folds again once the preset is saved
    this.melde(speicherText(name.trim(), r.j));
    return r.j;
  }

  async umbenennen(id) {
    const e = this.z.liste.find((x) => presetId(x) === id);
    const name = this.host.frage('New name', e?.name ?? '');
    if (name === null || name.trim() === '' || name.trim() === e?.name) return;
    const r = await this.host.senden(presetPfad(id, '/umbenennen'), { name });
    if (r.code !== 200) return this.melde(`Not renamed: ${fehlerText(r)}`, true);
    if (this.z.gewaehlt === id) this.z.gewaehlt = presetId(r.j);
    await this.host.umbenannt(registerId(id), registerId(presetId(r.j)));
    this.host.geaendert();
    await this.lade();
    this.melde(`Renamed to ${name.trim()}`);
  }

  async loesche(id) {
    const e = this.z.liste.find((x) => presetId(x) === id);
    if (!(await this.host.bestaetige(`Delete the preset "${e?.name ?? id}"? It is moved to the trash folder.`))) return;
    const r = await this.host.senden(presetPfad(id, '/loeschen'), {});
    if (r.code !== 200) return this.melde(`Not deleted: ${fehlerText(r)}`, true);
    if (this.z.gewaehlt === id) { this.z.gewaehlt = null; this.z.detail = null; }
    this.host.geaendert();
    await this.lade();
    this.melde(`Deleted ${e?.name ?? id}`);
  }

  // Delegated events on the root; the handlers return their promise so tests can await them
  ereignis(art, ev) {
    const t = ev.target;
    if (art === 'input' || art === 'change') {
      const feld = t?.dataset?.presetFeld;
      if (feld === 'q' && art === 'input') { this.setzeFilter({ q: t.value }); this.fokusSuche(); return null; }
      if (feld && feld !== 'q') { this.setzeFilter({ [feld]: t.value }); return null; }
      const k = t?.dataset?.presetEntwurf;
      if (k && ENTWURF_FELDER.includes(k)) this.setzeEntwurf(k, t.value);
      if (t?.dataset?.presetZiel !== undefined) this.z.zielWahl = t.value;
      return null;
    }
    if (art === 'dragstart') return this.ziehe(ev);
    if (art === 'keydown' && ev.key === 'Enter' && t?.dataset?.presetEntwurf) return this.speichereAusFeldern();
    if (art !== 'click') return null;
    const b = t?.closest?.('[data-preset-aktion]');
    if (!b || b.disabled) return null;
    const id = b.dataset.presetId;
    switch (b.dataset.presetAktion) {
      case 'waehlen': return this.waehle(id);
      case 'anwenden': return this.anwenden(id);
      case 'umbenennen': return this.umbenennen(id);
      case 'loeschen': return this.loesche(id);
      case 'tag': {
        const tag = b.dataset.presetTag;
        this.setzeFilter({ tag: this.z.filter.tag === tag ? '' : tag });
        // the pressed tag; folded away after letting it go, the key it went behind
        if (ev.detail === 0) this.fokusAuf((l) => [[...l.querySelectorAll('[data-preset-tag]')].find((c) => c.dataset.presetTag === tag), l.querySelector('[data-preset-aktion="tags-mehr"]')]);
        return null;
      }
      case 'tags-mehr':
        this.z.merker.tagsOffen = !this.z.merker.tagsOffen;
        this.zeige();
        this.z.merker.tagsStand = null;   // the next unfolding starts at the top, with the chosen tag brought into sight
        this.zeigeTagTaste();
        if (ev.detail === 0) this.fokusAuf((l) => [l.querySelector('[data-preset-aktion="tags-mehr"]')]);
        return null;
      case 'graph-wahl': this.waehleGraphPicker(b); return null;
      case 'speichern': return this.speichereAusFeldern();
      case 'speichern-auf': this.z.speichernOffen = true; this.zeige(); return null;
      case 'speichern-zu': this.z.speichernOffen = false; this.zeige(); return null;
      default: return null;
    }
  }
  // The graph of a Baukasten preset: the shared instrument picker under the button; the choice is the graph the preset is saved for
  waehleGraphPicker(knopf) {
    const r = knopf.getBoundingClientRect?.() ?? { left: 0, bottom: 0 };
    (this.host.oeffneInstrumentWahl ?? oeffneInstrumentWahl)({ eintraege: this.z.graphen ?? [], behalte: this.z.graph || undefined, x: r.left, y: r.bottom, beiWahl: (e) => { this.z.graph = e.name; this.zeige(); } });
  }
  // 1.16 rest U7: a row of the list is dragged (PRODUCTION only); the payload is {id (register id), geraet, name}
  ziehe(ev) {
    const zeile = ev.target?.closest?.('[data-preset-ziehen]');
    const e = this.host.ziehbar() && zeile ? this.z.liste.find((x) => presetId(x) === zeile.dataset.presetId) : null;
    const n = presetNutzlast(e);
    if (!n) { ev.preventDefault?.(); return null; }
    ev.dataTransfer.setData(PRESET_TYP, JSON.stringify(n));
    ev.dataTransfer.effectAllowed = 'copy';
    return null;
  }
  // The fields win over the draft (a value typed without an input event, e.g. pasted by a test or autofill, still counts)
  speichereAusFeldern() {
    for (const k of ENTWURF_FELDER) {
      const f = this.wurzel.querySelector(`[data-preset-entwurf="${k}"]`);
      if (f && typeof f.value === 'string') this.z.entwurf[k] = f.value;
    }
    if (!this.z.entwurf.name.trim()) { this.melde('Type a name first', true); return null; }
    return this.speichere(this.z.entwurf);
  }
  // innerHTML replaces the search field while typing; give focus and caret back
  fokusSuche() {
    const s = this.wurzel.querySelector?.('[data-preset-feld="q"]');
    if (s?.focus) { s.focus(); const n = s.value.length; s.setSelectionRange?.(n, n); }
  }

  binde() {
    if (this.gebunden) return this;
    this.gebunden = true;
    for (const art of ['click', 'input', 'change', 'keydown', 'dragstart']) this.wurzel.addEventListener(art, (ev) => { this.ereignis(art, ev); });
    this.wurzel.addEventListener('scroll', (ev) => { if (ev.target?.classList?.contains('preset-tagkasten')) this.merkeTagStand(); }, true);   // scroll does not bubble
    // the rows of the tag bar depend on the size of the panel: fit again when it changes, and when a folded section or a hidden tab shows
    if (typeof globalThis.ResizeObserver === 'function') {
      new globalThis.ResizeObserver(() => globalThis.requestAnimationFrame(() => {
        if (this.wurzel.clientWidth !== this.tagBreite || this.wurzel.clientHeight !== this.tagHoehe) this.kuerzeTags();
      })).observe(this.wurzel);
    }
    return this;
  }
}

// 1.16 rest U7: one panel serves two places. While the page is in PRODUCTION (aktiv()) the production host answers (ziehbar, ziele, aktuell,
// kannAnwenden, anwenden); otherwise the DJ host does. `prod()` is looked up per call, so the order of binding does not matter; without it
// (PRODUCTION not bound yet) the DJ host answers and nothing is draggable.
export function hostWechsel(dj, prod, aktiv) {
  const gilt = () => !!aktiv() && !!prod();
  const wahl = (name) => (...a) => (gilt() && prod()[name] ? prod()[name](...a) : dj[name]?.(...a));
  return { ...dj, ziehbar: () => gilt() && !!prod().ziehbar?.(), ziele: (g) => (gilt() ? (prod().ziele?.(g) ?? null) : (dj.ziele?.(g) ?? null)),
    aktuell: wahl('aktuell'), kannAnwenden: wahl('kannAnwenden'), anwenden: wahl('anwenden'),
    // U7 review R1: a store change concerns both places (the origin marks of PRODUCTION follow a change made in the DJ view too)
    geaendert: () => { dj.geaendert?.(); prod()?.geaendert?.(); } };
}

// Convenience for the page: build, bind and load in one call
export function bauePresetPanel(wurzel, host) {
  const p = new PresetPanel(wurzel, host).binde();
  p.lade();
  return p;
}

// ---- A8: the kern mix tools as a second kind of device (GET /presets/geraete: herkunft 'kern', kanalArten, pfad per parameter) ----------
// Applying one = one POST /regler per field on the chosen channel, like the compressor above. Switches are stored as true/false and
// sent as 1/0. A channel kind the device does not have (Gate on a bus, Multiband on a source) is refused, never sent.
const SOUND_STREAMS = pultStreamNumbers.filter((n) => ['kit', 'instrument', 'production', 'bk'].includes(pultStreamKind[String(n)]));   // every stream that sounds through a source channel
const QUELLE_KANAL = new RegExp(String.raw`^(${entityAlternation('player')}|erz\/(?:${SOUND_STREAMS.join('|')})|${entityAlternation('place')})$`);
const BUS_KANAL = new RegExp(String.raw`^${entityAlternation('bus')}$`);
export const kanalArtVon = (kanal) => (QUELLE_KANAL.test(kanal) ? 'quelle' : BUS_KANAL.test(kanal) ? 'bus' : null);
const ARTEN_TEXT = { quelle: 'source channels (places, loop player, streams)', bus: 'buses' };
export const istKernGeraet = (g) => g?.herkunft === 'kern';
export function kernGeraetAnfragen(g, werte, kanal) {
  if (!istKernGeraet(g)) return { anfragen: [], uebrig: Object.keys(werte ?? {}), fehler: `${g?.titel ?? 'this device'} is a plugin device; the channel strip does not carry it` };
  const art = kanalArtVon(kanal);
  if (!art || !g.kanalArten.includes(art)) {
    return { anfragen: [], uebrig: [], fehler: `${g.titel} works on ${g.kanalArten.map((a) => ARTEN_TEXT[a]).join(' and ')} only, not on ${kanal}` };
  }
  const anfragen = [], uebrig = [];
  for (const [name, w] of Object.entries(werte ?? {})) {
    const p = g.parameter.find((x) => x.name === name);
    if (!p?.pfad) { uebrig.push(name); continue; }
    anfragen.push(werkzeugAnfrage(`${kanal}/${p.pfad}`, typeof w === 'boolean' ? (w ? 1 : 0) : w));
  }
  // Review 1.15: the tool's on switch (<tool>/an) goes last when it switches the tool on and first when it switches it off, so the tool
  // never runs with old settings while the preset is in flight and a refusal midway does not leave it on with a half-applied setting.
  const i = anfragen.findIndex((a) => a.pfad.endsWith('/an') && a.pfad.split('/').length === kanal.split('/').length + 2);
  if (i >= 0) {
    const [an] = anfragen.splice(i, 1);
    if (an.nach >= 0.5) anfragen.push(an); else anfragen.unshift(an);
  }
  return { anfragen, uebrig };
}
/** The live values of a kern device on one channel as a preset's `werte` (switches as booleans), from lies(pfad) → number | undefined.
 *  null: the channel kind does not carry the device, or no value is known. */
export function kernGeraetWerte(g, kanal, lies) {
  const art = kanalArtVon(kanal);
  if (!istKernGeraet(g) || !art || !g.kanalArten.includes(art)) return null;
  const werte = {};
  for (const p of g.parameter) {
    const w = lies(`${kanal}/${p.pfad}`);
    if (typeof w === 'number' && Number.isFinite(w)) werte[p.name] = p.def.art === 'schalter' ? w >= 0.5 : w;
  }
  return Object.keys(werte).length ? werte : null;
}
